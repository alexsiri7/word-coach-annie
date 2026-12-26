// Fixing a cutscene's line on the dev site (openspec/specs/game-export, "Fixing a line on the dev
// site"): Punland's dev site sends a stored line as it was and as fixed, and every line field of the
// game's objects that says it word for word says the fix instead.
import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/api-auth", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/lib/api-auth")>();
    return { ...actual, getCurrentUserId: vi.fn(() => null as string | null) };
});
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
vi.mock("@/lib/storage/object-storage", async (importOriginal) =>
    (await import("./game-acceptance")).fakeStorage(await importOriginal()));

import { NextRequest } from "next/server";
import { POST } from "@/app/api/projects/[id]/game/lines/route";
import { withLineFixed } from "@/lib/controllers/game-objects";
import { seededGame } from "./game-acceptance";

async function fix(projectId: string, body: unknown) {
    const req = new NextRequest(`http://localhost/api/projects/${projectId}/game/lines`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
    });
    const res = await POST(req, { params: Promise.resolve({ id: projectId }) });
    return { status: res.status, body: await res.json() };
}

describe("POST /api/projects/[id]/game/lines", () => {
    it("fixes a room's line and an item's refusal, and leaves the rest of each object as it was", async () => {
        const { game, projectId } = await seededGame();
        expect(await fix(projectId, { was: "Welcome", text: "Welcome in, kid." })).toEqual({ status: 200, body: { ok: true, changed: 1 } });
        const shop = await game.get(projectId, "room", "shop");
        expect(JSON.stringify(shop)).toContain('"say":"Welcome in, kid."');
        expect(JSON.stringify(shop)).not.toContain('"say":"Welcome"');
        expect((await fix(projectId, { was: "That doesn't need a map.", text: "No map needed." })).status).toBe(200);
        expect(await game.get(projectId, "item", "map")).toEqual({ id: "map", name: "Map", noUse: "No map needed." });
    });

    it("answers 404 for a line nothing stores, and 400 for a body that isn't one", async () => {
        const { projectId } = await seededGame();
        expect((await fix(projectId, { was: "Something the AI said.", text: "Fixed." })).status).toBe(404);
        expect((await fix(projectId, { was: "Welcome" })).status).toBe(400);
        expect((await fix(projectId, { was: "Welcome", text: " " })).status).toBe(400);
    });
});

describe("withLineFixed", () => {
    it("fixes what the cat says of a memory and at the end of a day", () => {
        const object = { memory: { reminisce: "That coach." }, day: { endLine: "That coach." } };
        expect(withLineFixed(object, "That coach.", "Oh, that coach.").value).toEqual({
            memory: { reminisce: "Oh, that coach." },
            day: { endLine: "Oh, that coach." },
        });
    });

    it("fixes a prompt's text, which the cat says when it has one option only", () => {
        const object = { effects: [{ prompt: "I can get out.", options: [{ text: "Climb out", effects: [] }] }] };
        expect(withLineFixed(object, "I can get out.", "Out I get.").value).toEqual({
            effects: [{ prompt: "Out I get.", options: [{ text: "Climb out", effects: [] }] }],
        });
    });

    it("leaves a model's art prompt alone", () => {
        const model = { id: "object/sack", artSpec: { prompt: "A cheese sack." } };
        expect(withLineFixed(model, "A cheese sack.", "Fixed.")).toEqual({ value: model, found: false });
    });

    it("changes only line fields, never ids or names that happen to say the same", () => {
        const object = { id: "Welcome", name: "Welcome", effects: [{ say: "Welcome" }, { caption: " Welcome " }], deals: [{ gives: { line: "Welcome" } }], goals: [{ ask: "Welcome" }] };
        expect(withLineFixed(object, "Welcome", "Hi.")).toEqual({
            found: true,
            value: { id: "Welcome", name: "Welcome", effects: [{ say: "Hi." }, { caption: "Hi." }], deals: [{ gives: { line: "Hi." } }], goals: [{ ask: "Hi." }] },
        });
        expect(withLineFixed(object, "Bye", "Hi.").found).toBe(false);
    });
});
