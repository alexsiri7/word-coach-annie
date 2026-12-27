import { describe, it, expect } from "vitest";
import { dealStates } from "@/lib/game/deal-states";
import type { Deal } from "@/schemas/game-objects";

const texts = (deal: Partial<Deal>) =>
    Object.fromEntries(
        dealStates({ id: "d", asks: "something strong", judge: "engine", gives: { effects: [], line: "Thanks." }, ...deal }, (id) => (id === "g" ? "A working guitar" : id)).map((s) => [s.state, s.text]),
    );

describe("dealStates", () => {
    it("says what makes a deal exist, stated, ready and done", () => {
        expect(texts({
            when: [{ act: "1" }],
            reveal: { when: [{ flag: "asked" }], effects: [] },
            requires: [{ flag: "vouched" }],
            show: ["mane", "wire"],
            reaches: "g",
        })).toEqual({
            exists: "act 1",
            stated: "once the character says it, when asked",
            ready: "vouched and carries mane or wire",
            done: "once given or goal A working guitar is reached or act 1 is over",
        });
    });

    it("says a repeatable deal without a goal or an act is never done", () => {
        expect(texts({ repeat: true })).toEqual({
            exists: "any time",
            stated: "from the start",
            ready: "at once",
            done: "never: it can be given again",
        });
    });
});
