/** Report files: fetched as a blob so a refusal (e.g. too many rows) can be shown as a message. */
import { ApiError } from "./client";

export type ReportKind = "assets" | "by_location" | "by_status" | "warranty" | "not_asset" | "changes" | "alerts" | "full"
  | "software_register" | "software_by_asset" | "software_by_department" | "software_expiry" | "software_cost"
  | "software_compliance" | "software_changes" | "software_all" | "telecom_cost" | "agent_software_log" | "client_security";
export type ReportFormat = "xlsx" | "csv" | "pdf";
export type ReportParams = Record<string, string | number | string[] | null | undefined>;

export function reportPath(kind: ReportKind, format: ReportFormat, params: ReportParams = {}): string {
  const p = new URLSearchParams({ format });
  for (const [k, v] of Object.entries(params)) {
    if (v === null || v === undefined) continue;
    const s = Array.isArray(v) ? v.join(",") : String(v).trim();
    if (s) p.set(k, s);
  }
  return `/reports/${kind}?${p.toString()}`;
}

/** Download a report; throws ApiError with the server's Thai message when it says no. */
export function downloadReport(kind: ReportKind, format: ReportFormat, params: ReportParams = {}): Promise<string> {
  return downloadFile(reportPath(kind, format, params), `itops-${kind}.${format}`);
}

/** Download a file from the API (reports, QR labels) under the server's file name; a refusal throws its message. */
export async function downloadFile(path: string, fallbackName: string): Promise<string> {
  let res: Response;
  try {
    res = await fetch("/api/v1" + path, { credentials: "same-origin" });
  } catch {
    throw new ApiError(0, "NETWORK", "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาตรวจสอบเครือข่าย");
  }
  if (!res.ok) {
    const e = ((await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null)?.error;
    throw new ApiError(res.status, e?.code ?? "HTTP_" + res.status, e?.message ?? "ดาวน์โหลดไม่ได้");
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return name;
}
