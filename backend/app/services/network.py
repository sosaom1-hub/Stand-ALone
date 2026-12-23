"""Cables between devices.

- A cable joins a port on one device (`a`) to a port, or the only socket, on another (`b`). Which end is
  `a` carries no meaning; reading a device's cables turns each one round so "this side" comes first.
- A port holds one live cable, whichever end it is on. Removing a cable keeps the row (`removed_at`).
- Cables of a deleted device are hidden, not removed: restoring the device brings them back.
- The route up: from a device, keep following cables to network gear (switch, router, firewall) not yet
  visited, preferring the higher kind (firewall > router > switch) and then the one with more cables
  (a core switch has more than an access switch). It stops where nothing new is left, so a loop ends.
- `port_count` (switch / patch panel) lives in `assets.extra`; the map lists ports "1".."N".
"""

import io
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from openpyxl import Workbook  # type: ignore[import-untyped]
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy.orm.exc import StaleDataError

from app.audit import audit
from app.auth import site_scope
from app.errors import ApiError
from app.models import Asset, AssetStatus, NetworkLink, User
from app.services import reports

GEAR_RANK = {"firewall": 3, "router": 2, "switch": 1}
MAX_PORTS = 96
MAX_HOPS = 12


@dataclass(frozen=True)
class Side:
    """One cable seen from one of its devices."""

    link: NetworkLink
    port: str | None
    peer: Asset
    peer_port: str | None


def _live_asset(db: Session, asset_id: uuid.UUID, user: User | None = None) -> Asset:
    """With `user`: a write to this device, so it must be at the user's sites (§49)."""
    a = db.get(Asset, asset_id)
    if a is None or a.deleted_at is not None:
        raise ApiError(404, "NOT_FOUND", "ไม่พบอุปกรณ์")
    if user is not None:
        site_scope.check(user, a.site_id)
    return a


def _link(db: Session, link_id: uuid.UUID, user: User) -> NetworkLink:
    """A cable to change: both its ends must be at the user's sites (§49)."""
    lk = db.get(NetworkLink, link_id)
    if lk is None or lk.removed_at is not None:
        raise ApiError(404, "NOT_FOUND", "ไม่พบสายนี้ (อาจถูกเลิกใช้ไปแล้ว)")
    for end in (lk.a_asset_id, lk.b_asset_id):
        a = db.get(Asset, end)
        site_scope.check(user, a.site_id if a else None)
    return lk


def sides(db: Session, asset_id: uuid.UUID) -> list[Side]:
    """Live cables of a device whose other end is a live device, this side first."""
    rows = db.scalars(
        select(NetworkLink).where(
            NetworkLink.removed_at.is_(None),
            or_(NetworkLink.a_asset_id == asset_id, NetworkLink.b_asset_id == asset_id),
        )
    ).all()
    out: list[Side] = []
    for lk in rows:
        mine_a = lk.a_asset_id == asset_id
        peer = db.get(Asset, lk.b_asset_id if mine_a else lk.a_asset_id)
        if peer is None or peer.deleted_at is not None:
            continue
        out.append(Side(lk, lk.a_port if mine_a else lk.b_port, peer, lk.b_port if mine_a else lk.a_port))
    out.sort(key=lambda s: (_port_key(s.port), s.peer.name))
    return out


def _port_key(p: str | None) -> tuple[int, int, str]:
    if p is None:
        return (2, 0, "")
    return (0, int(p), "") if p.isdigit() else (1, 0, p)


def _taken(db: Session, asset_id: uuid.UUID, port: str | None, but: uuid.UUID | None = None) -> None:
    """409 when this port of this device already has a live cable (on either end)."""
    if port is None:
        return
    q = select(NetworkLink).where(
        NetworkLink.removed_at.is_(None),
        or_(
            (NetworkLink.a_asset_id == asset_id) & (NetworkLink.a_port == port),
            (NetworkLink.b_asset_id == asset_id) & (NetworkLink.b_port == port),
        ),
    )
    if but is not None:
        q = q.where(NetworkLink.id != but)
    other = db.scalars(q).first()
    if other is None:
        return
    peer_id = other.b_asset_id if other.a_asset_id == asset_id else other.a_asset_id
    peer = db.get(Asset, peer_id)
    me = db.get(Asset, asset_id)
    raise ApiError(
        409,
        "PORT_TAKEN",
        f"พอร์ต {port} ของ {me.name if me else ''} ต่ออยู่กับ {peer.name if peer else 'อุปกรณ์อื่น'} แล้ว"
        " — เลิกใช้สายเดิมก่อน",
        {"link_id": str(other.id)},
    )


