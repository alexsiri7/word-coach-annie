// Act tags (openspec/specs/game-act-filter): the routes that list, set and fill them, and how a
// project backup carries them while the game's export never does.
import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/api-auth", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/lib/api-auth")>();
    return { ...actual, getCurrentUserId: vi.fn(() => null as string | null) };
});
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
vi.mock("@/lib/storage/object-storage", async (importOriginal) =>
    (await import("./game-acceptance")).fakeStorage(await importOriginal()));

import { NextRequest } from "next/server";
import { GET, POST } from "@/app/api/projects/[id]/game/acts/route";
import { PUT } from "@/app/api/projects/[id]/game/acts/[kind]/[objectId]/route";
import { exportProjectJson } from "@/lib/export-json";
import { importProjectJson } from "@/lib/import-json";
import { GameObjectsController } from "@/lib/controllers/game-objects";
import { seededGame } from "./game-acceptance";
import { testPrisma } from "./setup";

const ACT_2 = { id: "2", name: "Act 2", goals: [{ id: "play-gig", name: "Play the gig" }] };

function request(method: string, path: string, body?: unknown, csrf = true) {
    return new NextRequest(`http://localhost/api/${path}`, {
        method,
        headers: { "content-type": "application/json", ...(csrf && { "x-csrf-protection": "1" }) },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
}

async function list(projectId: string) {
    const res = await GET(request("GET", `projects/${projectId}/game/acts`, undefined, false), { params: Promise.resolve({ id: projectId }) });
    return { status: res.status, body: await res.json() };
}

async function tag(projectId: string, kind: string, objectId: string, acts: unknown, csrf = true) {
    const res = await PUT(request("PUT", `projects/${projectId}/game/acts/${kind}/${objectId}`, { acts }, csrf), {
        params: Promise.resolve({ id: projectId, kind, objectId }),
    });
    return { status: res.status, body: await res.json() };
}

async function fill(projectId: string) {
    const res = await POST(request("POST", `projects/${projectId}/game/acts`), { params: Promise.resolve({ id: projectId }) });
    return { status: res.status, body: await res.json() };
}

describe("GET /api/projects/[id]/game/acts", () => {
    it("lists the game's acts and no tags for a game nobody has tagged", async () => {
        const { game, projectId } = await seededGame();
        await game.save(projectId, "act", ACT_2);

        expect(await list(projectId)).toEqual({ status: 200, body: { acts: [{ id: "1", name: "Act 1" }, { id: "2", name: "Act 2" }], tags: {} } });
    });
});

describe("PUT /api/projects/[id]/game/acts/[kind]/[objectId]", () => {
    it("files an object under acts, in the game's order of acts, and an empty list untags it", async () => {
        const { game, projectId } = await seededGame();
        await game.save(projectId, "act", ACT_2);

        const tagged = await tag(projectId, "room", "street", ["2", "1", "2"]);
        expect(tagged).toEqual({ status: 200, body: expect.objectContaining({ tags: { "room:street": ["1", "2"] } }) });
        expect((await list(projectId)).body.tags).toEqual({ "room:street": ["1", "2"] });

        expect((await tag(projectId, "room", "street", [])).body.tags).toEqual({});
    });

    it("leaves the object and its export as they were", async () => {
        const { projectId } = await seededGame();
        const before = await GameObjectsController.exportGame(projectId);

        await tag(projectId, "item", "map", ["1"]);

        expect(await GameObjectsController.get(projectId, "item", "map")).toEqual({ id: "map", name: "Map", noUse: "That doesn't need a map." });
        expect(await GameObjectsController.exportGame(projectId)).toEqual(before);
    });

    it("keeps the tags when the object is saved again", async () => {
        const { game, projectId } = await seededGame();
        await tag(projectId, "item", "map", ["1"]);

        await game.save(projectId, "item", { id: "map", name: "Old map", noUse: "No." });

        expect((await list(projectId)).body.tags).toEqual({ "item:map": ["1"] });
    });

    it("refuses an act the game does not have, an object it does not have, and a kind that can't be tagged", async () => {
        const { projectId } = await seededGame();

        expect(await tag(projectId, "room", "street", ["9"])).toEqual({ status: 400, body: { error: 'There is no act "9" in this game' } });
        expect(await tag(projectId, "room", "nowhere", ["1"])).toEqual({ status: 404, body: { error: 'There is no room "nowhere" in this game' } });
        expect((await tag(projectId, "act", "1", ["1"])).status).toBe(400);
        expect(await tag(projectId, "room", "street", "1")).toEqual({ status: 400, body: { error: "acts must be a list of act ids" } });
    });

    it("refuses a write without the CSRF header", async () => {
        const { projectId } = await seededGame();

        expect((await tag(projectId, "room", "street", ["1"], false)).status).toBe(403);
    });

    it("drops the tag of an act since deleted", async () => {
        const { game, projectId } = await seededGame();
        await game.save(projectId, "act", ACT_2);
        await tag(projectId, "room", "street", ["1", "2"]);

        await game.call("delete_game_object", { projectId, kind: "act", id: "2", confirm: true });

        expect((await list(projectId)).body).toEqual({ acts: [{ id: "1", name: "Act 1" }], tags: { "room:street": ["1"] } });
    });
});

describe("POST /api/projects/[id]/game/acts", () => {
    it("tags what the rules tie to an act, and what those rules name, leaving the rest untagged", async () => {
        const { projectId } = await seededGame();

        const filled = await fill(projectId);

        // The shop's counter reaches act 1's goal, for a player who has the map, by talking to the bartender.
        expect(filled.status).toBe(200);
        expect(filled.body.tags).toEqual({
            "room:shop": ["1"],
            "item:map": ["1"],
            "character:bartender": ["1"],
            "model:scene/shop": ["1"],
        });
        expect(filled.body.filled).toBe(4);
    });

    it("keeps the tags the author set", async () => {
        const { game, projectId } = await seededGame();
        await game.save(projectId, "act", ACT_2);
        await tag(projectId, "room", "shop", ["2"]);

        const filled = await fill(projectId);

        expect(filled.body.tags["room:shop"]).toEqual(["2"]);
        expect(filled.body.filled).toBe(3);
        expect((await fill(projectId)).body.filled).toBe(0);
    });
});

describe("a project backup", () => {
    it("carries the act tags to the imported project", async () => {
        const { projectId } = await seededGame();
        await tag(projectId, "room", "street", ["1"]);

        const backup = await exportProjectJson(projectId);
        const { projectId: imported } = await importProjectJson(backup, { userId: "game-author" });

        expect(backup.gameObjects?.find((g) => g.kind === "room" && (g.object as { id: string }).id === "street")).toMatchObject({ acts: ["1"] });
        expect((await list(imported)).body.tags).toEqual({ "room:street": ["1"] });
        expect(await testPrisma.gameObject.count({ where: { projectId: imported, acts: { isEmpty: false } } })).toBe(1);
    });
});
