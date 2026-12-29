# Developer Guide

This document covers the development workflow, code conventions, testing strategy, and how to contribute to Word Coach Annie.

---

## Development Environment

All tooling runs inside Docker. Do **not** run `npm` or `node` commands on the host.

### Start Dev Server

```bash
# Build and start with hot reload (source is volume-mounted)
docker compose -f docker-compose.dev.yml up

# Detached mode
docker compose -f docker-compose.dev.yml up -d
```

### Run Commands

```bash
docker compose -f docker-compose.dev.yml exec app npm run test:run       # Unit tests (once)
docker compose -f docker-compose.dev.yml exec app npm run test           # Unit tests (watch mode)
docker compose -f docker-compose.dev.yml exec app npm run test:coverage  # With coverage
docker compose -f docker-compose.dev.yml exec app npm run typecheck      # TypeScript check
docker compose -f docker-compose.dev.yml exec app npm run lint           # ESLint
docker compose -f docker-compose.dev.yml exec app npm run build          # Production build
docker compose -f docker-compose.dev.yml exec app npx prisma studio      # DB browser (port 5555)
```

### E2E / Screenshot Tests

```bash
docker compose -f docker-compose.dev.yml exec app npm run e2e                        # All Playwright tests
docker compose -f docker-compose.dev.yml exec app npm run test:screenshots           # Visual regression only
docker compose -f docker-compose.dev.yml exec app npm run test:screenshots:update    # Update baseline PNGs
```

After UI changes: run `test:screenshots:update`, then inspect every updated PNG in `e2e/visual.spec.ts-snapshots/` before committing.

---

## Code Layout

```
src/
├── app/
│   ├── api/            # Next.js API Routes (one folder per endpoint group)
│   └── */              # Page components (App Router)
├── components/         # React UI components
│   ├── editor/         # Tiptap extensions
│   ├── focus-mode/     # Focus mode panels
│   ├── settings/       # Settings page sections, each with its own hook
│   ├── timeline/       # Timeline view
│   └── ui/             # Shadcn/ui primitives
├── lib/
│   ├── ai/             # In-app chat tool registry + executor
│   ├── controllers/    # Business logic (called by API routes and AI tools)
│   ├── export/         # Google Docs exporter
│   ├── api-auth.ts     # Request authentication helpers
│   ├── auth.ts         # Session/token management (Edge-safe)
│   ├── auth-server.ts  # Node.js-only auth (refresh tokens, blocklist)
│   ├── db.ts           # Prisma client singleton
│   ├── env.ts          # Validated env vars (Zod)
│   ├── logger.ts       # Structured logger (pino-compatible)
│   └── types.ts        # Shared TypeScript types
├── mcp/
│   ├── index.ts        # MCP server entrypoint
│   ├── tools/          # Tool implementations by category
│   └── skills.ts       # Writing skill loader (MCP Prompts)
└── __tests__/          # Vitest unit tests
```

---

## Adding an API Endpoint

1. Create `src/app/api/<route>/route.ts`
2. Import `verifyRequest` (or `verifyProjectAccess`) from `@/lib/api-auth` for auth
3. Validate input with Zod — share schemas with the controller where possible
4. Delegate business logic to a **controller** in `src/lib/controllers/`
5. Write tests in `src/__tests__/` (Vitest)
6. Update `docs/API.md` with the new endpoint

Pattern:

```typescript
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { verifyRequest } from "@/lib/api-auth";
import { MyController } from "@/lib/controllers/my-controller";

const BodySchema = z.object({ name: z.string() });

export async function POST(req: NextRequest) {
  const auth = await verifyRequest(req);
  if (!auth.ok) return auth.response;

  const body = BodySchema.safeParse(await req.json());
  if (!body.success) return NextResponse.json({ error: body.error }, { status: 400 });

  const result = await MyController.doSomething(body.data);
  return NextResponse.json(result, { status: 201 });
}
```

---

## Adding a Controller

Controllers live in `src/lib/controllers/` and contain all business logic. They use the Prisma client from `src/lib/db.ts` directly.

