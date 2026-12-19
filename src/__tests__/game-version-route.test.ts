import { describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/api-auth", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/lib/api-auth")>();
    return { ...actual, getCurrentUserId: vi.fn(() => null as string | null) };
});
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
vi.mock("@/lib/storage/object-storage", async (importOriginal) =>
    (await import("./game-acceptance")).fakeStorage(await importOriginal()));

import { seededGame } from "./game-acceptance";
import { GameObjectsController } from "@/lib/controllers/game-objects";
import { GET } from "@/app/api/projects/[id]/game/version/route";

async function version(projectId: string) {
    const res = await GET(new NextRequest(`http://localhost/api/projects/${projectId}/game/version`), { params: Promise.resolve({ id: projectId }) });
    expect(res.status).toBe(200);
    return (await res.json()) as { version: string; objects: number; updatedAt: string | null };
}

describe("GET /api/projects/[id]/game/version", () => {
    it("stays the same while nothing changes, and changes when an object is saved with new data or deleted", async () => {
        const { game, projectId } = await seededGame();
        const first = await version(projectId);
        expect(first.version).toMatch(/^[0-9a-f]{64}$/);
        expect(first.objects).toBeGreaterThan(0);
        expect(first.updatedAt).not.toBeNull();
        expect(await version(projectId)).toEqual(first);

        await game.save(projectId, "flag", { id: "watched" });
        const added = await version(projectId);
        expect(added.version).not.toBe(first.version);
        expect(added.objects).toBe(first.objects + 1);

        await game.save(projectId, "flag", { id: "watched", description: "Seen by someone" });
        const changed = await version(projectId);
        expect(changed.version).not.toBe(added.version);

        await GameObjectsController.delete(projectId, "flag", "watched", true);
        const deleted = await version(projectId);
        expect(deleted.objects).toBe(first.objects);
        expect(deleted.version).toBe(first.version);
    });
});
