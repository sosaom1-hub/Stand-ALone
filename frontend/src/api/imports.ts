import { api } from "./client";

/** FM-IT-01-01 import. Shapes from backend/app/services/imports.py. */
export interface ImportItem {
  key: string; name: string; type_code: string; is_asset: boolean; lifecycle: string; site: string;
  store: boolean; start_floor: number | null; source: { sheet: string; row: number }[];
  review: string[]; followups: string[]; action: "create" | "review" | "exists";
  diffs: { field: string; system: string; file: string }[];
}
export interface SheetSummary {
  sheet: string; rows: number; create: number; merged: number; skipped_offsite: number; skipped: number; review: number; errors: number;
}
export interface ImportJob {
  id: string; filename: string; sha256: string; size_bytes: number; status: "dry_run" | "committed";
  created_at: string; committed_at: string | null;
  result: { created: number; skipped_existing: number; skipped_review: number; backup: string } | null;
  summary: SheetSummary[]; /* priority order */ totals: Record<string, number>; items: ImportItem[];
  conflicts: { key: string; field: string; kept: string; other: string; kept_from: string; other_from: string }[];
  issues: { sheet: string; row: number; field: string; value: string; reason: string; level: string; key: string | null }[];
}

/** Demo serials (backend/app/importer/template.py): the server refuses to commit them. */
export const isDemoJob = (j: ImportJob) => j.items.some((i) => i.key.toUpperCase().startsWith("DEMO-"));

export const importsApi = {
  dryRun: (file: File) => api.upload<ImportJob>("/import/assets?dry_run=true", file),
  commit: (jobId: string, include: string[]) => api.post<ImportJob>(`/import/${encodeURIComponent(jobId)}/commit`, { include }),
  /** Starter workbook: the demo (sample rows, dry-run only) or headers only. */
  templateUrl: (kind: "demo" | "blank") => `/api/v1/import/template${kind === "blank" ? "?kind=blank" : ""}`,
  reportUrl: (jobId: string) => `/api/v1/import/${encodeURIComponent(jobId)}?format=xlsx`,
};
