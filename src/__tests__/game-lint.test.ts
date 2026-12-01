import { describe, it, expect } from "vitest";
import { lintGame } from "@/lib/game/lint";
import { improvNode } from "./game-fixtures";
import { GameObjectEntrySchema, type GameObjectEntry } from "@/schemas/game-objects";

const e = (kind: string, object: object) => GameObjectEntrySchema.parse({ kind, object }) as GameObjectEntry;
const floor = [{ x: 0, y: 500 }, { x: 1280, y: 500 }, { x: 1280, y: 640 }, { x: 0, y: 640 }];
const roomObject = (id: string, hotspots: object[] = []) => ({
    id, world: "street", model: "scene/s", label: id, place: { verb: "In", name: id }, hint: "", start: { x: 640, y: 600 }, walkable: floor, hotspots,
});
const room = (id: string, hotspots: object[]) => e("room", roomObject(id, hotspots));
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
        const bell = { id: "bell", name: "Bell", verb: "Ring", target: { node: "bell" }, walkTo: { x: 640, y: 600 }, interactions: [{ verb: "look", effects: [{ reachGoal: "done" }] }] };
        const acts = [
            e("act", { id: "1", name: "One", goals: [{ id: "done", name: "Done" }, { id: "never", name: "Never" }], next: [{ act: "2" }] }),
            e("act", { id: "2", name: "Two", goals: [], next: [{ act: "end" }] }),
            e("act", { id: "end", name: "End", goals: [] }),
        ];
        const { errors } = lintGame([...base, ...acts, room("street", [bell])]);
        expect(errors.map((f) => `${f.object.id}: ${f.message}`)).toEqual([
            '1: act "1" can never end: nothing reaches its goal never',
            '2: act "2" can never be reached: act "1" never ends (goal never)',
            'end: ending "end" can never be reached: act "2", which leads to it, is never reached',
        ]);
    });

    it("warns, not errs, on an act nothing is written for yet, and on the acts after it", () => {
        const bell = { id: "bell", name: "Bell", verb: "Ring", target: { node: "bell" }, walkTo: { x: 640, y: 600 }, interactions: [{ verb: "look", effects: [{ reachGoal: "done" }] }] };
        const acts = [
            e("act", { id: "1", name: "One", goals: [{ id: "done", name: "Done" }], next: [{ act: "2" }] }),
            e("act", { id: "2", name: "Two", goals: [{ id: "later", name: "Later" }], next: [{ act: "3" }] }),
            e("act", { id: "3", name: "Three", goals: [{ id: "later-still", name: "Later still" }], next: [{ act: "end" }] }),
            e("act", { id: "end", name: "End", goals: [] }),
        ];
        const { errors, warnings } = lintGame([...base, ...acts, room("street", [bell])]);
        expect(errors.filter((f) => f.object.kind === "act")).toEqual([]);
        expect(warnings.filter((f) => f.object.kind === "act").map((f) => `${f.object.id}: ${f.message}`)).toEqual([
            '2: act "2" is not written yet: nothing reaches any of its goals',
            '3: act "3" waits for an act that is not written yet',
            'end: ending "end" waits for an act that is not written yet',
        ]);
    });

    it("checks hiding the player: a hide needs a show after it, which lands on the floor", () => {
        const street = e("room", { ...roomObject("street", []), onStart: [
            { effects: [{ hide: "player" }, { say: "..." }, { show: "player", at: { x: 640, y: 600 } }] },
            { effects: [{ hide: "player" }, { show: "player", at: { x: 640, y: 100 } }] },
            { effects: [{ show: "player" }, { hide: "player" }] },
        ] });
        const { errors } = lintGame([...base, street]);
        expect(errors.filter((f) => f.message.includes("player")).map((f) => `${f.field}: ${f.message}`)).toEqual([
            "onStart[1].effects[1].at: street on entering: the player cannot appear at (640, 100): it is off room street's floor",
            'onStart[2].effects[1]: street on entering: hides the player with no "show" after it, so the player would be left out of the scene',
        ]);
    });

    it("errs on a placed character or object standing off its room's floor", () => {
        const coach = { id: "coach", name: "Coach", verb: "Look at", target: { entity: "c", at: { x: -350, y: 541 } }, walkTo: { x: 640, y: 600 }, interactions: [] };
        const { errors } = lintGame([...base, e("character", { id: "c", name: "C", model: "character/c" }), e("room", roomObject("street", [coach]))]);
        expect(errors.filter((f) => f.message.includes("off the room's floor")).map((f) => `${f.field}: ${f.message}`)).toEqual([
            'hotspots[coach].target.at: Room street: Coach stands at (-350, 541), off the room\'s floor; to start it off-screen, give its first move a "from" point instead',
        ]);
    });

    it("checks moves: an unknown mover errs, the player stays on the floor, an object may leave the frame", () => {
        const coach = { id: "coach", name: "Coach", verb: "Look at", target: { entity: "c", at: { x: 300, y: 541 } }, walkTo: { x: 640, y: 600 }, interactions: [] };
        const street = e("room", { ...roomObject("street", [coach]), onStart: [{ effects: [
            { move: "coach", from: { x: -400, y: 541 }, to: { x: 300, y: 541 } },
            { move: "coach", to: { x: 1700, y: 541 } },
            { move: "player", to: { x: 640, y: 600 } },
            { move: "player", to: { x: 640, y: 100 } },
            { move: "bus", to: { x: 0, y: 0 } },
        ] }] });
        const { errors } = lintGame([...base, e("character", { id: "c", name: "C", model: "character/c" }), street]);
        expect(errors.filter((f) => f.message.includes("move") || f.message.includes("player cannot")).map((f) => `${f.field}: ${f.message}`)).toEqual([
            "onStart[0].effects[3].to: street on entering: the player cannot move to (640, 100): it is off room street's floor",
            'onStart[0].effects[4].move: street on entering: move names "bus", which is no character or object placed in a room (nor "player")',
        ]);
    });

    it("reports ids the engine cannot find a file by, naming the fix", () => {
        const named = (name: string) => e("game", { id: "game", name, start: { room: "street", items: [] }, protagonist: { name: "P", model: "character/c" } });
        const others = base.filter((entry) => entry.kind !== "game");
        const idErrors = (entries: GameObjectEntry[]) =>
            lintGame([...others, room("street", []), ...entries]).errors.filter((f) => f.message.includes("engine") || f.message.includes("bundle")).map((f) => `${f.object.kind} ${f.object.id} ${f.field}: ${f.message}`);
        const talker = (id: string) => [
            e("character", { id, name: id, model: "character/c" }),
            e("conversation", { id: `${id}-talk`, character: id, entry: "improv", nodes: [improvNode()] }),
        ];

        expect(idErrors([named("Café Ünd Bar!"), e("room", roomObject("Main Street"))])).toEqual([]);
        expect(idErrors([named("???")])).toEqual(['game game name: the game\'s name "???" needs a letter or a digit: the engine names the game after it']);
        const long = "One Two Three Four Five Six Seven Eight Nine";
        expect(idErrors([named(long)])).toEqual([
            `game game name: the game's name "${long}" is too long: the engine names the game "one-two-three-four-five-six-seven-eight-nine", 44 characters, and takes at most 40`,
        ]);
        const bad = ["..", ".", "a/b", "a\\b", "back#2", "why?", "100%", "back\tforth", "two\nlines", "two\rlines"];
        expect(idErrors([named("G"), ...bad.map((id) => e("room", roomObject(id)))]).sort()).toEqual(
            bad.map((id) => `room ${id} : the id of room "${id}" names its file in the bundle, so it cannot hold / \\ # ? %, a tab or a line break, or be . or ..`).sort(),
        );
        expect(idErrors([named("A Game Whose Name Is Long"), ...talker("Bartender"), ...talker("the-longest-bartender")])).toEqual([
            'character Bartender : character "Bartender" has an improvised conversation, and the engine reads a character\'s sheet only for an id of lowercase letters, digits and dashes',
            'character the-longest-bartender : the engine saves the conversation with character "the-longest-bartender" as "a-game-whose-name-is-long/the-longest-bartender", 47 characters, and takes at most 40: shorten the game\'s name or the character\'s id',
        ]);
        expect(idErrors([named("G"), e("character", { id: "Bartender", name: "B", model: "character/c" })])).toEqual([]);
    });
});
