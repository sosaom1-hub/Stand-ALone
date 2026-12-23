/** FE.1: after a release the old hashed chunks are gone, so an open tab's import() of a page fails. Reload once
 * to get the new index; the sessionStorage flag stops a loop when the chunk is missing for another reason. */
const KEY = "itops-chunk-reload";

/** Reloads (and returns true) unless this tab already reloaded for a missing chunk. */
export function reloadForNewRelease(reload: () => void = () => location.reload()): boolean {
  if (sessionStorage.getItem(KEY)) return false;
  sessionStorage.setItem(KEY, "1");
  reload();
  return true;
}

/** A chunk loaded: a later release may reload again. */
export function chunkLoaded(): void {
  sessionStorage.removeItem(KEY);
}
