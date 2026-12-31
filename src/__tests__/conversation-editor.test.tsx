// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { exportBundle, fakeTab, startOf } from "./play-link";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ConversationEditor } from "@/components/conversation-editor/conversation-editor";
import type { Conversation, DialogueNode, ImprovNode } from "@/schemas/game-objects";

const toast = vi.fn();
const toasts = { toast };
vi.mock("@/components/ui/toast", () => ({ useToast: () => toasts }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PUT_URL = "/api/projects/proj-1/game/objects/conversation/talk";

const line = (id: string, text: string, next: string | null): DialogueNode => ({ id, type: "line", speaker: "barb", text, next });
const talk = (nodes: DialogueNode[]): Conversation => ({ id: "talk", character: "barb", entry: nodes[0].id, nodes });

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => ({ ok: status < 400, status, headers: new Headers(headers), json: async () => body });

describe("ConversationEditor", () => {
    let root: Root;
    let container: HTMLDivElement;
    let puts: Conversation[];
    let refuse: string | null;
    let refuseStatus: number;
    let offline: boolean;
    // How many PUTs to come are answered as rate limited.
    let rateLimited: number;
    let retryAfter: string;
    let rooms: unknown[] = [];
    // While set, each PUT waits until the test calls its release.
    let held: (() => void)[] | null;
    let failing: boolean[];

    function serve(conversation: Conversation) {
        vi.stubGlobal(
            "fetch",
            vi.fn(async (url: string, init?: RequestInit) => {
                if (url === PUT_URL && init?.method === "PUT") {
                    puts.push(JSON.parse(init.body as string));
                    if (offline) throw new TypeError("Failed to fetch");
                    if (rateLimited > 0) {
                        rateLimited--;
                        return json({ error: "Too many requests. Please try again later." }, 429, { "Retry-After": retryAfter });
                    }
                    const response = refuse ? json({ error: refuse }, refuseStatus) : json({ object: JSON.parse(init.body as string) });
                    if (held) await new Promise<void>((release) => held!.push(release));
                    return response;
                }
                if (url.endsWith("/game/export")) return json(exportBundle);
                const kind = new URL(url, "http://x").searchParams.get("kind");
                if (kind === "room") return json({ objects: rooms });
                if (kind === "conversation") return json({ objects: [conversation] });
                if (kind === "character") return json({ objects: [{ id: "barb", name: "Barb", model: "character/barb" }] });
                if (kind === "act") return json({ objects: [{ id: "1", name: "One", goals: [{ id: "working-guitar", name: "Working guitar" }] }] });
                if (kind === "game") return json({ objects: [{ id: "game", name: "G", start: { room: "r", items: [] }, protagonist: { name: "Ann", model: "m" } }] });
                return json({ error: "unexpected" }, 500);
            }),
        );
    }

    async function open(conversation: Conversation) {
        serve(conversation);
        await act(async () => {
            root.render(<ConversationEditor projectId="proj-1" conversationId="talk" onFailedSaveChange={(f) => failing.push(f)} />);
        });
        await act(async () => {
            await vi.waitFor(() => expect(container.querySelector("[data-node-id]")).not.toBeNull(), { timeout: 2_000, interval: 10 });
        });
    }

    const node = (id: string) => container.querySelector(`[data-node-id="${id}"]`)!;
    const button = (name: string) =>
        [...container.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name)!;

    async function tap(element: Element) {
        await act(async () => {
            element.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
            element.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, button: 0 }));
        });
    }

    async function click(element: Element) {
        await act(async () => {
            (element as HTMLElement).click();
        });
    }

    /** Sets a field's value as typing would, then leaves it. */
    async function type(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
        await act(async () => {
            const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
            Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field, value);
            field.dispatchEvent(new Event("input", { bubbles: true }));
            field.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
        });
    }

    const field = (label: string) =>
        [...container.querySelectorAll("label")].find((l) => l.firstElementChild?.textContent === label)!.querySelector<HTMLInputElement | HTMLTextAreaElement>("input, textarea")!;

    async function connectStartTo(target: string) {
        await tap(node("start"));
        const next = container.querySelector<HTMLSelectElement>('[data-testid="conversation-node-panel"] select')!;
        await act(async () => {
            next.value = target;
            next.dispatchEvent(new Event("change", { bubbles: true }));
        });
    }

    const leave = () => {
        const event = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(event);
        return event.defaultPrevented;
    };

    const settle = (check: () => void) => act(async () => {
        await vi.waitFor(check, { timeout: 2_000, interval: 10 });
    });

    const improv = (outcomes: string[]): DialogueNode => ({
        id: "pitch", type: "improv", persona: "", situation: [], knows: [], mustNotReveal: [], brief: [], mustSay: [], escalation: [],
        outcomes: outcomes.map((id) => ({ id, when: "", effects: [], next: null })), canned: "", turnLimit: 5,
    });

    beforeEach(() => {
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
        puts = [];
        refuse = null;
        offline = false;
        rateLimited = 0;
        retryAfter = "0";
        held = null;
        failing = [];
        toast.mockClear();
        refuseStatus = 400;
    });

    afterEach(() => {
        act(() => root.unmount());
        held?.forEach((release) => release());
        container.remove();
        vi.unstubAllGlobals();
    });

    it("plays the conversation in the game, in the room where its character stands, else the first room", async () => {
        const barbsRoom = { id: "bar", hotspots: [{ id: "barb", target: { entity: "barb", at: { x: 1, y: 1 } } }] };
        for (const [given, room] of [[[{ id: "hall", hotspots: [] }, barbsRoom], "bar"], [[], "r"]] as const) {
            rooms = [...given];
            const tab = fakeTab();
            vi.stubGlobal("open", vi.fn(() => tab));
            await open({ id: "talk", character: "barb", entry: "a", nodes: [line("a", "Hi.", null)] });
            vi.stubGlobal("open", vi.fn(() => tab));
            const play = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Play in the game"))!;
            await act(async () => { play.click(); });
            await act(async () => { await vi.waitFor(() => expect(tab.location.href).not.toBe("")); });
            expect(startOf(tab.location.href)).toEqual({ room, talk: "barb" });
        }
    });

    it("shows an added node connected after another, and saves the change", async () => {
        await open(talk([line("start", "Hello.", null)]));

        await click(button("Add line"));
        expect(node("line-1")).not.toBeNull();

        await tap(node("start"));
        const next = container.querySelector<HTMLSelectElement>('[data-testid="conversation-node-panel"] select')!;
        await act(async () => {
            next.value = "line-1";
            next.dispatchEvent(new Event("change", { bubbles: true }));
        });

        expect(container.querySelector('[data-edge="start->line-1"]')).not.toBeNull();
        await act(async () => {
            await vi.waitFor(() => expect(puts.at(-1)?.nodes.find((n) => n.id === "start")).toMatchObject({ next: "line-1" }), { timeout: 2_000, interval: 10 });
        });
        expect(puts.at(-1)!.nodes.map((n) => n.id)).toEqual(["start", "line-1"]);
    });

    it("scrolls the graph by a drag on its background, and deselects on a tap there", async () => {
        await open(talk([line("start", "Hello.", null)]));
        await tap(node("start"));
        const panel = () => container.querySelector('[data-testid="conversation-node-panel"]');
        const svg = node("start").closest("svg")!;
        const scrollBy = vi.fn();
        svg.parentElement!.scrollBy = scrollBy;
        const pointer = (type: string, x: number, y: number) => svg.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y }));

        await act(async () => {
            pointer("pointerdown", 100, 100);
            pointer("pointermove", 102, 101);
            pointer("pointermove", 60, 70);
            pointer("pointermove", 50, 70);
            pointer("pointerup", 50, 70);
        });
        expect(scrollBy.mock.calls).toEqual([[40, 30], [10, 0]]);
        expect(panel()).not.toBeNull();

        await act(async () => {
            pointer("pointerdown", 100, 100);
            pointer("pointerup", 100, 100);
        });
        expect(panel()).toBeNull();
    });

    it("marks a node whose next node was deleted, and says what is missing", async () => {
        await open(talk([line("start", "First.", "b"), line("b", "Second.", null)]));

        await tap(node("b"));
        await click(button("Delete node"));

        const start = node("start");
        expect(start.getAttribute("aria-invalid")).toBe("true");
        const message = document.getElementById(start.getAttribute("aria-errormessage")!);
        expect(message?.textContent).toContain('next leads to node "b", which this conversation does not have');
    });

    it("plays a path in the preview, offering an improv node's outcomes and carrying on from the one picked", async () => {
        await open(talk([
            line("start", "Hi {protagonist}", "pitch"),
            {
                id: "pitch", type: "improv", persona: "", situation: [], knows: [], mustNotReveal: [], brief: [], mustSay: [], escalation: [],
                outcomes: [{ id: "won", when: "", effects: [], next: "w" }], fallback: { effects: [], next: "f" }, canned: "", turnLimit: 5,
            },
            line("w", "You can stay.", null),
            line("f", "Off you go.", null),
        ]));

        await click(button("Preview"));
        const preview = container.querySelector('[data-testid="conversation-preview"]')!;
        expect(preview.textContent).toContain("Hi Ann");
        expect(button("Fallback")).toBeDefined();

        await click(button("won"));
        expect(preview.textContent).toContain("You can stay.");
        expect(preview.textContent).toContain("The conversation ends.");
        expect(preview.textContent).not.toContain("Off you go.");
    });

    it("saves what a talk with several characters is called, and drops the title once it is cleared", async () => {
        await open(talk([line("start", "Hi", null)]));
        const called = () => [...container.querySelectorAll("label")].find((l) => l.textContent === "Called")!.querySelector("input")!;
        await type(called(), "The House Band");
        await settle(() => expect(puts.at(-1)?.title).toBe("The House Band"));
        await type(called(), "   ");
        await settle(() => expect(puts.at(-1)).not.toHaveProperty("title"));
        await type(called(), "The House Band");
        await settle(() => expect(puts.at(-1)?.title).toBe("The House Band"));
        await type(called(), "");
        await settle(() => expect(puts.at(-1)).not.toHaveProperty("title"));
    });

    it("sends one save at a time, in order", async () => {
        await open(talk([line("start", "Hello.", null)]));
        held = [];

        await click(button("Add line"));
        await connectStartTo("line-1");
        expect(puts).toHaveLength(1);

        await act(async () => held!.shift()!());
        await settle(() => expect(puts).toHaveLength(2));
        expect(puts[1].nodes.find((n) => n.id === "start")).toMatchObject({ next: "line-1" });
    });

    it("sends a save still waiting behind one in flight when the page is left", async () => {
        await open(talk([line("start", "Hello.", null)]));
        held = [];

        await click(button("Add line"));
        await connectStartTo("line-1");
        await act(async () => {
            window.dispatchEvent(new Event("pagehide"));
        });

        expect(puts).toHaveLength(2);
        expect(puts[1].nodes.find((n) => n.id === "start")).toMatchObject({ next: "line-1" });
    });

    it("sends an edit still waiting for the autosave when the editor closes", async () => {
        await open(talk([line("start", "Hello.", null)]));
        await tap(node("start"));

        await type(field("Text"), "Hello, changed.");
        expect(puts).toHaveLength(0);
        await act(async () => root.unmount());

        expect(puts).toHaveLength(1);
        expect(puts[0].nodes[0]).toMatchObject({ text: "Hello, changed." });
        root = createRoot(container);
    });

    it("warns before leaving while a refused save is not made good, and says later edits will not save", async () => {
        await open(talk([line("start", "Hello.", null)]));
        refuse = 'nodes[line-1].speaker: there is no character "x"';

        await click(button("Add line"));
        await settle(() => expect(failing.at(-1)).toBe(true));
        expect(leave()).toBe(true);

        await tap(node("start"));
        await type(field("Text"), "Still refused.");
        expect(container.querySelector('[role="status"]')?.textContent).toBe(`Not saved: ${refuse}. Edits will not save until this is fixed.`);

        refuse = null;
        await click(button("Add line"));
        await settle(() => expect(failing.at(-1)).toBe(false));
        expect(leave()).toBe(false);
        expect(container.querySelector('[role="status"]')?.textContent).toBe("Saved");
    });

    it("says a save that could not reach the server will be tried again with the next edit", async () => {
        await open(talk([line("start", "Hello.", null)]));
        offline = true;

        await click(button("Add line"));
        await settle(() => expect(failing.at(-1)).toBe(true));
        expect(container.querySelector('[role="status"]')?.textContent).toBe("Not saved: could not reach the server. Your next edit will try again.");

        offline = false;
        await click(button("Add line"));
        await settle(() => expect(container.querySelector('[role="status"]')?.textContent).toBe("Saved"));
        expect(puts.at(-1)!.nodes.map((n) => n.id)).toEqual(["start", "line-1", "line-2"]);
    });

    it("sends a rate-limited save again without waiting for the next edit, warning before unloading until it lands", async () => {
        await open(talk([line("start", "Hello.", null)]));
        rateLimited = 1;
        retryAfter = "1";

        await click(button("Add line"));
        await settle(() => expect(container.querySelector('[role="status"]')?.textContent).toBe("Rate limited, saving again shortly…"));
        expect(failing.at(-1)).toBe(false);
        expect(leave()).toBe(true);
        await settle(() => expect(puts).toHaveLength(2));
        await settle(() => expect(container.querySelector('[role="status"]')?.textContent).toBe("Saved"));
        expect(puts[1].nodes.map((n) => n.id)).toEqual(["start", "line-1"]);
        expect(failing).not.toContain(true);
        expect(leave()).toBe(false);
    });

    it("gives up on a save still rate limited after its retries, until the next edit", async () => {
        await open(talk([line("start", "Hello.", null)]));
        rateLimited = Infinity;

        await click(button("Add line"));
        await settle(() => expect(puts).toHaveLength(4));
        await settle(() => expect(failing.at(-1)).toBe(true));
        expect(puts).toHaveLength(4);
        expect(container.querySelector('[role="status"]')?.textContent).toContain("Your next edit will try again.");
    });

    it("drops a rate-limited save's retry once a later save is waiting to send the whole conversation", async () => {
        await open(talk([line("start", "Hello.", null)]));
        rateLimited = 1;
        retryAfter = "1";

        await click(button("Add line"));
        await connectStartTo("line-1");
        await settle(() => expect(puts).toHaveLength(2));
        await settle(() => expect(container.querySelector('[role="status"]')?.textContent).toBe("Saved"));
        expect(puts).toHaveLength(2);
        expect(puts[1].nodes.find((n) => n.id === "start")).toMatchObject({ next: "line-1" });
    });

    it("reports in a toast an edit refused after the editor closed", async () => {
        await open(talk([line("start", "Hello.", null)]));
        await tap(node("start"));
        await type(field("Text"), "Hello, changed.");
        refuse = "text is too long";

        await act(async () => root.unmount());
        root = createRoot(container);

        await settle(() => expect(toast).toHaveBeenCalledWith('Your last edits to conversation "talk" were not saved: text is too long.', "error", 0));
    });

    it("shows a save that fails on leaving the page in the status line while the editor stays open", async () => {
        await open(talk([line("start", "Hello.", null)]));
        await tap(node("start"));
        await type(field("Text"), "Hello, changed.");
        refuse = "text is too long";

        await act(async () => {
            window.dispatchEvent(new Event("pagehide"));
        });

        await settle(() => expect(container.querySelector('[role="status"]')?.textContent).toBe("Not saved: text is too long. Edits will not save until this is fixed."));
        expect(toast).not.toHaveBeenCalled();
    });

    it.each([401, 403, 404])("says edits will not save while the server answers %i", async (status) => {
        await open(talk([line("start", "Hello.", null)]));
        refuse = "no access";
        refuseStatus = status;

        await click(button("Add line"));
        await settle(() => expect(container.querySelector('[role="status"]')?.textContent).toBe("Not saved: no access. Edits will not save until this is fixed."));
    });

    it("gives an added outcome an id no other outcome of the node has, and refuses a sibling's id", async () => {
        await open(talk([line("start", "Hello.", "pitch"), improv(["outcome-1", "outcome-2"])]));
        await tap(node("pitch"));

        await click(button("Remove outcome outcome-1"));
        await click(button("Add outcome"));
        await settle(() => expect((puts.at(-1)?.nodes[1] as ImprovNode | undefined)?.outcomes.map((o) => o.id)).toEqual(["outcome-2", "outcome-1"]));

        const saves = puts.length;
        const outcomeIds = [...container.querySelectorAll("label")].filter((l) => l.firstElementChild?.textContent === "Outcome id");
        const second = outcomeIds[1].querySelector("input")!;
        await type(second, "outcome-2");
        expect(second.getAttribute("aria-invalid")).toBe("true");
        expect(document.getElementById(second.getAttribute("aria-errormessage")!)?.textContent).toBe('another outcome of this node has the id "outcome-2"');
        expect(puts).toHaveLength(saves);
    });

    it("saves what the character knows now, and when it holds, as they are added", async () => {
        await open(talk([line("start", "Hello.", "pitch"), improv([])]));
        await tap(node("pitch"));

        await click(button("Add what they know now"));
        expect(container.querySelector('[data-testid="conversation-node-panel"] fieldset')?.textContent).toContain("Always");
        await type(container.querySelector<HTMLInputElement>('[aria-label="Knows now 1"]')!, "The cat's guitar works now: you heard it.");
        await click(button("Add condition"));
        const kind = container.querySelector<HTMLSelectElement>('[aria-label="Condition 1: kind"]')!;
        await act(async () => {
            kind.value = "goal";
            kind.dispatchEvent(new Event("change", { bubbles: true }));
        });

        await settle(() => expect((puts.at(-1)?.nodes[1] as ImprovNode | undefined)?.brief).toEqual([
            { text: "The cat's guitar works now: you heard it.", when: [{ goal: "working-guitar" }] },
        ]));
    });

    it("saves when a must-say line holds on that line alone", async () => {
        const pitch = { ...improv([]), mustSay: [{ text: "Hello." }, { text: "Play it.", unlessHas: "map" }] } as DialogueNode;
        await open(talk([line("start", "Hello.", "pitch"), pitch]));
        await tap(node("pitch"));

        const second = container.querySelector('[aria-label="Must say 2"]')!.closest("fieldset")!;
        await click([...second.querySelectorAll("button")].find((b) => b.textContent?.includes("Add condition"))!);
        const kind = second.querySelector<HTMLSelectElement>('[aria-label="Condition 1: kind"]')!;
        await act(async () => {
            kind.value = "goal";
            kind.dispatchEvent(new Event("change", { bubbles: true }));
        });

        await settle(() => expect((puts.at(-1)?.nodes[1] as ImprovNode | undefined)?.mustSay).toEqual([
            { text: "Hello." },
            { text: "Play it.", unlessHas: "map", when: [{ goal: "working-guitar" }] },
        ]));
    });

    it("adds no condition when a line's When caption or Always is clicked", async () => {
        const pitch = { ...improv([]), brief: [{ text: "Known." }], mustSay: [{ text: "Hello." }] } as DialogueNode;
        await open(talk([line("start", "Hello.", "pitch"), pitch]));
        await tap(node("pitch"));

        for (const line of container.querySelectorAll('[data-testid="conversation-node-panel"] fieldset')) {
            for (const text of line.querySelectorAll("span, p")) {
                if (text.textContent === "When" || text.textContent === "Always") await click(text);
            }
        }

        expect(container.querySelector('[aria-label="Condition 1: kind"]')).toBeNull();
        expect(puts).toHaveLength(0);
    });

    it("says why a turn limit is refused instead of dropping it", async () => {
        await open(talk([line("start", "Hello.", "pitch"), improv([])]));
        await tap(node("pitch"));

        const limit = field("Turn limit") as HTMLInputElement;
        await type(limit, "0");

        expect(limit.value).toBe("0");
        expect(limit.getAttribute("aria-invalid")).toBe("true");
        expect(document.getElementById(limit.getAttribute("aria-errormessage")!)?.textContent).toBe("A turn limit is at least 1");
        expect(puts).toHaveLength(0);
    });
});
