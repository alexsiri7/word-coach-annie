/**
 * Centralized environment configuration.
 *
 * All env vars are defined here with Zod validation. Import `env` from this
 * module instead of using `process.env` directly. This prevents typos,
 * provides type safety, and fails fast on missing required vars.
 *
 * Reads from `process.env` on each access so tests can still mutate
 * `process.env` and see changes reflected immediately.
 *
 * NOTE: `process.env.NODE_ENV` is NOT included here — Next.js handles it
 * specially and it's inlined by the bundler.
 */
import { z } from "zod";

const envSchema = z.object({
  // Public origin for absolute URLs (OAuth metadata, calendar feed).
  // Falls back to the origin of GOOGLE_REDIRECT_URI when unset.
  APP_BASE_URL: z.url().optional(),

  // Google OAuth
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  GOOGLE_REDIRECT_URI: z.string().optional(),

  // AI Chat — Google Gemini
  GEMINI_API_KEY: z.string().optional(),
  AI_API_KEY: z.string().optional(),   // alias for GEMINI_API_KEY
  AI_MODEL: z.string().optional(),
  // Legacy aliases (deprecated)
  REQUESTY_API_KEY: z.string().optional(),
  REQUESTY_MODEL: z.string().optional(),

  // Distributed rate limiting (optional — single-instance falls back to in-memory)
  REDIS_URL: z.string().optional(),

  // Auth & Security
  API_TOKEN: z.string().optional(),
  JWT_SECRET: z.string().optional(),
  ENCRYPTION_KEY: z.string().optional(),
  ENCRYPTION_KEY_PREVIOUS: z.string().optional(), // comma-separated older keys, decrypt-only (rotation)

  // Access control — invite-only allowlist (comma-separated emails)
  ALLOWED_EMAILS: z.string().optional(),

  // OAuth DCR — HTTPS redirect hosts clients may register (comma-separated,
  // exact hostnames). Loopback is always allowed. Default when unset: claude.ai
  OAUTH_ALLOWED_REDIRECT_HOSTS: z.string().optional(),

  // Feedback (GitHub issue creation)
  GITHUB_FEEDBACK_TOKEN: z.string().optional(),
  GITHUB_FEEDBACK_REPO: z.string().optional(), // format: "owner/repo"

  // Location images and snapshots — a private Cloudflare R2 bucket, through its S3 API.
  // The keys are an R2 API token scoped to that bucket: server only, never NEXT_PUBLIC.
  // Unset disables image upload.
  R2_ACCOUNT_ID: z.string().regex(/^[0-9a-f]{32}$/).optional(),
  R2_ACCESS_KEY_ID: z.string().optional(),
  R2_SECRET_ACCESS_KEY: z.string().optional(),
  R2_BUCKET: z.string().optional(), // default "annie-location-images"

  // MCP
  MCP_ALLOW_DESTRUCTIVE: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),

  // Punland dev playtest logs & puzzle reports (optional — read-only MCP tools fail closed when token is unset)
  PUNLAND_DEV_LOG_TOKEN: z.string().optional(),
  PUNLAND_API_URL: z.string().optional(),

  // Reports from Punland's dev site (#2005) start a Claude Code scheduled task at once: its API
  // trigger's Fire URL and bearer token (made at claude.ai/code/routines, scoped to that one task).
  // Server only. Unset: reports wait for the task's own schedule.
  REPORT_TASK_FIRE_URL: z
    .string()
    .regex(/^https:\/\/api\.anthropic\.com\/v1\/claude_code\/routines\/trig_[A-Za-z0-9]+\/fire$/)
    .optional(),
  REPORT_TASK_FIRE_TOKEN: z.string().optional(),

  // Build / deploy metadata
  COMMIT_SHA: z.string().optional(),
  RAILWAY_GIT_COMMIT_SHA: z.string().optional(),

  // Sentry error monitoring
  NEXT_PUBLIC_SENTRY_DSN: z.string().optional(),
  SENTRY_ORG: z.string().optional(),
  SENTRY_PROJECT: z.string().optional(),
});

export type Env = z.infer<typeof envSchema>;

// Validate once at startup to fail fast on bad values.
envSchema.parse(process.env);

/** Shared by the MCP server and the in-app chat tools, which apply the same MCP_ALLOW_DESTRUCTIVE gate. */
export const DESTRUCTIVE_TOOL_DISABLED_MESSAGE =
  "This destructive tool is disabled. Set MCP_ALLOW_DESTRUCTIVE=true to enable.";

/**
 * Proxy that reads from `process.env` on every access so that test-time
 * mutations of `process.env` are reflected without module re-imports.
 * MCP_ALLOW_DESTRUCTIVE is handled specially (returns boolean).
 */
export const env: Env = new Proxy({} as Env, {
  get(_target, prop: string) {
    if (prop === "MCP_ALLOW_DESTRUCTIVE") {
      return process.env.MCP_ALLOW_DESTRUCTIVE === "true";
    }
    return process.env[prop];
  },
});
