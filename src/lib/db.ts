import { Prisma, PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { withConnectionRetry } from "@/lib/db-retry";
import { configuredDatabaseSchema } from "../../scripts/database-schema.mjs";
import { databaseConnectionString } from "../../scripts/transport-security.mjs";

const globalForPrisma = globalThis as unknown as {
  prisma: ExtendedPrismaClient | undefined;
};

// Supavisor (the Supabase pooler) intermittently fails to reach the upstream
// database — see #1143. That failure happens before any statement is sent, so
// retrying is safe even for writes. src/lib/db-retry.ts defines which errors
// qualify; do not widen it without reading the comment there.
export const connectionRetry = Prisma.defineExtension({
  name: "connectionRetry",
  query: {
    async $allOperations({ model, operation, args, query }) {
      return withConnectionRetry(() => query(args), { model, operation });
    },
  },
});

/** The configured DATABASE_SCHEMA, or undefined to use the connection's default. */
export function databaseSchema(): string | undefined {
  return configuredDatabaseSchema(process.env);
}

/**
 * A table reference for raw SQL. The adapter below qualifies only
 * Prisma-generated SQL with DATABASE_SCHEMA, so raw queries must name it here.
 */
export function rawTable(name: Prisma.ModelName): Prisma.Sql {
  const schema = databaseSchema();
  return Prisma.raw(schema ? `"${schema}"."${name}"` : `"${name}"`);
}

/**
 * Prod shares one Supabase database (and its pooler's connection budget) with
 * other apps, so keep this process's footprint small.
 */
export const POOL_MAX = 5;

function createPrismaClient() {
  const connectionString = databaseConnectionString(process.env);
  // During next build (page data collection), DATABASE_URL may not be set.
  // Use a placeholder URL so PrismaClient can be constructed; it will fail on
  // first actual query, which is fine since builds don't query the database.
  const adapter = new PrismaPg(
    {
      connectionString: connectionString || "postgresql://build:build@localhost:5432/build",
      max: POOL_MAX,
    },
    // DATABASE_SCHEMA names the Postgres schema holding Annie's tables. Unset
    // keeps the historical behaviour (unqualified names, i.e. `public` via the
    // default search_path). The transaction pooler ignores startup
    // search_path settings, so a non-public schema must be named explicitly here.
    { schema: databaseSchema() },
  );
  return new PrismaClient({
    adapter,
    // Starting an interactive transaction includes waiting for a pool slot and
    // opening a connection to the pooler. Plain queries wait for those without
    // limit, but Prisma fails a transaction start after 2 s by default (#1980).
    transactionOptions: { maxWait: 10_000 },
  }).$extends(connectionRetry);
}

type ExtendedPrismaClient = ReturnType<typeof createPrismaClient>;

/**
 * The app's Prisma client, or an interactive-transaction handle derived from
 * it. The deny list is read off Prisma's own `TransactionClient` so it stays
 * correct as Prisma changes which members a transaction handle drops.
 */
export type DbClient = Omit<
  ExtendedPrismaClient,
  Exclude<keyof PrismaClient, keyof Prisma.TransactionClient>
>;

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