def _clean(port: str | None) -> str | None:
    p = (port or "").strip()
    return p[:32] or None


def create(db: Session, user: User, data: dict[str, Any]) -> NetworkLink:
    a_id, b_id = data["a_asset_id"], data["b_asset_id"]
    if a_id == b_id:
        raise ApiError(422, "SAME_DEVICE", "สายต้องต่อระหว่างอุปกรณ์สองตัว")
    _live_asset(db, a_id, user)
    _live_asset(db, b_id, user)
    a_port, b_port = _clean(data["a_port"]), _clean(data.get("b_port"))
    if a_port is None:
        raise ApiError(422, "NO_PORT", "ระบุพอร์ตของอุปกรณ์นี้")
    _taken(db, a_id, a_port)
    _taken(db, b_id, b_port)
    lk = NetworkLink(
        id=uuid.uuid4(),
        a_asset_id=a_id,
        a_port=a_port,
        b_asset_id=b_id,
        b_port=b_port,
        medium=data.get("medium") or "utp",
        vlan=_clean_text(data.get("vlan"), 64),
        note=(data.get("note") or "").strip(),
        created_by=user.id,
    )
    db.add(lk)
    audit(db, "created", "network_links", row_id=lk.id, user_id=user.id, diff=_snap(lk))
    _commit(db)
    db.refresh(lk)
    return lk


def _clean_text(v: str | None, n: int) -> str | None:
    t = (v or "").strip()
    return t[:n] or None


def _snap(lk: NetworkLink) -> dict[str, Any]:
    return {
        "a_asset_id": str(lk.a_asset_id),
        "a_port": lk.a_port,
        "b_asset_id": str(lk.b_asset_id),
        "b_port": lk.b_port,
        "medium": lk.medium,
        "vlan": lk.vlan,
        "note": lk.note,
    }


def _commit(db: Session) -> None:
    try:
        db.commit()
    except IntegrityError:  # someone took the port at the same moment
        db.rollback()
        raise ApiError(409, "PORT_TAKEN", "พอร์ตนี้เพิ่งถูกใช้ไป — โหลดข้อมูลใหม่") from None
    except StaleDataError:
        db.rollback()
        raise ApiError(409, "VERSION_CONFLICT", "มีผู้อื่นแก้สายนี้ไปก่อนแล้ว กรุณาโหลดข้อมูลใหม่") from None


def _check_version(lk: NetworkLink, version: int) -> None:
    if lk.version != version:
        raise ApiError(409, "VERSION_CONFLICT", "มีผู้อื่นแก้สายนี้ไปก่อนแล้ว กรุณาโหลดข้อมูลใหม่")


def update(db: Session, user: User, link_id: uuid.UUID, version: int, changes: dict[str, Any]) -> NetworkLink:
    lk = _link(db, link_id, user)
    _check_version(lk, version)
    before = _snap(lk)
    if "a_port" in changes:
        p = _clean(changes["a_port"])
        if p is None:
            raise ApiError(422, "NO_PORT", "ระบุพอร์ตของอุปกรณ์นี้")
        _taken(db, lk.a_asset_id, p, but=lk.id)
        lk.a_port = p
    if "b_port" in changes:
        p = _clean(changes["b_port"])
        _taken(db, lk.b_asset_id, p, but=lk.id)
        lk.b_port = p
    if "medium" in changes and changes["medium"]:
        lk.medium = changes["medium"]
    if "vlan" in changes:
        lk.vlan = _clean_text(changes["vlan"], 64)
    if "note" in changes:
        lk.note = (changes["note"] or "").strip()
    after = _snap(lk)
    if after != before:
        audit(
            db,
            "updated",
            "network_links",
            row_id=lk.id,
            user_id=user.id,
            diff={"before": before, "after": after},
        )
    _commit(db)
    db.refresh(lk)
    return lk


def remove(db: Session, user: User, link_id: uuid.UUID, version: int) -> None:
    lk = _link(db, link_id, user)
    _check_version(lk, version)
    lk.removed_at, lk.removed_by = datetime.now(UTC), user.id
    audit(db, "removed", "network_links", row_id=lk.id, user_id=user.id, diff=_snap(lk))
    _commit(db)


# ---- ports of a switch / patch panel ----------------------------------------------------------------


