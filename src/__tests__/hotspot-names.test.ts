import { describe, it, expect } from "vitest";
import { entityNames, hotspotName, moverNames, withName, type NamedRoom } from "@/lib/game/hotspot-names";
import { GameObjectEntrySchema, parseGameObject, parseStoredGameObject, type GameObjectEntry, type Room } from "@/schemas/game-objects";

const e = (kind: string, object: object) => GameObjectEntrySchema.parse({ kind, object }) as GameObjectEntry;
const cop = { id: "cop", name: "Beetroot cop", verb: "Talk to", target: { entity: "cop", at: { x: 600, y: 580 } }, walkTo: { x: 600, y: 590 }, interactions: [] };
const door = { id: "door", name: "Door", verb: "Go out", target: { node: "door" }, walkTo: { x: 1100, y: 590 }, interactions: [] };
const station = (hotspots: object[]) => ({
    id: "station", world: "w", model: "scene/station", label: "STATION", place: { verb: "At", name: "the station" }, hint: "",
    start: { x: 640, y: 600 }, walkable: [{ x: 100, y: 560 }, { x: 1180, y: 560 }, { x: 1180, y: 630 }, { x: 100, y: 630 }], hotspots,
});
const hotspotsOf = (parsed: ReturnType<typeof parseGameObject>) => {
    if (!parsed.success) throw new Error(parsed.error);
    return (parsed.entry.object as Room).hotspots;
};

describe("a hotspot's name", () => {
    it("is kept on an entity hotspot as its own, optional there and required on a node hotspot", () => {
        const { name: _name, ...nameless } = cop;
        expect(hotspotsOf(parseGameObject("room", station([cop, door])))).toEqual([cop, door]);
        expect(hotspotsOf(parseStoredGameObject("room", station([cop, door])))).toEqual([cop, door]);
        expect(hotspotsOf(parseGameObject("room", station([nameless])))).toEqual([nameless]);
        expect(parseGameObject("room", station([{ ...cop, name: "" }])).success).toBe(false);
    });

    it("is required on a node hotspot", () => {
        const { name: _name, ...nameless } = door;
        expect(parseGameObject("room", station([nameless]))).toEqual({ success: false, error: expect.stringMatching(/^hotspots\[door\]\.name: /) });
        expect(parseGameObject("room", station([{ ...door, name: "" }]))).toEqual({ success: false, error: "hotspots[door].name: A name is required" });
    });

    it("of an entity hotspot is its own, else its character's, else its object's, else its entity's id", () => {
        const names = entityNames([
            e("object", { id: "cop", name: "Cardboard cop", model: "object/cop" }),
            e("character", { id: "cop", name: "Beet cop", model: "character/cop" }),
            e("object", { id: "coach", name: "Coach", model: "object/coach" }),
        ]);
        const { name: _own, ...inherits } = cop;
        const [entity, node] = hotspotsOf(parseGameObject("room", station([inherits, door])));
        expect(hotspotName(entity, names)).toBe("Beet cop");
        // Its own name overrides its entity's: four pins, one map-pin object, four places.
        expect(hotspotName({ ...entity, name: "Coach station" }, names)).toBe("Coach station");
        expect(withName({ ...entity, name: "Coach station" }, names)).toEqual({ ...entity, name: "Coach station" });
        expect(hotspotName({ ...entity, target: { ...cop.target, entity: "coach" } }, names)).toBe("Coach");
        expect(hotspotName({ ...entity, target: { ...cop.target, entity: "gone" } }, names)).toBe("gone");
        expect(hotspotName(node, names)).toBe("Door");
        expect(withName(entity, names)).toEqual({ ...entity, name: "Beet cop" });
        expect(withName(node, names)).toBe(node);
    });

    it("names what a move moves: entity hotspots only, the first room's where rooms share an id", () => {
        const named = (id: string, hotspots: NamedRoom["hotspots"]) => ({ ...station([]), id, hotspots }) as NamedRoom;
        const { name: _own, ...inherits } = cop;
        const [entity, node] = hotspotsOf(parseGameObject("room", station([inherits, door])));
        const rooms = [named("a", [{ ...entity, name: "Beet cop" }, withName(node, new Map())]), named("b", [{ ...entity, name: "Other cop" }])];
        expect(moverNames(rooms)).toEqual(new Map([["cop", "Beet cop"]]));
    });
});