- Keep controllers free of HTTP concerns (no `NextRequest`, no response objects)
- Return plain objects or throw `Error` on failure

---

## Adding an MCP Tool

1. Add the implementation function to the appropriate file in `src/mcp/tools/`
2. Define the tool once with `defineTool({ name, description, parameters, destructive })` in the matching file of `src/lib/ai/tool-catalog/`, reusing shared schemas from `src/schemas/` (such as `NodeType`, `SceneStatus`, `ContentHash`) where they exist
3. Register its handler in the matching file of `src/mcp/register/` with `registerTool(ctx, thingSpec, handler)`; have the handler verify ownership itself (e.g. `assertProjectOwner`/`projectIdForNode` from `src/lib/ownership.ts`) before touching data
4. Update tool count in `docs/ARCHITECTURE.md` if registering a new tool

The MCP server uses `@modelcontextprotocol/sdk`. Tools are registered with Zod input schemas; the SDK handles JSON-Schema conversion.

For destructive tools, set `destructive: true` on the spec. The tool is always registered; `registerTool` refuses calls with an error result unless `MCP_ALLOW_DESTRUCTIVE=true`, and the in-app chat applies the same gate to the same flag.

A tool's description is shared by MCP and chat, so it must be true on both: do not name a tool the other surface lacks.

---

## Testing

### Unit Tests (Vitest)

Tests live in `src/__tests__/`. Each API handler, controller, and non-trivial utility should have a test file.

```bash
docker compose -f docker-compose.dev.yml exec app npm run test:run            # All tests
docker compose -f docker-compose.dev.yml exec app npm run test:run -- cache   # Filter by name
```

Test setup: `src/__tests__/globalSetup.ts` — creates a fresh in-memory SQLite DB for each run.

**Never mock the database** — tests use a real SQLite DB seeded per test. This is intentional to catch schema/query issues that mocks would hide.