def port_count(a: Asset) -> int:
    v = (a.extra or {}).get("port_count")
    return v if isinstance(v, int) and 0 < v <= MAX_PORTS else 0


def set_port_count(db: Session, user: User, asset_id: uuid.UUID, n: int) -> Asset:
    a = _live_asset(db, asset_id, user)
    before = port_count(a)
    rest = {k: v for k, v in (a.extra or {}).items() if k != "port_count"}
    a.extra = {**rest, "port_count": n} if n else rest  # a new dict, so the JSONB change is saved
    a.updated_by_id = user.id
    audit(db, "updated", "assets", row_id=a.id, user_id=user.id, diff={"port_count": [before, n]})
    _commit(db)
    db.refresh(a)
    return a


def port_map(a: Asset, mine: list[Side]) -> list[dict[str, Any]]:
    by_port = {s.port: s for s in mine if s.port}
    out = []
    for i in range(1, port_count(a) + 1):
        s = by_port.get(str(i))
        out.append({"port": str(i), "side": s})
    return out


# ---- the route up ----------------------------------------------------------------------------------


def _cable_count(db: Session, asset_id: uuid.UUID) -> int:
    return int(
        db.scalar(
            select(func.count())
            .select_from(NetworkLink)
            .where(
                NetworkLink.removed_at.is_(None),
                or_(NetworkLink.a_asset_id == asset_id, NetworkLink.b_asset_id == asset_id),
            )
        )
        or 0
    )


def route(db: Session, a: Asset) -> list[dict[str, Any]]:
    """[this device, then each piece of network gear up the line], with the ports the cable uses."""
    hops: list[dict[str, Any]] = [{"asset": a, "port_in": None, "port_out": None}]
    seen = {a.id}
    here = a
    for _ in range(MAX_HOPS):
        options = [s for s in sides(db, here.id) if s.peer.type_code in GEAR_RANK and s.peer.id not in seen]
        if not options:
            break
        best = max(
            options, key=lambda s: (GEAR_RANK[s.peer.type_code], _cable_count(db, s.peer.id), s.peer.name)
        )
        hops[-1]["port_out"] = best.port
        hops.append({"asset": best.peer, "port_in": best.peer_port, "port_out": None})
        seen.add(best.peer.id)
        here = best.peer
    return hops


def statuses(db: Session, ids: list[uuid.UUID]) -> dict[uuid.UUID, str]:
    if not ids:
        return {}
    return {
        i: s
        for i, s in db.execute(
            select(AssetStatus.asset_id, AssetStatus.status).where(AssetStatus.asset_id.in_(ids))
        )
    }


# ---- Excel -------------------------------------------------------------------------------------------

MEDIUM_TH = {"utp": "UTP (สาย LAN)", "fiber": "Fiber", "other": "อื่น ๆ"}


def ports_xlsx(db: Session, asset_id: uuid.UUID, user: User) -> tuple[bytes, str]:
    a = _live_asset(db, asset_id)
    mine = sides(db, a.id)

    def row(port: str | None, s: Side | None) -> list[Any]:
        if s is None:
            return [port, None, None, None, None, None, None]
        return [
            port,
            s.peer.name,
            s.peer.asset_code,
            s.peer_port,
            MEDIUM_TH.get(s.link.medium, s.link.medium),
            s.link.vlan,
            s.link.note or None,
        ]

    numbered = port_map(a, mine)
    in_map = {p["port"] for p in numbered}
    rows = [row(p["port"], p["side"]) for p in numbered]
    rows += [row(s.port, s) for s in mine if s.port not in in_map]
    at = datetime.now(UTC)
    rep = reports.Report(
        "ports",
        f"ผังพอร์ต: {a.name}",
        ["พอร์ต", "อุปกรณ์ปลายทาง", "รหัสทรัพย์สิน", "พอร์ตปลายทาง", "ชนิดสาย", "VLAN", "หมายเหตุ"],
        rows,
        filters=[f"{a.name}" + (f" ({a.asset_code})" if a.asset_code else "")],
    )
    wb = Workbook()
    reports._write_sheet(wb.active, rep, user, at, sheet_title="ผังพอร์ต")
    buf = io.BytesIO()
    wb.save(buf)
    data = buf.getvalue()
    audit(db, "export", "network_links", row_id=a.id, user_id=user.id, diff={"format": "xlsx"})
    db.commit()
    local = reports._local(at)
    stamp = f"{local:%Y%m%d-%H%M}" if local else "x"
    return data, f"ports-{stamp}.xlsx"
