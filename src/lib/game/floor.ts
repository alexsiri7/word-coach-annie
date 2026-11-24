import type { FloorPoint } from "@/schemas/game-objects";

export const pointLabel = ({ x, y }: FloorPoint) => `(${x}, ${y})`;

/** The z of (b − a) × (c − b): its sign is the way the path turns at b, zero when it goes straight on. */
function turn(a: FloorPoint, b: FloorPoint, c: FloorPoint): number {
  return (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
}

/** Twice the signed area: its sign is the way the corners run round. */
function orientation(floor: FloorPoint[]): number {
  return floor.reduce((sum, a, i) => {
    const b = floor[(i + 1) % floor.length];
    return sum + a.x * b.y - b.x * a.y;
  }, 0);
}

/** The angle the path turns through at b, signed like `turn`. */
function exteriorAngle(a: FloorPoint, b: FloorPoint, c: FloorPoint): number {
  const dot = (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y);
  return Math.atan2(turn(a, b, c), dot);
}

/** Why a floor is not a convex polygon, with the corner that breaks it when one does; null when it is one. */
export function floorProblem(floor: FloorPoint[]): { message: string; corner?: number } | null {
  if (floor.length < 3) return { message: "a floor needs at least three corners" };
  const way = orientation(floor);
  if (way === 0) return { message: "the floor has no area" };
  const corners = floor.map((b, i) => [floor[(i + floor.length - 1) % floor.length], b, floor[(i + 1) % floor.length]] as const);
  const dent = corners.findIndex(([a, b, c]) => turn(a, b, c) * way < 0);
  if (dent >= 0) return { corner: dent, message: `the floor is not convex at the corner ${pointLabel(floor[dent])}` };
  // Every corner of a star turns the same way too, but its edges go round more than once.
  const winding = corners.reduce((sum, [a, b, c]) => sum + exteriorAngle(a, b, c), 0);
  if (Math.abs(winding) > 3 * Math.PI) return { message: "the floor's edges cross each other" };
  return null;
}

/** Whether a point is on a convex floor, its edges included. */
export function isOnFloor(point: FloorPoint, floor: FloorPoint[]): boolean {
  const way = orientation(floor);
  return floor.every((a, i) => turn(a, floor[(i + 1) % floor.length], point) * way >= 0);
}
