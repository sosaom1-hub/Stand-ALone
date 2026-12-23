/**
 * Device changes in the arrange mode that can be undone (P6.15): put down, move, turn, take off the plan, add.
 * Steps go on the plan editor's history, so one Ctrl+Z works for walls, decor and devices alike. Each undo
 * asks the server for the placement's version at that moment, so edits made in between don't break it.
 */
import type { Asset, Placement } from "../api/types";
import { restoreBody } from "../lib/device-place";
import type { History } from "../plan2d/history";

export interface DeviceApi {
  placement(id: string): Promise<Placement>;
  place(id: string, body: Record<string, unknown>): Promise<Placement>;
  asset(id: string): Promise<Asset>;
  createAsset(body: Record<string, unknown>): Promise<Asset>;
  deleteAsset(id: string, version: number, reason: string): Promise<unknown>;
}

const UNDO_REASON = "เลิกทำการเพิ่มอุปกรณ์ในโหมดจัดวาง";

export class DeviceCommands {
  constructor(private readonly api: DeviceApi, private readonly history: History) {}

  private async putAt(id: string, body: Record<string, unknown>): Promise<Placement> {
    const cur = await this.api.placement(id);
    return this.api.place(id, { ...body, version: cur.version });
  }

  /** Move `id` from `before` (its placement now) to `body` (a placement without version). */
  async place(id: string, before: Placement, body: Record<string, unknown>, label: string): Promise<Placement> {
    const out = await this.api.place(id, { ...body, version: before.version });
    const back = restoreBody(before);
    this.history.push({ label, undo: async () => void (await this.putAt(id, back)), redo: async () => void (await this.putAt(id, body)) });
    return out;
  }

  /** A new device, put straight onto the plan. Undo removes it (soft delete, with a reason); redo makes a new one. */
  async create(assetBody: Record<string, unknown>, placeBody: Record<string, unknown>, label: string): Promise<Asset> {
    const make = async () => {
      const a = await this.api.createAsset(assetBody);
      await this.api.place(a.id, { ...placeBody, version: 0 });
      return a;
    };
    const made = await make();
    const ref = { id: made.id };
    this.history.push({
      label,
      undo: async () => { const a = await this.api.asset(ref.id); await this.api.deleteAsset(ref.id, a.version, UNDO_REASON); },
      redo: async () => { ref.id = (await make()).id; },
    });
    return made;
  }
}
