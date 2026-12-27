// Renaming an id (#1821, game-world-model "Renaming an id"): the object or goal and every place
// the game names it change in one go, through the MCP tool and the app's route.
import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/api-auth", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/lib/api-auth")>();
    return { ...actual, getCurrentUserId: vi.fn(() => null as string | null) };
});
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
vi.mock("@/lib/storage/object-storage", async (importOriginal) =>
    (await import("./game-acceptance")).fakeStorage(await importOriginal()));

import { NextRequest } from "next/server";
import { POST } from "@/app/api/projects/[id]/game/objects/[kind]/[objectId]/rename/route";
import { GameActTagsController } from "@/lib/controllers/game-act-tags";
import { objectVersion } from "@/lib/game/object-version";
import { renameInGame, RenameProblem } from "@/lib/game/rename";
import { GameObjectEntrySchema, type GameObjectEntry } from "@/schemas/game-objects";
import { COUNTER, DOOR, FLYER, model, room, seededGame, type GameClient } from "./game-acceptance";
import { testPrisma } from "./setup";

type Changed = { kind: string; id: string };
type Result = { kind: string; id: string; object: Record<string, unknown>; changed: Changed[] };

const rename = (game: GameClient, projectId: string, kind: string, id: string, newId: string) =>
    game.call<Result>("rename_game_object", { projectId, kind, id, newId });
const renameRefusal = (game: GameClient, projectId: string, kind: string, id: string, newId: string) =>
    game.refusal("rename_game_object", { projectId, kind, id, newId });

const byKey = (changed: Changed[]) => changed.map((c) => `${c.kind}:${c.id}`).sort();

/** The project's rows as stored, by kind:key, to check a refusal changed nothing. */
async function rows(projectId: string) {
    const all = await testPrisma.gameObject.findMany({ where: { projectId }, select: { kind: true, key: true, data: true, acts: true }, orderBy: [{ kind: "asc" }, { key: "asc" }] });
    return all;
}

async function postRename(projectId: string, kind: string, objectId: string, body: unknown, headers: Record<string, string> = { "x-csrf-protection": "1" }) {
    const req = new NextRequest(`http://localhost/api/projects/${projectId}/game/objects/${kind}/${objectId}/rename`, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
    });
    const res = await POST(req, { params: Promise.resolve({ id: projectId, kind, objectId }) });
    return { status: res.status, body: await res.json() };
}

