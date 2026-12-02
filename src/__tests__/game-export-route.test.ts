import { describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";
import JSZip from "jszip";

vi.mock("@/lib/api-auth", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/lib/api-auth")>();
    return { ...actual, getCurrentUserId: vi.fn(() => null as string | null) };
});
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
vi.mock("@/lib/storage/object-storage", async (importOriginal) =>
    (await import("./game-acceptance")).fakeStorage(await importOriginal()));

import { app, improvNode, room, seededGame } from "./game-acceptance";
import { GET } from "@/app/api/projects/[id]/game/export/route";

async function downloadZip(projectId: string): Promise<Response> {
    const req = new NextRequest(`http://localhost/api/projects/${projectId}/game/export?format=zip`);
    return GET(req, { params: Promise.resolve({ id: projectId }) });
}

describe("GET /api/projects/[id]/game/export?format=zip", () => {
    it("zips the bundle's files at their paths, to the same bytes each time", async () => {
        const { game, projectId } = await seededGame();
        const { files } = await game.exportGame(projectId);

        const first = await downloadZip(projectId);
        expect(first.status).toBe(200);
        expect(first.headers.get("content-type")).toBe("application/zip");
        const bytes = Buffer.from(await first.arrayBuffer());

        const zip = await JSZip.loadAsync(bytes);
        const entries = await Promise.all(
            Object.values(zip.files).filter((f) => !f.dir).map(async (f) => ({ path: f.name, encoding: "utf8", content: await f.async("string") })),
        );
        expect(entries.sort((a, b) => (a.path < b.path ? -1 : 1))).toEqual(files);
        expect(Buffer.from(await (await downloadZip(projectId)).arrayBuffer())).toEqual(bytes);
    });
});

describe("exporting a game whose ids the engine cannot find a file by", () => {
    it("refuses, in the app and through MCP, with the errors lint_game reports", async () => {
        const { game, projectId } = await seededGame();
        await game.save(projectId, "room", room("back\tforth", [], { model: "scene/street" }));
        await game.save(projectId, "character", { id: "Bartender", name: "Bartender", model: "character/bartender" });
        await game.save(projectId, "conversation", { id: "big-talk", character: "Bartender", entry: "improv", nodes: [improvNode()] });

        const idErrors = (await game.lint(projectId)).errors.filter((f) => f.message.includes("engine") || f.message.includes("bundle"));
        expect(idErrors.map((f) => f.message)).toEqual([
            expect.stringContaining("the engine reads a character's sheet only for"),
            expect.stringContaining("names its file in the bundle"),
        ]);

        const reason = await game.refusal("export_game", { projectId });
        const res = await app.exportGame(projectId);
        expect(res.status).toBe(400);
        for (const { message } of idErrors) {
            expect(reason).toContain(message);
            expect(res.body.error).toContain(message);
        }
    });
});

describe("exporting a game the engine's own validator refuses", () => {
    it("refuses, in the app and through MCP, with the validator's message, which lint_game reports too", async () => {
        const { game, projectId } = await seededGame();
        // Only the engine checks that a world starts in one of its own rooms.
        await game.save(projectId, "world", { id: "dream", name: "Dream", start: "street" });
        const problem = "content/worlds.json worlds[1].start: is a room in another world";

        const engine = (await game.lint(projectId)).errors.filter((f) => f.message.includes(problem));
        expect(engine).toEqual([expect.objectContaining({ object: { kind: "world", id: "dream" }, field: "start" })]);

        const reason = await game.refusal("export_game", { projectId });
        const res = await app.exportGame(projectId);
        expect(res.status).toBe(400);
        expect(reason).toContain(problem);
        expect(res.body.error).toContain(problem);
    });
});
