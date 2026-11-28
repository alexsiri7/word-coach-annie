// The linter on games held in memory, beyond the game-linter acceptance scenarios (#1506).
import { describe, it, expect } from "vitest";
import { lintGame, type StoredObject } from "@/lib/game/lint";
import type { GameObjectKind } from "@/schemas/game-objects";
import { COUNTER, DOOR, FLYER, PROTAGONIST, improvNode, model, room } from "./game-fixtures";
import type { GameObjectInput, Hotspot } from "./game-acceptance";

const object = <K extends GameObjectKind & keyof GameObjectInput>(kind: K, value: GameObjectInput[K]): StoredObject => ({ kind, id: value.id, object: value });

/** The acceptance tests' small game, which has no lint errors and no warnings. */
function tuneStreet(): StoredObject[] {
    return [
        ...["scene/street", "scene/shop", "object/flyer"].map((id) => object("model", model(id))),
        object("model", model("character/bartender", { height: 1.55 })),
        object("world", { id: "street", name: "Street", start: "street" }),
        object("character", { id: "bartender", name: "Bartender", model: "character/bartender" }),
        object("object", { id: "flyer", name: "Flyer", model: "object/flyer" }),
        object("item", { id: "map", name: "Map", noUse: "That doesn't need a map." }),
        object("flag", { id: "door-open" }),
        object("stat", { id: "followers", name: "Followers", start: 0 }),
        object("act", { id: "1", name: "Act 1", goals: [{ id: "enter-shop", name: "Get into the shop" }] }),
        object("room", room("shop", [COUNTER])),
        object("room", room("street", [FLYER, DOOR])),
        object("conversation", { id: "bartender-talk", character: "bartender", entry: "improv", nodes: [improvNode()] }),
        object("game", { id: "game", name: "Tune Street", start: { room: "street", items: [] }, protagonist: { name: PROTAGONIST, model: "character/bartender" } }),
    ];
}

/** The game with `changes` in place of the objects of the same kind and id, and added where there are none. */
function tuneStreetWith(...changes: StoredObject[]): StoredObject[] {
    const game = tuneStreet();
    for (const change of changes) {
        const at = game.findIndex((o) => o.kind === change.kind && o.id === change.id);
        if (at >= 0) game[at] = change;
        else game.push(change);
    }
    return game;
}

function hotspot(id: string, interactions: Hotspot["interactions"]): Hotspot {
    return { id, name: id, verb: "Use", target: { node: id }, walkTo: { x: 640, y: 600 }, interactions };
}

