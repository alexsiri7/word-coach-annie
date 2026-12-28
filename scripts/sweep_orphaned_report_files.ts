/**
 * Lists the game-report screenshots left in storage by projects deleted before #2115 and, with
 * --delete, removes them for good. The owner runs it, with one environment's database and R2
 * settings; docs/SETUP.md, "Removing orphaned game-report screenshots", has the procedure.
 *
 *   npx tsx scripts/sweep_orphaned_report_files.ts [--delete]
 */
import { databaseSchema, prisma } from "../src/lib/db";
import { sweepOrphanedReportFiles } from "../src/lib/location-images/orphaned-report-files";
import { storageBucket } from "../src/lib/storage/object-storage";

async function main() {
    const args = process.argv.slice(2);
    const remove = args[0] === "--delete";
    if (args.length > (remove ? 1 : 0)) throw new Error("Usage: npx tsx scripts/sweep_orphaned_report_files.ts [--delete]");

    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl || !URL.canParse(databaseUrl)) throw new Error("DATABASE_URL is not set to a valid URL");
    console.log(`Bucket: ${storageBucket()}`);
    console.log(`Database host: ${new URL(databaseUrl).hostname}`);
    console.log(`Schema: ${databaseSchema() ?? "the connection's default"}`);

    const { listed, projectsInBucket, projectsFound, orphaned, removed } = await sweepOrphanedReportFiles({ remove });
    console.log(`${listed} file(s) in the bucket, from ${projectsInBucket} project(s); ${projectsFound} of those projects exist.`);
    console.log(`${orphaned.length} orphaned file(s)${orphaned.length > 0 ? ":" : "."}`);
    for (const path of orphaned) console.log(`  ${path}`);
    console.log(remove ? `Removed ${removed} file(s).` : `Dry run: nothing deleted. Run again with --delete to remove ${orphaned.length} file(s).`);
}

main()
    .catch((error) => {
        console.error(error instanceof Error ? error.message : error);
        process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
