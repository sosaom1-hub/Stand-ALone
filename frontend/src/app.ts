import { auth, type User } from "./api/auth";
import { ApiError } from "./api/client";
import { chunkLoaded, reloadForNewRelease } from "./lib/stale-chunk";
import { applyTheme, initialTheme } from "./lib/theme";
import { loadBranding } from "./lib/branding";
import { createAssetMobile } from "./pages/asset-mobile";
import { createMaintenanceBanner } from "./ui/maintenance-banner";
import { changePasswordView, loginView } from "./ui/login";

/** the code in a QR label's address `/a/<code>` (a broken %-escape is taken as typed) */
function labelKey(path: string): string {
  const raw = path.slice(3);
  try { return decodeURIComponent(raw); } catch { return raw; }
}

export async function start(root: HTMLElement): Promise<void> {
  applyTheme(initialTheme());
  await loadBranding();

  const showLogin = () => root.replaceChildren(loginView(route));
  const logout = async () => {
    try { await auth.logout(); } catch { /* session already gone: still go to login */ }
    showLogin();
  };
  let shown: Promise<void> = Promise.resolve(); // the shell, once its chunk has loaded
  function route(user: User): void {
    if (user.must_change_password) root.replaceChildren(changePasswordView(user, () => route({ ...user, must_change_password: false })));
    else if (location.pathname.startsWith("/a/")) root.replaceChildren(createAssetMobile(labelKey(location.pathname))); // a QR label
    else {
      const banner = createMaintenanceBanner(); // a restore in progress, or a new release (§53.2)
      // FE.1: the shell (3D scene, every page) loads after login, so the login page stays small
      shown = import("./ui/shell").then(({ shellView }) => {
        chunkLoaded();
        root.replaceChildren(shellView(user, () => void logout()), banner.el, banner.reload);
      }, (e: unknown) => { if (!reloadForNewRelease()) throw e; }); // a tab from before a release
    }
  }

  try {
    route(await auth.me());
    await shown;
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 401) console.error(e);
    showLogin();
  }
}
