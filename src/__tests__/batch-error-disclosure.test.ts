import { describe, it, expect, vi, beforeEach } from "vitest";
import { Prisma } from "@prisma/client";

vi.mock("@/lib/db", () => ({
    prisma: {
        project: {
            findUnique: vi.fn(),
        },
        storyObject: {
            findUnique: vi.fn(),
            create: vi.fn(),
            update: vi.fn(),
            delete: vi.fn(),
        },
        locationImage: {
            findMany: vi.fn(async () => []),
        },
        locationSnapshot: {
            findMany: vi.fn(async () => []),
        },
    },
}));

vi.mock("@/lib/logger", () => ({
    logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import { UNEXPECTED_ERROR_REASON } from "@/lib/controllers/errors";
import { runBatch } from "@/lib/controllers/batch";
import { StoryObjectController } from "@/lib/controllers/story-objects";

const INTERNAL_DETAIL = 'Unique constraint failed on ("Project"."secretColumn")';

function makePrismaError() {
    return new Prisma.PrismaClientKnownRequestError(INTERNAL_DETAIL, {
        code: "P2002",
        clientVersion: "test",
    });
}

describe("batch per-item error disclosure", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(prisma.project.findUnique).mockResolvedValue({ id: "proj-1" } as never);
        vi.mocked(prisma.locationImage.findMany).mockResolvedValue([]);
        vi.mocked(prisma.locationSnapshot.findMany).mockResolvedValue([]);
    });

    it("batchCreateStoryObjects keeps UserFacingError messages, masks internal errors, logs them, and continues", async () => {
        const dbError = makePrismaError();
        vi.mocked(prisma.storyObject.create)
            .mockRejectedValueOnce(dbError)
            .mockResolvedValueOnce({ id: "obj-2", type: "CHARACTER", name: "Alice" } as never);

        const result = await StoryObjectController.batchCreateStoryObjects("proj-1", [
            { type: "INVALID", name: "Bad type" },
            { type: "CHARACTER", name: "Db fail" },
            { type: "CHARACTER", name: "Alice" },
        ]);

        expect(result.totalCreated).toBe(1);
        expect(result.created[0]).toEqual({
            index: 2,
            success: true,
            id: "obj-2",
            type: "CHARACTER",
            name: "Alice",
        });
        expect(result.totalErrors).toBe(2);
        expect(result.errors[0]).toMatchObject({ index: 0, success: false, name: "Bad type" });
        expect(result.errors[0].error).toContain('Invalid type "INVALID"');
        expect(result.errors[1]).toEqual({
            index: 1,
            success: false,
            name: "Db fail",
            error: UNEXPECTED_ERROR_REASON,
        });
        expect(result.errors[1].error).not.toContain(INTERNAL_DETAIL);
        expect(logger.error).toHaveBeenCalledTimes(1);
        expect(logger.error).toHaveBeenCalledWith(expect.any(String), dbError);
    });

    it("batchUpdateStoryObjects keeps UserFacingError messages, masks internal errors, logs them, and continues", async () => {
        const dbError = new Error(INTERNAL_DETAIL);
        vi.mocked(prisma.storyObject.findUnique)
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce({ id: "obj-1" } as never)
            .mockResolvedValueOnce({ id: "obj-2" } as never);
        vi.mocked(prisma.storyObject.update)
            .mockRejectedValueOnce(dbError)
            .mockResolvedValueOnce({
                id: "obj-2",
                type: "CHARACTER",
                name: "Updated",
                description: "",
                notes: "",
                role: null,
                tags: "",
                updatedAt: new Date(),
            } as never);

        const result = await StoryObjectController.batchUpdateStoryObjects([
            { objectId: "missing", name: "Nope" },
            { objectId: "obj-1", name: "Db fail" },
            { objectId: "obj-2", name: "Updated" },
        ]);

        expect(result.totalUpdated).toBe(1);
        expect(result.updated[0]).toEqual({ index: 2, success: true, id: "obj-2", name: "Updated" });
        expect(result.totalErrors).toBe(2);
        expect(result.errors[0]).toEqual({
            index: 0,
            success: false,
            objectId: "missing",
            error: "Story object not found",
        });
        expect(result.errors[1]).toEqual({
            index: 1,
            success: false,
            objectId: "obj-1",
            error: UNEXPECTED_ERROR_REASON,
        });
        expect(logger.error).toHaveBeenCalledTimes(1);
        expect(logger.error).toHaveBeenCalledWith(expect.any(String), dbError);
    });

    it("batchDeleteStoryObjects keeps UserFacingError messages, masks internal errors, logs them, and continues", async () => {
        const dbError = makePrismaError();
        vi.mocked(prisma.storyObject.findUnique)
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce({ id: "obj-1", name: "One", type: "CHARACTER" } as never)
            .mockResolvedValueOnce({ id: "obj-2", name: "Two", type: "CHARACTER" } as never);
        vi.mocked(prisma.storyObject.delete)
            .mockRejectedValueOnce(dbError)
            .mockResolvedValueOnce({ id: "obj-2" } as never);

        const result = await StoryObjectController.batchDeleteStoryObjects(["missing", "obj-1", "obj-2"]);

        expect(result.totalDeleted).toBe(1);
        expect(result.deleted[0]).toEqual({ index: 2, success: true, id: "obj-2", name: "Two" });
        expect(result.totalErrors).toBe(2);
        expect(result.errors[0]).toEqual({
            index: 0,
            success: false,
            objectId: "missing",
            error: "Story object not found",
        });
        expect(result.errors[1]).toEqual({
            index: 1,
            success: false,
            objectId: "obj-1",
            error: UNEXPECTED_ERROR_REASON,
        });
        expect(logger.error).toHaveBeenCalledTimes(1);
        expect(logger.error).toHaveBeenCalledWith(expect.any(String), dbError);
    });

    it("runBatch masks and logs non-Error throws", async () => {
        const result = await runBatch(
            "testOp",
            ["a"],
            "items",
            "items",
            async () => {
                throw "raw internal string";
            },
            (item) => ({ item })
        );

        expect(result.results).toEqual([]);
        expect(result.errors).toEqual([
            { index: 0, success: false, item: "a", error: UNEXPECTED_ERROR_REASON },
        ]);
        expect(logger.error).toHaveBeenCalledTimes(1);
        expect(logger.error).toHaveBeenCalledWith(expect.any(String), "raw internal string");
    });
});
