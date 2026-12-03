import { slugify } from "@/lib/location-snapshots/slug";
import { planeOf, pointIn, roomUnits, type FloorUnits, type Plane } from "@/lib/game/floor";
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
export function toScene(clientX: number, clientY: number, box: { left: number; top: number; width: number; height: number }): { x: number; y: number } {
    const x = ((clientX - box.left) * SCENE_WIDTH) / (box.width || 1);
    const y = ((clientY - box.top) * SCENE_HEIGHT) / (box.height || 1);
    return { x: clamp(Math.round(x), 0, SCENE_WIDTH), y: clamp(Math.round(y), 0, SCENE_HEIGHT) };
}

/**
 * Where the canvas draws a room's floor points. A room in scene pixels is drawn as its camera
 * sees it, 1280 × 640 over its snapshot. A room in metres is drawn from above, as a floor plan
 * (Punland #233): 1280 drawing units across its points and a margin, and as deep as they are at
 * the same scale, its far side at the top and the camera's side at the bottom, as the camera sees it.
 */
export interface Space {
    units: FloorUnits;
    /** The drawing's size in drawing units. */
    width: number;
    height: number;
    /** A floor point in drawing units. */
    toView(point: FloorPoint): Plane;
    /** A point of the drawing as a floor point, rounded (to the pixel, or the centimetre) and kept in the drawing. */
    fromView(at: Plane): FloorPoint;
    /** A floor point moved by `by` on its plane, rounded and kept in the drawing. */
    moved(point: FloorPoint, by: Plane): FloorPoint;
    /** How far an arrow key nudges a point, and with Shift, in the room's units. */
    step: number;
    bigStep: number;
    /** Drawing units per metre, for a metre grid; null in scene pixels. */
    perMetre: number | null;
}

/** A plan's margin round the room's points, its least width, and its least depth as a share of its width. */
const PLAN_MARGIN_M = 1;
const PLAN_MIN_WIDTH_M = 6;
const PLAN_MIN_DEPTH = 0.3;

const centimetre = (n: number) => Math.round(n * 100) / 100 + 0;

/** Every floor point of a room. */
export function roomPoints(room: Pick<Room, "walkable" | "start" | "hotspots">): FloorPoint[] {
    return [
        ...room.walkable,
        room.start,
        ...room.hotspots.flatMap((h) => [h.walkTo, ...("entity" in h.target ? [h.target.at] : [])]),
    ];
}

export function spaceOf(room: Pick<Room, "walkable" | "start" | "hotspots">): Space {
    const units = roomUnits(room);
    if (units === "scene") {
        const keep = ({ x, y }: Plane): FloorPoint => ({ x: clamp(Math.round(x), 0, SCENE_WIDTH), y: clamp(Math.round(y), 0, SCENE_HEIGHT) });
        return {
            units,
            width: SCENE_WIDTH,
            height: SCENE_HEIGHT,
            toView: planeOf,
            fromView: keep,
            moved: (point, by) => keep({ x: planeOf(point).x + by.x, y: planeOf(point).y + by.y }),
            step: 1,
            bigStep: 10,
            perMetre: null,
        };
    }
    const points = roomPoints(room).map(planeOf);
    const xs = points.map((p) => p.x);
    const zs = points.map((p) => p.y);
    let minX = Math.min(...xs) - PLAN_MARGIN_M;
    let maxX = Math.max(...xs) + PLAN_MARGIN_M;
    if (maxX - minX < PLAN_MIN_WIDTH_M) [minX, maxX] = [(minX + maxX) / 2 - PLAN_MIN_WIDTH_M / 2, (minX + maxX) / 2 + PLAN_MIN_WIDTH_M / 2];
    let minZ = Math.min(...zs) - PLAN_MARGIN_M;
    let maxZ = Math.max(...zs) + PLAN_MARGIN_M;
    const least = (maxX - minX) * PLAN_MIN_DEPTH;
    if (maxZ - minZ < least) [minZ, maxZ] = [(minZ + maxZ) / 2 - least / 2, (minZ + maxZ) / 2 + least / 2];
    const perMetre = SCENE_WIDTH / (maxX - minX);
    const keep = ({ x, y }: Plane): FloorPoint => pointIn("metres", { x: centimetre(clamp(x, minX, maxX)), y: centimetre(clamp(y, minZ, maxZ)) });
    return {
        units,
        width: SCENE_WIDTH,
        height: (maxZ - minZ) * perMetre,
        toView: (point) => {
            const { x, y } = planeOf(point);
            return { x: (x - minX) * perMetre, y: (y - minZ) * perMetre };
        },
        fromView: ({ x, y }) => keep({ x: x / perMetre + minX, y: y / perMetre + minZ }),
        moved: (point, by) => keep({ x: planeOf(point).x + by.x, y: planeOf(point).y + by.y }),
        step: 0.05,
        bigStep: 0.5,
        perMetre,
    };
}

