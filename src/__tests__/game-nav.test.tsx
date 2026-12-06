// @vitest-environment jsdom
// The game screens' bar and the jump box (issue 1817): every game screen links the others, the
// current one marked, and Cmd/Ctrl+K finds anything in the game and opens its editor, or plays from a room.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { fakeTab, startOf } from "./play-link";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

import { GameNav } from "@/components/game-editor/game-nav";
import { GAME_SCREENS, screenHref } from "@/components/game-editor/game-screens";
import { jumpEntries, searchJump } from "@/lib/game/jump";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, headers: new Headers(), json: async () => body });

const OBJECTS: Record<string, (Record<string, unknown> & { id: string })[]> = {
    game: [{ id: "game", name: "Tune Story" }],
    item: [{ id: "guitar", name: "Old guitar" }, { id: "map", name: "Map" }],
    character: [{ id: "bartender", name: "Sheryl Caw", onGoal: [{ effects: [] }] }],
    act: [{ id: "act-1", name: "The first show", goals: [{ id: "fix", name: "Fix the guitar", goals: [{ id: "find-strings", name: "Find strings" }] }] }],
    room: [
        {
            id: "pub",
            label: "PUB",
            place: { verb: "In", name: "the Pub" },
            onStart: [{ effects: [] }, { effects: [] }],
            hotspots: [
                { id: "jukebox", name: "Jukebox", target: { node: "jukebox" } },
                { id: "sheryl", target: { entity: "bartender" } },
            ],
        },
    ],
    conversation: [{ id: "bar-talk" }],
};

describe("jumpEntries and searchJump", () => {
    const entries = jumpEntries(OBJECTS as never);
    const find = (q: string) => searchJump(entries, q);

    it("lists every object, hotspot, cutscene and act goal with the editor that opens it", () => {
        const byKey = new Map(entries.map((e) => [e.key, e]));
        expect(byKey.get("item:guitar")).toMatchObject({ name: "Old guitar", what: "Item", target: { kind: "item", id: "guitar" } });
        expect(byKey.get("game:game")).toMatchObject({ name: "Tune Story", target: { kind: "game" } });
        expect(byKey.get("conversation:bar-talk")).toMatchObject({ name: "bar-talk", target: { kind: "conversation", id: "bar-talk" } });
        expect(byKey.get("room:pub")).toMatchObject({ name: "the Pub", target: { kind: "room", id: "pub" }, play: { room: "pub" } });
        expect(byKey.get("hotspot:pub:jukebox")).toMatchObject({ name: "Jukebox", what: "Hotspot in the Pub", target: { kind: "room", id: "pub" } });
        expect(byKey.get("hotspot:pub:jukebox")?.play).toBeUndefined();
        // An entity hotspot without a name of its own is called by its character's.
        expect(byKey.get("hotspot:pub:sheryl")?.name).toBe("Sheryl Caw");
        expect(byKey.get("cutscene:room:pub:1")).toMatchObject({ name: "the Pub: opening 2", target: { kind: "cutscene", owner: { kind: "room", id: "pub" }, scene: 1 } });
        expect(byKey.get("cutscene:character:bartender:0")).toMatchObject({ name: "Sheryl Caw: goal reaction", target: { kind: "cutscene", owner: { kind: "character", id: "bartender" }, scene: 0 } });
        // Nested goals too, each opening its act.
        expect(byKey.get("goal:act-1:find-strings")).toMatchObject({ name: "Find strings", what: "Goal in The first show", target: { kind: "act", id: "act-1" } });
    });

    it("finds by name or id, every word, best match first", () => {
        expect(find("")).toEqual([]);
        expect(find("guitar").map((e) => e.key)).toEqual(["item:guitar", "goal:act-1:fix"]);
        expect(find("old guit").map((e) => e.key)).toEqual(["item:guitar"]);
        expect(find("find-strings").map((e) => e.key)).toEqual(["goal:act-1:find-strings"]);
        expect(find("map")[0].key).toBe("item:map");
        expect(find("JUKE").map((e) => e.key)).toEqual(["hotspot:pub:jukebox"]);
        expect(find("zzz")).toEqual([]);
    });
});

