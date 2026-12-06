import { describe, it, expect } from "vitest";
import { bandHasText, bandSizeText, skillWord } from "@/lib/game/band-text";
import { conditionText, effectText } from "@/lib/game/puzzle-chart";
import { whenSummary } from "@/lib/game/cutscene";

describe("the band in words", () => {
    it("says how well a musician plays", () => {
        expect([1, 2, 3, 4, 5].map(skillWord)).toEqual(["can keep a beat", "gets by", "decent", "good", "brilliant"]);
    });

    it("says how big the band is", () => {
        expect(bandSizeText({ atLeast: 3 })).toBe("the band has at least 3 members");
        expect(bandSizeText({ atLeast: 1 })).toBe("the band has at least 1 member");
        expect(bandSizeText({ atMost: 2 })).toBe("the band has at most 2 members");
        expect(bandSizeText({ atLeast: 2, atMost: 4 })).toBe("the band has 2 to 4 members");
        expect(bandSizeText({ atLeast: 3, atMost: 3 })).toBe("the band has exactly 3 members");
    });

    it("says what the band has, at what skill", () => {
        expect(bandHasText({ bandHas: "drums" })).toBe("the band has a drums player");
        expect(bandHasText({ bandHas: "drums", skill: 3 })).toBe("the band has a drums player, decent or better");
    });

    it("writes the band's conditions and effects on puzzle cards and in cutscene lists", () => {
        expect(conditionText({ inBand: "kurt" })).toBe("kurt in the band");
        expect(conditionText({ not: { bandSize: { atLeast: 4 } } })).toBe("not the band has at least 4 members");
        expect(effectText({ join: "kurt", as: "guitar" })).toBe("kurt joins on guitar");
        expect(effectText({ leave: "kurt" })).toBe("kurt leaves the band");
        expect(whenSummary([{ inBand: "kurt" }, { bandHas: "bass", skill: 4 }])).toBe("kurt is in the band, the band has a bass player, good or better");
    });
});
