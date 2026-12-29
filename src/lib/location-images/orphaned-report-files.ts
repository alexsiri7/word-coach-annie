import { prisma } from "@/lib/db";
import { isReportPath } from "@/lib/location-images/files";
import { listObjectPaths, removeObjects } from "@/lib/storage/object-storage";

const projectIdOf = (path: string) => path.split("/", 1)[0];

/**
 * Finds the game-report screenshots whose project is gone and, with `remove`, deletes them.
 * A failed delete throws; running it again picks up what is left.
 */
export async function sweepOrphanedReportFiles({ remove }: { remove: boolean }) {
    // List before querying: a screenshot is uploaded before its row is written, but always into a
    // project that exists, so the project check spares an upload in progress.
    const paths = await listObjectPaths();

    const projectIds = [...new Set(paths.map(projectIdOf))];
    const projects = await prisma.project.findMany({ where: { id: { in: projectIds } }, select: { id: true } });
    const existing = new Set(projects.map((p) => p.id));
    if (paths.length > 0 && existing.size === 0) {
        throw new Error("None of the bucket's projects is in this database: the bucket and the database belong to different environments. Nothing was deleted.");
    }

    // Report rows cascade with their project, so none can still name one of these.
    const orphaned = paths.filter((path) => isReportPath(path) && !existing.has(projectIdOf(path)));

    if (remove) for (let i = 0; i < orphaned.length; i += 100) await removeObjects(orphaned.slice(i, i + 100));

    return { listed: paths.length, projectsInBucket: projectIds.length, projectsFound: existing.size, orphaned, removed: remove ? orphaned.length : 0 };
}
