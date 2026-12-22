// Changing what the story requires and gives on the dev site (openspec/specs/game-export): Punland's
// dev site sends lists of conditions or effects as they were and as changed; all are kept, or none.
import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/api-auth", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/lib/api-auth")>();
    return { ...actual, getCurrentUserId: vi.fn(() => null as string | null) };
});
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
vi.mock("@/lib/storage/object-storage", async (importOriginal) =>
    (await import("./game-acceptance")).fakeStorage(await importOriginal()));

import { NextRequest } from "next/server";
import { POST } from "@/app/api/projects/[id]/game/rules/route";
import { seededGame } from "./game-acceptance";

async function change(projectId: string, body: unknown) {
    const req = new NextRequest(`http://localhost/api/projects/${projectId}/game/rules`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
    });
    const res = await POST(req, { params: Promise.resolve({ id: projectId }) });
    return { status: res.status, body: await res.json() };
}

const trigger = {
    id: "map-asked",
    condition: "the cat has asked for a map",
    when: [{ act: "1" }],
    onFire: [{ effects: [{ say: "Here." }, { give: "map" }] }],
};
const at = { kind: "character", id: "bartender" };
const when = ["triggers", { id: "map-asked" }, "when"];
const effects = ["triggers", { id: "map-asked" }, "onFire", 0, "effects"];

async function withTrigger() {
    const seeded = await seededGame();
    await seeded.game.save(seeded.projectId, "character", { id: "bartender", name: "Bartender", model: "character/bartender", triggers: [trigger] });
    const stored = async () => (await seeded.game.get(seeded.projectId, "character", "bartender")).triggers;
    return { ...seeded, stored };
}

describe("POST /api/projects/[id]/game/rules", () => {
    it("changes what a trigger requires and gives, and leaves the rest of it as it was", async () => {
        const { projectId, stored } = await withTrigger();
        const requires = [{ act: "1" }, { not: { has: "map" } }];
        const gives = [{ say: "Here." }, { give: "map" }, { reachGoal: "enter-shop" }];
        const edits = [
            { ...at, path: when, was: trigger.when, now: requires },
            { ...at, path: effects, was: trigger.onFire[0].effects, now: gives },
        ];
        expect(await change(projectId, { edits })).toEqual({ status: 200, body: { ok: true } });
        expect(await stored()).toEqual([{ ...trigger, when: requires, onFire: [{ effects: gives }] }]);
        // With no condition left it has no `when`, and one can be added where there is none.
        expect((await change(projectId, { edits: [{ ...at, path: when, was: requires, now: [] }] })).status).toBe(200);
        expect((await stored())?.[0]).not.toHaveProperty("when");
        expect((await change(projectId, { edits: [{ ...at, path: when, was: null, now: [{ act: "1" }] }] })).status).toBe(200);
        expect((await stored())?.[0].when).toEqual([{ act: "1" }]);
    });

    it("keeps none of the edits when one was changed in Annie meanwhile, or isn't valid", async () => {
        const { projectId, stored } = await withTrigger();
        const good = { ...at, path: when, was: trigger.when, now: [{ has: "map" }] };
        const stale = await change(projectId, { edits: [good, { ...at, path: effects, was: [], now: [] }] });
        expect(stale.status).toBe(400);
        expect(stale.body.error).toContain("reload the game");
        expect((await change(projectId, { edits: [good, { ...at, path: effects, was: trigger.onFire[0].effects, now: [{ nonsense: 1 }] }] })).status).toBe(400);
        expect(await stored()).toEqual([trigger]);
    });

    it("refuses anything but a list of conditions or effects, and an object the game lacks", async () => {
        const { projectId } = await withTrigger();
        expect((await change(projectId, { edits: [{ ...at, path: ["triggers"], was: [trigger], now: [] }] })).status).toBe(400);
        expect((await change(projectId, { edits: [{ kind: "character", id: "nobody", path: when, was: null, now: [] }] })).status).toBe(404);
        expect((await change(projectId, { edits: [{ kind: "wizard", id: "x", path: when, was: null, now: [] }] })).status).toBe(400);
        expect((await change(projectId, {})).status).toBe(400);
    });
});
