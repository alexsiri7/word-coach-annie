// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { DEV_SITE_ORIGIN } from "@/lib/dev-site";
import { exportBundle, fakeTab, startOf } from "./play-link";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { EditorLinkProvider } from "@/components/game-editor/editor-link";
import { RoomEditor } from "@/components/room-editor/room-editor";
import { HotspotFields, RoomFields, type Entities } from "@/components/room-editor/room-panel";
import { EMPTY_REFS } from "@/components/game-editor/rule-editor";
import type { Hotspot, Room } from "@/schemas/game-objects";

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

    beforeEach(() => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        puts = [];
        snapshotFetches = [];
        rooms = [pub];
        vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
            if (url === PUT_URL && init?.method === "PUT") {
                puts.push(JSON.parse(init.body as string));
                return json({ object: JSON.parse(init.body as string) });
            }
            if (url.endsWith("/game/export")) return json(exportBundle);
            if (url === "/api/location-snapshots/snap-1") {
                return json({ id: "snap-1", width: 1280, height: 800, things: [{ key: "board", name: "Board", description: "", kind: "scene", box: { x: 530, y: 161, w: 242, h: 157 } }] });
            }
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

    const render = () =>
        act(async () =>
            root.render(
                <EditorLinkProvider projectId="proj-1">
                    <RoomEditor projectId="proj-1" roomId="pub" />
                </EditorLinkProvider>,
            ),
        );

    async function open() {
        await render();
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
        expect(tab.location.href).toBe(`${DEV_SITE_ORIGIN}/#annie=proj-1&room=pub`);
        expect(startOf(tab.location.href)).toEqual({ room: "pub" });
        expect(puts).toHaveLength(1);
    });

    it("draws the snapshot of the location Annie links the room to", async () => {
        await open();
        expect(snapshotFetches).toEqual(["/api/story-objects/loc-pub/snapshots"]);
        expect(container.querySelector('[data-testid="room-background"]')?.getAttribute("href")).toBe("/api/location-snapshots/snap-1/file");
        expect(container.querySelector('select[aria-label="Background location"]')).toBeNull();
    });

    it("outlines a hotspot where the snapshot shows it, tied to its walk-to point, and selects it on a tap", async () => {
        pub.hotspots = [{ id: "board", name: "Board", verb: "Look at", target: { node: "board" }, walkTo: { x: 640, y: 560 }, interactions: [] }];
        try {
            await open();
            const outline = container.querySelector('[data-testid="hotspot-outline-board"]')!;
            expect([outline.getAttribute("x"), outline.getAttribute("y"), outline.getAttribute("width"), outline.getAttribute("height")]).toEqual(["530", "161", "242", "157"]);
            const tie = container.querySelector('[data-hotspot="board"] line')!;
            expect([tie.getAttribute("x1"), tie.getAttribute("y1"), tie.getAttribute("x2"), tie.getAttribute("y2")]).toEqual(["651", "318", "640", "560"]);
            await act(async () => { outline.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })); });
            expect(outline.getAttribute("stroke-dasharray")).toBeNull();
        } finally {
            pub.hotspots = [];
        }
    });

    it("saves the floor with a dragged corner, without the read-only link", async () => {
        await open();
        await drag("corner:1", 1200, 520);
        await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
        expect(puts).toHaveLength(1);
        expect(puts[0].walkable[1]).toEqual({ x: 1200, y: 520 });
        expect(puts[0]).not.toHaveProperty("storyObjectId");
    });

    /** The answers the next saves get, in order, before saves succeed again. */
    function answerSaves(...answers: unknown[]) {
        const ok = vi.mocked(fetch).getMockImplementation()!;
        vi.mocked(fetch).mockImplementation(async (url, init) => {
            const answer = await ok(url, init);
            return init?.method === "PUT" && answers.length ? (answers.shift() as Response) : answer;
        });
    }

    it("shows the stored room when a save was made from an older copy", async () => {
        await open();
        answerSaves(json({ error: "It changed since you loaded it", object: { ...pub, label: "STORED" } }, 409));
        await drag("corner:1", 1200, 520);
        await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
        expect([...container.querySelectorAll("input")].some((i) => i.value === "STORED")).toBe(true);
        expect(container.querySelector('[data-testid="room-save-state"]')?.textContent).toBe("Saved");
        expect(container.querySelector('[data-testid="room-problem"]')?.textContent).toBe("Not saved: It changed since you loaded it. The latest version is shown now: make your change again.");
    });

    it("sends a rate-limited save again after the wait the server asks for", async () => {
        await open();
        answerSaves({ ...json({ error: "Too many requests" }, 429), headers: new Headers({ "Retry-After": "1" }) });
        await drag("corner:1", 1200, 520);
        await act(async () => { await vi.advanceTimersByTimeAsync(850); });
        expect(puts).toHaveLength(1);
        await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
        expect(puts).toHaveLength(2);
        expect(container.querySelector('[data-testid="room-save-state"]')?.textContent).toBe("Saved");
    });

    const playButton = () => [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Play this room in the game"))!;

    it("says the room is not saved, and opens no game, when Play's save fails", async () => {
        const tab = { ...fakeTab(), close: vi.fn() };
        vi.stubGlobal("open", vi.fn(() => tab));
        await open();
        answerSaves(json({ error: "temporarily unavailable" }, 503));
        await drag("corner:1", 1200, 520);
        await act(async () => { playButton().click(); });
        await act(async () => { await vi.waitFor(() => expect(tab.close).toHaveBeenCalled()); });
        expect(container.textContent).toContain("the room is not saved: temporarily unavailable");
        expect(tab.location.href).toBe("");
    });

    it("plays the room when the autosave queued ahead of Play fails and Play's own save succeeds", async () => {
        const tab = fakeTab();
        vi.stubGlobal("open", vi.fn(() => tab));
        await open();
        let release!: () => void;
        const slow = new Promise<void>((done) => void (release = done));
        const ok = vi.mocked(fetch).getMockImplementation()!;
        let sent = 0;
        vi.mocked(fetch).mockImplementation(async (url, init) => {
            const answer = await ok(url, init);
            if (init?.method !== "PUT") return answer;
            sent++;
            if (sent === 1) await slow;
            return sent === 2 ? (json({ error: "temporarily unavailable" }, 503) as unknown as Response) : answer;
        });
        await drag("corner:1", 1200, 520);
        await act(async () => { await vi.advanceTimersByTimeAsync(850); });
        await drag("corner:1", 1190, 525);
        await act(async () => { await vi.advanceTimersByTimeAsync(850); });
        await act(async () => { playButton().click(); });
        await act(async () => { release(); });
        await act(async () => { await vi.waitFor(() => expect(tab.location.href).not.toBe("")); });
        expect(puts).toHaveLength(3);
        expect(puts[2]).toEqual(puts[1]);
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

    it("says an entity hotspot's name is still loading while the characters and props load", async () => {
        rooms = [{
            ...pub,
            hotspots: [{ id: "cop", verb: "Talk to", target: { entity: "cop", at: { x: 600, y: 580 } }, walkTo: { x: 600, y: 590 }, interactions: [] }],
        }];
        const ok = vi.mocked(fetch).getMockImplementation()!;
        vi.mocked(fetch).mockImplementation(async (url, init) =>
            String(url).includes("kind=object") ? new Promise<Response>(() => {}) : ok(url, init));
        await open();
        expect(container.querySelector('[data-testid="entities-status"]')?.textContent).toContain("Loading the characters and props");
        await act(async () => { (container.querySelector('[aria-label="Hotspots"] button') as HTMLButtonElement).click(); });
        expect(container.querySelector('[data-testid="hotspot-entity-name"]')?.textContent).toBe("cop");
        expect(container.querySelector('[data-testid="room-panel"]')?.textContent).toContain("Loading the character's or prop's name");
        const select = container.querySelector<HTMLSelectElement>('select[aria-label="Character or prop"]')!;
        expect(select.value).toBe("cop");
        expect([...select.options].map((o) => o.textContent)).not.toContain("cop (missing)");
    });

    it("keeps the rest of the room editable when the characters or props fail to load, and loads them again on Retry", async () => {
        rooms = [{
            ...pub,
            hotspots: [{ id: "cop", verb: "Talk to", target: { entity: "cop", at: { x: 600, y: 580 } }, walkTo: { x: 600, y: 590 }, interactions: [] }],
        }];
        const ok = vi.mocked(fetch).getMockImplementation()!;
        let failing = true;
        vi.mocked(fetch).mockImplementation(async (url, init) =>
            failing && String(url).includes("kind=object") ? (json({}, 429) as unknown as Response) : ok(url, init));
        await open();
        await drag("corner:1", 1200, 520);
        await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
        expect(puts.at(-1)?.walkable[1]).toEqual({ x: 1200, y: 520 });

        const alert = container.querySelector('[data-testid="entities-status"][role="alert"]')!;
        expect(alert.textContent).toContain("Could not load the game's props");
        await act(async () => { (container.querySelector('[aria-label="Hotspots"] button') as HTMLButtonElement).click(); });
        expect(container.querySelector('[data-testid="hotspot-entity-name"]')?.textContent).toBe("cop");
        expect(container.querySelector('[data-testid="room-panel"]')?.textContent).toContain("Its name could not be loaded");
        expect(container.textContent).not.toContain("no character or prop");
        expect(container.textContent).not.toContain("(missing)");

        failing = false;
        await act(async () => { [...alert.querySelectorAll("button")].find((b) => b.textContent === "Retry")!.click(); });
        await act(async () => { await vi.advanceTimersByTimeAsync(10); });
        expect(container.querySelector('[data-testid="hotspot-entity-name"]')?.textContent).toBe("Beet cop");
        expect(container.querySelector('[data-testid="entities-status"]')).toBeNull();
    });

    it("gives a node hotspot back its own name when it is switched to a character and back", async () => {
        rooms = [{
            ...pub,
            hotspots: [{ id: "door", name: "Shop door", verb: "Go out", target: { node: "door" }, walkTo: { x: 1100, y: 590 }, interactions: [] }],
        }];
        await open();
        await act(async () => { (container.querySelector('[aria-label="Hotspots"] button') as HTMLButtonElement).click(); });
        const kind = () => container.querySelector<HTMLSelectElement>('select[aria-label="Target kind"]')!;
        const pick = async (value: string) => {
            await act(async () => {
                kind().value = value;
                kind().dispatchEvent(new Event("change", { bubbles: true }));
            });
        };

        await pick("entity");
        expect(container.querySelector('[data-testid="hotspot-entity-name"]')?.textContent).toBe("Beet cop");
        await pick("node");
        const field = [...container.querySelectorAll('[data-testid="room-panel"] label')].find((l) => l.textContent?.startsWith("Name"));
        expect(field?.querySelector("input")?.value).toBe("Shop door");
        await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
        expect(puts.at(-1)?.hotspots[0]).toMatchObject({ name: "Shop door", target: { node: "door" } });
    });

    it("gives a node hotspot back its own name when its id is changed while it targets a character", async () => {
        rooms = [{
            ...pub,
            hotspots: [{ id: "door", name: "Shop door", verb: "Go out", target: { node: "door" }, walkTo: { x: 1100, y: 590 }, interactions: [] }],
        }];
        await open();
        await act(async () => { (container.querySelector('[aria-label="Hotspots"] button') as HTMLButtonElement).click(); });
        const kind = () => container.querySelector<HTMLSelectElement>('select[aria-label="Target kind"]')!;
        const pick = async (value: string) => {
            await act(async () => {
                kind().value = value;
                kind().dispatchEvent(new Event("change", { bubbles: true }));
            });
        };

        await pick("entity");
        const id = [...container.querySelectorAll('[data-testid="room-panel"] label')].find((l) => l.textContent?.startsWith("Id"))!.querySelector("input")!;
        await act(async () => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(id, "front-door");
            id.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => { id.dispatchEvent(new FocusEvent("focusout", { bubbles: true })); });
        await pick("node");
        const field = [...container.querySelectorAll('[data-testid="room-panel"] label')].find((l) => l.textContent?.startsWith("Name"));
        expect(field?.querySelector("input")?.value).toBe("Shop door");
        await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
        expect(puts.at(-1)?.hotspots[0]).toMatchObject({ id: "front-door", name: "Shop door" });
    });

    it("saves a floor with a dent", async () => {
        await open();
        await drag("corner:1", 640, 600);
        await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
        expect(puts).toHaveLength(1);
        expect(puts[0].walkable[1]).toEqual({ x: 640, y: 600 });
    });

    it("marks a floor whose edges cross and does not save it", async () => {
        await open();
        await drag("corner:1", 640, 630);
        await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
        expect(puts).toHaveLength(0);
        expect(container.querySelector('[data-testid="room-problem"]')?.textContent).toContain("cross");
        expect(container.querySelector('[data-testid="room-save-state"]')?.textContent).toContain("fix");
    });

    it("shows the room's opening cutscene and the exits of other rooms that lead into it, linked (issue 1819)", async () => {
        const street: Room = {
            ...pub, id: "street", label: "STREET", hotspots: [
                { id: "pub-door", name: "Pub door", verb: "Go in", target: { node: "pub-door" }, walkTo: { x: 600, y: 590 }, interactions: [{ verb: "go", effects: [{ goTo: "pub" }] }] },
                { id: "bin", name: "Bin", verb: "Look at", target: { node: "bin" }, walkTo: { x: 300, y: 590 }, interactions: [{ verb: "look", effects: [{ say: "A bin." }] }] },
            ],
        };
        rooms = [{ ...pub, onStart: [{ when: [{ flag: "met" }], effects: [{ say: "Back again." }] }, { effects: [{ say: "Hello." }] }] }, street];
        await open();
        const overview = container.querySelector('[data-testid="room-overview"]')!;
        const links = [...overview.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")]);
        expect(links).toEqual([
            ["Edit in Cutscenes", "/project/proj-1/cutscenes?owner=room%3Apub"],
            ["Reaction 1: when flag met", "/project/proj-1/cutscenes?owner=room%3Apub&scene=0"],
            ["Reaction 2: when always", "/project/proj-1/cutscenes?owner=room%3Apub&scene=1"],
            ["STREET", "/project/proj-1/rooms/street"],
        ]);
        expect(overview.textContent).toContain("hotspot pub-door");
        expect(overview.textContent).not.toContain("bin");
    });
});

describe("HotspotFields' character or prop picker", () => {
    const cop: Hotspot = { id: "cop", verb: "Talk to", target: { entity: "cop", at: { x: 600, y: 580 } }, walkTo: { x: 600, y: 590 }, interactions: [] };
    const lampOnly: Entities = { state: "loaded", byId: new Map([["lamp", { kind: "object", name: "Old lamp" }]]) };
    const fields = (hotspot: Hotspot, entities: Entities, interact: (container: HTMLDivElement) => void) => {
        const container = document.createElement("div");
        const root = createRoot(container);
        const changes: Hotspot[] = [];
        act(() => root.render(
            <EditorLinkProvider projectId="proj-1">
                <HotspotFields hotspot={hotspot} room={{ ...pub, hotspots: [hotspot] }} refs={EMPTY_REFS} entities={entities} onChange={(h) => changes.push(h)} onRename={() => {}} onDelete={() => {}} />
            </EditorLinkProvider>,
        ));
        act(() => interact(container));
        act(() => root.unmount());
        return changes;
    };
    const options = (hotspot: Hotspot, entities: Entities) => {
        let result: (string | null)[] = [];
        fields(hotspot, entities, (container) => {
            result = [...container.querySelector<HTMLSelectElement>('select[aria-label="Character or prop"]')!.options].map((o) => o.textContent);
        });
        return result;
    };

    it("offers a loaded character even before the game's other references load", () => {
        expect(options(cop, { state: "loaded", byId: new Map([["cop", { kind: "character", name: "Beet cop" }]]) })).toEqual(["Beet cop \u2014 cop"]);
    });

    it("marks a character or prop the loaded game lacks as missing", () => {
        expect(options(cop, lampOnly)).toContain("cop (missing)");
    });

    it("switches a node hotspot to a loaded prop when the game has no characters", () => {
        const door: Hotspot = { id: "door", name: "Door", verb: "Go out", target: { node: "door" }, walkTo: { x: 600, y: 590 }, interactions: [] };
        const changes = fields(door, lampOnly, (container) => {
            const kind = container.querySelector<HTMLSelectElement>('select[aria-label="Target kind"]')!;
            kind.value = "entity";
            kind.dispatchEvent(new Event("change", { bubbles: true }));
        });
        expect(changes).toHaveLength(1);
        expect(changes[0].target).toMatchObject({ entity: "lamp" });
    });
});

// Punland's "Characters walk their rounds" (schema 1.9): a character's patrol is edited on its hotspot.
describe("HotspotFields' rounds", () => {
    const copRef: Entities = { state: "loaded", byId: new Map([["cop", { kind: "character", name: "Beet cop" }], ["lamp", { kind: "object", name: "Old lamp" }]]) };
    const cop: Hotspot = { id: "cop", verb: "Talk to", target: { entity: "cop", at: { x: 2.6, z: -1.3 } }, walkTo: { x: 1.9, z: -0.5 }, interactions: [] };
    const fields = (hotspot: Hotspot, interact: (container: HTMLDivElement) => void) => {
        const container = document.createElement("div");
        const root = createRoot(container);
        const changes: Hotspot[] = [];
        act(() => root.render(
            <EditorLinkProvider projectId="proj-1">
                <HotspotFields hotspot={hotspot} room={{ ...pub, hotspots: [hotspot] }} refs={EMPTY_REFS} entities={copRef} onChange={(h) => changes.push(h)} onRename={() => {}} onDelete={() => {}} />
            </EditorLinkProvider>,
        ));
        act(() => interact(container));
        act(() => root.unmount());
        return changes;
    };
    const button = (container: HTMLElement, name: RegExp) => [...container.querySelectorAll("button")].find((b) => name.test(b.textContent ?? "") || name.test(b.getAttribute("aria-label") ?? ""))!;

    it("adds a first point to a character's rounds where it stands", () => {
        const changes = fields(cop, (c) => button(c, /add a point to its rounds/i).click());
        expect(changes.at(-1)!.target).toEqual({ entity: "cop", at: { x: 2.6, z: -1.3 }, patrol: { path: [{ x: 2.6, z: -1.3 }] } });
    });

    it("sets what it busies itself with at each point, and removing the last point stands it still", () => {
        const walking: Hotspot = { ...cop, target: { entity: "cop", at: { x: 2.6, z: -1.3 }, patrol: { path: [{ x: 0, z: -1 }] } } };
        const busy = fields(walking, (c) => {
            const select = c.querySelector<HTMLSelectElement>('select[aria-label="Busy at each point with"]')!;
            select.value = "use";
            select.dispatchEvent(new Event("change", { bubbles: true }));
        });
        expect(busy.at(-1)!.target).toMatchObject({ patrol: { path: [{ x: 0, z: -1 }], clip: "use" } });
        const still = fields(walking, (c) => button(c, /remove point 1/i).click());
        expect(still.at(-1)!.target).toEqual({ entity: "cop", at: { x: 2.6, z: -1.3 } });
    });

    // Punland #412: each point of the rounds can be a stop with its own clip and a prop carried.
    it("makes a point a stop that picks up a prop with its own clip, and a bare point again", () => {
        const walking: Hotspot = { ...cop, target: { entity: "cop", at: { x: 2.6, z: -1.3 }, patrol: { path: [{ x: 0, z: -1 }] } } };
        const pick = (label: string, value: string) => (c: HTMLDivElement) => {
            const select = c.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
            select.value = value;
            select.dispatchEvent(new Event("change", { bubbles: true }));
        };
        const container = document.createElement("div");
        const root = createRoot(container);
        const changes: Hotspot[] = [];
        act(() => root.render(
            <EditorLinkProvider projectId="proj-1">
                <HotspotFields hotspot={walking} room={{ ...pub, hotspots: [walking] }} refs={{ ...EMPTY_REFS, objects: ["plate"] }} entities={copRef} onChange={(h) => changes.push(h)} onRename={() => {}} onDelete={() => {}} />
            </EditorLinkProvider>,
        ));
        act(() => pick("Point 1: carries", "hold")(container));
        act(() => root.unmount());
        expect(changes.at(-1)!.target).toMatchObject({ patrol: { path: [{ at: { x: 0, z: -1 }, hold: "plate" }] } });

        const stop: Hotspot = { ...cop, target: { entity: "cop", at: { x: 2.6, z: -1.3 }, patrol: { path: [{ at: { x: 0, z: -1 }, clip: "pickup" }] } } };
        const away = fields(stop, pick("Point 1: carries", "putAway"));
        expect(away.at(-1)!.target).toMatchObject({ patrol: { path: [{ at: { x: 0, z: -1 }, clip: "pickup", putAway: true }] } });
        const bare = fields(stop, pick("Point 1: busy with", ""));
        expect(bare.at(-1)!.target).toMatchObject({ patrol: { path: [{ x: 0, z: -1 }] } });
    });

    // Punland #514/#515/#516 (schema 1.38–1.40): stop gestures and faces, seats, doors.
    it("gives a stop a gesture and where it faces, or a seat in place of a clip", () => {
        const pick = (label: string, value: string) => (c: HTMLDivElement) => {
            const select = c.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
            select.value = value;
            select.dispatchEvent(new Event("change", { bubbles: true }));
        };
        const walking: Hotspot = { ...cop, target: { entity: "cop", at: { x: 2.6, z: -1.3 }, patrol: { path: [{ x: 0, z: -1 }] } } };
        expect(fields(walking, pick("Point 1: busy with", "wave")).at(-1)!.target).toMatchObject({ patrol: { path: [{ at: { x: 0, z: -1 }, clip: "wave" }] } });
        expect(fields(walking, pick("Point 1: faces", "camera")).at(-1)!.target).toMatchObject({ patrol: { path: [{ at: { x: 0, z: -1 }, faces: "camera" }] } });
        const waving: Hotspot = { ...cop, target: { entity: "cop", at: { x: 2.6, z: -1.3 }, patrol: { path: [{ at: { x: 0, z: -1 }, clip: "wave" }] } } };
        expect(fields(waving, pick("Point 1: busy with", "sit")).at(-1)!.target).toMatchObject({ patrol: { path: [{ at: { x: 0, z: -1 }, seat: "" }] } });
        expect(fields(walking, pick("Busy at each point with", "lean")).at(-1)!.target).toMatchObject({ patrol: { clip: "lean" } });
    });

    it("seats a character, drops the seat for a pose other than sitting, and has it come and go by a door of the room", () => {
        const door: Hotspot = { id: "front", name: "Front door", verb: "Go in", target: { node: "front" }, walkTo: { x: 1, z: -1 }, door: true, interactions: [] };
        const render = (hotspot: Hotspot, interact: (c: HTMLDivElement) => void) => {
            const container = document.createElement("div");
            const root = createRoot(container);
            const changes: Hotspot[] = [];
            act(() => root.render(
                <EditorLinkProvider projectId="proj-1">
                    <HotspotFields hotspot={hotspot} room={{ ...pub, hotspots: [door, hotspot] }} refs={EMPTY_REFS} entities={copRef} onChange={(h) => changes.push(h)} onRename={() => {}} onDelete={() => {}} />
                </EditorLinkProvider>,
            ));
            act(() => interact(container));
            act(() => root.unmount());
            return changes;
        };
        const choose = (label: string, value: string) => (c: HTMLDivElement) => {
            const select = c.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
            select.value = value;
            select.dispatchEvent(new Event("change", { bubbles: true }));
        };
        const seated: Hotspot = { ...cop, target: { entity: "cop", at: { x: 2.6, z: -1.3 }, pose: "sit", seat: "stool" } };
        expect(render(seated, choose("Rests", "lean")).at(-1)!.target).toEqual({ entity: "cop", at: { x: 2.6, z: -1.3 }, pose: "lean" });
        expect(render(cop, choose("Comes in by", "front")).at(-1)!.target).toEqual({ entity: "cop", at: { x: 2.6, z: -1.3 }, via: "front" });
        const doorChanges = render(door, (c) => c.querySelector<HTMLInputElement>('input[aria-label="A door that opens"]')!.click());
        expect(doorChanges.at(-1)).not.toHaveProperty("door");
    });

    // Punland #452: a character faces a point while idle, such as a crowd watching a stage.
    it("faces a character towards a point, and back to the camera", () => {
        const choose = (value: string) => (c: HTMLDivElement) => {
            const select = c.querySelector<HTMLSelectElement>('select[aria-label="Faces"]')!;
            select.value = value;
            select.dispatchEvent(new Event("change", { bubbles: true }));
        };
        const turned = fields(cop, choose("point"));
        expect(turned.at(-1)!.target).toMatchObject({ entity: "cop", faces: { x: expect.any(Number) } });
        const watching: Hotspot = { ...cop, target: { entity: "cop", at: { x: 2.6, z: -1.3 }, faces: { x: -0.1, z: -2.8 } } };
        const moved = fields(watching, (c) => {
            const input = c.querySelector<HTMLInputElement>('input[aria-label="Looks at x"]')!;
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "0.5");
            input.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(moved.at(-1)!.target).toEqual({ entity: "cop", at: { x: 2.6, z: -1.3 }, faces: { x: 0.5, z: -2.8 } });
        expect(fields(watching, choose("camera")).at(-1)!.target).toEqual({ entity: "cop", at: { x: 2.6, z: -1.3 } });
    });

    it("seats a character, and stands it again", () => {
        const seated = fields(cop, (c) => {
            const select = c.querySelector<HTMLSelectElement>('select[aria-label="Rests"]')!;
            select.value = "sit";
            select.dispatchEvent(new Event("change", { bubbles: true }));
        });
        expect(seated.at(-1)!.target).toEqual({ entity: "cop", at: { x: 2.6, z: -1.3 }, pose: "sit" });
        const sitting: Hotspot = { ...cop, target: { entity: "cop", at: { x: 2.6, z: -1.3 }, pose: "sit" } };
        const standing = fields(sitting, (c) => {
            const select = c.querySelector<HTMLSelectElement>('select[aria-label="Rests"]')!;
            select.value = "";
            select.dispatchEvent(new Event("change", { bubbles: true }));
        });
        expect(standing.at(-1)!.target).toEqual({ entity: "cop", at: { x: 2.6, z: -1.3 } });
    });

    it("offers no rounds for a prop", () => {
        const lamp: Hotspot = { ...cop, id: "lamp", target: { entity: "lamp", at: { x: 1, z: -1 } } };
        let found = true;
        fields(lamp, (c) => (found = c.querySelector('[aria-label="Rounds"]') !== null));
        expect(found).toBe(false);
    });
});

// Punland's ranking boards (schema 1.26): a hotspot can show a ranking's top places when looked at.
describe("HotspotFields' ranking board", () => {
    const chart: Hotspot = { id: "chart", name: "Chart", verb: "Look at", target: { node: "chart" }, walkTo: { x: 0, z: -0.5 }, interactions: [] };
    const fields = (hotspot: Hotspot, interact: (container: HTMLDivElement) => void) => {
        const container = document.createElement("div");
        const root = createRoot(container);
        const changes: Hotspot[] = [];
        act(() => root.render(
            <EditorLinkProvider projectId="proj-1">
                <HotspotFields hotspot={hotspot} room={{ ...pub, hotspots: [hotspot] }} refs={{ ...EMPTY_REFS, rankings: ["charts"] }} entities={{ state: "loaded", byId: new Map() }} onChange={(h) => changes.push(h)} onRename={() => {}} onDelete={() => {}} />
            </EditorLinkProvider>,
        ));
        act(() => interact(container));
        act(() => root.unmount());
        return changes;
    };
    const pick = (c: HTMLElement, label: string, value: string) => {
        const select = c.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
        select.value = value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
    };
    const type = (c: HTMLElement, label: string, value: string) => {
        const input = c.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
    };

    it("shows a ranking, with how many places only once it shows one", () => {
        let sizeShown = true;
        expect(fields(chart, (c) => { sizeShown = c.querySelector('input[aria-label="Places shown"]') !== null; pick(c, "Board", "charts"); }).at(-1)).toEqual({ ...chart, board: "charts" });
        expect(sizeShown).toBe(false);
        expect(fields({ ...chart, board: "charts" }, (c) => type(c, "Places shown", "5")).at(-1)).toEqual({ ...chart, board: "charts", size: 5 });
        expect(fields({ ...chart, board: "charts", size: 5 }, (c) => type(c, "Places shown", "10")).at(-1)).toEqual({ ...chart, board: "charts" });
    });

    it("drops the size with the board", () => {
        expect(fields({ ...chart, board: "charts", size: 5 }, (c) => pick(c, "Board", "")).at(-1)).toEqual(chart);
    });
});

// Punland #588 (schema 1.45): patrol stop putDown, pickUp and propState fields.
describe("HotspotFields' patrol prop actions (schema 1.45)", () => {
    const waiter: Hotspot = {
        id: "waiter", verb: "Talk to", walkTo: { x: 0, z: -0.5 }, interactions: [],
        target: { entity: "waiter", at: { x: 0, z: -1 }, patrol: { path: [{ x: 1, z: -1 }] } },
    };
    const renderWaiter = (hotspot: Hotspot, interact: (container: HTMLDivElement) => void) => {
        const container = document.createElement("div");
        const root = createRoot(container);
        const changes: Hotspot[] = [];
        act(() => root.render(
            <EditorLinkProvider projectId="proj-1">
                <HotspotFields hotspot={hotspot} room={{ ...pub, hotspots: [hotspot] }} refs={{ ...EMPTY_REFS, objects: ["pint"] }} entities={{ state: "loaded", byId: new Map([["waiter", { kind: "character", name: "Waiter" }]]) }} onChange={(h) => changes.push(h)} onRename={() => {}} onDelete={() => {}} />
            </EditorLinkProvider>,
        ));
        act(() => interact(container));
        act(() => root.unmount());
        return changes;
    };
    const pick = (c: HTMLElement, label: string, value: string) => {
        const select = c.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
        select.value = value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
    };
    const type = (c: HTMLElement, label: string, value: string) => {
        const input = c.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
    };

    it("edits putDown, pickUp and propState on a patrol stop", () => {
        const putDownChanges = renderWaiter(waiter, (c) => pick(c, "Point 1: carries", "putDown"));
        expect(putDownChanges.at(-1)).toMatchObject({ target: { patrol: { path: [{ at: { x: 1, z: -1 }, putDown: { object: "pint", at: "" } }] } } });

        const withPutDown: Hotspot = {
            ...waiter,
            target: { entity: "waiter", at: { x: 0, z: -1 }, patrol: { path: [{ at: { x: 1, z: -1 }, putDown: { object: "pint", at: "table-1" } }] } },
        };
        const becomesChanges = renderWaiter(withPutDown, (c) => type(c, "Point 1 putDown: becomes", "empty"));
        expect(becomesChanges.at(-1)).toMatchObject({
            target: { patrol: { path: [{ at: { x: 1, z: -1 }, putDown: { object: "pint", at: "table-1", becomes: "empty", afterMs: 30000 } }] } },
        });

        const pickUpChanges = renderWaiter(waiter, (c) => pick(c, "Point 1: carries", "pickUp"));
        expect(pickUpChanges.at(-1)).toMatchObject({ target: { patrol: { path: [{ at: { x: 1, z: -1 }, pickUp: "" }] } } });

        const stateChanges = renderWaiter(waiter, (c) => c.querySelector<HTMLInputElement>('input[aria-label="Point 1: changes prop state"]')!.click());
        expect(stateChanges.at(-1)).toMatchObject({ target: { patrol: { path: [{ at: { x: 1, z: -1 }, propState: { state: "empty", at: "" } }] } } });
    });
});

// Punland schemas 1.56-1.60: Room.props presentWhen + place dropdown, seatGroups, seated clip,
// seat pools, visit.with, table service (serves / orders), Patrol.once, pools, hold.state, heldState, queue, counterpart.
describe("RoomFields and HotspotFields for schemas 1.56-1.60", () => {
    const refs = { ...EMPTY_REFS, flags: ["evening"], objects: ["pint", "tray"], characters: ["barmaid", "regular", "pal"] };
    const entities: Entities = {
        state: "loaded",
        byId: new Map([
            ["barmaid", { kind: "character", name: "Barmaid" }],
            ["regular", { kind: "character", name: "Regular" }],
            ["pal", { kind: "character", name: "Pal" }],
        ]),
    };
    const pick = (c: HTMLElement, label: string, value: string) => {
        const select = c.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
        select.value = value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
    };
    const type = (c: HTMLElement, label: string, value: string) => {
        const input = c.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const button = (c: HTMLElement, name: RegExp) =>
        [...c.querySelectorAll("button")].find((b) => name.test(b.textContent ?? "") || name.test(b.getAttribute("aria-label") ?? ""))!;

    it("edits Room.props with place datalist and presentWhen, plus Room.seatGroups", () => {
        const renderRoom = (room: Room, interact: (c: HTMLDivElement) => void) => {
            const container = document.createElement("div");
            const root = createRoot(container);
            const changes: Room[] = [];
            act(() =>
                root.render(
                    <EditorLinkProvider projectId="proj-1">
                        <RoomFields room={room} refs={refs} sceneModels={["scene/pub"]} onChange={(r) => changes.push(r)} />
                    </EditorLinkProvider>,
                ),
            );
            act(() => interact(container));
            act(() => root.unmount());
            return changes;
        };

        const withProp: Room = { ...pub, props: [{ object: "pint", at: "bar-1" }] };
        let datalistOptions: string[] = [];
        const condChanges = renderRoom(withProp, (c) => {
            datalistOptions = [...c.querySelectorAll("datalist option")].map((o) => o.getAttribute("value") ?? "");
            const addCond = [...c.querySelectorAll("button")].find((b) => /add condition/i.test(b.textContent ?? ""))!;
            addCond.click();
        });
        expect(datalistOptions).toContain("bar-1");
        expect(condChanges.at(-1)?.props?.[0].presentWhen).toHaveLength(1);

        const groupAdded = renderRoom(pub, (c) => button(c, /add seat group/i).click());
        expect(groupAdded.at(-1)?.seatGroups).toEqual([[]]);

        const groupEdited = renderRoom({ ...pub, seatGroups: [[]] }, (c) => type(c, "Seat group 1", "stool-1, stool-2"));
        expect(groupEdited.at(-1)?.seatGroups).toEqual([["stool-1", "stool-2"]]);
    });

    it("edits seats pool, seated clip, visit.with, customer orders, and server serves on HotspotFields", () => {
        const door: Hotspot = { id: "front", name: "Front", verb: "Go", target: { node: "front" }, walkTo: { x: 0, z: -1 }, door: true, interactions: [] };
        const palSpot: Hotspot = { id: "pal", verb: "Talk", target: { entity: "pal", at: { x: 1, z: -1 } }, walkTo: { x: 1, z: -1 }, interactions: [] };
        const regular: Hotspot = {
            id: "regular", verb: "Talk", walkTo: { x: 0, z: -1 }, interactions: [],
            target: { entity: "regular", at: { x: 0, z: -1 }, seat: "stool-1" },
        };
        const renderHotspot = (hotspot: Hotspot, interact: (c: HTMLDivElement) => void) => {
            const container = document.createElement("div");
            const root = createRoot(container);
            const changes: Hotspot[] = [];
            act(() =>
                root.render(
                    <EditorLinkProvider projectId="proj-1">
                        <HotspotFields
                            hotspot={hotspot}
                            room={{ ...pub, props: [{ object: "pint", at: "hatch" }], hotspots: [door, palSpot, hotspot] }}
                            refs={refs}
                            entities={entities}
                            onChange={(h) => changes.push(h)}
                            onRename={() => {}}
                            onDelete={() => {}}
                        />
                    </EditorLinkProvider>,
                ),
            );
            act(() => interact(container));
            act(() => root.unmount());
            return changes;
        };

        // Seated clip & seat pool toggle.
        expect(renderHotspot(regular, (c) => pick(c, "Seated clip", "drink")).at(-1)?.target).toMatchObject({ seat: "stool-1", clip: "drink" });
        expect(renderHotspot(regular, (c) => button(c, /use pool/i).click()).at(-1)?.target).toMatchObject({ seats: ["stool-1"] });

        // Customer orders + place + consumeMs.
        expect(renderHotspot(regular, (c) => type(c, "Customer orders", "pint")).at(-1)?.target).toMatchObject({ orders: ["pint"] });
        const ordered: Hotspot = { ...regular, target: { ...regular.target, orders: ["pint"] } };
        expect(renderHotspot(ordered, (c) => type(c, "Customer consumeMs", "15000")).at(-1)?.target).toMatchObject({ orders: ["pint"], consumeMs: 15000 });

        // Visit toggle & visit.with companion.
        const visited = renderHotspot(regular, (c) => c.querySelector<HTMLInputElement>('input[aria-label="Comes and goes (visit)"]')!.click());
        expect(visited.at(-1)?.target).toMatchObject({ visit: { via: "front" } });
        const withVisit: Hotspot = { ...regular, target: { ...regular.target, visit: { via: "front" } } };
        expect(renderHotspot(withVisit, (c) => button(c, /add companion/i).click()).at(-1)?.target).toMatchObject({ visit: { via: "front", with: ["pal"] } });

        // Server serves toggle replaces rounds.
        const barmaid: Hotspot = { id: "barmaid", verb: "Talk", walkTo: { x: 0, z: -1 }, interactions: [], target: { entity: "barmaid", at: { x: 0, z: -1 } } };
        const serving = renderHotspot(barmaid, (c) => c.querySelector<HTMLInputElement>('input[aria-label="Serves tables or bar"]')!.click());
        expect(serving.at(-1)?.target).toMatchObject({ serves: { from: "hatch", tables: ["table-1"] } });
    });

    it("edits Patrol.once, stop pools, hold.state, heldState, pauseMs, queue and counterpart", () => {
        const shopper: Hotspot = {
            id: "regular", verb: "Talk", walkTo: { x: 0, z: -1 }, interactions: [],
            target: {
                entity: "regular",
                at: { x: 0, z: -1 },
                patrol: { path: [{ at: { x: 1, z: -1 }, hold: "pint" }] },
            },
        };
        const renderShopper = (hotspot: Hotspot, interact: (c: HTMLDivElement) => void) => {
            const container = document.createElement("div");
            const root = createRoot(container);
            const changes: Hotspot[] = [];
            act(() =>
                root.render(
                    <EditorLinkProvider projectId="proj-1">
                        <HotspotFields
                            hotspot={hotspot}
                            room={{ ...pub, hotspots: [hotspot] }}
                            refs={refs}
                            entities={entities}
                            onChange={(h) => changes.push(h)}
                            onRename={() => {}}
                            onDelete={() => {}}
                        />
                    </EditorLinkProvider>,
                ),
            );
            act(() => interact(container));
            act(() => root.unmount());
            return changes;
        };

        expect(renderShopper(shopper, (c) => c.querySelector<HTMLInputElement>('input[aria-label="One-shot errand"]')!.click()).at(-1)?.target).toMatchObject({ patrol: { once: true } });
        expect(renderShopper(shopper, (c) => type(c, "Point 1: hold state", "full")).at(-1)?.target).toMatchObject({
            patrol: { path: [{ at: { x: 1, z: -1 }, hold: { object: "pint", state: "full" } }] },
        });
        expect(renderShopper(shopper, (c) => type(c, "Point 1: heldState", "next")).at(-1)?.target).toMatchObject({
            patrol: { path: [{ at: { x: 1, z: -1 }, hold: "pint", heldState: "next" }] },
        });
        expect(renderShopper(shopper, (c) => type(c, "Point 1: pause ms", "1200")).at(-1)?.target).toMatchObject({
            patrol: { path: [{ at: { x: 1, z: -1 }, hold: "pint", pauseMs: 1200 }] },
        });
        expect(renderShopper(shopper, (c) => c.querySelector<HTMLInputElement>('input[aria-label="Point 1: queue"]')!.click()).at(-1)?.target).toMatchObject({
            patrol: { path: [{ at: { x: 1, z: -1 }, hold: "pint", queue: true }] },
        });
        expect(renderShopper(shopper, (c) => pick(c, "Point 1: counterpart character", "barmaid")).at(-1)?.target).toMatchObject({
            patrol: { path: [{ at: { x: 1, z: -1 }, hold: "pint", counterpart: { character: "barmaid", clip: "take" } }] },
        });
        expect(renderShopper(shopper, (c) => button(c, /add stop pool/i).click()).at(-1)?.target).toMatchObject({
            patrol: { path: [{ at: { x: 1, z: -1 }, hold: "pint" }, { pick: 1, from: [{ x: 1, z: -1 }] }] },
        });
    });
});
