import type { StatOffset } from "@/schemas/game-objects";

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
