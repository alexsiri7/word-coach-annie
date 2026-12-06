import { describe, it, expect } from "vitest";
import { characterHub, roomHub, ruleTarget } from "@/lib/game/hub";
import type { Character, GameObjectEntry, Room } from "@/schemas/game-objects";

const room = (id: string, hotspots: Room["hotspots"], onStart?: Room["onStart"]): Room => ({
    id, world: "w", model: "scene/x", label: id.toUpperCase(), place: { verb: "In", name: id }, hint: "", start: { x: 0, y: 0 }, walkable: [], hotspots, ...(onStart && { onStart }),
});
const cop: Character = { id: "cop", name: "Cop", model: "character/cop", knows: ["alibi"], doesNotKnow: ["gossip"] };

describe("characterHub (issue 1819)", () => {
    it("finds the rooms that place it, under the hotspot's own name only when it differs", () => {
        const entries: GameObjectEntry[] = [
            { kind: "room", object: room("pub", [
                { id: "cop", name: "Cop", verb: "Talk to", target: { entity: "cop", at: { x: 0, y: 0 } }, walkTo: { x: 0, y: 0 }, interactions: [] },
                { id: "cop-2", name: "Cop on a break", verb: "Talk to", target: { entity: "cop", at: { x: 0, y: 0 } }, walkTo: { x: 0, y: 0 }, interactions: [] },
                { id: "lamp", verb: "Look at", target: { entity: "lamp", at: { x: 0, y: 0 } }, walkTo: { x: 0, y: 0 }, interactions: [] },
            ]) },
        ];
        expect(characterHub(cop, entries).placements).toEqual([
            { room: "pub", roomLabel: "PUB", hotspot: "cop" },
            { room: "pub", roomLabel: "PUB", hotspot: "cop-2", name: "Cop on a break" },
        ]);
    });

    it("lists the knowledge it can tell: its own and the common it is not a stranger to", () => {
        const knowledge = (id: string, common?: boolean): GameObjectEntry => ({ kind: "knowledge", object: { id, answers: [], fact: "", line: "", ...(common && { common }) } });
        const hub = characterHub(cop, [knowledge("alibi"), knowledge("weather", true), knowledge("gossip", true), knowledge("secret")]);
        expect(hub.knowledge).toEqual([{ id: "alibi", common: false }, { id: "weather", common: true }]);
    });

    it("finds the rules that talk or chat to it, but not other mentions", () => {
        const entries: GameObjectEntry[] = [
            { kind: "item", object: { id: "badge", name: "Badge", noUse: "", onUse: [{ effects: [{ say: "Hm", by: "cop" }, { chat: "cop" }] }] } },
            { kind: "watch", object: { id: "w", when: [{ flag: "f" }], effects: [{ talk: "barb" }] } },
            { kind: "character", object: { ...cop, onGoal: [{ effects: [{ talk: "cop" }] }] } },
            { kind: "conversation", object: { id: "cop-talk", character: "cop", nodes: [] } },
        ] as GameObjectEntry[];
        const hub = characterHub(cop, entries);
        expect(hub.talkedToBy.map(({ kind, id, where, target }) => ({ kind, id, where, target }))).toEqual([
            { kind: "item", id: "badge", where: "onUse[0].effects[1]", target: { kind: "item", id: "badge" } },
            { kind: "character", id: "cop", where: "onGoal[0].effects[0]", target: { kind: "cutscene", owner: { kind: "character", id: "cop" }, scene: 0 } },
        ]);
        expect(hub.conversations).toEqual(["cop-talk"]);
    });

    it("names nothing for an object held partial rather than failing", () => {
        expect(characterHub(cop, [{ kind: "room", object: { id: "pub" } } as unknown as GameObjectEntry]).placements).toEqual([]);
    });
});

describe("roomHub (issue 1819)", () => {
    it("counts the opening and finds the hotspots of other rooms that lead in, once each", () => {
        const go = (to: string) => [{ verb: "go" as const, effects: [{ goTo: to }] }];
        const pub = room("pub", [{ id: "back", name: "Back", verb: "Go", target: { node: "back" }, walkTo: { x: 0, y: 0 }, interactions: go("pub") }], [{ effects: [{ say: "Hi" }] }]);
        const street = room("street", [
            { id: "door", name: "Door", verb: "Go in", target: { node: "door" }, walkTo: { x: 0, y: 0 }, interactions: [...go("pub"), { verb: "use", item: "key", effects: [{ goTo: "pub" }] }] },
            { id: "alley", name: "Alley", verb: "Go", target: { node: "alley" }, walkTo: { x: 0, y: 0 }, interactions: go("alley") },
        ], [{ effects: [{ goTo: "pub" }] }]);
        expect(roomHub(pub, [pub, street])).toEqual({ opening: 1, entrances: [{ room: "street", roomLabel: "STREET", hotspot: "door" }] });
    });

    it("edits a room's opening and a character's goal reactions in Cutscenes, other rules in their own editor", () => {
        expect(ruleTarget("room", "pub", ["onStart", 2, "effects", 0])).toEqual({ kind: "cutscene", owner: { kind: "room", id: "pub" }, scene: 2 });
        expect(ruleTarget("room", "pub", ["hotspots", 0])).toEqual({ kind: "room", id: "pub" });
    });
});
