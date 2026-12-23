import { api } from "./client";
import type { UserRef } from "./types";

/** A comment on an asset. `body` is null once deleted. Always render with textContent. */
export interface Comment {
  id: string; asset_id: string; author: UserRef; body: string | null; created_at: string;
  edited_at: string | null; deleted_at: string | null; deleted_by_name: string | null;
}

const id = encodeURIComponent;
export const commentsApi = {
  list: (assetId: string) => api.get<Comment[]>(`/assets/${id(assetId)}/comments`),
  add: (assetId: string, body: string) => api.post<Comment>(`/assets/${id(assetId)}/comments`, { body }),
  edit: (commentId: string, body: string) => api.patch<Comment>(`/comments/${id(commentId)}`, { body }),
  remove: (commentId: string) => api.del(`/comments/${id(commentId)}`),
};
