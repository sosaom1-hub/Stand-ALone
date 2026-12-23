from app.models.asset import Asset, AssetComment, AssetEvent, AssetType, Department
from app.models.files import Attachment, FloorPlanImage, ImportJob
from app.models.location import Building, Fixture, Floor, Room
from app.models.monitor import (
    Alert,
    AssetStatus,
    CheckResult,
    CheckRollup,
    MaintenanceWindow,
    MonitorCheck,
    MonitorHeartbeat,
)
from app.models.network import NetworkLink
from app.models.notify import NotifyOutbox, NotifySettings
from app.models.placement import AssetPlacement, Rack
from app.models.revision import Revision
from app.models.site import Site, SiteTransfer, SiteTransferCounter, SiteTransferItem
from app.models.user import AuditLog, MfaBackupCode, MfaChallenge, TrustedDevice, User, UserSession

__all__ = [
    "Alert",
    "Asset",
    "AssetComment",
    "AssetEvent",
    "AssetPlacement",
    "AssetStatus",
    "AssetType",
    "Attachment",
    "AuditLog",
    "Building",
    "CheckResult",
    "CheckRollup",
    "Department",
    "Fixture",
    "Floor",
    "FloorPlanImage",
    "ImportJob",
    "MaintenanceWindow",
    "MfaBackupCode",
    "MfaChallenge",
    "MonitorCheck",
    "MonitorHeartbeat",
    "NetworkLink",
    "NotifyOutbox",
    "NotifySettings",
    "Rack",
    "Revision",
    "Room",
    "Site",
    "SiteTransfer",
    "SiteTransferCounter",
    "SiteTransferItem",
    "TrustedDevice",
    "User",
    "UserSession",
]

# every process that uses the models also records revisions (web, monitor, seeds, imports)
import app.revisions  # noqa: E402, F401
