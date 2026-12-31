// Renaming conversation nodes (game-world-model, "Renaming conversation nodes"): the nodes, the
// links between them and the rules that start a conversation at one change in one go.
import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/api-auth", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/lib/api-auth")>();
    return { ...actual, getCurrentUserId: vi.fn(() => null as string | null) };
});
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
vi.mock("@/lib/storage/object-storage", async (importOriginal) =>
    (await import("./game-acceptance")).fakeStorage(await importOriginal()));

import type { Conversation } from "@/schemas/game-objects";
import { COUNTER, room, seededGame } from "./game-acceptance";
import { testPrisma } from "./setup";

const TALK: Conversation = {
    id: "talk",
    character: "bartender",
    entry: "start",
    nodes: [
        { id: "start", type: "branch", if: [{ flag: "door-open" }], then: "n-1", else: "n-2" },
        { id: "n-1", type: "line", speaker: "bartender", text: "Open.", next: "n-2" },
        { id: "n-2", type: "choice", options: [{ text: "Again?", next: "n-1" }, { text: "Shut it.", next: "n-3" }, { text: "Bye.", next: null }] },
        { id: "n-3", type: "action", effects: [{ set: "door-open", to: false }], next: "n-1" },
    ],
};

async function talking() {
    const seeded = await seededGame();
    await seeded.game.save(seeded.projectId, "conversation", TALK);
    await seeded.game.save(seeded.projectId, "room", room("shop", [COUNTER], {
        onStart: [{ effects: [{ converse: "talk", at: "n-1" }, { converse: "talk" }] }],
    }));
    return seeded;
}

const rows = (projectId: string) =>
    testPrisma.gameObject.findMany({ where: { projectId }, select: { kind: true, key: true, data: true }, orderBy: [{ kind: "asc" }, { key: "asc" }] });

