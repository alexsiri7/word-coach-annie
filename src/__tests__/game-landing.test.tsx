// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { GameLanding } from "@/components/game-editor/game-landing";
import type { LintResult } from "@/lib/game/lint";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OBJECTS: Record<string, unknown[]> = {
    item: [{ id: "map" }, { id: "guitar" }],
    flag: [{ id: "arrived" }],
    character: [{ id: "barb", onGoal: [{ effects: [] }] }, { id: "cop" }],
    puzzle: [{ id: "fix-guitar" }],
    room: [{ id: "pub", onStart: [{ effects: [] }] }, { id: "street" }, { id: "flat", onStart: [] }],
    conversation: [{ id: "bartender" }],
};

const NO_FINDINGS: LintResult = { errors: [], warnings: [] };

function serve(lint: LintResult, failing?: string) {
    vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string) => {
            if (url.endsWith("/game/lint")) return Response.json(lint);
            const kind = new URL(url, "http://x").searchParams.get("kind") ?? "";
            if (kind === failing) return Response.json({ error: "Internal server error" }, { status: 500 });
            return Response.json({ objects: OBJECTS[kind] ?? [] });
        }),
    );
}

describe("the game landing", () => {
    let root: Root;
    let container: HTMLDivElement;

    beforeEach(() => {
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
    });

    async function open() {
        await act(async () => root.render(<GameLanding projectId="g1" />));
        await act(async () => {
            await vi.waitFor(() => expect(container.textContent).not.toContain("Checking the game"), { timeout: 2_000, interval: 10 });
            await vi.waitFor(() => expect(container.textContent).not.toContain("…"), { timeout: 2_000, interval: 10 });
        });
    }

    const tile = (editor: string) => container.querySelector<HTMLAnchorElement>(`[data-testid="game-tile-${editor}"]`)!;

    it("links a tile to each game editor with its count", async () => {
        serve(NO_FINDINGS);
        await open();

        const tiles = ["game", "conversations", "cutscenes", "puzzles", "rooms"].map((editor) => [
            tile(editor).getAttribute("href"),
            tile(editor).querySelector('[data-testid="game-tile-count"]')!.textContent,
        ]);
        expect(tiles).toEqual([
            ["/project/g1/game", "5 objects"],
            ["/project/g1/conversations", "1 conversation"],
            ["/project/g1/cutscenes", "2 cutscenes"],
            ["/project/g1/puzzles", "1 puzzle"],
            ["/project/g1/rooms", "3 rooms"],
        ]);
    });

    const counts = () =>
        ["game", "conversations", "cutscenes", "puzzles", "rooms"].map((editor) => {
            const count = tile(editor).querySelector('[data-testid="game-tile-count"]')!;
            return [count.textContent, count.getAttribute("title")];
        });

    it("marks only the tiles that count a list that failed to load, and names them", async () => {
        serve(NO_FINDINGS, "room");
        await open();

        expect(counts()).toEqual([
            ["5 objects", null],
            ["1 conversation", null],
            ["—", "Could not count: Internal server error"],
            ["1 puzzle", null],
            ["—", "Could not count: Internal server error"],
        ]);
        expect(container.querySelector("nav")!.textContent).toContain("Could not count Cutscenes and Rooms — reload to try again.");
    });

    it("keeps the cutscene count when a kind it does not count fails to load", async () => {
        serve(NO_FINDINGS, "flag");
        await open();

        expect(counts().map(([text]) => text)).toEqual(["—", "1 conversation", "2 cutscenes", "1 puzzle", "3 rooms"]);
        expect(container.querySelector("nav")!.textContent).toContain("Could not count Game objects — reload to try again.");
    });

    it("says the linter found no errors or warnings when it finds none", async () => {
        serve(NO_FINDINGS);
        await open();

        expect(container.textContent).toContain("The linter found no errors or warnings.");
        expect(container.querySelector('[data-testid="game-check-counts"]')).toBeNull();
    });

    it("counts the linter's findings and links each to its object's editor", async () => {
        serve({
            errors: [
                { severity: "error", message: "there is no room \"cellar\"", object: { kind: "room", id: "pub" }, field: "hotspots[door]" },
                { severity: "error", message: "the puzzle can never be solved", object: { kind: "puzzle", id: "fix-guitar" }, field: "solvedWhen" },
            ],
            warnings: [
                { severity: "warning", message: "flag \"arrived\" is set but never read", object: { kind: "flag", id: "arrived" }, field: "" },
                { severity: "warning", message: "the game has no protagonist", object: { kind: "game", id: "game" }, field: "" },
                { severity: "warning", message: "improv node \"open\" has no fallback outcome", object: { kind: "conversation", id: "bartender" }, field: "" },
            ],
        });
        await open();

        expect(container.querySelector('[data-testid="game-check-counts"]')!.textContent).toBe("2 errors, 3 warnings");
        const findings = [...container.querySelectorAll("section li")].map((li) => [li.textContent, li.querySelector("a")!.getAttribute("href")]);
        expect(findings).toEqual([
            ['there is no room "cellar"room pub', "/project/g1/rooms/pub"],
            ["the puzzle can never be solvedpuzzle fix-guitar", "/project/g1/puzzles"],
            ['flag "arrived" is set but never readflag arrived', "/project/g1/game?kind=flag&id=arrived"],
            ["the game has no protagonistGame settings", "/project/g1/game?kind=game&id=game"],
            ['improv node "open" has no fallback outcomeconversation bartender', "/project/g1/conversations/bartender"],
        ]);
    });
});
