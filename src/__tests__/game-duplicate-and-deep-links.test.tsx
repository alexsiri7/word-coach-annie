// @vitest-environment jsdom
// Easier changes (issue 1822): duplicating an object, a hotspot or a cutscene scene, and a lint
// finding's link opening the exact field it names.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { EditorLinkProvider } from "@/components/game-editor/editor-link";
import { GameObjectsEditor } from "@/components/game-editor/game-objects-editor";
import { CutsceneEditor } from "@/components/game-editor/cutscene-editor";
import { RoomEditor } from "@/components/room-editor/room-editor";
import { findField } from "@/components/game-editor/field-focus";
import { copyId, duplicateAt, duplicateHotspot, duplicateObject } from "@/lib/game/duplicate";
import { fieldListId, fieldPrefixes } from "@/lib/game/field-path";
import { findingHref } from "@/lib/game/editor-href";
import type { Act, Room } from "@/schemas/game-objects";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, headers: new Headers(), json: async () => body });

const pub: Room = {
    id: "pub", world: "street", model: "scene/pub", label: "PUB", place: { verb: "Inside", name: "The Three Crows" }, hint: "",
    start: { x: 250, y: 585 },
    walkable: [{ x: 60, y: 530 }, { x: 1240, y: 530 }, { x: 1240, y: 615 }, { x: 40, y: 615 }],
    hotspots: [
        { id: "door", name: "Door", verb: "Go out", target: { node: "door" }, walkTo: { x: 300, y: 580 }, interactions: [{ verb: "go", effects: [{ goTo: "street" }] }] },
        { id: "bar", name: "Bar", verb: "Look at", target: { node: "bar" }, walkTo: { x: 600, y: 580 }, interactions: [{ verb: "look", effects: [{ say: "Sticky." }] }] },
    ],
};

describe("copies", () => {
    it("names a copy after its original, with the first number free", () => {
        expect(copyId("map", () => false)).toBe("map-copy");
        const taken = new Set(["map-copy", "map-copy-2"]);
        expect(copyId("map", (id) => taken.has(id))).toBe("map-copy-3");
    });

    it("copies an object under a fresh id, leaving the original as it was", () => {
        const item = { id: "map", name: "Map", noUse: "No.", uses: [{ item: "guitar", effects: [{ say: "Hm." }] }] };
        const copy = duplicateObject("item", item, [item, { id: "map-copy" }]);
        expect(copy).toEqual({ ...item, id: "map-copy-2" });
        copy.uses[0].effects.push({ say: "changed" });
        expect(item.uses[0].effects).toHaveLength(1);
    });

    it("gives an act's goals ids no act uses, and points the copy's own rules at the copies", () => {
        const act1: Act = {
            id: "1", name: "Act 1",
            goals: [
                { id: "song", name: "A song", opens: ["gig"], goals: [{ id: "lyrics", name: "Lyrics" }] },
                { id: "gig", name: "A gig", onReach: [{ when: [{ goal: "song" }], effects: [{ reachGoal: "lyrics" }, { reachGoal: "elsewhere" }] }] },
            ],
            startWith: [{ goal: "song" }],
        };
        const act2: Act = { id: "2", name: "Act 2", goals: [{ id: "gig-copy", name: "Taken" }] };
        const copy = duplicateObject("act", act1, [act1, act2], [act1, act2]);
        expect(copy.id).toBe("1-copy");
        expect(copy.goals.map((g) => g.id)).toEqual(["song-copy", "gig-copy-2"]);
        expect(copy.goals[0].goals?.[0].id).toBe("lyrics-copy");
        expect(copy.goals[0].opens).toEqual(["gig-copy-2"]);
        expect(copy.goals[1].onReach).toEqual([{ when: [{ goal: "song-copy" }], effects: [{ reachGoal: "lyrics-copy" }, { reachGoal: "elsewhere" }] }]);
        expect(copy.startWith).toEqual([{ goal: "song-copy" }]);
        expect(act1.goals[0].id).toBe("song");
    });

    it("puts a hotspot's copy right after it, under an id the room does not use", () => {
        const copied = duplicateHotspot(pub, "door")!;
        expect(copied.hotspot).toEqual({ ...pub.hotspots[0], id: "door-copy" });
        expect(copied.room.hotspots.map((h) => h.id)).toEqual(["door", "door-copy", "bar"]);
        expect(duplicateHotspot(copied.room, "door")!.hotspot.id).toBe("door-copy-2");
        expect(duplicateHotspot(pub, "nowhere")).toBeNull();
    });

    it("puts a scene's copy right after it", () => {
        const scenes = [{ effects: [{ say: "One" }] }, { effects: [{ say: "Two" }] }];
        expect(duplicateAt(scenes, 0)).toEqual([scenes[0], scenes[0], scenes[1]]);
        expect(duplicateAt(scenes, 0)[1]).not.toBe(scenes[0]);
    });
});

