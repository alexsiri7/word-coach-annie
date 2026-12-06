import { describe, it, expect } from "vitest";
import { rankText } from "@/lib/game/rank-text";
import { conditionText } from "@/lib/game/puzzle-chart";
import { whenSummary } from "@/lib/game/cutscene";

describe("rankText", () => {
    it("says where an entry is placed", () => {
        expect(rankText({ rank: "charts", entry: "paws", atMost: 3 })).toBe("paws is in the top 3 of charts");
        expect(rankText({ rank: "charts", entry: "paws", atMost: 1 }, (id) => id.toUpperCase())).toBe("PAWS is first in charts");
    });

    it("reads the same on a puzzle card and in a cutscene's list", () => {
        const c = { rank: "charts", entry: "dog", atMost: 10 };
        expect(conditionText(c)).toBe("dog is in the top 10 of charts");
        expect(whenSummary([{ not: c }])).toBe("not dog is in the top 10 of charts");
    });
});