/** A pointer position over the canvas element, as a floor point of `space`. */
export function pointerAt(space: Space, clientX: number, clientY: number, box: { left: number; top: number; width: number; height: number }): FloorPoint {
    return space.fromView({ x: ((clientX - box.left) * space.width) / (box.width || 1), y: ((clientY - box.top) * space.height) / (box.height || 1) });
}

export function clamp(n: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, n));
}

/** A point moved by a keyboard nudge, kept in the scene (or, with `space`, in its drawing). */
export function nudge(point: FloorPoint, key: string, step: number, space?: Space): FloorPoint | null {
    const delta: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const d = delta[key];
    if (!d) return null;
    if (space) return space.moved(point, { x: d[0] * step, y: d[1] * step });
    const { x, y } = planeOf(point);
    return { x: clamp(x + d[0] * step, 0, SCENE_WIDTH), y: clamp(y + d[1] * step, 0, SCENE_HEIGHT) };
}

/** Halfway between two points, written as they are: to the pixel, or the centimetre. */
function midpoint(a: FloorPoint, b: FloorPoint): FloorPoint {
    const [p, q] = [planeOf(a), planeOf(b)];
    const units = "z" in a ? "metres" : "scene";
    const round = units === "metres" ? centimetre : Math.round;
    return pointIn(units, { x: round((p.x + q.x) / 2), y: round((p.y + q.y) / 2) });
}

/** The floor with a new corner halfway along the edge after `index`. */
export function insertCorner(floor: FloorPoint[], index: number): FloorPoint[] {
    const mid = midpoint(floor[index], floor[(index + 1) % floor.length]);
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
    const sum = points.map(planeOf).reduce((s, p) => ({ x: s.x + p.x, y: s.y + p.y }), { x: 0, y: 0 });
    const metres = "z" in points[0];
    const round = metres ? centimetre : Math.round;
    return pointIn(metres ? "metres" : "scene", { x: round(sum.x / points.length), y: round(sum.y / points.length) });
}

/**
 * A new room's floor, in metres (Punland #233): a band 6.6 m across the front of the room and
 * 1.5 m deep, where a room's camera sees the front of its floor, with its start in the middle.
 */
export function defaultFloor(): { walkable: FloorPoint[]; start: FloorPoint } {
    return {
        walkable: [{ x: -3.3, z: -1.5 }, { x: 3.3, z: -1.5 }, { x: 3.3, z: 0 }, { x: -3.3, z: 0 }],
        start: { x: 0, z: -0.5 },
    };
}

/** Guesses for the Annie location a room depicts, as slugs of its place: "Outside The Three Crows", then "The Three Crows". */
export function locationGuesses(room: Pick<Room, "place" | "id">): string[] {
    return [slugify(`${room.place.verb} ${room.place.name}`), slugify(room.place.name), slugify(room.id)];
}
