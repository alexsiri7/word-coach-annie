import type { Effect } from "@/schemas/game-objects";

type Fade = Extract<Effect, { fade: "out" | "in" }>;

/** A fade in words: "Fade out to black", "Fade in from white over 1.5 s". */
export function fadeText(effect: Fade): string {
    const colour = effect.colour ?? "black";
    const over = effect.ms === undefined ? "" : ` over ${effect.ms >= 1000 ? `${effect.ms / 1000} s` : `${effect.ms} ms`}`;
    return effect.fade === "out" ? `Fade out to ${colour}${over}` : `Fade in from ${colour}${over}`;
}
