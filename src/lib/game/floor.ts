import type { FloorPoint } from "@/schemas/game-objects";

/**
 * What a room's floor points are in (Punland #233): metres on the scene's ground plane, written
 * `{x, z}`, or the older scene pixels of the room's fixed camera, written `{x, y}`. Every point of
 * a room is written as its floor is.
 */
export type FloorUnits = "scene" | "metres";

/** A floor point on its plane: across, and towards the camera (scene y, or metres z). */
export interface Plane {
  x: number;
  y: number;
}

export const unitsOf = (point: FloorPoint): FloorUnits => ("z" in point ? "metres" : "scene");

/** A room's units: as its floor's first corner is written, else its start. */
export const roomUnits = (room: { walkable: FloorPoint[]; start: FloorPoint }): FloorUnits => unitsOf(room.walkable[0] ?? room.start);

export const planeOf = (point: FloorPoint): Plane => ("z" in point ? { x: point.x, y: point.z } : { x: point.x, y: point.y });

/** A point on the plane written in `units`. */
export const pointIn = (units: FloorUnits, { x, y }: Plane): FloorPoint => (units === "metres" ? { x, z: y } : { x, y });

export const pointLabel = (point: FloorPoint) => ("z" in point ? `(${point.x} m, ${point.z} m)` : `(${point.x}, ${point.y})`);

const UNITS_LABEL: Record<FloorUnits, string> = { metres: "in metres {x, z}", scene: "in scene pixels {x, y}" };

/** Why a point of a room in `units` is written wrong, or null. */
export function unitsProblem(point: FloorPoint, units: FloorUnits): string | null {
  const written = unitsOf(point);
  return written === units ? null : `${pointLabel(point)} is ${UNITS_LABEL[written]}, and the room's floor is ${UNITS_LABEL[units]}`;
}

/** The z of (b − a) × (c − a): its sign says which side of ab c is on. */
function cross(a: Plane, b: Plane, c: Plane): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

/** Twice the signed area: zero when the floor has none. */
function twiceArea(floor: Plane[]): number {
  return floor.reduce((sum, a, i) => {
    const b = floor[(i + 1) % floor.length];
    return sum + a.x * b.y - b.x * a.y;
  }, 0);
}

/** Whether p is on the segment ab, its ends included. */
function onSegment(p: Plane, a: Plane, b: Plane): boolean {
  return cross(a, b, p) === 0 && Math.min(a.x, b.x) <= p.x && p.x <= Math.max(a.x, b.x) && Math.min(a.y, b.y) <= p.y && p.y <= Math.max(a.y, b.y);
}

/** Whether ab and cd have any point in common, their ends included. */
function touch(a: Plane, b: Plane, c: Plane, d: Plane): boolean {
  const d1 = Math.sign(cross(a, b, c));
  const d2 = Math.sign(cross(a, b, d));
  const d3 = Math.sign(cross(c, d, a));
  const d4 = Math.sign(cross(c, d, b));
  if (d1 * d2 < 0 && d3 * d4 < 0) return true;
  return onSegment(c, a, b) || onSegment(d, a, b) || onSegment(a, c, d) || onSegment(b, c, d);
}

/**
 * Why a floor is not a polygon whose edges don't cross (Punland's rule: it may have dents, which
 * the player walks round), with the corner whose edge breaks it when one does; null when it is one.
 */
export function floorProblem(written: FloorPoint[]): { message: string; corner?: number } | null {
  const floor = written.map(planeOf);
  const n = floor.length;
  const label = (corner: number) => pointLabel(written[corner]);
  if (n < 3) return { message: "a floor needs at least three corners" };
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const [a, b, c, d] = [floor[i], floor[(i + 1) % n], floor[j], floor[(j + 1) % n]];
      if (j === i + 1 || (i === 0 && j === n - 1)) {
        // Neighbours share a corner: they must not fold back along each other.
        const shared = j === i + 1 ? b : a;
        const [p, q] = j === i + 1 ? [a, d] : [b, c];
        const back = (p.x - shared.x) * (q.x - shared.x) + (p.y - shared.y) * (q.y - shared.y) > 0;
        if (cross(p, shared, q) === 0 && back) {
          const corner = floor.indexOf(shared);
          return { corner, message: `the floor folds back on itself at the corner ${label(corner)}` };
        }
        continue;
      }
      if (touch(a, b, c, d)) return { corner: j, message: `the floor's edges cross near the corner ${label(j)}` };
    }
  }
  if (twiceArea(floor) === 0) return { message: "the floor has no area" };
  return null;
}

/** Whether a point is on the floor, its edges included; the floor may have dents. */
export function isOnFloor(written: FloorPoint, writtenFloor: FloorPoint[]): boolean {
  const point = planeOf(written);
  const floor = writtenFloor.map(planeOf);
  let inside = false;
  for (let i = 0, j = floor.length - 1; i < floor.length; j = i++) {
    const a = floor[j];
    const b = floor[i];
    if (onSegment(point, a, b)) return true;
    if (a.y > point.y !== b.y > point.y && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
