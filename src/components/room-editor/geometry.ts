import { slugify } from "@/lib/location-snapshots/slug";
import type { FloorPoint, Hotspot, Room } from "@/schemas/game-objects";

/**
 * A room's scene space: floor points are pixels of the 1280 × 640 scene, as the room's camera
 * sees it. The game draws a 160-pixel UI bar under the scene (punland's canvas is 1280 × 800), and
 * its snapshots are screenshots of that whole canvas, so a snapshot's top is the scene and its
 * bottom the bar.
 */
export const SCENE_WIDTH = 1280;
export const SCENE_HEIGHT = 640;

/**
 * Where a snapshot sits in scene space: scaled to the scene's width, from its top. A snapshot of
 * the whole canvas is taller than the scene; the part below the scene (the UI bar) falls outside
 * the scene's view and is not shown.
 */
export function snapshotPlacement(width: number, height: number): { width: number; height: number } {
    if (!(width > 0) || !(height > 0)) return { width: SCENE_WIDTH, height: SCENE_HEIGHT };
    return { width: SCENE_WIDTH, height: (height * SCENE_WIDTH) / width };
}

/** A pointer position over the canvas element, in scene pixels, rounded and kept in the scene. */
export function toScene(clientX: number, clientY: number, box: { left: number; top: number; width: number; height: number }): FloorPoint {
    const x = ((clientX - box.left) * SCENE_WIDTH) / (box.width || 1);
    const y = ((clientY - box.top) * SCENE_HEIGHT) / (box.height || 1);
    return { x: clamp(Math.round(x), 0, SCENE_WIDTH), y: clamp(Math.round(y), 0, SCENE_HEIGHT) };
}

export function clamp(n: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, n));
}

/** A point moved by a keyboard nudge, kept in the scene. */
export function nudge(point: FloorPoint, key: string, step: number): FloorPoint | null {
    const delta: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const d = delta[key];
    if (!d) return null;
    return { x: clamp(point.x + d[0] * step, 0, SCENE_WIDTH), y: clamp(point.y + d[1] * step, 0, SCENE_HEIGHT) };
}

/** The floor with a new corner halfway along the edge after `index`. */
export function insertCorner(floor: FloorPoint[], index: number): FloorPoint[] {
    const a = floor[index];
    const b = floor[(index + 1) % floor.length];
    const mid = { x: Math.round((a.x + b.x) / 2), y: Math.round((a.y + b.y) / 2) };
    return [...floor.slice(0, index + 1), mid, ...floor.slice(index + 1)];
}

/** The floor without corner `index`; a triangle keeps its corners. */
export function removeCorner(floor: FloorPoint[], index: number): FloorPoint[] {
    return floor.length <= 3 ? floor : floor.filter((_, i) => i !== index);
}

export function replaceAt<T>(list: T[], index: number, value: T): T[] {
    return list.map((item, i) => (i === index ? value : item));
}

/** An exit: a hotspot with a `go` interaction whose effects send the player to another room. */
export interface Exit {
    hotspot: string;
    to: string;
    at?: FloorPoint;
}

export function exitOf(hotspot: Hotspot): Exit | null {
    for (const interaction of hotspot.interactions) {
        if (interaction.verb !== "go") continue;
        for (const effect of interaction.effects) {
            if ("goTo" in effect) return { hotspot: hotspot.id, to: effect.goTo, ...(effect.at && { at: effect.at }) };
        }
    }
    return null;
}

export function exitsOf(room: Pick<Room, "hotspots">): Exit[] {
    return room.hotspots.map(exitOf).filter((e): e is Exit => e !== null);
}

/** Where a hotspot is drawn: a placed character's spot, else where the player walks to. */
export function hotspotAnchor(hotspot: Hotspot): FloorPoint {
    return "entity" in hotspot.target ? hotspot.target.at : hotspot.walkTo;
}

/** A fresh id not already taken. */
export function freshHotspotId(taken: string[], base = "hotspot"): string {
    if (!taken.includes(base)) return base;
    for (let n = 2; ; n++) if (!taken.includes(`${base}-${n}`)) return `${base}-${n}`;
}

/** A new hotspot standing in the middle of the floor. */
export function newHotspot(room: Room): Hotspot {
    const centre = centroid(room.walkable);
    return {
        id: freshHotspotId(room.hotspots.map((h) => h.id)),
        name: "New hotspot",
        verb: "Look at",
        target: { node: "hotspot" },
        walkTo: centre,
        interactions: [{ verb: "look", effects: [{ say: "" }] }],
    };
}

export function centroid(points: FloorPoint[]): FloorPoint {
    if (points.length === 0) return { x: SCENE_WIDTH / 2, y: SCENE_HEIGHT / 2 };
    const sum = points.reduce((s, p) => ({ x: s.x + p.x, y: s.y + p.y }), { x: 0, y: 0 });
    return { x: Math.round(sum.x / points.length), y: Math.round(sum.y / points.length) };
}

/** A room's default floor: a wide band across the lower scene, with its start in the middle. */
export function defaultFloor(): { walkable: FloorPoint[]; start: FloorPoint } {
    return {
        walkable: [{ x: 60, y: 520 }, { x: 1220, y: 520 }, { x: 1240, y: 620 }, { x: 40, y: 620 }],
        start: { x: 640, y: 570 },
    };
}

/** Guesses for the Annie location a room depicts, as slugs of its place: "Outside The Three Crows", then "The Three Crows". */
export function locationGuesses(room: Pick<Room, "place" | "id">): string[] {
    return [slugify(`${room.place.verb} ${room.place.name}`), slugify(room.place.name), slugify(room.id)];
}