describe("rename_conversation_nodes", () => {
    it("renames nodes with every link between them and the cutscene that starts at one", async () => {
        const { game, projectId } = await talking();
        const before = await game.lint(projectId);

        const result = await game.call<{ changed: { kind: string; id: string }[] }>("rename_conversation_nodes", {
            projectId,
            conversations: [{ id: "talk", nodes: { start: "if-open", "n-1": "says-open", "n-2": "again-or-shut", "n-3": "shut-door" } }],
        });

        expect(result.changed.map((c) => `${c.kind}:${c.id}`).sort()).toEqual(["conversation:talk", "room:shop"]);
        expect(await game.get(projectId, "conversation", "talk")).toEqual({
            ...TALK,
            entry: "if-open",
            nodes: [
                { id: "if-open", type: "branch", if: [{ flag: "door-open" }], then: "says-open", else: "again-or-shut" },
                { id: "says-open", type: "line", speaker: "bartender", text: "Open.", next: "again-or-shut" },
                { id: "again-or-shut", type: "choice", options: [{ text: "Again?", next: "says-open" }, { text: "Shut it.", next: "shut-door" }, { text: "Bye.", next: null }] },
                { id: "shut-door", type: "action", effects: [{ set: "door-open", to: false }], next: "says-open" },
            ],
        });
        expect((await game.get(projectId, "room", "shop")).onStart).toEqual([
            { effects: [{ converse: "talk", at: "says-open" }, { converse: "talk" }] },
        ]);
        expect(await game.lint(projectId)).toEqual(before);
    });

    it("renames an improv node's outcome and fallback links", async () => {
        const { game, projectId } = await talking();
        await game.save(projectId, "conversation", {
            id: "chat", character: "bartender", entry: "improv",
            nodes: [
                { id: "improv", type: "improv", persona: "A barkeep.", goal: "Chat.", mustSay: [], mustNotReveal: [], escalation: [], outcomes: [{ id: "won", when: "he wins", effects: [], next: "n-1" }], turnLimit: 5, canned: "Hm.", fallback: { line: "Hm.", effects: [], next: "n-1" } },
                { id: "n-1", type: "line", speaker: "bartender", text: "Fine.", next: null },
            ],
        } as Conversation);
        await game.call("rename_conversation_nodes", { projectId, conversations: [{ id: "chat", nodes: { "n-1": "fine" } }] });
        const [improv, line] = (await game.get(projectId, "conversation", "chat")).nodes;
        expect(improv).toMatchObject({ id: "improv", outcomes: [{ next: "fine" }], fallback: { next: "fine" } });
        expect(line.id).toBe("fine");
    });

    it("lets two nodes swap ids", async () => {
        const { game, projectId } = await talking();
        await game.call("rename_conversation_nodes", { projectId, conversations: [{ id: "talk", nodes: { "n-1": "n-3", "n-3": "n-1" } }] });
        const { nodes } = await game.get(projectId, "conversation", "talk");
        expect(nodes.map((n) => [n.id, n.type])).toEqual([["start", "branch"], ["n-3", "line"], ["n-2", "choice"], ["n-1", "action"]]);
        expect(nodes[3]).toMatchObject({ next: "n-3" });
    });

    it("renames several conversations, each start following its own conversation's names", async () => {
        const { game, projectId } = await talking();
        await game.save(projectId, "conversation", {
            id: "other", character: "bartender", entry: "n-1",
            nodes: [
                { id: "n-1", type: "line", speaker: "bartender", text: "Else.", next: "n-2" },
                { id: "n-2", type: "action", effects: [{ converse: "talk", at: "n-1" }], next: null },
            ],
        });
        await game.save(projectId, "room", room("shop", [COUNTER], {
            onStart: [{ effects: [{ converse: "talk", at: "n-1" }, { converse: "other", at: "n-1" }, { converse: "other", at: "n-2" }] }],
        }));

        await game.call("rename_conversation_nodes", {
            projectId,
            conversations: [{ id: "talk", nodes: { "n-1": "says-open" } }, { id: "other", nodes: { "n-1": "says-else" } }],
        });

        expect((await game.get(projectId, "room", "shop")).onStart).toEqual([
            { effects: [{ converse: "talk", at: "says-open" }, { converse: "other", at: "says-else" }, { converse: "other", at: "n-2" }] },
        ]);
        expect(await game.get(projectId, "conversation", "other")).toMatchObject({
            entry: "says-else",
            nodes: [{ id: "says-else", next: "n-2" }, { id: "n-2", effects: [{ converse: "talk", at: "says-open" }] }],
        });
        expect((await game.get(projectId, "conversation", "talk")).nodes.map((n) => n.id)).toEqual(["start", "says-open", "n-2", "n-3"]);
    });

    it.each([{}, { "n-2": "n-2" }])("changes nothing when no id changes: %j", async (nodes) => {
        const { game, projectId } = await talking();
        const before = await rows(projectId);
        expect(await game.call("rename_conversation_nodes", { projectId, conversations: [{ id: "talk", nodes }] })).toMatchObject({ changed: [] });
        expect(await rows(projectId)).toEqual(before);
    });

    it.each([
        ["a taken id", [{ id: "talk", nodes: { "n-1": "n-2" } }], /would have two nodes "n-2"/],
        ["one id for two nodes", [{ id: "talk", nodes: { "n-1": "x", "n-3": "x" } }], /would have two nodes "x"/],
        ["a node the conversation lacks", [{ id: "talk", nodes: { nope: "x" } }], /has no node "nope"/],
        ["a conversation the game lacks", [{ id: "talk", nodes: { "n-1": "x" } }, { id: "nope", nodes: {} }], /no conversation "nope"/],
        ["a conversation given twice", [{ id: "talk", nodes: { "n-1": "x" } }, { id: "talk", nodes: { "n-3": "y" } }], /given twice/],
        ["an invalid id", [{ id: "talk", nodes: { "n-1": " x" } }], /cannot start or end with a space/],
    ])("refuses %s, changing nothing", async (_, conversations, reason) => {
        const { game, projectId } = await talking();
        const before = await rows(projectId);
        expect(await game.refusal("rename_conversation_nodes", { projectId, conversations })).toMatch(reason);
        expect(await rows(projectId)).toEqual(before);
    });
});
