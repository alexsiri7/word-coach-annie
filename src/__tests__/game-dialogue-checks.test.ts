import { describe, it, expect } from "vitest";
import { conversationProblems, nextSlots } from "@/lib/game/dialogue";
import type { Conversation, DialogueNode, ImprovNode } from "@/schemas/game-objects";

const line = (id: string, next: string | null): DialogueNode => ({ id, type: "line", speaker: "barb", text: id, next });

const improv = (extra: Partial<ImprovNode> = {}): ImprovNode => ({
    id: "pitch", type: "improv", persona: "", situation: [], knows: [], mustNotReveal: [], brief: [], mustSay: [], escalation: [],
    outcomes: [{ id: "won", when: "", effects: [], next: null }], fallback: { effects: [], next: null }, canned: "", turnLimit: 5,
    ...extra,
});

const talk = (entry: string, nodes: DialogueNode[]): Conversation => ({ id: "talk", character: "barb", entry, nodes });

describe("the dialogue editor's checks", () => {
    it("names each place a node leads from", () => {
        expect(nextSlots(line("a", "b"))).toEqual([{ key: "next", label: "next", next: "b" }]);
        expect(nextSlots({ id: "c", type: "choice", options: [{ text: "", next: "x" }, { text: "Water, please", next: null }] }).map((s) => [s.key, s.label]))
            .toEqual([["options.0", "option 1"], ["options.1", 'option "Water, please"']]);
        expect(nextSlots({ id: "b", type: "branch", if: [], then: "t", else: "e" }).map((s) => s.key)).toEqual(["then", "else"]);
        expect(nextSlots(improv()).map((s) => [s.key, s.label])).toEqual([["outcomes.0", 'outcome "won"'], ["fallback", "fallback"]]);
    });

    it("finds no problem in a connected conversation", () => {
        expect(conversationProblems(talk("a", [line("a", "pitch"), improv({ outcomes: [{ id: "won", when: "", effects: [], next: "b" }] }), line("b", null)]))).toEqual([]);
    });

    it("reports an entry naming a missing node", () => {
        expect(conversationProblems(talk("gone", []))).toEqual([
            { nodeId: null, message: 'the entry names node "gone", which this conversation does not have' },
        ]);
    });

    it("marks the node that led to a deleted node, and says what is missing", () => {
        expect(conversationProblems(talk("a", [line("a", "b")]))).toEqual([
            { nodeId: "a", message: 'next leads to node "b", which this conversation does not have' },
        ]);
    });

    it("reports a node nothing else leads to, even one that leads to itself", () => {
        expect(conversationProblems(talk("a", [line("a", null), line("loop", "loop")]))).toEqual([
            { nodeId: "loop", message: "nothing leads to this node" },
        ]);
    });

    it("reports an improv node without a fallback", () => {
        expect(conversationProblems(talk("pitch", [improv({ fallback: undefined })]))).toEqual([
            { nodeId: "pitch", message: "this improv node has no fallback outcome" },
        ]);
    });

    it("reports a blank line in what an improv node's character knows now or must say", () => {
        expect(conversationProblems(talk("pitch", [improv({ brief: [{ text: "Known." }, { text: "  " }], mustSay: [{ text: "" }] })]))).toEqual([
            { nodeId: "pitch", message: "what they know now 2 is blank" },
            { nodeId: "pitch", message: "must say 1 is blank" },
        ]);
    });
});
