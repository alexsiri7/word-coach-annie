import { describe, it, expect } from "vitest";
import { bundleFilesOf } from "@/lib/game/bundle";
import { engineFindings, engineIssues } from "@/lib/game/engine";
import { exportGame } from "@/lib/game/export";
import { lintGame } from "@/lib/game/lint";
import { GameObjectEntrySchema, type GameObjectEntry } from "@/schemas/game-objects";

const e = (kind: string, object: object) => GameObjectEntrySchema.parse({ kind, object }) as GameObjectEntry;
const floor = [{ x: 0, y: 500 }, { x: 1280, y: 500 }, { x: 1280, y: 640 }, { x: 0, y: 640 }];
const room = (id: string, world: string, hotspots: object[] = []) =>
    e("room", { id, world, model: "scene/s", label: id, place: { verb: "In", name: id }, hint: "", start: { x: 640, y: 600 }, walkable: floor, hotspots });
const bell = { id: "bell", name: "Bell", verb: "Ring", target: { node: "bell" }, walkTo: { x: 640, y: 600 }, interactions: [{ verb: "look", effects: [{ reachGoal: "done" }] }] };
const game = [
    e("model", { id: "scene/s", kind: "scene", file: "models/scenes/s.glb", artSpec: { prompt: "", notes: "", referenceImages: [] }, status: "final" }),
    e("model", { id: "character/c", kind: "character", file: "models/characters/c.glb", artSpec: { prompt: "", notes: "", referenceImages: [] }, status: "final" }),
    e("world", { id: "street", name: "Street", start: "street" }),
    e("game", { id: "game", name: "G", start: { room: "street", items: [] }, protagonist: { name: "P", model: "character/c" } }),
    e("act", { id: "1", name: "One", goals: [{ id: "done", name: "Done" }] }),
    room("street", "street", [bell]),
];
/** The dream world starts in the street, a room of another world: only the engine's validator checks that. */
const dream = [e("world", { id: "dream", name: "Dream", start: "street" })];
const ENGINE_PROBLEM = "content/worlds.json worlds[1].start: is a room in another world";

const engineErrors = (entries: GameObjectEntry[]) => lintGame(entries).errors.filter((f) => f.message.startsWith("the game refuses"));

describe("the engine's validator in the linter and the export", () => {
    it("finds nothing in a game the engine plays", () => {
        expect(lintGame(game).errors).toEqual([]);
        expect(engineIssues(bundleFilesOf(game) ?? [])).toEqual([]);
    });

    it("reports a problem only the engine checks as a lint error, at the object and field, in the engine's words", () => {
        expect(lintGame([...game, ...dream]).errors.filter((f) => !f.message.startsWith("the game refuses"))).toEqual([]);
        expect(engineErrors([...game, ...dream])).toEqual([
            { severity: "error", message: `the game refuses ${ENGINE_PROBLEM}`, object: { kind: "world", id: "dream" }, field: "start" },
        ]);
    });

    it("refuses the export with the validator's message", () => {
        const entries = [...game, ...dream];
        expect(exportGame(entries, lintGame(entries))).toEqual({ refused: [`world "dream" at start: the game refuses ${ENGINE_PROBLEM}`] });
        // Checked again on the bytes it would give, whatever the lint said.
        expect(exportGame(entries, { errors: [], warnings: [] })).toEqual({ refused: [ENGINE_PROBLEM] });
    });

    it("says a problem the linter also finds once in the editor, and in the engine's words in the refusal", () => {
        const zoom = { ...bell, id: "zoom", interactions: [{ verb: "look", effects: [{ zoom: "bell" }] }] };
        const entries = [...game.filter((entry) => entry.kind !== "room"), room("street", "street", [bell, zoom])];
        const { errors } = lintGame(entries);
        expect(errors.map((f) => `${f.field}: ${f.message}`)).toEqual([
            'hotspots[zoom].interactions[0].effects[0]: zoom: zooms in with no "zoom out" after it, so the camera would stay in',
        ]);
        const result = exportGame(entries, { errors, warnings: [] });
        expect("refused" in result && result.refused).toEqual([
            expect.stringContaining("zooms in with no \"zoom out\""),
            "content/rooms/street.json hotspots[1].interactions[0].effects: zooms in with no `zoomOut` after it: the camera would stay in",
        ]);
    });

    it("names a hotspot by its id, an item by its id, and an act in play order", () => {
        const knock = { ...bell, id: "knock", interactions: [{ verb: "look", effects: [{ wait: 0 }] }] };
        const entries = [
            ...game.filter((entry) => entry.kind !== "act" && entry.kind !== "room"),
            room("street", "street", [bell, knock]),
            e("item", { id: "key.old", name: "Old key", noUse: "No.", uses: [{ item: "key.old", effects: [{ wait: 0 }] }] }),
            e("act", { id: "2", name: "Two", goals: [] }),
            e("act", { id: "1", name: "One", goals: [{ id: "done", name: "Done" }], next: [{ act: "2" }] }),
        ];
        expect(engineErrors(entries).map((f) => `${f.object.kind} ${f.object.id} ${f.field}: ${f.message}`)).toEqual([
            "act 2 goals: the game refuses content/acts.json acts[1].goals: must list at least one goal",
            expect.stringMatching(/^item key\.old uses\[0\]\.effects\[0\]\.wait: the game refuses content\/items.json items\.key\.old\.uses\[0\]\.effects\[0\]\.wait: must be more than 0/),
            expect.stringMatching(/^room street hotspots\[knock\]\.interactions\[0\]\.effects\[0\]\.wait: the game refuses content\/rooms\/street.json hotspots\[1\]\.interactions\[0\]\.effects\[0\]\.wait: must be more than 0/),
        ]);
    });

    it("surfaces validator warnings (such as says lines with digits) without refusing export", () => {
        const gameWithDigits = [
            ...game.filter((entry) => entry.kind !== "game"),
            e("game", {
                id: "game",
                name: "G",
                start: { room: "street", items: [] },
                protagonist: { name: "P", model: "character/c" },
                says: [{ text: "Score is 100." }],
            }),
        ];
        const validatorWarnings = engineFindings(gameWithDigits).filter((f) => f.severity === "warning");
        expect(validatorWarnings).toEqual([
            {
                severity: "warning",
                message: expect.stringContaining("content/says.json says[0].text: contains digits"),
                object: { kind: "game", id: "game" },
                field: "says[0].text",
            },
        ]);
        const lint = lintGame(gameWithDigits);
        expect(lint.errors).toEqual([]);
        expect(lint.warnings.filter((w) => w.field === "says[0].text")).toHaveLength(1);
        expect("bundle" in exportGame(gameWithDigits, lint)).toBe(true);
    });
});
