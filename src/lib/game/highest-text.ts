import type { HighestTie } from "@/schemas/game-objects";

/**
 * A highest condition in words: "looks is the highest of music, looks, online, lyrics",
 * or with `tie: "recent"`, "looks is the highest of music, looks, online, lyrics (most recent wins ties)".
 */
export function highestText(
    { highest, among, tie }: { highest: string; among: string[]; tie?: HighestTie },
    name: (id: string) => string = (id) => id,
): string {
    const base = `${name(highest)} is the highest of ${among.map(name).join(", ")}`;
    return tie === "recent" ? `${base} (most recent wins ties)` : base;
}
