import { describe, it, expect } from "vitest";
import { rankRowName, rankText } from "@/lib/game/rank-text";
import { highestText } from "@/lib/game/highest-text";
import { changeStatAmountText } from "@/lib/game/stat-condition";
import { conditionText, effectText } from "@/lib/game/puzzle-chart";
import { screenplay, whenSummary } from "@/lib/game/cutscene";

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

    it("resolves a ranking score row's overriding display name (schema 1.54)", () => {
        expect(rankRowName({ name: "Paws" })).toBe("Paws");
        expect(rankRowName({ name: "Paws" }, { name: undefined })).toBe("Paws");
        expect(rankRowName({ name: "Paws" }, { name: "   " })).toBe("Paws");
        expect(rankRowName({ name: "Paws" }, { name: "{band}" })).toBe("{band}");
    });
});

describe("highestText and changeStatAmountText (schema 1.54)", () => {
    it("formats highest conditions with and without tie: recent", () => {
        expect(highestText({ highest: "looks", among: ["music", "looks"] })).toBe("looks is the highest of music, looks");
        expect(highestText({ highest: "looks", among: ["music", "looks"], tie: "first" })).toBe("looks is the highest of music, looks");
        expect(highestText({ highest: "looks", among: ["music", "looks"], tie: "recent" })).toBe(
            "looks is the highest of music, looks (most recent wins ties)",
        );
        expect(conditionText({ highest: "looks", among: ["music", "looks"], tie: "recent" })).toBe(
            "looks is the highest of music, looks (most recent wins ties)",
        );
        expect(whenSummary([{ highest: "looks", among: ["music", "looks"], tie: "recent" }])).toBe(
            "looks is the highest of music, looks (most recent wins ties)",
        );
    });

    it("formats fixed and computed changeStat amounts across puzzle cards and screenplays", () => {
        expect(changeStatAmountText(5)).toBe("+5");
        expect(changeStatAmountText(-3)).toBe("-3");
        expect(changeStatAmountText({ stat: "gigs" })).toBe("+ (gigs)");
        expect(changeStatAmountText({ stat: "gigs", times: 10, plus: 5, max: 100 })).toBe("+ (gigs × 10 + 5) (max 100)");
        expect(changeStatAmountText({ stat: "gigs", times: 2, plus: -4 }, (id) => id.toUpperCase())).toBe("+ (GIGS × 2 − 4)");
        expect(effectText({ changeStat: "fans", by: { stat: "gigs", times: 10, max: 100 } })).toBe("fans + (gigs × 10) (max 100)");
        const steps = screenplay([{ changeStat: "fans", by: { stat: "gigs", times: 5, plus: 2, max: 50 } }], {
            protagonist: "Paws",
            character: (id) => id,
            room: (id) => id,
            item: (id) => id,
            stat: (id) => (id === "fans" ? "Fans" : id === "gigs" ? "Gigs" : id),
            goal: (id) => id,
            mover: (id) => id,
        });
        expect(steps).toEqual([{ type: "direction", text: "Fans + (Gigs × 5 + 2) (max 50).", ref: { kind: "stat", id: "fans", name: "Fans" } }]);
    });
});
