/** Permission checks for showing/hiding controls. The API enforces the same table. */
export type Perm =
  | "view" | "comment.write" | "alert.ack" | "report.export" | "asset.edit" | "placement.move" | "floorplan.edit"
  | "monitoring.config" | "revision.revert" | "data.import" | "asset.restore" | "floor.manage" | "comment.moderate" | "user.manage"
  | "db.admin" | "notify.manage" | "audit.view" | "department.manage"
  | "site.manage" | "site.transfer" | "site.reopen";

export const can = (user: { permissions?: readonly string[] }, perm: Perm): boolean =>
  user.permissions?.includes(perm) ?? false;
