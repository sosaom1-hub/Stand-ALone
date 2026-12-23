"""Cables between devices. Read: `view` · write (cables, port count): `asset.edit`."""

import uuid
from datetime import datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.assets import seen
from app.auth.deps import require_perm
from app.db import get_db
from app.models import NetworkLink, User
from app.services import network as svc

router = APIRouter(tags=["network"])
DB = Annotated[Session, Depends(get_db)]
Viewer = Annotated[User, Depends(require_perm("view"))]
Editor = Annotated[User, Depends(require_perm("asset.edit"))]
Port = Annotated[str, Field(max_length=32)]
Medium = Literal["utp", "fiber", "other"]


class LinkIn(BaseModel):
    a_asset_id: uuid.UUID
    a_port: Annotated[str, Field(min_length=1, max_length=32, pattern=r"\S")]
    b_asset_id: uuid.UUID
    b_port: Port | None = None
    medium: Medium = "utp"
    vlan: Annotated[str, Field(max_length=64)] | None = None
    note: Annotated[str, Field(max_length=500)] = ""


class LinkPatch(BaseModel):
    version: int
    a_port: Port | None = None
    b_port: Port | None = None
    medium: Medium | None = None
    vlan: Annotated[str, Field(max_length=64)] | None = None
    note: Annotated[str, Field(max_length=500)] | None = None


class VersionIn(BaseModel):
    version: int


class LinkOut(BaseModel):
    """A cable as stored (a/b ends)."""

    id: uuid.UUID
    version: int
    a_asset_id: uuid.UUID
    a_port: str
    b_asset_id: uuid.UUID
    b_port: str | None
    medium: str
    vlan: str | None
    note: str
    created_at: datetime


class SideOut(BaseModel):
    """A cable seen from one device: `port` is this device's, `peer_*` the other end's."""

    id: uuid.UUID
    version: int
    end: Literal["a", "b"]  # which end of the stored cable this device is (an edit names a_port or b_port)
    port: str | None
    peer_id: uuid.UUID
    peer_name: str
    peer_code: str | None
    peer_type_code: str
    peer_port: str | None
    peer_status: str | None
    medium: str
    vlan: str | None
    note: str
    created_at: datetime


class PortOut(BaseModel):
    port: str
    link_id: uuid.UUID | None
    peer_id: uuid.UUID | None
    peer_name: str | None
    peer_port: str | None
    peer_status: str | None


class HopOut(BaseModel):
    asset_id: uuid.UUID
    name: str
    type_code: str
    port_in: str | None
    port_out: str | None


class LinksOut(BaseModel):
    asset_id: uuid.UUID
    port_count: int
    links: list[SideOut]
    ports: list[PortOut]
    route: list[HopOut]


class PortCountIn(BaseModel):
    port_count: Annotated[int, Field(ge=0, le=svc.MAX_PORTS)]


class PortCountOut(BaseModel):
    asset_id: uuid.UUID
    port_count: int
    version: int


def _out(lk: NetworkLink) -> LinkOut:
    return LinkOut.model_validate(lk, from_attributes=True)


@router.get("/assets/{asset_id}/links", response_model=LinksOut)
def asset_links(asset_id: uuid.UUID, db: DB, user: Viewer) -> LinksOut:
    seen(db, user, asset_id)
    a = svc._live_asset(db, asset_id)
    mine = svc.sides(db, a.id)
    st = svc.statuses(db, [s.peer.id for s in mine])

    def side(s: svc.Side) -> SideOut:
        lk = s.link
        return SideOut(
            id=lk.id,
            version=lk.version,
            end="a" if lk.a_asset_id == a.id else "b",
            port=s.port,
            peer_id=s.peer.id,
            peer_name=s.peer.name,
            peer_code=s.peer.asset_code,
            peer_type_code=s.peer.type_code,
            peer_port=s.peer_port,
            peer_status=st.get(s.peer.id),
            medium=lk.medium,
            vlan=lk.vlan,
            note=lk.note,
            created_at=lk.created_at,
        )

    def port(p: dict[str, Any]) -> PortOut:
        s: svc.Side | None = p["side"]
        return PortOut(
            port=p["port"],
            link_id=s.link.id if s else None,
            peer_id=s.peer.id if s else None,
            peer_name=s.peer.name if s else None,
            peer_port=s.peer_port if s else None,
            peer_status=st.get(s.peer.id) if s else None,
        )

    return LinksOut(
        asset_id=a.id,
        port_count=svc.port_count(a),
        links=[side(s) for s in mine],
        ports=[port(p) for p in svc.port_map(a, mine)],
        route=[
            HopOut(
                asset_id=h["asset"].id,
                name=h["asset"].name,
                type_code=h["asset"].type_code,
                port_in=h["port_in"],
                port_out=h["port_out"],
            )
            for h in svc.route(db, a)
        ],
    )


@router.post("/links", response_model=LinkOut, status_code=201)
def create_link(body: LinkIn, db: DB, user: Editor) -> LinkOut:
    return _out(svc.create(db, user, body.model_dump()))


@router.patch("/links/{link_id}", response_model=LinkOut)
def update_link(link_id: uuid.UUID, body: LinkPatch, db: DB, user: Editor) -> LinkOut:
    changes = body.model_dump(exclude_unset=True, exclude={"version"})
    return _out(svc.update(db, user, link_id, body.version, changes))


@router.post("/links/{link_id}/remove", status_code=204)
def remove_link(link_id: uuid.UUID, body: VersionIn, db: DB, user: Editor) -> None:
    svc.remove(db, user, link_id, body.version)


@router.put("/assets/{asset_id}/ports", response_model=PortCountOut)
def set_ports(asset_id: uuid.UUID, body: PortCountIn, db: DB, user: Editor) -> PortCountOut:
    a = svc.set_port_count(db, user, asset_id, body.port_count)
    return PortCountOut(asset_id=a.id, port_count=svc.port_count(a), version=a.version)


@router.get("/assets/{asset_id}/ports.xlsx")
def ports_xlsx(asset_id: uuid.UUID, db: DB, user: Viewer) -> Response:
    seen(db, user, asset_id)
    data, filename = svc.ports_xlsx(db, asset_id, user)
    return Response(
        data,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
