// @vitest-environment jsdom
// The act picker on a game list (openspec/specs/game-act-filter), through the Rooms page.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, Suspense } from "react";
import { createRoot, type Root } from "react-dom/client";
import RoomsPage from "@/app/project/[id]/rooms/page";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body });

const room = (id: string) => ({ id, world: "town", model: "scene/x", label: id, place: { verb: "In", name: id }, hint: "", walkable: [], start: { x: 0, y: 0 }, hotspots: [] });

const ACTS = { acts: [{ id: "1", name: "Act 1" }, { id: "2", name: "Act 2" }], tags: { "room:shop": ["1"], "room:stage": ["2"] } };

describe("the act picker", () => {
    let root: Root;
    let container: HTMLDivElement;
    let puts: { url: string; body: unknown }[];

    beforeEach(() => {
        localStorage.clear();
        puts = [];
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
        vi.stubGlobal(
            "fetch",
            vi.fn(async (url: string, init?: RequestInit) => {
                if (url.endsWith("/game/acts")) return json(ACTS);
                if (url.includes("/game/acts/")) {
                    const body = JSON.parse(init!.body as string) as { acts: string[] };
                    puts.push({ url, body });
                    return json({ ...ACTS, tags: { ...ACTS.tags, "room:street": body.acts } });
                }
                const kind = new URL(url, "http://x").searchParams.get("kind");
                if (kind === "room") return json({ objects: [room("shop"), room("stage"), room("street")] });
                if (kind === "world") return json({ objects: [{ id: "town", name: "Town", start: "street" }] });
                return json({ objects: [] });
            }),
        );
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
    });

    // A row's second line starts with the room's id.
    const roomIds = () => [...document.querySelectorAll("li a")].filter((a) => !a.closest('nav[aria-label="Game screens"]')).map((a) => a.querySelector(":scope > span > span:nth-child(2)")?.textContent?.split(" ·")[0]);
    const buttonLabelled = (label: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);

    async function open() {
        await act(async () => {
            root.render(
                <Suspense>
                    <RoomsPage params={Promise.resolve({ id: "proj-1" })} />
                </Suspense>,
            );
        });
        await act(async () => {
            await vi.waitFor(() => expect(buttonLabelled("Act filter: All acts") ?? buttonLabelled("Act filter: Act 2")).not.toBeNull(), { timeout: 2_000, interval: 10 });
        });
    }

    it("lists everything until an act is picked, then what is tagged with it and what is untagged, and remembers the pick", async () => {
        await open();
        expect(roomIds()).toEqual(["shop", "stage", "street"]);

        await act(async () => buttonLabelled("Act filter: All acts")!.click());
        const option = [...document.querySelectorAll('[role="option"]')].find((o) => o.textContent === "Act 2") as HTMLButtonElement;
        await act(async () => option.click());

        expect(roomIds()).toEqual(["stage", "street"]);
        expect(localStorage.getItem("game-act-filter:proj-1")).toBe("2");
    });

    it("opens on the act picked before", async () => {
        localStorage.setItem("game-act-filter:proj-1", "2");

        await open();

        expect(buttonLabelled("Act filter: Act 2")).not.toBeNull();
        expect(roomIds()).toEqual(["stage", "street"]);
    });

    it("tags a room from its row", async () => {
        await open();

        await act(async () => buttonLabelled("Acts of street: every act")!.click());
        const box = [...document.querySelectorAll("label")].find((l) => l.textContent === "Act 1")!.querySelector("input")!;
        await act(async () => box.click());

        expect(puts).toEqual([{ url: "/api/projects/proj-1/game/acts/room/street", body: { acts: ["1"] } }]);
        expect(buttonLabelled("Acts of street: Act 1")).not.toBeNull();
    });
});
