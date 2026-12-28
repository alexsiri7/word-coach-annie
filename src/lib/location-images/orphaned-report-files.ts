import { prisma } from "@/lib/db";
import { listObjectPaths, removeObjects } from "@/lib/storage/object-storage";

/** The path GameReportsController.create gives a screenshot; location images and snapshots never match it. */
const REPORT_PATH = /^[^/]+\/reports\/[0-9a-f-]{36}\.webp$/;

const projectIdOf = (path: string) => path.split("/", 1)[0];

function inChunks<T>(items: T[], size: number): T[][] {
    const chunks: T[][] = [];
    for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
    return chunks;
}

/**
 * Finds the game-report screenshots whose project is gone and, with `remove`, deletes them.
 * A failed delete throws; running it again picks up what is left.
 */
export async function sweepOrphanedReportFiles({ remove }: { remove: boolean }) {
    // List before querying: a screenshot is uploaded before its row is written, but always into a
    // project that exists, so the project check spares an upload in progress.
    const paths = await listObjectPaths();

    const projectIds = [...new Set(paths.map(projectIdOf))];
    const existing = new Set<string>();
    for (const ids of inChunks(projectIds, 1000)) {
        for (const { id } of await prisma.project.findMany({ where: { id: { in: ids } }, select: { id: true } })) existing.add(id);
    }
    if (paths.length > 0 && existing.size === 0) {
        throw new Error("None of the bucket's projects is in this database: the bucket and the database belong to different environments. Nothing was deleted.");
    }

    const candidates = paths.filter((path) => REPORT_PATH.test(path) && !existing.has(projectIdOf(path)));
    const referenced = new Set<string | null>();
    for (const chunk of inChunks(candidates, 1000)) {
        for (const row of await prisma.gameReport.findMany({ where: { storagePath: { in: chunk } }, select: { storagePath: true } })) referenced.add(row.storagePath);
    }
    const orphaned = candidates.filter((path) => !referenced.has(path));

    if (remove) for (const chunk of inChunks(orphaned, 100)) await removeObjects(chunk);

    return { listed: paths.length, projectsInBucket: projectIds.length, projectsFound: existing.size, orphaned, removed: remove ? orphaned.length : 0 };
}
