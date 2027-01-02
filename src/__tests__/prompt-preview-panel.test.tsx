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

    it("does not offer 'ran' in the state condition picker", async () => {
        await act(async () => {
            root.render(
                <PromptPreview
                    projectId="p1"
                    character={CHARACTER}
                    refs={REFS}
                    prepare={async () => ({ ok: true })}
                    createClient={() => ({ render: vi.fn(), terminate: vi.fn() })}
                />,
            );
        });

        const addBtn = [...container.querySelectorAll("button")].find((b) =>
            b.textContent?.includes("Add state condition"),
        )!;
        await act(async () => {
            addBtn.click();
        });

        const kindSelect = container.querySelector<HTMLSelectElement>('select[aria-label="State condition 1: kind"]')!;
        const values = [...kindSelect.options].map((o) => o.value);
        expect(values).not.toContain("ran");
    });

    it("renders finished exports with picker changes made while exporting and never cancels an in-flight export", async () => {
        let resolveFirstExport!: () => void;
        let resolveSecondExport!: () => void;
        let fetchCount = 0;
        vi.stubGlobal(
            "fetch",
            vi.fn(
                () =>
                    new Promise((resolve) => {
                        fetchCount += 1;
                        const finish = () =>
                            resolve({
                                ok: true,
                                status: 200,
                                headers: new Headers(),
                                json: async () => bundle,
                            });
                        if (fetchCount === 1) resolveFirstExport = finish;
                        else resolveSecondExport = finish;
                    }),
            ),
        );

        const renderCalls: Array<{ facts: { deals?: Record<string, { id: string; state: string }[]> } }> = [];
        const client: PromptWorkerClient = {
            render: vi.fn(async (payload) => {
                renderCalls.push(payload as (typeof renderCalls)[number]);
                return makeResult(`Prompt #${renderCalls.length}`);
            }),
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

        // First preview: tick Asked while export is in-flight.
        await act(async () => {
            showButton().click();
        });
        await vi.waitFor(() => expect(fetchCount).toBe(1));
        const askedBox = container.querySelector<HTMLInputElement>('input[aria-label="vouch: Asked"]')!;
        await act(async () => {
            askedBox.click();
        });
        await act(async () => {
            resolveFirstExport();
        });
        await vi.waitFor(() => expect(renderCalls).toHaveLength(1));
        expect(renderCalls[0].facts.deals?.["third-crow"]?.[0]?.state).toBe("stated");

        // Second preview: uncheck Asked while second export is in-flight (wait past debounce window too).
        await act(async () => {
            showButton().click();
        });
        await vi.waitFor(() => expect(fetchCount).toBe(2));
        await act(async () => {
            askedBox.click();
        });
        await new Promise((r) => setTimeout(r, 300));
        expect(renderCalls).toHaveLength(1);
        await act(async () => {
            resolveSecondExport();
        });
        await vi.waitFor(() => expect(renderCalls).toHaveLength(2));
        expect(renderCalls[1].facts.deals?.["third-crow"]?.[0]?.state).toBe("unrevealed");
    });

    it("clears previous output on worker error, re-enables preview, retries with a new worker, and handles rejected json/save reads", async () => {
        let jsonRejects = false;
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => ({
                ok: true,
                status: 200,
                headers: new Headers(),
                json: async () => {
                    if (jsonRejects) throw new Error("Corrupt export stream");
                    return bundle;
                },
            })),
        );

        let workerIndex = 0;
        const client1: PromptWorkerClient = {
            render: vi
                .fn()
                .mockResolvedValueOnce(makeResult("Initial system prompt"))
                .mockRejectedValueOnce(new Error("Pyodide crashed")),
            terminate: vi.fn(),
        };
        const client2: PromptWorkerClient = {
            render: vi.fn(async () => makeResult("Recovered prompt")),
            terminate: vi.fn(),
        };
        const createClient = vi.fn(() => {
            workerIndex += 1;
            return workerIndex === 1 ? client1 : client2;
        });

        await act(async () => {
            root.render(
                <PromptPreview
                    projectId="p1"
                    character={CHARACTER}
                    refs={REFS}
                    prepare={async () => ({ ok: true })}
                    createClient={createClient}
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

        // Second render fails in worker: error shown, previous result cleared, button idle, worker terminated.
        await act(async () => {
            showButton().click();
        });
        await vi.waitFor(() => {
            expect(container.querySelector('[role="alert"]')?.textContent).toContain("Pyodide crashed");
        });
        expect(container.querySelector('[data-testid="prompt-preview-result"]')).toBeNull();
        expect(showButton().disabled).toBe(false);
        expect(showButton().textContent).toContain("Show what they're told");
        expect(client1.terminate).toHaveBeenCalledTimes(1);

        // Retry creates a new worker and restores result.
        const retryBtn = [...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Retry")!;
        await act(async () => {
            retryBtn.click();
        });
        await vi.waitFor(() => {
            expect(container.querySelector('[data-testid="prompt-preview-system"]')?.textContent).toBe("Recovered prompt");
        });
        expect(createClient).toHaveBeenCalledTimes(2);

        // Rejected res.json() returns to idle and reports the error.
        jsonRejects = true;
        await act(async () => {
            showButton().click();
        });
        await vi.waitFor(() => {
            expect(container.querySelector('[role="alert"]')?.textContent).toContain("Corrupt export stream");
        });
        expect(showButton().disabled).toBe(false);
        expect(container.querySelector('[data-testid="prompt-preview-result"]')).toBeNull();

        // Rejected file.text() during save upload shows error in saveProblem alert.
        const fileInput = container.querySelector<HTMLInputElement>('input[aria-label="Upload play save"]')!;
        const badFile = new File(["{}"], "save.json", { type: "application/json" });
        Object.defineProperty(badFile, "text", { value: async () => { throw new Error("Disk read failed"); } });
        Object.defineProperty(fileInput, "files", { value: [badFile], configurable: true });
        await act(async () => {
            fileInput.dispatchEvent(new Event("change", { bubbles: true }));
        });
        await vi.waitFor(() => {
            expect(container.querySelector('[role="alert"]')?.textContent).toContain("Disk read failed");
        });
    });

    it("forwards loaded save state to facts and re-renders when a new save has the same label", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => ({
                ok: true,
                status: 200,
                headers: new Headers(),
                json: async () => bundle,
            })),
        );

        const renderedFacts: Array<{ carrying: string[]; flags: Record<string, unknown> }> = [];
        const client: PromptWorkerClient = {
            render: vi.fn(async (payload) => {
                renderedFacts.push(payload.facts as { carrying: string[]; flags: Record<string, unknown> });
                return makeResult(`Save render #${renderedFacts.length}`);
            }),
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

        const saveArea = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Paste play save JSON"]')!;
        const loadBtn = [...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Load save")!;
        const setTextarea = (value: string) => {
            const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
            setter.call(saveArea, value);
            saveArea.dispatchEvent(new Event("input", { bubbles: true }));
        };

        await act(async () => {
            setTextarea(
                JSON.stringify({
                    version: 1,
                    room: "pub",
                    savedAt: "2026-12-31T10:00:00Z",
                    act: "1",
                    inventory: { items: ["mayors-rosette"], pickedUp: ["mayors-rosette"] },
                    flags: { fromSave: true },
                }),
            );
        });
        await act(async () => {
            loadBtn.click();
        });
        await act(async () => {
            showButton().click();
        });
        await vi.waitFor(() => expect(renderedFacts).toHaveLength(1));
        expect(renderedFacts[0].carrying).toEqual(["mayors-rosette"]);
        expect(renderedFacts[0].flags.fromSave).toBe(true);

        // Load a second save with the exact same label (same act, room, savedAt) but different inventory.
        await act(async () => {
            setTextarea(
                JSON.stringify({
                    version: 1,
                    room: "pub",
                    savedAt: "2026-12-31T10:00:00Z",
                    act: "1",
                    inventory: { items: ["mayors-approval"], pickedUp: ["mayors-approval"] },
                    flags: { fromSave: true },
                }),
            );
        });
        await act(async () => {
            loadBtn.click();
        });
        await vi.waitFor(() => expect(renderedFacts).toHaveLength(2));
        expect(renderedFacts[1].carrying).toEqual(["mayors-approval"]);
    });

    it("resets the save file input after upload so the same file can be loaded again after Clear save", async () => {
        await act(async () => {
            root.render(
                <PromptPreview
                    projectId="p1"
                    character={CHARACTER}
                    refs={REFS}
                    prepare={async () => ({ ok: true })}
                    createClient={() => ({ render: vi.fn(), terminate: vi.fn() })}
                />,
            );
        });

        const fileInput = container.querySelector<HTMLInputElement>('input[aria-label="Upload play save"]')!;
        const saveJson = JSON.stringify({
            version: 1,
            room: "pub",
            savedAt: "2026-12-31T10:00:00Z",
            act: "1",
        });
        const file = new File([saveJson], "save.json", { type: "application/json" });
        Object.defineProperty(file, "text", { value: async () => saveJson });
        Object.defineProperty(fileInput, "files", { value: [file], configurable: true });
        let valueWasReset = false;
        Object.defineProperty(fileInput, "value", {
            get: () => (valueWasReset ? "" : "C:\\fakepath\\save.json"),
            set: (v: string) => {
                if (v === "") valueWasReset = true;
            },
            configurable: true,
        });

        await act(async () => {
            fileInput.dispatchEvent(new Event("change", { bubbles: true }));
        });
        expect(valueWasReset).toBe(true);
        await vi.waitFor(() => {
            expect(container.textContent).toContain("Clear save");
        });

        valueWasReset = false;
        const clearBtn = [...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Clear save")!;
        await act(async () => {
            clearBtn.click();
        });
        expect(valueWasReset).toBe(true);
    });

    it("removes the shown result and shows the alert when a subsequent pick cannot hold", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => ({
                ok: true,
                status: 200,
                headers: new Headers(),
                json: async () => bundle,
            })),
        );
        const client: PromptWorkerClient = {
            render: vi.fn(async () => makeResult("Initial system prompt")),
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

        await act(async () => {
            showButton().click();
        });
        await vi.waitFor(() => {
            expect(container.querySelector('[data-testid="prompt-preview-result"]')).not.toBeNull();
        });

        const addBtn = [...container.querySelectorAll("button")].find((b) =>
            b.textContent?.includes("Add state condition"),
        )!;
        await act(async () => {
            addBtn.click();
        });
        await act(async () => {
            addBtn.click();
        });
        const kind2 = container.querySelector<HTMLSelectElement>('select[aria-label="State condition 2: kind"]')!;
        await act(async () => {
            kind2.value = "not";
            kind2.dispatchEvent(new Event("change", { bubbles: true }));
        });

        await vi.waitFor(() => {
            expect(container.querySelector('[role="alert"]')?.textContent).toContain(
                "these conditions can't all hold at once",
            );
        });
        expect(container.querySelector('[data-testid="prompt-preview-result"]')).toBeNull();
        expect(container.querySelector('table[aria-label="Deal states in this preview"]')).toBeNull();
    });
});
