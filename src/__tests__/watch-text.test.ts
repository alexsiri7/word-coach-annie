import { describe, it, expect } from "vitest";
import { watchText } from "@/lib/game/watch-text";

describe("watchText", () => {
    it("says when a watch fires and what it does", () => {
        expect(watchText({ id: "w", when: [{ stat: "fame", atLeast: 5 }, { flag: "angry" }], effects: [{ set: "left", to: true }, { say: "Bye." }] })).toBe("When fame ≥ 5 and angry: set left, a line");
        expect(watchText({ id: "w", when: [{ not: { flag: "angry" } }], effects: [], repeat: true })).toBe("When not angry: nothing yet (every time)");
    });
});
