// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ConversationEditor } from "@/components/conversation-editor/conversation-editor";
import type { Conversation, DialogueNode } from "@/schemas/game-objects";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PUT_URL = "/api/projects/proj-1/game/objects/conversation/talk";

const line = (id: string, text: string, next: string | null): DialogueNode => ({ id, type: "line", speaker: "barb", text, next });
const talk = (nodes: DialogueNode[]): Conversation => ({ id: "talk", character: "barb", entry: nodes[0].id, nodes });

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });

describe("ConversationEditor", () => {
    let root: Root;
    let container: HTMLDivElement;
    let puts: Conversation[];
    let refuse: string | null;

    function serve(conversation: Conversation) {
        vi.stubGlobal(
            "fetch",
            vi.fn(async (url: string, init?: RequestInit) => {
                if (url === PUT_URL && init?.method === "PUT") {
                    puts.push(JSON.parse(init.body as string));
                    return refuse ? json({ error: refuse }, 400) : json({ object: JSON.parse(init.body as string) });
                }
                const kind = new URL(url, "http://x").searchParams.get("kind");
                if (kind === "conversation") return json({ objects: [conversation] });
                if (kind === "character") return json({ objects: [{ id: "barb", name: "Barb", model: "character/barb" }] });
                if (kind === "game") return json({ objects: [{ id: "game", name: "G", start: { room: "r", items: [] }, protagonist: { name: "Ann", model: "m" } }] });
                return json({ error: "unexpected" }, 500);
            }),
        );
    }

    async function open(conversation: Conversation) {
        serve(conversation);
        await act(async () => {
            root.render(<ConversationEditor projectId="proj-1" conversationId="talk" />);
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

    beforeEach(() => {
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
        puts = [];
        refuse = null;
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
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
                id: "pitch", type: "improv", persona: "", knows: "", mustNotReveal: "", mustSay: [], goal: "stay", escalation: [],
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

    it("shows why a save was refused", async () => {
        await open(talk([line("start", "Hello.", null)]));
        refuse = 'nodes[line-1].speaker: there is no character "x"';

        await click(button("Add line"));
        await act(async () => {
            await vi.waitFor(() => expect(container.querySelector('[role="status"]')?.textContent).toBe(`Not saved: ${refuse}`), { timeout: 2_000, interval: 10 });
        });
    });
});
