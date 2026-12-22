// Fixing a chat on the dev site (openspec/specs/game-export, "Fixing a chat on the dev site"):
// Punland's dev site keeps a chat fixed in dev mode as a written-chat stage on the character, which
// the export then carries in content/chats.json (Punland schema 1.94).
import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/api-auth", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/lib/api-auth")>();
    return { ...actual, getCurrentUserId: vi.fn(() => null as string | null) };
});
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
vi.mock("@/lib/storage/object-storage", async (importOriginal) =>
    (await import("./game-acceptance")).fakeStorage(await importOriginal()));

import { NextRequest } from "next/server";
import { POST } from "@/app/api/projects/[id]/game/chats/[character]/route";
import { json, seededGame } from "./game-acceptance";

async function keep(projectId: string, character: string, body: unknown) {
    const req = new NextRequest(`http://localhost/api/projects/${projectId}/game/chats/${character}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
    });
    const res = await POST(req, { params: Promise.resolve({ id: projectId, character }) });
    return { status: res.status, body: await res.json() };
}

describe("POST /api/projects/[id]/game/chats/[character]", () => {
    it("adds a stage, replaces a stage with its id, and the export carries them in content/chats.json", async () => {
        const { game, projectId } = await seededGame();
        const base = { id: "base", opening: "Evening.", topics: [{ ask: "Who are you?", reply: "The barkeep." }] };
        expect(await keep(projectId, "bartender", { stage: base })).toEqual({ status: 200, body: { ok: true } });
        const fixed = { ...base, opening: "Evening, love.", topics: [{ ask: "Who are you?", reply: "Who's asking?" }] };
        const later = { id: "fixed-1", when: [{ act: "1" }], note: "Fixed in dev mode.", opening: "You again.", topics: [] };
        expect((await keep(projectId, "bartender", { stage: fixed })).status).toBe(200);
        expect((await keep(projectId, "bartender", { stage: later })).status).toBe(200);
        const bartender = await game.get(projectId, "character", "bartender");
        expect(bartender.chats).toEqual([fixed, later]);
        // The rest of the character is as it was.
        expect(bartender.name).toBe("Bartender");
        const bundle = await game.exportGame(projectId);
        expect(json(bundle.files, "content/chats.json")).toEqual({ chats: { bartender: [fixed, later] } });
    });

    it("keeps that a reply closes the conversation, and names schema 1.101 for it", async () => {
        const { game, projectId } = await seededGame();
        const stage = { id: "base", opening: "Evening.", topics: [{ ask: "Who are you?", reply: "Nobody. Good night.", ends: true }] };
        expect((await keep(projectId, "bartender", { stage: { ...stage, topics: [{ ...stage.topics[0], ends: false }] } })).status).toBe(400);
        expect((await keep(projectId, "bartender", { stage })).status).toBe(200);
        const bundle = await game.exportGame(projectId);
        expect(json(bundle.files, "content/chats.json")).toEqual({ chats: { bartender: [stage] } });
        expect(json(bundle.files, "manifest.json")).toMatchObject({ schemaVersion: "1.101" });
    });

    it("keeps when an option shows and what it gives, and names schema 1.102 for it", async () => {
        const { game, projectId } = await seededGame();
        const topic = { ask: "Any milk?", reply: "Coming up.", when: [{ not: { act: "1" } }], gives: [{ give: "map" }, { set: "door-open", to: true }] };
        const stage = { id: "base", opening: "Evening.", topics: [topic] };
        expect((await keep(projectId, "bartender", { stage: { ...stage, topics: [{ ...topic, when: [{ nonsense: true }] }] } })).status).toBe(400);
        expect((await keep(projectId, "bartender", { stage: { ...stage, topics: [{ ...topic, gives: [{ wait: 100 }] }] } })).status).toBe(400);
        expect((await keep(projectId, "bartender", { stage })).status).toBe(200);
        const bundle = await game.exportGame(projectId);
        expect(json(bundle.files, "content/chats.json")).toEqual({ chats: { bartender: [stage] } });
        expect(json(bundle.files, "manifest.json")).toMatchObject({ schemaVersion: "1.102" });
    });

    it("refuses a stage for no character, and a stage that isn't one", async () => {
        const { projectId } = await seededGame();
        expect((await keep(projectId, "nobody", { stage: { id: "base", opening: "Hi.", topics: [] } })).status).toBe(404);
        const bad = await keep(projectId, "bartender", { stage: { id: "base", opening: "Hi.", topics: [{ ask: "", reply: "No." }] } });
        expect(bad.status).toBe(400);
        expect((await keep(projectId, "bartender", {})).status).toBe(400);
    });
});
