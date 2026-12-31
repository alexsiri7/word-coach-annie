// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PromptPreview, type PromptRenderResult, type PromptWorkerClient } from "@/components/game-editor/prompt-preview";
import { EMPTY_REFS, type GameRefs } from "@/components/game-editor/rule-editor";
import type { Character } from "@/schemas/game-objects";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bundle = JSON.parse(
    readFileSync(join(process.cwd(), "e2e", "fixtures", "prompt-preview-bundle.json"), "utf8"),
) as { files: { path: string; content: string }[] };

const REFS: GameRefs = {
    ...EMPTY_REFS,
    acts: ["1"],
    goals: ["hired", "lives-here"],
    items: ["mayors-approval", "mayors-rosette"],
    characters: ["third-crow"],
};

const CHARACTER: Character = {
    id: "third-crow",
    name: "Third crow",
    model: "character/crow",
    personality: "Suspicious of outsiders.",
    deals: [
        {
            id: "vouch",
            reaches: "lives-here",
            when: [{ act: "1" }],
            reveal: { line: "Russell Caw doesn't vouch for tourists.", effects: [{ addGoal: "lives-here" }] },
            asks: "honest work here",
            judge: "model",
            say: "I work here.",
            requires: [{ goal: "hired" }],
            gives: { line: "You've got Russell Caw's yes.", effects: [{ reachGoal: "lives-here" }] },
        },
    ],
};

function makeResult(system: string): PromptRenderResult {
    return {
        system,
        reply: "Hello.",
        tools: [],
        offered: [],
        done: false,
        unknown: {},
        dealLines: { vouch: [system] },
    };
}

describe("PromptPreview panel", () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => root.unmount());
        document.body.innerHTML = "";
        vi.unstubAllGlobals();
    });

    const showButton = () =>
        [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Show what they're told"))!;

    it("shows export refusal reasons when the server refuses to export", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => ({
                ok: false,
                status: 400,
                headers: new Headers(),
                json: async () => ({ error: "The game cannot be exported:\nroom \"pub\": missing start" }),
            })),
        );
        const terminate = vi.fn();
        await act(async () => {
            root.render(
                <PromptPreview
                    projectId="p1"
                    character={CHARACTER}
                    refs={REFS}
                    prepare={async () => ({ ok: true })}
                    createClient={() => ({ render: vi.fn(), terminate })}
                />,
            );
        });

        await act(async () => {
            showButton().click();
        });
        await vi.waitFor(() => {
            expect(container.querySelector('[role="alert"]')?.textContent).toContain('room "pub": missing start');
        });
        expect(terminate).not.toHaveBeenCalled();
    });

    it("marks the result out of date after editing the character and terminates the worker on unmount", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => ({
                ok: true,
                status: 200,
                headers: new Headers(),
                json: async () => bundle,
            })),
        );
        const terminate = vi.fn();
        const client: PromptWorkerClient = {
            render: vi.fn(async () => makeResult("Initial system prompt")),
            terminate,
        };

        await act(async () => {
            root.render(
                <PromptPreview
                    projectId="p1"
                    character={CHARACTER}
                    refs={REFS}
                    prepare={async () => ({ ok: true })}
                    createClient={() => client}
                />,
            );
        });

        await act(async () => {
            showButton().click();
        });
        await vi.waitFor(() => {
            expect(container.querySelector('[data-testid="prompt-preview-system"]')?.textContent).toBe(
                "Initial system prompt",
            );
        });
        expect(container.textContent).not.toContain("out of date");

        await act(async () => {
            root.render(
                <PromptPreview
                    projectId="p1"
                    character={{ ...CHARACTER, personality: "Updated voice." }}
                    refs={REFS}
                    prepare={async () => ({ ok: true })}
                    createClient={() => client}
                />,
            );
        });

        expect(container.textContent).toContain("out of date");

        act(() => root.unmount());
        expect(terminate).toHaveBeenCalledTimes(1);
    });

    it("ignores a late worker answer when a newer picker change has already rendered", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => ({
                ok: true,
                status: 200,
                headers: new Headers(),
                json: async () => bundle,
            })),
        );

        let resolveFirst!: (value: PromptRenderResult) => void;
        let resolveSecond!: (value: PromptRenderResult) => void;
        let call = 0;
        const client: PromptWorkerClient = {
            render: vi.fn(
                () =>
                    new Promise<PromptRenderResult>((resolve) => {
                        call += 1;
                        if (call === 1) resolveFirst = resolve;
                        else resolveSecond = resolve;
                    }),
            ),
            terminate: vi.fn(),
        };

        await act(async () => {
            root.render(
                <PromptPreview
                    projectId="p1"
                    character={CHARACTER}
                    refs={REFS}
                    prepare={async () => ({ ok: true })}
                    createClient={() => client}
                />,
            );
        });

        // Start the first render (left pending).
        await act(async () => {
            showButton().click();
        });
        await vi.waitFor(() => expect(call).toBe(1));

        // Toggle "Asked" and let the debounced second render fire while the first is still pending.
        const askedBox = container.querySelector<HTMLInputElement>('input[aria-label="vouch: Asked"]')!;
        await act(async () => {
            askedBox.click();
        });
        await vi.waitFor(() => expect(call).toBe(2));

        // Second render finishes first; first render finishes late and must be ignored.
        await act(async () => {
            resolveSecond(makeResult("Second prompt (asked)"));
        });
        await vi.waitFor(() => {
            expect(container.querySelector('[data-testid="prompt-preview-system"]')?.textContent).toBe(
                "Second prompt (asked)",
            );
        });

        await act(async () => {
            resolveFirst(makeResult("First stale prompt"));
        });
        await act(async () => {
            await Promise.resolve();
        });
        expect(container.querySelector('[data-testid="prompt-preview-system"]')?.textContent).toBe(
            "Second prompt (asked)",
        );
    });
});
