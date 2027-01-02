// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { EditorLinkProvider } from "@/components/game-editor/editor-link";
import { GameObjectsEditor, newObject } from "@/components/game-editor/game-objects-editor";
import { objectVersion } from "@/lib/game/object-version";
import { parseGameObject } from "@/schemas/game-objects";
import { fakeTab } from "./play-link";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, headers: new Headers(), json: async () => body });

const OBJECTS: Record<string, unknown[]> = {
    item: [
        { id: "map", name: "Map", noUse: "The map won't help with that." },
        { id: "guitar", name: "Guitar", noUse: "It plays now." },
    ],
    act: [{ id: "1", name: "Act 1", goals: [{ id: "own-song", name: "A song of my own" }], final: true }],
    room: [{ id: "pub" }],
    stat: [{ id: "total", name: "Total", start: 0 }],
    ranking: [{ id: "charts", name: "Charts", entries: [{ id: "paws", name: "Paws", player: true, score: [{ value: 0 }] }] }],
    watch: [{ id: "walk-out", when: [{ flag: "angry" }], effects: [{ say: "Bye." }] }],
    model: [{ id: "character/crow", kind: "character", file: "models/characters/crow.glb", artSpec: { prompt: "", notes: "", referenceImages: [] }, status: "final", placeholder: false }],
};

