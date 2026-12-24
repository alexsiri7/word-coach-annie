import { conditionText } from "@/lib/game/puzzle-chart";
import type { Condition, Deal } from "@/schemas/game-objects";

/** The states a deal goes through in play (Punland frontend/src/domain/deals.ts `dealState`). */
export interface DealState {
    state: "exists" | "stated" | "ready" | "done";
    /** What brings the deal into the state. */
    text: string;
}

/** What makes a deal exist, stated, ready and done, in words: read from its rules, not from a game being played. */
export function dealStates(deal: Deal, goalName: (id: string) => string = (id) => id): DealState[] {
    const all = (conditions: Condition[] | undefined) => (conditions ?? []).map((c) => conditionText(c, goalName));

    const revealWhen = all(deal.reveal?.when);
    const stated = deal.reveal ? ["once the character says it", ...(revealWhen.length > 0 ? [`when ${revealWhen.join(" and ")}`] : [])].join(", ") : "from the start";
    const ready = [...all(deal.requires), ...(deal.show?.length ? [`carries ${deal.show.join(" or ")}`] : [])];
    const done = [
        ...(deal.repeat ? [] : ["once given"]),
        ...(deal.reaches ? [`goal ${goalName(deal.reaches)} is reached`] : []),
        ...(deal.when ?? []).flatMap((c) => ("act" in c ? [`act ${c.act} is over`] : [])),
    ];
    return [
        { state: "exists", text: all(deal.when).join(" and ") || "any time" },
        { state: "stated", text: stated },
        { state: "ready", text: ready.join(" and ") || "at once" },
        { state: "done", text: done.join(" or ") || "never: it can be given again" },
    ];
}
