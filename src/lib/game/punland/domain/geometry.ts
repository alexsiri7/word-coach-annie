/**
 * Coordinates on a room's floor: the scene-pixel position (1280 x 640) where that spot of floor
 * appears on screen (docs/ARCHITECTURE.md, section 3).
 */
export interface FloorPoint {
  x: number;
  y: number;
}

/** The scene in scene pixels: room art, floors and hotspot rects are laid out on it. */
export const SCENE = { width: 1280, height: 640 } as const;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Whether `p` is inside the polygon or on its edge. */
export function insidePolygon(p: FloorPoint, poly: readonly FloorPoint[]): boolean {
  let inside = false;
  for (const [a, b] of edges(poly)) {
    if (distance(p, nearestOnSegment(p, a, b)) < 1e-9) return true;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/**
 * Whether the polygon is a floor: at least 3 corners, some area, and no two edges that cross or
 * touch other than neighbours at their shared corner. It may have dents (concave corners): the
 * player walks round them (`walkPath`).
 */
export function isSimplePolygon(poly: readonly FloorPoint[]): boolean {
  const n = poly.length;
  if (n < 3 || Math.abs(twiceArea(poly)) < 1e-9) return false;
  const sides = [...edges(poly)];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const neighbours = j === i + 1 || (i === 0 && j === n - 1);
      const [a, b] = sides[i]!;
      const [c, d] = sides[j]!;
      if (neighbours) {
        // Neighbours share one corner; they must not fold back over each other.
        if (cross(a, b, c) === 0 && cross(a, b, d) === 0 && dot(sub(b, a), sub(d, c)) < 0) return false;
        continue;
      }
      if (segmentsTouch(a, b, c, d)) return false;
    }
  }
  return true;
}

/**
 * The corners the player walks through from `from` to `to` on the floor, `to` last: straight
 * there when the floor allows it, else the shortest way round the floor's dents, which bends only
 * at its concave corners. Both ends are taken to be on the floor; with no way through (they are
 * not), straight to `to`.
 */
export function walkPath(from: FloorPoint, to: FloorPoint, poly: readonly FloorPoint[]): FloorPoint[] {
  if (poly.length < 3 || inSight(from, to, poly)) return [to];
  const way = Math.sign(twiceArea(poly));
  const dents = poly.filter((b, i) => {
    const a = poly[(i + poly.length - 1) % poly.length]!;
    const c = poly[(i + 1) % poly.length]!;
    return cross(a, b, c) * way < 0;
  });
  const nodes = [from, ...dents, to];
  const goal = nodes.length - 1;
  // Dijkstra over the points in sight of each other: few enough to do on every walk.
  const best = nodes.map(() => Infinity);
  const previous: number[] = nodes.map(() => -1);
  const done = nodes.map(() => false);
  best[0] = 0;
  for (;;) {
    let u = -1;
    for (let i = 0; i < nodes.length; i++) if (!done[i] && best[i]! < Infinity && (u < 0 || best[i]! < best[u]!)) u = i;
    if (u < 0) return [to];
    if (u === goal) break;
    done[u] = true;
    for (let v = 0; v < nodes.length; v++) {
      if (done[v] || !inSight(nodes[u]!, nodes[v]!, poly)) continue;
      const d = best[u]! + distance(nodes[u]!, nodes[v]!);
      if (d < best[v]!) [best[v], previous[v]] = [d, u];
    }
  }
  const path: FloorPoint[] = [];
  for (let i = goal; i > 0; i = previous[i]!) path.unshift({ ...nodes[i]! });
  return path;
}

/** Whether the straight way from `a` to `b` stays on the floor, its edges included. */
function inSight(a: FloorPoint, b: FloorPoint, poly: readonly FloorPoint[]): boolean {
  for (const [c, d] of edges(poly)) if (segmentsCross(a, b, c, d)) return false;
  // No edge crosses it, so it leaves the floor only where it runs through a corner: each piece
  // between the corners on it is all in or all out.
  const along = [0, 1];
  const length2 = dot(sub(b, a), sub(b, a));
  if (length2 === 0) return insidePolygon(a, poly);
  for (const corner of poly) {
    if (distance(corner, nearestOnSegment(corner, a, b)) < 1e-9) along.push(dot(sub(corner, a), sub(b, a)) / length2);
  }
  along.sort((p, q) => p - q);
  for (let i = 1; i < along.length; i++) {
    const t = (along[i - 1]! + along[i]!) / 2;
    if (along[i]! - along[i - 1]! > 1e-9 && !insidePolygon({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) }, poly)) return false;
  }
  return true;
}

/** Whether ab and cd cross at a point inside both (not at an end of either). */
function segmentsCross(a: FloorPoint, b: FloorPoint, c: FloorPoint, d: FloorPoint): boolean {
  const d1 = Math.sign(cross(a, b, c));
  const d2 = Math.sign(cross(a, b, d));
  const d3 = Math.sign(cross(c, d, a));
  const d4 = Math.sign(cross(c, d, b));
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** Whether ab and cd have any point in common, their ends included. */
function segmentsTouch(a: FloorPoint, b: FloorPoint, c: FloorPoint, d: FloorPoint): boolean {
  if (segmentsCross(a, b, c, d)) return true;
  const on = (p: FloorPoint, q: FloorPoint, r: FloorPoint) => distance(r, nearestOnSegment(r, p, q)) < 1e-9;
  return on(a, b, c) || on(a, b, d) || on(c, d, a) || on(c, d, b);
}

/** The z of (b − a) × (c − a): its sign says which side of ab c is on. */
function cross(a: FloorPoint, b: FloorPoint, c: FloorPoint): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function dot(u: FloorPoint, v: FloorPoint): number {
  return u.x * v.x + u.y * v.y;
}

function sub(a: FloorPoint, b: FloorPoint): FloorPoint {
  return { x: a.x - b.x, y: a.y - b.y };
}

/** Twice the signed area: its sign is the way the corners run round. */
function twiceArea(poly: readonly FloorPoint[]): number {
  return poly.reduce((sum, a, i) => {
    const b = poly[(i + 1) % poly.length]!;
    return sum + a.x * b.y - b.x * a.y;
  }, 0);
}

/**
 * Where the player should walk to for a click at `p`: `p` itself, or the nearest point of the
 * floor. With no floor there is nothing to clamp to, so `p` itself.
 */
export function nearestWalkable(p: FloorPoint, poly: readonly FloorPoint[]): FloorPoint {
  if (insidePolygon(p, poly)) return p;
  let best = p;
  let bestDistance = Infinity;
  for (const [a, b] of edges(poly)) {
    const q = nearestOnSegment(p, a, b);
    const d = distance(p, q);
    if (d < bestDistance) [best, bestDistance] = [q, d];
  }
  return best;
}

/** Each side of the polygon, from the previous corner to the next, closing the last one. */
function* edges(poly: readonly FloorPoint[]): Generator<[FloorPoint, FloorPoint]> {
  let previous = poly.at(-1);
  if (!previous) return;
  for (const corner of poly) {
    yield [previous, corner];
    previous = corner;
  }
}

function nearestOnSegment(p: FloorPoint, a: FloorPoint, b: FloorPoint): FloorPoint {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length2 = dx * dx + dy * dy;
  const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2));
  return { x: a.x + t * dx, y: a.y + t * dy };
}

function distance(a: FloorPoint, b: FloorPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