describe("lintGame", () => {
    it("finds nothing in a game that holds together", () => {
        expect(lintGame(tuneStreet())).toEqual({ errors: [], warnings: [] });
    });

    it("reports an unreachable room, an unreachable ending and a softlock in one game", () => {
        const out = hotspot("out", [{ verb: "go", effects: [{ goTo: "street" }] }]);
        const { errors } = lintGame(tuneStreetWith(
            object("model", model("scene/cellar")),
            object("room", room("cellar", [])),
            object("act", { id: "ending-a", name: "A star", goals: [] }),
            object("act", { id: "ending-b", name: "A band", goals: [] }),
            object("act", {
                id: "1", name: "Act 1", goals: [{ id: "enter-shop", name: "Get into the shop" }],
                next: [{ act: "ending-a", when: [{ stat: "followers", atLeast: 10 }] }, { act: "ending-b" }],
            }),
            object("room", room("street", [{ ...FLYER, presentWhen: [{ not: { pickedUp: "map" } }] }, DOOR, hotspot("bin", [{ verb: "use", item: "map", effects: [{ take: "map" }] }])])),
            object("room", room("shop", [COUNTER, out])),
        ));

        expect(errors).toEqual([
            expect.objectContaining({ object: { kind: "room", id: "cellar" }, field: "" }),
            {
                severity: "error",
                object: { kind: "act", id: "ending-a" },
                field: "",
                message: 'ending "ending-a" can never be reached: act "1" leads to it only when stat "followers" is at least 10, which never holds when its goals are reached',
                related: [{ object: { kind: "act", id: "1" }, field: "next[0].when[0]" }],
            },
            {
                severity: "error",
                object: { kind: "room", id: "street" },
                field: "hotspots[bin].interactions[0]",
                message: 'After this runs, the game can no longer be finished: it takes item "map", which room "shop" at hotspots[counter].interactions[0] still needs',
                related: [{ object: { kind: "room", id: "shop" }, field: "hotspots[counter].interactions[0]" }],
            },
        ]);
    });

    it("reports an object that breaks a rule a save holds it to, at its field", () => {
        const conversation = { id: "bartender-talk", character: "bartender", entry: "improv", nodes: [improvNode({ turnLimit: undefined })] };

        const { errors } = lintGame(tuneStreetWith(object("conversation", conversation)));

        expect(errors).toEqual([expect.objectContaining({
            object: { kind: "conversation", id: "bartender-talk" }, field: "nodes[improv].turnLimit", message: "an improv node needs a turn limit",
        })]);
    });

    it("takes a hotspot's entity for a character or an object, and reports it when it is neither", () => {
        const at = { x: 400, y: 600 };
        const street = (entity: string) =>
            object("room", room("street", [FLYER, DOOR, { ...hotspot("barkeep", []), target: { entity, at } }]));

        expect(lintGame(tuneStreetWith(street("bartender"))).errors).toEqual([]);
        expect(lintGame(tuneStreetWith(street("ghost"))).errors).toEqual([expect.objectContaining({
            object: { kind: "room", id: "street" }, field: "hotspots[barkeep].target.entity", message: 'there is no character or object "ghost" in this game',
        })]);
    });

    it("reports a model of the wrong kind", () => {
        const { errors } = lintGame(tuneStreetWith(object("model", model("scene/shop", { kind: "object" }))));

        expect(errors).toEqual([expect.objectContaining({
            object: { kind: "room", id: "shop" }, field: "model", message: 'model "scene/shop" is an object model, not a scene model',
        })]);
    });

    it("reports a puzzle that can never be solved, naming the condition that never holds", () => {
        const puzzle = { id: "guitar", name: "Get a working guitar", requires: [{ has: "map" }], solvedWhen: { flag: "guitar-fixed" }, grants: [] };

        const { errors } = lintGame(tuneStreetWith(object("flag", { id: "guitar-fixed" }), object("puzzle", puzzle)));

        expect(errors).toEqual([expect.objectContaining({
            object: { kind: "puzzle", id: "guitar" }, field: "solvedWhen", message: 'puzzle "guitar" can never be solved: it is solved when flag "guitar-fixed" is true, which never holds',
        })]);
    });

    it("warns about an item nothing uses and an improv node without a fallback", () => {
        const conversation = { id: "bartender-talk", character: "bartender", entry: "improv", nodes: [improvNode({ fallback: undefined })] };

        const { errors, warnings } = lintGame(tuneStreetWith(
            object("item", { id: "pebble", name: "Pebble", noUse: "No." }),
            object("conversation", conversation),
        ));

        expect(errors).toEqual([]);
        expect(warnings.map(({ object, field }) => ({ object, field }))).toEqual([
            { object: { kind: "item", id: "pebble" }, field: "" },
            { object: { kind: "conversation", id: "bartender-talk" }, field: "nodes[improv].fallback" },
        ]);
    });

    it("reports a game with no settings and no act, and does not play it", () => {
        const game = tuneStreet().filter((o) => o.kind !== "game" && o.kind !== "act");

        const { errors } = lintGame(game);

        expect(errors.map((e) => e.message)).toEqual([
            "The game has no settings: its start room, start items and protagonist",
            "The game has no act: play starts in the first one",
            'there is no goal "enter-shop" in this game',
        ]);
    });
});
