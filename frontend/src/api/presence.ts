/** Who is online and where. No IP or user agent comes back here. */
import { api } from "./client";
import type { Role } from "./auth";

export type PresenceView = "dashboard" | "floor" | "users" | "import" | "reports" | "history" | "database" | "software" | "forms" | "sites" | "people";
export interface Online {
  user_id: string; display_name: string; role: Role | string; state: "active" | "idle";
  view: PresenceView | string | null; floor_id: string | null; floor_name: string | null; last_seen_at: string;
}

export const presenceApi = {
  list: () => api.get<Online[]>("/presence"),
  /** heartbeat from a visible tab; answers with the list */
  report: (view: PresenceView, floorId: string | null) =>
    api.post<Online[]>("/presence", { view, ...(floorId ? { floor_id: floorId } : {}) }),
};
