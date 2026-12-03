import { describe, it, expect } from "vitest";
import { defaultFloor, insertCorner, nudge, pointerAt, spaceOf } from "@/components/room-editor/geometry";
import { roomProblem } from "@/components/room-editor/room-editor";
import { floorProblem, isOnFloor, planeOf, pointLabel, roomUnits } from "@/lib/game/floor";
import { parseGameObject, type Room } from "@/schemas/game-objects";

// Rooms in metres (Punland #233, option A): a room writes its floor points {x, z} in metres on
// the scene's ground plane, every point as its floor is, and may have a camera that follows the
// player. The room editor draws such a room from above, as a floor plan.

const street: Room = {
    id: "high-street", world: "street", model: "scene/high-street", label: "HIGH STREET", place: { verb: "On", name: "The High Street" }, hint: "",
    start: { x: -2, z: -0.5 },
    walkable: [{ x: -10, z: -1.5 }, { x: 10, z: -1.5 }, { x: 10, z: 0 }, { x: -10, z: 0 }],
    hotspots: [
        { id: "flyer", name: "Flyer", verb: "Pick up", target: { entity: "lesson-flyer", at: { x: 1.94, z: -1.43 } }, walkTo: { x: 1.84, z: -0.94 }, interactions: [{ verb: "look", effects: [{ say: "A flyer." }] }] },
    ],
};

describe("a room in metres", () => {
    it("is read as metres, its floor checked on the ground plane", () => {
        expect(roomUnits(street)).toBe("metres");
        expect(planeOf({ x: 1, z: -0.5 })).toEqual({ x: 1, y: -0.5 });
        expect(floorProblem(street.walkable)).toBeNull();
        expect(isOnFloor({ x: 9, z: -1 }, street.walkable)).toBe(true);
        expect(isOnFloor({ x: 11, z: -1 }, street.walkable)).toBe(false);
        expect(pointLabel({ x: 1.5, z: -0.25 })).toBe("(1.5 m, -0.25 m)");
    });

    it("is what a new room starts as", () => {
        const fresh = { ...street, ...defaultFloor(), hotspots: [] };
        expect(roomUnits(fresh)).toBe("metres");
        expect(parseGameObject("room", fresh).success).toBe(true);
    });

    it("saves with a camera that follows the player", () => {
        const parsed = parseGameObject("room", { ...street, camera: { follow: true, bounds: { minX: -6, maxX: 6 } } });
        expect(parsed.success).toBe(true);
    });

    it("refuses a point written the other way from its floor", () => {
        const mixed = { ...street, hotspots: [{ ...street.hotspots[0], walkTo: { x: 500, y: 550 } }] };
        const parsed = parseGameObject("room", mixed);
        expect(parsed.success).toBe(false);
        if (!parsed.success) expect(parsed.error).toMatch(/in scene pixels \{x, y\}, and the room's floor is in metres \{x, z\}/);
        expect(roomProblem(mixed)?.message).toMatch(/in scene pixels/);
    });

    it("refuses a camera that follows in a room in scene pixels, or bounds the wrong way round", () => {
        const pixels: Room = { ...street, start: { x: 640, y: 580 }, walkable: [{ x: 40, y: 540 }, { x: 1240, y: 540 }, { x: 1240, y: 620 }, { x: 40, y: 620 }], hotspots: [] };
        expect(parseGameObject("room", { ...pixels, camera: { follow: true } }).success).toBe(false);
        expect(parseGameObject("room", { ...street, camera: { follow: true, bounds: { minX: 6, maxX: -6 } } }).success).toBe(false);
        expect(parseGameObject("room", { ...street, camera: { follow: true, bounds: { minX: -6, maxX: 6, minZ: -1 } } }).success).toBe(false);
    });
});

describe("the room editor's floor plan", () => {
    const space = spaceOf(street);

    it("draws the room from above, 1280 across its points and a metre's margin, the camera's side at the bottom", () => {
        expect(space.units).toBe("metres");
        expect(space.width).toBe(1280);
        // 22 m across (20 m of floor and a metre each side): about 58 drawing units a metre.
        expect(space.perMetre).toBeCloseTo(1280 / 22);
        const front = space.toView({ x: 0, z: 0 });
        const back = space.toView({ x: 0, z: -1.5 });
        expect(front.y).toBeGreaterThan(back.y);
        expect(front.x).toBeCloseTo(640);
        expect(space.height).toBeGreaterThan(front.y);
    });

    it("maps a pointer back to metres, to the centimetre, kept in the plan", () => {
        const box = { left: 0, top: 0, width: space.width / 2, height: space.height / 2 };
        const view = space.toView({ x: 3.21, z: -0.77 });
        expect(pointerAt(space, view.x / 2, view.y / 2, box)).toEqual({ x: 3.21, z: -0.77 });
        expect(pointerAt(space, -500, -500, box)).toEqual({ x: -11, z: expect.any(Number) });
    });

    it("nudges by 5 cm, and splits an edge to the centimetre", () => {
        expect(nudge({ x: 1, z: -0.5 }, "ArrowRight", space.step, space)).toEqual({ x: 1.05, z: -0.5 });
        expect(nudge({ x: 1, z: -0.5 }, "ArrowUp", space.bigStep, space)).toEqual({ x: 1, z: -1 });
        expect(insertCorner(street.walkable, 0)[1]).toEqual({ x: 0, z: -1.5 });
    });

    it("keeps scene pixels for a room in scene pixels", () => {
        const pixels = spaceOf({ ...street, start: { x: 640, y: 580 }, walkable: [{ x: 40, y: 540 }, { x: 1240, y: 540 }, { x: 1240, y: 620 }, { x: 40, y: 620 }], hotspots: [] });
        expect(pixels.units).toBe("scene");
        expect([pixels.width, pixels.height]).toEqual([1280, 640]);
        expect(pixels.toView({ x: 100, y: 500 })).toEqual({ x: 100, y: 500 });
    });
});
