import { describe, it, expect } from "vitest";
import { readablePath, usesOf } from "@/lib/game/used-by";
import type { GameObjectEntry } from "@/schemas/game-objects";

const entry = (kind: string, object: Record<string, unknown>) => ({ kind, object }) as unknown as GameObjectEntry;

const flag = entry("flag", { id: "door-open" });
const act = entry("act", { id: "1", name: "Act 1", goals: [{ id: "get-in", name: "Get in", goals: [{ id: "find-key", name: "Find the key" }] }] });
const shop = entry("room", {
    id: "shop",
    world: "town",
    model: "scene/shop",
    walkable: [],
    start: { x: 0, y: 0 },
    hotspots: [
        {
            id: "door",
            name: "Door",
            target: { node: "door" },
            interactions: [{ verb: "use", effects: [{ say: "Creak." }, { set: "door-open" }, { reachGoal: "find-key" }] }],
            presentWhen: [{ not: { flag: "door-open" } }],
        },
    ],
    onStart: [{ effects: [{ say: "Hello." }] }, { when: [{ flag: "door-open" }], effects: [{ say: "Open." }] }],
});
const cop = entry("character", { id: "cop", name: "Cop", model: "character/cop", onQuit: [{ set: "door-open", to: false }] });
const talk = entry("conversation", {
    id: "cop-talk",
    character: "cop",
    nodes: [{ id: "ask", type: "branch", if: [{ flag: "door-open" }], then: "a", else: "b" }],
});
const game = [flag, act, shop, cop, talk];

describe("usesOf", () => {
    it("lists every place that names a flag, split into what sets it and what reads it", () => {
        const uses = usesOf(flag, game);
        expect(uses.map(({ kind, id, field, role }) => ({ kind, id, field, role }))).toEqual([
            { kind: "room", id: "shop", field: "hotspots[door].interactions[0].effects[1].set", role: "set" },
            { kind: "room", id: "shop", field: "hotspots[door].presentWhen[0].not.flag", role: "read" },
            { kind: "room", id: "shop", field: "onStart[1].when[0].flag", role: "read" },
            { kind: "character", id: "cop", field: "onQuit[0].set", role: "set" },
            { kind: "conversation", id: "cop-talk", field: "nodes[ask].if[0].flag", role: "read" },
        ]);
    });

    it("links each use to the editor that shows it: a room's opening is a cutscene", () => {
        expect(usesOf(flag, game).map((u) => u.target)).toEqual([
            { kind: "room", id: "shop" },
            { kind: "room", id: "shop" },
            { kind: "cutscene", owner: { kind: "room", id: "shop" }, scene: 1 },
            { kind: "character", id: "cop" },
            { kind: "conversation", id: "cop-talk" },
        ]);
    });

    it("counts the room a watch waits for the player to run across", () => {
        const runner = entry("watch", { id: "runner", when: [{ ran: "shop" }], effects: [{ say: "Phew." }] });
        expect(usesOf(shop, [...game, runner]).map(({ kind, id, field, role }) => ({ kind, id, field, role }))).toEqual([
            { kind: "watch", id: "runner", field: "when[0].ran", role: "names" },
        ]);
    });

    it("counts an act's goals, nested ones included, and says which goal", () => {
        expect(usesOf(act, game).map(({ id, goal, where }) => ({ id, goal, where }))).toEqual([
            { id: "shop", goal: "find-key", where: "hotspots door › interactions 1 › effects 3 › reach goal" },
        ]);
    });

    it("counts links outside rules, and not the object's own references", () => {
        const self = entry("character", { id: "cop", name: "Cop", model: "character/cop", onQuit: [{ talk: "cop" }] });
        expect(usesOf(self, [self, talk]).map(({ kind, field, role }) => ({ kind, field, role }))).toEqual([
            { kind: "conversation", field: "character", role: "names" },
        ]);
        expect(usesOf(entry("item", { id: "unused" }), game)).toEqual([]);
    });

    it("skips an object too half made to walk", () => {
        expect(usesOf(flag, [entry("room", { id: "broken" }), cop])).toHaveLength(1);
    });
});

describe("readablePath", () => {
    it("writes keys as words, list members by id or counted from 1", () => {
        expect(readablePath(["hotspots", 0, "presentWhen", 0, "not", "flag"], shop.object)).toBe("hotspots door › present when 1 › not › flag");
        expect(readablePath(["goals", 0, "goals", 0, "onReach", 1], act.object)).toBe("goals get-in › goals find-key › on reach 2");
    });
});
