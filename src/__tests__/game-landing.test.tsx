// @vitest-environment jsdom
// The landing of a GAME project (issue 1684): a tile per game editor with its count, the check
// summary, and Export.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("@/components/share-dialog", () => ({ ShareButton: () => null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { GameLanding } from "@/components/game-editor/game-landing";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, headers: new Headers(), json: async () => body });

const OBJECTS: Record<string, unknown[]> = {
    item: [{ id: "map" }, { id: "guitar" }],
    character: [{ id: "cop", onGoal: [{ effects: [] }] }, { id: "crow" }],
    conversation: [{ id: "cop-talk" }],
    puzzle: [{ id: "p1" }, { id: "p2" }, { id: "p3" }],
    room: [{ id: "pub", onStart: [{ effects: [] }] }, { id: "street" }],
};

describe("GameLanding", () => {
    let root: Root;
    let container: HTMLDivElement;
    let lint: unknown;
    let failRooms: boolean;

    beforeEach(() => {
        lint = { errors: [], warnings: [] };
        failRooms = false;
        vi.stubGlobal("fetch", vi.fn(async (url: string) => {
            if (url.endsWith("/game/lint")) return lint === undefined ? json({ error: "linter down" }, 500) : json(lint);
            const kind = new URL(url, "http://x").searchParams.get("kind") ?? "";
            if (kind === "room" && failRooms) return json({ error: "rooms unavailable" }, 500);
            return json({ objects: OBJECTS[kind] ?? [] });
        }));
        container = document.createElement("div");
        document.body.append(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
    });

    async function show() {
        await act(async () => root.render(<GameLanding projectId="p" title="Tune Story" />));
        await act(async () => {});
    }

    const retry = (within: Element) => [...within.querySelectorAll("button")].find((b) => b.textContent === "Retry")!;
    const text = (id: string) => container.querySelector(`[data-testid="${id}"]`)?.textContent;

    it("shows a tile per game editor with what it holds, linking to its page", async () => {
        await show();
        expect(text("count-objects")).toBe("4 objects");
        expect(text("count-conversations")).toBe("1 conversation");
        expect(text("count-cutscenes")).toBe("2 cutscenes");
        expect(text("count-puzzles")).toBe("3 puzzles");
        expect(text("count-rooms")).toBe("2 rooms");
        const links = [...container.querySelectorAll("a")].map((a) => a.getAttribute("href"));
        for (const page of ["game?kind=item", "conversations", "cutscenes", "puzzles", "rooms"]) expect(links).toContain(`/project/p/${page}`);
        expect(links).toContain("/project/p?view=story");
        expect(container.textContent).toContain("Export");
    });

    it("has a Story tile beside the editor tiles, opening the outline and story bible", async () => {
        await show();
        const tiles = container.querySelector('[aria-label="Game editors"]')!;
        const story = [...tiles.querySelectorAll("a")].find((a) => a.querySelector("h2")?.textContent === "Story");
        expect(story?.getAttribute("href")).toBe("/project/p?view=story");
    });

    it("says the check found nothing, and claims no more", async () => {
        await show();
        expect(text("check-summary")).toBe("0 errors, 0 warnings");
        expect(container.textContent).toContain("No errors or warnings.");
        expect(container.textContent).not.toContain("exported");
    });

    it("says when the check could not run, and runs it again on Retry", async () => {
        lint = undefined;
        await show();
        expect(text("check-summary")).toBe("Not checked");
        const check = container.querySelector('[aria-label="Check"]')!;
        expect(check.querySelector('[role="alert"]')?.textContent).toContain("linter down");
        lint = { errors: [], warnings: [] };
        await act(async () => retry(check).click());
        await act(async () => {});
        expect(text("check-summary")).toBe("0 errors, 0 warnings");
        expect(check.querySelector('[role="alert"]')).toBeNull();
    });

    it("shows no count as pending when counting failed, and counts again on Retry", async () => {
        failRooms = true;
        await show();
        expect(text("count-rooms")).toBe("–");
        expect(text("count-objects")).toBe("–");
        expect(text("check-summary")).toBe("0 errors, 0 warnings");
        failRooms = false;
        await act(async () => retry(container).click());
        await act(async () => {});
        expect(text("count-rooms")).toBe("2 rooms");
        expect(container.querySelector('[role="alert"]')).toBeNull();
    });

    it("lists the check's findings, each linking to the editor that fixes it", async () => {
        lint = {
            errors: [{ severity: "error", message: 'room "pub" names an unknown item', object: { kind: "room", id: "pub" }, field: "hotspots" }],
            warnings: [{ severity: "warning", message: "flag set but never read", object: { kind: "flag", id: "x" }, field: "" }],
        };
        await show();
        expect(text("check-summary")).toBe("1 error, 1 warning");
        const finding = [...container.querySelectorAll("li a")].find((a) => a.textContent?.includes("unknown item"));
        // The link carries the finding's field, so the room editor opens on it (issue 1822).
        expect(finding?.getAttribute("href")).toBe("/project/p/rooms/pub?field=hotspots");
    });

    it("sends each finding to its object's editor, on that object", async () => {
        lint = {
            errors: [],
            warnings: [
                { severity: "warning", message: "talk unused", object: { kind: "conversation", id: "cop-talk" }, field: "" },
                { severity: "warning", message: "puzzle unreachable", object: { kind: "puzzle", id: "fix" }, field: "" },
                { severity: "warning", message: "item unused", object: { kind: "item", id: "map" }, field: "" },
            ],
        };
        await show();
        const href = (text: string) => [...container.querySelectorAll("li a")].find((a) => a.textContent?.includes(text))?.getAttribute("href");
        expect(href("talk unused")).toBe("/project/p/conversations/cop-talk");
        expect(href("puzzle unreachable")).toBe("/project/p/puzzles?id=fix");
        expect(href("item unused")).toBe("/project/p/game?kind=item&id=map");
    });
});
