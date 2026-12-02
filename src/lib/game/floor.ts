import type { FloorPoint } from "@/schemas/game-objects";

export const pointLabel = ({ x, y }: FloorPoint) => `(${x}, ${y})`;

/** The z of (b − a) × (c − a): its sign says which side of ab c is on. */
function cross(a: FloorPoint, b: FloorPoint, c: FloorPoint): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

/** Twice the signed area: zero when the floor has none. */
function twiceArea(floor: FloorPoint[]): number {
  return floor.reduce((sum, a, i) => {
    const b = floor[(i + 1) % floor.length];
    return sum + a.x * b.y - b.x * a.y;
  }, 0);
}

/** Whether p is on the segment ab, its ends included. */
function onSegment(p: FloorPoint, a: FloorPoint, b: FloorPoint): boolean {
  return cross(a, b, p) === 0 && Math.min(a.x, b.x) <= p.x && p.x <= Math.max(a.x, b.x) && Math.min(a.y, b.y) <= p.y && p.y <= Math.max(a.y, b.y);
}

/** Whether ab and cd have any point in common, their ends included. */
function touch(a: FloorPoint, b: FloorPoint, c: FloorPoint, d: FloorPoint): boolean {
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
export function floorProblem(floor: FloorPoint[]): { message: string; corner?: number } | null {
  const n = floor.length;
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
          return { corner: floor.indexOf(shared), message: `the floor folds back on itself at the corner ${pointLabel(shared)}` };
        }
        continue;
      }
      if (touch(a, b, c, d)) return { corner: j, message: `the floor's edges cross near the corner ${pointLabel(c)}` };
    }
  }
  if (twiceArea(floor) === 0) return { message: "the floor has no area" };
  return null;
}

/** Whether a point is on the floor, its edges included; the floor may have dents. */
export function isOnFloor(point: FloorPoint, floor: FloorPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = floor.length - 1; i < floor.length; j = i++) {
    const a = floor[j];
    const b = floor[i];
    if (onSegment(point, a, b)) return true;
    if (a.y > point.y !== b.y > point.y && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
