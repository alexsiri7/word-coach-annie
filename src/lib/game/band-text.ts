import type { Condition, Effect } from "@/schemas/game-objects";

type BandCondition = Extract<Condition, { inBand: string } | { bandHas: string } | { bandSize: unknown }>;
type BandEffect = Extract<Effect, { join: string } | { leave: string }>;

export const isBandCondition = (c: Condition): c is BandCondition => "inBand" in c || "bandHas" in c || "bandSize" in c;

/** A band condition in words: "kurt is in the band", "the band has drums at skill 3+", "the band has at least 3 members". */
export function bandConditionText(c: BandCondition): string {
    if ("inBand" in c) return `${c.inBand} is in the band`;
    if ("bandHas" in c) return `the band has ${c.bandHas}${c.skill === undefined ? "" : ` at skill ${c.skill}+`}`;
    return `the band has at least ${c.bandSize.atLeast} member${c.bandSize.atLeast === 1 ? "" : "s"}`;
}

/** A band effect in words: "kurt joins the band on guitar", "kurt leaves the band". */
export function bandEffectText(e: BandEffect): string {
    return "join" in e ? `${e.join} joins the band on ${e.as}` : `${e.leave} leaves the band`;
}
