# Annie (Word Coach) Tech Stack

## Architecture Overview

Annie is a full-stack writing tool built on Next.js with a rich text editor,
hierarchical story structure, world-building tools, and AI chat integration.

```
┌─────────────────────────────────────────────┐
│              Next.js 16 (App Router)        │
│  ┌──────────────────┐  ┌─────────────────┐ │
│  │  React 19 SPA    │  │  API Routes     │ │
│  │  Tiptap Editor   │  │  (/api/*)       │ │
│  │  Shadcn/ui       │  │  Prisma ORM     │ │
│  └──────────────────┘  └─────────────────┘ │
│                              │              │
│                         ┌────┴────┐         │
│                         │ Postgres│         │
│                         │(Supabase│         │
│                         └─────────┘         │
└─────────────────────────────────────────────┘
         │                          │
      Railway                    OpenAI
      (hosting)              (AI, configurable)
```

## Backend

| Component | Technology | Details |
|-----------|-----------|---------|
| Framework | Next.js 16.2.6 | App Router, API routes; `next dev` uses Turbopack (Next.js 16 default); production `npm run build` uses `--webpack` because next-pwa's service-worker generation is a webpack plugin (#1735), and `scripts/check-service-worker.mjs` fails the build if `public/sw.js` is missing; `asyncWebAssembly: true, layers: true` enabled in webpack config for harper.js WASM support |
| Runtime | Node.js 20 | Docker base: `node:20-slim` |
| Language | TypeScript 5.7.3 | Strict mode |
| ORM | Prisma 7.6.0 | Type-safe DB access with `@prisma/adapter-pg` |
| Database | PostgreSQL 16 | Via Supabase (connection pooler, port 6543) |
| Validation | Zod 4.4.3 | Schema validation; MCP server uses `@ts-nocheck` due to Zod v4 / MCP SDK type incompatibility (tracked in #614) |
| AI | Google AI + @google/adk 0.6 | Gemini 2.0 Flash via native ADK integration |
| PDF Export | @react-pdf/renderer | Server-side PDF generation from React components |
| EPUB Export | epub-gen-memory | Server-side EPUB 3 generation from HTML chapters |
| DOCX Export | docx | Server-side DOCX generation (OOXML); Arial font, LEFT alignment |
| Google APIs | googleapis | Google Docs export, Drive |
| OAuth | google-auth-library | Google authentication |
| MCP | @modelcontextprotocol/sdk | AI tool integration server |
| Metrics | prom-client 15.1.3 | Prometheus metrics registry; exposed via `GET /api/metrics` |

### Database Schema (Prisma)

Core models for hierarchical story structure:

| Model | Purpose |
|-------|---------|
| Project | Top-level story/article container |
| StructureNode | Hierarchical nodes (acts, chapters, scenes) |
| ContentVersion | Versioned scene content with word counts |
| StoryObject | Characters, items, locations within a project |
| Universe | Shared world across projects |
| WorldObject | Characters, locations, world elements (universe-level) |
| Relationship | Typed connections between any entities |
| Annotation | Inline comments on scenes |
| ChatMessage | AI chat history per project |
| GoogleDocExport | Export tracking for Google Docs sync |
| GoogleCredential | OAuth token storage |
| MediumCredential | Medium API token storage |
| MediumExport | Medium publish tracking |
| WorldObjectTimelineEntry | Timeline events for world objects |
| LocationImage | Images attached to a location story object (files in a Cloudflare R2 bucket) |
| LocationMap | Top-down sketch of a location (size, optional background image, item list) |

## Frontend

| Component | Technology | Details |
|-----------|-----------|---------|
| Framework | React 19.0 | Latest React with App Router |
| UI Library | Shadcn/ui | Built on Radix UI primitives |
| Rich Text Editor | Tiptap 3.23 | Extensible editor (bubble menu, highlight, placeholder) |
| Spell/Grammar Check | harper.js 2.7.0 | Client-side WASM linter; Tiptap extension with ProseMirror decorations and standalone lazy-loaded wrapper (`src/lib/linting/harper-linter.ts`) |
| Icons | Lucide React | Icon library |
| Styling | Tailwind CSS 3.4 | With tailwind-animate, tailwind-merge, CVA |
| XSS Protection | DOMPurify | HTML sanitization |
| State | React hooks | No external state library |
| PWA | next-pwa | App-shell navigation caching (NetworkFirst, 5s timeout), no caching of authenticated API responses (MED-17); OAuth and `/api/auth/*` NetworkOnly; offline fallback page at `/offline` |

### Key UI Features
- Hierarchical outline tree (acts → chapters → scenes)
- Rich text scene editor with beat annotations
- Inline spell/grammar checking with one-click suggestions (harper.js, togglable per session)
- Focus mode for distraction-free writing
- World-building panels (characters, locations, timelines)
- AI chat panel per project
- PDF and EPUB download from reader view
- Google Docs export
- Medium publishing (draft/public/unlisted)
- Search across scenes and story objects
- Mobile-responsive layout

## Infrastructure

### Hosting

| Environment | URL | Platform |
|-------------|-----|----------|
| Production | `annie.interstellarai.net` | Railway |
| Staging | `word-coach-annie-staging.up.railway.app` | Railway |
| Database | Supabase PostgreSQL | Port 6543 (transaction pooler) |

### Docker

Three-stage multi-stage build (`Dockerfile`):

1. **deps** — Install npm dependencies, generate Prisma client
2. **builder** — Build Next.js with `output: "standalone"`
3. **runner** — Node 20-slim with standalone build + Prisma + migrations

The container runs migrations on startup (`node scripts/migrate.mjs`)
then starts the app (`node server.js`). The migration runner refuses
destructive DDL (DROP/TRUNCATE) if the database has live data.

The local dev stack (`docker-compose.dev.yml`) adds:
- **Phoenix** (arizephoenix/phoenix:6006) — OpenTelemetry tracing

### CI/CD (GitHub Actions)

```
Push/PR → CI (ci.yml)
  ├─ Lint & Typecheck (ESLint + tsc)
  ├─ Unit Tests (Vitest + PostgreSQL 16)
  ├─ E2E Integration Tests (Playwright)
  └─ Docker Build validation

CI passes on main → Staging → Production Pipeline (staging-smoke.yml)
  ├─ Staging E2E Tests (Playwright against staging)
  ├─ Deploy to Production (promote staging image via Railway GraphQL API)
  ├─ Production Health Check (poll /api/health, max 10 min)
  └─ Rollback (auto-rollback via Railway API + GitHub issue if unhealthy)

Every 5 min → Uptime Monitor (uptime.yml)
  ├─ Production Health Check (annie.interstellarai.net/api/health)
  └─ Staging Health Check (word-coach-annie-staging.up.railway.app/api/health)
```

**Deploy pipeline:** Staging must have a successful deployment. The pipeline
fetches the staging image via Railway's GraphQL API and deploys it to
production. Requires `RAILWAY_TOKEN`, `RAILWAY_STAGING_SERVICE_ID`,
`RAILWAY_STAGING_ENVIRONMENT_ID`, `RAILWAY_PRODUCTION_SERVICE_ID` as
GitHub Actions secrets.

### Testing

| Tool | Purpose |
|------|---------|
| Vitest | Unit + integration tests (against PostgreSQL 16) |
| @vitest/coverage-v8 | Coverage reporting |
| Playwright | E2E and visual regression tests |
| ESLint | Linting with @typescript-eslint |

Visual regression screenshots live in `e2e/visual.spec.ts-snapshots/`.

### Code Quality
- **ESLint**: Modern flat config (eslint.config.mjs)
- **TypeScript**: Strict mode enabled
- **Branch protection**: main requires CI check

## Environment Variables

| Variable | Purpose | Required |
|----------|---------|----------|
| `DATABASE_URL` | PostgreSQL connection (Supabase, port 6543); production requires an encrypting `sslmode`; use `sslmode=verify-full&sslrootcert=certs/supabase-prod-ca-2021.crt` (verifies Supabase's certificate; see `.env.example`) | For data access (startup does not refuse a missing value: migrations are skipped with a warning and database-backed routes fail) |
| `GOOGLE_CLIENT_ID` | OAuth for Docs export | No (production requires it unless `API_TOKEN` is set) |
| `GOOGLE_CLIENT_SECRET` | OAuth secret | No |
| `GOOGLE_REDIRECT_URI` | OAuth callback | No |
| `APP_BASE_URL` | Public origin for absolute URLs (OAuth metadata, calendar feed) | No (falls back to the `GOOGLE_REDIRECT_URI` origin; one of the two must be set) |
| `GEMINI_API_KEY` | Google AI (Gemini) API key | No (configure in Settings UI) |
| `AI_MODEL` | Gemini model name (default: `gemini-2.0-flash-001`) | No |
| `ALLOWED_EMAILS` | Access control (comma-separated); with Google sign-in, unset or empty lets no one in | With Google sign-in |
| `API_TOKEN` | Request authentication (32-byte hex) | Recommended (production requires it unless `GOOGLE_CLIENT_ID` is set) |
| `JWT_SECRET` | OAuth session signing | No |
| `ENCRYPTION_KEY` | Data-at-rest encryption | Production |
| `ENCRYPTION_KEY_PREVIOUS` | Older encryption keys, decrypt-only (key rotation) | No |
| `R2_ACCOUNT_ID` / `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` | Private Cloudflare R2 bucket for location images and snapshots; the keys are an R2 API token scoped to that bucket (server only, never `NEXT_PUBLIC`) | No (image upload and image URLs answer 503 without them) |
| `R2_BUCKET` | Bucket name (default: `annie-location-images`) | No |
| `SENTRY_ORG` / `SENTRY_PROJECT` / `SENTRY_AUTH_TOKEN` | Error tracking | No |
| `RAILWAY_TOKEN` | Railway API (for deploy pipeline) | CI only |
| `RAILWAY_STAGING_SERVICE_ID` | Staging service ID | CI only |
| `RAILWAY_STAGING_ENVIRONMENT_ID` | Staging environment ID | CI only |
| `RAILWAY_PRODUCTION_SERVICE_ID` | Production service ID | CI only |

See `.env.example` for the full list.

## External Services

| Service | Purpose | Auth |
|---------|---------|------|
| Supabase PostgreSQL | Production database | Connection string |
| Cloudflare R2 | Location images and snapshots (private bucket, presigned URLs, no egress fees) | `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` |
| Railway | Hosting (staging + production) | API token |
| Google AI | Gemini 2.0 Flash (via @google/adk) | `GEMINI_API_KEY` |
| Google Docs/Drive | Document export & sync | OAuth2 |
| Medium | Story publishing | Self-issued integration token |
| Sentry | Error tracking | Auth token |
| Phoenix | OpenTelemetry tracing (local) | None |

## Database Safety Rules

**NEVER run `prisma db push` or `prisma migrate reset` on production.**

For schema changes, use Prisma migrations:
1. Create migration: `npx prisma migrate dev --name <description>`
2. The migration runner (`scripts/migrate.mjs`) applies pending migrations on container start
3. The runner refuses destructive DDL (DROP/TRUNCATE) if the database has data
4. Run `npx prisma generate` to regenerate the client after schema changes

For emergencies: whole-database recovery is Supabase point-in-time recovery; there is no MCP snapshot tool.
