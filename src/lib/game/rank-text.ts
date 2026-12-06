import type { Condition } from "@/schemas/game-objects";

/** A rank condition in words: "paws is in the top 3 of charts", or "paws is first in charts". */
export function rankText(c: Extract<Condition, { rank: string }>, name: (id: string) => string = (id) => id): string {
    const entry = name(c.entry);
    return c.atMost === 1 ? `${entry} is first in ${c.rank}` : `${entry} is in the top ${c.atMost} of ${c.rank}`;
}
