/**
 * Lightweight migration runner for Railway deploys.
 *
 * Uses only @prisma/client (available in standalone output) instead of
 * the full prisma CLI which requires the entire dependency tree.
 *
 * Reads Prisma-format migration directories from prisma/migrations/
 * and applies any that haven't been recorded in _prisma_migrations.
 */

import { readFileSync, readdirSync, existsSync } from 'fs';
import { createHash, randomUUID } from 'crypto';
import { join } from 'path';
import { splitSqlStatements } from './sql-tokenizer.mjs';
import { transportSecurityProblems, databaseConnectionString } from './transport-security.mjs';
import { authConfigurationProblems } from './auth-configuration.mjs';
import { secretStrengthProblems } from './secret-strength.mjs';
import { configuredDatabaseSchema, quotedDatabaseSchema } from './database-schema.mjs';
import { plaintextStorageProblems } from './encryption-keyring.mjs';

// This script is the container's startup gate (Dockerfile CMD runs it before
// server.js) and the server inherits its environment, so refusing here keeps a
// production server from ever talking to the database or Redis in plaintext, or
// serving requests without authentication or with brute-forceable secrets, or
// storing credentials unencrypted.
// It runs before the DATABASE_URL guard so these rules hold even without one.
if (process.env.NODE_ENV === 'production') {
  const problems = [
    ...transportSecurityProblems(process.env),
    ...authConfigurationProblems(process.env),
    ...secretStrengthProblems(process.env),
    ...plaintextStorageProblems(process.env),
  ];
  if (problems.length > 0) {
    for (const problem of problems) console.error(`Startup refused: ${problem}`);
    process.exit(1);
  }
}

// Use DATABASE_URL (pooler) — our script splits SQL into single statements
// which work fine through PgBouncer transaction mode.
// Guard: PrismaPg accepts undefined without throwing, which would cause
// migrations to silently no-op on Railway when the env var is missing.
// Check before importing DB packages so the guard works even without node_modules.
const rawDatabaseUrl = process.env.DATABASE_URL;
const connectionString = databaseConnectionString(process.env);
if (!connectionString) {
  console.warn('Warning: DATABASE_URL is not set — skipping migrations. Server will start but DB-dependent routes will fail.');
  process.exit(0);
}
if (connectionString !== rawDatabaseUrl) {
  console.log('Database connections use sslmode=verify-full regardless of URL sslmode.');
}

let schema, qschema;
try {
  schema = configuredDatabaseSchema(process.env) ?? 'public';
  qschema = quotedDatabaseSchema(process.env);
} catch (e) {
  console.error(`Migration failed: ${e.message}`);
  process.exit(1);
}

let PrismaClient, PrismaPg;
try {
  ({ PrismaClient } = await import('@prisma/client'));
  ({ PrismaPg } = await import('@prisma/adapter-pg'));
} catch (e) {
  console.error('Migration failed: could not load Prisma packages:', e);
  process.exit(1);
}

const MIGRATION_TIMEOUT_MS = 5 * 60 * 1000;

