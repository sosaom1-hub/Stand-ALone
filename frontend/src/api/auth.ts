import { api, setCsrfToken } from "./client";

export type Role = "admin" | "it_system" | "it_support" | "it_operator";
export interface User {
  id: string;
  username: string;
  display_name: string;
  email: string | null;
  role: Role;
  is_active: boolean;
  must_change_password: boolean;
  last_login_at: string | null;
  /** what this user may do, from /auth/me — hides controls; the API still checks */
  permissions: string[];
}
interface SessionOut {
  user: Omit<User, "permissions">;
  csrf_token: string;
  permissions?: string[];
}

/** the password was right; one more step before any session */
export interface MfaStep { status: "mfa_required" | "mfa_setup_required"; challenge: string; expires_in: number }
export interface MfaStatus { enabled_at: string | null; backup_codes_left: number; trusted_devices: number }
export interface MfaEnrolment { secret_b32: string; otpauth_uri: string; qr_svg: string }
export const isMfaStep = (x: unknown): x is MfaStep =>
  typeof x === "object" && x !== null && "challenge" in x && "status" in x;

function keep(s: SessionOut): User {
  setCsrfToken(s.csrf_token);
  return { ...s.user, permissions: s.permissions ?? [] };
}

export const auth = {
  me: async () => keep(await api.get<SessionOut>("/auth/me")),
  /** is the company (Microsoft) sign-in switched on? */
  sso: () => api.get<{ enabled: boolean }>("/auth/sso"),
  login: async (username: string, password: string): Promise<User | MfaStep> => {
    const r = await api.post<SessionOut | MfaStep>("/auth/login", { username, password });
    return isMfaStep(r) ? r : keep(r);
  },
  /** the second step: a code from the app, or one backup code */
  loginMfa: async (challenge: string, proof: { code: string } | { backup_code: string }, remember_device: boolean) =>
    keep(await api.post<SessionOut>("/auth/login/mfa", { challenge, ...proof, remember_device })),
  mfaSetup: (challenge: string) => api.post<MfaEnrolment>("/auth/mfa/setup", { challenge }),
  mfaConfirm: async (challenge: string, code: string, remember_device: boolean) => {
    const r = await api.post<{ backup_codes: string[]; session: SessionOut }>("/auth/mfa/setup/confirm", { challenge, code, remember_device });
    return { backupCodes: r.backup_codes, user: keep(r.session) };
  },
  logout: async () => {
    await api.post("/auth/logout");
    setCsrfToken(null);
  },
  /** one's own 2FA, signed in */
  mfaStatus: () => api.get<MfaStatus>("/auth/mfa"),
  mfaNewCodes: async (code: string) => (await api.post<{ backup_codes: string[] }>("/auth/mfa/backup-codes", { code })).backup_codes,
  mfaReenroll: (proof: { code: string } | { backup_code: string } | Record<string, never>) => api.post<MfaEnrolment>("/auth/mfa/reenroll", proof),
  mfaReenrollConfirm: async (code: string) =>
    (await api.post<{ backup_codes: string[] }>("/auth/mfa/reenroll/confirm", { code })).backup_codes,
  mfaForgetDevices: () => api.del("/auth/mfa/trusted-devices"),
  changePassword: (current_password: string, new_password: string) =>
    api.post("/auth/change-password", { current_password, new_password }),
};
