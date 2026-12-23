const BASE = "/api/v1";
const WRITE = new Set(["POST", "PUT", "PATCH", "DELETE"]);

let csrfToken: string | null = null;
export function setCsrfToken(t: string | null): void {
  csrfToken = t;
}

/** A capped list: the newest `items`, and how many match in all (the page says when some are not shown). */
export interface Page<T> { items: T[]; total: number }

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** the server's own message for a failed call, or `fallback` for anything else (network, a bug) */
export const errText = (e: unknown, fallback = "ทำรายการไม่สำเร็จ"): string => (e instanceof ApiError ? e.message : fallback);

async function request<T>(method: string, path: string, body?: unknown, extra: Record<string, string> = {}): Promise<T> {
  const headers = new Headers({ Accept: "application/json", ...extra });
  const isFile = body instanceof Blob;
  if (body !== undefined && !isFile) headers.set("Content-Type", "application/json");
  if (isFile) headers.set("Content-Type", body.type || "application/octet-stream");
  if (WRITE.has(method) && csrfToken) headers.set("X-CSRF-Token", csrfToken);
  const init: RequestInit = { method, headers, credentials: "same-origin" };
  if (body !== undefined) init.body = isFile ? body : JSON.stringify(body);

  let res: Response;
  try {
    res = await fetch(BASE + path, init);
  } catch {
    throw new ApiError(0, "NETWORK", "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาตรวจสอบเครือข่าย");
  }
  if (res.status === 204) return undefined as T;
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const e = (data as { error?: { code?: string; message?: string; details?: Record<string, unknown> } } | null)?.error;
    throw new ApiError(res.status, e?.code ?? "HTTP_" + res.status, e?.message ?? "เกิดข้อผิดพลาด (" + res.status + ")", e?.details);
  }
  return data as T;
}

/** POST that answers with a file (the agent zip): the bytes and the name the server gave it. */
export async function postFile(path: string, body: unknown): Promise<{ blob: Blob; name: string }> {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (csrfToken) headers.set("X-CSRF-Token", csrfToken);
  let res: Response;
  try {
    res = await fetch(BASE + path, { method: "POST", headers, credentials: "same-origin", body: JSON.stringify(body) });
  } catch {
    throw new ApiError(0, "NETWORK", "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาตรวจสอบเครือข่าย");
  }
  if (!res.ok) {
    const e = ((await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null)?.error;
    throw new ApiError(res.status, e?.code ?? "HTTP_" + res.status, e?.message ?? "เกิดข้อผิดพลาด (" + res.status + ")");
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "download.zip";
  return { blob: await res.blob(), name };
}

export const api = {
  get: <T>(path: string) => request<T>("GET", path),
  post: <T = void>(path: string, body?: unknown) => request<T>("POST", path, body),
  put: <T = void>(path: string, body?: unknown) => request<T>("PUT", path, body),
  patch: <T = void>(path: string, body?: unknown) => request<T>("PATCH", path, body),
  del: <T = void>(path: string, body?: unknown) => request<T>("DELETE", path, body),
  /** Upload a file as the raw request body (its MIME type becomes the Content-Type). */
  upload: <T>(path: string, file: File, headers: Record<string, string> = {}) =>
    request<T>("POST", path, file, { "X-Filename": encodeURIComponent(file.name), ...headers }),
};
