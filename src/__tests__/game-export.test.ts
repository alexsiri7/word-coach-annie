import { describe, it, expect } from "vitest";
import { exportGame } from "@/lib/game/export";
import { GameObjectEntrySchema, type GameObjectEntry } from "@/schemas/game-objects";
import { improvNode, room } from "./game-fixtures";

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

    it("refuses ids the engine cannot find a file by, naming them", () => {
        const named = (name: string) => e("game", { id: "game", name, start: { room: "street", items: [] }, protagonist: { name: "P", model: "character/c" } });
        const aRoom = (id: string) => e("room", room(id, []));
        const refused = (entries: GameObjectEntry[]) => {
            const result = exportGame(entries, clean);
            return "refused" in result ? result.refused : [];
        };
        expect(refused([named("Café Ünd Bar!"), aRoom("Main Street")])).toEqual([]);
        expect(refused([named("???")])).toEqual([
            'game "game": its name "???" gives the engine id "", and the engine takes an id of 1 to 40 lowercase letters, digits and dashes',
        ]);
        expect(refused([settings, ...["..", ".", "a/b", "a\\b"].map(aRoom)])).toEqual(
            ["..", ".", "a/b", "a\\b"].map((id) => `room "${id}": a room's id names its file in the bundle, so it cannot hold / or \\ or be . or ..`),
        );
        const sheet = (character: string) => e("conversation", { id: `${character}-talk`, character, entry: "improv", nodes: [improvNode()] });
        expect(refused([named("A Game Whose Name Is Long"), sheet("Bartender"), sheet("the-longest-bartender")])).toEqual(
            ["Bartender", "the-longest-bartender"].map(
                (id) => `character "${id}": the engine reads a character's sheet only for an id of lowercase letters, digits and dashes, at most 40 with the game's id "a-game-whose-name-is-long/"`,
            ),
        );
    });

    it("refuses with the linter's errors, before building anything", () => {
        const error = { severity: "error" as const, message: "no way in", object: { kind: "room" as const, id: "shop" }, field: "" };
        expect(exportGame([settings], { errors: [error], warnings: [] })).toEqual({ refused: ['room "shop": no way in'] });
    });
});
