import { api } from "./client";
import type { Role } from "./auth";

export interface AdminUser {
  id: string; username: string; display_name: string; email: string | null; role: Role; is_active: boolean;
  must_change_password: boolean; locked: boolean; last_login_at: string | null; last_seen_at: string | null;
  presence: "active" | "idle" | null; created_at: string;
  mfa_enabled?: boolean; backup_codes_left?: number;
  /** "ad" = signs in with the company's Microsoft account */
  auth_source?: "local" | "ad";
  /** the sites an IT Support / Operator works on; empty = every site */
  site_ids?: string[];
}
export interface NewUser { username: string; display_name: string; email?: string; role: Role }
export type UserChange = Partial<{ display_name: string; email: string; role: Role; is_active: boolean; auth_source: "local" | "ad"; site_ids: string[] }>;

export const usersApi = {
  list: () => api.get<AdminUser[]>("/users"),
  create: (body: NewUser) => api.post<{ user: AdminUser; temporary_password: string }>("/users", body),
  update: (id: string, body: UserChange) => api.patch<AdminUser>(`/users/${id}`, body),
  unlock: (id: string) => api.post<AdminUser>(`/users/${id}/unlock`),
  resetPassword: (id: string) => api.post<{ temporary_password: string }>(`/users/${id}/reset-password`),
  /** clears 2FA, backup codes, remembered browsers and sessions (Admin; lost phone) */
  resetMfa: (id: string) => api.post<AdminUser>(`/users/${id}/reset-mfa`),
};
