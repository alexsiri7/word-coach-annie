// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { PuzzleEditor } from "@/components/puzzle-editor/puzzle-editor";
import type { Act, Puzzle } from "@/schemas/game-objects";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, headers: new Headers(), json: async () => body });

const puzzles: (Puzzle & { dependsOn: string[]; unlocks: string[] })[] = [
    { id: "get-map", name: "Get the map", requires: [], solvedWhen: { has: "map" }, grants: [{ set: "has-map", to: true }], dependsOn: [], unlocks: ["fix-guitar"] },
    { id: "fix-guitar", name: "Fix the guitar", requires: [{ flag: "has-map" }], solvedWhen: { has: "guitar" }, grants: [], dependsOn: ["get-map"], unlocks: [] },
];
const acts: Act[] = [{ id: "1", name: "Act 1", goals: [{ id: "working-guitar", name: "A working guitar" }, { id: "fame", name: "Fame", goals: [{ id: "encore", name: "Encore" }] }] }];

describe("PuzzleEditor", () => {
    let root: Root;
    let container: HTMLDivElement;
    let puts: { url: string; body: Puzzle }[];
    let refuse: string | null;

    beforeEach(() => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        puts = [];
        refuse = null;
        vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
            if (init?.method === "PUT") {
                puts.push({ url, body: JSON.parse(init.body as string) });
                return refuse ? json({ error: refuse }, 400) : json({ object: JSON.parse(init.body as string) });
            }
            const kind = new URL(url, "http://x").searchParams.get("kind");
            if (kind === "puzzle") return json({ objects: puzzles });
            if (kind === "act") return json({ objects: acts });
            if (kind === "item") return json({ objects: [{ id: "map" }, { id: "guitar" }] });
            if (kind === "flag") return json({ objects: [{ id: "has-map" }] });
            return json({ objects: [] });
        }));
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    async function mount() {
        await act(async () => root.render(<PuzzleEditor projectId="proj-1" />));
        await act(async () => { await vi.runOnlyPendingTimersAsync(); });
    }

    const node = (id: string) => container.querySelector<SVGGElement>(`[data-puzzle-id="${id}"]`)!;

    it("draws puzzles, the arrow between them, and the act's goals", async () => {
        await mount();
        expect(node("get-map")).not.toBeNull();
        expect(container.querySelector('[data-edge="get-map->fix-guitar"]')).not.toBeNull();
        expect(container.querySelector('[data-goal-id="working-guitar"]')).not.toBeNull();
    });

    it("labels a sub-goal, and marks an unreached leaf but not a parent", async () => {
        await mount();
        const goal = (id: string) => container.querySelector(`[data-goal-id="${id}"]`)!;
        expect(goal("encore").textContent).toContain("Act 1 sub-goal");
        expect(goal("encore").querySelector("title")?.textContent).toBe("No puzzle reaches this goal");
        expect(goal("fame").textContent).toContain("Act 1 goal");
        expect(goal("fame").querySelector("title")?.textContent).toBe("Reached once all its sub-goals are");
    });

    it("saves a puzzle's new grant and draws its arrow to the goal", async () => {
        await mount();
        await act(async () => node("fix-guitar").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 })));
        const panel = container.querySelector('[data-testid="puzzle-panel"]')!;
        expect(panel.textContent).toContain("fix-guitar");
        const add = [...panel.querySelectorAll("button")].find((b) => b.textContent?.includes("Add grant"))!;
        await act(async () => add.click());
        const kind = panel.querySelector<HTMLSelectElement>('select[aria-label="Grant 1: kind"]')!;
        await act(async () => {
            kind.value = "reachGoal";
            kind.dispatchEvent(new Event("change", { bubbles: true }));
        });
        await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
        const last = puts.at(-1)!;
        expect(last.url).toBe("/api/projects/proj-1/game/objects/puzzle/fix-guitar");
        expect(last.body).toEqual({ id: "fix-guitar", name: "Fix the guitar", requires: [{ flag: "has-map" }], solvedWhen: { has: "guitar" }, grants: [{ reachGoal: "working-guitar" }] });
        expect(container.querySelector('[data-goal-edge="fix-guitar->working-guitar"]')).not.toBeNull();
    });

    it("names the character a puzzle's move moves, from the room's hotspot that places it", async () => {
        const moving = { id: "send-cop", name: "Send the cop off", requires: [], solvedWhen: { has: "map" }, grants: [{ move: "cop-spot", to: { x: 1, y: 2 } }] };
        const room = { id: "pub", hotspots: [{ id: "cop-spot", name: "Beet cop", verb: "Talk to", target: { entity: "cop", at: { x: 600, y: 580 } } }] };
        const ok = vi.mocked(fetch).getMockImplementation()!;
        vi.mocked(fetch).mockImplementation(async (url, init) => {
            const kind = new URL(String(url), "http://x").searchParams.get("kind");
            if (kind === "puzzle") return json({ objects: [moving] }) as unknown as Response;
            if (kind === "room") return json({ objects: [room] }) as unknown as Response;
            return ok(url, init);
        });
        await mount();
        expect(node("send-cop").textContent).toContain("move Beet cop");
    });

    it("shows the load as failed when the rooms do not load, rather than naming movers by id", async () => {
        const ok = vi.mocked(fetch).getMockImplementation()!;
        vi.mocked(fetch).mockImplementation(async (url, init) =>
            new URL(String(url), "http://x").searchParams.get("kind") === "room" ? (json({ error: "rooms are down" }, 500) as unknown as Response) : ok(url, init));
        await mount();
        expect(container.querySelector('[role="alert"]')).not.toBeNull();
        expect(container.querySelector('[data-puzzle-id="get-map"]')).toBeNull();
    });

    it("saves an edit still waiting for a pause when the editor closes", async () => {
        await mount();
        await act(async () => node("get-map").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 })));
        const name = container.querySelector<HTMLInputElement>('[data-testid="puzzle-panel"] input')!;
        await act(async () => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "Find the map");
            name.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(puts).toHaveLength(0);
        await act(async () => root.unmount());
        expect(puts.map((p) => p.body.name)).toEqual(["Find the map"]);
    });

    it("shows the server's reason when a save is refused", async () => {
        refuse = 'unknown flag "nope"';
        await mount();
        await act(async () => node("get-map").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 })));
        const name = container.querySelector<HTMLInputElement>('[data-testid="puzzle-panel"] input')!;
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
        await act(async () => {
            setter.call(name, "Find the map");
            name.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
        expect(container.querySelector('[role="alert"]')?.textContent).toContain('unknown flag "nope"');
    });
});

describe("PuzzleEditor at an address (issue 1698)", () => {
    let root: Root;
    let container: HTMLDivElement;

    beforeEach(() => {
        vi.stubGlobal("fetch", vi.fn(async (url: string) => {
            const kind = new URL(url, "http://x").searchParams.get("kind");
            return json({ objects: kind === "puzzle" ? puzzles : kind === "act" ? acts : [] });
        }));
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
    });
    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
        window.history.replaceState(null, "", "/");
    });

    it("focuses the address's puzzle, follows the address, and shows the selection in it", async () => {
        await act(async () => root.render(<PuzzleEditor projectId="proj-1" puzzleId="fix-guitar" />));
        await act(async () => { await Promise.resolve(); });
        const pressed = () => container.querySelector('[aria-pressed="true"]')?.getAttribute("data-puzzle-id");
        expect(pressed()).toBe("fix-guitar");
        expect(container.querySelector('[data-testid="puzzle-panel"]')?.textContent).toContain("fix-guitar");
        expect(window.location.search).toBe("?id=fix-guitar");
        await act(async () => root.render(<PuzzleEditor projectId="proj-1" puzzleId="get-map" />));
        expect(pressed()).toBe("get-map");
        expect(window.location.search).toBe("?id=get-map");
    });
});
