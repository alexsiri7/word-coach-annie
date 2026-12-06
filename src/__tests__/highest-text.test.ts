import { describe, it, expect } from "vitest";
import { whenSummary } from "@/lib/game/cutscene";
import { conditionText } from "@/lib/game/puzzle-chart";

describe("a highest condition in words", () => {
    it("names the stat and the stats it is compared with, in the screenplay and on the puzzle chart", () => {
        const highest = { highest: "looks", among: ["music", "looks", "online"] };
        expect(whenSummary([highest])).toBe("looks is the highest of music, looks, online");
        expect(conditionText({ not: highest })).toBe("not looks is the highest of music, looks, online");
    });
});
