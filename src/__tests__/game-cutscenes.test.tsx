// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { CutsceneEditor } from "@/components/game-editor/cutscene-editor";
import { EditorLinkProvider } from "@/components/game-editor/editor-link";
import { screenplay, whenSummary } from "@/lib/game/cutscene";
import { DEV_SITE_ORIGIN } from "@/lib/dev-site";
import { exportBundle, startOf } from "./play-link";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const names = {
    protagonist: "Paws", character: (id: string) => ({ "third-crow": "Third crow" }[id] ?? id),
    room: (id: string) => id, item: (id: string) => ({ guitar: "Guitar" }[id] ?? id),
    stat: (id: string) => ({ followers: "Followers" }[id] ?? id), goal: (id: string) => ({ "lives-here": "Someone who lives here" }[id] ?? id), mover: (id: string) => ({ coach: "Coach" }[id] ?? id),
};

describe("screenplay", () => {
    it("reads effects as lines and stage directions", () => {
        expect(screenplay([
            { say: "I'll vouch for {protagonist}.", by: "third-crow" },
            { say: "My first show!" },
            { changeStat: "followers", by: 10 },
            { give: "guitar" },
            { wait: 2000 },
            { wait: 800 },
            { reachGoal: "lives-here" },
            { addGoal: "lives-here" },
        ], names)).toEqual([
            { type: "line", speaker: "Third crow", text: "I'll vouch for Paws.", by: "third-crow" },
            { type: "line", speaker: "Paws", text: "My first show!" },
            { type: "direction", text: "Followers +10.", ref: { kind: "stat", id: "followers", name: "Followers" } },
            { type: "direction", text: "Gets Guitar.", ref: { kind: "item", id: "guitar", name: "Guitar" } },
            { type: "direction", text: "A pause of 2 s." },
            { type: "direction", text: "A pause of 800 ms." },
            { type: "direction", text: "Goal reached: Someone who lives here." },
            { type: "direction", text: "New objective: Someone who lives here." },
        ]);
    });

    it("reads moves as stage directions, saying when a point is off-screen", () => {
        expect(screenplay([
            { move: "coach", from: { x: -400, y: 541 }, to: { x: 300, y: 541 } },
            { move: "player", to: { x: 430, y: 592 } },
            { move: "coach", to: { x: 1700, y: 541 } },
        ], names)).toEqual([
            { type: "direction", text: "Coach comes in from off-screen (-400, 541) and moves to (300, 541)." },
            { type: "direction", text: "Paws moves to (430, 592)." },
            { type: "direction", text: "Coach moves off-screen to (1700, 541)." },
        ]);
    });

    it("reads a call-out as a stage direction naming its button", () => {
        expect(screenplay([
            { announce: "Something new.", at: "bag" },
            { announce: "Check your goals.", at: "goals" },
            { announce: "Now you can dream!", at: "dream" },
        ], names)).toEqual([
            { type: "direction", text: 'Called out on the bag button: "Something new."' },
            { type: "direction", text: 'Called out on the goals button: "Check your goals."' },
            { type: "direction", text: 'Called out on the dream world\'s button: "Now you can dream!"' },
        ]);
    });

    it("summarises conditions", () => {
        expect(whenSummary(undefined)).toBe("always");
        expect(whenSummary([{ act: "1" }, { not: { goal: "lives-here" } }, { stat: "followers", atLeast: 5 }])).toBe("act 1, not goal lives-here, followers ≥ 5");
        expect(whenSummary([{ shown: "crows" }], (id) => (id === "crows" ? "Feed the crows" : id))).toBe("Feed the crows is shown");
        expect(whenSummary([{ bandNamed: true }, { songs: { atLeast: 1 } }])).toBe("band is named, at least 1 song written");
    });

    it("reads nameBand and substitutes {band} in screenplay lines (1.50)", () => {
        expect(screenplay([
            { nameBand: true },
            { say: "Welcome {band} to the stage!", by: "third-crow" },
        ], names)).toEqual([
            { type: "direction", text: "Prompts the player to name the band." },
            { type: "line", speaker: "Third crow", text: "Welcome the band to the stage!", by: "third-crow" },
        ]);
        expect(screenplay([{ say: "{band} rocks!" }], { ...names, bandName: "The Alley Cats" })).toEqual([
            { type: "line", speaker: "Paws", text: "The Alley Cats rocks!" },
        ]);
    });

    it("reads startDay/endDay and summarizes day, showNight, dayOver and ago of day (1.51)", () => {
        expect(screenplay([{ startDay: true }, { endDay: true }], names)).toEqual([
            { type: "direction", text: "Starts day 1 and plays the first sleep sequence." },
            { type: "direction", text: "Ends the day and plays the sleep sequence." },
        ]);
        expect(
            whenSummary([
                { day: { atLeast: 2, atMost: 5 } },
                { showNight: true },
                { dayOver: true },
                { ago: { flag: "rehearsed" }, steps: 2, of: "day" },
            ]),
        ).toBe("day 2–5, show night, day is over, rehearsed at least 2 days ago");
    });
});

