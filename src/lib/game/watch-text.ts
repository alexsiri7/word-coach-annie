import { conditionText, effectText } from "@/lib/game/puzzle-chart";
import type { Watch } from "@/schemas/game-objects";

/** A watch in a line: "When followers ≥ 10: set fame, say a line", and "(every time)" when it repeats. */
export function watchText(watch: Watch): string {
    const when = watch.when.map((c) => conditionText(c)).join(" and ");
    const then = watch.effects.length === 0 ? "nothing yet" : watch.effects.map((e) => effectText(e)).join(", ");
    return `When ${when}: ${then}${watch.repeat ? " (every time)" : ""}`;
}
