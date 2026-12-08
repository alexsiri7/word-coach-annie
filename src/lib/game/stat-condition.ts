import type { ComputedStatAmount, StatOffset } from "@/schemas/game-objects";

/**
 * A stat condition in words: "followers ≥ 10" against a number; against another stat "paws is at
 * least dog", "paws is ahead of dog" (one more) or "paws ≥ dog + 5".
 */
export function statConditionText(stat: string, atLeast: number | StatOffset, name: (id: string) => string = (id) => id): string {
    if (typeof atLeast === "number") return `${name(stat)} ≥ ${atLeast}`;
    const plus = atLeast.plus ?? 0;
    if (plus === 0) return `${name(stat)} is at least ${name(atLeast.stat)}`;
    if (plus === 1) return `${name(stat)} is ahead of ${name(atLeast.stat)}`;
    return `${name(stat)} ≥ ${name(atLeast.stat)} ${plus > 0 ? "+" : "−"} ${Math.abs(plus)}`;
}

/**
 * A `changeStat.by` amount in words: "+10" or "-5" for a number, or
 * "+ (gigs × 5 + 10) (max 100)" for a computed amount (Punland schema 1.54).
 */
export function changeStatAmountText(by: number | ComputedStatAmount, name: (id: string) => string = (id) => id): string {
    if (typeof by === "number") return by >= 0 ? `+${by}` : String(by);
    const base = by.times !== undefined && by.times !== 1 ? `${name(by.stat)} × ${by.times}` : name(by.stat);
    const plus = by.plus ?? 0;
    const offset = plus === 0 ? "" : plus > 0 ? ` + ${plus}` : ` − ${Math.abs(plus)}`;
    const cap = by.max !== undefined ? ` (max ${by.max})` : "";
    return `+ (${base}${offset})${cap}`;
}
