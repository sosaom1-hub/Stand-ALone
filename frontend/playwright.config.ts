import { defineConfig } from "@playwright/test";

/**
 * E2E + visual baselines. Runs its own servers on :8011 (API, *test* database) and :5184 (Vite),
 * so the dev servers on :8000/:5173 and the real database are never touched.
 * Uses the Chrome installed on this Mac (no browser download).
 */
const API = "http://127.0.0.1:8011";
const WEB = "http://127.0.0.1:5184";
const PERF = Boolean((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env["PERF"]);

export default defineConfig({
  testDir: "e2e",
  snapshotPathTemplate: "e2e/__screenshots__/{testFileName}/{arg}-{projectName}{ext}",
  fullyParallel: false,
  workers: 1, // one shared database
  retries: 0,
  reporter: [["list"]],
  timeout: 60_000,
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.005, animations: "disabled", caret: "hide" } },
  use: {
    baseURL: WEB,
    channel: "chrome",
    headless: true,
    locale: "th-TH",
    timezoneId: "Asia/Bangkok",
    // software WebGL keeps screenshots identical everywhere; PERF=1 uses the real GPU to measure fps
    launchOptions: { args: PERF ? [] : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] },
    trace: "retain-on-failure",
  },
  projects: [
    { name: "desktop", use: { viewport: { width: 1440, height: 900 } }, testIgnore: /(server-room|thresholds|hosts|values-from-grafana|zabbix-bridge|mfa)\.spec/ },
    { name: "laptop", use: { viewport: { width: 1024, height: 768 } }, grep: /@visual/, testIgnore: /(server-room|thresholds|hosts|values-from-grafana|zabbix-bridge|mfa)\.spec/ },
    { name: "phone", use: { viewport: { width: 390, height: 844 } }, grep: /@visual/, testIgnore: /(server-room|thresholds|hosts|values-from-grafana|zabbix-bridge|mfa)\.spec/ },
    // adds floor 2 to the test database, which the other projects' screenshots must not see: runs after them all
    { name: "server-room", use: { viewport: { width: 1440, height: 900 } }, testMatch: /(server-room|thresholds|hosts|values-from-grafana|zabbix-bridge|mfa)\.spec/,
      dependencies: ["desktop", "laptop", "phone"] },
  ],
  webServer: [
    {
      // reset the test DB, then serve the API against it
      command:
        "cd ../backend && export UPLOAD_DIR=\"$PWD/../frontend/.e2e-uploads\" IMPORT_DIR=\"$PWD/../frontend/.e2e-uploads/imports\" BACKUP_DIR=\"$PWD/../frontend/.e2e-uploads/backups\" COOKIE_SECURE=false ALERT_MAILBOX=it@example.com && " +
        "export DATABASE_URL=\"$(uv run python -c 'from app.config import get_settings; print(get_settings().test_database_url)')\" && " +
        "uv run python -m tests.e2e_reset && exec uv run uvicorn app.main:app --host 127.0.0.1 --port 8011",
      url: API + "/api/v1/health",
      reuseExistingServer: false,
      timeout: 90_000,
      stdout: "ignore",
    },
    {
      command: "exec npx vite --mode e2e --port 5184 --strictPort",
      url: WEB,
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
