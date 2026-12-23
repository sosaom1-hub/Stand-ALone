# Contributing

Thanks for helping! Bug reports, ideas and pull requests are all welcome. (คุยเป็นภาษาไทยได้เลยครับ)

## Getting started

1. Fork and clone, then follow **Run from source** in the [README](README.md).
2. Create a branch: `git checkout -b feat/short-name`.
3. Make the change **with a test** (`backend/tests/` with pytest, `frontend/tests/` with Vitest).
4. Run the checks before you push:

   ```bash
   cd backend  && uv run pytest -q && uv run ruff check . && uv run mypy app
   cd frontend && npm run typecheck && npm run lint && npx vitest run
   ```

5. Open a pull request that says what changed and why. Screenshots help for UI changes.

## Conventions

- Commit messages: `feat(scope): what changed`, `fix(scope): …`, `docs: …`.
- Code and comments in English; UI text in Thai (`frontend/src/i18n/th.ts` and the pages).
- Database changes are Alembic migrations that can be downgraded.
- No new dependency without a short reason in the PR.
- See [CLAUDE.md](CLAUDE.md) for the code map and the house rules (no `innerHTML`, permissions table, etc.).

## Reporting security problems

Please don't open a public issue — see [SECURITY.md](SECURITY.md).
