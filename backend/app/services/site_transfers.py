"""Transfer slips between sites: the only way a device changes site.

One slip moves many devices. They land at the new site unplaced (their old floor belongs to the old site);
a rack moves with what is in it, and its contents stay in it. Every device gets a 'site_transferred' event.
"""

import html
import uuid
from datetime import UTC, date, datetime
from typing import Any

from sqlalchemy import func, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.audit import audit
from app.config import get_settings
from app.errors import ApiError
from app.models import (
    Asset,
    AssetEvent,
    AssetPlacement,
    AssetType,
    Floor,
    SiteTransfer,
    SiteTransferCounter,
    SiteTransferItem,
    User,
)
from app.models.site import HQ_ID
from app.services import pdf, sites
from app.services.common import not_found
from app.services.pdf import TZ


def next_no(db: Session, at: datetime) -> str:
    """Bump the counter of the Buddhist year in this transaction: two slips never share a number."""
    year = at.astimezone(TZ).year + 543
    n = db.scalar(
        insert(SiteTransferCounter)
        .values(year_be=year, last=1)
        .on_conflict_do_update(index_elements=["year_be"], set_={"last": SiteTransferCounter.last + 1})
        .returning(SiteTransferCounter.last)
    )
    return f"TR-{year}-{n:04d}"


def _label(db: Session, p: AssetPlacement | None) -> tuple[uuid.UUID | None, str]:
    if p is None or p.floor_id is None:
        return None, ""
    f = db.get(Floor, p.floor_id)
    return p.floor_id, f.name if f else ""


def create(
    db: Session, user: User, body: dict[str, Any], now: datetime | None = None, commit: bool = True
) -> SiteTransfer:
    """`commit=False`: flush only, the caller commits."""
    src = sites.get(db, body["from_site_id"])
    dst = sites.live(db, body["to_site_id"])
    if src.id == dst.id:
        raise ApiError(422, "SAME_SITE", "ไซต์ต้นทางและปลายทางต้องต่างกัน")
    ids: list[uuid.UUID] = list(dict.fromkeys(body["asset_ids"]))
    if not ids:
        raise ApiError(422, "NO_ASSETS", "เลือกอุปกรณ์อย่างน้อย 1 ชิ้น")
    chosen = list(db.scalars(select(Asset).where(Asset.id.in_(ids), Asset.deleted_at.is_(None))))
    if len(chosen) != len(ids):
        raise ApiError(422, "UNKNOWN_ASSET", "ไม่พบอุปกรณ์บางชิ้น")
    wrong = [a.asset_code or a.name for a in chosen if a.site_id != src.id]
    if wrong:
        raise ApiError(
            422, "OTHER_SITE", f"อุปกรณ์ไม่ได้อยู่ที่ไซต์ {src.name}: {', '.join(wrong[:5])}", {"assets": wrong}
        )

    # what sits in a moving rack goes with it (any depth: a mini rack in a rack)
    inside: list[Asset] = []
    racks = [a.id for a in chosen]
    seen = set(racks)
    while racks:
        q = (
            select(Asset)
            .join(AssetPlacement, AssetPlacement.asset_id == Asset.id)
            .where(AssetPlacement.container_id.in_(racks), Asset.deleted_at.is_(None))
        )
        found = [a for a in db.scalars(q) if a.id not in seen]
        seen.update(a.id for a in found)
        inside += found
        racks = [a.id for a in found]

    at = now or datetime.now(UTC)
    t = SiteTransfer(
        id=uuid.uuid4(),
        no=next_no(db, at),
        from_site_id=src.id,
        to_site_id=dst.id,
        transfer_on=body.get("transfer_on") or at.astimezone(TZ).date(),
        reason=body.get("reason", ""),
        sender=body.get("sender", ""),
        receiver=body.get("receiver", ""),
        note=body.get("note", ""),
        created_by=user.id,
    )
    db.add(t)
    db.flush()
    before, after = {"site": src.name}, {"site": dst.name, "transfer_no": t.no}
    moving = {a.id for a in chosen + inside}
    for a in chosen + inside:
        p = db.get(AssetPlacement, a.id)
        floor_id, label = _label(db, p)
        db.add(SiteTransferItem(transfer_id=t.id, asset_id=a.id, from_floor_id=floor_id, from_label=label))
        if p is not None and a in chosen and p.container_id not in moving:
            db.delete(p)  # the old floor is the old site's; contents of a moving rack keep their place in it
        a.site_id = dst.id
        db.add(
            AssetEvent(
                asset_id=a.id,
                user_id=user.id,
                kind="site_transferred",
                before=before,
                after=after,
                reason=t.reason or None,
            )
        )
    audit(
        db,
        "site_transfer",
        "site_transfers",
        row_id=t.id,
        user_id=user.id,
        diff={"after": {"no": t.no, "from": src.name, "to": dst.name, "assets": len(chosen) + len(inside)}},
    )
    if commit:
        db.commit()
        db.refresh(t)
    else:
        db.flush()
    return t


