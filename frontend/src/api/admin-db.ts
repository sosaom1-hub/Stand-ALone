/** Admin → ฐานข้อมูล: backups and the database check. */
import { api } from "./client";

export type BackupKind = "manual" | "nightly" | "pre-import" | "pre-restore";
export interface Backup {
  id: string; file: string; kind: BackupKind | string; created_at: string; size: number; sha256: string;
  alembic_revision: string | null; row_counts: Record<string, number>; starred: boolean; by: string | null;
}
export type CheckStatus = "ok" | "warn" | "fail";
export interface DbCheck {
  status: CheckStatus; checked_at: string;
  items: { key: string; label: string; status: CheckStatus; detail: string }[];
}

/** a database job (verify, restore) run in its own process on the server; the page follows it */
export type JobState = "queued" | "running" | "ok" | "failed";
export interface JobStep { key: string; label: string; status: "running" | "ok" | "warn" | "fail"; detail: string; at: string }
export interface DbJob {
  id: string; kind: "verify" | "restore"; backup_id: string; state: JobState; created_at: string; finished_at: string | null;
  by: string | null; message: string; steps: JobStep[];
}

/** D3.4: BCP targets, the last backup / verify / restore and the drill log */
export type Scenario = "S1" | "S2" | "S3" | "S4" | "S5" | "S6";
export type DrillResult = "pass" | "partial" | "fail";
export interface DrillFile { id: string; filename: string; mime: string; size_bytes: number }
export interface Drill {
  id: string; scenario: Scenario; scenario_name: string; target_minutes: number; started_at: string; ended_at: string;
  took_minutes: number; rpo_minutes: number | null; result: DrillResult; people: string; problems: string; notes: string;
  recorded_at: string; files: DrillFile[];
}
export interface DrillIn {
  scenario: Scenario; started_at: string; ended_at: string; rpo_minutes: number | null; result: DrillResult;
  people: string; problems: string; notes: string;
}
export interface RestoreRun {
  at: string; backup_id: string | null; state: string; restore_seconds: number | null; total_seconds: number | null; size_bytes: number | null;
}
export interface Bcp {
  rpo_minutes: number; rto_hours: number; scenarios: { code: Scenario; name: string; target_minutes: number }[];
  last_backup: { id: string; at: string; size_bytes: number } | null; last_verify: RestoreRun | null; last_restore: RestoreRun | null;
  last_drill: Drill | null; drill_overdue: boolean; drills: Drill[];
}

export const adminDbApi = {
  bcp: () => api.get<Bcp>("/admin/bcp"),
  addDrill: (body: DrillIn) => api.post<Drill>("/admin/bcp/drills", body),
  drillFile: (id: string, file: File) => api.upload<DrillFile>(`/admin/bcp/drills/${encodeURIComponent(id)}/files`, file),
  backups: () => api.get<{ items: Backup[]; folder: string; keep_days: number }>("/admin/backups"),
  backupNow: () => api.post<Backup>("/admin/backups"),
  star: (id: string, starred: boolean) => api.post<Backup>(`/admin/backups/${encodeURIComponent(id)}/star`, { starred }),
  check: () => api.post<DbCheck>("/admin/db/check"),
  verify: (id: string) => api.post<DbJob>(`/admin/backups/${encodeURIComponent(id)}/verify`),
  job: (id: string) => api.get<DbJob>(`/admin/jobs/${encodeURIComponent(id)}`),
  restore: (id: string, confirm: string, password: string) =>
    api.post<DbJob>(`/admin/backups/${encodeURIComponent(id)}/restore`, { confirm, password }),
};
