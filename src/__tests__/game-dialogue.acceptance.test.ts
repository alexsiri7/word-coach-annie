// Acceptance tests for openspec/specs/game-dialogue (#1501), one per scenario. The visual
// editor's scenarios are in e2e/integration.spec.ts (#1505).
import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/api-auth", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/lib/api-auth")>();
    return { ...actual, getCurrentUserId: vi.fn(() => null as string | null) };
});
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
vi.mock("@/lib/storage/object-storage", async (importOriginal) =>
    (await import("./game-acceptance")).fakeStorage(await importOriginal()));

import {
    app, appRefusal, improvNode, json, seededGame,
    type Condition, type Conversation, type DialogueNode, type GameClient, type PreviewResult, type PreviewStep,
} from "./game-acceptance";

function drinks(waterWhen?: Condition[]): Conversation {
    return {
        id: "drinks",
        character: "bartender",
        entry: "l1",
        nodes: [
            { id: "l1", type: "line", speaker: "bartender", text: "What'll it be?", next: "c1" },
            { id: "c1", type: "choice", options: [{ text: "Water", when: waterWhen, next: "l2" }, { text: "Juice", next: "l3" }] },
            { id: "l2", type: "line", speaker: "bartender", text: "Water it is.", next: null },
            { id: "l3", type: "line", speaker: "bartender", text: "Juice it is.", next: null },
        ],
    };
}

function preview(game: GameClient, projectId: string, conversationId: string, steps: PreviewStep[], state?: { items?: string[] }) {
    return game.call<PreviewResult>("preview_conversation", { projectId, conversationId, steps, state });
}

describe("game-dialogue", () => {
    describe("Requirement: Dialogue graphs", () => {
        it("A scripted exchange", async () => {
            const { game, projectId } = await seededGame();
            await game.save(projectId, "conversation", drinks());

            const played = await preview(game, projectId, "drinks", [{ choose: 1 }]);

            expect(played.transcript.map((line) => line.text)).toEqual(["What'll it be?", "Juice it is."]);
            expect(played.ended).toBe(true);
        });

        it("A choice with a condition", async () => {
            const { game, projectId } = await seededGame();
            await game.save(projectId, "conversation", drinks([{ has: "map" }]));

            const played = await preview(game, projectId, "drinks", [], { items: [] });

            expect(played.awaiting).toEqual({ nodeId: "c1", kind: "choice", options: [{ index: 1, text: "Juice" }] });
        });
    });

    describe("Requirement: Improv nodes", () => {
        it("Defining an improv goal", async () => {
            const { game, projectId } = await seededGame();
            await game.save(projectId, "flag", { id: "staying" });
            await game.save(projectId, "conversation", {
                id: "stay", character: "bartender", entry: "improv",
                nodes: [improvNode({
                    outcomes: [{ id: "stays", when: "she believes he is staying", effects: [{ set: "staying", to: true }], next: null }],
                })],
            });

            const reached = await preview(game, projectId, "stay", []);
            expect(reached.awaiting).toMatchObject({ nodeId: "improv", kind: "improv", outcomes: expect.arrayContaining(["stays"]) });

            const done = await preview(game, projectId, "stay", [{ outcome: "stays" }]);
            expect(done.effects).toEqual([{ set: "staying", to: true }]);
            expect(done.ended).toBe(true);
        });

        it("A conversation that cannot get stuck", async () => {
            const { game, projectId } = await seededGame();
            await game.save(projectId, "conversation", {
                id: "later", character: "bartender", entry: "improv",
                nodes: [
                    improvNode({ fallback: { effects: [], next: "later" } }),
                    { id: "later", type: "line", speaker: "bartender", text: "Come back later", next: null },
                ],
            });

            const fellBack = await preview(game, projectId, "later", [{ outcome: "fallback" }]);

            expect(fellBack.transcript.map((line) => line.text)).toContain("Come back later");
            expect(fellBack.ended).toBe(true);
            const reason = await game.saveRefusal(projectId, "conversation", {
                id: "unlimited", character: "bartender", entry: "pitch", nodes: [improvNode({ id: "pitch", turnLimit: undefined })],
            });
            expect(reason).toContain("pitch");
        });

        it("A character who knows how things stand", async () => {
            const { game, projectId } = await seededGame();
            const guitar = [{ id: "enter-shop", name: "Get into the shop" }, { id: "working-guitar", name: "Fix the cat's guitar" }];
            await game.save(projectId, "act", { id: "1", name: "Act 1", goals: guitar });
            await game.save(projectId, "character", {
                id: "bartender", name: "Bartender", model: "character/bartender",
                triggers: [{ id: "fixed", condition: "she hears the guitar works", ask: "Listen to my guitar now!", onFire: [{ effects: [{ reachGoal: "working-guitar" }] }] }],
            });
            const brief = [
                { text: "The cat's guitar works now: you heard it.", when: [{ goal: "working-guitar" }] },
                { text: "The cat's guitar is broken.", when: [{ not: { goal: "working-guitar" } }] },
            ];
            await game.save(projectId, "conversation", { id: "bartender-talk", character: "bartender", entry: "improv", nodes: [improvNode({ brief })] });

            const { files } = await game.exportGame(projectId);

            expect(json(files, "characters/bartender.json").brief).toEqual([
                { line: "The cat's guitar works now: you heard it.", when: [{ goal: "working-guitar" }] },
                { line: "The cat's guitar is broken.", when: [{ not: { goal: "working-guitar" } }] },
            ]);
        });
    });

    describe("Requirement: Agent access", () => {
        it("An agent writes a conversation", async () => {
            const { game, projectId } = await seededGame();

            await game.save(projectId, "conversation", drinks());

            const saved = (await app.objects(projectId, "conversation")).find((c) => c.id === "drinks");
            expect(saved?.nodes).toEqual(drinks().nodes);
            const dance = { id: "l1", type: "dance", next: null } as unknown as DialogueNode;
            const invalid: Conversation = { ...drinks(), nodes: [dance] };
            expect(await game.saveRefusal(projectId, "conversation", invalid)).toBe(await appRefusal(projectId, "conversation", invalid));
        });
    });
});
