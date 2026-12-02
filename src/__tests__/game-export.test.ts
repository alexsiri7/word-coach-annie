import { describe, it, expect } from "vitest";
import { exportGame } from "@/lib/game/export";
import { GameObjectEntrySchema, type GameObjectEntry } from "@/schemas/game-objects";
import { improvNode } from "./game-fixtures";

const e = (kind: string, object: object) => GameObjectEntrySchema.parse({ kind, object }) as GameObjectEntry;
const settings = e("game", { id: "game", name: "G", start: { room: "street", items: [] }, protagonist: { name: "P", model: "character/c" } });
const clean = { errors: [], warnings: [] };
const conversation = (id: string, nodes: object[]) => e("conversation", { id, character: "bartender", entry: "improv", nodes });

const refusal = (entries: GameObjectEntry[]) => {
    const result = exportGame([settings, ...entries], clean);
    return "refused" in result ? result.refused : [];
};

describe("exportGame", () => {
    it("refuses what schema version 1 cannot play, naming it", () => {
        const line = { id: "hello", type: "line", speaker: "bartender", text: "Hello.", next: null };
        const promised = { id: "promised", when: "she promises", effects: [{ set: "door-open", to: true }], next: null };
        expect(refusal([conversation("scripted", [line])])).toEqual([
            'conversation "scripted": node "hello" is a line node, and schema version 1 plays improvised conversations only',
        ]);
        expect(refusal([conversation("effects", [improvNode({ outcomes: [promised] })])])).toEqual([
            'conversation "effects": improv node "improv" has effects on its outcomes or fallback, and schema version 1 runs the character\'s onGoal instead',
        ]);
        expect(refusal([conversation("two", [improvNode(), improvNode({ id: "again" })])])).toEqual([
            'conversation "two" has 2 improv nodes, and schema version 1 allows one per conversation',
        ]);
        expect(refusal([conversation("a", [improvNode()]), conversation("b", [improvNode()])])).toEqual([
            'character "bartender" has improvised conversations "a" and "b", and schema version 1 gives a character one',
        ]);
    });

    it("refuses with the linter's errors, before building anything", () => {
        const error = { severity: "error" as const, message: "no way in", object: { kind: "room" as const, id: "shop" }, field: "" };
        expect(exportGame([settings], { errors: [error], warnings: [] })).toEqual({ refused: ['room "shop": no way in'] });
        const nameless = { ...error, message: "no name", object: { kind: "game" as const, id: "game" }, field: "name" };
        expect(exportGame([settings], { errors: [nameless], warnings: [] })).toEqual({ refused: ["game settings at name: no name"] });
    });

    it("names schema 1.1 when the game uses a move, 1.0 otherwise", () => {
        const manifest = (entries: GameObjectEntry[]) => {
            const result = exportGame([settings, ...entries], clean);
            if ("refused" in result) throw new Error(result.refused.join("\n"));
            return JSON.parse(String(result.bundle.files.find((f) => f.path === "manifest.json")?.content)).schemaVersion;
        };
        expect(manifest([])).toBe("1.0");
        expect(manifest([e("character", { id: "c", name: "C", model: "character/c", onGoal: [{ effects: [{ move: "player", to: { x: 1, y: 2 } }] }] })])).toBe("1.1");
        expect(manifest([e("character", { id: "c", name: "C", model: "character/c", onGoal: [{ effects: [{ hide: "player" }, { show: "player" }] }] })])).toBe("1.2");
    });

    it("writes nested and hidden goals as authored, and names schema 1.3 when the game uses them, addGoal or shown", () => {
        const bundle = (entries: GameObjectEntry[]) => {
            const result = exportGame([settings, ...entries], clean);
            if ("refused" in result) throw new Error(result.refused.join("\n"));
            const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
            return { schema: read("manifest.json").schemaVersion, acts: read("content/acts.json").acts };
        };
        const tree = [{ id: "star", name: "Star", goals: [{ id: "crows", name: "Crows", hidden: true, goals: [{ id: "crow-1", name: "Crow", hidden: true }] }] }];
        expect(bundle([e("act", { id: "1", name: "One", goals: tree })])).toEqual({ schema: "1.3", acts: [{ id: "1", name: "One", goals: tree }] });
        expect(bundle([e("act", { id: "1", name: "One", goals: [{ id: "lost", name: "Lost", hidden: false }] })]).schema).toBe("1.3");
        expect(bundle([e("act", { id: "1", name: "One", goals: [{ id: "star", name: "Star" }] })]).schema).toBe("1.0");
        const zooming = e("act", { id: "1", name: "One", goals: [{ id: "star", name: "Star" }] });
        expect(bundle([zooming, e("character", { id: "c", name: "C", model: "character/c", onGoal: [{ effects: [{ zoom: "fame" }, { zoomOut: true }] }] })]).schema).toBe("1.4");
        const reacting = (effects: object[], when?: object[]) => e("character", { id: "c", name: "C", model: "character/c", onGoal: [{ effects, ...(when && { when }) }] });
        expect(bundle([reacting([{ addGoal: "star" }])]).schema).toBe("1.3");
        expect(bundle([reacting([{ hide: "player" }, { show: "player" }], [{ not: { shown: "star" } }])]).schema).toBe("1.3");
    });

    it("writes an entity hotspot's name from its character's current name, and a node hotspot's own", () => {
        const hotspots = [
            { id: "cop", name: "Beetroot cop", verb: "Talk to", target: { entity: "cop", at: { x: 600, y: 580 } }, walkTo: { x: 600, y: 590 }, interactions: [] },
            { id: "door", name: "Door", verb: "Go out", target: { node: "door" }, walkTo: { x: 1100, y: 590 }, interactions: [] },
        ];
        const station = e("room", {
            id: "street", world: "w", model: "scene/street", label: "STREET", place: { verb: "On", name: "the street" }, hint: "",
            start: { x: 640, y: 600 }, walkable: [{ x: 100, y: 560 }, { x: 1180, y: 560 }, { x: 1180, y: 630 }, { x: 100, y: 630 }], hotspots,
        });
        const exported = (copName: string) => {
            const result = exportGame([settings, e("character", { id: "cop", name: copName, model: "character/cop" }), station], clean);
            if ("refused" in result) throw new Error(result.refused.join("\n"));
            return JSON.parse(String(result.bundle.files.find((f) => f.path === "content/rooms/street.json")?.content)).hotspots;
        };
        expect(exported("Beet cop")).toEqual([{ ...hotspots[0], name: "Beet cop" }, hotspots[1]]);
        expect(exported("Sergeant Beet")[0].name).toBe("Sergeant Beet");
        expect(Object.keys(exported("Beet cop")[0]).slice(0, 2)).toEqual(["id", "name"]);
    });

    it("lists acts in the order they are played, whatever order they were added in", () => {
        const acts = [
            e("act", { id: "4-band", name: "Band", goals: [] }),
            e("act", { id: "4-star", name: "Star", goals: [] }),
            e("act", { id: "3", name: "Three", goals: [], next: [{ act: "4-star", when: [{ stat: "followers", atLeast: 10 }] }, { act: "4-band" }] }),
            e("act", { id: "2", name: "Two", goals: [], next: [{ act: "3" }] }),
            e("act", { id: "1", name: "One", goals: [], next: [{ act: "2" }] }),
        ];
        const result = exportGame([settings, ...acts], clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const file = result.bundle.files.find((f) => f.path === "content/acts.json");
        expect(JSON.parse(String(file?.content)).acts.map((a: { id: string }) => a.id)).toEqual(["1", "2", "3", "4-star", "4-band"]);
    });
});
