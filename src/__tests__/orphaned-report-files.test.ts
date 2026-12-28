import { beforeEach, describe, expect, it, vi } from "vitest";
import { testPrisma } from "./setup";

vi.mock("@/lib/storage/object-storage", () => ({ listObjectPaths: vi.fn(), removeObjects: vi.fn() }));

import { listObjectPaths, removeObjects } from "@/lib/storage/object-storage";
import { sweepOrphanedReportFiles } from "@/lib/location-images/orphaned-report-files";

const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const ORPHAN = `gone/reports/${uuid(1)}.webp`;

describe("sweepOrphanedReportFiles", () => {
    beforeEach(async () => {
        const { id } = await testPrisma.project.create({ data: { title: "Live" } });
        const reported = `${id}/reports/${uuid(2)}.webp`;
        await testPrisma.gameReport.create({ data: { projectId: id, text: "Look", storagePath: reported } });
        const uploading = `${id}/reports/${uuid(3)}.webp`;
        vi.mocked(listObjectPaths).mockResolvedValue([ORPHAN, reported, uploading, `gone/location/${uuid(4)}/full.webp`]);
    });

    it("finds only the reports of deleted projects, and deletes nothing unasked", async () => {
        expect(await sweepOrphanedReportFiles({ remove: false })).toEqual({
            listed: 4, projectsInBucket: 2, projectsFound: 1, orphaned: [ORPHAN], removed: 0,
        });
        expect(removeObjects).not.toHaveBeenCalled();
    });

    it("deletes exactly those when asked", async () => {
        expect((await sweepOrphanedReportFiles({ remove: true })).removed).toBe(1);
        expect(vi.mocked(removeObjects).mock.calls).toEqual([[[ORPHAN]]]);
    });

    it("refuses a bucket whose projects are all missing from the database", async () => {
        vi.mocked(listObjectPaths).mockResolvedValue([ORPHAN]);
        await expect(sweepOrphanedReportFiles({ remove: true })).rejects.toThrow(/different environments/);
        expect(removeObjects).not.toHaveBeenCalled();
    });
});
