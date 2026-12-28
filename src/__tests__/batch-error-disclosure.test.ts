import { describe, it, expect, vi, beforeEach } from "vitest";
import { Prisma } from "@prisma/client";

const mockTx = {
    project: { update: vi.fn() },
    structureNode: {
        findUnique: vi.fn(),
        findFirst: vi.fn(),
        findMany: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
    },
};

vi.mock("@/lib/db", () => ({
    prisma: {
        project: {
            findUnique: vi.fn(),
            update: vi.fn(),
        },
        structureNode: {
            findUnique: vi.fn(),
            findFirst: vi.fn(),
            create: vi.fn(),
            updateMany: vi.fn(),
        },
        contentVersion: {
            create: vi.fn(),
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
        $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
    },
}));

vi.mock("@/lib/logger", () => ({
    logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import { UNEXPECTED_ERROR_REASON } from "@/lib/controllers/errors";
import { runBatch } from "@/lib/controllers/batch";
import { StructureController } from "@/lib/controllers/structure";
import { StoryObjectController } from "@/lib/controllers/story-objects";

const INTERNAL_DETAIL = 'Unique constraint failed on ("Project"."secretColumn")';

function makePrismaError() {
    return new Prisma.PrismaClientKnownRequestError(INTERNAL_DETAIL, {
        code: "P2002",
        clientVersion: "test",
    });
}

function makeNode(id: string, title: string) {
    return {
        id,
        projectId: "proj-1",
        type: "CHAPTER",
        title,
        synopsis: "",
        status: "OUTLINE",
        orderIndex: 0,
        parentId: null,
        createdAt: new Date(),
        updatedAt: new Date(),
    };
}

describe("batch per-item error disclosure", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(prisma.project.findUnique).mockResolvedValue({ id: "proj-1" } as never);
        vi.mocked(prisma.project.update).mockResolvedValue({} as never);
        vi.mocked(prisma.structureNode.findFirst).mockResolvedValue(null);
        vi.mocked(prisma.locationImage.findMany).mockResolvedValue([]);
        vi.mocked(prisma.locationSnapshot.findMany).mockResolvedValue([]);
        mockTx.project.update.mockResolvedValue({});
        mockTx.structureNode.findMany.mockResolvedValue([]);
    });

    it("batchCreateNodes keeps UserFacingError messages, masks internal errors, logs them, and continues", async () => {
        const dbError = makePrismaError();
        vi.mocked(prisma.structureNode.create)
            .mockRejectedValueOnce(dbError)
            .mockResolvedValueOnce(makeNode("node-2", "Good") as never);

        const result = await StructureController.batchCreateNodes("proj-1", [
            { type: "INVALID", title: "Bad type" },
            { type: "CHAPTER", title: "Db fail" },
            { type: "CHAPTER", title: "Good" },
        ]);

        expect(result.totalCreated).toBe(1);
        expect(result.created[0]).toMatchObject({ index: 2, success: true, id: "node-2", title: "Good" });
        expect(result.totalErrors).toBe(2);
        expect(result.errors[0]).toMatchObject({ index: 0, success: false, title: "Bad type" });
        expect(result.errors[0].error).toContain("type must be one of");
        expect(result.errors[1]).toEqual({
            index: 1,
            success: false,
            title: "Db fail",
            error: UNEXPECTED_ERROR_REASON,
        });
        expect(result.errors[1].error).not.toContain(INTERNAL_DETAIL);
        expect(logger.error).toHaveBeenCalledTimes(1);
        expect(logger.error).toHaveBeenCalledWith(expect.any(String), dbError);
    });

    it("batchUpdateNodes keeps UserFacingError messages, masks internal errors, logs them, and continues", async () => {
        const dbError = new Error(INTERNAL_DETAIL);
        const existing1 = makeNode("node-1", "One");
        const existing2 = makeNode("node-2", "Two");

        vi.mocked(prisma.structureNode.findUnique)
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce(existing1 as never)
            .mockResolvedValueOnce(existing2 as never);
        mockTx.structureNode.update
            .mockRejectedValueOnce(dbError)
            .mockResolvedValueOnce({ ...existing2, title: "Updated" });

        const result = await StructureController.batchUpdateNodes([
            { nodeId: "missing", title: "Nope" },
            { nodeId: "node-1", title: "Db fail" },
            { nodeId: "node-2", title: "Updated" },
        ]);

        expect(result.totalUpdated).toBe(1);
        expect(result.updated[0]).toMatchObject({ index: 2, success: true, id: "node-2", title: "Updated" });
        expect(result.totalErrors).toBe(2);
        expect(result.errors[0]).toEqual({
            index: 0,
            success: false,
            nodeId: "missing",
            error: "Node not found",
        });
        expect(result.errors[1]).toEqual({
            index: 1,
            success: false,
            nodeId: "node-1",
            error: UNEXPECTED_ERROR_REASON,
        });
        expect(result.errors[1].error).not.toContain(INTERNAL_DETAIL);
        expect(logger.error).toHaveBeenCalledTimes(1);
        expect(logger.error).toHaveBeenCalledWith(expect.any(String), dbError);
    });

    it("batchDeleteNodes keeps UserFacingError messages, masks internal errors, logs them, and continues", async () => {
        const dbError = makePrismaError();
        const existing1 = makeNode("node-1", "One");
        const existing2 = makeNode("node-2", "Two");

        vi.mocked(prisma.structureNode.findUnique)
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce(existing1 as never)
            .mockResolvedValueOnce(existing2 as never);
        mockTx.structureNode.findUnique
            .mockResolvedValueOnce(existing1)
            .mockResolvedValueOnce(existing2);
        mockTx.structureNode.delete
            .mockRejectedValueOnce(dbError)
            .mockResolvedValueOnce(existing2);

        const result = await StructureController.batchDeleteNodes(["missing", "node-1", "node-2"]);

        expect(result.totalDeleted).toBe(1);
        expect(result.deleted[0]).toMatchObject({ index: 2, success: true, id: "node-2", title: "Two" });
        expect(result.totalErrors).toBe(2);
        expect(result.errors[0]).toEqual({
            index: 0,
            success: false,
            nodeId: "missing",
            error: "Node not found",
        });
        expect(result.errors[1]).toEqual({
            index: 1,
            success: false,
            nodeId: "node-1",
            error: UNEXPECTED_ERROR_REASON,
        });
        expect(logger.error).toHaveBeenCalledTimes(1);
        expect(logger.error).toHaveBeenCalledWith(expect.any(String), dbError);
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
