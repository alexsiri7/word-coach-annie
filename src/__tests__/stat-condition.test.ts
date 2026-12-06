import { describe, it, expect } from "vitest";
import { statConditionText } from "@/lib/game/stat-condition";
import { whenSummary } from "@/lib/game/cutscene";

describe("statConditionText", () => {
    it("says a comparison with a number, with another stat, ahead of it, and with an offset", () => {
        expect(statConditionText("followers", 10)).toBe("followers ≥ 10");
        expect(statConditionText("paws", { stat: "dog" })).toBe("paws is at least dog");
        expect(statConditionText("paws", { stat: "dog", plus: 1 })).toBe("paws is ahead of dog");
        expect(statConditionText("paws", { stat: "dog", plus: -5 })).toBe("paws ≥ dog − 5");
    });

    it("is what a cutscene's summary of its conditions says", () => {
        expect(whenSummary([{ stat: "paws", atLeast: { stat: "dog", plus: 1 } }, { not: { stat: "looks", atLeast: 3 } }])).toBe("paws is ahead of dog, not looks ≥ 3");
    });
});