def items(db: Session, transfer_id: uuid.UUID) -> list[SiteTransferItem]:
    return list(db.scalars(select(SiteTransferItem).where(SiteTransferItem.transfer_id == transfer_id)))


def get(db: Session, id_: uuid.UUID) -> SiteTransfer:
    t = db.get(SiteTransfer, id_)
    if t is None:
        raise not_found("ใบโอน")
    return t


LIST_MAX = 500  # newest first, with the total beside them


def listing(
    db: Session, site: uuid.UUID | None = None, only: frozenset[uuid.UUID] | None = None
) -> tuple[list[SiteTransfer], int]:
    q = select(SiteTransfer)
    if only is not None:  # a limited user: both ends are theirs
        q = q.where(SiteTransfer.from_site_id.in_(only), SiteTransfer.to_site_id.in_(only))
    if site is not None:
        q = q.where(or_(SiteTransfer.from_site_id == site, SiteTransfer.to_site_id == site))
    total = db.scalar(select(func.count()).select_from(q.subquery())) or 0
    return list(db.scalars(q.order_by(SiteTransfer.created_at.desc()).limit(LIST_MAX))), total


def cancel(db: Session, user: User, id_: uuid.UUID, reason: str) -> SiteTransfer:
    """Send the devices back, while none of them has moved on since. They return unplaced (shortcut: the old
    spot is only kept as text in the slip's items; re-place them by hand)."""
    t = get(db, id_)
    if t.cancelled_at is not None:
        raise ApiError(409, "ALREADY_CANCELLED", f"ใบโอน {t.no} ยกเลิกไปแล้ว")
    rows = items(db, t.id)
    assets = {a.id: a for a in db.scalars(select(Asset).where(Asset.id.in_([r.asset_id for r in rows])))}
    later = db.scalar(
        select(SiteTransfer.no)
        .join(SiteTransferItem, SiteTransferItem.transfer_id == SiteTransfer.id)
        .where(
            SiteTransferItem.asset_id.in_(list(assets)),
            SiteTransfer.created_at > t.created_at,
            SiteTransfer.cancelled_at.is_(None),
        )
        .limit(1)
    )
    moved = [a.asset_code or a.name for a in assets.values() if a.site_id != t.to_site_id or a.deleted_at]
    if later or moved:
        why = f"มีใบโอน {later} ต่อจากใบนี้" if later else f"อุปกรณ์ถูกแก้ต่อแล้ว: {', '.join(moved[:5])}"
        raise ApiError(409, "TRANSFER_MOVED_ON", f"ยกเลิกใบโอน {t.no} ไม่ได้ — {why}")
    src, dst = sites.live(db, t.from_site_id), sites.get(db, t.to_site_id)
    for a in assets.values():
        p = db.get(AssetPlacement, a.id)
        if (
            p is not None and p.container_id is None
        ):  # placed at the new site meanwhile: that floor is not the old site's
            db.delete(p)
        a.site_id = src.id
        db.add(
            AssetEvent(
                asset_id=a.id,
                user_id=user.id,
                kind="site_transferred",
                before={"site": dst.name},
                after={"site": src.name, "transfer_no": t.no, "cancelled": True},
                reason=reason or None,
            )
        )
    t.cancelled_at = datetime.now(UTC)
    audit(
        db,
        "site_transfer_cancel",
        "site_transfers",
        row_id=t.id,
        user_id=user.id,
        diff={"no": t.no, "reason": reason},
    )
    db.commit()
    db.refresh(t)
    return t


