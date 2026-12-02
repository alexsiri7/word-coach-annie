// @vitest-environment jsdom
// The landing of a GAME project (issue 1684): a tile per game editor with its count, the check
// summary, and Export.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("@/components/share-dialog", () => ({ ShareButton: () => null }));

import { GameLanding, findingHref } from "@/components/game-editor/game-landing";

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

    beforeEach(() => {
        lint = { errors: [], warnings: [] };
        vi.stubGlobal("fetch", vi.fn(async (url: string) => {
            if (url.endsWith("/game/lint")) return json(lint);
            const kind = new URL(url, "http://x").searchParams.get("kind") ?? "";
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

    const text = (id: string) => container.querySelector(`[data-testid="${id}"]`)?.textContent;

    it("shows a tile per game editor with what it holds, linking to its page", async () => {
        await show();
        expect(text("count-objects")).toBe("4 objects");
        expect(text("count-conversations")).toBe("1 conversation");
        expect(text("count-cutscenes")).toBe("2 cutscenes");
        expect(text("count-puzzles")).toBe("3 puzzles");
        expect(text("count-rooms")).toBe("2 rooms");
        const links = [...container.querySelectorAll("a")].map((a) => a.getAttribute("href"));
        for (const page of ["game", "conversations", "cutscenes", "puzzles", "rooms"]) expect(links).toContain(`/project/p/${page}`);
        expect(links).toContain("/project/p?view=story");
        expect(container.textContent).toContain("Export");
    });

    it("says there is nothing to fix when the check finds nothing", async () => {
        await show();
        expect(text("check-summary")).toBe("0 errors, 0 warnings");
        expect(container.textContent).toContain("Nothing to fix");
    });

    it("lists the check's findings, each linking to the editor that fixes it", async () => {
        lint = {
            errors: [{ severity: "error", message: 'room "pub" names an unknown item', object: { kind: "room", id: "pub" }, field: "hotspots" }],
            warnings: [{ severity: "warning", message: "flag set but never read", object: { kind: "flag", id: "x" }, field: "" }],
        };
        await show();
        expect(text("check-summary")).toBe("1 error, 1 warning");
        const finding = [...container.querySelectorAll("li a")].find((a) => a.textContent?.includes("unknown item"));
        expect(finding?.getAttribute("href")).toBe("/project/p/rooms/pub");
    });

    it("sends each finding to its object's editor", () => {
        const at = (kind: string, id = "a") => findingHref("p", { severity: "error", message: "", object: { kind, id } as never, field: "" });
        expect(at("conversation")).toBe("/project/p/conversations");
        expect(at("puzzle")).toBe("/project/p/puzzles");
        expect(at("item")).toBe("/project/p/game");
    });
});
