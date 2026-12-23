import { api } from "./client";
import type { Asset, AssetEvent, AssetType, Building, Floor, FloorDetail, Placement, PlanImage, RackView } from "./types";

const id = (v: string) => encodeURIComponent(v);

export const floorsApi = {
  buildings: () => api.get<Building[]>("/buildings"),
  createBuilding: (body: { code: string; name: string }) => api.post<Building>("/buildings", body),
  floor: (floorId: string) => api.get<FloorDetail>(`/floors/${id(floorId)}`),
  types: () => api.get<AssetType[]>("/asset-types"),
  asset: (assetId: string) => api.get<Asset>(`/assets/${id(assetId)}`),
  updateAsset: (assetId: string, body: Record<string, unknown>) => api.patch<Asset>(`/assets/${id(assetId)}`, body),
  events: (assetId: string) => api.get<AssetEvent[]>(`/assets/${id(assetId)}/events`),
  rack: (rackId: string) => api.get<RackView>(`/racks/${id(rackId)}`),
  /** each device's own latest temperature on the floor (heat mode) */
  temps: (floorId: string) => api.get<Record<string, number>>(`/floors/${id(floorId)}/temps`),
  rackLabel: (rackId: string, body: { title: string; subtitle: string }) =>
    api.patch<RackView>(`/racks/${id(rackId)}/label`, body),
  createAsset: (body: Record<string, unknown>) => api.post<Asset>("/assets", body),
  deleteAsset: (assetId: string, version: number, reason: string) =>
    api.del(`/assets/${id(assetId)}`, { version, reason }),
  placement: (assetId: string) => api.get<Placement>(`/assets/${id(assetId)}/placement`),
  createFloor: (body: { building_id: string; level: number; name: string; width_m: number; depth_m: number; height_m: number }) =>
    api.post<Floor>("/floors", body),
  place: (assetId: string, body: Record<string, unknown>) => api.put<Placement>(`/assets/${id(assetId)}/placement`, body),
  swap: (rackId: string, body: { a: string; a_version: number; b: string; b_version: number }) =>
    api.post<RackView>(`/racks/${id(rackId)}/swap`, body),
  uploadPlanImage: (floorId: string, file: File) => api.upload<PlanImage>(`/floors/${id(floorId)}/plan-image`, file),
  updatePlanImage: (imageId: string, body: Partial<PlanImage> & { version: number }) =>
    api.patch<PlanImage>(`/plan-images/${id(imageId)}`, body),
};
