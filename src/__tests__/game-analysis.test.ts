import { describe, it, expect } from "vitest";
import { analyseGame } from "@/lib/game/lint/analysis";
import { ConditionSchema, GameObjectEntrySchema, type GameObjectEntry } from "@/schemas/game-objects";

const e = (kind: string, object: object) => GameObjectEntrySchema.parse({ kind, object }) as GameObjectEntry;
const floor = [{ x: 0, y: 500 }, { x: 1280, y: 500 }, { x: 1280, y: 640 }, { x: 0, y: 640 }];
const room = (id: string, ...onEnter: object[]) =>
    e("room", {
        id, world: "street", model: "scene/s", label: id, place: { verb: "In", name: id }, hint: "", start: { x: 640, y: 600 }, walkable: floor, hotspots: [],
        onStart: [{ effects: onEnter }],
    });
const game = (items: string[] = []) => e("game", { id: "game", name: "G", start: { room: "street", items }, protagonist: { name: "P", model: "character/c" } });
const act = (...goals: object[]) => e("act", { id: "one", name: "One", goals });
/** A place whose effects run from anywhere. */
const watch = (...effects: object[]) => e("watch", { id: "w", when: [{ flag: "go" }], effects });

describe("analyseGame", () => {
    describe("rooms reached", () => {
        const reached = (...entries: GameObjectEntry[]) => [...analyseGame([game(), ...entries]).reachedRooms].sort();

        it("follows goTo from the start room, and not from a room nothing leads to", () => {
            expect(reached(room("street", { goTo: "bar" }), room("bar", { goTo: "attic" }), room("attic"), room("cave", { goTo: "tunnel" }), room("tunnel"))).toEqual(["attic", "bar", "street"]);
        });

        it("follows an effect outside any room, nested ones too", () => {
            expect(reached(room("street"), room("bar"), room("cave"), watch({ prompt: "Where?", options: [{ text: "Bar", effects: [{ goTo: "bar" }] }, { text: "Stay", effects: [] }] }))).toEqual(["bar", "street"]);
        });

        it("ignores a goTo to a room the game lacks", () => {
            expect(reached(room("street", { goTo: "nowhere" }))).toEqual(["street"]);
        });
    });

    describe("goals", () => {
        const goal = (id: string, more: object = {}) => ({ id, name: id, ...more });
        const facts = (goals: object[], ...effects: object[]) => {
            const analysis = analyseGame([game(), room("street"), act(...goals), watch(...effects)]);
            const at = (id: string) => analysis.goals.get(id)!;
            return { completes: (id: string) => analysis.completes(at(id)), hiddenForGood: (id: string) => analysis.hiddenForGood(at(id)) };
        };

        it("completes a leaf only once something reaches it", () => {
            const { completes } = facts([goal("a"), goal("b")], { reachGoal: "a" });
            expect([completes("a"), completes("b")]).toEqual([true, false]);
        });

        it("completes a parent by a reachGoal of its own, or once all its children complete", () => {
            const { completes } = facts(
                [
                    goal("own", { goals: [goal("own-1")] }),
                    goal("all", { goals: [goal("all-1"), goal("all-2")] }),
                    goal("some", { goals: [goal("some-1"), goal("some-2")] }),
                ],
                { reachGoal: "own" }, { reachGoal: "all-1" }, { reachGoal: "all-2" }, { reachGoal: "some-1" },
            );
            expect([completes("own"), completes("all"), completes("some")]).toEqual([true, true, false]);
        });

        it("hides a hidden goal for good unless an effect or a completed goal shows it", () => {
            const { hiddenForGood } = facts(
                [
                    goal("done", { opens: ["opened"] }), goal("never", { opens: ["shut"] }),
                    goal("opened", { hidden: true }), goal("shut", { hidden: true }), goal("added", { hidden: true }),
                    goal("above", { hidden: true, goals: [goal("below")] }),
                ],
                { reachGoal: "done" }, { addGoal: "added" }, { addGoal: "below" },
            );
            expect(["opened", "shut", "added", "above", "never"].filter(hiddenForGood)).toEqual(["shut"]);
        });
    });

    describe("conditions that can never hold", () => {
        const stat = (id: string, more: object) => e("stat", { id, name: id, ...more });
        const { never } = analyseGame([
            game(["key"]),
            room("street"),
            room("cave"),
            stat("grit", { start: 1 }),
            stat("charm", { start: 2 }),
            stat("fame", { sumOf: ["grit", "charm"] }),
            act({ id: "a", name: "a" }),
            watch({ changeStat: "grit", by: 3 }, { changeStat: "grit", by: -2 }, { set: "open", to: true }, { give: "hat" }, { wear: "hat" }),
        ]);
        const reasonFor = (condition: object) => never(ConditionSchema.parse(condition));

        it.each<[string, object]>([
            ["a stat within its start and gains", { stat: "grit", atLeast: 4 }],
            ["a computed stat within its parts' most", { stat: "fame", atLeast: 6 }],
            ["a flag set to that value", { flag: "open", is: true }],
            ["an item the player starts with", { has: "key" }],
            ["an item something puts on", { wearing: "hat" }],
            ["a room that is reached", { visited: "street" }],
            ["an any with one option that can hold", { any: [{ has: "nothing" }, { has: "key" }] }],
        ])("gives none for %s", (_, condition) => {
            expect(reasonFor(condition)).toBeNull();
        });

        it.each<[string, object, string]>([
            ["a stat above its most", { stat: "grit", atLeast: 5 }, "grit can reach at most 4, not 5"],
            ["a computed stat above its parts' most", { stat: "fame", atLeast: 7 }, "fame can reach at most 6, not 7"],
            ["a flag nothing sets", { flag: "shut" }, "nothing sets flag shut"],
            ["a flag never set to that value", { flag: "open", is: false }, "nothing sets flag open to false"],
            ["an item the player can't get", { has: "nothing" }, "the player can never get nothing"],
            ["an item carried but never put on", { wearing: "key" }, "nothing puts on key"],
            ["a goal nothing reaches", { goal: "a" }, "nothing reaches goal a"],
            ["a room never reached", { visited: "cave" }, "room cave can never be reached"],
            ["an any none of whose options can hold", { any: [{ has: "nothing" }, { flag: "shut" }] }, "the player can never get nothing"],
        ])("gives the reason for %s", (_, condition, reason) => {
            expect(reasonFor(condition)).toBe(reason);
        });
    });
});
