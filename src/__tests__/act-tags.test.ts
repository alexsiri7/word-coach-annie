// What the rules suggest for act tags, and which objects an act picked shows (openspec/specs/game-act-filter).
import { describe, it, expect } from "vitest";
import { showsUnder, suggestActTags } from "@/lib/game/act-tags";
import type { GameObjectEntry } from "@/schemas/game-objects";

const entry = (kind: string, object: Record<string, unknown>) => ({ kind, object }) as unknown as GameObjectEntry;

const acts = [
    entry("act", { id: "1", name: "Act 1", goals: [{ id: "band", name: "Form a band", goals: [{ id: "drummer", name: "Find a drummer" }] }] }),
    entry("act", { id: "2", name: "Act 2", goals: [{ id: "gig", name: "Play a gig" }] }),
];

describe("suggestActTags", () => {
    it("tags an object whose rules reach a goal, a nested one included, or name an act", () => {
        const item = entry("item", { id: "sticks", name: "Sticks", noUse: "No.", onUse: [{ when: [{ act: "2" }], effects: [{ reachGoal: "drummer" }] }] });

        expect(suggestActTags([...acts, item])).toEqual(new Map([["item:sticks", ["1", "2"]]]));
    });

    it("passes an object's acts to the items its rules name, not to the rooms they go to", () => {
        const sticks = entry("item", { id: "sticks", name: "Sticks", noUse: "No." });
        const ticket = entry("item", { id: "ticket", name: "Ticket", noUse: "No.", onUse: [{ effects: [{ pickUp: "sticks" }, { reachGoal: "gig" }, { goTo: "stage" }] }] });
        const stage = entry("room", { id: "stage", world: "w", model: "m", label: "S", place: { verb: "On", name: "stage" }, hint: "", walkable: [], start: { x: 0, y: 0 }, hotspots: [] });

        const tags = suggestActTags([...acts, sticks, ticket, stage]);

        expect(tags.get("item:ticket")).toEqual(["2"]);
        expect(tags.get("item:sticks")).toEqual(["2"]);
        expect(tags.has("room:stage")).toBe(false);
    });

    it("suggests nothing for an object the rules tie to no act, or for an act", () => {
        const map = entry("item", { id: "map", name: "Map", noUse: "No." });

        expect(suggestActTags([...acts, map])).toEqual(new Map());
    });
});

describe("showsUnder", () => {
    it("shows everything when no act is picked, an untagged object under every act, and a tagged one under its acts", () => {
        expect(showsUnder(["1"], null)).toBe(true);
        expect(showsUnder(undefined, "2")).toBe(true);
        expect(showsUnder([], "2")).toBe(true);
        expect(showsUnder(["1", "3"], "3")).toBe(true);
        expect(showsUnder(["1"], "2")).toBe(false);
    });
});
