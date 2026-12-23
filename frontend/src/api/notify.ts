/** Alerts by email (Phase 8), Teams and Discord: Admin's settings, a test, and what was sent. */
import { api } from "./client";

export interface NotifySettings {
  enabled: boolean; sender: string; recipients: string[]; min_severity: "down" | "warn"; on_resolve: boolean;
  version: number; updated_at: string;
  /** the Workflows address is never sent back, only its last four characters */
  teams_enabled?: boolean; teams_url_hint?: string | null;
  /** the same for the Discord webhook */
  discord_enabled?: boolean; discord_url_hint?: string | null;
}
export type Channel = "email" | "teams" | "discord";
export type Hook = Exclude<Channel, "email">;
/** a site's own alert recipients; empty = the global ones */
export interface SiteRecipients { site_id: string; name: string; recipients: string[] }
export interface NotifyState { settings: NotifySettings; smtp: { configured: boolean; host: string; user: string }; sites?: SiteRecipients[] }
export type MailStatus = "pending" | "sent" | "failed" | "expired";
export interface Mail {
  id: string; event: "opened" | "resolved" | "test"; channel?: Channel; sender: string; recipients: string[]; subject: string; status: MailStatus;
  attempts: number; last_error: string; created_at: string; sent_at: string | null;
}
export type NotifyIn = Omit<NotifySettings, "updated_at" | "teams_url_hint" | "discord_url_hint"> & { teams_url?: string; discord_url?: string };

export const notifyApi = {
  get: () => api.get<NotifyState>("/admin/notify"),
  save: (body: NotifyIn) => api.put<NotifyState>("/admin/notify", body),
  test: (channel: Channel = "email") => api.post<Mail>("/admin/notify/test", channel === "email" ? undefined : { channel }),
  log: () => api.get<Mail[]>("/admin/notify/log"),
  saveSite: (siteId: string, recipients: string[]) =>
    api.put<{ site_id: string; recipients: string[] }>(`/admin/notify/sites/${encodeURIComponent(siteId)}`, { recipients }),
};
