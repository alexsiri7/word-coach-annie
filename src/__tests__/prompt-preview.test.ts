import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import {
    previewContent,
    previewDeals,
    previewFacts,
    previewState,
    readSave,
    type ExportFile,
    type StatePick,
} from "@/lib/game/prompt-preview";
import type { PromptRenderResult } from "@/components/game-editor/prompt-preview";

interface Renderer {
    render: (payload: {
        files: ExportFile[];
        character: string;
        facts: unknown;
        reply: string;
    }) => Promise<PromptRenderResult>;
}

const BUNDLE_PATH = join(process.cwd(), "e2e", "fixtures", "prompt-preview-bundle.json");
const PUBLIC_PROMPT_DIR = join(process.cwd(), "public", "punland-prompt");

function loadBundle(): ExportFile[] {
    const raw = JSON.parse(readFileSync(BUNDLE_PATH, "utf8")) as { files: ExportFile[] };
    return raw.files;
}

describe("prompt-preview state & saves", () => {
    const files = loadBundle();
    const parsed = previewContent(files);

    it("loads the fixture bundle without content issues", () => {
        expect(parsed.issues).toEqual([]);
        expect(parsed.content).not.toBeNull();
    });

    it("reports conditions that cannot all hold at once", () => {
        const res = previewState(parsed.content!, "third-crow", {
            act: "1",
            conditions: [{ has: "mayors-approval" }, { not: { has: "mayors-approval" } }],
            asked: [],
            given: [],
        });
        expect(res).toEqual({ problem: "these conditions can't all hold at once" });
    });

    it("parses both SaveGame JSON and Download my data JSON, and rejects other JSON", () => {
        const save = {
            version: 1 as const,
            room: "pub",
            savedAt: "2026-12-31T10:00:00Z",
            act: "1",
            flags: { tested: true },
        };

        const direct = readSave(JSON.stringify(save));
        expect("saves" in direct).toBe(true);
        if ("saves" in direct) {
            expect(direct.saves).toHaveLength(1);
            expect(direct.saves[0].save).toEqual(save);
            const built = previewState(parsed.content!, "third-crow", {
                act: "1",
                conditions: [],
                asked: [],
                given: [],
                save: direct.saves[0].save,
            });
            expect("state" in built).toBe(true);
            if ("state" in built) {
                expect(built.state.room).toBe("pub");
                expect(built.state.flags.tested).toBe(true);
            }
        }

        const downloadMyData = readSave(
            JSON.stringify({
                account: { id: "u1" },
                saves: [{ slot: "auto", game: save }],
            }),
        );
        expect("saves" in downloadMyData).toBe(true);
        if ("saves" in downloadMyData) {
            expect(downloadMyData.saves).toHaveLength(1);
            expect(downloadMyData.saves[0].label).toContain("auto");
            expect(downloadMyData.saves[0].save).toEqual(save);
        }

        expect("problem" in readSave("{bad")).toBe(true);
        expect("problem" in readSave(JSON.stringify({ saves: [] }))).toBe(true);
        expect("problem" in readSave(JSON.stringify({ hello: "world" }))).toBe(true);
    });
});

describe("prompt-preview acceptance (Pyodide renderer)", () => {
    let renderer: Renderer;
    const files = loadBundle();
    const content = previewContent(files).content!;

    beforeAll(async () => {
        // Load the generated public/punland-prompt/renderer.mjs directly to test the exact assets shipped to the worker.
        const mod = (await import(/* @vite-ignore */ join(PUBLIC_PROMPT_DIR, "renderer.mjs"))) as {
            createRenderer: (base: string) => Promise<Renderer>;
        };
        renderer = await mod.createRenderer(PUBLIC_PROMPT_DIR);
    }, 60_000);

    async function renderPick(picked: StatePick, bundleFiles = files) {
        const built = previewState(content, "third-crow", picked);
        if ("problem" in built) throw new Error(built.problem);
        const deals = previewDeals(content, built.state, "third-crow");
        const factsRes = previewFacts(content, built.state, "third-crow");
        if ("problem" in factsRes) throw new Error(factsRes.problem);
        const rendered = await renderer.render({
            files: bundleFiles,
            character: "third-crow",
            facts: factsRes.facts,
            reply: "Can I play here?",
        });
        return { deals, rendered };
    }

    it.each([
        {
            name: "before asking",
            pick: { act: "1", conditions: [], asked: [], given: [] },
            dealState: "unrevealed",
            expectedLine: "Deal (not stated yet)",
            expectedOffered: ["reveal:vouch"],
        },
        {
            name: "asked, no job",
            pick: { act: "1", conditions: [{ has: "mayors-approval" }], asked: ["vouch"], given: [] },
            dealState: "stated",
            expectedLine: "Deal (not ready yet)",
            extraLine: "He has no honest work here yet.",
            expectedOffered: [],
        },
        {
            name: "ready",
            pick: {
                act: "1",
                conditions: [{ has: "mayors-approval" }, { goal: "hired" }],
                asked: ["vouch"],
                given: [],
            },
            dealState: "ready",
            expectedLine: "Deal (ready, vouch)",
            expectedOffered: ["give:vouch"],
        },
        {
            name: "done",
            pick: { act: "1", conditions: [{ goal: "hired" }], asked: ["vouch"], given: ["vouch"] },
            dealState: "done",
            expectedLine: "You already agreed to",
            expectedOffered: [],
        },
    ])(
        "renders third crow state: $name",
        async ({ pick, dealState, expectedLine, extraLine, expectedOffered }) => {
            const { deals, rendered } = await renderPick(pick);
            expect(deals).toEqual([expect.objectContaining({ id: "vouch", state: dealState })]);
            expect(rendered.unknown).toEqual({});
            expect(rendered.offered).toEqual(expectedOffered);
            if (expectedOffered.length > 0) {
                expect(rendered.tools).toHaveLength(1);
            } else {
                expect(rendered.tools).toEqual([]);
            }
            const lines = rendered.dealLines.vouch ?? [];
            expect(lines.some((line) => line.includes(expectedLine))).toBe(true);
            if (extraLine) {
                expect(lines.some((line) => line.includes(extraLine))).toBe(true);
            }
        },
        30_000,
    );

    it("still renders third-crow when the bundle has more than 50 character sheets", async () => {
        const sheet = files.find((f) => f.path === "characters/third-crow.json")!.content;
        const extraSheets = Array.from({ length: 55 }, (_, i) => ({
            path: `characters/aaa-extra-${String(i).padStart(2, "0")}.json`,
            content: sheet,
        }));
        const bigBundle = [...extraSheets, ...files];
        const { rendered } = await renderPick({ act: "1", conditions: [], asked: [], given: [] }, bigBundle);
        expect(rendered.offered).toEqual(["reveal:vouch"]);
    }, 30_000);
});
