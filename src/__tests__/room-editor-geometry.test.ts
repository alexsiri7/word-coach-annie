import { describe, it, expect } from "vitest";
import { exitsOf, insertCorner, locationGuesses, nudge, removeCorner, snapshotPlacement, toScene } from "@/components/room-editor/geometry";
import { roomProblem } from "@/components/room-editor/room-editor";
import type { Room } from "@/schemas/game-objects";

const room: Room = {
    id: "pub", world: "street", model: "scene/pub", label: "PUB", place: { verb: "Inside", name: "The Three Crows" }, hint: "",
    start: { x: 250, y: 585 },
    walkable: [{ x: 60, y: 530 }, { x: 1240, y: 530 }, { x: 1240, y: 615 }, { x: 40, y: 615 }],
    hotspots: [{ id: "door", name: "Street door", verb: "Go out", target: { node: "door" }, walkTo: { x: 150, y: 550 }, interactions: [{ verb: "go", effects: [{ goTo: "opening", at: { x: 705, y: 590 } }] }] }],
};

describe("room editor geometry", () => {
    it("places a whole-canvas snapshot (scene + UI bar) from the top at the scene's width", () => {
        expect(snapshotPlacement(1280, 800)).toEqual({ width: 1280, height: 800 });
        expect(snapshotPlacement(640, 400)).toEqual({ width: 1280, height: 800 });
        expect(snapshotPlacement(0, 0)).toEqual({ width: 1280, height: 640 });
    });

    it("maps a pointer on a scaled canvas into scene pixels", () => {
        expect(toScene(320, 160, { left: 0, top: 0, width: 640, height: 320 })).toEqual({ x: 640, y: 320 });
        expect(toScene(-5, 999, { left: 0, top: 0, width: 640, height: 320 })).toEqual({ x: 0, y: 640 });
    });

    it("nudges by the arrow keys", () => {
        expect(nudge({ x: 10, y: 10 }, "ArrowRight", 10)).toEqual({ x: 20, y: 10 });
        expect(nudge({ x: 10, y: 10 }, "a", 1)).toBeNull();
    });

    it("splits an edge and removes corners, keeping a triangle", () => {
        expect(insertCorner(room.walkable, 0)[1]).toEqual({ x: 650, y: 530 });
        const tri = room.walkable.slice(0, 3);
        expect(removeCorner(tri, 0)).toBe(tri);
    });

    it("finds exits and guesses the location's slug from the place", () => {
        expect(exitsOf(room)).toEqual([{ hotspot: "door", to: "opening", at: { x: 705, y: 590 } }]);
        expect(locationGuesses({ id: "opening", place: { verb: "Outside", name: "The Three Crows" } })[0]).toBe("outside-the-three-crows");
    });

    it("allows a dent but reports crossing edges at their corner, and a start off the floor", () => {
        const dented = { ...room, walkable: [room.walkable[0], { x: 640, y: 600 }, ...room.walkable.slice(1)] };
        expect(roomProblem(dented)).toBeNull();
        const crossed = { ...room, walkable: [room.walkable[0], { x: 640, y: 630 }, ...room.walkable.slice(1)] };
        expect(roomProblem(crossed)?.corner).toBe(3);
        expect(roomProblem({ ...room, start: { x: 5, y: 5 } })?.message).toContain("off the floor");
        expect(roomProblem(room)).toBeNull();
    });
});
