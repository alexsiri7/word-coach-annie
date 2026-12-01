// Acceptance tests for openspec/specs/game-export (#1501), one per scenario. Each is `it.fails`
// until #1507 makes it pass; then it becomes `it`. The bundle has the layout the engine loads a
// game from (alexsiri7/punland docs/ARCHITECTURE.md, "Bundles"): content files as in its
// frontend/src/content, items by id with the start items.
import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/api-auth", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/lib/api-auth")>();
    return { ...actual, getCurrentUserId: vi.fn(() => null as string | null) };
});
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
vi.mock("@/lib/storage/object-storage", async (importOriginal) =>
    (await import("./game-acceptance")).fakeStorage(await importOriginal()));

import { inflateRawSync } from "node:zlib";
import { CONTENT, COUNTER, DOOR, FLYER, PROTAGONIST, app, improvNode, json, model, room, seededGame, unreachableEnding, type Hotspot, type Room } from "./game-acceptance";
import { PUNLAND_URL, draftFiles, draftLink, roomOfCharacter } from "@/lib/game/play";

describe("game-export", () => {
    describe("Requirement: The bundle", () => {
        it("Exporting a game", async () => {
            const { game, projectId } = await seededGame();
            const improv = improvNode({ mustSay: [{ text: "The kitchen always needs a pair of paws.", unlessHas: "map" }] });
            await game.save(projectId, "conversation", { id: "bartender-talk", character: "bartender", entry: "improv", nodes: [improv] });

            await game.save(projectId, "model", model("object/flyer", { status: "in progress" }));

            const { files } = await game.exportGame(projectId);

            // The engine's readManifest: a game id, its name, a "<major>.<minor>" version and every other file.
            expect(json(files, "manifest.json")).toEqual({
                game: "tune-street",
                name: "Tune Street",
                schemaVersion: "1.0",
                start: { room: "street", items: [] },
                files: files.map((f) => f.path).filter((path) => path !== "manifest.json"),
            });
            expect(json(files, `${CONTENT}/worlds.json`)).toEqual({ worlds: [{ id: "street", name: "Street", start: "street" }] });
            expect(json(files, `${CONTENT}/items.json`)).toEqual({
                start: [], items: { map: { name: "Map", noUse: "That doesn't need a map." } },
            });
            expect(json(files, `${CONTENT}/characters.json`)).toEqual({
                protagonist: { name: PROTAGONIST, model: "character/bartender" },
                characters: [{ id: "bartender", name: "Bartender", model: "character/bartender" }],
            });
            expect(json(files, `${CONTENT}/objects.json`)).toEqual({ objects: [{ id: "flyer", name: "Flyer", model: "object/flyer" }] });
            expect(json(files, `${CONTENT}/stats.json`)).toEqual({ stats: [{ id: "followers", name: "Followers", start: 0 }] });
            expect(json(files, `${CONTENT}/acts.json`)).toEqual({
                acts: [{ id: "1", name: "Act 1", goals: [{ id: "enter-shop", name: "Get into the shop" }] }],
            });
            expect(files.map((f) => f.path)).toEqual(expect.arrayContaining([
                `${CONTENT}/rooms/street.json`,
                `${CONTENT}/rooms/shop.json`,
                "assets/models.json",
                "characters/bartender.json",
            ]));
            // The registry in the engine's shape: the file and height sit under model3d.
            // A model not yet final is the engine's placeholder.
            expect(json(files, "assets/models.json")).toEqual({
                models: expect.arrayContaining([
                    { id: "object/flyer", kind: "object", model3d: { file: "models/objects/flyer.glb", placeholder: true } },
                    { id: "scene/street", kind: "scene", model3d: { file: "models/scenes/street.glb", placeholder: false } },
                    { id: "character/bartender", kind: "character", model3d: { file: "models/characters/bartender.glb", placeholder: false, height: 1.55 } },
                ]),
            });
            // The improv node's character sheet, in the engine's shape; what the character knows goes in the sheet's text.
            const sheet = json(files, "characters/bartender.json") as Record<string, unknown>;
            expect(Object.keys(sheet).sort()).toEqual(["canned", "goal", "must_say", "name", "sheet"]);
            // The engine's backend reads must_say as line and unless_carrying (punland_api/characters.py).
            expect(sheet.must_say).toEqual([{ line: "The kitchen always needs a pair of paws.", unless_carrying: "map" }]);
            expect(sheet).toMatchObject({ name: "Bartender", goal: improv.goal, canned: improv.canned });
            expect(sheet.sheet).toEqual(expect.stringContaining(improv.persona));
            expect(sheet.sheet).toEqual(expect.stringContaining(improv.knows));
            // The model files stay in the engine's repository: the registry names them, the bundle holds none.
            expect(files.filter((f) => f.path.startsWith("frontend/public/") || f.encoding === "base64")).toEqual([]);
        });
    });

    describe("Requirement: Rooms as authored", () => {
        it("Exporting rooms with a character and an exit", async () => {
            const { game, projectId } = await seededGame();
            const bar: Hotspot = {
                id: "bar", name: "bar", verb: "Look at", target: { entity: "bartender", at: { x: 500, y: 600 } }, walkTo: { x: 640, y: 600 },
                interactions: [{ verb: "talk", effects: [{ say: "Hello.", by: "bartender" }] }],
            };
            const out: Hotspot = {
                id: "out", name: "out", verb: "Look at", target: { node: "out" }, walkTo: { x: 640, y: 600 },
                interactions: [{ verb: "go", effects: [{ goTo: "street", at: { x: 1000, y: 600 } }] }],
            };
            await game.save(projectId, "room", room("street", [FLYER, DOOR, bar]));
            await game.save(projectId, "room", room("shop", [COUNTER, out]));

            const { files } = await game.exportGame(projectId);

            const street = json<Omit<Room, "id">>(files, `${CONTENT}/rooms/street.json`);
            expect(street.hotspots.find((h) => h.id === "bar")).toEqual(bar);
            const shop = json<Omit<Room, "id">>(files, `${CONTENT}/rooms/shop.json`);
            expect(shop.hotspots.find((h) => h.id === "out")?.interactions).toEqual(out.interactions);
        });
    });

    describe("Requirement: Deterministic output", () => {
        it("Exporting twice", async () => {
            const { game, projectId } = await seededGame();

            const first = await game.exportGame(projectId);
            const second = await game.exportGame(projectId);

            expect(second).toEqual(first);
            const paths = first.files.map((f) => f.path);
            expect(paths).toEqual([...paths].sort());
        });
    });

    describe("Requirement: Lint gate", () => {
        it("Exporting a broken game", async () => {
            const { game, projectId } = await seededGame();
            await unreachableEnding(game, projectId);

            const reason = await game.refusal("export_game", { projectId });

            expect(reason).toContain("ending-a");
        });
    });

    describe("Requirement: Engine compatibility", () => {
        it("Several outcomes in an improv node", async () => {
            const { game, projectId } = await seededGame();
            await game.save(projectId, "conversation", {
                id: "bartender-talk", character: "bartender", entry: "pitch",
                nodes: [improvNode({
                    id: "pitch",
                    outcomes: [
                        { id: "promised", when: "she promises to put in a word", effects: [], next: null },
                        { id: "refused", when: "she will not help", effects: [], next: null },
                    ],
                })],
            });

            const reason = await game.refusal("export_game", { projectId });

            expect(reason).toContain("pitch");
            expect(reason).toContain("outcome");
        });
    });

    describe("Requirement: Getting the bundle", () => {
        it("An agent exports a game", async () => {
            const { game, projectId } = await seededGame();

            const bundle = await game.exportGame(projectId);

            const download = await app.exportGame(projectId);
            expect(download.status).toBe(200);
            expect(download.body).toEqual(bundle);
        });
    });

    describe("Requirement: Playing a draft", () => {
        it("Playing a conversation", async () => {
            // The seeded bartender stands at the shop's counter.
            const { game, projectId } = await seededGame();

            const files = draftFiles((await game.exportGame(projectId)).files);
            const at = roomOfCharacter(files, "bartender");
            const link = await draftLink(files, { room: at!, talk: "bartender" });

            expect(at).toBe("shop");
            expect(link.startsWith(`${PUNLAND_URL}#draft=`)).toBe(true);
            const draft = JSON.parse(inflateRawSync(Buffer.from(link.split("#draft=")[1], "base64url")).toString("utf8"));
            expect(draft.start).toEqual({ room: "shop", talk: "bartender" });
            expect(Object.keys(draft.files).some((path) => path.startsWith("characters/"))).toBe(false);
            expect(draft.files[`${CONTENT}/rooms/shop.json`].hotspots).toContainEqual(COUNTER);
        });

        it("Playing a broken draft", async () => {
            const { game, projectId } = await seededGame();
            await unreachableEnding(game, projectId);

            const res = await app.exportGame(projectId);

            expect(res.status).toBe(400);
            expect(res.body.error).toContain("ending-a");
        });
    });
});
