import { describe, it, expect } from "vitest";
import { lintGame } from "@/lib/game/lint";
import { GameObjectEntrySchema, type GameObjectEntry } from "@/schemas/game-objects";

const e = (kind: string, object: object) => GameObjectEntrySchema.parse({ kind, object }) as GameObjectEntry;
const floor = [{ x: 0, y: 500 }, { x: 1280, y: 500 }, { x: 1280, y: 640 }, { x: 0, y: 640 }];
const room = (id: string, hotspots: object[]) => e("room", {
    id, world: "street", model: "scene/s", label: id, place: { verb: "In", name: id }, hint: "", start: { x: 640, y: 600 }, walkable: floor, hotspots,
});
const base = [
    e("model", { id: "scene/s", kind: "scene", file: "s.glb", artSpec: { prompt: "", notes: "", referenceImages: [] }, status: "final" }),
    e("model", { id: "character/c", kind: "character", file: "c.glb", artSpec: { prompt: "", notes: "", referenceImages: [] }, status: "final" }),
    e("world", { id: "street", name: "Street", start: "street" }),
    e("game", { id: "game", name: "G", start: { room: "street", items: [] }, protagonist: { name: "P", model: "character/c" } }),
];

describe("lintGame", () => {
    it("counts a hotspot's present-when as reading its flag", () => {
        const coach = { id: "coach", name: "Coach", verb: "Look at", target: { node: "coach" }, walkTo: { x: 640, y: 600 }, interactions: [], presentWhen: [{ flag: "coach", is: "in" }] };
        const bell = { id: "bell", name: "Bell", verb: "Ring", target: { node: "bell" }, walkTo: { x: 640, y: 600 }, interactions: [{ verb: "look", effects: [{ set: "coach", to: "in" }] }] };
        const { warnings } = lintGame([...base, e("flag", { id: "coach" }), room("street", [coach, bell])]);
        expect(warnings.filter((w) => w.object.id === "coach")).toEqual([]);
    });

    it("blames an ending on the unreachable act before it", () => {
        const acts = [
            e("act", { id: "1", name: "One", goals: [{ id: "never", name: "Never" }], next: [{ act: "2" }] }),
            e("act", { id: "2", name: "Two", goals: [], next: [{ act: "end" }] }),
            e("act", { id: "end", name: "End", goals: [] }),
        ];
        const { errors } = lintGame([...base, ...acts, room("street", [])]);
        expect(errors.map((f) => `${f.object.id}: ${f.message}`)).toEqual([
            '1: act "1" can never end: nothing reaches its goal never',
            '2: act "2" can never be reached: act "1" never ends (goal never)',
            'end: ending "end" can never be reached: act "2", which leads to it, is never reached',
        ]);
    });
});
