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
                saves: [{ site: "prod", slot: 2, updated_at: "2026-12-31T10:00:00Z", game: save }],
            }),
        );
        expect("saves" in downloadMyData).toBe(true);
        if ("saves" in downloadMyData) {
            expect(downloadMyData.saves).toHaveLength(1);
            expect(downloadMyData.saves[0].label).toContain("prod");
            expect(downloadMyData.saves[0].label).toContain("slot 2");
            expect(downloadMyData.saves[0].save).toEqual(save);
        }

        const ignoredStringMeta = readSave(
            JSON.stringify({
                saves: [{ name: "ignored", slot: "auto", game: save }],
            }),
        );
        expect("saves" in ignoredStringMeta).toBe(true);
        if ("saves" in ignoredStringMeta) {
            expect(ignoredStringMeta.saves[0].label).not.toContain("ignored");
            expect(ignoredStringMeta.saves[0].label).not.toContain("auto");
        }

        expect("problem" in readSave("{bad")).toBe(true);
        expect("problem" in readSave(JSON.stringify({ saves: [] }))).toBe(true);
        expect("problem" in readSave(JSON.stringify({ hello: "world" }))).toBe(true);
    });

    it("places a new game in the character's room while keeping a save's own room", () => {
        const twoRoomFiles = files.map((file) => {
            if (file.path === "manifest.json") {
                const manifest = JSON.parse(file.content);
                return {
                    ...file,
                    content: JSON.stringify({
                        ...manifest,
                        start: { ...manifest.start, room: "alley" },
                        files: [...manifest.files, "content/rooms/alley.json"],
                    }),
                };
            }
            return file;
        });
        const pub = JSON.parse(files.find((f) => f.path === "content/rooms/pub.json")!.content);
        twoRoomFiles.push({
            path: "content/rooms/alley.json",
            content: JSON.stringify({ ...pub, label: "ALLEY", place: { verb: "In", name: "The Alley" }, hotspots: [] }),
        });

        const twoRoomContent = previewContent(twoRoomFiles).content!;
        const fresh = previewState(twoRoomContent, "third-crow", {
            act: "1",
            conditions: [],
            asked: [],
            given: [],
        });
        expect("state" in fresh && fresh.state.room).toBe("pub");

        const saved = previewState(twoRoomContent, "third-crow", {
            act: "1",
            conditions: [],
            asked: [],
            given: [],
            save: { version: 1, room: "alley", savedAt: "2026-12-31T10:00:00Z", act: "1" },
        });
        expect("state" in saved && saved.state.room).toBe("alley");
    });

    it("marks a deal without a reaches goal as done when Given is ticked", () => {
        const noReachesFiles = files.map((file) => {
            if (file.path === "content/characters.json") {
                const chars = JSON.parse(file.content);
                const deal = { ...chars.characters[0].deals[0] };
                delete deal.reaches;
                chars.characters[0].deals[0] = deal;
                return { ...file, content: JSON.stringify(chars) };
            }
            return file;
        });
        const noReachesContent = previewContent(noReachesFiles).content!;
        const built = previewState(noReachesContent, "third-crow", {
            act: "1",
            conditions: [],
            asked: [],
            given: ["vouch"],
        });
        expect("state" in built).toBe(true);
        if ("state" in built) {
            expect(previewDeals(noReachesContent, built.state, "third-crow")).toEqual([
                expect.objectContaining({ id: "vouch", state: "done" }),
            ]);
        }
    });

    it("keeps the picked act and conditions when Given is ticked and rejects contradicting Given toggles", () => {
        const twoActFiles = files.map((file) => {
            if (file.path === "content/acts.json") {
                const acts = JSON.parse(file.content);
                return {
                    ...file,
                    content: JSON.stringify({
                        acts: [
                            { id: "arrive", name: "Arrival", goals: [{ id: "arrival", name: "Arrive" }], next: [{ act: "1" }] },
                            ...acts.acts,
                        ],
                    }),
                };
            }
            return file;
        });
        const twoActContent = previewContent(twoActFiles).content!;
        const built = previewState(twoActContent, "third-crow", {
            act: "arrive",
            conditions: [{ goal: "arrival" }],
            asked: [],
            given: ["vouch"],
        });
        expect("state" in built).toBe(true);
        if ("state" in built) {
            expect(built.state.act).toBe("arrive");
            expect(built.state.goals).toContain("arrival");
            expect(built.state.goals).toContain("lives-here");
        }

        const clash = previewState(parsed.content!, "third-crow", {
            act: "1",
            conditions: [{ not: { goal: "lives-here" } }],
            asked: [],
            given: ["vouch"],
        });
        expect(clash).toEqual({ problem: "these conditions can't all hold at once" });
    });

    it("applies the talk effect and askHint for hint-givers before building facts", () => {
        const hintFiles = files.map((file) => {
            if (file.path === "content/acts.json") {
                const acts = JSON.parse(file.content);
                acts.acts[0].goals[0].hints = [{ after: { asks: 1 }, text: "Ask at the bar." }];
                return { ...file, content: JSON.stringify(acts) };
            }
            if (file.path === "content/characters.json") {
                const chars = JSON.parse(file.content);
                chars.characters[0].givesHints = true;
                return { ...file, content: JSON.stringify(chars) };
            }
            if (file.path === "characters/third-crow.json") {
                const sheet = JSON.parse(file.content);
                sheet.gives_hints = true;
                return { ...file, content: JSON.stringify(sheet) };
            }
            return file;
        });
        const hintContent = previewContent(hintFiles).content!;
        const built = previewState(hintContent, "third-crow", {
            act: "1",
            conditions: [],
            asked: [],
            given: [],
        });
        expect("state" in built).toBe(true);
        if ("state" in built) {
            const factsRes = previewFacts(hintContent, built.state, "third-crow", "Any idea about Honest work?");
            expect("facts" in factsRes).toBe(true);
            if ("facts" in factsRes) {
                expect(factsRes.facts.talked).toContain("third-crow");
                expect(factsRes.facts.met).not.toContain("third-crow");
                expect(factsRes.facts.hint_asks).toEqual({ hired: 1 });
                expect(factsRes.facts.plan?.hints).toEqual([{ id: "hired", step: 0 }]);
            }
        }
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

    async function renderPick(picked: StatePick, bundleFiles = files, reply = "Can I play here?") {
        const built = previewState(content, "third-crow", picked);
        if ("problem" in built) throw new Error(built.problem);
        const deals = previewDeals(content, built.state, "third-crow");
        const factsRes = previewFacts(content, built.state, "third-crow", reply);
        if ("problem" in factsRes) throw new Error(factsRes.problem);
        const rendered = await renderer.render({
            files: bundleFiles,
            character: "third-crow",
            facts: factsRes.facts,
            reply,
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
            const expectedKeys: (keyof PromptRenderResult)[] = [
                "dealLines",
                "done",
                "offered",
                "reply",
                "system",
                "tools",
                "unknown",
            ];
            expect(Object.keys(rendered).sort()).toEqual(expectedKeys);
            expect(typeof rendered.system).toBe("string");
            expect(typeof rendered.reply).toBe("string");
            expect(typeof rendered.done).toBe("boolean");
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
