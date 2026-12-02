// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { PUNLAND_URL } from "@/lib/game/play";
import { draftOf, exportBundle, fakeTab } from "./play-link";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { RoomEditor } from "@/components/room-editor/room-editor";
import type { Room } from "@/schemas/game-objects";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PUT_URL = "/api/projects/proj-1/game/objects/room/pub";
const pub: Room = {
    id: "pub", world: "street", model: "scene/pub", label: "PUB", place: { verb: "Inside", name: "The Three Crows" }, hint: "",
    start: { x: 250, y: 585 },
    walkable: [{ x: 60, y: 530 }, { x: 1240, y: 530 }, { x: 1240, y: 615 }, { x: 40, y: 615 }],
    hotspots: [],
};
const json = (body: unknown, status = 200) => ({ ok: status < 400, status, headers: new Headers(), json: async () => body });

describe("RoomEditor", () => {
    let root: Root;
    let container: HTMLDivElement;
    let puts: Room[];
    let snapshotFetches: string[];
    let rooms: Room[];
    let leaves: string[];

    beforeEach(() => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        puts = [];
        snapshotFetches = [];
        rooms = [pub];
        leaves = [];
        vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
            if (url === PUT_URL && init?.method === "PUT") {
                puts.push(JSON.parse(init.body as string));
                return json({ object: JSON.parse(init.body as string) });
            }
            if (url.endsWith("/game/export")) return json(exportBundle);
            if (url.includes("/snapshots")) {
                snapshotFetches.push(url);
                return json({ data: [{ id: "snap-1", width: 1280, height: 800 }], annotations: [] });
            }
            const kind = new URL(url, "http://x").searchParams.get("kind");
            if (kind === "room") return json({ objects: rooms.map((r) => ({ ...r, storyObjectId: "loc-pub" })) });
            if (kind === "character") return json({ objects: [{ id: "cop", name: "Beet cop", model: "character/cop" }] });
            if (kind === "object") return json({ objects: [{ id: "lamp", name: "Old lamp", model: "object/lamp" }] });
            if (kind) return json({ objects: [] });
            return json({ error: "unexpected" }, 500);
        }));
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    async function open() {
        await act(async () => root.render(<RoomEditor projectId="proj-1" roomId="pub" onLeave={(href) => leaves.push(href)} />));
        await act(async () => { await vi.advanceTimersByTimeAsync(10); });
        const svg = container.querySelector<SVGSVGElement>('[data-testid="room-canvas"]')!;
        svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1280, height: 640, x: 0, y: 0, right: 1280, bottom: 640, toJSON: () => ({}) });
    }

    async function drag(handle: string, x: number, y: number) {
        const g = container.querySelector(`[data-handle="${handle}"]`)!;
        await act(async () => { g.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 0, clientY: 0 })); });
        await act(async () => { g.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: x, clientY: y })); });
        await act(async () => { g.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: x, clientY: y })); });
    }

    it("plays the room in the game, saving it first", async () => {
        const tab = fakeTab();
        vi.stubGlobal("open", vi.fn(() => tab));
        await open();
        const play = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Play this room in the game"))!;
        await act(async () => { play.click(); });
        await act(async () => { await vi.waitFor(() => expect(tab.location.href).not.toBe("")); });
        expect(tab.location.href.startsWith(`${PUNLAND_URL}#draft=`)).toBe(true);
        expect((await draftOf(tab.location.href)).start).toEqual({ room: "pub" });
        expect(puts).toHaveLength(1);
    });

    it("draws the snapshot of the location Annie links the room to", async () => {
        await open();
        expect(snapshotFetches).toEqual(["/api/story-objects/loc-pub/snapshots"]);
        expect(container.querySelector('[data-testid="room-background"]')?.getAttribute("href")).toBe("/api/location-snapshots/snap-1/file");
        expect(container.querySelector('select[aria-label="Background location"]')).toBeNull();
    });

    it("saves the floor with a dragged corner, without the read-only link", async () => {
        await open();
        await drag("corner:1", 1200, 520);
        await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
        expect(puts).toHaveLength(1);
        expect(puts[0].walkable[1]).toEqual({ x: 1200, y: 520 });
        expect(puts[0]).not.toHaveProperty("storyObjectId");
    });

    it("shows an entity hotspot's name read-only, linked to its character, and keeps a node hotspot's editable", async () => {
        rooms = [{
            ...pub,
            hotspots: [
                { id: "cop", verb: "Talk to", target: { entity: "cop", at: { x: 600, y: 580 } }, walkTo: { x: 600, y: 590 }, interactions: [] },
                { id: "door", name: "Door", verb: "Go out", target: { node: "door" }, walkTo: { x: 1100, y: 590 }, interactions: [] },
            ],
        }];
        await open();
        const chip = (text: string) => [...container.querySelectorAll('[aria-label="Hotspots"] button')].find((b) => b.textContent === text)!;

        await act(async () => { (chip("Beet cop") as HTMLButtonElement).click(); });
        const name = container.querySelector('[data-testid="hotspot-entity-name"]');
        expect(name?.textContent).toBe("Beet cop");
        expect(name?.querySelector("a")?.getAttribute("href")).toBe("/project/proj-1/game?kind=character&id=cop");
        expect([...container.querySelectorAll('[data-testid="room-panel"] label')].some((l) => l.textContent?.startsWith("Name"))).toBe(false);

        await act(async () => { (chip("Door") as HTMLButtonElement).click(); });
        expect(container.querySelector('[data-testid="hotspot-entity-name"]')).toBeNull();
        const field = [...container.querySelectorAll('[data-testid="room-panel"] label')].find((l) => l.textContent?.startsWith("Name"));
        expect(field?.querySelector("input")?.value).toBe("Door");
    });

    it("leaves through the editor's own leave, sending a save still waiting to go", async () => {
        rooms = [{
            ...pub,
            hotspots: [{ id: "cop", verb: "Talk to", target: { entity: "cop", at: { x: 600, y: 580 } }, walkTo: { x: 600, y: 590 }, interactions: [] }],
        }];
        await open();
        await act(async () => { (container.querySelector('[aria-label="Hotspots"] button') as HTMLButtonElement).click(); });
        await drag("corner:1", 1200, 520);
        expect(puts).toHaveLength(0);

        const link = container.querySelector<HTMLAnchorElement>('[data-testid="hotspot-entity-name"] a')!;
        const click = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
        await act(async () => { link.dispatchEvent(click); });
        expect(click.defaultPrevented).toBe(true);
        expect(leaves).toEqual(["/project/proj-1/game?kind=character&id=cop"]);
        await act(async () => { await vi.advanceTimersByTimeAsync(10); });
        expect(puts).toHaveLength(1);
        expect(puts[0].walkable[1]).toEqual({ x: 1200, y: 520 });
    });

    it("offers props as well as characters for an entity hotspot", async () => {
        rooms = [{
            ...pub,
            hotspots: [{ id: "lamp", verb: "Look at", target: { entity: "lamp", at: { x: 600, y: 580 } }, walkTo: { x: 600, y: 590 }, interactions: [] }],
        }];
        await open();
        await act(async () => { (container.querySelector('[aria-label="Hotspots"] button') as HTMLButtonElement).click(); });
        expect(container.querySelector('[data-testid="hotspot-entity-name"]')?.textContent).toBe("Old lamp");
        const select = container.querySelector<HTMLSelectElement>('select[aria-label="Character or prop"]')!;
        expect(select.value).toBe("lamp");
        expect([...select.options].map((o) => o.textContent)).not.toContain("lamp (missing)");
    });

    it("marks a dent in the floor and does not save it", async () => {
        await open();
        await drag("corner:1", 640, 600);
        await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
        expect(puts).toHaveLength(0);
        expect(container.querySelector('[data-testid="room-problem"]')?.textContent).toContain("not convex");
        expect(container.querySelector('[data-testid="room-save-state"]')?.textContent).toContain("fix");
    });
});