SLIP_CSS = """
.sig { display: flex; gap: 16mm; margin-top: 18mm }
.sig div { flex: 1; text-align: center }
.sig .ln { border-bottom: 0.6pt solid #0f172a; height: 14mm }
.void { color: #b91c1c; font-weight: 700; font-size: 12pt }
"""


def slip_html(db: Session, t: SiteTransfer) -> str:
    """The slip both sides sign: header, the devices with where they were, two signature boxes."""
    e = html.escape
    src, dst = sites.get(db, t.from_site_id), sites.get(db, t.to_site_id)
    rows = items(db, t.id)
    assets = {a.id: a for a in db.scalars(select(Asset).where(Asset.id.in_([r.asset_id for r in rows])))}
    types = dict(db.execute(select(AssetType.code, AssetType.name_th)).tuples().all())
    body = "".join(
        f'<tr><td class="n">{i}</td><td>{e(a.asset_code or "")}</td><td>{e(a.name)}</td>'
        f"<td>{e(types.get(a.type_code, a.type_code))}</td><td>{e(a.serial_no or '')}</td>"
        f"<td>{e(r.from_label)}</td></tr>"
        for i, r in enumerate(rows, 1)
        if (a := assets.get(r.asset_id)) is not None
    )
    css = pdf.BASE_CSS % {"orient": "portrait", "company": get_settings().company_name, "family": pdf.FAMILY}
    sig = "".join(
        f'<div><div class="ln"></div>{label}<br>( {e(name) or "&nbsp;" * 30} )<br>วันที่ ____/____/______</div>'
        for label, name in (("ผู้ส่ง", t.sender), ("ผู้รับ", t.receiver))
    )
    return (
        '<!doctype html><html lang="th"><head><meta charset="utf-8">'
        f"<style>{pdf.FONT_CSS}{css}{SLIP_CSS}</style></head><body>"
        f"<h1>ใบโอนย้ายอุปกรณ์ข้ามไซต์ {e(t.no)}</h1>"
        f'<p class="co">{e(get_settings().company_name)}</p>'
        + ('<p class="void">ยกเลิกแล้ว</p>' if t.cancelled_at else "")
        + f'<p class="meta">จาก: {e(src.name)} → ไปที่: {e(dst.name)}'
        f" · วันที่โอน: {pdf.thai_date(t.transfer_on)}</p>"
        f'<p class="meta">เหตุผล: {e(t.reason) or "-"}</p>'
        '<table><thead><tr><th class="n">#</th><th>รหัสทรัพย์สิน</th><th>ชื่อ</th><th>ประเภท</th>'
        f"<th>S/N</th><th>ตำแหน่งเดิม</th></tr></thead><tbody>{body}</tbody></table>"
        f'<div class="sig">{sig}</div></body></html>'
    )


def slip_pdf(db: Session, t: SiteTransfer) -> bytes:
    return pdf.html_to_pdf(slip_html(db, t))


def move_all(
    db: Session, user: User, site_id: uuid.UUID, to: uuid.UUID, on: date, reason: str, version: int
) -> SiteTransfer | None:
    """Closing a site with "โอนทั้งหมดไปไซต์ …": one slip for every device still there."""
    x = sites.get(db, site_id)
    if x.version != version:  # checked before anything moves; close() checks again
        raise ApiError(409, "VERSION_CONFLICT", "มีคนแก้ไซต์นี้ไปก่อน — โหลดใหม่แล้วลองอีกครั้ง")
    if x.id == HQ_ID or x.status == "closed" or (x.opened_on is not None and on < x.opened_on):
        return None  # close() refuses these with its own message; nothing may move first
    ids = list(db.scalars(select(Asset.id).where(Asset.site_id == site_id, Asset.deleted_at.is_(None))))
    if not ids:
        return None
    body = {
        "from_site_id": site_id,
        "to_site_id": to,
        "asset_ids": ids,
        "transfer_on": on,
        "reason": f"จบไซต์: {reason}",
    }
    return create(db, user, body, commit=False)  # close() commits both, or neither
