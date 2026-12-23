# Stand-ALone IT Ops — guide for contributors and AI assistants

Web app for an IT team: building and floor plans in 2D/3D, IT assets and racks placed on them, an asset register,
ping/TCP/HTTP monitoring with alerts, reports (CSV/Excel/PDF), full change history with rollback, users/roles/2FA.

- Backend: Python 3.12 · FastAPI · SQLAlchemy 2 · PostgreSQL 16 (`backend/`)
- Frontend: TypeScript (strict) · Vite · Three.js, no UI framework (`frontend/`)
- UI text is Thai. Code, comments and commit messages are English.

## Commands

```bash
./dev.sh                                         # backend :8000 + frontend :5173 + monitor
cd backend  && uv run pytest -q && uv run ruff check . && uv run mypy app
cd frontend && npm run typecheck && npm run lint && npx vitest run
cd frontend && npm run test:e2e                  # own servers on :8011/:5184 and the *_test database
docker compose up -d                             # the whole stack (see README)
```

## Code map

- `backend/app/api/` thin routers → `services/` business rules → `models/`. Permissions: `require_perm("x")`,
  the one table is `app/auth/permissions.py` (tests check it cell by cell).
- Every write is recorded: `app/revisions.py` (ORM `after_flush`, powers rollback) and `audit_log` (`app/audit.py`).
  Optimistic locking with a `version` column → HTTP 409.
- `app/monitor/` the monitoring process (separate from the web server) · `app/dbops/` backup / verify / restore ·
  `app/seed/` admin account and the demo building.
- `alembic/versions/0001_baseline.sql` is the starting schema; every change after it is a new migration that can
  downgrade.
- `frontend/src/scene/` Three.js · `plan2d/` the SVG plan editor · `ui/` shell and panels · `ui/kit/` shared
  components · `pages/` full pages · `lib/branding.ts` name/company from the server.
- Build DOM with `h()` / `s()` from `lib/dom.ts` only — no `innerHTML`, no `style` attribute (strict CSP, tested).

## Rules

- Branding is configuration (`APP_NAME`, `COMPANY_NAME`, `TIMEZONE`, logo file), never a hard-coded name.
- Never commit `.env`, passwords or tokens. Never weaken or skip a failing test to get green.
- Don't ping a device more often than every 30 seconds; don't invent sensor or status data.
- New behaviour comes with a test; a bug fix with a test that failed before the fix.