describe("GameNav", () => {
    let root: Root;
    let container: HTMLDivElement;
    let exportFails: boolean;

    beforeEach(() => {
        push.mockReset();
        exportFails = false;
        vi.stubGlobal("fetch", vi.fn(async (url: string) => {
            if (url.endsWith("/game/export")) return exportFails ? json({ error: "the game has lint errors" }, 422) : json({ files: [] });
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

    async function show(current: "objects" | "rooms" | "story" = "rooms", shortcut = true) {
        await act(async () => root.render(<GameNav projectId="p" current={current} shortcut={shortcut} />));
    }

    const dialog = () => document.querySelector('[role="dialog"]');
    const input = () => document.querySelector<HTMLInputElement>('[role="combobox"]')!;
    const options = () => [...document.querySelectorAll('[role="option"]')];
    const press = async (key: string, init: KeyboardEventInit = {}, target: EventTarget = document) => {
        await act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })); });
    };
    async function openBox() {
        await press("k", { ctrlKey: true });
        await act(async () => {});
    }
    async function type(text: string) {
        const el = input();
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
        await act(async () => {
            setter.call(el, text);
            el.dispatchEvent(new Event("input", { bubbles: true }));
        });
    }

    it("links every game screen, the landing's links, marking the current one", async () => {
        await show("rooms");
        const nav = container.querySelector('nav[aria-label="Game screens"]')!;
        const links = [...nav.querySelectorAll("a")];
        expect(links.map((a) => a.textContent)).toEqual(["Game objects", "Rooms", "Cutscenes", "Puzzle chart", "Conversations", "Story"]);
        expect(links.map((a) => a.getAttribute("href"))).toEqual(["/project/p/game?kind=item", "/project/p/rooms", "/project/p/cutscenes", "/project/p/puzzles", "/project/p/conversations", "/project/p?view=story"]);
        expect(links.map((a) => a.getAttribute("href"))).toEqual(GAME_SCREENS.map((s) => screenHref("p", s)));
        expect(links.filter((a) => a.getAttribute("aria-current") === "page").map((a) => a.textContent)).toEqual(["Rooms"]);
    });

    it("opens the jump box on Cmd/Ctrl+K and on its button, listing the screens before a search", async () => {
        await show();
        expect(dialog()).toBeNull();
        await press("k", { metaKey: true });
        await act(async () => {});
        expect(dialog()).not.toBeNull();
        expect(document.activeElement).toBe(input());
        expect(options().map((o) => o.textContent)).toEqual(expect.arrayContaining(["RoomsScreen", "StoryScreen"]));
        await press("Escape", {}, input());
        expect(dialog()).toBeNull();
        const button = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Jump to"))!;
        await act(async () => button.click());
        await act(async () => {});
        expect(dialog()).not.toBeNull();
    });

    it("finds anything by name or id and opens its editor with Enter", async () => {
        await show();
        await openBox();
        await type("strings");
        expect(options()).toHaveLength(1);
        expect(options()[0].textContent).toContain("Find strings");
        expect(input().getAttribute("aria-activedescendant")).toBe(options()[0].id);
        await press("Enter", {}, input());
        expect(push).toHaveBeenCalledWith("/project/p/game?kind=act&id=act-1");
        expect(dialog()).toBeNull();
    });

    it("moves through the results with the arrow keys, and opens a cutscene where it is", async () => {
        await show();
        await openBox();
        await type("pub");
        const names = options().map((o) => o.textContent);
        expect(names[0]).toContain("the Pub");
        await press("ArrowDown", {}, input());
        const second = options()[1];
        expect(second.getAttribute("aria-selected")).toBe("true");
        expect(input().getAttribute("aria-activedescendant")).toBe(second.id);
        const opening = options().findIndex((o) => o.textContent?.includes("opening 2"));
        for (let i = 1; i < opening; i++) await press("ArrowDown", {}, input());
        await press("Enter", {}, input());
        expect(push).toHaveBeenCalledWith("/project/p/cutscenes?owner=room%3Apub&scene=1");
    });

    it("opens a result on a click", async () => {
        await show();
        await openBox();
        await type("bar-talk");
        await act(async () => (options()[0] as HTMLElement).click());
        expect(push).toHaveBeenCalledWith("/project/p/conversations/bar-talk");
    });

    it("plays the game from a room with Shift+Enter or its button", async () => {
        const tab = fakeTab();
        vi.stubGlobal("open", vi.fn(() => tab));
        await show();
        await openBox();
        await type("pub");
        expect(options()[0].textContent).toContain("the Pub");
        const play = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("Play from the Pub"));
        expect(play).toBeDefined();
        await press("Enter", { shiftKey: true }, input());
        await act(async () => { await vi.waitFor(() => expect(tab.location.href).not.toBe("")); });
        expect(startOf(tab.location.href)).toEqual({ room: "pub" });
        expect(push).not.toHaveBeenCalled();
    });

    it("says why a play from a room can't start", async () => {
        exportFails = true;
        vi.stubGlobal("open", vi.fn(() => fakeTab()));
        await show();
        await openBox();
        await type("pub");
        const play = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("Play from the Pub"))!;
        await act(async () => play.click());
        await act(async () => { await vi.waitFor(() => expect(document.querySelector('[role="dialog"] [role="alert"]')).not.toBeNull()); });
        expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toContain("the game has lint errors");
    });

    it("offers no play for what is not a room", async () => {
        await show();
        await openBox();
        await type("guitar");
        expect([...document.querySelectorAll("button")].some((b) => b.textContent?.startsWith("Play from"))).toBe(false);
    });

    it("says when nothing matches", async () => {
        await show();
        await openBox();
        await type("zzz");
        expect(options()).toHaveLength(0);
        expect(document.querySelector('[role="dialog"] [role="status"]')?.textContent).toBe("Nothing in the game matches.");
    });

    it("leaves Cmd/Ctrl+K alone where the screen has its own (the story's search)", async () => {
        await show("story", false);
        await press("k", { ctrlKey: true });
        expect(dialog()).toBeNull();
    });
});
