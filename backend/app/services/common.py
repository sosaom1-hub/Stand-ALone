from typing import Any, Protocol

from pydantic import BaseModel

from app.errors import ApiError


class Versioned(Protocol):
    version: int


def version_conflict(current: Any, out: type[BaseModel]) -> ApiError:
    return ApiError(
        409,
        "VERSION_CONFLICT",
        "มีผู้อื่นแก้ไขข้อมูลนี้ไปก่อนแล้ว กรุณาโหลดข้อมูลใหม่",
        {"current": out.model_validate(current).model_dump(mode="json")},
    )


def check_version(obj: Versioned, version: int, out: type[BaseModel]) -> None:
    if obj.version != version:
        raise version_conflict(obj, out)


def not_found(what: str) -> ApiError:
    return ApiError(404, "NOT_FOUND", f"ไม่พบ{what}")
