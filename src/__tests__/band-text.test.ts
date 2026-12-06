import { describe, it, expect } from "vitest";
import { conditionText, effectText } from "@/lib/game/puzzle-chart";
import { screenplay, whenSummary } from "@/lib/game/cutscene";

describe("band text", () => {
    it("reads a band's conditions the same on a puzzle card and in a cutscene's list", () => {
        expect(conditionText({ inBand: "kurt" })).toBe("kurt is in the band");
        expect(conditionText({ bandHas: "drums" })).toBe("the band has drums");
        expect(conditionText({ bandHas: "drums", skill: 3 })).toBe("the band has drums at skill 3+");
        expect(whenSummary([{ not: { inBand: "kurt" } }, { bandSize: { atLeast: 3 } }])).toBe("not kurt is in the band, the band has at least 3 members");
        expect(conditionText({ bandSize: { atLeast: 1 } })).toBe("the band has at least 1 member");
    });

    it("reads joining and leaving on a card and as a screenplay", () => {
        expect(effectText({ join: "kurt", as: "guitar" })).toBe("kurt joins the band on guitar");
        expect(effectText({ leave: "kurt" })).toBe("kurt leaves the band");
        const names = { protagonist: "Paws", character: (id: string) => id.toUpperCase(), room: (id: string) => id, item: (id: string) => id, stat: (id: string) => id, goal: (id: string) => id, mover: (id: string) => id };
        expect(screenplay([{ join: "kurt", as: "guitar" }, { leave: "kurt" }], names)).toEqual([
            { type: "direction", text: "KURT joins the band on guitar.", ref: { kind: "character", id: "kurt", name: "KURT" } },
            { type: "direction", text: "KURT leaves the band.", ref: { kind: "character", id: "kurt", name: "KURT" } },
        ]);
    });
});
