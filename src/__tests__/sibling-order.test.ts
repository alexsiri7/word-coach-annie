import { describe, expect, it } from "vitest";
import { insertAt, moveWithin, orderIndexWrites, removeFrom } from "@/lib/sibling-order";

describe("sibling order", () => {
    it.each([
        ["first", 0, ["x", "a", "b"]],
        ["middle", 1, ["a", "x", "b"]],
        ["last", 2, ["a", "b", "x"]],
        ["past the end", 99, ["a", "b", "x"]],
        ["counted back from the end", -1, ["a", "x", "b"]],
    ])("insertAt puts the id %s", (_where, index, expected) => {
        expect(insertAt(["a", "b"], "x", index)).toEqual(expected);
    });

    it.each([
        ["first", "c", 0, ["c", "a", "b", "d"]],
        ["down to the middle", "a", 2, ["b", "c", "a", "d"]],
        ["up to the middle", "d", 1, ["a", "d", "b", "c"]],
        ["last", "a", 3, ["b", "c", "d", "a"]],
        ["past the end", "b", 99, ["a", "c", "d", "b"]],
        ["where it already is", "b", 1, ["a", "b", "c", "d"]],
    ])("moveWithin the same parent moves the id %s", (_where, id, index, expected) => {
        expect(moveWithin(["a", "b", "c", "d"], id, index)).toEqual(expected);
    });

    it.each([
        ["first", "a", ["b", "c"]],
        ["middle", "b", ["a", "c"]],
        ["last", "c", ["a", "b"]],
    ])("removeFrom closes the gap left by the %s id", (_where, id, expected) => {
        expect(removeFrom(["a", "b", "c"], id)).toEqual(expected);
    });

    it("orderIndexWrites numbers the list from 0", () => {
        expect(orderIndexWrites(["b", "a"])).toEqual([
            { id: "b", orderIndex: 0 },
            { id: "a", orderIndex: 1 },
        ]);
    });
});
