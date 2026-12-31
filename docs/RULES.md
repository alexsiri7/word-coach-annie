# Word Coach Annie - Claude Code Context

## Quick Start
At the start of each session, read these files to restore context:
1. `docs/memory-bank/activeContext.md` - What we're working on right now
2. `docs/memory-bank/progress.md` - What's done and what's next
3. `docs/memory-bank/decisionLog.md` - Why we made the choices we did

For full specs: `docs/REQUIREMENTS.md`
For tech details: `docs/memory-bank/productContext.md`
For project origins: `docs/memory-bank/projectBrief.md`

## Key Commands
- Start container: `docker compose -f docker-compose.dev.yml up -d` (from project root)
- Run command in container: `docker compose -f docker-compose.dev.yml exec app <command>`
- Run tests: `docker compose -f docker-compose.dev.yml exec app npm run test:run`
- Push DB schema: `docker compose -f docker-compose.dev.yml exec app npx prisma db push`
- View DB: `docker compose -f docker-compose.dev.yml exec app npx prisma studio`
- View logs: `docker compose -f docker-compose.dev.yml logs -f`
- Run MCP Server (manual): `docker compose -f docker-compose.dev.yml exec app npx tsx src/mcp/index.ts`
- **Gemini CLI**: Run `gemini` in project root (auto-connects to MCP)
- Punland's content validator (`src/lib/game/punland/`, not in git) is fetched by `scripts/punland-validator.mjs` before `dev`, `build`, `typecheck` and every vitest run, at the Punland commit pinned in `scripts/punland-validator.lock` and checked against the sha256 there; `npm run punland:fetch` refreshes it by hand. Passing `--with-prompt` (enabled in `dev`, `build`, `typecheck`, `vitest`, `punland:fetch` and `punland:bump`) also fetches the prompt preview's TypeScript engine closure (`src/lib/game/punland-prompt/`) and Punland's Python modules + Pyodide assets (`public/punland-prompt/`), verified against `promptSha256` in the same lock. A newer Punland validator comes in only by bumping the lock in the feature PR: `npm run punland:bump` pins Punland main (`-- <commit>` for another). A nightly workflow (`.github/workflows/punland-validator-drift.yml`) exports the live GAME project, validates it with Punland `main`'s validator, and alerts on drift. Without GitHub it fails, unless a copy is already there outside CI (kept with a warning). `PUNLAND_SRC=<punland>/frontend/src` uses a local Punland checkout instead, without the lock check.

## Workflow
1. Edit source files directly (they're volume-mounted into the container)
2. Run commands inside the container via `docker compose -f docker-compose.dev.yml exec app`
3. After completing a milestone or significant chunk of work:
   - Update `docs/memory-bank/progress.md`
   - Update `docs/memory-bank/activeContext.md`
   - Git commit with descriptive message
4. Log significant technical decisions in `docs/memory-bank/decisionLog.md`

## Rules
- Always run npm/node commands inside the container, never on host
- Tests should accompany API routes and core logic
- Keep the memory bank in `docs/memory-bank/` updated so future sessions have full context
- **MANDATORY**: Follow `.agent/workflows/dev.md` for every code change (test → change → typecheck → test → build → smoke test)
- **MANDATORY**: Follow `.agent/workflows/implement-feature.md` when implementing new features
- **Do NOT** make design decisions — if something is ambiguous, ask the user
- For future features, see `docs/FUTURE_REQUIREMENTS.md` (includes step-by-step Appendix A)