**Game-authoring acceptance tests** (`src/__tests__/game-*.acceptance.test.ts`, #1501) are marked `it.fails` until the issue that builds each scenario makes it pass; that issue changes the mark to `it`.

### TypeScript

```bash
docker compose -f docker-compose.dev.yml exec app npm run typecheck
```

Errors block CI. Fix them before committing.

### Lint

```bash
docker compose -f docker-compose.dev.yml exec app npm run lint
```

The project uses ESLint with Next.js defaults. Auto-fix: `npm run lint -- --fix`. API URLs with interpolated values use `apiPath` (`src/lib/api-path.ts`), and lint enforces it. Pass single values only; concatenate a ready-made query string after the tagged template.

---

## Schema Changes

**NEVER run `prisma db push` or `prisma migrate reset` on a database with real data.**

Safe procedure:

```bash
# 1. Write migration SQL
cat > migration.sql << 'EOF'
ALTER TABLE "SomeTable" ADD COLUMN "newColumn" TEXT;
EOF

# 2. Apply to running DB
docker compose -f docker-compose.dev.yml exec app sqlite3 data/word-coach-annie.db < migration.sql

# 3. Update prisma/schema.prisma to match

# 4. Regenerate client (does NOT touch the DB)
docker compose -f docker-compose.dev.yml exec app npx prisma generate
```

---

## Environment Variables

See [SETUP.md](SETUP.md) for the full reference. For local dev, copy `.env.example` to `.env.local`.

The `src/lib/env.ts` module validates environment variables at startup with Zod — add new variables there when introducing new configuration.

---

## CI/CD

GitHub Actions runs on every push:

1. **Quality gates** (parallel): typecheck → lint → build → test with coverage
2. **Security audit**: `./scripts/gates.sh audit` (`npm audit --json` filtered by `scripts/audit-filter.mjs`) — fails on new moderate/high/critical advisories not in `.audit-allowlist`, on allowlist entries `npm audit` no longer reports, and when `npm audit` returns no vulnerability report (e.g. the registry is unreachable)
3. **Deploy** (main only, after gates): SSH via Tailscale to pull latest image

Branch protection on `main` requires all gates to pass. The deploy job uses `DEPLOY_SSH_KEY`, `DEPLOY_HOST`, and `TAILSCALE_AUTH_KEY` secrets.

A separate **scheduled workflow** (`supabase-disk-monitor.yml`) checks Supabase disk usage every 6 hours and opens a GitHub Issue if usage exceeds 70% of the 500 MB free-tier quota. It requires two additional repository secrets: `ANNIE_DATABASE_URL` and `RELI_DATABASE_URL` (direct-port psql URLs — see `.env.example` for format).

Another **scheduled workflow** (`punland-validator-drift.yml`) runs nightly to export the live GAME project and validate it against Punland `main`'s content validator (`scripts/punland-validator-drift.ts`), opening a `validator-drift` GitHub Issue (and optional `NTFY_URL` alert) on drift and auto-closing it once resolved. It requires two repository secrets: `ANNIE_EXPORT_TOKEN` (a personal API token with the `game-export` scope) and `ANNIE_GAME_PROJECT_ID` (the live GAME project ID). Punland `main`'s validator is unreviewed code, so the script runs it in a Docker container with no network, no secrets and read-only mounts; running the script by hand needs Docker on a Linux host (the container uses its `node_modules`), or `DRIFT_UNSANDBOXED=1` for a Punland ref you trust. Validator pin bumps are made in feature PRs via `npm run punland:bump`, never by an auto-bump workflow.


**Dependabot** opens weekly PRs for npm dependency updates (label: `dependencies`, prefix: `chore(deps)`). When upstream ships a fix for allowlisted advisories, the Audit step fails until the corresponding entries are removed from `.audit-allowlist` in the same PR.

---

## Bundle Analysis

```bash
docker compose -f docker-compose.dev.yml exec app npm run analyze
```

Runs `next build` with `@next/bundle-analyzer` and opens an interactive bundle map. Use this before shipping large dependency additions.

---

## AI Tool Registry (In-App Chat)

The in-app AI chat (`POST /api/chat`) loads tools from `src/lib/ai/adk-tools.ts` in two tiers:

- **Tier 1** (~8 tools): always loaded — project summary, outline, read/write scenes, story objects, relationships
- **Tier 2** (remaining tools): loaded on demand via a `load_toolset` meta-tool when the AI needs more capability

When adding a tool to the in-app chat:
1. Give the tool's catalog spec in `src/lib/ai/tool-catalog/` a `category` (`core` for tier 1, any other category for tier 2); a spec without one is MCP-only
2. Add its entry to `buildChatTools` in `adk-tools.ts`: `run` executes it, `access` declares the resources it touches as `ResourceRef[]` (checked by `src/lib/access/resource-access.ts` before `run`), and `ownerOnly` refuses editors. A tool that only reads a universe or world object uses the `readable*` refs; one that changes a universe, world object or timeline entry uses `universe`, `worldObject` or `timelineEntry`, which require owning the universe
3. Pass the spec's `ContentHash` field through to the controller; a `destructive` spec is gated behind `MCP_ALLOW_DESTRUCTIVE` automatically

This two-tier approach saves ~81% token overhead vs loading all tools upfront.

---

## Observability

- **Logging**: `import { logger } from "@/lib/logger"` — structured, pino-compatible
- **Error tracking**: Sentry configured in `sentry.{client,server,edge}.config.ts`
- **Tracing**: OpenTelemetry in `src/instrumentation.ts` — spans on MCP tool calls and AI chat
- **Health**: `GET /api/health` → `{"ok":true}`

---

## Contributing

1. Branch from `main`
2. Run quality gates locally before pushing: typecheck → lint → test
3. PRs must reference a GitHub issue (`Fixes #N` or `Part of #N`) — see [CLAUDE.md](../CLAUDE.md)
4. Screenshot tests: run `test:screenshots`, inspect every PNG, commit updated baselines alongside code
5. Update relevant `docs/` files when adding features or changing behavior