describe("rename_game_object", () => {
    it("renames a flag in every rule that reads or sets it: rooms, items, characters, cutscenes, conversations, acts, worlds, watches and puzzles", async () => {
        const { game, projectId } = await seededGame();
        const opened = { flag: "door-open" };
        await game.save(projectId, "item", { id: "key", name: "Key", noUse: "No.", onUse: [{ when: [opened], effects: [{ say: "Open already." }] }], uses: [{ item: "map", when: [{ not: opened }], effects: [{ set: "door-open", to: true }] }] });
        await game.save(projectId, "character", {
            id: "bartender", name: "Bartender", model: "character/bartender",
            situation: [{ when: [opened], text: "Tending bar." }],
            briefs: [{ when: [opened], text: "The door is open." }],
            triggers: [{ id: "shut", condition: "the player asks", when: [opened], onFire: [{ effects: [{ set: "door-open", to: false }] }] }],
        });
        await game.save(projectId, "room", room("shop", [COUNTER], { onStart: [{ when: [opened], effects: [{ say: "In we go." }, { set: "door-open", to: false }] }] }));
        await game.save(projectId, "conversation", {
            id: "chat", character: "bartender", entry: "ask",
            nodes: [
                { id: "ask", type: "choice", options: [{ text: "Open up?", when: [{ not: opened }], next: "open" }, { text: "Bye", next: null }] },
                { id: "open", type: "action", effects: [{ set: "door-open", to: true }], next: "check" },
                { id: "check", type: "branch", if: [opened], then: null, else: null },
            ],
        });
        await game.save(projectId, "watch", { id: "slam", when: [opened], effects: [{ set: "door-open", to: false }] });
        await game.save(projectId, "puzzle", { id: "door", name: "The door", requires: [], solvedWhen: opened, grants: [{ set: "door-open", to: true }] });
        await game.save(projectId, "world", { id: "back", name: "Backstage", start: "shop", locked: "Not yet", unlockWhen: [opened] });
        await game.save(projectId, "act", { id: "2", name: "Act 2", goals: [] });
        await game.save(projectId, "act", { id: "1", name: "Act 1", goals: [{ id: "enter-shop", name: "Get into the shop", onReach: [{ when: [opened], effects: [] }] }], next: [{ act: "2", when: [opened] }, { act: "2" }] });
        const errorsBefore = (await game.lint(projectId)).errors;

        const result = await rename(game, projectId, "flag", "door-open", "shop-door-open");

        expect(result).toMatchObject({ kind: "flag", id: "shop-door-open", object: { id: "shop-door-open" } });
        expect(byKey(result.changed)).toEqual(
            ["act:1", "character:bartender", "conversation:chat", "flag:shop-door-open", "item:key", "puzzle:door", "room:shop", "room:street", "watch:slam", "world:back"].sort(),
        );
        const now = { flag: "shop-door-open" };
        expect(await game.get(projectId, "item", "key")).toMatchObject({ onUse: [{ when: [now] }], uses: [{ when: [{ not: now }], effects: [{ set: "shop-door-open", to: true }] }] });
        expect(await game.get(projectId, "character", "bartender")).toMatchObject({
            situation: [{ when: [now], text: "Tending bar." }],
            briefs: [{ when: [now] }],
            triggers: [{ when: [now], onFire: [{ effects: [{ set: "shop-door-open", to: false }] }] }],
        });
        const street = await game.get(projectId, "room", "street");
        expect(street.hotspots.find((h) => h.id === "door")?.interactions[0].when).toEqual([now]);
        expect(street.hotspots.find((h) => h.id === "flyer")?.interactions[0].effects).toEqual([{ pickUp: "map" }, { set: "shop-door-open", to: true }]);
        expect((await game.get(projectId, "room", "shop")).onStart).toEqual([{ when: [now], effects: [{ say: "In we go." }, { set: "shop-door-open", to: false }] }]);
        expect((await game.get(projectId, "conversation", "chat")).nodes).toMatchObject([
            { options: [{ when: [{ not: now }] }, { text: "Bye" }] },
            { effects: [{ set: "shop-door-open", to: true }] },
            { if: [now] },
        ]);
        expect(await game.get(projectId, "watch", "slam")).toMatchObject({ when: [now], effects: [{ set: "shop-door-open", to: false }] });
        expect(await game.get(projectId, "puzzle", "door")).toMatchObject({ solvedWhen: now, grants: [{ set: "shop-door-open", to: true }] });
        expect(await game.get(projectId, "world", "back")).toMatchObject({ unlockWhen: [now] });
        expect(await game.get(projectId, "act", "1")).toMatchObject({ next: [{ when: [now] }, { act: "2" }], goals: [{ onReach: [{ when: [now] }] }] });
        expect((await game.list(projectId, "flag")).map((f) => f.id)).toEqual(["shop-door-open"]);
        expect((await game.lint(projectId)).errors).toEqual(errorsBefore);
    });

    it("renames a room in its exits, the game's and worlds' start, visited conditions and itself, and keeps its place, location and act tags", async () => {
        const { game, projectId } = await seededGame();
        await game.save(projectId, "room", room("shop", [{ ...DOOR, interactions: [{ verb: "go", when: [{ visited: "shop" }], effects: [{ goTo: "shop" }] }] }, COUNTER]));
        await GameActTagsController.set(projectId, "room", "shop", ["1"]);
        const location = (await game.get(projectId, "room", "shop")).storyObjectId as string;
        const order = (await game.list(projectId, "room")).map((r) => r.id);

        const result = await rename(game, projectId, "room", "shop", "record-shop");

        expect(byKey(result.changed)).toEqual(["room:record-shop", "room:street"]);
        expect(result.object).toMatchObject({ id: "record-shop", storyObjectId: location });
        const street = await game.get(projectId, "room", "street");
        expect(street.hotspots.find((h) => h.id === "door")?.interactions[0].effects).toEqual([{ goTo: "record-shop", at: { x: 600, y: 600 } }]);
        const shop = await game.get(projectId, "room", "record-shop");
        expect(shop.hotspots[0].interactions[0]).toEqual({ verb: "go", when: [{ visited: "record-shop" }], effects: [{ goTo: "record-shop" }] });
        expect((await game.list(projectId, "room")).map((r) => r.id)).toEqual(order.map((id) => (id === "shop" ? "record-shop" : id)));
        expect((await testPrisma.storyObject.findUnique({ where: { id: location } }))?.name).toBe("record-shop");
        expect((await GameActTagsController.list(projectId)).tags).toEqual({ "room:record-shop": ["1"] });

        await rename(game, projectId, "room", "street", "high-street");
        expect((await game.get(projectId, "game", "game")).start.room).toBe("high-street");
        expect((await game.get(projectId, "world", "street")).start).toBe("high-street");
        expect((await game.lint(projectId)).errors.filter((e) => /high-street|record-shop|street|shop/.test(e.message))).toEqual([]);
    });

    it("renames a goal in its act, in the rules that reach or test it and in the goals that open it", async () => {
        const { game, projectId } = await seededGame();
        await game.save(projectId, "act", {
            id: "1", name: "Act 1",
            goals: [{ id: "enter-shop", name: "Get into the shop", goals: [{ id: "find-door", name: "Find the door", opens: ["enter-shop"] }] }],
        });
        await game.save(projectId, "act", { id: "2", name: "Act 2", goals: [{ id: "gig", name: "Play", onReach: [{ when: [{ goal: "enter-shop" }, { shown: "enter-shop" }], effects: [{ addGoal: "enter-shop" }] }] }] });
        // Knowledge can answer a goal (schema 1.31): the rename reaches it too.
        await game.save(projectId, "knowledge", { id: "door-hint", answers: ["enter-shop"], fact: "The door sticks.", line: "Shove it." });

        const result = await rename(game, projectId, "goal", "enter-shop", "get-in");

        expect(result).toMatchObject({ kind: "act", id: "1", object: { id: "1", goals: [{ id: "get-in", goals: [{ id: "find-door", opens: ["get-in"] }] }] } });
        expect(byKey(result.changed)).toEqual(["act:1", "act:2", "knowledge:door-hint", "room:shop"]);
        expect((await game.get(projectId, "knowledge", "door-hint")).answers).toEqual(["get-in"]);
        expect((await game.get(projectId, "act", "2")).goals[0].onReach).toEqual([{ when: [{ goal: "get-in" }, { shown: "get-in" }], effects: [{ addGoal: "get-in" }] }]);
        expect((await game.get(projectId, "room", "shop")).hotspots[0].interactions[0].effects).toEqual([{ say: "Welcome", by: "bartender" }, { reachGoal: "get-in" }]);
    });

    it("renames an act in the acts that lead to it, act conditions and every object's act tags", async () => {
        const { game, projectId } = await seededGame();
        await game.save(projectId, "act", { id: "2", name: "Act 2", goals: [] });
        await game.save(projectId, "act", { id: "1", name: "Act 1", goals: [{ id: "enter-shop", name: "Get in" }], next: [{ act: "2" }] });
        await game.save(projectId, "watch", { id: "w", when: [{ act: "2" }], effects: [] });
        await GameActTagsController.set(projectId, "item", "map", ["1", "2"]);
        await GameActTagsController.set(projectId, "watch", "w", ["2"]);

        const result = await rename(game, projectId, "act", "2", "finale");

        expect(byKey(result.changed)).toEqual(["act:1", "act:finale", "watch:w"]);
        expect((await game.get(projectId, "act", "1")).next).toEqual([{ act: "finale" }]);
        expect((await game.get(projectId, "watch", "w")).when).toEqual([{ act: "finale" }]);
        expect(await GameActTagsController.list(projectId)).toEqual({
            acts: [{ id: "1", name: "Act 1" }, { id: "finale", name: "Act 2" }],
            tags: { "item:map": ["1", "finale"], "watch:w": ["finale"] },
        });
    });

    it("renames a character in hotspots, conversations, lines, rankings and rules, and knowledge in knows and known conditions", async () => {
        const { game, projectId } = await seededGame();
        await game.save(projectId, "question", { id: "where", text: "Where is the gig?" });
        await game.save(projectId, "knowledge", { id: "gig-place", answers: ["where"], fact: "The pub.", line: "At the pub." });
        await game.save(projectId, "character", { id: "bartender", name: "Bartender", model: "character/bartender", knows: ["gig-place"] });
        await game.save(projectId, "ranking", { id: "charts", name: "Charts", entries: [{ id: "bar", name: "Bar", character: "bartender", score: [{ value: 1 }] }] });
        await game.save(projectId, "conversation", {
            id: "bartender-talk", character: "bartender", entry: "hi",
            nodes: [{ id: "hi", type: "line", speaker: "bartender", text: "Hi.", next: "go" }, { id: "go", type: "action", effects: [{ talk: "bartender" }, { learn: "gig-place" }], next: null }],
        });
        await game.save(projectId, "watch", { id: "w", when: [{ known: "gig-place" }], effects: [{ say: "Ha", by: "bartender" }] });

        const result = await rename(game, projectId, "character", "bartender", "crow");

        expect(byKey(result.changed)).toEqual(["character:crow", "conversation:bartender-talk", "ranking:charts", "room:shop", "watch:w"]);
        expect((await game.get(projectId, "room", "shop")).hotspots[0]).toMatchObject({ name: "Bartender", target: { entity: "crow" }, interactions: [{ effects: [{ say: "Welcome", by: "crow" }, { reachGoal: "enter-shop" }] }] });
        expect(await game.get(projectId, "conversation", "bartender-talk")).toMatchObject({
            character: "crow",
            nodes: [{ speaker: "crow" }, { effects: [{ talk: "crow" }, { learn: "gig-place" }] }],
        });
        expect((await game.get(projectId, "ranking", "charts")).entries[0].character).toBe("crow");

        const known = await rename(game, projectId, "knowledge", "gig-place", "pub");
        expect(byKey(known.changed)).toEqual(["character:crow", "conversation:bartender-talk", "knowledge:pub", "watch:w"]);
        expect((await game.get(projectId, "character", "crow")).knows).toEqual(["pub"]);
        expect((await game.get(projectId, "watch", "w")).when).toEqual([{ known: "pub" }]);

        await rename(game, projectId, "question", "where", "where-gig");
        expect((await game.get(projectId, "knowledge", "pub")).answers).toEqual(["where-gig"]);
    });

    it("renames a prop in the hotspots placing it, and a model in what uses it, with the story object of its renders", async () => {
        const { game, projectId } = await seededGame();
        const result = await rename(game, projectId, "object", "flyer", "poster");
        expect(byKey(result.changed)).toEqual(["object:poster", "room:street"]);
        expect((await game.get(projectId, "room", "street")).hotspots.find((h) => h.id === "flyer")?.target).toMatchObject({ entity: "poster" });

        const models = await testPrisma.storyObject.findMany({ where: { projectId, type: "MODEL", name: "character/bartender" } });
        const renders = await rename(game, projectId, "model", "character/bartender", "character/crow");
        expect(byKey(renders.changed)).toEqual(["character:bartender", "game:game", "model:character/crow"]);
        expect((await game.get(projectId, "game", "game")).protagonist.model).toBe("character/crow");
        expect((await game.get(projectId, "character", "bartender")).model).toBe("character/crow");
        if (models.length > 0) expect((await testPrisma.storyObject.findUnique({ where: { id: models[0].id } }))?.name).toBe("character/crow");
    });

    it("refuses an id already taken, an invalid id, a missing object, the game's settings and a goal another act has, and changes nothing", async () => {
        const { game, projectId } = await seededGame();
        await game.save(projectId, "flag", { id: "lights-on" });
        await game.save(projectId, "act", { id: "2", name: "Act 2", goals: [{ id: "gig", name: "Play" }] });
        const before = await rows(projectId);

        expect(await renameRefusal(game, projectId, "flag", "door-open", "lights-on")).toBe('There is already a flag "lights-on"');
        expect(await renameRefusal(game, projectId, "flag", "door-open", "")).toBe("An id is required");
        expect(await renameRefusal(game, projectId, "flag", "door-open", " door")).toBe("An id cannot start or end with a space");
        expect(await renameRefusal(game, projectId, "flag", "nope", "other")).toBe('There is no flag "nope" in this game');
        expect(await renameRefusal(game, projectId, "goal", "nope", "other")).toBe('There is no goal "nope" in this game');
        expect(await renameRefusal(game, projectId, "goal", "enter-shop", "gig")).toBe('There is already a goal "gig" (in act "2"); goal ids are unique across the game');
        expect(await renameRefusal(game, projectId, "object", "flyer", "bartender")).toMatch(/^There is already a character "bartender"/);
        expect(await renameRefusal(game, projectId, "character", "bartender", "player")).toMatch(/stands for the protagonist/);
        expect(await renameRefusal(game, projectId, "flag", "door-open", "door-open")).toBe('flag "door-open" already has that id');
        expect(await rows(projectId)).toEqual(before);
    });
});

