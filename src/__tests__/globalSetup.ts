import { execFileSync, execSync } from "child_process";

/**
 * Vitest global setup: ensure the test database schema exists.
 * SAFETY: Only uses TEST_DATABASE_URL — never falls back to DATABASE_URL
 * to prevent accidentally running db push against production.
 */
export function setup() {
  // Punland's content validator is not in git: fetch it at the pinned commit before any test
  // imports it (scripts/punland-validator.mjs; fails when GitHub can't be reached and no copy is there).
  execFileSync(process.execPath, ["scripts/punland-validator.mjs", "--with-prompt"], { stdio: "inherit" });

  // Fetch Punland's test fixture separately for the export round-trip test (#1868).
  // Kept non-fatal here so if Punland moves or renames its test fixture, the rest of the test
  // suite (including the hand-written round-trip bundle) still runs and only the fixture test fails.
  try {
    execFileSync(process.execPath, ["scripts/punland-validator.mjs", "--with-fixtures"], { stdio: "inherit" });
  } catch {
    console.warn(
      "globalSetup: Punland test fixture could not be fetched; the fixture round-trip test will fail while other tests continue.",
    );
  }

  const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
  if (!TEST_DATABASE_URL) {
    throw new Error(
      "TEST_DATABASE_URL must be set for tests. " +
      "This intentionally does NOT fall back to DATABASE_URL to prevent destroying production data. " +
      "Set TEST_DATABASE_URL to a local/test PostgreSQL instance."
    );
  }

  // Refuse to run against anything that looks like a production database
  if (TEST_DATABASE_URL.includes("supabase.com") || TEST_DATABASE_URL.includes("pooler.supabase.com")) {
    throw new Error(
      "TEST_DATABASE_URL points to Supabase — refusing to run tests against a production-like database. " +
      "Use a local PostgreSQL instance for tests."
    );
  }

  execSync("npx prisma db push --url " + JSON.stringify(TEST_DATABASE_URL), {
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL, DIRECT_DATABASE_URL: TEST_DATABASE_URL },
    stdio: "inherit",
  });

  // Regenerate client to ensure it matches the current schema.
  // This guards against stale cached node_modules in CI.
  execSync("npx prisma generate", {
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
    stdio: "inherit",
  });
}
