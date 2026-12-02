import { describe, it, expect } from "vitest";
import { conditionText, effectText, freshPuzzleId, goalsGranted, layoutPuzzleChart } from "@/lib/game/puzzle-chart";
import type { Puzzle } from "@/schemas/game-objects";

const puzzle = (id: string, requires: Puzzle["requires"], grants: Puzzle["grants"]): Puzzle =>
    ({ id, name: id, requires, solvedWhen: { flag: `${id}-done` }, grants });

const chain = [
    puzzle("get-map", [], [{ set: "has-map", to: true }]),
    puzzle("get-string", [{ flag: "has-map" }], [{ set: "mane-given", to: true }]),
    puzzle("fix-guitar", [{ flag: "mane-given" }], [{ reachGoal: "working-guitar" }]),
    puzzle("write-song", [], [{ reachGoal: "own-song" }]),
];
const goals = [
    { id: "working-guitar", name: "A working guitar", act: "1", depth: 0, parent: false },
    { id: "own-song", name: "A song of my own", act: "1", depth: 0, parent: false },
];

describe("puzzle chart layout", () => {
    it("puts each puzzle one column right of the deepest puzzle it depends on", () => {
        const chart = layoutPuzzleChart(chain, goals);
        const x = (id: string) => chart.puzzles.get(id)!.x;
        expect(x("get-map")).toBe(0);
        expect(x("write-song")).toBe(0);
        expect(x("get-string")).toBeGreaterThan(x("get-map"));
        expect(x("fix-guitar")).toBeGreaterThan(x("get-string"));
        expect(chart.edges).toEqual([{ from: "get-map", to: "get-string" }, { from: "get-string", to: "fix-guitar" }]);
    });

    it("puts goals in a last column and links the puzzles that reach them", () => {
        const chart = layoutPuzzleChart(chain, goals);
        const lastPuzzle = Math.max(...[...chart.puzzles.values()].map((p) => p.x));
        expect(chart.goals.get("own-song")!.x).toBeGreaterThan(lastPuzzle);
        expect(chart.goalEdges).toEqual([{ from: "fix-guitar", goal: "working-guitar" }, { from: "write-song", goal: "own-song" }]);
    });

    it("places every puzzle of a cycle once", () => {
        const cycle = [puzzle("a", [{ flag: "b" }], [{ set: "a", to: true }]), puzzle("b", [{ flag: "a" }], [{ set: "b", to: true }])];
        const chart = layoutPuzzleChart(cycle, []);
        expect([...chart.puzzles.keys()].sort()).toEqual(["a", "b"]);
    });

    it("summarises rules in a few words", () => {
        expect(conditionText({ not: { has: "map" } })).toBe("not has map");
        expect(conditionText({ stat: "followers", atLeast: 10 })).toBe("followers ≥ 10");
        expect(effectText({ set: "door", to: true })).toBe("set door");
        expect(effectText({ changeStat: "followers", by: 5 })).toBe("followers +5");
        const goalName = (id: string) => ({ crows: "The Three Crows" }[id] ?? id);
        expect(effectText({ addGoal: "crows" }, goalName)).toBe("New objective: The Three Crows");
        expect(conditionText({ not: { shown: "crows" } }, goalName)).toBe("not The Three Crows is shown");
        const moverName = (id: string) => ({ cop: "Beet cop" }[id] ?? id);
        expect(effectText({ move: "cop", to: { x: 1, y: 2 } }, goalName, moverName)).toBe("move Beet cop");
        expect(goalsGranted(chain[2])).toEqual(["working-guitar"]);
    });

    it("finds a free id", () => {
        expect(freshPuzzleId([])).toBe("puzzle");
        expect(freshPuzzleId(["puzzle", "puzzle-2"])).toBe("puzzle-3");
    });
});