describe("renameInGame", () => {
    const entry = (kind: string, object: unknown) => GameObjectEntrySchema.parse({ kind, object });

    it("renames a hotspot's entity only for the kind it resolves to: a character wins over a prop with the same id", () => {
        const game: GameObjectEntry[] = [
            entry("character", { id: "cat", name: "Cat", model: "character/cat" }),
            entry("object", { id: "cat", name: "Cat statue", model: "object/cat" }),
            entry("object", { id: "lamp", name: "Lamp", model: "object/lamp" }),
            entry("room", room("hall", [{ ...FLYER, id: "a", target: { entity: "cat", at: { x: 300, y: 600 } } }, { ...FLYER, id: "b", target: { entity: "lamp", at: { x: 300, y: 600 } } }])),
        ];
        const hall = (r: ReturnType<typeof renameInGame>) => r.changed.find((c) => c.after.kind === "room")?.after.object as { hotspots: { target: { entity: string } }[] } | undefined;

        expect(hall(renameInGame(game, "object", "cat", "statue"))).toBeUndefined();
        expect(hall(renameInGame(game, "character", "cat", "kitty"))?.hotspots.map((h) => h.target.entity)).toEqual(["kitty", "lamp"]);
        expect(hall(renameInGame(game, "object", "lamp", "lantern"))?.hotspots.map((h) => h.target.entity)).toEqual(["cat", "lantern"]);
    });

    it("refuses with a RenameProblem that says when there is nothing to rename", () => {
        const game = [entry("flag", { id: "f" })];
        expect(() => renameInGame(game, "flag", "g", "h")).toThrow(expect.objectContaining({ missing: true }));
        expect(() => renameInGame(game, "game", "game", "g")).toThrow(RenameProblem);
        expect(() => renameInGame(game, "spell", "f", "g")).toThrow(/Unknown game object kind "spell"/);
    });

    it("leaves the objects it does not change as they were", () => {
        const game = [entry("flag", { id: "f" }), entry("flag", { id: "g" }), entry("model", model("scene/x"))];
        expect(renameInGame(game, "flag", "f", "h").changed).toEqual([{ before: game[0], after: entry("flag", { id: "h" }) }]);
    });

    it("renames prop objects in room.props and patrol putDown, and flags in trigger.notYet", () => {
        const game: GameObjectEntry[] = [
            entry("object", { id: "pint", name: "Pint", model: "object/pint" }),
            entry("flag", { id: "vouched" }),
            entry("character", {
                id: "waiter", name: "Waiter", model: "character/waiter",
                triggers: [{
                    id: "join", condition: "join", when: [{ flag: "vouched" }],
                    notYet: [{ when: [{ not: { flag: "vouched" } }], text: "Nobody vouched yet." }],
                    onFire: [{ effects: [] }],
                }],
            }),
            entry("room", room("pub", [{
                ...FLYER, id: "waiter",
                target: {
                    entity: "waiter", at: { x: 300, y: 600 },
                    patrol: { path: [{ at: { x: 400, y: 600 }, putDown: { object: "pint", at: "table-1" } }] },
                },
            }], { props: [{ object: "pint", at: "hatch" }] })),
        ];
        const renamedProp = renameInGame(game, "object", "pint", "ale");
        const pubAfter = renamedProp.changed.find((c) => c.after.kind === "room")?.after.object as { props?: { object: string }[]; hotspots: { target: { patrol?: { path: { putDown?: { object: string } }[] } } }[] };
        expect(pubAfter.props?.[0].object).toBe("ale");
        expect(pubAfter.hotspots[0].target.patrol?.path[0].putDown?.object).toBe("ale");

        const renamedFlag = renameInGame(game, "flag", "vouched", "trusted");
        const waiterAfter = renamedFlag.changed.find((c) => c.after.kind === "character")?.after.object as { triggers?: { notYet?: { when?: unknown[] }[] }[] };
        expect(waiterAfter.triggers?.[0].notYet?.[0].when).toEqual([{ not: { flag: "trusted" } }]);
    });

    it("renames a character in a room's chatter, as one of its speakers and in their lines", () => {
        const game: GameObjectEntry[] = [
            ...["elvis", "frank"].map((id) => entry("character", { id, name: id, model: "character/c" })),
            entry("room", room("park", [], { chatter: [{ id: "bench", between: ["elvis", "frank"], lines: [{ by: "frank", say: "Cold." }, { by: "elvis", say: "Yes." }] }] })),
        ];
        const park = renameInGame(game, "character", "elvis", "elvis-parsley").changed.find((c) => c.after.kind === "room")?.after.object;
        expect(park).toMatchObject({ chatter: [{ between: ["elvis-parsley", "frank"], lines: [{ by: "frank" }, { by: "elvis-parsley" }] }] });
    });

    it("renames references inside deals (1.47), memories/compose (1.48), and weeks/personality/ago (1.49), and refuses renaming weeks", () => {
        const game: GameObjectEntry[] = [
            entry("flag", { id: "vouched" }),
            entry("stat", { id: "lyrics", name: "Lyrics", start: 0 }),
            entry("item", { id: "badge", name: "Badge", noUse: "No." }),
            entry("instrument", { id: "vocals", name: "Vocals" }),
            entry("act", { id: "two", name: "Act Two", goals: [{ id: "recruit-elvis", name: "Recruit" }] }),
            entry("model", { id: "object/feather", kind: "object", file: "models/objects/feather.glb", artSpec: { prompt: "", notes: "", referenceImages: [] }, status: "final" }),
            entry("ranking", { id: "charts", name: "Charts", entries: [{ id: "paws", name: "Paws", player: true, score: [{ value: 0 }] }] }),
            entry("character", { id: "rival", name: "Rival", model: "character/rival" }),
            entry("character", {
                id: "elvis",
                name: "Elvis",
                model: "character/elvis",
                plays: [{ instrument: "vocals", skill: 4 }],
                personality: { dislikes: ["rival"], happyWhen: [{ flag: "vouched" }] },
                deals: [
                    {
                        id: "recruit",
                        reaches: "recruit-elvis",
                        asks: "real buzz",
                        when: [{ act: "two" }],
                        requires: [{ flag: "vouched" }],
                        show: ["badge"],
                        judge: "engine",
                        choose: { from: "plays" },
                        gives: { effects: [{ join: "elvis", as: "$choice" }], line: "In." },
                    },
                ],
            }),
            entry("knowledge", {
                id: "mem-1",
                fact: "A feather.",
                memory: { model: "object/feather", reminisce: "Soft.", line: "Down", tags: ["bird"] },
            }),
            entry("room", room("pub", [], {
                onStart: [
                    {
                        when: [{ ago: { flag: "vouched" }, steps: 2, of: "lyrics" }, { ago: { talked: "rival" }, steps: 1 }],
                        effects: [{ compose: 3, memories: true, quality: "lyrics", spots: [{ x: 100, y: 600 }, { x: 200, y: 600 }, { x: 300, y: 600 }] }],
                    },
                ],
            })),
            entry("weeks", {
                id: "weeks",
                actions: 6,
                show: { room: "pub", hotspot: "stage" },
                from: { act: "two" },
                until: { flag: "vouched" },
                director: {
                    ranking: "charts",
                    scores: ["lyrics"],
                    recruitable: [{ character: "elvis", instrument: "vocals", when: [{ flag: "vouched" }] }],
                },
            }),
        ];

        // Renaming weeks itself is refused.
        expect(() => renameInGame(game, "weeks", "weeks", "other")).toThrow(/always "weeks"/);

        // Renaming a flag updates deal.requires, personality.happyWhen, ago.flag, weeks.until, and director.recruitable.when.
        const rFlag = renameInGame(game, "flag", "vouched", "trusted");
        const elvisAfterFlag = rFlag.changed.find((c) => c.after.kind === "character")?.after.object as {
            personality?: { happyWhen?: unknown[] };
            deals?: { requires?: unknown[] }[];
        };
        expect(elvisAfterFlag.deals?.[0].requires).toEqual([{ flag: "trusted" }]);
        expect(elvisAfterFlag.personality?.happyWhen).toEqual([{ flag: "trusted" }]);
        const weeksAfterFlag = rFlag.changed.find((c) => c.after.kind === "weeks")?.after.object as {
            until?: unknown;
            director?: { recruitable?: { when?: unknown[] }[] };
        };
        expect(weeksAfterFlag.until).toEqual({ flag: "trusted" });
        expect(weeksAfterFlag.director?.recruitable?.[0].when).toEqual([{ flag: "trusted" }]);
        const pubAfterFlag = rFlag.changed.find((c) => c.after.kind === "room")?.after.object as { onStart?: { when?: unknown[] }[] };
        expect(pubAfterFlag.onStart?.[0].when?.[0]).toEqual({ ago: { flag: "trusted" }, steps: 2, of: "lyrics" });

        // Renaming a stat updates compose.quality, ago.of, and weeks.director.scores.
        const rStat = renameInGame(game, "stat", "lyrics", "craft");
        const pubAfterStat = rStat.changed.find((c) => c.after.kind === "room")?.after.object as {
            onStart?: { when?: unknown[]; effects?: { quality?: string }[] }[];
        };
        expect(pubAfterStat.onStart?.[0].when?.[0]).toEqual({ ago: { flag: "vouched" }, steps: 2, of: "craft" });
        expect(pubAfterStat.onStart?.[0].effects?.[0].quality).toBe("craft");
        const weeksAfterStat = rStat.changed.find((c) => c.after.kind === "weeks")?.after.object as { director?: { scores?: string[] } };
        expect(weeksAfterStat.director?.scores).toEqual(["craft"]);

        // Renaming a character updates personality.dislikes, ago.talked, deal.gives.effects.join (keeping $choice!), and weeks.director.recruitable.
        const rRival = renameInGame(game, "character", "rival", "dog");
        const elvisAfterRival = rRival.changed.find((c) => c.after.kind === "character" && c.after.object.id === "elvis")?.after.object as {
            personality?: { dislikes?: string[] };
        };
        expect(elvisAfterRival.personality?.dislikes).toEqual(["dog"]);
        const pubAfterRival = rRival.changed.find((c) => c.after.kind === "room")?.after.object as { onStart?: { when?: unknown[] }[] };
        expect(pubAfterRival.onStart?.[0].when?.[1]).toEqual({ ago: { talked: "dog" }, steps: 1 });

        const rElvis = renameInGame(game, "character", "elvis", "elvis-parsley");
        const elvisRenamed = rElvis.changed.find((c) => c.after.kind === "character")?.after.object as {
            deals?: { gives: { effects: unknown[] } }[];
        };
        expect(elvisRenamed.deals?.[0].gives.effects).toEqual([{ join: "elvis-parsley", as: "$choice" }]);

        // Renaming a model updates knowledge.memory.model, and renaming an item updates deal.show.
        const rModel = renameInGame(game, "model", "object/feather", "object/plume");
        const memAfter = rModel.changed.find((c) => c.after.kind === "knowledge")?.after.object as { memory?: { model: string } };
        expect(memAfter.memory?.model).toBe("object/plume");

        const rItem = renameInGame(game, "item", "badge", "pass");
        const elvisAfterItem = rItem.changed.find((c) => c.after.kind === "character")?.after.object as { deals?: { show?: string[] }[] };
        expect(elvisAfterItem.deals?.[0].show).toEqual(["pass"]);

        // Renaming a goal updates deal.reaches, and renaming a ranking updates weeks.director.ranking.
        const rGoal = renameInGame(game, "goal", "recruit-elvis", "sign-elvis");
        const elvisAfterGoal = rGoal.changed.find((c) => c.after.kind === "character")?.after.object as { deals?: { reaches?: string }[] };
        expect(elvisAfterGoal.deals?.[0].reaches).toBe("sign-elvis");

        const rRanking = renameInGame(game, "ranking", "charts", "top-charts");
        const weeksAfterRanking = rRanking.changed.find((c) => c.after.kind === "weeks")?.after.object as { director?: { ranking?: string } };
        expect(weeksAfterRanking.director?.ranking).toBe("top-charts");
    });

    it("renames references inside compose.onWritten and room.hints (schema 1.50)", () => {
        const game: GameObjectEntry[] = [
            entry("flag", { id: "wrote-song" }),
            entry("act", { id: "one", name: "Act One", goals: [{ id: "first-song", name: "Write first song" }] }),
            entry("room", room("dream", [], {
                hints: [{ when: [{ flag: "wrote-song" }], text: "{band} wrote a song." }],
                onStart: [
                    {
                        effects: [
                            {
                                compose: 3,
                                memories: true,
                                spots: [{ x: 100, y: 600 }, { x: 200, y: 600 }, { x: 300, y: 600 }],
                                onWritten: [{ set: "wrote-song", to: true }, { reachGoal: "first-song" }],
                            },
                        ],
                    },
                ],
            })),
        ];

        const rFlag = renameInGame(game, "flag", "wrote-song", "song-done");
        const dreamAfterFlag = rFlag.changed.find((c) => c.after.kind === "room")?.after.object as {
            hints?: { when?: unknown[] }[];
            onStart?: { effects?: { onWritten?: unknown[] }[] }[];
        };
        expect(dreamAfterFlag.hints?.[0].when).toEqual([{ flag: "song-done" }]);
        expect(dreamAfterFlag.onStart?.[0].effects?.[0].onWritten?.[0]).toEqual({ set: "song-done", to: true });

        const rGoal = renameInGame(game, "goal", "first-song", "debut-song");
        const dreamAfterGoal = rGoal.changed.find((c) => c.after.kind === "room")?.after.object as {
            onStart?: { effects?: { onWritten?: unknown[] }[] }[];
        };
        expect(dreamAfterGoal.onStart?.[0].effects?.[0].onWritten?.[1]).toEqual({ reachGoal: "debut-song" });
    });

    it("renames references inside weeks.day (sleep.room, onEnd, onMorning, startWith) and ago of day (schema 1.51)", () => {
        const game: GameObjectEntry[] = [
            entry("flag", { id: "slept" }),
            entry("act", { id: "two", name: "Act Two", goals: [{ id: "g", name: "Goal" }] }),
            entry("room", room("pub", [])),
            entry("room", room("flat", [], {
                onStart: [{ when: [{ ago: { flag: "slept" }, steps: 2, of: "day" }], effects: [{ endDay: true }] }],
            })),
            entry("weeks", {
                id: "weeks",
                actions: 6,
                unit: "days",
                show: { room: "pub", hotspot: "stage" },
                from: { act: "two" },
                day: {
                    sleep: { room: "flat", at: { x: 640, y: 600 } },
                    onEnd: [{ when: [{ flag: "slept" }], effects: [{ set: "slept", to: true }] }],
                    onMorning: [{ when: [{ flag: "slept" }], effects: [{ say: "Morning." }] }],
                    startWith: [{ effects: [{ set: "slept", to: false }] }],
                },
            }),
        ];

        const rRoom = renameInGame(game, "room", "flat", "bedroom");
        const weeksAfterRoom = rRoom.changed.find((c) => c.after.kind === "weeks")?.after.object as {
            day?: { sleep?: { room: string; at?: unknown } };
        };
        expect(weeksAfterRoom.day?.sleep).toEqual({ room: "bedroom", at: { x: 640, y: 600 } });

        const rFlag = renameInGame(game, "flag", "slept", "rested");
        const weeksAfterFlag = rFlag.changed.find((c) => c.after.kind === "weeks")?.after.object as {
            day?: { onEnd?: unknown[]; onMorning?: unknown[]; startWith?: unknown[] };
        };
        expect(weeksAfterFlag.day?.onEnd).toEqual([{ when: [{ flag: "rested" }], effects: [{ set: "rested", to: true }] }]);
        expect(weeksAfterFlag.day?.onMorning).toEqual([{ when: [{ flag: "rested" }], effects: [{ say: "Morning." }] }]);
        expect(weeksAfterFlag.day?.startWith).toEqual([{ effects: [{ set: "rested", to: false }] }]);
        const flatAfterFlag = rFlag.changed.find((c) => c.after.kind === "room")?.after.object as {
            onStart?: { when?: unknown[] }[];
        };
        expect(flatAfterFlag.onStart?.[0].when).toEqual([{ ago: { flag: "rested" }, steps: 2, of: "day" }]);
    });

    it("renames source stat inside computed changeStat.by and preserves highest.tie (1.54)", () => {
        const game: GameObjectEntry[] = [
            entry("stat", { id: "fans", name: "Fans", start: 0 }),
            entry("stat", { id: "gigs", name: "Gigs", start: 0 }),
            entry("room", room("pub", [], {
                onStart: [
                    {
                        when: [{ highest: "gigs", among: ["fans", "gigs"], tie: "recent" }],
                        effects: [{ changeStat: "fans", by: { stat: "gigs", times: 10, plus: 5, max: 100 } }],
                    },
                ],
            })),
        ];
        const renamed = renameInGame(game, "stat", "gigs", "shows");
        const pubAfter = renamed.changed.find((c) => c.after.kind === "room")?.after.object as {
            onStart?: { when?: unknown[]; effects: unknown[] }[];
        };
        expect(pubAfter.onStart?.[0].when).toEqual([{ highest: "shows", among: ["fans", "shows"], tie: "recent" }]);
        expect(pubAfter.onStart?.[0].effects).toEqual([{ changeStat: "fans", by: { stat: "shows", times: 10, plus: 5, max: 100 } }]);
    });

    it("renames flags, objects, and characters across 1.56-1.60 props, serves, orders, hold.state, pools, queues, counterpart and visit.with", () => {
        const game: GameObjectEntry[] = [
            entry("flag", { id: "evening" }),
            entry("object", { id: "pint", name: "Pint", model: "object/pint" }),
            entry("object", { id: "tray", name: "Tray", model: "object/tray" }),
            entry("character", { id: "barmaid", name: "Barmaid", model: "character/barmaid" }),
            entry("character", { id: "guest", name: "Guest", model: "character/guest" }),
            entry("character", { id: "pal", name: "Pal", model: "character/pal" }),
            entry("room", room("pub", [
                { id: "front", name: "Front", verb: "Go", target: { node: "front" }, walkTo: { x: 200, y: 600 }, door: true, interactions: [] },
                {
                    ...FLYER,
                    id: "barmaid",
                    target: {
                        entity: "barmaid",
                        at: { x: 300, y: 600 },
                        serves: { from: "hatch", tables: ["table-1"], tray: "tray" },
                    },
                },
                {
                    ...FLYER,
                    id: "guest",
                    target: {
                        entity: "guest",
                        at: { x: 400, y: 600 },
                        seat: "stool-1",
                        orders: ["pint"],
                        visit: { via: "front", with: ["pal"] },
                        patrol: {
                            path: [
                                { at: { x: 420, y: 600 }, hold: { object: "pint", state: "full" } },
                                {
                                    pick: 1,
                                    from: [
                                        { at: { x: 440, y: 600 }, seat: "stool-2", orders: ["pint"] },
                                        { at: { x: 460, y: 600 }, queue: { cashier: "barmaid" }, counterpart: { character: "barmaid", clip: "wave" } },
                                    ],
                                },
                            ],
                        },
                    },
                },
                { ...FLYER, id: "pal", target: { entity: "pal", at: { x: 450, y: 600 } } },
            ], { props: [{ object: "pint", at: "bar", presentWhen: [{ flag: "evening" }] }] })),
        ];

        const rFlag = renameInGame(game, "flag", "evening", "late");
        const afterFlag = rFlag.changed.find((c) => c.after.kind === "room")?.after.object as { props?: { presentWhen?: unknown[] }[] };
        expect(afterFlag.props?.[0].presentWhen).toEqual([{ flag: "late" }]);

        const rPint = renameInGame(game, "object", "pint", "ale");
        const afterPint = rPint.changed.find((c) => c.after.kind === "room")?.after.object as {
            props?: { object: string }[];
            hotspots: { id: string; target: { orders?: string; patrol?: { path: unknown[] } } }[];
        };
        expect(afterPint.props?.[0].object).toBe("ale");
        const guestTarget = afterPint.hotspots.find((h) => h.id === "guest")!.target;
        expect(guestTarget.orders).toEqual(["ale"]);
        expect(guestTarget.patrol?.path[0]).toMatchObject({ hold: { object: "ale", state: "full" } });
        expect((guestTarget.patrol?.path[1] as { from: { orders?: string[] }[] }).from[0].orders).toEqual(["ale"]);

        const rTray = renameInGame(game, "object", "tray", "platter");
        const afterTray = rTray.changed.find((c) => c.after.kind === "room")?.after.object as {
            hotspots: { id: string; target: { serves?: { tray?: string } } }[];
        };
        expect(afterTray.hotspots.find((h) => h.id === "barmaid")!.target.serves?.tray).toBe("platter");

        const rPal = renameInGame(game, "character", "pal", "mate");
        const afterPal = rPal.changed.find((c) => c.after.kind === "room")?.after.object as {
            hotspots: { id: string; target: { visit?: { with?: string[] } } }[];
        };
        expect(afterPal.hotspots.find((h) => h.id === "guest")!.target.visit?.with).toEqual(["mate"]);

        const rBarmaid = renameInGame(game, "character", "barmaid", "server");
        const afterBarmaid = rBarmaid.changed.find((c) => c.after.kind === "room")?.after.object as {
            hotspots: { id: string; target: { patrol?: { path: unknown[] } } }[];
        };
        const poolStop = (afterBarmaid.hotspots.find((h) => h.id === "guest")!.target.patrol?.path[1] as { from: { queue?: { cashier?: string }; counterpart?: { character: string } }[] }).from[1];
        expect(poolStop.queue?.cashier).toBe("server");
        expect(poolStop.counterpart?.character).toBe("server");
    });
});

