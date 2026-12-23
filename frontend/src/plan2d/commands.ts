/**
 * Plan edits that can be undone. Each edit is saved immediately; undo/redo send the opposite edit.
 * Deleting then undoing recreates the object with a new id, so steps refer to objects through a Ref
 * that follows the id (and the latest version) across recreations.
 */
import { api } from "../api/client";
import type { Fixture, Room } from "../api/types";
import type { History } from "./history";

export type RoomBody = Pick<Room, "floor_id" | "name" | "kind" | "polygon"> &
  Partial<Pick<Room, "color" | "label_th" | "label_en">>;
export type FixtureBody = Pick<Fixture, "floor_id" | "kind" | "x_m" | "y_m" | "w_m" | "d_m" | "h_m"> &
  Partial<Pick<Fixture, "room_id" | "z_m" | "rotation_deg" | "props">>;
type Patch<T> = Partial<T> & { version: number };

export interface PlanApi {
  createRoom(b: RoomBody): Promise<Room>;
  updateRoom(id: string, b: Patch<Room>): Promise<Room>;
  deleteRoom(id: string, version: number): Promise<void>;
  createFixture(b: FixtureBody): Promise<Fixture>;
  updateFixture(id: string, b: Patch<Fixture>): Promise<Fixture>;
  deleteFixture(id: string, version: number): Promise<void>;
}

const enc = encodeURIComponent;
export const planApi: PlanApi = {
  createRoom: (b) => api.post<Room>("/rooms", b),
  updateRoom: (id, b) => api.patch<Room>(`/rooms/${enc(id)}`, b),
  deleteRoom: (id, version) => api.del(`/rooms/${enc(id)}`, { version }),
  createFixture: (b) => api.post<Fixture>("/fixtures", b),
  updateFixture: (id, b) => api.patch<Fixture>(`/fixtures/${enc(id)}`, b),
  deleteFixture: (id, version) => api.del(`/fixtures/${enc(id)}`, { version }),
};

interface Ref { id: string; version: number }

export const roomBody = (r: Room): RoomBody => ({
  floor_id: r.floor_id, name: r.name, kind: r.kind, polygon: r.polygon,
  color: r.color, label_th: r.label_th, label_en: r.label_en,
});
export const fixtureBody = (f: Fixture): FixtureBody => ({
  floor_id: f.floor_id, room_id: f.room_id, kind: f.kind, x_m: f.x_m, y_m: f.y_m, z_m: f.z_m,
  w_m: f.w_m, d_m: f.d_m, h_m: f.h_m, rotation_deg: f.rotation_deg, props: f.props,
});

function pick<T extends object>(obj: T, keys: (keyof T)[]): Partial<T> {
  const out: Partial<T> = {};
  for (const k of keys) out[k] = obj[k];
  return out;
}

type Kind = "room" | "fixture";
interface Obj { id: string; version: number }
interface Ops {
  create(b: object): Promise<Obj>;
  update(id: string, b: object): Promise<Obj>;
  remove(id: string, version: number): Promise<void>;
}

export class PlanCommands {
  private refs = new Map<string, Ref>();

  constructor(private readonly api: PlanApi, private readonly history: History) {}

  /** The id an object has now (after any undo/redo recreations). */
  currentId(id: string): string {
    return this.refs.get(id)?.id ?? id;
  }

  /** Take versions from freshly loaded data (edits made outside the history, e.g. another panel). */
  sync(d: { rooms: Room[]; fixtures: Fixture[] }): void {
    for (const o of [...d.rooms, ...d.fixtures]) {
      const ref = this.refs.get(o.id);
      if (ref && ref.id === o.id) ref.version = o.version;
    }
  }

  private ref(o: Obj): Ref {
    let r = this.refs.get(o.id);
    if (!r) {
      r = { id: o.id, version: o.version };
      this.refs.set(o.id, r);
    }
    return r;
  }

  private moved(ref: Ref, o: Obj): void {
    ref.id = o.id;
    ref.version = o.version;
    this.refs.set(o.id, ref);
  }

  private ops(kind: Kind): Ops {
    const a = this.api;
    return kind === "room"
      ? { create: (b) => a.createRoom(b as RoomBody), update: (id, b) => a.updateRoom(id, b as Patch<Room>), remove: (id, v) => a.deleteRoom(id, v) }
      : { create: (b) => a.createFixture(b as FixtureBody), update: (id, b) => a.updateFixture(id, b as Patch<Fixture>), remove: (id, v) => a.deleteFixture(id, v) };
  }

  private async create<T extends Obj>(kind: Kind, body: object, label: string): Promise<T> {
    const op = this.ops(kind);
    const made = (await op.create(body)) as unknown as T;
    const ref = this.ref(made);
    this.history.push({
      label,
      undo: async () => { await op.remove(ref.id, ref.version); },
      redo: async () => { this.moved(ref, await op.create(body)); },
    });
    return made;
  }

  private async update<T extends Obj>(kind: Kind, obj: T, changes: Partial<T>, label: string): Promise<T> {
    const op = this.ops(kind);
    const ref = this.ref(obj);
    const before = pick(obj, Object.keys(changes) as (keyof T)[]);
    const apply = async (vals: Partial<T>) => {
      const out = (await op.update(ref.id, { version: ref.version, ...vals })) as unknown as T;
      ref.version = out.version;
      return out;
    };
    const out = await apply(changes);
    this.history.push({ label, undo: async () => void (await apply(before)), redo: async () => void (await apply(changes)) });
    return out;
  }

  private async remove<T extends Obj>(kind: Kind, obj: T, body: object, label: string): Promise<void> {
    const op = this.ops(kind);
    const ref = this.ref(obj);
    await op.remove(ref.id, ref.version);
    this.history.push({
      label,
      undo: async () => { this.moved(ref, await op.create(body)); },
      redo: async () => { await op.remove(ref.id, ref.version); },
    });
  }

  createRoom(b: RoomBody): Promise<Room> { return this.create<Room>("room", b, `เพิ่มห้อง ${b.name}`); }
  updateRoom(r: Room, c: Partial<Room>): Promise<Room> { return this.update("room", r, c, `แก้ห้อง ${r.name}`); }
  deleteRoom(r: Room): Promise<void> { return this.remove("room", r, roomBody(r), `ลบห้อง ${r.name}`); }

  createFixture(b: FixtureBody, label = "เพิ่มวัตถุ"): Promise<Fixture> { return this.create<Fixture>("fixture", b, label); }
  updateFixture(f: Fixture, c: Partial<Fixture>, label = "แก้วัตถุ"): Promise<Fixture> { return this.update("fixture", f, c, label); }
  deleteFixture(f: Fixture, label = "ลบวัตถุ"): Promise<void> { return this.remove("fixture", f, fixtureBody(f), label); }
}
