import type { Condition } from "@/schemas/game-objects";

/** How well a musician plays, in words: skill 1 to 5. */
export const SKILL_WORDS = ["", "can keep a beat", "gets by", "decent", "good", "brilliant"] as const;

export function skillWord(skill: number): string {
    return SKILL_WORDS[skill] ?? `skill ${skill}`;
}

/** A band size condition in words: "the band has at least 3 members", "2 to 4", "at most 1". */
export function bandSizeText({ atLeast, atMost }: Extract<Condition, { bandSize: unknown }>["bandSize"]): string {
    const count = atLeast !== undefined && atMost !== undefined
        ? atLeast === atMost ? `exactly ${atLeast}` : `${atLeast} to ${atMost}`
        : atLeast !== undefined ? `at least ${atLeast}` : `at most ${atMost}`;
    return `the band has ${count} member${atLeast === 1 && atMost === undefined ? "" : "s"}`;
}

/** A band has condition in words: "the band has a drums player", "…, decent or better". */
export function bandHasText(c: Extract<Condition, { bandHas: string }>, name: (id: string) => string = (id) => id): string {
    return `the band has a ${name(c.bandHas)} player${c.skill === undefined || c.skill <= 1 ? "" : `, ${skillWord(c.skill)} or better`}`;
}
