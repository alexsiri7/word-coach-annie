# Setup & Deployment

This document covers running Word Coach Annie in production and development, configuring environment variables, and maintaining the database.

## Prerequisites

- Docker and Docker Compose
- Git

That's it — everything runs inside the container. Do not run `npm` or `node` commands on the host.

---

## Production Deployment

Production and staging run on Railway, which builds the root `Dockerfile` from source; see [TECH_STACK.md](TECH_STACK.md#hosting). There is no self-hosted production stack.

---

## Environment Variables

Copy `.env.example` to `.env.local` and configure:

### Required

| Variable | Description |
|----------|-------------|
| `API_TOKEN` | Strong random token for API authentication. **Required if the app is exposed to the internet.** Production refuses to start unless `API_TOKEN` or `GOOGLE_CLIENT_ID` is set. Generate: `openssl rand -hex 32` |

### AI Chat (required for AI features)

| Variable | Description | Default |
|----------|-------------|---------|
| `AI_API_KEY` | API key for your AI provider | — |
| `AI_API_BASE_URL` | Base URL for OpenAI-compatible provider | `https://api.openai.com/v1` |
| `AI_MODEL` | Model name | `gpt-4o` |

The app works with any OpenAI-compatible provider (OpenAI, Anthropic via proxy, Requesty, Ollama, etc.). You can also configure these in the app UI after setup.

### Google Integration (optional)

| Variable | Description |
|----------|-------------|
| `GOOGLE_CLIENT_ID` | Google OAuth client ID (from Google Cloud Console) |
| `GOOGLE_CLIENT_SECRET` | Google OAuth client secret |
| `GOOGLE_REDIRECT_URI` | OAuth callback URL (e.g., `https://yourdomain.com/api/auth/google/callback`) |

Required for: Google sign-in and Google Docs export.

`APP_BASE_URL` (e.g., `https://yourdomain.com`) sets the public origin used in absolute URLs — the MCP OAuth discovery metadata and calendar feed links. When unset, the origin of `GOOGLE_REDIRECT_URI` is used; without either, those endpoints return an error.

#### OAuth Consent Screen Setup

To allow any Google account to sign in (not just test users), the OAuth consent screen must be published:

1. Go to [Google Cloud Console → APIs & Services → OAuth consent screen](https://console.cloud.google.com/apis/credentials/consent)
2. Fill in the required fields:
   - **App name**: Word Coach Annie
   - **User support email**: your email
   - **App homepage**: your deployed URL (e.g., `https://yourdomain.com`)
   - **Privacy policy link**: `https://yourdomain.com/privacy`
   - **Authorized domains**: your domain
3. Under **Scopes**, add: `openid`, `email`, `profile`
4. **Publish the app**: Click "PUBLISH APP" to move from Testing to In Production
   - In Testing mode, only manually added test users (max 100) can sign in
   - In Production mode, any Google account can sign in
   - An "unverified app" warning appears until Google verifies the app — users can still proceed by clicking "Advanced" → "Go to app"
   - Full verification (removes the warning) requires Google review — submit via the consent screen page if needed

> **Note:** The privacy policy page at `/privacy` must be accessible at your public URL before Google will accept the verification request.

### Security

| Variable | Description |
|----------|-------------|
| `ENCRYPTION_KEY` | Key for encrypting stored secrets at rest: AI API keys, Google and Hashnode tokens, and calendar feed URLs. Generate: `openssl rand -hex 32`. **Required** when storing any of them; set `ALLOW_PLAINTEXT_STORAGE=true` in local dev to opt out. Production ignores that opt-out and refuses to start while it is set. Values stored as plaintext under the opt-out are encrypted by `scripts/reencrypt.mjs` on the next container start once `ENCRYPTION_KEY` is set. |
| `ENCRYPTION_KEY_PREVIOUS` | Optional. Comma-separated older encryption keys, used only to decrypt values written before a rotation. See [Rotating ENCRYPTION_KEY](#rotating-encryption_key). |
| `JWT_SECRET` | JWT signing key for Google OAuth sessions. Generate: `openssl rand -hex 32`. **Required** when auth is enabled and must be at least 32 characters; there is no fallback. Production refuses to start if `JWT_SECRET`, `API_TOKEN` or `ENCRYPTION_KEY` is set but shorter than 32 characters. |
| `ALLOWED_EMAILS` | Comma-separated list of Google emails allowed to sign in. With Google sign-in on, an unset or empty list lets no one in. |
| `OAUTH_ALLOWED_REDIRECT_HOSTS` | Comma-separated exact hostnames that MCP clients may register as HTTPS `redirect_uris` via `/oauth/register`. Loopback (`localhost`, `127.0.0.1`, `[::1]`) over `http`/`https` is always allowed. When unset or empty: `claude.ai`. Add a host here to support another web MCP connector. |

> **Migration note:** Prior to this release, `ENCRYPTION_KEY` fell back to `API_TOKEN`. This fallback has been removed for security. If you relied on it, set `ENCRYPTION_KEY` explicitly before upgrading. Generate one with: `openssl rand -hex 32`

#### Rotating ENCRYPTION_KEY

`ENCRYPTION_KEY` protects stored Google OAuth tokens, Hashnode tokens, AI API keys and calendar feed URLs. To change it without unlinking those accounts:

1. Generate a new key: `openssl rand -hex 32`.
2. Set the new key as `ENCRYPTION_KEY` and move the old one into `ENCRYPTION_KEY_PREVIOUS` (comma-separate several old keys if needed).
3. Deploy. On startup the container runs `scripts/reencrypt.mjs`, which rewrites every stored value from a previous key to the new one. If the sweep fails, the container exits instead of starting the app. You can also run `node scripts/reencrypt.mjs` by hand. Values are also rewritten whenever the app reads them.
4. Check the `reencrypt:` summary in the logs. After a successful run every value that could be decrypted is under the new key. `undecryptable` counts values no configured key can decrypt.
5. Remove `ENCRYPTION_KEY_PREVIOUS` and redeploy.

A stored value that no configured key can decrypt is treated as disconnected: the user is asked to re-link that account or re-enter that API key. A calendar feed URL is the exception: calendars already subscribed keep working, but Settings cannot show the URL until the key is restored or the URL is regenerated. The value is never deleted, so restoring the missing key in `ENCRYPTION_KEY_PREVIOUS` recovers it. Do not switch `ENCRYPTION_KEY` back to the old key after values have been rewritten; roll forward instead.

### Optional

| Variable | Description |
|----------|-------------|
| `REDIS_URL` | Redis connection URL for distributed rate limiting (e.g. `redis://localhost:6379`). When unset, rate limiting uses a per-process in-memory store. Production requires `rediss://` (startup refuses `redis://`). The server must speak RESP3 (Redis 6+ / `HELLO 3`): ioredis 6 negotiates RESP3 by default and does not fall back, and because every limit is counted in each process's memory while Redis checks fail, a RESP2-only server would silently leave the limits per-process instead of shared. |
| `MCP_ALLOW_DESTRUCTIVE` | Set `true` to enable destructive tools (delete tools) in MCP and delete tools in the in-app AI chat. Default: `false` |
| `GITHUB_FEEDBACK_TOKEN` | GitHub personal access token with `issues:write` for the feedback repo |
| `GITHUB_FEEDBACK_REPO` | GitHub repo for feedback issues (e.g., `myorg/myrepo`) |

---

## Tracing (Phoenix)

The `phoenix` service in `docker-compose.dev.yml` collects OpenTelemetry traces from the dev server:

- The UI is at `http://127.0.0.1:6006`.
- Tool-call spans record tool name, category, status, and input/output lengths — never tool content. `initTelemetry` also sets `ADK_CAPTURE_MESSAGE_CONTENT_IN_SPANS=false`, so the ADK library's own spans omit LLM requests, responses and tool arguments.

---

## Development

Use the dev compose file, which builds locally with hot reload:

```bash
# Build and start with hot reload
docker compose -f docker-compose.dev.yml up

# Or in detached mode
docker compose -f docker-compose.dev.yml up -d
```

The dev setup mounts the source directory into the container, so file changes are reflected immediately without rebuilding.

**Run commands inside the container:**

```bash
docker compose -f docker-compose.dev.yml exec app npm run test:run      # Tests
docker compose -f docker-compose.dev.yml exec app npm run typecheck     # TypeScript
docker compose -f docker-compose.dev.yml exec app npm run lint          # ESLint
docker compose -f docker-compose.dev.yml exec app npm run build         # Production build check
docker compose -f docker-compose.dev.yml exec app npx prisma studio     # Database browser (port 5555)
```

---

## Database

### Location

`./data/word-coach-annie.db` — SQLite file persisted via Docker volume mount.

### Schema Changes (CRITICAL)

**NEVER run `prisma db push` or `prisma migrate reset` on a database with real data.** These commands can drop and recreate tables, destroying everything.

Safe migration procedure:
```bash
# 1. Write the migration SQL
cat > migration.sql << 'EOF'
ALTER TABLE "SomeTable" ADD COLUMN "newColumn" TEXT;
EOF

# 2. Apply it
docker compose -f docker-compose.dev.yml exec app sqlite3 data/word-coach-annie.db < migration.sql

# 3. Update prisma/schema.prisma to match

# 4. Regenerate the client (safe — does not touch the DB)
docker compose -f docker-compose.dev.yml exec app npx prisma generate
```

### Staging database role

Staging runs as the `annie_staging` role in the `annie_staging` schema, like its siblings
`reli_staging` and `filmduel_staging` on the same database. Its tables are not in `public`.

Provision it once, as the database admin in `psql`. This is not idempotent; it is meant to
run a single time:

```sql
CREATE ROLE annie_staging LOGIN;
\password annie_staging
-- lets a non-superuser admin (e.g. Supabase's postgres) create a schema owned by the role
GRANT annie_staging TO CURRENT_USER;
CREATE SCHEMA annie_staging AUTHORIZATION annie_staging;
```

Generate the password with `openssl rand -hex 32` (hex, so it needs no URL encoding) and
enter it at the `\password` prompt.

Then, in a single change to the Railway staging service:

- set `DATABASE_SCHEMA=annie_staging`;
- set `DATABASE_URL` to the current URL with only the user and password replaced. Keep the
  host, port and query parameters: production startup refuses a URL without an encrypting
  `sslmode`. On the Supabase pooler the user is `annie_staging.<project-ref>`;
- remove `DIRECT_DATABASE_URL` if it is set.

The staging deploy must already run a `scripts/migrate.mjs` that skips `CREATE SCHEMA IF
NOT EXISTS` for an existing schema; otherwise the first boot fails on the init migration
with `permission denied for database`. That boot applies every migration into
`annie_staging`. Until it holds data, `/api/health` reports `degraded` (HTTP 503), which the
staging monitors tolerate.

The old staging tables stay in `public`, owned by the admin, and can be dropped later.

### Backups

The database is backed up automatically every 6 hours:
- **Local**: `/mnt/steam-fast/backups/annie/` (7-day rotation)
- **Cloud**: Google Drive via rclone (`gdrive:backups/gas-town/annie/`)
- **Failure alerts** (optional): Export `NTFY_URL` in the cron/server environment to receive a push notification via ntfy.sh when the backup git push fails.

Manual backup:
```bash
cp data/word-coach-annie.db data/word-coach-annie.db.bak
```

### Removing orphaned game-report screenshots

Deleting a project or an account removes its game-report screenshots from storage on a best-effort basis after the database rows are deleted. A screenshot can still be left behind — by projects deleted before #2115, by a failed storage purge, or by a report saved during the deletion. The owner runs this sweep after #2115 is live in production, and can rerun it later to remove any screenshots left behind (deleted files cannot be recovered):

1. From the repo root, with production's `DATABASE_URL`, `DATABASE_SCHEMA`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` and `R2_BUCKET` (if set) in the environment, run the dry run with `NODE_ENV=production` (so the database connection verifies its TLS certificate); it deletes nothing:
   ```bash
   NODE_ENV=production npx tsx scripts/sweep_orphaned_report_files.ts
   ```
2. Check that the bucket, database host and schema it prints are production's, and that the number of projects found is plausible. A bucket paired with another environment's database, or with an old copy of its own, makes live screenshots look orphaned.
3. Run it with `--delete`, then once more without (`NODE_ENV=production` on every step). The last run should report 0 orphaned files:
   ```bash
   NODE_ENV=production npx tsx scripts/sweep_orphaned_report_files.ts --delete
   NODE_ENV=production npx tsx scripts/sweep_orphaned_report_files.ts
   ```
4. Open a live project's Reports screen and confirm its screenshots still load.

It refuses to run when none of the bucket's projects is in the database. Staging has its own bucket and schema; repeat the same procedure (keeping `NODE_ENV=production` for certificate verification) with staging's values if needed.

### Recovering from agent edits

The MCP server does not snapshot the database. Undo an agent's edit to a scene with `get_scene_versions` / `restore_scene_version`; whole-database recovery is Supabase point-in-time recovery (Supabase Dashboard → Database → Backups).

---

## CI/CD Pipeline

GitHub Actions runs on every push to `main`:

1. **Quality gates** (parallel):
   - TypeScript check (`tsc --noEmit`)
   - Lint (`eslint src/`)
   - Build (`next build`)
   - Tests with coverage (Vitest + `@vitest/coverage-v8`)

2. **Deploy** (only on `main`, after gates pass):
   - Connect to server via Tailscale VPN
   - SSH to `100.120.193.82`
   - Pull latest image + restart containers

3. **Monitoring & alerting** (continuous):
   - `uptime.yml` — polls production and staging health endpoints every 5 minutes; fires ntfy.sh alert on failure
   - `staging-smoke.yml` — runs after every deploy; triggers automatic rollback and ntfy.sh alert if staging health check fails
   - Set the `NTFY_URL` GitHub Actions secret to enable push notifications for both workflows

Branch protection on `main` requires all quality gates to pass.

### Monitoring Secrets (optional)

These secrets enable the backup freshness monitoring job in `.github/workflows/uptime.yml`.
If absent, the job skips silently with a warning.

| Secret | Required | Description |
|--------|----------|-------------|
| `SUPABASE_PROJECT_REF` | No | Supabase project ref for backup freshness monitoring |
| `SUPABASE_ACCESS_TOKEN` | No | Supabase Management API access token for backup freshness monitoring |

---

## MCP Server (for AI Agents)

### Claude Desktop

Add to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "word-coach-annie": {
      "command": "docker",
      "args": ["compose", "exec", "-T", "app", "npx", "tsx", "src/mcp/index.ts"]
    }
  }
}
```

### Gemini CLI

The project root includes a `.gemini/` configuration that auto-connects Gemini CLI to the MCP server:

```bash
gemini   # Run from project root; auto-connects to MCP
```

### Claude Code CLI

The project includes `.claude/settings.json` that auto-connects Claude Code to the MCP server with non-destructive tools pre-approved (no confirmation prompts):

```bash
claude   # Run from project root; auto-connects to MCP
```

### HTTP Proxy

For web-based MCP clients, the app exposes an HTTP MCP proxy at `POST /api/mcp`.

### Destructive Tools

By default, destructive MCP tools (delete operations) are hidden. Enable them:

```
MCP_ALLOW_DESTRUCTIVE=true
```

This flag also gates the in-app AI chat's delete tools.

---

## Troubleshooting

**Container won't start**: Check `docker compose -f docker-compose.dev.yml logs app`. Most common cause: missing required env vars.

**Database errors**: Ensure `./data/` directory exists and is writable. The container creates `word-coach-annie.db` on first start.

**AI chat not working**: Verify `AI_API_KEY` and `AI_API_BASE_URL` are set (or configured in the app UI under Settings → AI).

**Google OAuth failing**: Verify `GOOGLE_REDIRECT_URI` matches exactly what's configured in Google Cloud Console. In local dev, use `http://localhost:3000/api/auth/google/callback`.