describe("GameObjectsEditor", () => {
    let root: Root;
    let container: HTMLDivElement;
    let puts: { url: string; body: Record<string, unknown> }[];
    let deletes: string[];
    let refuse: string | null;
    let conflict: { error: string; object: Record<string, unknown> } | null;
    let ifMatches: (string | undefined)[];
    let usedBy: unknown[];
    let renames: { url: string; body: unknown; headers: Record<string, string> }[];
    let renameRefusal: string | null;

    beforeEach(() => {
        vi.useFakeTimers();
        puts = [];
        renames = [];
        renameRefusal = null;
        deletes = [];
        refuse = null;
        conflict = null;
        ifMatches = [];
        usedBy = [];
        vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
            if (init?.method === "PUT") {
                const body = JSON.parse(init.body as string);
                puts.push({ url, body });
                ifMatches.push((init.headers as Record<string, string>)["If-Match"]);
                if (conflict) return json(conflict, 409);
                return refuse ? json({ error: refuse }, 400) : json({ object: body });
            }
            if (init?.method === "POST" && url.endsWith("/rename")) {
                const body = JSON.parse(init.body as string) as { id: string };
                renames.push({ url, body, headers: init.headers as Record<string, string> });
                if (renameRefusal) return json({ error: renameRefusal }, 400);
                const [, kind, id] = /objects\/(\w+)\/([^/]+)\/rename$/.exec(url)!;
                OBJECTS[kind] = OBJECTS[kind].map((o) => ((o as { id: string }).id === id ? { ...(o as object), id: body.id } : o));
                return json({ kind, id: body.id, object: {}, changed: [] });
            }
            if (init?.method === "DELETE") {
                deletes.push(url);
                const confirmed = url.endsWith("?confirm=true");
                return json({ deleted: confirmed || usedBy.length === 0, usedBy });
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

    async function mount() {
        await act(async () => root.render(<GameObjectsEditor projectId="p1" />));
        await act(async () => { await vi.runOnlyPendingTimersAsync(); });
    }

    const button = (text: string) => [...container.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(text))!;

    function typeInto(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
        const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(input, value);
        act(() => { input.dispatchEvent(new Event("input", { bubbles: true })); });
    }

    function labelled(text: string): HTMLInputElement {
        const label = [...container.querySelectorAll("label")].find((l) => l.querySelector("span")?.textContent === text);
        if (!label) throw new Error(`no field ${text}`);
        return label.querySelector("input, textarea") as HTMLInputElement;
    }

    it("lists a kind's objects and saves an edit shortly after it", async () => {
        await mount();
        expect(container.textContent).toContain("Map");
        act(() => button("Map").click());
        typeInto(labelled("Said when it doesn't fit"), "Not here.");
        expect(puts).toHaveLength(0);
        await act(async () => { await vi.advanceTimersByTimeAsync(900); });
        expect(puts).toEqual([{ url: "/api/projects/p1/game/objects/item/map", body: { id: "map", name: "Map", noUse: "Not here." } }]);
        expect(container.textContent).toContain("Saved");
    });

    function select(label: string, value: string) {
        const el = container.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
        expect([...el.options].map((o) => o.value)).toContain(value);
        el.value = value;
        act(() => { el.dispatchEvent(new Event("change", { bubbles: true })); });
    }

    async function lastSaved() {
        await act(async () => { await vi.advanceTimersByTimeAsync(900); });
        return puts.at(-1)?.body;
    }

    it("edits a band member's personality and keeps their voice, also once it is cleared (#1876)", async () => {
        const elvis = { id: "elvis", name: "Elvis", model: "character/crow" };
        OBJECTS.character = [{ ...elvis, personality: "Smooth." }, { id: "dog", name: "Dog", model: "character/crow" }];
        try {
            await mount();
            act(() => button("Characters").click());
            act(() => button("Elvis").click());

            // A line being started is on show, but never saved blank.
            typeInto(labelled("Cares about"), "being on stage\n");
            expect(labelled("Cares about").value).toBe("being on stage\n");
            expect(await lastSaved()).toEqual({ ...elvis, persona: "Smooth.", personality: { caresAbout: ["being on stage"] } });

            act(() => button("Add disliked character").click());
            typeInto(labelled("Warning lines"), "No stage again.\nWhere's my money?");
            typeInto(labelled("Personality"), "Very smooth.");
            expect(await lastSaved()).toEqual({
                ...elvis,
                persona: "Very smooth.",
                personality: { caresAbout: ["being on stage"], dislikes: ["dog"], grumbles: ["No stage again.", "Where's my money?"] },
            });

            typeInto(labelled("Cares about"), "");
            typeInto(labelled("Warning lines"), "");
            act(() => container.querySelector<HTMLButtonElement>('button[aria-label="Remove disliked character 1"]')!.click());
            expect(await lastSaved()).toEqual({ ...elvis, personality: "Very smooth." });
        } finally {
            delete OBJECTS.character;
        }
    });

    it("keeps a band member's happyWhen when their other band fields change (#1876)", async () => {
        const elvis = { id: "elvis", name: "Elvis", model: "character/crow", persona: "Smooth." };
        const happyWhen = [{ flag: "band-formed" }];
        OBJECTS.character = [{ ...elvis, personality: { caresAbout: ["money"], happyWhen } }];
        try {
            await mount();
            act(() => button("Characters").click());
            act(() => button("Elvis").click());
            typeInto(labelled("Warning lines"), "No stage again.");
            typeInto(labelled("Cares about"), "");
            expect(await lastSaved()).toEqual({ ...elvis, personality: { happyWhen, grumbles: ["No stage again."] } });
        } finally {
            delete OBJECTS.character;
        }
    });

    it("shows and keeps the voice the export uses when persona is stored blank (#1876)", async () => {
        const elvis = { id: "elvis", name: "Elvis", model: "character/crow" };
        OBJECTS.character = [{ ...elvis, persona: "", personality: "Smooth." }];
        try {
            await mount();
            act(() => button("Characters").click());
            act(() => button("Elvis").click());
            expect(labelled("Personality").value).toBe("Smooth.");
            typeInto(labelled("Cares about"), "money");
            expect(await lastSaved()).toEqual({ ...elvis, persona: "Smooth.", personality: { caresAbout: ["money"] } });
        } finally {
            delete OBJECTS.character;
        }
    });

    it("offers no week gate the game has nothing for (#1876)", async () => {
        OBJECTS.weeks = [{ id: "weeks", actions: 6, show: { room: "pub", hotspot: "stage" }, from: { act: "1" } }];
        try {
            await mount();
            act(() => button("Weeks").click());
            const gates = (label: string) =>
                [...container.querySelector<HTMLSelectElement>(`select[aria-label="${label}: act or flag"]`)!.options].filter((o) => !o.disabled).map((o) => o.value);
            expect(gates("Weeks run from")).toEqual(["act"]);
            expect(gates("Weeks stop")).toEqual(["", "act"]);
        } finally {
            delete OBJECTS.weeks;
        }
    });

    it("edits when weeks run and the week director, keeping the director's other fields (#1876)", async () => {
        const weeks = { id: "weeks", actions: 6, show: { room: "pub", hotspot: "stage" } };
        OBJECTS.flag = [{ id: "band-formed" }];
        OBJECTS.weeks = [{ ...weeks, from: { act: "1" }, director: { scores: ["total"], maxLeaves: 2, news: { quiet: ["Quiet week."] } } }];
        try {
            await mount();
            act(() => button("Weeks").click());
            select("Weeks run from: act or flag", "flag");
            select("Weeks stop: act or flag", "act");
            typeInto(labelled("Max score swing per week"), "20");
            typeInto(labelled("Max departures per week"), "");
            typeInto(labelled("Minimum band"), "0");
            typeInto(labelled("A member leaves"), "{character} walked out.\n{character} is gone.");
            typeInto(labelled("Nothing happened"), "");
            // The game fills {band} into every line of news, the quiet week's too.
            expect(container.textContent).toContain("{band} is filled in.");
            expect(container.textContent).toContain("{character}, {instrument} and {band} are filled in.");
            expect(container.textContent).not.toContain("No names are filled in.");
            expect(await lastSaved()).toEqual({
                ...weeks,
                from: { flag: "band-formed" },
                until: { act: "1" },
                director: { scores: ["total"], maxSwing: 20, minBand: 0, news: { leave: ["{character} walked out.", "{character} is gone."] } },
            });

            select("Weeks stop: act or flag", "");
            expect(await lastSaved()).not.toHaveProperty("until");
        } finally {
            delete OBJECTS.flag;
            delete OBJECTS.weeks;
        }
    });

    it("edits a character's NPC model, its knowledge and the questions, and who knows what", async () => {
        // Punland docs/CONVERSATIONS.md, "The NPC model" and "Knowledge and the player's open questions".
        OBJECTS.character = [
            { id: "bartender", name: "Bartender", model: "character/crow", knows: ["meet-mayor"] },
            { id: "dog", name: "Dog", model: "character/crow" },
        ];
        OBJECTS.question = [{ id: "where-mayor", text: "Where do I find the Mayor?", opensWhen: [] }];
        OBJECTS.knowledge = [
            { id: "meet-mayor", answers: [], fact: "", line: "" },
            { id: "mayor-office", answers: ["where-mayor"], fact: "Off the High Street.", line: "Off the High Street, kid.", common: true },
        ];
        try {
            await mount();
            act(() => button("Characters").click());
            act(() => button("Bartender").click());
            typeInto(labelled("Personality"), "Dry, unhurried and quietly kind.");
            act(() => button("Add goal").click());
            typeInto(container.querySelector('section[aria-label="Goal 1"] textarea')!, "Keep the bar running.");
            await act(async () => { await vi.advanceTimersByTimeAsync(900); });
            expect(puts.at(-1)?.body).toEqual({
                id: "bartender",
                name: "Bartender",
                model: "character/crow",
                knows: ["meet-mayor"],
                personality: "Dry, unhurried and quietly kind.",
                goals: [{ text: "Keep the bar running." }],
            });

            act(() => button("Questions").click());
            expect(container.textContent).toContain("Where do I find the Mayor?");
            act(() => button("Knowledge").click());
            // Who knows what: the bartender knows her own item; common knowledge is everyone's but a stranger's.
            const tick = (who: string, what: string) => container.querySelector<HTMLInputElement>(`input[aria-label="${who} knows ${what}"]`)!;
            expect([tick("Bartender", "meet-mayor").checked, tick("Dog", "meet-mayor").checked]).toEqual([true, false]);
            expect([tick("Bartender", "mayor-office").checked, tick("Dog", "mayor-office").checked]).toEqual([true, true]);
            act(() => tick("Dog", "mayor-office").click());
            act(() => tick("Dog", "meet-mayor").click());
            await act(async () => { await vi.advanceTimersByTimeAsync(900); });
            expect(puts.at(-1)?.body).toEqual({ id: "dog", name: "Dog", model: "character/crow", doesNotKnow: ["mayor-office"], knows: ["meet-mayor"] });

            act(() => button("meet-mayor").click());
            typeInto(labelled("What the AI may say (the fact)"), "Win the Mayor over.");
            act(() => button("Add question").click());
            await act(async () => { await vi.advanceTimersByTimeAsync(900); });
            expect(puts.at(-1)?.body).toEqual({ id: "meet-mayor", answers: ["where-mayor"], fact: "Win the Mayor over.", line: "" });
        } finally {
            delete OBJECTS.character;
            delete OBJECTS.question;
            delete OBJECTS.knowledge;
        }
    });

    it("shows the server's refusal", async () => {
        await mount();
        refuse = "A name is required";
        act(() => button("Map").click());
        typeInto(labelled("Name"), "");
        await act(async () => { await vi.advanceTimersByTimeAsync(900); });
        expect(container.querySelector('[role="alert"]')?.textContent).toContain('"map" was not saved: A name is required');
    });

    it("shows the stored object when a save was made from an older copy, and saves the next edit from it", async () => {
        const stored = { id: "map", name: "Old map", noUse: "Changed elsewhere." };
        await mount();
        act(() => button("Map").click());
        typeInto(labelled("Name"), "My map");
        conflict = { error: "It changed since you loaded it", object: stored };
        await act(async () => { await vi.advanceTimersByTimeAsync(900); });
        expect(labelled("Name").value).toBe("Old map");
        expect(container.querySelector('[role="alert"]')?.textContent).toBe("It changed since you loaded it. The latest version is shown now: make your change again.");

        conflict = null;
        typeInto(labelled("Name"), "New map");
        expect(await lastSaved()).toEqual({ ...stored, name: "New map" });
        expect(ifMatches.at(-1)).toBe(`"${objectVersion("item", stored)}"`);
        expect(container.querySelector('[role="alert"]')).toBeNull();
    });

    it("sends a failed save again with the next edit, even one of another object", async () => {
        await mount();
        act(() => button("Map").click());
        refuse = "A name is required";
        typeInto(labelled("Name"), "My map");
        await act(async () => { await vi.advanceTimersByTimeAsync(900); });
        refuse = null;
        puts = [];
        act(() => button("Guitar").click());
        typeInto(labelled("Name"), "Bass");
        await act(async () => { await vi.advanceTimersByTimeAsync(900); });
        expect(puts.map(({ body }) => body.name).sort()).toEqual(["Bass", "My map"]);
    });

    it("opens no game while an edit has failed to save", async () => {
        OBJECTS.game = [{ id: "game", name: "G", start: { room: "pub", items: [] }, protagonist: { name: "P", model: "character/crow" } }];
        const tab = { ...fakeTab(), close: vi.fn() };
        vi.stubGlobal("open", vi.fn(() => tab));
        try {
            await mount();
            act(() => button("Acts").click());
            act(() => button("Act 1").click());
            refuse = "A name is required";
            typeInto(labelled("Name"), "The second act");
            await act(async () => { button("Play from this act").click(); });
            await act(async () => { await vi.runOnlyPendingTimersAsync(); });
            expect(puts).toHaveLength(1);
            expect(container.textContent).toContain("the game is not saved yet");
            expect(tab.close).toHaveBeenCalled();
            expect(tab.location.href).toBe("");
        } finally {
            delete OBJECTS.game;
            window.localStorage.clear();
        }
    });

    it("renames nothing while an edit has failed to save", async () => {
        await mount();
        act(() => button("Guitar").click());
        refuse = "A name is required";
        typeInto(labelled("Name"), "Bass guitar");
        act(() => button("Rename id").click());
        typeInto(container.querySelector<HTMLInputElement>('input[aria-label="New id for item guitar"]')!, "bass");
        await act(async () => { button("Rename").click(); });
        expect(puts).toHaveLength(1);
        expect(renames).toEqual([]);
        expect(container.textContent).toContain("Save the edits first: they are not saved yet");
    });

    it("never sends a deleted object's failed edit again", async () => {
        await mount();
        act(() => button("Map").click());
        refuse = "A name is required";
        typeInto(labelled("Name"), "My map");
        await act(async () => { await vi.advanceTimersByTimeAsync(900); });
        refuse = null;
        await act(async () => { button("Delete").click(); });
        expect(deletes).toHaveLength(1);
        puts = [];
        act(() => button("Guitar").click());
        typeInto(labelled("Name"), "Bass");
        await act(async () => { await vi.advanceTimersByTimeAsync(900); });
        expect(puts.map(({ body }) => body.id)).toEqual(["guitar"]);
    });

    it("saves an edit still waiting for a pause when the editor closes, so that it outlives the page", async () => {
        await mount();
        act(() => button("Map").click());
        typeInto(labelled("Name"), "My map");
        expect(puts).toHaveLength(0);
        await act(async () => root.unmount());
        expect(puts.map(({ body }) => body.name)).toEqual(["My map"]);
        expect(vi.mocked(fetch).mock.calls.at(-1)![1]).toMatchObject({ method: "PUT", keepalive: true });
    });

    it("edits a character's improv: the player's objective, instructions by situation and triggers", async () => {
        // Punland dialogue spec, "Objectives and triggers".
        OBJECTS.character = [{ id: "sheryl", name: "Sheryl Caw", model: "character/crow" }];
        try {
            await mount();
            act(() => button("Characters").click());
            act(() => button("Sheryl Caw").click());
            typeInto(labelled("The player is trying to"), "get a slot to play on your stage");
            act(() => button("Add improv instruction").click());
            const instruction = container.querySelector('section[aria-label="Improv instruction 1"]')!;
            act(() => [...instruction.querySelectorAll("button")].find((b) => b.textContent?.includes("Add condition"))!.click());
            typeInto(instruction.querySelector("textarea")!, "You have not seen the guitar yet.");
            act(() => button("Add trigger").click());
            typeInto(labelled("The character sets it off when (in words, judged in the conversation)"), "the cat has shown you a broken guitar");
            typeInto(labelled("Line said as it fires (optional)"), "This guitar is broken!");
            const item = container.querySelector<HTMLSelectElement>('select[aria-label="Trigger 1 item"]')!;
            act(() => {
                item.value = "guitar";
                item.dispatchEvent(new Event("change", { bubbles: true }));
            });
            await act(async () => { await vi.advanceTimersByTimeAsync(900); });
            expect(puts.at(-1)?.body).toEqual({
                id: "sheryl",
                name: "Sheryl Caw",
                model: "character/crow",
                playerObjective: "get a slot to play on your stage",
                briefs: [{ when: [{ has: "map" }], text: "You have not seen the guitar yet." }],
                triggers: [{ id: "trigger-1", condition: "the cat has shown you a broken guitar", onFire: [{ effects: [] }], line: "This guitar is broken!", useItem: "guitar" }],
            });
        } finally {
            delete OBJECTS.character;
        }
    });

    it("edits what a character plays in the band, how well, and what it raises", async () => {
        OBJECTS.character = [{ id: "kurt", name: "Kurt", model: "character/crow" }];
        OBJECTS.instrument = [{ id: "guitar", name: "Guitar" }, { id: "drums", name: "Drums" }];
        const choose = (label: string, value: string) => {
            const select = container.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
            act(() => {
                select.value = value;
                select.dispatchEvent(new Event("change", { bubbles: true }));
            });
        };
        try {
            await mount();
            act(() => button("Characters").click());
            act(() => button("Kurt").click());
            act(() => button("Add an instrument").click());
            choose("Plays 1: skill", "4");
            act(() => button("Add a stat it raises").click());
            typeInto(container.querySelector<HTMLInputElement>('input[aria-label="Plays 1: raises 1 by"]')!, "10");
            act(() => button("Add an instrument").click());
            await act(async () => { await vi.advanceTimersByTimeAsync(900); });
            expect(puts.at(-1)?.body).toEqual({
                id: "kurt", name: "Kurt", model: "character/crow",
                plays: [{ instrument: "guitar", skill: 4, raises: [{ stat: "total", by: 10 }] }, { instrument: "drums", skill: 3 }],
            });
        } finally {
            delete OBJECTS.character;
            delete OBJECTS.instrument;
        }
    });

    it("never sends the fields a read derives", async () => {
        await mount();
        act(() => button("Acts").click());
        act(() => button("Act 1").click());
        expect(container.textContent).toContain("This act is an ending.");
        typeInto(labelled("Name"), "The first show");
        await act(async () => { await vi.advanceTimersByTimeAsync(900); });
        expect(puts[0].body).not.toHaveProperty("final");
    });

    it("builds an act's goals into a three-level tree: add under, indent, outdent, reorder, hide", async () => {
        await mount();
        act(() => button("Acts").click());
        act(() => button("Act 1").click());
        const click = (label: string) => act(() => container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click());

        click("Add a goal under goal 1");
        click("Add a goal under goal 1.1");
        typeInto(labelled("Goal 1.1.1 name"), "The first crow");
        const hidden = container.querySelector<HTMLInputElement>('li[aria-label="Goal 1.1.1"] input[type="checkbox"]')!;
        act(() => hidden.click());
        act(() => button("Add goal").click());
        click("Indent goal 2");
        expect(labelled("Goal 1.2 id").value).toBe("goal-4");
        click("Outdent goal 1.2");
        click("Move goal 2 up");
        await act(async () => { await vi.advanceTimersByTimeAsync(900); });

        expect(puts.at(-1)!.body.goals).toEqual([
            { id: "goal-4", name: "A new goal" },
            { id: "own-song", name: "A song of my own", goals: [{ id: "goal-2", name: "A new goal", goals: [{ id: "goal-3", name: "The first crow", hidden: true }] }] },
        ]);
        expect(container.querySelector<HTMLButtonElement>('button[aria-label="Outdent goal 1"]')!.disabled).toBe(true);
        expect(container.querySelector<HTMLButtonElement>('button[aria-label="Indent goal 1"]')!.disabled).toBe(true);
    });

    it("plays a new game in an act, where the act starts or in the game's start room, saving the act first", async () => {
        OBJECTS.game = [{ id: "game", name: "G", start: { room: "coach-station", items: [] }, protagonist: { name: "P", model: "character/crow" } }];
        const tab = fakeTab();
        vi.stubGlobal("open", vi.fn(() => tab));
        try {
            await mount();
            act(() => button("Acts").click());
            act(() => button("Act 1").click());
            // At the top of the act, above its form, so it needs no scrolling to.
            expect(button("Play from this act").compareDocumentPosition(labelled("Name")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
            typeInto(labelled("Name"), "The second act");
            await act(async () => { button("Play from this act").click(); });
            await act(async () => { await vi.runOnlyPendingTimersAsync(); });
            expect(puts.map((p) => p.body.name)).toEqual(["The second act"]);
            // Only the act: the engine starts it in the game's start room (Punland #478).
            expect(tab.location.href).toBe("https://punland-dev.pages.dev/#annie=p1&act=1");

            // The start room's opening would play: the act says where it starts (Punland #474), saved with it.
            const room = container.querySelector<HTMLSelectElement>('select[aria-label="Starts in room"]')!;
            act(() => {
                room.value = "pub";
                room.dispatchEvent(new Event("change", { bubbles: true }));
            });
            const again = fakeTab();
            vi.stubGlobal("open", vi.fn(() => again));
            await act(async () => { button("Play from this act").click(); });
            await act(async () => { await vi.runOnlyPendingTimersAsync(); });
            // Still only the act: a room in the link would win over where the act starts.
            expect(again.location.href).toBe("https://punland-dev.pages.dev/#annie=p1&act=1");
            expect(puts.at(-1)!.body.start).toEqual({ room: "pub" });
        } finally {
            delete OBJECTS.game;
            window.localStorage.clear();
        }
    });

    it("adds an act's starting conditions, and drops the list once it is empty", async () => {
        await mount();
        act(() => button("Acts").click());
        act(() => button("Act 1").click());
        const add = () => container.querySelector<HTMLButtonElement>('button[aria-label="Add starting condition"]') ?? button("Add starting condition");
        act(() => add().click());
        await act(async () => { await vi.runOnlyPendingTimersAsync(); });
        expect(puts.at(-1)!.body.startWith).toEqual([{ has: "map" }]);
        act(() => container.querySelector<HTMLButtonElement>('button[aria-label^="Remove starting condition 1"]')!.click());
        await act(async () => { await vi.runOnlyPendingTimersAsync(); });
        expect(puts.at(-1)!.body).not.toHaveProperty("startWith");
    });

    // #1838: what plays when the act begins, written once on the act.
    it("adds what plays when an act starts, and drops the list once it is empty", async () => {
        await mount();
        act(() => button("Acts").click());
        act(() => button("Act 1").click());
        act(() => button("Add start effect").click());
        await act(async () => { await vi.runOnlyPendingTimersAsync(); });
        expect(puts.at(-1)!.body.onStart).toEqual([{ say: "" }]);
        act(() => container.querySelector<HTMLButtonElement>('button[aria-label="Remove start effect 1"]')!.click());
        await act(async () => { await vi.runOnlyPendingTimersAsync(); });
        expect(puts.at(-1)!.body).not.toHaveProperty("onStart");
    });

    // Punland #443: how the player asks characters about an open goal.
    it("sets how a goal is asked about: in the author's words, never, or by its name", async () => {
        await mount();
        act(() => button("Acts").click());
        act(() => button("Act 1").click());
        const mode = () => container.querySelector<HTMLSelectElement>('select[aria-label="Goal 1 asked about"]')!;
        const choose = (value: string) => act(() => {
            mode().value = value;
            mode().dispatchEvent(new Event("change", { bubbles: true }));
        });
        choose("words");
        const words = container.querySelector<HTMLInputElement>('input[aria-label="Goal 1 asked with"]')!;
        expect(words.value).toBe("Ask about a song of my own");
        typeInto(words, "Who writes songs around here?");
        await act(async () => { await vi.runOnlyPendingTimersAsync(); });
        expect((puts.at(-1)!.body.goals as { ask?: unknown }[])[0].ask).toBe("Who writes songs around here?");
        choose("never");
        await act(async () => { await vi.runOnlyPendingTimersAsync(); });
        expect((puts.at(-1)!.body.goals as { ask?: unknown }[])[0].ask).toBe(false);
        choose("name");
        await act(async () => { await vi.runOnlyPendingTimersAsync(); });
        expect((puts.at(-1)!.body.goals as object[])[0]).not.toHaveProperty("ask");
    });

    it("sets the goals a goal opens once reached, from the act's other goals, and removes them", async () => {
        await mount();
        act(() => button("Acts").click());
        act(() => button("Act 1").click());
        const click = (label: string) => act(() => container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click());

        act(() => button("Add goal").click());
        click("Add a goal goal 1 opens");
        await act(async () => { await vi.advanceTimersByTimeAsync(900); });
        expect(puts.at(-1)!.body.goals).toEqual([
            { id: "own-song", name: "A song of my own", opens: ["goal-2"] },
            { id: "goal-2", name: "A new goal" },
        ]);
        expect(container.querySelector('[aria-label="Goals goal 1 opens"]')?.textContent).toContain("Once reached, opens");

        click("Remove Goal 1 opens 1");
        await act(async () => { await vi.advanceTimersByTimeAsync(900); });
        expect(puts.at(-1)!.body.goals).toEqual([{ id: "own-song", name: "A song of my own" }, { id: "goal-2", name: "A new goal" }]);
    });

    it("sets what reaching a goal does, however it is reached, and removes it", async () => {
        await mount();
        act(() => button("Acts").click());
        act(() => button("Act 1").click());
        const click = (label: string) => act(() => container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click());

        click("Add what reaching goal 1 does");
        await act(async () => { await vi.advanceTimersByTimeAsync(900); });
        expect(puts.at(-1)!.body.goals).toEqual([{ id: "own-song", name: "A song of my own", onReach: [{ effects: [] }] }]);
        expect(container.querySelector('[aria-label="What reaching goal 1 does"]')?.textContent).toContain("however it is reached");
        expect(container.querySelector<HTMLButtonElement>('button[aria-label="Add what reaching goal 1 does"]')!.disabled).toBe(true);

        click("Remove goal 1 when reached 1");
        await act(async () => { await vi.advanceTimersByTimeAsync(900); });
        expect(puts.at(-1)!.body.goals).toEqual([{ id: "own-song", name: "A song of my own" }]);
        expect(container.querySelector('[aria-label="What reaching goal 1 does"]')).toBeNull();
    });

    it("gives a new goal an id no act uses, keeps focus on a goal as it moves but never on a control that would move it back, and asks before removing goals under one", async () => {
        const acts = OBJECTS.act;
        OBJECTS.act = [...acts, { id: "2", name: "Act 2", goals: [{ id: "goal-2", name: "Taken" }] }];
        try {
            await mount();
            act(() => button("Acts").click());
            act(() => button("Act 1").click());
            const control = (label: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;

            act(() => button("Add goal").click());
            act(() => button("Add goal").click());
            expect([labelled("Goal 2 id").value, labelled("Goal 3 id").value]).toEqual(["goal-3", "goal-4"]);

            control("Move goal 3 up").focus();
            act(() => control("Move goal 3 up").click());
            expect(document.activeElement?.getAttribute("aria-label")).toBe("Move goal 2 up");
            act(() => (document.activeElement as HTMLButtonElement).click());
            expect(labelled("Goal 1 id").value).toBe("goal-4");
            expect(document.activeElement).toBe(labelled("Goal 1 name"));
            control("Indent goal 2").focus();
            act(() => control("Indent goal 2").click());
            expect(document.activeElement).toBe(labelled("Goal 1.1 name"));
            act(() => control("Outdent goal 1.1").click());
            expect(labelled("Goal 2 id").value).toBe("own-song");
            expect(document.activeElement).toBe(labelled("Goal 2 name"));

            act(() => control("Add a goal under goal 1").click());
            const confirm = vi.fn(() => false);
            vi.stubGlobal("confirm", confirm);
            act(() => control("Remove goal 1").click());
            expect(confirm).toHaveBeenCalledWith('Remove "A new goal" and the 1 goal under it?');
            expect(labelled("Goal 1.1 id").value).toBe("goal-5");
            confirm.mockReturnValue(true);
            act(() => control("Remove goal 1").click());
            expect(labelled("Goal 1 id").value).toBe("own-song");
            expect(container.querySelector('li[aria-label="Goal 1.1"]')).toBeNull();
        } finally {
            OBJECTS.act = acts;
        }
    });

    // Punland #456: the bag shows an item by an object model, picked from the game's object models.
    it("picks an item's object model, and clears it", async () => {
        const models = OBJECTS.model;
        OBJECTS.model = [...models, { id: "object/guitar", kind: "object", file: "models/objects/guitar.glb", artSpec: { prompt: "", notes: "", referenceImages: [] }, status: "final", placeholder: false }];
        try {
            await mount();
            act(() => button("Guitar").click());
            const select = container.querySelector<HTMLSelectElement>('select[aria-label="Model"]')!;
            expect([...select.options].map((o) => o.value)).not.toContain("character/crow");
            act(() => { select.value = "object/guitar"; select.dispatchEvent(new Event("change", { bubbles: true })); });
            await act(async () => { await vi.runOnlyPendingTimersAsync(); });
            expect(puts.at(-1)!.body.model).toBe("object/guitar");
            act(() => { select.value = ""; select.dispatchEvent(new Event("change", { bubbles: true })); });
            await act(async () => { await vi.runOnlyPendingTimersAsync(); });
            expect(puts.at(-1)!.body).not.toHaveProperty("model");
        } finally {
            OBJECTS.model = models;
        }
    });

    it("lists where an object is used before deleting it", async () => {
        usedBy = [{ kind: "room", id: "pub", field: "hotspots[0].interactions[0].item" }];
        await mount();
        act(() => button("Guitar").click());
        await act(async () => { button("Delete").click(); });
        expect(container.textContent).toContain('room "pub": hotspots[0].interactions[0].item');
        expect(container.textContent).toContain("Guitar");
        await act(async () => { button("Delete anyway").click(); });
        expect(deletes).toEqual(["/api/projects/p1/game/objects/item/guitar", "/api/projects/p1/game/objects/item/guitar?confirm=true"]);
        expect([...container.querySelectorAll('ul[aria-label="Items"] li')].map((li) => li.querySelector("span")?.textContent)).toEqual(["Map"]);
    });

    it("renames an object's id on the server, shows a refusal, and reselects it under its new id", async () => {
        const items = OBJECTS.item;
        try {
            await mount();
            act(() => button("Guitar").click());
            act(() => button("Rename id").click());
            const field = container.querySelector<HTMLInputElement>('input[aria-label="New id for item guitar"]')!;
            typeInto(field, "guitar ");
            await act(async () => { button("Rename").click(); });
            expect(renames).toEqual([]);
            act(() => button("Rename id").click());

            renameRefusal = 'There is already a item "map"';
            const again = container.querySelector<HTMLInputElement>('input[aria-label="New id for item guitar"]')!;
            typeInto(again, "map");
            await act(async () => { button("Rename").click(); });
            expect(container.querySelector('[role="alert"]')?.textContent).toBe('There is already a item "map"');

            renameRefusal = null;
            typeInto(again, "bass");
            await act(async () => { button("Rename").click(); });
            await act(async () => { await vi.runOnlyPendingTimersAsync(); });
            expect(renames.at(-1)).toMatchObject({ url: "/api/projects/p1/game/objects/item/guitar/rename", body: { id: "bass" }, headers: { "x-csrf-protection": "1", "If-Match": expect.stringMatching(/^".+"$/) } });
            expect([...container.querySelectorAll('ul[aria-label="Items"] li')].map((li) => li.querySelector("span")?.textContent)).toEqual(["Map", "Guitar"]);
            expect(container.querySelector('section[aria-label="item bass"]')).not.toBeNull();
            expect(container.querySelector('button[aria-current="true"]')?.textContent).toContain("bass");
        } finally {
            OBJECTS.item = items;
        }
    });

    it("lists a watch by what it does, and makes it repeat", async () => {
        await mount();
        act(() => button("Watches").click());
        expect(container.textContent).toContain("When angry: a line");
        act(() => button("When angry").click());
        const repeat = [...container.querySelectorAll("label")].find((l) => l.textContent?.startsWith("Every time"))!.querySelector("input")!;
        act(() => repeat.click());
        await act(async () => { await vi.advanceTimersByTimeAsync(900); });
        expect(puts.at(-1)).toEqual({ url: "/api/projects/p1/game/objects/watch/walk-out", body: { id: "walk-out", when: [{ flag: "angry" }], effects: [{ say: "Bye." }], repeat: true } });
    });

    it("edits a ranking: an entry scoring a stat plus an offset, under a condition, and a fixed rival", async () => {
        await mount();
        act(() => button("Rankings").click());
        act(() => button("Charts").click());
        const select = (label: string, value: string) => {
            const el = container.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
            act(() => { el.value = value; el.dispatchEvent(new Event("change", { bubbles: true })); });
        };
        select("Entry 1 row 1: kind", "stat");
        typeInto(container.querySelector('input[aria-label="Entry 1 row 1: plus"]')!, "50");
        act(() => button("Add entry").click());
        typeInto(container.querySelector('input[aria-label="Entry 2: name"]')!, "The Crows");
        typeInto(container.querySelector('input[aria-label="Entry 2 row 1: value"]')!, "120");
        await act(async () => { await vi.advanceTimersByTimeAsync(900); });
        expect(puts.at(-1)).toEqual({
            url: "/api/projects/p1/game/objects/ranking/charts",
            body: {
                id: "charts", name: "Charts",
                entries: [
                    { id: "paws", name: "Paws", player: true, score: [{ value: { stat: "total", plus: 50 } }] },
                    { id: "entry-2", name: "The Crows", score: [{ value: 120 }] },
                ],
            },
        });
        // Only one entry can be the protagonist.
        expect(container.querySelector<HTMLOptionElement>('select[aria-label="Entry 2: who"] option[value="player"]')!.disabled).toBe(true);
    });

    // #1844: an entry may leave the chart, such as a musician who joins the band.
    it("says an entry whose rows all have conditions is otherwise off the chart", async () => {
        await mount();
        act(() => button("Rankings").click());
        act(() => button("Charts").click());
        const offChart = () => [...container.querySelectorAll("p")].some((p) => p.textContent === "Otherwise off the chart.");
        expect(offChart()).toBe(false);
        act(() => button("Add condition").click());
        await act(async () => { await vi.advanceTimersByTimeAsync(900); });
        expect((puts.at(-1)!.body.entries as { score: unknown }[])[0].score).toEqual([{ when: [expect.objectContaining({})], value: 0 }]);
        expect(offChart()).toBe(true);
    });

    // Issue #1872 (Punland 1.54): ranking score row optional display name.
    it("edits a ranking score row's optional overriding name and omits it when blank", async () => {
        await mount();
        act(() => button("Rankings").click());
        act(() => button("Charts").click());
        const rowNameInput = container.querySelector<HTMLInputElement>('input[aria-label="Entry 1 row 1: name"]')!;
        typeInto(rowNameInput, "{band}");
        await act(async () => { await vi.advanceTimersByTimeAsync(900); });
        expect((puts.at(-1)!.body.entries as { score: unknown }[])[0].score).toEqual([{ value: 0, name: "{band}" }]);

        typeInto(rowNameInput, "   ");
        await act(async () => { await vi.advanceTimersByTimeAsync(900); });
        expect((puts.at(-1)!.body.entries as { score: unknown }[])[0].score).toEqual([{ value: 0 }]);
    });

    // Issue #1875 (Punland 1.55): goal hint ladder, character givesHints, and deal hint ladder.
    it("edits a goal's hint ladder, and drops hints when the last step is removed", async () => {
        await mount();
        act(() => button("Acts").click());
        act(() => button("Act 1").click());
        const click = (label: string) => act(() => container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click());

        click("Add hints for goal 1");
        typeInto(container.querySelector<HTMLInputElement>('input[aria-label="Goal 1 hint 1 text"]')!, "Ask around the pub.");
        typeInto(container.querySelector<HTMLInputElement>('input[aria-label="Goal 1 hint 1 after asks"]')!, "1");
        act(() => button("Add hint").click());
        typeInto(container.querySelector<HTMLInputElement>('input[aria-label="Goal 1 hint 2 text"]')!, "Check the guitar.");
        await act(async () => { await vi.advanceTimersByTimeAsync(900); });

        expect(puts.at(-1)!.body.goals).toEqual([
            {
                id: "own-song",
                name: "A song of my own",
                hints: [
                    { after: { steps: 3, asks: 1 }, text: "Ask around the pub." },
                    { after: { steps: 6 }, text: "Check the guitar." },
                ],
            },
        ]);

        click("Remove goal 1 hint 2");
        click("Remove goal 1 hint 1");
        await act(async () => { await vi.advanceTimersByTimeAsync(900); });
        expect(puts.at(-1)!.body.goals).toEqual([{ id: "own-song", name: "A song of my own" }]);
    });

    it("edits a character's givesHints toggle and a deal's hint ladder", async () => {
        OBJECTS.character = [{ id: "bartender", name: "Bartender", model: "character/crow" }];
        try {
            await mount();
            act(() => button("Characters").click());
            act(() => button("Bartender").click());

            const givesHintsBox = [...container.querySelectorAll("label")].find((l) => l.textContent?.startsWith("Gives hints"))!.querySelector("input")!;
            act(() => givesHintsBox.click());

            act(() => button("Add deal").click());
            typeInto(labelled("Asks for"), "something loud");
            typeInto(labelled("Player says (for model-judged deal)"), "Listen to this!");
            typeInto(labelled("Line said when fulfilled"), "Sounds great.");

            const dealSection = container.querySelector('section[aria-label="Deal 1"]')!;
            act(() => [...dealSection.querySelectorAll("button")].find((b) => b.textContent?.includes("Add hint"))!.click());
            typeInto(container.querySelector<HTMLInputElement>('input[aria-label="Deal 1 hint 1 text"]')!, "Ask at the music shop.");
            typeInto(container.querySelector<HTMLInputElement>('input[aria-label="Deal 1 hint 1 after steps"]')!, "");
            typeInto(container.querySelector<HTMLInputElement>('input[aria-label="Deal 1 hint 1 after asks"]')!, "2");
            await act(async () => { await vi.advanceTimersByTimeAsync(900); });

            expect(puts.at(-1)?.body).toEqual({
                id: "bartender",
                name: "Bartender",
                model: "character/crow",
                givesHints: true,
                deals: [
                    {
                        id: "deal-1",
                        asks: "something loud",
                        judge: "model",
                        say: "Listen to this!",
                        gives: { effects: [], line: "Sounds great." },
                        hints: [{ after: { asks: 2 }, text: "Ask at the music shop." }],
                    },
                ],
            });

            // Unchecking givesHints omits it cleanly.
            act(() => givesHintsBox.click());
            await act(async () => { await vi.advanceTimersByTimeAsync(900); });
            expect(puts.at(-1)?.body).not.toHaveProperty("givesHints");
        } finally {
            delete OBJECTS.character;
        }
    });

    it("edits a deal's reveal, choice and repeat, and lists it in the table", async () => {
        OBJECTS.character = [{
            id: "elvis", name: "Elvis", model: "character/crow", plays: [{ instrument: "vocals", skill: 4 }],
            deals: [{ id: "recruit", asks: "a real band", judge: "model", say: "Join us!", gives: { effects: [{ join: "elvis", as: "vocals" }], line: "Count me in." } }],
        }];
        OBJECTS.instrument = [{ id: "vocals", name: "Vocals" }];
        const select = (label: string, value: string) => {
            const el = container.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
            expect([...el.options].map((o) => o.value)).toContain(value);
            el.value = value;
            act(() => { el.dispatchEvent(new Event("change", { bubbles: true })); });
        };
        const tick = (text: string) => act(() => [...container.querySelectorAll("label")].find((l) => l.textContent?.startsWith(text))!.querySelector("input")!.click());
        const saved = async () => {
            await act(async () => { await vi.advanceTimersByTimeAsync(900); });
            return (puts.at(-1)!.body.deals as object[])[0];
        };
        try {
            await mount();
            act(() => button("Characters").click());
            act(() => button("Elvis").click());

            const table = container.querySelector('table[aria-label="Deals at a glance"]')!;
            expect(table.textContent).toContain("a real band");
            act(() => table.querySelector("button")!.click());
            expect(container.querySelector('section[aria-label="Deal 1"]')!.contains(document.activeElement)).toBe(true);

            act(() => button("Add reveal step").click());
            typeInto(labelled("Line said on reveal (optional)"), "I need a band.");
            tick("The player picks what they play");
            tick("Can be given again");
            select("Deal 1 effect 1: as", "$choice");
            const deal = {
                id: "recruit", asks: "a real band", judge: "model", say: "Join us!",
                reveal: { effects: [], line: "I need a band." },
                choose: { from: "plays" },
                repeat: true,
                gives: { effects: [{ join: "elvis", as: "$choice" }], line: "Count me in." },
            };
            expect(await saved()).toEqual(deal);

            // An engine-judged deal may keep what the player says; once blank, it has none.
            select("Deal 1 judge", "engine");
            expect(await saved()).toEqual({ ...deal, judge: "engine" });
            typeInto(labelled("Player says without the AI (optional)"), "");
            expect(await saved()).not.toHaveProperty("say");
        } finally {
            delete OBJECTS.character;
            delete OBJECTS.instrument;
        }
    });

    it("creates an object from its id", async () => {
        await mount();
        act(() => button("Flags").click());
        typeInto(container.querySelector('input[aria-label="New flag id"]')!, "door-open");
        await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="Add flag"]')!.click(); });
        expect(puts).toEqual([{ url: "/api/projects/p1/game/objects/flag/door-open", body: { id: "door-open" } }]);
        expect(container.querySelector('[data-testid="game-object-panel"]')?.textContent).toContain("door-open");
    });

    it("makes new objects from the game's own models and rooms", () => {
        const objects = { game: [], item: [], flag: [], stat: [], act: [], world: [], character: [], object: [], room: [{ id: "pub" }], model: [{ id: "character/crow", kind: "character" }] } as never;
        expect(newObject("character", "barb", objects)).toEqual({ id: "barb", name: "barb", model: "character/crow" });
        expect(newObject("world", "street", objects)).toEqual({ id: "street", name: "street", start: "pub" });
    });

    it("makes new weeks with every id filled in (#1876)", () => {
        const objects = { act: [{ id: "1" }], room: [{ id: "pub" }], model: [] } as never;
        expect(parseGameObject("weeks", newObject("weeks", "weeks", objects))).toMatchObject({ success: true });
    });

    it("refuses to export for prompt preview while a character edit has failed to save", async () => {
        OBJECTS.character = [{ id: "sheryl", name: "Sheryl Caw", model: "character/crow" }];
        try {
            await mount();
            act(() => button("Characters").click());
            act(() => button("Sheryl Caw").click());
            refuse = "A name is required";
            typeInto(labelled("Name"), "Sheryl");
            await act(async () => {
                button("Show what they're told").click();
            });
            await vi.waitFor(() => {
                expect(container.textContent).toContain("Save the edits first: they are not saved yet");
            });
            expect(puts).toHaveLength(1);
            const exportCalls = vi
                .mocked(fetch)
                .mock.calls.filter(([url]) => typeof url === "string" && url.includes("/game/export"));
            expect(exportCalls).toEqual([]);
        } finally {
            delete OBJECTS.character;
        }
    });
});

describe("GameObjectsEditor at an address (issue 1698)", () => {
    let root: Root;
    let container: HTMLDivElement;
    const objects: Record<string, unknown[]> = {
        ...OBJECTS,
        character: [{ id: "cop", name: "The cop", model: "character/crow" }],
        conversation: [{ id: "cop-talk", character: "cop", nodes: [{ id: "cross", type: "action", effects: [{ set: "angry" }] }] }],
        flag: [{ id: "angry" }],
    };

    beforeEach(() => {
        vi.stubGlobal("fetch", vi.fn(async (url: string) => json({ objects: objects[new URL(url, "http://x").searchParams.get("kind") ?? ""] ?? [] })));
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
    });
    afterEach(() => {
        act(() => root.unmount());
        document.body.innerHTML = "";
        vi.unstubAllGlobals();
        window.history.replaceState(null, "", "/");
    });

    const linked = (kind: "item" | "character" | "flag" | "act", id: string | null) => (
        <EditorLinkProvider projectId="p1"><GameObjectsEditor projectId="p1" initialKind={kind} initialId={id} /></EditorLinkProvider>
    );
    const panel = () => container.querySelector('[data-testid="game-object-panel"]');
    const href = (label: string) => [...container.querySelectorAll("a")].find((a) => a.textContent?.trim() === label || a.getAttribute("aria-label") === label)?.getAttribute("href");

    it("opens on the address's object, follows the address, and shows the selection in it", async () => {
        await act(async () => root.render(linked("character", "cop")));
        await act(async () => { await Promise.resolve(); });
        expect(panel()?.getAttribute("aria-label")).toBe("character cop");
        expect(window.location.search).toBe("?kind=character&id=cop");

        await act(async () => root.render(linked("item", "guitar")));
        expect(panel()?.getAttribute("aria-label")).toBe("item guitar");

        const map = [...container.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Map"))!;
        act(() => map.click());
        expect(window.location.search).toBe("?kind=item&id=map");
    });

    it("links a character to its conversation, and a picked model to its own", async () => {
        await act(async () => root.render(linked("character", "cop")));
        await act(async () => { await Promise.resolve(); });
        expect(href("Conversation")).toBe("/project/p1/conversations/cop-talk");
        expect(href("Cutscenes")).toBeUndefined();
        expect(href("Open character/crow")).toBe("/project/p1/game?kind=model&id=character%2Fcrow");
    });

    // Issue 1818: what names an object, each a link to the editor that shows it.
    const usedBy = () => container.querySelector('[data-testid="used-by"]');
    const uses = (label: string) => [...(usedBy()?.querySelectorAll(`ul[aria-label="${label}"] li`) ?? [])].map((li) => [li.textContent, li.querySelector("a")?.getAttribute("href")]);

    it("shows what names an object, each a link to its editor", async () => {
        await act(async () => root.render(linked("character", "cop")));
        await act(async () => { await Promise.resolve(); });
        expect(uses("Used by")).toEqual([["Conversation cop-talk · character", "/project/p1/conversations/cop-talk"]]);
    });

    it("splits a flag's uses into what sets it and what reads it", async () => {
        await act(async () => root.render(linked("flag", "angry")));
        await act(async () => { await Promise.resolve(); });
        expect(uses("Set by")).toEqual([["Conversation cop-talk · nodes cross › effects 1 › set", "/project/p1/conversations/cop-talk"]]);
        expect(uses("Read by")).toEqual([["Watch walk-out · when 1 › flag", "/project/p1/game?kind=watch&id=walk-out"]]);
    });

    it("counts an act's goals, and says when nothing uses an object", async () => {
        await act(async () => root.render(linked("act", "1")));
        await act(async () => { await Promise.resolve(); });
        expect(usedBy()?.textContent).toBe("Used byNothing uses it yet.");

        objects.watch = [{ id: "walk-out", when: [{ goal: "own-song" }], effects: [{ say: "Bye." }] }];
        try {
            act(() => root.unmount());
            root = createRoot(container);
            await act(async () => root.render(linked("act", "1")));
            await act(async () => { await Promise.resolve(); });
            expect(uses("Used by")).toEqual([["Watch walk-out · goal own-song: when 1 › goal", "/project/p1/game?kind=watch&id=walk-out"]]);
        } finally {
            objects.watch = OBJECTS.watch;
        }
    });
});

describe("A character's overview (issue 1819)", () => {
    let root: Root;
    let container: HTMLDivElement;
    const objects: Record<string, unknown[]> = {
        ...OBJECTS,
        character: [{ id: "cop", name: "The cop", model: "character/crow", knows: ["alibi"], doesNotKnow: ["gossip"], onGoal: [{ when: [{ flag: "bribed" }], effects: [{ say: "Fine." }] }] }],
        knowledge: [
            { id: "alibi", answers: [], fact: "", line: "" },
            { id: "weather", answers: [], fact: "", line: "", common: true },
            { id: "gossip", answers: [], fact: "", line: "", common: true },
            { id: "secret", answers: [], fact: "", line: "" },
        ],
        room: [{
            id: "pub", world: "street", model: "scene/pub", label: "PUB", place: { verb: "In", name: "The pub" }, hint: "", start: { x: 0, y: 0 }, walkable: [],
            hotspots: [
                { id: "cop", name: "The cop", verb: "Talk to", target: { entity: "cop", at: { x: 1, y: 1 } }, walkTo: { x: 1, y: 2 }, interactions: [{ verb: "talk", effects: [{ talk: "cop" }] }] },
                { id: "bar", name: "Bar", verb: "Look at", target: { node: "bar" }, walkTo: { x: 3, y: 3 }, interactions: [] },
            ],
            onStart: [{ effects: [{ chat: "cop" }] }],
        }],
        conversation: [{ id: "cop-talk", character: "cop", nodes: [] }],
        puzzle: [{ id: "bribe", name: "Bribe", requires: [], solvedWhen: { flag: "bribed" }, grants: [{ talk: "cop" }] }],
    };

    beforeEach(() => {
        vi.stubGlobal("fetch", vi.fn(async (url: string) => json({ objects: objects[new URL(url, "http://x").searchParams.get("kind") ?? ""] ?? [] })));
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
    });
    afterEach(() => {
        act(() => root.unmount());
        document.body.innerHTML = "";
        vi.unstubAllGlobals();
        window.history.replaceState(null, "", "/");
    });

    it("gathers its conversation, rooms, knowledge and the rules that talk to it, each linked", async () => {
        await act(async () => root.render(<EditorLinkProvider projectId="p1"><GameObjectsEditor projectId="p1" initialKind="character" initialId="cop" /></EditorLinkProvider>));
        await act(async () => { await Promise.resolve(); });
        const overview = container.querySelector('[data-testid="character-overview"]')!;
        expect(overview.getAttribute("aria-label")).toBe("Everything about The cop");
        const links = [...overview.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")]);
        expect(links).toEqual([
            ["cop-talk", "/project/p1/conversations/cop-talk"],
            ["PUB", "/project/p1/rooms/pub"],
            ["alibi", "/project/p1/game?kind=knowledge&id=alibi"],
            ["weather", "/project/p1/game?kind=knowledge&id=weather"],
            ["room pub · hotspots[cop].interactions[0].effects[0]", "/project/p1/rooms/pub"],
            ["room pub · onStart[0].effects[0]", "/project/p1/cutscenes?owner=room%3Apub&scene=0"],
            ["puzzle bribe · grants[0]", "/project/p1/puzzles?id=bribe"],
        ]);
        expect(overview.textContent).toContain("hotspot cop");
        expect(overview.textContent).not.toContain("Bar");
        expect(overview.textContent).toContain("weather · common");
    });

    it("edits Game Says lines, Character Situation (without onGoal), and Common Knowledge acts", async () => {
        await act(async () => root.render(<EditorLinkProvider projectId="p1"><GameObjectsEditor projectId="p1" initialKind="game" initialId="game" /></EditorLinkProvider>));
        await act(async () => { await Promise.resolve(); });
        const setup = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Set up the game"));
        if (setup) await act(async () => setup.click());
        expect(container.textContent).toContain("Says");
        const addSays = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Add says line"))!;
        await act(async () => addSays.click());
        const saysSection = container.querySelector('section[aria-label="Says line 1"]');
        expect(saysSection).not.toBeNull();
        expect(saysSection!.querySelector("textarea")).not.toBeNull();

        act(() => root.unmount());
        root = createRoot(container);
        await act(async () => root.render(<EditorLinkProvider projectId="p1"><GameObjectsEditor projectId="p1" initialKind="character" initialId="cop" /></EditorLinkProvider>));
        await act(async () => { await Promise.resolve(); });
        expect(container.textContent).toContain("Situation");
        expect(container.textContent).not.toContain("When their conversation's goal is reached");

        act(() => root.unmount());
        root = createRoot(container);
        await act(async () => root.render(<EditorLinkProvider projectId="p1"><GameObjectsEditor projectId="p1" initialKind="knowledge" initialId="weather" /></EditorLinkProvider>));
        await act(async () => { await Promise.resolve(); });
        expect(container.textContent).toContain("Only in these acts");
    });
});
