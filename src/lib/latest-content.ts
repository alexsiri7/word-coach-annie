import { Prisma, type ContentVersion } from "@prisma/client";
import { prisma, rawTable } from "@/lib/db";

/**
 * Latest ContentVersion.content for each node, fetched one row per node.
 *
 * Prisma's `distinct` and nested `take: 1` are applied in memory (Prisma 7
 * without the nativeDistinct/relationJoins previews), so they load every
 * stored version — see #1156. DISTINCT ON over the (nodeId, createdAt DESC)
 * index makes Postgres return only the newest row.
 */
export async function getLatestContent(nodeIds: string[]): Promise<Map<string, string>> {
  if (nodeIds.length === 0) return new Map();
  const rows = await prisma.$queryRaw<Pick<ContentVersion, "nodeId" | "content">[]>`
    SELECT DISTINCT ON ("nodeId") "nodeId", "content"
    FROM ${rawTable("ContentVersion")}
    WHERE "nodeId" IN (${Prisma.join(nodeIds)})
    ORDER BY "nodeId", "createdAt" DESC, "id" DESC`;
  return new Map(rows.map((r) => [r.nodeId, r.content]));
}

/**
 * Latest ContentVersion.wordCount for each node, fetched one row per node.
 *
 * Uses DISTINCT ON over the (nodeId, createdAt DESC) index so Postgres returns
 * only the newest row per scene instead of loading every saved version.
 */
export async function getLatestWordCounts(nodeIds: string[]): Promise<Map<string, number>> {
  if (nodeIds.length === 0) return new Map();
  const rows = await prisma.$queryRaw<Pick<ContentVersion, "nodeId" | "wordCount">[]>`
    SELECT DISTINCT ON ("nodeId") "nodeId", "wordCount"
    FROM ${rawTable("ContentVersion")}
    WHERE "nodeId" IN (${Prisma.join(nodeIds)})
    ORDER BY "nodeId", "createdAt" DESC, "id" DESC`;
  return new Map(rows.map((r) => [r.nodeId, r.wordCount ?? 0]));
}
