// What a save of a game object is refused for by the rest of its game, told without a database.
import { describe, it, expect } from "vitest";
import { UserFacingError } from "@/lib/controllers/errors";
import { acceptedEntry } from "@/lib/game/save-rules";
import { GameObjectEntrySchema, type GameObjectEntry, type GameObjectKind } from "@/schemas/game-objects";
import { COUNTER, DOOR, model, room } from "./game-fixtures";

const entry = (kind: GameObjectKind, object: object): GameObjectEntry => GameObjectEntrySchema.parse({ kind, object });

const act = (id: string, ...goals: string[]) => entry("act", { id, name: `Act ${id}`, goals: goals.map((goal) => ({ id: goal, name: goal })) });

// The street's door arrives in the shop at (600, 600); the shop's counter reaches act 1's goal.
const GAME = [
    act("1", "enter-shop"),
    entry("flag", { id: "door-open" }),
    entry("world", { id: "street", name: "Tune Street", start: "street" }),
    entry("item", { id: "map", name: "Map", noUse: "No." }),
    entry("character", { id: "bartender", name: "Bartender", model: "character/bartender" }),
    entry("model", model("character/bartender")),
    entry("model", model("scene/street")),
    entry("model", model("scene/shop")),
    entry("room", room("street", [DOOR])),
    entry("room", room("shop", [COUNTER])),
];

function save(entry: GameObjectEntry): GameObjectEntry {
    const stored = GAME.find((e) => e.kind === entry.kind && e.object.id === entry.object.id);
    return acceptedEntry(entry, stored, GAME.filter((e) => e !== stored));
}

function refusal(entry: GameObjectEntry): string {
    try {
        save(entry);
    } catch (error) {
        if (error instanceof UserFacingError) return error.message;
        throw error;
    }
    throw new Error("the save was accepted");
}

/** The street's door, arriving in `to` at x. */
const doorTo = (to: string, x = 600) => ({ ...DOOR, interactions: [{ verb: "go" as const, effects: [{ goTo: to, at: { x, y: 600 } }] }] });

const NARROW = { walkable: [{ x: 700, y: 560 }, { x: 1180, y: 560 }, { x: 1180, y: 630 }, { x: 700, y: 630 }], start: { x: 900, y: 600 } };

describe("acceptedEntry", () => {
    it("accepts every object of a sound game as it is", () => {
        for (const stored of GAME) expect(save(stored)).toEqual(stored);
    });

    it.each([
        ["a goal another act has", act("2", "enter-shop"), 'goals[0].id: goal "enter-shop" already belongs to act "1"'],
        [
            "an act without a goal a rule still names",
            act("1"),
            'goals: goal "enter-shop" is still named by room "shop" at hotspots[counter].interactions[0].effects[1].reachGoal',
        ],
        [
            "a rule naming an object the game lacks",
            entry("room", room("street", [doorTo("attic")])),
            'hotspots[door].interactions[0].effects[0].goTo: there is no room "attic" in this game',
        ],
        ["a model the game lacks", entry("object", { id: "crate", name: "Crate", model: "object/crate" }), 'model: there is no model "object/crate" in this game'],
        [
            "a model of the wrong kind",
            entry("object", { id: "crate", name: "Crate", model: "scene/shop" }),
            'model: model "scene/shop" is a scene model, not a object model',
        ],
        [
            "a model changed to a kind its uses can't take",
            entry("model", model("scene/shop", { kind: "object" })),
            'kind: model "scene/shop" is used as a scene model by room "shop" at model',
        ],
        [
            "an arrival off the floor",
            entry("room", room("street", [doorTo("shop", 5000)])),
            'hotspots[door].interactions[0].effects[0].at: (5000, 600) is off the floor of room "shop"',
        ],
        [
            "a floor moved off an arrival",
            entry("room", room("shop", [COUNTER], NARROW)),
            'walkable: room "street" arrives at (600, 600) at hotspots[door].interactions[0].effects[0].at, which is off this floor',
        ],
    ])("refuses %s", (_what, saved, reason) => {
        expect(refusal(saved)).toBe(reason);
    });

    it("refuses an object that breaks several rules for the first one checked", () => {
        // A taken goal before a dropped one.
        const others = [...GAME.slice(1), act("2", "encore")];
        expect(() => acceptedEntry(act("1", "encore"), GAME[0], others)).toThrow('already belongs to act "2"');
        // A moved floor before a missing reference, that before a missing model, and that before an arrival.
        expect(refusal(entry("room", room("shop", [doorTo("attic")], { ...NARROW, model: "scene/none" })))).toMatch(/^walkable: /);
        expect(refusal(entry("room", room("street", [doorTo("attic")], { model: "scene/none" })))).toMatch(/there is no room "attic"/);
        expect(refusal(entry("room", room("street", [doorTo("shop", 5000)], { model: "scene/none" })))).toMatch(/there is no model "scene\/none"/);
    });
});
