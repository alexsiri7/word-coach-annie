import type { Condition } from "@/schemas/game-objects";

/** How well a musician plays, in words: skill 1 to 5. */
export const SKILL_WORDS = ["", "can keep a beat", "gets by", "decent", "good", "brilliant"] as const;

export function skillWord(skill: number): string {
    return SKILL_WORDS[skill] ?? `skill ${skill}`;
}

/** Text substituted for `{band}` while the band has not been named yet (Punland schema 1.50). */
export const BAND_NAME_FALLBACK = "the band";

/** Replaces `{band}` with the band's name, or `"the band"` while unnamed (Punland schema 1.50). */
export function withBandName(text: string, bandName?: string): string {
    if (!text.includes("{band}")) return text;
    const trimmed = bandName?.trim();
    return text.replaceAll("{band}", trimmed && trimmed.length > 0 ? trimmed : BAND_NAME_FALLBACK);
}

/** A band size condition in words: "the band has at least 3 members", "2 to 4", "at most 1". */
export function bandSizeText({ atLeast, atMost }: Extract<Condition, { bandSize: unknown }>["bandSize"]): string {
    const count = atLeast !== undefined && atMost !== undefined
        ? atLeast === atMost ? `exactly ${atLeast}` : `${atLeast} to ${atMost}`
        : atLeast !== undefined ? `at least ${atLeast}` : `at most ${atMost}`;
    return `the band has ${count} member${atLeast === 1 && atMost === undefined ? "" : "s"}`;
}

/** A songs-written condition in words: "at least 1 song written", "1 to 3 songs written", "at most 2 songs written" (Punland schema 1.50). */
export function songsText({ atLeast, atMost }: Extract<Condition, { songs: unknown }>["songs"]): string {
    const count = atLeast !== undefined && atMost !== undefined
        ? atLeast === atMost ? `exactly ${atLeast}` : `${atLeast} to ${atMost}`
        : atLeast !== undefined ? `at least ${atLeast}` : `at most ${atMost}`;
    const singular = (atLeast === 1 && (atMost === undefined || atMost === 1)) || (atLeast === undefined && atMost === 1);
    return `${count} song${singular ? "" : "s"} written`;
}

/** A band has condition in words: "the band has a drums player", "…, decent or better". */
export function bandHasText(c: Extract<Condition, { bandHas: string }>, name: (id: string) => string = (id) => id): string {
    return `the band has a ${name(c.bandHas)} player${c.skill === undefined || c.skill <= 1 ? "" : `, ${skillWord(c.skill)} or better`}`;
}