describe("POST /api/projects/[id]/game/objects/[kind]/[objectId]/rename", () => {
    it("renames through the app, refuses a rename from an older copy with the stored object, a missing one with 404, and one without the CSRF header", async () => {
        const { game, projectId } = await seededGame();
        const flag = await game.get(projectId, "flag", "door-open");

        expect(await postRename(projectId, "flag", "door-open", { id: "x" }, {})).toMatchObject({ status: 403 });
        expect(await postRename(projectId, "flag", "door-open", { id: "x" }, { "x-csrf-protection": "1", "if-match": '"stale"' })).toEqual({
            status: 409,
            body: { error: 'flag "door-open" was changed elsewhere since it was loaded; it was not renamed', object: flag },
        });
        expect(await postRename(projectId, "flag", "nope", { id: "x" })).toEqual({ status: 404, body: { error: 'There is no flag "nope" in this game' } });
        expect(await postRename(projectId, "flag", "door-open", {})).toMatchObject({ status: 400 });

        const base = objectVersion("flag", flag as Record<string, unknown>);
        const res = await postRename(projectId, "flag", "door-open", { id: "open" }, { "x-csrf-protection": "1", "if-match": `"${base}"` });
        expect(res).toMatchObject({ status: 200, body: { kind: "flag", id: "open", object: { id: "open" } } });
        expect(byKey(res.body.changed)).toEqual(["flag:open", "room:street"]);
        expect(await postRename(projectId, "flag", "open", { id: "door-open" }, { "x-csrf-protection": "1", "if-match": `"${base}"` })).toMatchObject({ status: 409 });
    });
});
