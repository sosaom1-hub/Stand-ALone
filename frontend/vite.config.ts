import { defineConfig } from "vitest/config";

/** The app's Content-Security-Policy — the same string as backend/app/security.py APP_CSP (a test checks). */
const APP_CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
/** e2e runs the dev server under that policy; Vite's own dev <style>/<script> tags carry this nonce. */
const E2E_NONCE = "itops-e2e";
const e2eCsp = APP_CSP.replace("script-src 'self'", `script-src 'self' 'nonce-${E2E_NONCE}'`)
  .replace("style-src 'self'", `style-src 'self' 'nonce-${E2E_NONCE}'`);

// `vite --mode e2e` (Playwright) talks to the e2e backend on :8011 so it never touches the dev servers,
// and serves the app under the production CSP so a violation fails e2e (e2e/csp.spec.ts).
export default defineConfig(({ mode }) => ({
  ...(mode === "e2e" ? { html: { cspNonce: E2E_NONCE } } : {}),
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    ...(mode === "e2e" ? { headers: { "Content-Security-Policy": e2eCsp } } : {}),
    proxy: { "/api": { target: mode === "e2e" ? "http://127.0.0.1:8011" : `http://127.0.0.1:${(process as unknown as { env: Record<string, string | undefined> }).env["API_PORT"] ?? "8000"}`, changeOrigin: false } },
  },
  // assetsInlineLimit 0: fonts and images stay files, never data: URIs the CSP would block (as in dev)
  // FE.1: three.js in its own chunk (cached across releases, loaded only after login); at ~630 kB it is the one
  // chunk over Vite's 500 kB default and cannot be split, so the limit sits just above it
  build: { outDir: "../backend/app/static", emptyOutDir: true, sourcemap: true, assetsInlineLimit: 0, chunkSizeWarningLimit: 650,
    rolldownOptions: { output: { codeSplitting: { groups: [{ name: "three", test: /node_modules[\\/]three[\\/]/ }] } } } },
  // tokens.css is read as text by the contrast test
  test: { environment: "jsdom", include: ["tests/**/*.test.ts"], setupFiles: ["tests/setup-lazy.ts"], css: { include: [/tokens\.css/] } },
}));
