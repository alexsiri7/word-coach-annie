import type { Condition, ScoreRow } from "@/schemas/game-objects";

/** A rank condition in words: "paws is in the top 3 of charts", or "paws is first in charts". */
export function rankText(c: Extract<Condition, { rank: string }>, name: (id: string) => string = (id) => id): string {
    const entry = name(c.entry);
    return c.atMost === 1 ? `${entry} is first in ${c.rank}` : `${entry} is in the top ${c.atMost} of ${c.rank}`;
}

/** The display name a ranking entry carries while `row` is in force: the row's own `name` if set, else the entry's. */
export function rankRowName(entry: { name: string }, row?: Pick<ScoreRow, "name">): string {
    return row?.name?.trim() ? row.name : entry.name;
}