describe("a finding's field", () => {
    it("reads the paths above a field, keeping a hotspot's id whole", () => {
        expect(fieldPrefixes("hotspots[door.1].interactions[0].effects[0].goTo")).toEqual([
            "hotspots[door.1].interactions[0].effects[0].goTo",
            "hotspots[door.1].interactions[0].effects[0]",
            "hotspots[door.1].interactions[0].effects",
            "hotspots[door.1].interactions[0]",
            "hotspots[door.1].interactions",
            "hotspots[door.1]",
            "hotspots",
        ]);
        expect(fieldPrefixes("")).toEqual([]);
        expect(fieldListId("hotspots[door.1].name", "hotspots")).toBe("door.1");
        expect(fieldListId("onStart[0]", "hotspots")).toBeNull();
    });

    it("links to the editor with the field, for the editors that open one", () => {
        expect(findingHref("p", { object: { kind: "room", id: "pub" }, field: "hotspots[door].walkTo" })).toBe("/project/p/rooms/pub?field=hotspots%5Bdoor%5D.walkTo");
        expect(findingHref("p", { object: { kind: "item", id: "map" }, field: "uses[0].item" })).toBe("/project/p/game?kind=item&id=map&field=uses%5B0%5D.item");
        expect(findingHref("p", { object: { kind: "item", id: "map" }, field: "" })).toBe("/project/p/game?kind=item&id=map");
        expect(findingHref("p", { object: { kind: "conversation", id: "talk" }, field: "nodes[a].next" })).toBe("/project/p/conversations/talk");
    });

    it("finds the most precise part marked for a field", () => {
        const root = document.createElement("div");
        root.innerHTML = '<div data-field="uses"><div data-field="uses[0]"><span data-field="uses[0].when"></span></div></div>';
        expect(findField(root, "uses[0].effects[1].say")?.getAttribute("data-field")).toBe("uses[0]");
        expect(findField(root, "uses[0].when[0]")?.getAttribute("data-field")).toBe("uses[0].when");
        expect(findField(root, "name")).toBeNull();
    });
});

const OBJECTS: Record<string, unknown[]> = {
    item: [
        { id: "map", name: "Map", noUse: "The map won't help with that." },
        { id: "guitar", name: "Guitar", noUse: "It plays now.", uses: [{ item: "map", effects: [{ say: "Hm." }, { give: "map" }] }] },
    ],
    act: [{ id: "1", name: "Act 1", goals: [{ id: "song", name: "A song" }] }],
    room: [{ id: "pub" }],
};

describe("GameObjectsEditor: duplicating and opening a field", () => {
    let root: Root;
    let container: HTMLDivElement;
    let puts: { url: string; body: Record<string, unknown> }[];
    let refuse: string | null;

    beforeEach(() => {
        vi.useFakeTimers();
        puts = [];
        refuse = null;
        vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
            if (init?.method === "PUT") {
                const body = JSON.parse(init.body as string);
                puts.push({ url, body });
                return refuse ? json({ error: refuse }, 400) : json({ object: body });
            }
            const kind = new URL(url, "http://x").searchParams.get("kind") ?? "";
            return json({ objects: OBJECTS[kind] ?? [] });
        }));
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => root.unmount());
        document.body.innerHTML = "";
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    async function mount(props: { initialKind?: "item" | "act"; initialId?: string; initialField?: string } = {}) {
        await act(async () => root.render(<EditorLinkProvider projectId="p1"><GameObjectsEditor projectId="p1" {...props} /></EditorLinkProvider>));
        // The loads settle; the field's highlight, a timer, stays on.
        for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
    }

    const button = (text: string) => [...container.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(text))!;
    const panel = () => container.querySelector('[data-testid="game-object-panel"]')?.getAttribute("aria-label");

    it("saves a copy of an object under a fresh id and opens it", async () => {
        await mount({ initialKind: "item", initialId: "guitar" });
        await act(async () => button("Duplicate").click());
        expect(puts.map((p) => p.url)).toEqual(["/api/projects/p1/game/objects/item/guitar-copy"]);
        expect(puts[0].body).toEqual({ ...(OBJECTS.item[1] as object), id: "guitar-copy" });
        expect(panel()).toBe("item guitar-copy");
        await act(async () => button("Guitar").click());
        await act(async () => button("Duplicate").click());
        expect(puts[1].url).toBe("/api/projects/p1/game/objects/item/guitar-copy-2");
    });

    it("gives a copied act's goals fresh ids", async () => {
        await mount({ initialKind: "act", initialId: "1" });
        await act(async () => button("Duplicate").click());
        expect(puts[0].url).toBe("/api/projects/p1/game/objects/act/1-copy");
        expect(puts[0].body).toEqual({ id: "1-copy", name: "Act 1", goals: [{ id: "song-copy", name: "A song" }] });
    });

    it("says why a copy was not saved", async () => {
        refuse = "Not allowed";
        await mount({ initialKind: "item", initialId: "map" });
        await act(async () => button("Duplicate").click());
        expect(container.querySelector('[role="alert"]')?.textContent).toContain("Not allowed");
        expect(panel()).toBe("item map");
    });

    it("opens a linked finding's field: the row of a rule, or the input itself", async () => {
        await mount({ initialKind: "item", initialId: "guitar", initialField: "uses[0].effects[1].give" });
        const shown = container.querySelector("[data-field-highlight]");
        expect(shown?.getAttribute("data-field")).toBe("uses[0].effects[1]");
        await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
        expect(container.querySelector("[data-field-highlight]")).toBeNull();
    });

    it("focuses a linked plain field, and just opens the object when it marks nothing for the field", async () => {
        await mount({ initialKind: "item", initialId: "map", initialField: "noUse" });
        const shown = container.querySelector<HTMLElement>("[data-field-highlight]");
        expect(shown?.getAttribute("data-field")).toBe("noUse");
        expect(document.activeElement).toBe(shown?.querySelector("input"));
        act(() => root.unmount());
        root = createRoot(container);
        await mount({ initialKind: "item", initialId: "map", initialField: "nothing[3]" });
        expect(panel()).toBe("item map");
        expect(container.querySelector("[data-field-highlight]")).toBeNull();
    });
});

