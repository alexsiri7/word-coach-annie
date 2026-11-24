import { describe, it, expect } from "vitest";
import { deleteNode, freshId, layoutConversation, newNode, NODE_H, NODE_W, placeNew, renameNode, setSlot } from "@/components/conversation-editor/graph";
import type { Conversation, DialogueNode } from "@/schemas/game-objects";

const line = (id: string, next: string | null): DialogueNode => ({ id, type: "line", speaker: "barb", text: "", next });
const talk = (entry: string, nodes: DialogueNode[]): Conversation => ({ id: "talk", character: "barb", entry, nodes });

describe("conversation editor graph", () => {
    it("lays nodes out in rows by distance from the entry, unreached nodes last", () => {
        const conversation = talk("a", [
            line("orphan", null),
            { id: "b", type: "branch", if: [], then: "c", else: "d" },
            line("a", "b"),
            line("c", null),
            line("d", "gone"),
        ]);
        const at = layoutConversation(conversation);
        const row = (id: string) => at.get(id)!.y;
        expect(row("a")).toBeLessThan(row("b"));
        expect(row("c")).toBe(row("d"));
        expect(at.get("c")!.x).toBeLessThan(at.get("d")!.x);
        expect(row("orphan")).toBeGreaterThan(row("c"));
        expect(layoutConversation(conversation)).toEqual(at);
    });

    it("places a new node under the one given, clear of the others", () => {
        const positions = new Map([["a", { x: 0, y: 0 }], ["b", { x: 0, y: 136 }]]);
        const spot = placeNew(positions, { x: 0, y: 0 });
        for (const p of positions.values()) {
            expect(Math.abs(p.x - spot.x) >= NODE_W || Math.abs(p.y - spot.y) >= NODE_H).toBe(true);
        }
        expect(spot.y).toBe(136);
    });

    it("gives a new node the lowest free id of its type, and an improv node a turn limit", () => {
        expect(freshId(talk("line-1", [line("line-1", null), line("line-3", null)]), "line")).toBe("line-2");
        expect(newNode("improv", "improv-1", "barb")).toMatchObject({ turnLimit: 10, outcomes: [] });
    });

    it("sets each kind of slot", () => {
        expect(setSlot(line("a", null), "next", "b")).toMatchObject({ next: "b" });
        expect(setSlot({ id: "b", type: "branch", if: [], then: null, else: null }, "else", "x")).toMatchObject({ then: null, else: "x" });
        const choice = setSlot({ id: "c", type: "choice", options: [{ text: "", next: null }, { text: "", next: null }] }, "options.1", "x");
        expect(choice).toMatchObject({ options: [{ next: null }, { next: "x" }] });
        const improv = { ...newNode("improv", "i", "barb"), outcomes: [{ id: "won", when: "", effects: [], next: null }], fallback: { effects: [], next: null } } as DialogueNode;
        expect(setSlot(setSlot(improv, "outcomes.0", "w"), "fallback", "f")).toMatchObject({ outcomes: [{ next: "w" }], fallback: { next: "f" } });
    });

    it("renames a node with everything that named it, and deletes one leaving what named it", () => {
        const conversation = talk("a", [line("a", "b"), line("b", "a")]);
        expect(renameNode(conversation, "a", "start")).toEqual(talk("start", [line("start", "b"), line("b", "start")]));
        expect(deleteNode(conversation, "b")).toEqual(talk("a", [line("a", "b")]));
    });
});