describe("CutsceneEditor", () => {
    let root: Root;
    let container: HTMLDivElement;
    let puts: { url: string; body: unknown }[];
    let conflict: { error: string; object: unknown } | null;
    const bundle = exportBundle;
    let exportAnswer: { ok: boolean; status: number; json: () => Promise<unknown> };
    const bartender = {
        id: "bartender", name: "Bartender", model: "character/bartender",
    };
    const defaultRoom = {
        id: "pub", world: "street", model: "scene/pub", label: "PUB", place: { verb: "Inside", name: "The Three Crows" }, hint: "", start: { x: 1, y: 1 }, walkable: [], hotspots: [],
        onStart: [{ when: [{ act: "1" }], effects: [{ say: "Fine: I'll vouch for you.", by: "third-crow" }] }],
    };
    const objects: Record<string, unknown[]> = {
        room: [defaultRoom],
        character: [bartender, { id: "third-crow", name: "Third crow", model: "character/crow" }],
        act: [{ id: "1", name: "Act 1", goals: [{ id: "lives-here", name: "Someone who lives here" }] }],
        game: [{ id: "game", name: "Tune Story", start: { room: "pub", items: [] }, protagonist: { name: "Paws", model: "m" } }],
    };

    beforeEach(() => {
        objects.room = [defaultRoom];
        vi.useFakeTimers();
        puts = [];
        conflict = null;
        exportAnswer = { ok: true, status: 200, json: async () => bundle };
        vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
            if (init?.method === "PUT") {
                puts.push({ url, body: JSON.parse(init.body as string) });
                if (conflict) return { ok: false, status: 409, json: async () => conflict };
                return { ok: true, status: 200, json: async () => ({}) };
            }
            if (url.endsWith("/game/export")) return exportAnswer;
            const kind = new URL(url, "http://x").searchParams.get("kind") ?? "";
            return { ok: true, status: 200, json: async () => ({ objects: objects[kind] ?? [] }) };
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

    async function settle() {
        for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
    }

    it("opens the first cutscene, previews it and saves an edit to its owner", async () => {
        act(() => root.render(<CutsceneEditor projectId="p1" />));
        await settle();
        expect(container.textContent).toContain("Entering The Three Crows");
        expect(container.querySelector('[aria-label="Screenplay"]')?.textContent).toContain("Fine: I'll vouch for you.");
        expect(container.querySelector('[aria-label="Screenplay"]')?.textContent).toContain("Third crow");

        const line = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Effect 1: line"]')!;
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
        act(() => {
            setter.call(line, "Welcome to Punland.");
            line.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => { vi.advanceTimersByTime(1000); });
        await settle();
        expect(puts).toHaveLength(1);
        expect(puts[0].url).toBe("/api/projects/p1/game/objects/room/pub");
        expect(puts[0].body).toEqual({ ...defaultRoom, onStart: [{ when: [{ act: "1" }], effects: [{ say: "Welcome to Punland.", by: "third-crow" }] }] });
        expect(container.textContent).toContain("Saved");
    });

    it("shows the stored room when a save was made from an older copy", async () => {
        act(() => root.render(<CutsceneEditor projectId="p1" />));
        await settle();
        conflict = { error: "It changed since you loaded it", object: { ...defaultRoom, onStart: [{ effects: [{ say: "Changed elsewhere." }] }] } };
        const line = () => container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Effect 1: line"]')!;
        act(() => {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(line(), "Mine.");
            line().dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => { vi.advanceTimersByTime(1000); });
        await settle();
        expect(line().value).toBe("Changed elsewhere.");
        expect(container.querySelector('[role="alert"]')?.textContent).toBe("Not saved: It changed since you loaded it. The latest version is shown now: make your change again.");
    });

    it("plays a room's scene on the dev site, once saved", async () => {
        objects.room = [{ ...(objects.room[0] as object), onStart: [{ effects: [{ wait: 1 }] }, { effects: [{ say: "Second." }] }] }];
        const tab = { location: { href: "" }, opener: {} as unknown, close: vi.fn() };
        vi.stubGlobal("open", vi.fn(() => tab));
        act(() => root.render(<CutsceneEditor projectId="p1" />));
        await settle();
        const pub = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("The Three Crows"))!;
        act(() => pub.click());
        const pick = container.querySelector<HTMLSelectElement>('select[aria-label="Scene to preview"]')!;
        act(() => {
            pick.value = "1";
            pick.dispatchEvent(new Event("change", { bubbles: true }));
        });
        const play = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Play scene 2 in the game"))!;
        vi.useRealTimers();
        await act(async () => { play.click(); });
        await vi.waitFor(() => expect(tab.location.href).not.toBe(""));
        expect(tab.location.href.startsWith(`${DEV_SITE_ORIGIN}/#annie=`)).toBe(true);
        expect(tab.opener).toBeNull();
        expect(startOf(tab.location.href)).toEqual({ room: "pub", cutscene: "1" });
    });

    function editLine(value: string) {
        const line = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Effect 1: line"]')!;
        act(() => {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(line, value);
            line.dispatchEvent(new Event("input", { bubbles: true }));
        });
    }

    it("opens no game when the edit made just before Play fails to save", async () => {
        const tab = { location: { href: "" }, opener: {}, close: vi.fn() };
        vi.stubGlobal("open", vi.fn(() => tab));
        act(() => root.render(<CutsceneEditor projectId="p1" />));
        await settle();
        conflict = { error: "It changed since you loaded it", object: defaultRoom };
        editLine("Mine.");
        const play = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Play scene 1 in the game"))!;
        vi.useRealTimers();
        await act(async () => { play.click(); });
        await act(async () => { await vi.waitFor(() => expect(tab.close).toHaveBeenCalled()); });
        expect(container.textContent).toContain("the latest edit is not saved yet");
        expect(tab.location.href).toBe("");
    });

    it("saves an edit still waiting for a pause when the editor closes", async () => {
        act(() => root.render(<CutsceneEditor projectId="p1" />));
        await settle();
        editLine("Just in time.");
        expect(puts).toHaveLength(0);
        act(() => root.unmount());
        await settle();
        expect(puts.map((p) => p.url)).toEqual(["/api/projects/p1/game/objects/room/pub"]);
        expect(JSON.stringify(puts[0].body)).toContain("Just in time.");
    });

    it("says why a scene can't be played, and opens no game, when the export is refused", async () => {
        objects.room = [{ ...(objects.room[0] as object), onStart: [{ effects: [{ wait: 1 }] }] }];
        exportAnswer = { ok: false, status: 400, json: async () => ({ error: "The game cannot be exported:\nrooms/pub: no floor" }) };
        const tab = { location: { href: "" }, opener: {}, close: vi.fn() };
        vi.stubGlobal("open", vi.fn(() => tab));
        act(() => root.render(<CutsceneEditor projectId="p1" />));
        await settle();
        const pub = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("The Three Crows"))!;
        act(() => pub.click());
        const play = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Play scene 1 in the game"))!;
        vi.useRealTimers();
        await act(async () => { play.click(); });
        await vi.waitFor(() => expect(container.querySelector('[role="alert"]')?.textContent).toContain("rooms/pub: no floor"));
        expect(tab.close).toHaveBeenCalled();
        expect(tab.location.href).toBe("");
    });

    it("drops onStart from a room whose last scene is removed", async () => {
        objects.room = [{ ...(objects.room[0] as object), onStart: [{ effects: [{ wait: 1 }] }] }];
        act(() => root.render(<CutsceneEditor projectId="p1" />));
        await settle();
        const pub = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("The Three Crows"))!;
        act(() => pub.click());
        act(() => container.querySelector<HTMLButtonElement>('button[aria-label="Remove scene 1"]')!.click());
        await act(async () => { vi.advanceTimersByTime(1000); });
        await settle();
        expect(puts.at(-1)?.url).toBe("/api/projects/p1/game/objects/room/pub");
        expect(puts.at(-1)?.body).not.toHaveProperty("onStart");
    });

    describe("at an address (issue 1698)", () => {
        afterEach(() => window.history.replaceState(null, "", "/"));
        const linked = (owner: string | null, scene = 0) => (
            <EditorLinkProvider projectId="p1"><CutsceneEditor projectId="p1" owner={owner} scene={scene} /></EditorLinkProvider>
        );
        const href = (text: string) => [...container.querySelectorAll("a")].find((a) => a.textContent?.trim() === text || a.getAttribute("aria-label") === text)?.getAttribute("href");

        it("opens on the address's owner and scene, and follows the address when it changes", async () => {
            const alley = { ...defaultRoom, id: "alley", place: { verb: "In", name: "the Alley" }, onStart: [{ effects: [{ say: "Dark." }] }] };
            objects.room = [{ ...defaultRoom, onStart: [{ effects: [{ wait: 1 }] }, { effects: [{ say: "Second." }] }] }, alley];
            act(() => root.render(linked("room:pub", 1)));
            await settle();
            expect(container.textContent).toContain("Entering The Three Crows");
            expect(container.querySelector<HTMLSelectElement>('select[aria-label="Scene to preview"]')!.value).toBe("1");
            expect(window.location.search).toBe("?owner=room%3Apub&scene=1");
            act(() => root.render(linked("room:alley")));
            await settle();
            expect(container.textContent).toContain("Entering the Alley");
            expect(window.location.search).toBe("?owner=room%3Aalley");
        });

        it("links the header and the screenplay's speaker to their editors", async () => {
            objects.conversation = [{ id: "crow-talk", character: "third-crow" }];
            act(() => root.render(linked("room:pub")));
            await settle();
            expect(href("The Three Crows")).toBe("/project/p1/rooms/pub");
            expect(href("Third crow")).toBe("/project/p1/game?kind=character&id=third-crow");
            expect(href("Third crow's conversation")).toBe("/project/p1/conversations/crow-talk");
            expect(href("Open third-crow")).toBe("/project/p1/game?kind=character&id=third-crow");
            delete objects.conversation;
        });

        it("links a room's header and the room a scene goes to", async () => {
            objects.room = [{ ...(objects.room[0] as object), onStart: [{ effects: [{ goTo: "pub" }] }] }];
            act(() => root.render(linked("room:pub")));
            await settle();
            expect(href("The Three Crows")).toBe("/project/p1/rooms/pub");
            expect(container.querySelector('[aria-label="Screenplay"] a')?.getAttribute("href")).toBe("/project/p1/rooms/pub");
        });
    });

    it("names a mover by its entity's name, as a room's read gives it", async () => {
        const cop = { id: "cop", name: "Beet cop", verb: "Talk to", target: { entity: "cop", at: { x: 600, y: 580 } }, walkTo: { x: 600, y: 590 }, interactions: [] };
        objects.room = [{ ...(objects.room[0] as object), hotspots: [cop], onStart: [{ effects: [{ move: "cop", to: { x: 300, y: 580 } }] }] }];
        act(() => root.render(<CutsceneEditor projectId="p1" />));
        await settle();
        const pub = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("The Three Crows"))!;
        act(() => pub.click());
        expect(container.querySelector('[aria-label="Screenplay"]')?.textContent).toContain("Beet cop moves to (300, 580).");
    });
});