async function ensureMigrationsTable(prisma) {
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS ${qschema}."_prisma_migrations" (
      "id" VARCHAR(36) NOT NULL,
      "checksum" VARCHAR(64) NOT NULL,
      "finished_at" TIMESTAMPTZ,
      "migration_name" VARCHAR(255) NOT NULL,
      "logs" TEXT,
      "rolled_back_at" TIMESTAMPTZ,
      "started_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
      "applied_steps_count" INTEGER NOT NULL DEFAULT 0,
      CONSTRAINT "_prisma_migrations_pkey" PRIMARY KEY ("id")
    )
  `);
}

// Databases migrated by the retired scripts/run-migrations.ts recorded their
// migrations in _applied_migrations instead. Those must be adopted rather than
// replayed, or the init migration's CREATE TABLE fails on the existing schema.
async function legacyAppliedNames(prisma) {
  const [{ present }] = await prisma.$queryRawUnsafe(
    `SELECT to_regclass($1) IS NOT NULL AS present`,
    `${qschema}."_applied_migrations"`
  );
  if (!present) return new Set();
  const rows = await prisma.$queryRawUnsafe(`SELECT name FROM ${qschema}."_applied_migrations"`);
  return new Set(rows.map((r) => r.name));
}

// Postgres checks database-level CREATE before honouring IF NOT EXISTS, and the
// init migration creates `public`. A role that only owns its own schema (as
// staging's does) would fail on that no-op, so it is skipped when the schema
// already exists.
const CREATE_SCHEMA_IF_NOT_EXISTS = /^CREATE\s+SCHEMA\s+IF\s+NOT\s+EXISTS\s+("(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_]*)$/i;

async function withoutExistingSchemaCreation(prisma, statements) {
  const kept = [];
  for (const stmt of statements) {
    const match = CREATE_SCHEMA_IF_NOT_EXISTS.exec(stmt);
    if (match) {
      const [{ present }] = await prisma.$queryRawUnsafe(
        `SELECT to_regnamespace($1) IS NOT NULL AS present`,
        match[1]
      );
      if (present) continue;
    }
    kept.push(stmt);
  }
  return kept;
}

async function migrate(prisma) {
  await ensureMigrationsTable(prisma);

  // Get applied migrations
  const applied = await prisma.$queryRawUnsafe(
    `SELECT migration_name FROM ${qschema}."_prisma_migrations" WHERE rolled_back_at IS NULL`
  );
  const appliedNames = new Set(applied.map((r) => r.migration_name));
  const legacyNames = await legacyAppliedNames(prisma);

  // Get migration directories (sorted)
  const migrationsDir = join(process.cwd(), 'prisma', 'migrations');
  if (!existsSync(migrationsDir)) {
    console.log('No prisma/migrations directory found, skipping.');
    return;
  }

  const dirs = readdirSync(migrationsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  let appliedCount = 0;

  for (const dir of dirs) {
    if (appliedNames.has(dir)) {
      console.log(`  skip  ${dir} (already applied)`);
      continue;
    }

    const sqlPath = join(migrationsDir, dir, 'migration.sql');
    if (!existsSync(sqlPath)) {
      console.warn(`  warn  ${dir} — no migration.sql found, skipping`);
      continue;
    }

    const sql = readFileSync(sqlPath, 'utf-8');
    const checksum = createHash('sha256').update(sql).digest('hex');

    if (legacyNames.has(dir)) {
      await prisma.$executeRawUnsafe(
        `INSERT INTO ${qschema}."_prisma_migrations" ("id", "checksum", "migration_name", "finished_at", "applied_steps_count") VALUES ($1, $2, $3, NOW(), 1)`,
        randomUUID(),
        checksum,
        dir
      );
      console.log(`  adopt ${dir} (recorded in _applied_migrations)`);
      continue;
    }

    // Safety check: refuse to run migrations that contain destructive DDL
    // if the database already has data. This prevents accidental data loss
    // from re-applying the init migration against a populated database.
    const destructivePatterns = /\b(DROP\s+TABLE|TRUNCATE|DROP\s+SCHEMA)\b/i;
    if (destructivePatterns.test(sql)) {
      const [{ count }] = await prisma.$queryRawUnsafe(
        `SELECT COALESCE(SUM(n_tup_ins - n_tup_del), 0)::bigint AS count FROM pg_stat_user_tables WHERE schemaname = $1`,
        schema
      );
      if (count > 0) {
        console.error(`  ABORT ${dir} — contains destructive DDL (DROP/TRUNCATE) and database has ${count} live rows`);
        console.error(`  Refusing to run. If this is intentional, apply manually.`);
        process.exit(1);
      }
    }

    console.log(`  apply ${dir}`);

    // Split into individual statements for Prisma's $executeRawUnsafe
    // which only supports single statements at a time.
    // Uses a context-aware tokenizer to handle dollar-quoted strings ($$...$$)
    // and single-quoted strings that may contain semicolons.
    const statements = await withoutExistingSchemaCreation(prisma, splitSqlStatements(sql));
    const id = randomUUID();

    // One transaction per migration, so every statement below runs on the same
    // backend connection. Supavisor assigns a backend per transaction, so a
    // standalone SET search_path would not reliably bind for the unqualified
    // statements inside migration.sql it exists to protect — an empty
    // search_path is what crashed boot with 3F000 in #1119. SET LOCAL scopes the
    // override to this transaction so the pooled backend is handed back
    // unchanged. Prisma's 5s default transaction timeout is well below what a
    // cold-start migration can legitimately take.
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL search_path TO ${qschema}, extensions`);

      for (const [i, stmt] of statements.entries()) {
        try {
          await tx.$executeRawUnsafe(stmt);
        } catch (e) {
          console.error(`  FAIL  ${dir} — statement ${i + 1}/${statements.length}:`);
          console.error(`         ${stmt.slice(0, 200)}`);
          throw e;
        }
      }

      // Record in _prisma_migrations inside the same transaction, so a migration
      // is never recorded without its statements having committed.
      await tx.$executeRawUnsafe(
        `INSERT INTO ${qschema}."_prisma_migrations" ("id", "checksum", "migration_name", "finished_at", "applied_steps_count") VALUES ($1, $2, $3, NOW(), 1)`,
        id,
        checksum,
        dir
      );
    }, { timeout: MIGRATION_TIMEOUT_MS });

    appliedCount++;
    console.log(`  done  ${dir}`);
  }

  if (appliedCount === 0) {
    console.log('Migrations up to date.');
  } else {
    console.log(`Applied ${appliedCount} migration(s).`);
  }
}

const ATTEMPTS = 3;
const RETRY_DELAY_MS = 2000;

// A failure in this ~10s startup window crashes the container with no server,
// and nothing redeploys it automatically — so a transient connection fault
// must not be fatal on the first try. Each attempt builds its own client so a
// retry gets a fresh pooled connection rather than reusing the bad session.
async function runMigrations() {
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString, max: 2 }) });
    let failure = null;
    try {
      await migrate(prisma);
    } catch (e) {
      failure = e;
    } finally {
      await prisma.$disconnect().catch(() => {});
    }

    if (!failure) return;

    console.error(`Migration attempt ${attempt}/${ATTEMPTS} failed:`, failure);

    if (attempt === ATTEMPTS) {
      console.error(`Migration failed after ${ATTEMPTS} attempts.`);
      process.exit(1);
    }

    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
  }
}

await runMigrations();