describe("RoomEditor: duplicating a hotspot and opening a field", () => {
    let root: Root;
    let container: HTMLDivElement;
    let puts: Room[];

    beforeEach(() => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        puts = [];
        vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
            if (init?.method === "PUT") {
                puts.push(JSON.parse(init.body as string));
                return json({ object: JSON.parse(init.body as string) });
            }
            if (url.includes("/snapshots") || url.includes("story-objects")) return json({ data: [] });
            const kind = new URL(url, "http://x").searchParams.get("kind");
            if (kind === "room") return json({ objects: [pub] });
            return json({ objects: [] });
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

    async function open(field?: string) {
        await act(async () => root.render(<EditorLinkProvider projectId="proj-1"><RoomEditor projectId="proj-1" roomId="pub" field={field} /></EditorLinkProvider>));
        await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    }

    const idInput = () => [...container.querySelectorAll("label")].find((l) => l.querySelector("span")?.textContent === "Id")?.querySelector("input");

    it("opens the hotspot a linked field is in, at the field", async () => {
        await open("hotspots[bar].interactions[0].effects[0].say");
        expect(idInput()?.value).toBe("bar");
        expect(container.querySelector("[data-field-highlight]")?.getAttribute("data-field")).toBe("hotspots[bar].interactions[0].effects[0]");
    });

    it("opens the room's own fields for a field of the room", async () => {
        await open("place.name");
        expect(idInput()).toBeUndefined();
        expect(container.querySelector("[data-field-highlight]")?.getAttribute("data-field")).toBe("place.name");
    });

    it("adds a copy of the selected hotspot and selects it", async () => {
        await open();
        const chip = [...container.querySelectorAll('[aria-label="Hotspots"] button')].find((b) => b.textContent?.startsWith("Door")) as HTMLButtonElement;
        await act(async () => chip.click());
        const duplicate = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Duplicate hotspot"))!;
        await act(async () => duplicate.click());
        expect(idInput()?.value).toBe("door-copy");
        await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
        expect(puts.at(-1)?.hotspots.map((h) => h.id)).toEqual(["door", "door-copy", "bar"]);
        expect(puts.at(-1)?.hotspots[1]).toEqual({ ...pub.hotspots[0], id: "door-copy" });
    });
});

describe("CutsceneEditor: duplicating a scene", () => {
    let root: Root;
    let container: HTMLDivElement;
    let puts: { url: string; body: Room }[];

    beforeEach(() => {
        vi.useFakeTimers();
        puts = [];
        const room = { ...pub, onStart: [{ when: [{ flag: "late" }], effects: [{ say: "Last orders." }] }] };
        vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
            if (init?.method === "PUT") {
                puts.push({ url, body: JSON.parse(init.body as string) });
                return json({});
            }
            const kind = new URL(url, "http://x").searchParams.get("kind") ?? "";
            return json({ objects: kind === "room" ? [room] : [] });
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

    it("puts a copy right after the scene, saves it and previews it", async () => {
        act(() => root.render(<CutsceneEditor projectId="p1" owner="room:pub" />));
        for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
        const duplicate = container.querySelector<HTMLButtonElement>('button[aria-label="Duplicate scene 1"]')!;
        act(() => duplicate.click());
        await act(async () => { vi.advanceTimersByTime(1000); });
        for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
        expect(puts).toHaveLength(1);
        expect(puts[0].url).toBe("/api/projects/p1/game/objects/room/pub");
        const scene = { when: [{ flag: "late" }], effects: [{ say: "Last orders." }] };
        expect(puts[0].body.onStart).toEqual([scene, scene]);
        expect(container.querySelector<HTMLSelectElement>('select[aria-label="Scene to preview"]')?.value).toBe("1");
    });
});
