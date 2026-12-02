// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, Suspense } from "react";
import { createRoot, type Root } from "react-dom/client";
import GameObjectsPage from "@/app/project/[id]/game/page";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const json = (body: unknown) => ({ ok: true, status: 200, headers: new Headers(), json: async () => body });

const OBJECTS: Record<string, unknown[]> = {
    item: [{ id: "map", name: "Map", noUse: "The map won't help with that." }],
    character: [
        { id: "bea", name: "Bartender Bea", model: "character/bea" },
        { id: "cop", name: "Beet cop", model: "character/cop" },
    ],
};

describe("the game objects page opened from a room's link to a hotspot's entity", () => {
    let root: Root;
    let container: HTMLDivElement;

    beforeEach(() => {
        vi.stubGlobal("fetch", vi.fn(async (url: string) => json({ objects: OBJECTS[new URL(url, "http://x").searchParams.get("kind") ?? ""] ?? [] })));
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
    });

    async function open(searchParams: { kind?: string; id?: string }) {
        await act(async () => {
            root.render(
                <Suspense>
                    <GameObjectsPage params={Promise.resolve({ id: "proj-1" })} searchParams={Promise.resolve(searchParams)} />
                </Suspense>,
            );
        });
    }

    const nameField = () =>
        [...container.querySelectorAll("label")].find((l) => l.querySelector("span")?.textContent === "Name")?.querySelector("input")?.value;

    it("opens on the character the link names", async () => {
        await open({ kind: "character", id: "cop" });
        expect(container.querySelector('nav [aria-current="page"]')?.textContent).toContain("Characters");
        expect(container.querySelector('[aria-current="true"]')?.textContent).toContain("cop");
        expect(nameField()).toBe("Beet cop");
    });

    it("opens on the items for a kind it does not edit", async () => {
        await open({ kind: "room", id: "pub" });
        expect(container.querySelector('nav [aria-current="page"]')?.textContent).toContain("Items");
    });
});
