// What a save of a game object refuses, what a delete does, and how a project export
// carries the objects, beyond the game-world-model acceptance scenarios (#1502).
import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/api-auth", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/lib/api-auth")>();
    return { ...actual, getCurrentUserId: vi.fn(() => null as string | null) };
});
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
vi.mock("@/lib/storage/object-storage", async (importOriginal) =>
    (await import("./game-acceptance")).fakeStorage(await importOriginal()));

import { NextRequest } from "next/server";
import { CONDITION_NAMES, GAME_OBJECT_KINDS, unknownKindMessage, type GameObjectKind } from "@/schemas/game-objects";
import { exportProjectJson } from "@/lib/export-json";
import { importProjectJson } from "@/lib/import-json";
import { GET } from "@/app/api/projects/[id]/game/objects/route";
import { DELETE, PUT } from "@/app/api/projects/[id]/game/objects/[kind]/[objectId]/route";
import { ProjectsController } from "@/lib/controllers/projects";
import { objectVersion } from "@/lib/game/object-version";
import {
    DOOR, FLYER, PROTAGONIST, improvNode, model, room, seededGame, type Condition, type GameClient, type GameObjectOutput, type Hotspot,
} from "./game-acceptance";
import { testPrisma } from "./setup";

function sign(interaction: Hotspot["interactions"][number]): Hotspot {
    return { id: "sign", name: "Sign", verb: "Look at", target: { node: "sign" }, walkTo: { x: 640, y: 600 }, interactions: [interaction] };
}

const streetWith = (interaction: Hotspot["interactions"][number]) => room("street", [FLYER, DOOR, sign(interaction)]);

describe("save_game_object", () => {
    it("saves a stat hidden from the player, and refuses a hidden that is not true or false", async () => {
        const { game, projectId } = await seededGame();

        await game.save(projectId, "stat", { id: "looks", name: "Looks", start: 0, hidden: true });

        expect(await game.get(projectId, "stat", "looks")).toEqual({ id: "looks", name: "Looks", start: 0, hidden: true });
        expect(await game.saveRefusal(projectId, "stat", { id: "looks", name: "Looks", start: 0, hidden: "yes" } as never)).toMatch(/^hidden: /);
    });

    // Punland #443 (schema 1.31): a goal says how it is asked about, and knowledge may answer it.
    it("saves a goal's ask and knowledge answering a goal, and refuses an answer that is neither question nor goal", async () => {
        const { game, projectId } = await seededGame();
        await game.save(projectId, "act", { id: "askable", name: "Askable", goals: [{ id: "go-crows", name: "Go to The Three Crows", ask: "Where are the musicians?" }, { id: "quiet", name: "Quiet", ask: false }] });
        await game.save(projectId, "knowledge", { id: "crows-road", answers: ["go-crows"], fact: "Up the road.", line: "Up the road, son." });

        expect(await game.get(projectId, "act", "askable")).toMatchObject({ goals: [{ id: "go-crows", ask: "Where are the musicians?" }, { id: "quiet", ask: false }] });
        expect(await game.get(projectId, "knowledge", "crows-road")).toMatchObject({ answers: ["go-crows"] });
        expect(await game.saveRefusal(projectId, "knowledge", { id: "lost", answers: ["nowhere"], fact: "", line: "" })).toBe('answers[0]: there is no question or goal "nowhere" in this game');
        expect(await game.saveRefusal(projectId, "act", { id: "askable", name: "Askable", goals: [{ id: "go-crows", name: "Go", ask: "" }] })).toMatch(/^goals\[0\]\.ask: /);
    });

    it("saves a watch and a band member's terms, and refuses a watch without a condition or naming an unknown flag", async () => {
        const { game, projectId } = await seededGame();
        const walkOut = { id: "walk-out", when: [{ not: { stat: "followers", atLeast: 5 } }], effects: [{ say: "I'm off.", by: "bartender" }, { set: "door-open", to: true }], repeat: true };

        await game.save(projectId, "watch", walkOut);
        await game.save(projectId, "character", { id: "bartender", name: "Bartender", model: "character/bartender", stays: [{ stat: "followers", atLeast: 5 }], onQuit: [{ set: "door-open", to: true }] });

        expect(await game.get(projectId, "watch", "walk-out")).toEqual(walkOut);
        expect(await game.get(projectId, "character", "bartender")).toMatchObject({ stays: [{ stat: "followers", atLeast: 5 }], onQuit: [{ set: "door-open", to: true }] });
        expect(await game.saveRefusal(projectId, "watch", { ...walkOut, when: [] })).toMatch(/needs a condition/);
        expect(await game.saveRefusal(projectId, "watch", { ...walkOut, when: [{ flag: "nope" }] })).toBe('when[0].flag: there is no flag "nope" in this game');
    });

    it("saves a ranking, and refuses one naming an unknown stat, two entries with one id, or two protagonists", async () => {
        const { game, projectId } = await seededGame();
        const charts = {
            id: "charts", name: "The charts",
            entries: [
                { id: "paws", name: "Paws", player: true as const, score: [{ value: { stat: "followers" } }] },
                { id: "dog", name: "The dog", character: "bartender", score: [{ when: [{ flag: "door-open" }], value: 0 }, { value: { stat: "followers", plus: 50 } }] },
                { id: "crows", name: "The Three Crows", score: [{ value: 120 }] },
            ],
        };

        await game.save(projectId, "ranking", charts);

        expect(await game.get(projectId, "ranking", "charts")).toEqual(charts);
        expect(await game.saveRefusal(projectId, "ranking", { ...charts, entries: [{ id: "a", name: "A", score: [{ value: { stat: "fame" } }] }] })).toBe(
            'entries[0].score[0].value.stat: there is no stat "fame" in this game',
        );
        expect(await game.saveRefusal(projectId, "ranking", { ...charts, entries: [charts.entries[2], charts.entries[2]] })).toMatch(/another entry is already called "crows"/);
        expect(await game.saveRefusal(projectId, "ranking", { ...charts, entries: [charts.entries[0], { ...charts.entries[2], player: true }] })).toMatch(/only one entry can be the protagonist/);
        expect(await game.saveRefusal(projectId, "room", streetWith({ verb: "look", when: [{ rank: "top40", entry: "paws", atMost: 3 }], effects: [] }))).toBe(
            'hotspots[sign].interactions[0].when[0].rank: there is no ranking "top40" in this game',
        );
        await game.save(projectId, "room", room("street", [FLYER, DOOR, { ...sign({ verb: "look", effects: [{ showRanking: "charts" }] }), board: "charts", size: 5 }]));
        expect(await game.saveRefusal(projectId, "room", room("street", [FLYER, DOOR, { ...sign({ verb: "look", effects: [] }), board: "top40" }]))).toBe(
            'hotspots[sign].board: there is no ranking "top40" in this game',
        );
        expect(await game.saveRefusal(projectId, "room", streetWith({ verb: "look", effects: [{ showRanking: "top40" }] }))).toBe(
            'hotspots[sign].interactions[0].effects[0].showRanking: there is no ranking "top40" in this game',
        );
    });

    it("saves instruments and what a character plays, and refuses an unknown instrument, a skill out of 1 to 5, or one instrument twice", async () => {
        const { game, projectId } = await seededGame();
        await game.save(projectId, "instrument", { id: "guitar", name: "Guitar" });
        await game.save(projectId, "instrument", { id: "drums", name: "Drums" });
        const bartender = {
            id: "bartender", name: "Bartender", model: "character/bartender",
            plays: [{ instrument: "guitar", skill: 4, raises: [{ stat: "followers", by: 10 }] }, { instrument: "drums", skill: 1 }],
        };

        await game.save(projectId, "character", bartender);

        expect(await game.get(projectId, "character", "bartender")).toMatchObject({ plays: bartender.plays });
        expect(await game.saveRefusal(projectId, "character", { ...bartender, plays: [{ instrument: "bass", skill: 3 }] })).toBe('plays[0].instrument: there is no instrument "bass" in this game');
        expect(await game.saveRefusal(projectId, "character", { ...bartender, plays: [{ instrument: "guitar", skill: 6 }] })).toMatch(/A skill is 1 to 5/);
        expect(await game.saveRefusal(projectId, "character", { ...bartender, plays: [{ instrument: "guitar", skill: 2 }, { instrument: "guitar", skill: 3 }] })).toMatch(/instrument "guitar" is listed twice/);
        await game.save(projectId, "room", streetWith({ verb: "look", when: [{ bandSize: { atLeast: 1, atMost: 3 } }, { bandHas: "drums", skill: 2 }, { not: { inBand: "bartender" } }], effects: [{ join: "bartender", as: "guitar" }] }));
        expect(await game.saveRefusal(projectId, "room", streetWith({ verb: "look", when: [{ bandHas: "bass" }], effects: [] }))).toBe(
            'hotspots[sign].interactions[0].when[0].bandHas: there is no instrument "bass" in this game',
        );
        expect(await game.saveRefusal(projectId, "room", streetWith({ verb: "look", when: [{ bandSize: { atLeast: 4, atMost: 2 } }], effects: [] }))).toMatch(/never holds/);
        expect(await game.saveRefusal(projectId, "room", streetWith({ verb: "look", when: [{ bandSize: {} }], effects: [] }))).toMatch(/say at least, at most, or both/);
        expect(await game.saveRefusal(projectId, "room", streetWith({ verb: "look", effects: [{ leave: "nobody" }] }))).toBe(
            'hotspots[sign].interactions[0].effects[0].leave: there is no character "nobody" in this game',
        );
    });

    it("refuses a condition that names a flag the game does not have", async () => {
        const { game, projectId } = await seededGame();

        const reason = await game.saveRefusal(projectId, "room", streetWith({ verb: "look", when: [{ flag: "nope" }], effects: [] }));

        expect(reason).toBe('hotspots[sign].interactions[0].when[0].flag: there is no flag "nope" in this game');
    });

    it("refuses an unknown condition, listing every condition", async () => {
        const { game, projectId } = await seededGame();
        const raining = { raining: true } as unknown as Condition;

        const reason = await game.saveRefusal(projectId, "room", streetWith({ verb: "look", when: [raining], effects: [] }));

        expect(reason).toBe(`hotspots[sign].interactions[0].when[0]: unknown condition "raining"; the conditions are ${CONDITION_NAMES.join(", ")}`);
    });

    it("refuses a use interaction without an item, and an item on any other verb", async () => {
        const { game, projectId } = await seededGame();

        expect(await game.saveRefusal(projectId, "room", streetWith({ verb: "use", effects: [] })))
            .toBe("hotspots[sign].interactions[0].item: a use interaction needs the item it uses");
        expect(await game.saveRefusal(projectId, "room", streetWith({ verb: "look", item: "map", effects: [] })))
            .toBe("hotspots[sign].interactions[0].item: only a use interaction has an item");
    });

    it("refuses a goal another act already has", async () => {
        const { game, projectId } = await seededGame();

        const reason = await game.saveRefusal(projectId, "act", { id: "2", name: "Act 2", goals: [{ id: "enter-shop", name: "Again" }] });

        expect(reason).toBe('goals[0].id: goal "enter-shop" already belongs to act "1"');
    });

    it("refuses a goal listed twice in one act", async () => {
        const { game, projectId } = await seededGame();
        const twice = [{ id: "encore", name: "Encore" }, { id: "encore", name: "Again" }];

        expect(await game.saveRefusal(projectId, "act", { id: "2", name: "Act 2", goals: twice }))
            .toBe('goals[1].id: goal "encore" is listed twice');
    });

    it("refuses a goal that opens a goal of another act, and saves one that opens a goal of its own", async () => {
        const { game, projectId } = await seededGame();

        expect(await game.saveRefusal(projectId, "act", { id: "2", name: "Act 2", goals: [{ id: "encore", name: "Encore", opens: ["enter-shop"] }] }))
            .toBe('goals[0].opens[0]: goal "encore" opens "enter-shop", which is not a goal of this act');
        const saved = await game.save(projectId, "act", { id: "2", name: "Act 2", goals: [{ id: "encore", name: "Encore", opens: ["bow"] }, { id: "bow", name: "Bow", hidden: true }] });
        expect(saved.goals[0]).toEqual({ id: "encore", name: "Encore", opens: ["bow"] });
    });

    it("saves opens on a goal nested four deep (#1737: goals[1].goals[1].goals[1].goals[0])", async () => {
        const { game, projectId } = await seededGame();
        const leaf = (id: string) => ({ id, name: id });
        const deep = { id: "d4", name: "Deep", opens: ["d4-next"] };
        const tree = [
            leaf("a0"),
            { id: "a1", name: "A", goals: [leaf("b0"), { id: "b1", name: "B", goals: [leaf("c0"), { id: "c1", name: "C", goals: [deep, { id: "d4-next", name: "Next", hidden: true }] }] }] },
        ];

        const saved = await game.save(projectId, "act", { id: "2", name: "Act 2", goals: tree });

        expect(saved.goals[1].goals?.[1].goals?.[1].goals?.[0]).toEqual(deep);
    });

    it("saves what reaching a goal does, and refuses one that names an unknown goal", async () => {
        const { game, projectId } = await seededGame();
        const onReach = [{ effects: [{ addGoal: "bow" }, { say: "Encore!" }] }];

        const saved = await game.save(projectId, "act", { id: "2", name: "Act 2", goals: [{ id: "encore", name: "Encore", onReach }, { id: "bow", name: "Bow", hidden: true }] });
        expect(saved.goals[0]).toEqual({ id: "encore", name: "Encore", onReach });
        expect(await game.saveRefusal(projectId, "act", { id: "2", name: "Act 2", goals: [{ id: "encore", name: "Encore", onReach: [{ effects: [{ addGoal: "curtain" }] }] }] }))
            .toMatch(/goals\[0\]\.onReach\[0\]\.effects\[0\]\.addGoal.*curtain/);
    });

    it("saves a tree of nested and hidden goals, which rules add, reach and check with shown", async () => {
        const { game, projectId } = await seededGame();
        const tree = [{ id: "star", name: "Become a star", goals: [{ id: "crows", name: "Play the Three Crows", hidden: true, goals: [{ id: "crow-1", name: "The first crow", hidden: true }] }] }];

        expect(await game.save(projectId, "act", { id: "2", name: "Act 2", goals: tree })).toMatchObject({ goals: tree });
        await game.save(projectId, "room", streetWith({ verb: "look", when: [{ not: { shown: "crows" } }], effects: [{ addGoal: "crow-1" }, { reachGoal: "crow-1" }] }));

        expect(await game.saveRefusal(projectId, "room", streetWith({ verb: "look", effects: [{ addGoal: "crow-9" }] })))
            .toBe('hotspots[sign].interactions[0].effects[0].addGoal: there is no goal "crow-9" in this game');
        expect(await game.saveRefusal(projectId, "act", { id: "2", name: "Act 2", goals: [{ id: "star", name: "Become a star" }] }))
            .toBe('goals: goal "crows" is still named by room "street" at hotspots[sign].interactions[0].when[0].not.shown');
    });

    it("refuses a goal id used twice anywhere in the game, nested ones included", async () => {
        const { game, projectId } = await seededGame();
        const nested = (id: string) => [{ id: "star", name: "Star", goals: [{ id: "crows", name: "Crows", goals: [{ id, name: "Again" }] }] }];

        expect(await game.saveRefusal(projectId, "act", { id: "2", name: "Act 2", goals: nested("star") }))
            .toBe('goals[0].goals[0].goals[0].id: goal "star" is listed twice');
        expect(await game.saveRefusal(projectId, "act", { id: "2", name: "Act 2", goals: nested("enter-shop") }))
            .toBe('goals[0].goals[0].goals[0].id: goal "enter-shop" already belongs to act "1"');
        await game.save(projectId, "act", { id: "2", name: "Act 2", goals: nested("crow-1") });
        expect(await game.saveRefusal(projectId, "act", { id: "3", name: "Act 3", goals: [{ id: "crow-1", name: "Taken" }] }))
            .toBe('goals[0].id: goal "crow-1" already belongs to act "2"');
    });

    it("refuses to drop a goal from an act while a rule names it", async () => {
        const { game, projectId } = await seededGame();

        const reason = await game.saveRefusal(projectId, "act", { id: "1", name: "Act 1", goals: [] });

        expect(reason).toBe('goals: goal "enter-shop" is still named by room "shop" at hotspots[counter].interactions[0].effects[1].reachGoal');
        expect((await game.get(projectId, "act", "1")).goals).toEqual([{ id: "enter-shop", name: "Get into the shop" }]);
    });

    it("refuses unlock conditions on a world that is not locked", async () => {
        const { game, projectId } = await seededGame();

        expect(await game.saveRefusal(projectId, "world", { id: "city", name: "City", start: "street", unlockWhen: [{ has: "map" }] }))
            .toBe("unlockWhen: only a locked world has unlock conditions");
    });

    it("refuses a rule in a character or a conversation that names a flag the game does not have", async () => {
        const { game, projectId } = await seededGame();
        const setNope = [{ set: "nope", to: true }];

        expect(await game.saveRefusal(projectId, "character", {
            id: "bartender", name: "Bartender", model: "character/bartender", onQuit: setNope,
        })).toBe('onQuit[0].set: there is no flag "nope" in this game');
        expect(await game.saveRefusal(projectId, "conversation", {
            id: "bartender-talk", character: "bartender", entry: "improv",
            nodes: [improvNode({ fallback: { effects: setNope, next: null } })],
        })).toBe('nodes[improv].fallback.effects[0].set: there is no flag "nope" in this game');
    });

    it("refuses game objects in a project that is not a game", async () => {
        const { game } = await seededGame();
        const fiction = await game.call<{ id: string }>("create_project", { title: "A novel" });

        expect(await game.saveRefusal(fiction.id, "flag", { id: "lamp-on" }))
            .toBe("Game objects belong to game projects; this is a FICTION project");
    });

    it("saves an act and a puzzle as a read returns them, ignoring what Annie derives", async () => {
        const { game, projectId } = await seededGame();
        await game.save(projectId, "puzzle", { id: "p", name: "Get in", requires: [], solvedWhen: { has: "map" }, grants: [] });

        const act = await game.get(projectId, "act", "1");
        const puzzle = await game.get(projectId, "puzzle", "p");

        expect(await game.save(projectId, "act", act)).toEqual(act);
        expect(await game.save(projectId, "puzzle", puzzle)).toEqual(puzzle);
    });

    it("refuses a start point off the floor, and a floor whose edges cross", async () => {
        const { game, projectId } = await seededGame();
        const star = [{ x: 640, y: 560 }, { x: 664, y: 632 }, { x: 602, y: 588 }, { x: 678, y: 588 }, { x: 616, y: 632 }];

        expect(await game.saveRefusal(projectId, "room", room("street", [], { start: { x: 10, y: 10 } })))
            .toBe("start: (10, 10) is off the floor");
        expect(await game.saveRefusal(projectId, "room", room("street", [], { walkable: star, start: { x: 640, y: 600 } })))
            .toBe("walkable[2]: the floor's edges cross near the corner (602, 588)");
    });

    it("refuses a floor that would leave another room's arrival off it", async () => {
        const { game, projectId } = await seededGame();
        const narrow = [{ x: 700, y: 560 }, { x: 1180, y: 560 }, { x: 1180, y: 630 }, { x: 700, y: 630 }];

        expect(await game.saveRefusal(projectId, "room", room("shop", [], { walkable: narrow, start: { x: 900, y: 600 } }))).toBe(
            'walkable: room "street" arrives at (600, 600) at hotspots[door].interactions[0].effects[0].at, which is off this floor',
        );
    });

    it("moves a room to metres while another room's arrival into it is still in scene pixels, and back", async () => {
        // Punland #233: a game's rooms move to metres one at a time, and the linter reports a
        // half-moved exit; a save checks an arrival against a floor only in the same units.
        const { game, projectId } = await seededGame();
        const metres = [{ x: -3, z: -1.5 }, { x: 3, z: -1.5 }, { x: 3, z: 0 }, { x: -3, z: 0 }];
        const shop = room("shop", [], { walkable: metres, start: { x: 0, z: -0.5 } });
        expect(await game.save(projectId, "room", shop)).toMatchObject({ start: { x: 0, z: -0.5 } });
        expect(await game.save(projectId, "room", room("street", [DOOR]))).toMatchObject({ id: "street" });
    });

    it("keeps an entity hotspot's own name, which overrides its entity's, and stores none that only repeats it", async () => {
        // Four map pins, one map-pin object, four places: a hotspot's own name wins.
        const { game, projectId } = await seededGame();
        const named = await game.save(projectId, "room", room("street", [{ ...FLYER, name: "Lesson flyer" }, DOOR]));
        expect((named as { hotspots: { name?: string }[] }).hotspots[0]).toMatchObject({ id: "flyer", name: "Lesson flyer" });
        const read = (await game.get(projectId, "room", "street")) as { hotspots: { name?: string }[] };
        expect(read.hotspots[0]).toMatchObject({ name: "Lesson flyer" });
        // Saved as read with the entity's own name, it stores none: a rename of the flyer renames it.
        await game.save(projectId, "room", room("street", [{ ...FLYER, name: "Flyer" }, DOOR]));
        await game.save(projectId, "object", { id: "flyer", name: "Gig flyer", model: "object/flyer" });
        expect(((await game.get(projectId, "room", "street")) as { hotspots: { name?: string }[] }).hotspots[0]).toMatchObject({ name: "Gig flyer" });
    });

    // Punland #474: an act starts in a room of the game, at a point on its floor.
    it("saves where an act starts, and refuses a room the game lacks or a point off its floor", async () => {
        const { game, projectId } = await seededGame();
        const stored = (await game.get(projectId, "act", "1")) as Record<string, unknown>;
        const { final: _final, ...one } = stored;
        const act = (start: object) => ({ ...one, start }) as never;
        expect(await game.save(projectId, "act", act({ room: "shop" }))).toMatchObject({ start: { room: "shop" } });
        expect(await game.saveRefusal(projectId, "act", act({ room: "attic" }))).toBe('start.room: there is no room "attic" in this game');
        expect(await game.saveRefusal(projectId, "act", act({ room: "shop", at: { x: 5000, y: 5000 } }))).toMatch(/^start\.at: .* is off the floor of room "shop"$/);
    });

    it("refuses a model the registry does not have, and one saved as another kind while it is used", async () => {
        const { game, projectId } = await seededGame();

        expect(await game.saveRefusal(projectId, "object", { id: "crate", name: "Crate", model: "object/crate" }))
            .toBe('model: there is no model "object/crate" in this game');
        expect(await game.saveRefusal(projectId, "model", model("scene/shop", { kind: "object" })))
            .toBe('kind: model "scene/shop" is used as a scene model by room "shop" at model');
    });

    // Punland #456: the bag shows an item by its object model.
    it("saves an item's object model, and refuses a model of another kind or none in the game", async () => {
        const { game, projectId } = await seededGame();
        expect(await game.save(projectId, "item", { id: "lesson-flyer", name: "Lesson flyer", noUse: "No.", model: "object/flyer" })).toMatchObject({ model: "object/flyer" });
        expect(await game.saveRefusal(projectId, "item", { id: "map", name: "Map", noUse: "No.", model: "character/bartender" }))
            .toBe('model: model "character/bartender" is a character model, not a object model');
        expect(await game.saveRefusal(projectId, "item", { id: "map", name: "Map", noUse: "No.", model: "object/map" }))
            .toBe('model: there is no model "object/map" in this game');
        expect(await game.saveRefusal(projectId, "model", model("object/flyer", { kind: "scene" })))
            .toBe('kind: model "object/flyer" is used as a object model by object "flyer" at model');
    });
});

describe("a conversation's nodes", () => {
    const line = (id: string, next: string | null) => ({ id, type: "line" as const, speaker: "bartender", text: id, next });

    it("refuses two nodes with one id, an outcome named like the fallback, and two outcomes of a node with one id", async () => {
        const { game, projectId } = await seededGame();

        expect(await game.saveRefusal(projectId, "conversation", {
            id: "twice", character: "bartender", entry: "a", nodes: [line("a", null), line("a", null)],
        })).toBe('nodes[a].id: another node in this conversation has the id "a"');
        expect(await game.saveRefusal(projectId, "conversation", {
            id: "named", character: "bartender", entry: "improv",
            nodes: [improvNode({ outcomes: [{ id: "fallback", when: "never", effects: [], next: null }] })],
        })).toBe('nodes[improv].outcomes[0].id: "fallback" names the node\'s fallback, so no outcome can have it as its id');
        const outcome = { id: "won", when: "", effects: [], next: null };
        expect(await game.saveRefusal(projectId, "conversation", {
            id: "twins", character: "bartender", entry: "improv", nodes: [improvNode({ outcomes: [outcome, outcome] })],
        })).toBe('nodes[improv].outcomes[1].id: another outcome of this node has the id "won"');
    });

    it("previews {protagonist} as the protagonist's name, and refuses a step the node does not offer", async () => {
        const { game, projectId } = await seededGame();
        await game.save(projectId, "conversation", {
            id: "hi", character: "bartender", entry: "a",
            nodes: [{ ...line("a", "improv"), text: "Hi, {protagonist}." }, improvNode()],
        });

        const played = await game.call<{ transcript: { text: string }[] }>("preview_conversation", { projectId, conversationId: "hi", steps: [] });
        expect(played.transcript).toEqual([{ speaker: "bartender", text: `Hi, ${PROTAGONIST}.` }]);
        expect(await game.refusal("preview_conversation", { projectId, conversationId: "hi", steps: [{ choose: 0 }] }))
            .toBe('node "improv" is an improv node with the outcomes promised, fallback; pick one with { outcome: <id> }');
    });

    it("refuses to preview a node that leads to a missing node, or a loop that never waits for the player", async () => {
        const { game, projectId } = await seededGame();
        await game.save(projectId, "conversation", { id: "gap", character: "bartender", entry: "a", nodes: [line("a", "gone")] });
        await game.save(projectId, "conversation", { id: "loop", character: "bartender", entry: "a", nodes: [line("a", "b"), line("b", "a")] });

        expect(await game.refusal("preview_conversation", { projectId, conversationId: "gap", steps: [] }))
            .toBe('node "a" leads to node "gone", which this conversation does not have');
        expect(await game.refusal("preview_conversation", { projectId, conversationId: "loop", steps: [] }))
            .toMatch(/is on a loop that never waits for the player$/);
    });

    it("previews an option gated on not carrying an item only while the player lacks it", async () => {
        const { game, projectId } = await seededGame();
        await game.save(projectId, "conversation", {
            id: "pocket", character: "bartender", entry: "c",
            nodes: [{ id: "c", type: "choice", options: [{ text: "Ask for a map", when: [{ not: { has: "map" } }], next: null }, { text: "Leave", next: null }] }],
        });
        const offered = async (items: string[]) =>
            (await game.call<{ awaiting: { options: { text: string }[] } }>("preview_conversation", { projectId, conversationId: "pocket", steps: [], state: { items } }))
                .awaiting.options.map((option) => option.text);

        expect(await offered([])).toEqual(["Ask for a map", "Leave"]);
        expect(await offered(["map"])).toEqual(["Leave"]);
    });

    it("refuses to preview steps left after the conversation ends", async () => {
        const { game, projectId } = await seededGame();
        await game.save(projectId, "conversation", { id: "short", character: "bartender", entry: "a", nodes: [line("a", null)] });

        expect(await game.refusal("preview_conversation", { projectId, conversationId: "short", steps: [{ choose: 0 }, { choose: 1 }] }))
            .toBe('the conversation ended at node "a" with 2 step(s) left');
    });

    it("still reads a conversation stored before its save rules, and refuses to save it unchanged", async () => {
        const { game, projectId } = await seededGame();
        const { turnLimit: _, ...noLimit } = improvNode({ outcomes: [{ id: "fallback", when: "never", effects: [], next: null }] });
        const legacy = { character: "bartender", entry: "improv", nodes: [noLimit, line("a", null), line("a", null)] };
        await testPrisma.gameObject.create({ data: { projectId, kind: "conversation", key: "legacy", data: legacy } });

        expect((await game.list(projectId, "conversation")).map((c) => c.id)).toContain("legacy");
        expect((await game.get(projectId, "conversation", "legacy")).nodes).toHaveLength(3);
        expect((await game.call<{ awaiting: unknown }>("preview_conversation", { projectId, conversationId: "legacy", steps: [] })).awaiting)
            .toEqual({ nodeId: "improv", kind: "improv", outcomes: ["fallback", "fallback"] });
        await game.save(projectId, "item", { id: "coin", name: "Coin", noUse: "Not here." });
        expect(await game.call("delete_game_object", { projectId, kind: "item", id: "coin" })).toEqual({ deleted: true, usedBy: [] });
        expect(await game.saveRefusal(projectId, "conversation", { id: "legacy", ...legacy }))
            .toBe("nodes[improv].turnLimit: an improv node needs a turn limit");
    });
});

describe("delete_game_object", () => {
    it("deletes an object nothing uses without asking", async () => {
        const { game, projectId } = await seededGame();

        expect(await game.call("delete_game_object", { projectId, kind: "stat", id: "followers" })).toEqual({ deleted: true, usedBy: [] });
        expect(await game.list(projectId, "stat")).toEqual([]);
    });

    it("lists a rule that names one of an act's goals as a use of the act", async () => {
        const { game, projectId } = await seededGame();

        const result = await game.call("delete_game_object", { projectId, kind: "act", id: "1" });

        expect(result).toEqual({
            deleted: false,
            usedBy: [{ kind: "room", id: "shop", field: "hotspots[counter].interactions[0].effects[1].reachGoal" }],
        });
    });

    it("lists where other objects name an object outside their rules", async () => {
        const { game, projectId } = await seededGame();
        const usedBy = async (kind: string, id: string) =>
            (await game.call<{ deleted: boolean; usedBy: unknown[] }>("delete_game_object", { projectId, kind, id })).usedBy;

        expect(await usedBy("room", "street")).toEqual([
            { kind: "world", id: "street", field: "start" },
            { kind: "game", id: "game", field: "start.room" },
        ]);
        expect(await usedBy("model", "character/bartender")).toEqual([
            { kind: "character", id: "bartender", field: "model" },
            { kind: "game", id: "game", field: "protagonist.model" },
        ]);
        expect(await usedBy("object", "flyer")).toEqual([{ kind: "room", id: "street", field: "hotspots[flyer].target.entity" }]);
        expect(await usedBy("character", "bartender")).toEqual([
            { kind: "room", id: "shop", field: "hotspots[counter].interactions[0].effects[0].by" },
            { kind: "room", id: "shop", field: "hotspots[counter].target.entity" },
            { kind: "conversation", id: "bartender-talk", field: "character" },
        ]);
        for (const kind of ["room", "model", "object", "character"] as const) expect(await game.list(projectId, kind)).not.toEqual([]);
    });

    it("lists a room's world and model, the game's starting items and a conversation's speakers as uses", async () => {
        const { game, projectId } = await seededGame();
        const usedBy = async (kind: string, id: string) =>
            (await game.call<{ deleted: boolean; usedBy: unknown[] }>("delete_game_object", { projectId, kind, id })).usedBy;
        await game.save(projectId, "item", { id: "badge", name: "Badge", noUse: "Not here." });
        await game.save(projectId, "character", { id: "regular", name: "Regular", model: "character/bartender" });
        await game.save(projectId, "game", {
            id: "game",
            name: "Tune Street",
            start: { room: "street", items: ["badge"] },
            protagonist: { name: PROTAGONIST, model: "character/bartender" },
        });
        await game.save(projectId, "conversation", {
            id: "regular-talk", character: "bartender", entry: "hello",
            nodes: [
                { id: "hello", type: "line", speaker: "regular", text: "Evening.", next: "improv" },
                improvNode({ mustSay: [{ text: "Show me your badge.", unlessHas: "badge" }] }),
            ],
        });

        expect(await usedBy("world", "street")).toEqual([
            { kind: "room", id: "shop", field: "world" },
            { kind: "room", id: "street", field: "world" },
        ]);
        expect(await usedBy("model", "scene/shop")).toEqual([{ kind: "room", id: "shop", field: "model" }]);
        expect(await usedBy("character", "regular")).toEqual([{ kind: "conversation", id: "regular-talk", field: "nodes[hello].speaker" }]);
        expect(await usedBy("item", "badge")).toEqual([
            { kind: "game", id: "game", field: "start.items[0]" },
            { kind: "conversation", id: "regular-talk", field: "nodes[improv].mustSay[0].unlessHas" },
        ]);
    });

    it("refuses to delete an object the game does not have", async () => {
        const { game, projectId } = await seededGame();

        expect(await game.refusal("delete_game_object", { projectId, kind: "flag", id: "nope" })).toBe('There is no flag "nope" in this game');
    });
});

describe("PUT /api/projects/[id]/game/objects/[kind]/[objectId]", () => {
    it("refuses a body whose id is not the one in the address", async () => {
        const { projectId } = await seededGame();
        const params = { id: projectId, kind: "flag", objectId: "lamp-on" };
        const req = new NextRequest(`http://localhost/api/projects/${projectId}/game/objects/flag/lamp-on`, {
            method: "PUT",
            headers: { "content-type": "application/json", "x-csrf-protection": "1" },
            body: JSON.stringify({ id: "door-open" }),
        });

        const res = await PUT(req, { params: Promise.resolve(params) });

        expect(res.status).toBe(400);
        expect((await res.json()).error).toBe('The object\'s id "door-open" does not match the address "lamp-on"');
    });
});

describe("a save made from an older copy (If-Match)", () => {
    function put(projectId: string, body: object, base?: string) {
        const params = { id: projectId, kind: "flag", objectId: "lamp-on" };
        return PUT(new NextRequest(`http://localhost/api/projects/${projectId}/game/objects/flag/lamp-on`, {
            method: "PUT",
            headers: { "content-type": "application/json", "x-csrf-protection": "1", ...(base ? { "if-match": `"${base}"` } : {}) },
            body: JSON.stringify(body),
        }), { params: Promise.resolve(params) });
    }

    it("saves over the copy it was made from, refuses one changed since with the stored object, and without If-Match the last write wins", async () => {
        const { projectId } = await seededGame();
        const first = { id: "lamp-on", description: "first" };
        expect((await put(projectId, first)).status).toBe(200);
        const loaded = objectVersion("flag", first);

        const mine = await put(projectId, { id: "lamp-on", description: "mine" }, loaded);
        expect(mine.status).toBe(200);

        const stale = await put(projectId, { id: "lamp-on", description: "stale" }, loaded);
        expect(stale.status).toBe(409);
        const body = await stale.json();
        expect(body.error).toMatch(/changed elsewhere/);
        expect(body.object).toMatchObject({ id: "lamp-on", description: "mine" });

        expect((await put(projectId, { id: "lamp-on", description: "anyway" })).status).toBe(200);
    });
});

describe("objectVersion", () => {
    it("is the same for equal objects whatever their key order, and ignores the fields a read derives", () => {
        expect(objectVersion("flag", { id: "a", description: "x" })).toBe(objectVersion("flag", { description: "x", id: "a" }));
        expect(objectVersion("flag", { id: "a", description: "x" })).not.toBe(objectVersion("flag", { id: "a", description: "y" }));
        expect(objectVersion("room", { id: "r", storyObjectId: "s1" })).toBe(objectVersion("room", { id: "r", storyObjectId: "s2" }));
    });

    it("ignores the name a read gives an entity hotspot, but not a node hotspot's own", () => {
        const at = { entity: "cop", at: { x: 1, y: 2 } };
        expect(objectVersion("room", { id: "r", hotspots: [{ id: "cop", name: "Beet cop", target: at }] })).toBe(objectVersion("room", { id: "r", hotspots: [{ id: "cop", target: at }] }));
        expect(objectVersion("room", { id: "r", hotspots: [{ id: "sign", name: "Sign", target: { node: "sign" } }] })).not.toBe(
            objectVersion("room", { id: "r", hotspots: [{ id: "sign", name: "Board", target: { node: "sign" } }] }),
        );
    });

    it("of a room as read is the stored room's, so an editor's save of it is not refused as stale", async () => {
        const { game, projectId } = await seededGame();
        const read = (await game.list(projectId, "room")).find((r) => r.hotspots.some((h) => "entity" in h.target))!;
        const params = { id: projectId, kind: "room", objectId: read.id };
        const res = await PUT(new NextRequest(`http://localhost/api/projects/${projectId}/game/objects/room/${read.id}`, {
            method: "PUT",
            headers: { "content-type": "application/json", "x-csrf-protection": "1", "if-match": `"${objectVersion("room", read)}"` },
            body: JSON.stringify(read),
        }), { params: Promise.resolve(params) });
        expect(res.status).toBe(200);
    });
});

describe("DELETE /api/projects/[id]/game/objects/[kind]/[objectId]", () => {
    function remove(projectId: string, query = "") {
        const params = { id: projectId, kind: "item", objectId: "map" };
        const req = new NextRequest(`http://localhost/api/projects/${projectId}/game/objects/item/map${query}`, {
            method: "DELETE",
            headers: { "x-csrf-protection": "1" },
        });
        return DELETE(req, { params: Promise.resolve(params) });
    }

    it("lists the uses of an object in use, and deletes it only with confirm=true", async () => {
        const { game, projectId } = await seededGame();

        const unconfirmed = await remove(projectId);
        expect(unconfirmed.status).toBe(200);
        expect(await unconfirmed.json()).toMatchObject({ deleted: false, usedBy: expect.arrayContaining([expect.objectContaining({ kind: "room" })]) });
        expect((await game.list(projectId, "item")).map((o) => o.id)).toContain("map");

        const confirmed = await remove(projectId, "?confirm=true");
        expect(confirmed.status).toBe(200);
        expect(await confirmed.json()).toMatchObject({ deleted: true });
        expect(await game.list(projectId, "item")).toEqual([]);
    });
});

describe("an unknown kind in a game object route", () => {
    const address = (projectId: string, path: string) => `http://localhost/api/projects/${projectId}/game/objects${path}`;

    it.each([
        ["GET", (projectId: string) => GET(new NextRequest(address(projectId, "?kind=bogus")), { params: Promise.resolve({ id: projectId }) })],
        ["PUT", (projectId: string) => PUT(new NextRequest(address(projectId, "/bogus/x"), {
            method: "PUT",
            headers: { "content-type": "application/json", "x-csrf-protection": "1" },
            body: JSON.stringify({ id: "x" }),
        }), { params: Promise.resolve({ id: projectId, kind: "bogus", objectId: "x" }) })],
        ["DELETE", (projectId: string) => DELETE(new NextRequest(address(projectId, "/bogus/x"), {
            method: "DELETE",
            headers: { "x-csrf-protection": "1" },
        }), { params: Promise.resolve({ id: projectId, kind: "bogus", objectId: "x" }) })],
    ] as const)("is refused by %s with 400, listing the kinds", async (_method, request) => {
        const { projectId } = await seededGame();

        const res = await request(projectId);

        expect(res.status).toBe(400);
        expect((await res.json()).error).toBe(unknownKindMessage("bogus"));
    });
});

describe("changing a project's type", () => {
    it("keeps a game a game while it has game objects", async () => {
        const { game, projectId } = await seededGame();

        await expect(ProjectsController.updateProject(projectId, { projectType: "FICTION" }))
            .rejects.toThrow("A game project keeps its type while it has game objects");
        expect(await game.list(projectId, "flag")).toEqual([{ id: "door-open" }]);
    });
});

describe("project JSON export and import", () => {
    /** A project's objects of a kind; a room's location is the project's own, so it is checked, then left out. */
    async function objects(game: GameClient, projectId: string, kind: GameObjectKind): Promise<unknown[]> {
        const listed = await game.list(projectId, kind);
        // A model's MODEL story object, like a room's location, is the project's own.
        if (kind === "model") return (listed as { storyObjectId?: unknown }[]).map(({ storyObjectId: _own, ...model }) => model);
        if (kind !== "room") return listed;
        const locations = await testPrisma.storyObject.findMany({ where: { projectId, type: "LOCATION" }, select: { id: true, name: true } });
        return (listed as GameObjectOutput["room"][]).map(({ storyObjectId, ...room }) => {
            expect(locations).toContainEqual({ id: storyObjectId, name: room.id });
            return room;
        });
    }

    it("carries a game's objects to the imported project", async () => {
        const { game, projectId } = await seededGame();
        const { projectId: imported } = await importProjectJson(await exportProjectJson(projectId), { userId: "game-author" });

        for (const kind of GAME_OBJECT_KINDS) expect(await objects(game, imported, kind)).toEqual(await objects(game, projectId, kind));
    });

    it("restores a game whose rules still name an object a confirmed delete removed", async () => {
        const { game, projectId } = await seededGame();
        await game.call("delete_game_object", { projectId, kind: "flag", id: "door-open", confirm: true });

        const { projectId: imported } = await importProjectJson(await exportProjectJson(projectId), { userId: "game-author" });

        expect(await game.list(imported, "flag")).toEqual([]);
        expect(await objects(game, imported, "room")).toEqual(await objects(game, projectId, "room"));
    });

    it("restores a game holding a conversation stored before its save rules", async () => {
        const { game, projectId } = await seededGame();
        const { turnLimit: _, ...noLimit } = improvNode();
        const legacy = { character: "bartender", entry: "improv", nodes: [noLimit] };
        await testPrisma.gameObject.create({ data: { projectId, kind: "conversation", key: "legacy", data: legacy } });

        const { projectId: imported } = await importProjectJson(await exportProjectJson(projectId), { userId: "game-author" });

        expect(await game.get(imported, "conversation", "legacy")).toEqual({ id: "legacy", ...legacy });
    });

    it("refuses to import an object twice, or a goal in two acts", async () => {
        const { projectId } = await seededGame();
        const data = await exportProjectJson(projectId);
        const importing = (gameObjects: typeof data.gameObjects) => importProjectJson({ ...data, gameObjects }, { userId: "game-author" });
        const flag = data.gameObjects.find((g) => g.kind === "flag")!;
        const act = { ...flag, kind: "act", object: { id: "2", name: "Act 2", goals: [{ id: "enter-shop", name: "Again" }] } };

        await expect(importing([...data.gameObjects, flag])).rejects.toThrow('Invalid game objects: there are two of flag "door-open"');
        await expect(importing([...data.gameObjects, act])).rejects.toThrow(
            'Invalid game objects: act "2": goals[0].id: goal "enter-shop" already belongs to act "1"',
        );
    });
});

describe("Punland Act 2 objects and rules (schemas 1.47 to 1.49)", () => {
    it("saves character deals (1.47) with choose/$choice and repeat, and refuses invalid deal combinations", async () => {
        const { game, projectId } = await seededGame();
        await game.save(projectId, "instrument", { id: "vocals", name: "Vocals" });
        await game.save(projectId, "instrument", { id: "guitar", name: "Guitar" });
        await game.save(projectId, "flag", { id: "vouched" });
        const recruit = {
            id: "recruit",
            reaches: "enter-shop",
            asks: "a band with real buzz and someone to vouch for them",
            when: [{ act: "1" }],
            reveal: { when: [{ not: { flag: "vouched" } }], effects: [{ addGoal: "enter-shop" }], line: "Get someone to vouch first." },
            requires: [{ flag: "vouched" }, { not: { inBand: "bartender" } }],
            notYet: [{ when: [{ not: { flag: "vouched" } }], text: "Nobody has vouched for you yet." }],
            judge: "model" as const,
            say: "Join my band!",
            choose: { from: "plays" as const },
            repeat: true,
            gives: { effects: [{ join: "bartender", as: "$choice" }], line: "Count me in." },
            done: "Already in the band.",
        };
        await game.save(projectId, "character", {
            id: "bartender",
            name: "Bartender",
            model: "character/bartender",
            plays: [{ instrument: "vocals", skill: 4 }, { instrument: "guitar", skill: 3 }],
            deals: [recruit],
        });
        expect((await game.get(projectId, "character", "bartender")).deals).toEqual([recruit]);

        // Model-judged deal requires say and forbids show; engine-judged needs show or requires.
        expect(
            await game.saveRefusal(projectId, "character", {
                id: "bartender", name: "Bartender", model: "character/bartender",
                deals: [{ id: "bad", asks: "good vibes", judge: "model", gives: { effects: [], line: "Ok." } }],
            }),
        ).toMatch(/say: is required for a model-judged deal/);
        expect(
            await game.saveRefusal(projectId, "character", {
                id: "bartender", name: "Bartender", model: "character/bartender",
                deals: [{ id: "bad", asks: "good vibes", judge: "model", say: "Please", show: ["map"], gives: { effects: [], line: "Ok." } }],
            }),
        ).toMatch(/show: goes only with judge: "engine"/);
        expect(
            await game.saveRefusal(projectId, "character", {
                id: "bartender", name: "Bartender", model: "character/bartender",
                deals: [{ id: "bad", asks: "good vibes", judge: "engine", gives: { effects: [], line: "Ok." } }],
            }),
        ).toMatch(/engine-judged deal must have show items or requires conditions/);
        // Digits refused in asks and notYet.
        expect(
            await game.saveRefusal(projectId, "character", {
                id: "bartender", name: "Bartender", model: "character/bartender",
                deals: [{ id: "bad", asks: "at least 200 fans", judge: "model", say: "Please", gives: { effects: [], line: "Ok." } }],
            }),
        ).toMatch(/asks: must not contain digits/);
        // $choice refused outside choose deal or on another character.
        expect(
            await game.saveRefusal(projectId, "character", {
                id: "bartender", name: "Bartender", model: "character/bartender",
                plays: [{ instrument: "vocals", skill: 4 }],
                deals: [{ id: "no-choose", asks: "good vibes", judge: "model", say: "Please", gives: { effects: [{ join: "bartender", as: "$choice" }], line: "Ok." } }],
            }),
        ).toMatch(/\$choice/);
        // Deal id cannot collide with trigger id.
        expect(
            await game.saveRefusal(projectId, "character", {
                id: "bartender", name: "Bartender", model: "character/bartender",
                triggers: [{ id: "same", condition: "asked", onFire: [{ effects: [] }] }],
                deals: [{ id: "same", asks: "good vibes", judge: "model", say: "Please", gives: { effects: [], line: "Ok." } }],
            }),
        ).toMatch(/used by one of the character's triggers/);
    });

    it("saves memory knowledge items, 3-memory compose, and write verb (1.48), and refuses invalid shapes", async () => {
        const { game, projectId } = await seededGame();
        await game.save(projectId, "stat", { id: "lyrics", name: "Lyrics", start: 0, hidden: true });
        const memoryKnowledge = {
            id: "mem-flyer",
            fact: "A soggy flyer fluttered past the pub.",
            memory: {
                name: "Soggy flyer",
                model: "object/flyer",
                reminisce: "That damp flyer started everything.",
                line: "Paper wings in the pouring rain",
                tags: ["street", "rain"],
            },
        };
        await game.save(projectId, "knowledge", memoryKnowledge);
        expect(await game.get(projectId, "knowledge", "mem-flyer")).toEqual(memoryKnowledge);

        // Memory model cannot be a scene model.
        expect(
            await game.saveRefusal(projectId, "knowledge", {
                ...memoryKnowledge,
                id: "bad-mem",
                memory: { ...memoryKnowledge.memory, model: "scene/street" },
            }),
        ).toMatch(/memory\.model: model "scene\/street" is a scene model, not a character or object model/);

        // 3-memory compose and write verb save cleanly.
        const composeEffect = {
            compose: 3,
            memories: true as const,
            quality: "lyrics",
            needMore: "I need three memories first.",
            spots: [{ x: 200, y: 600 }, { x: 500, y: 600 }, { x: 800, y: 600 }],
        };
        await game.save(projectId, "room", streetWith({ verb: "write", effects: [composeEffect] }));
        expect((await game.get(projectId, "room", "street")).hotspots.find((h) => h.id === "sign")?.interactions[0]).toEqual({
            verb: "write",
            effects: [composeEffect],
        });

        // Memories compose must be 3 picks and must not carry non-empty essentials; legacy compose refuses quality/needMore.
        expect(
            await game.saveRefusal(projectId, "room", streetWith({ verb: "write", effects: [{ ...composeEffect, compose: 2 }] })),
        ).toMatch(/must be 3 when memories is true/);
        expect(
            await game.saveRefusal(projectId, "room", streetWith({ verb: "write", effects: [{ ...composeEffect, essentials: ["bartender"] }] })),
        ).toMatch(/is not used when memories is true/);
        expect(
            await game.saveRefusal(projectId, "room", streetWith({
                verb: "look",
                effects: [{ compose: 1, essentials: ["bartender"], spots: [{ x: 200, y: 600 }], quality: "lyrics" }],
            })),
        ).toMatch(/goes only with memories: true/);
    });

    it("saves weeks config, structured character personality, ago/week conditions, and closeWeek effect (1.49)", async () => {
        const { game, projectId } = await seededGame();
        await game.save(projectId, "instrument", { id: "vocals", name: "Vocals" });
        await game.save(projectId, "ranking", {
            id: "charts", name: "Charts",
            entries: [
                { id: "paws", name: "Paws", player: true, score: [{ value: { stat: "followers" } }] },
                { id: "dog", name: "Bark Anthony", score: [{ value: 100 }] },
            ],
        });
        await game.save(projectId, "character", {
            id: "bartender",
            name: "Bartender",
            model: "character/bartender",
            persona: "Dry, unhurried, and quietly proud.",
            personality: {
                caresAbout: ["big crowds"],
                dislikes: ["bartender"],
                happyWhen: [{ flag: "door-open" }],
                grumbles: ["Too quiet in here."],
            },
            plays: [{ instrument: "vocals", skill: 4 }],
        });
        const weeks = {
            id: "weeks" as const,
            actions: 6,
            show: { room: "street", hotspot: "sign" },
            from: { act: "1" },
            until: { flag: "door-open" },
            nudge: "Time for the week's show!",
            onClose: [{ when: [{ week: { atLeast: 1 } }], effects: [{ changeStat: "followers", by: 5 }] }],
            director: {
                ranking: "charts",
                rival: "dog",
                scores: ["followers"],
                maxSwing: 15,
                maxLeaves: 1,
                maxJoins: 1,
                maxMoves: 3,
                minBand: 1,
                ignoreSteps: 6,
                scoreBands: { rising: 200, strong: 500, huge: 900 },
                recruitable: [{ character: "bartender", instrument: "vocals", when: [{ flag: "door-open" }] }],
                news: { quiet: ["A steady week."] },
            },
        };
        await game.save(projectId, "weeks", weeks);
        expect(await game.get(projectId, "weeks", "weeks")).toEqual(weeks);

        // Save ago/week conditions and closeWeek effect.
        const clockInteraction = {
            verb: "look" as const,
            when: [
                { ago: { flag: "door-open" }, steps: 2 },
                { ago: { talked: "bartender" }, steps: 1, of: "week" },
                { ago: { shown: "enter-shop" }, steps: 3, of: "followers" },
                { week: { atLeast: 1, atMost: 4 } },
            ],
            effects: [{ closeWeek: true as const }],
        };
        await game.save(projectId, "room", streetWith(clockInteraction));
        expect((await game.get(projectId, "room", "street")).hotspots.find((h) => h.id === "sign")?.interactions[0]).toEqual(clockInteraction);

        // Refuses invalid weeks director rival without ranking, bad week bounds, and unknown ago stat.
        expect(
            await game.saveRefusal(projectId, "weeks", { ...weeks, director: { rival: "dog" } }),
        ).toMatch(/director\.rival: goes only with ranking/);
        expect(
            await game.saveRefusal(projectId, "room", streetWith({ verb: "look", when: [{ week: { atLeast: 5, atMost: 2 } }], effects: [] })),
        ).toMatch(/atLeast is more than atMost/);
        expect(
            await game.saveRefusal(projectId, "room", streetWith({ verb: "look", when: [{ ago: { flag: "door-open" }, steps: 1, of: "ghost-stat" }], effects: [] })),
        ).toBe('hotspots[sign].interactions[0].when[0].of: there is no stat "ghost-stat" in this game');
    });

    it("saves bandNamed, songs, nameBand, compose.onWritten, room.hints, and previews {band} (1.50)", async () => {
        const { game, projectId } = await seededGame();
        await game.save(projectId, "stat", { id: "lyrics", name: "Lyrics", start: 0, hidden: true });

        const composeWithOnWritten = {
            compose: 3,
            memories: true as const,
            quality: "lyrics",
            needMore: "Need three memories for {band}.",
            spots: [{ x: 200, y: 600 }, { x: 500, y: 600 }, { x: 800, y: 600 }],
            onWritten: [
                { set: "door-open", to: true },
                { reachGoal: "enter-shop" },
                { say: "{band} has a brand new song!" },
            ],
        };
        const room150 = {
            ...streetWith({
                verb: "write",
                when: [{ bandNamed: true as const }, { songs: { atLeast: 0, atMost: 5 } }],
                effects: [{ nameBand: true as const }, composeWithOnWritten],
            }),
            hints: [
                { when: [{ not: { bandNamed: true as const } }], text: "Click to name {band}." },
                { when: [{ songs: { atLeast: 1 } }], text: "{band} has songs on the setlist." },
            ],
        };
        await game.save(projectId, "room", room150);
        const saved = await game.get(projectId, "room", "street");
        expect(saved.hints).toEqual(room150.hints);
        expect(saved.hotspots.find((h) => h.id === "sign")?.interactions[0].effects).toEqual([{ nameBand: true }, composeWithOnWritten]);

        // Refuses invalid 1.50 shapes: non-true bandNamed/nameBand, empty/inverted songs bounds, nested compose or pickUp in onWritten, missing ref in onWritten or hints.
        expect(
            await game.saveRefusal(projectId, "room", streetWith({ verb: "look", when: [{ bandNamed: false as unknown as true }], effects: [] })),
        ).toMatch(/must be true/);
        expect(
            await game.saveRefusal(projectId, "room", streetWith({ verb: "look", when: [{ songs: {} }], effects: [] })),
        ).toMatch(/must give atLeast, atMost or both/);
        expect(
            await game.saveRefusal(projectId, "room", streetWith({ verb: "look", when: [{ songs: { atLeast: 3, atMost: 1 } }], effects: [] })),
        ).toMatch(/atLeast is more than atMost/);
        expect(
            await game.saveRefusal(projectId, "room", streetWith({ verb: "look", effects: [{ nameBand: false as unknown as true }] })),
        ).toMatch(/must be true/);
        expect(
            await game.saveRefusal(projectId, "room", streetWith({
                verb: "write",
                effects: [{
                    ...composeWithOnWritten,
                    onWritten: [{ compose: 3, memories: true, spots: [{ x: 200, y: 600 }, { x: 500, y: 600 }, { x: 800, y: 600 }] }],
                }],
            })),
        ).toMatch(/cannot nest a compose inside onWritten/);
        expect(
            await game.saveRefusal(projectId, "room", streetWith({
                verb: "write",
                effects: [{ ...composeWithOnWritten, onWritten: [{ pickUp: "map" }] }],
            })),
        ).toMatch(/goes only in a hotspot's interactions/);
        expect(
            await game.saveRefusal(projectId, "room", streetWith({
                verb: "write",
                effects: [{ ...composeWithOnWritten, onWritten: [{ set: "ghost-flag", to: true }] }],
            })),
        ).toMatch(/there is no flag "ghost-flag"/);
        expect(
            await game.saveRefusal(projectId, "room", {
                ...streetWith({ verb: "look", effects: [] }),
                hints: [{ when: [{ flag: "ghost-flag" }], text: "Nope." }],
            }),
        ).toMatch(/there is no flag "ghost-flag"/);

        // Conversation preview substitutes {band} with "the band" while unnamed.
        await game.save(projectId, "conversation", {
            id: "band-chat",
            character: "bartender",
            entry: "a",
            nodes: [
                { id: "a", type: "line", speaker: "bartender", text: "Ready to book {band}, {protagonist}?", next: "b" },
                { id: "b", type: "choice", options: [{ text: "{band} is ready!", next: null }] },
            ],
        });
        expect(await game.call("preview_conversation", { projectId, conversationId: "band-chat", steps: [] })).toMatchObject({
            transcript: [{ speaker: "bartender", text: `Ready to book the band, ${PROTAGONIST}?` }],
            awaiting: { nodeId: "b", kind: "choice", options: [{ index: 0, text: "the band is ready!" }] },
        });
    });

    it("saves weeks.unit, weeks.day, startDay/endDay, day/showNight/dayOver, and ago of day (1.51)", async () => {
        const { game, projectId } = await seededGame();
        const weeks151 = {
            id: "weeks" as const,
            actions: 6,
            unit: "days" as const,
            show: { room: "street", hotspot: "sign" },
            from: { act: "1" },
            day: {
                endLine: "Long day. Time to turn in.",
                sleep: { room: "street", at: { x: 640, y: 600 } },
                morningLine: "Morning already.",
                fadeMs: 400,
                onEnd: [{ when: [{ day: { atLeast: 1 } }], effects: [{ set: "door-open", to: true }] }],
                onMorning: [{ when: [{ flag: "door-open" }], effects: [{ say: "New day." }] }],
                startWith: [{ effects: [{ say: "Day one." }] }],
            },
        };
        await game.save(projectId, "weeks", weeks151);
        expect(await game.get(projectId, "weeks", "weeks")).toEqual(weeks151);

        const room151 = streetWith({
            verb: "look",
            when: [
                { day: { atLeast: 1, atMost: 6 } },
                { showNight: true as const },
                { not: { dayOver: true as const } },
                { ago: { flag: "door-open" }, steps: 2, of: "day" },
            ],
            effects: [{ startDay: true as const }, { endDay: true as const }],
        });
        await game.save(projectId, "room", room151);
        expect((await game.get(projectId, "room", "street")).hotspots.find((h) => h.id === "sign")?.interactions[0]).toMatchObject({
            when: [
                { day: { atLeast: 1, atMost: 6 } },
                { showNight: true },
                { not: { dayOver: true } },
                { ago: { flag: "door-open" }, steps: 2, of: "day" },
            ],
            effects: [{ startDay: true }, { endDay: true }],
        });

        // Refuses invalid 1.51 shapes.
        expect(
            await game.saveRefusal(projectId, "weeks", { ...weeks151, unit: "hours" as unknown as "days" }),
        ).toMatch(/must be "steps" or "days"/);
        expect(
            await game.saveRefusal(projectId, "weeks", { ...weeks151, day: { endLine: "   " } }),
        ).toMatch(/cannot be empty/);
        expect(
            await game.saveRefusal(projectId, "weeks", { ...weeks151, day: { fadeMs: -1 } }),
        ).toMatch(/must be 0 or more/);
        expect(
            await game.saveRefusal(projectId, "weeks", { ...weeks151, day: { sleep: { room: "ghost-room" } } }),
        ).toMatch(/there is no room "ghost-room"/);
        expect(
            await game.saveRefusal(projectId, "weeks", { ...weeks151, day: { sleep: { room: "street", at: { x: 10, y: 10 } } } }),
        ).toMatch(/off the floor of room "street"/);
        expect(
            await game.saveRefusal(projectId, "weeks", { ...weeks151, day: { onEnd: [{ effects: [{ endDay: true }] }] } }),
        ).toMatch(/cannot be used inside weeks\.day reactions/);
        expect(
            await game.saveRefusal(projectId, "weeks", { ...weeks151, day: { startWith: [{ effects: [{ startDay: true }] }] } }),
        ).toMatch(/cannot be used inside weeks\.day reactions/);
        expect(
            await game.saveRefusal(projectId, "weeks", { ...weeks151, day: { onMorning: [{ effects: [{ pickUp: "map" }] }] } }),
        ).toMatch(/goes only in a hotspot's interactions/);
        expect(
            await game.saveRefusal(projectId, "room", streetWith({ verb: "look", when: [{ day: {} }], effects: [] })),
        ).toMatch(/must give atLeast, atMost or both/);
        expect(
            await game.saveRefusal(projectId, "room", streetWith({ verb: "look", when: [{ day: { atLeast: 4, atMost: 2 } }], effects: [] })),
        ).toMatch(/atLeast is more than atMost/);
        expect(
            await game.saveRefusal(projectId, "room", streetWith({ verb: "look", when: [{ showNight: false as unknown as true }], effects: [] })),
        ).toMatch(/must be true/);
        expect(
            await game.saveRefusal(projectId, "room", streetWith({ verb: "look", when: [{ dayOver: false as unknown as true }], effects: [] })),
        ).toMatch(/must be true/);
        expect(
            await game.saveRefusal(projectId, "room", streetWith({ verb: "look", effects: [{ startDay: false as unknown as true }] })),
        ).toMatch(/must be true/);
        expect(
            await game.saveRefusal(projectId, "room", streetWith({ verb: "look", effects: [{ endDay: false as unknown as true }] })),
        ).toMatch(/must be true/);
    });

    it("saves computed changeStat.by, highest.tie, and ranking score row names (1.54)", async () => {
        const { game, projectId } = await seededGame();
        await game.save(projectId, "stat", { id: "music", name: "Music", start: 1 });
        await game.save(projectId, "stat", { id: "looks", name: "Looks", start: 1 });
        await game.save(projectId, "stat", { id: "total", name: "Total", sumOf: ["music", "looks"] });

        const interaction154 = {
            verb: "look" as const,
            when: [{ highest: "looks", among: ["music", "looks"], tie: "recent" as const }],
            effects: [
                { changeStat: "followers", by: { stat: "total", times: 2, plus: 5, max: 50 } },
                { changeStat: "music", by: { stat: "followers" } },
            ],
        };
        await game.save(projectId, "room", streetWith(interaction154));
        expect((await game.get(projectId, "room", "street")).hotspots.find((h) => h.id === "sign")?.interactions[0]).toEqual(interaction154);

        const charts154 = {
            id: "charts",
            name: "Charts",
            entries: [
                {
                    id: "paws",
                    name: "{protagonist}",
                    player: true as const,
                    score: [
                        { when: [{ bandNamed: true as const }], value: { stat: "total" }, name: "{band}" },
                        { value: { stat: "followers", plus: 5 }, name: "{protagonist} (solo)" },
                    ],
                },
            ],
        };
        await game.save(projectId, "ranking", charts154);
        expect(await game.get(projectId, "ranking", "charts")).toEqual(charts154);

        // Refuses invalid 1.54 shapes and unknown stat references.
        expect(
            await game.saveRefusal(projectId, "room", streetWith({ verb: "look", when: [{ highest: "looks", among: ["music", "looks"], tie: "last" as unknown as "recent" }], effects: [] })),
        ).toMatch(/must be "first" or "recent"/);
        expect(
            await game.saveRefusal(projectId, "room", streetWith({ verb: "look", effects: [{ changeStat: "followers", by: { stat: "ghost-stat", times: 2 } }] })),
        ).toMatch(/there is no stat "ghost-stat"/);
        expect(
            await game.saveRefusal(projectId, "room", streetWith({ verb: "look", effects: [{ changeStat: "followers", by: { stat: "music", min: 5 } as unknown as { stat: string } }] })),
        ).toMatch(/Unrecognized key/);
        expect(
            await game.saveRefusal(projectId, "ranking", {
                id: "charts",
                name: "Charts",
                entries: [{ id: "paws", name: "Paws", player: true, score: [{ value: 10, name: "   " }] }],
            }),
        ).toMatch(/cannot be empty/);
    });

    it("saves Goal.hints, Deal.hints, and Character.givesHints (1.55) and refuses invalid hint steps", async () => {
        const { game, projectId } = await seededGame();
        const goalHints = [
            { after: { steps: 3 }, text: "Ask around the pub for someone who knows the street." },
            { after: { steps: 6, asks: 2 }, text: "Try using the map to find the shop." },
        ];
        await game.save(projectId, "act", {
            id: "1",
            name: "Act 1",
            goals: [{ id: "enter-shop", name: "Enter the shop", hints: goalHints }],
        });
        expect((await game.get(projectId, "act", "1")).goals[0].hints).toEqual(goalHints);

        const dealHints = [
            { after: { asks: 1 }, text: "Something to help you navigate." },
            { after: { steps: 5, asks: 2 }, text: "Show them the map." },
        ];
        await game.save(projectId, "character", {
            id: "bartender",
            name: "Bartender",
            model: "character/bartender",
            givesHints: true,
            deals: [
                {
                    id: "directions",
                    reaches: "enter-shop",
                    asks: "something that shows the way around town",
                    judge: "engine",
                    show: ["map"],
                    gives: { effects: [{ reachGoal: "enter-shop" }], line: "Right down the lane." },
                    hints: dealHints,
                },
            ],
        });
        const savedBartender = await game.get(projectId, "character", "bartender");
        expect(savedBartender.givesHints).toBe(true);
        expect(savedBartender.deals?.[0].hints).toEqual(dealHints);

        // Refuses after with neither steps nor asks, negative or non-integer values, unknown keys, or empty text.
        expect(
            await game.saveRefusal(projectId, "act", {
                id: "1",
                name: "Act 1",
                goals: [{ id: "enter-shop", name: "Enter", hints: [{ after: {}, text: "A hint." }] }],
            }),
        ).toMatch(/must give steps, asks or both/);
        expect(
            await game.saveRefusal(projectId, "act", {
                id: "1",
                name: "Act 1",
                goals: [{ id: "enter-shop", name: "Enter", hints: [{ after: { steps: -1 }, text: "A hint." }] }],
            }),
        ).toMatch(/must be a whole number, 0 or more/);
        expect(
            await game.saveRefusal(projectId, "act", {
                id: "1",
                name: "Act 1",
                goals: [{ id: "enter-shop", name: "Enter", hints: [{ after: { asks: 1.5 }, text: "A hint." }] }],
            }),
        ).toMatch(/must be a whole number, 0 or more/);
        expect(
            await game.saveRefusal(projectId, "act", {
                id: "1",
                name: "Act 1",
                goals: [{ id: "enter-shop", name: "Enter", hints: [{ after: { steps: 2, turns: 1 } as unknown as { steps: number }, text: "A hint." }] }],
            }),
        ).toMatch(/Unrecognized key/);
        expect(
            await game.saveRefusal(projectId, "act", {
                id: "1",
                name: "Act 1",
                goals: [{ id: "enter-shop", name: "Enter", hints: [{ after: { steps: 2 }, text: "   " }] }],
            }),
        ).toMatch(/cannot be empty/);
    });

    it("saves schema 1.56 living places (Room.props.presentWhen, seated clips, hold.state) and refuses conflicts", async () => {
        const { game, projectId } = await seededGame();
        await game.save(projectId, "model", model("scene/pub", { kind: "scene" }));
        await game.save(projectId, "model", model("object/pint", { kind: "object" }));
        await game.save(projectId, "object", { id: "pint", name: "Pint", model: "object/pint" });
        await game.save(projectId, "character", { id: "regular", name: "Regular", model: "character/bartender" });

        const pub = room(
            "pub",
            [
                {
                    id: "regular",
                    verb: "Talk to",
                    target: {
                        entity: "regular",
                        at: { x: 400, y: 600 },
                        seat: "stool-1",
                        clip: "drink",
                        patrol: {
                            path: [
                                { at: { x: 420, y: 600 }, hold: { object: "pint", state: "full" } },
                                { at: { x: 450, y: 600 }, hold: "pint", state: "half" },
                                { at: { x: 480, y: 600 }, seat: "stool-2", clip: "eat" },
                            ],
                        },
                    },
                    walkTo: { x: 400, y: 600 },
                    interactions: [{ verb: "talk", effects: [{ hold: "pint", state: "full", by: "regular" }] }],
                },
            ],
            {
                props: [
                    { object: "pint", at: "bar-1", state: "full", presentWhen: [{ flag: "door-open" }] },
                    { object: "pint", at: "bar-1", state: "empty", presentWhen: [{ not: { flag: "door-open" } }] },
                ],
                onStart: [
                    {
                        effects: [
                            { compose: 1, essentials: ["regular"], spots: [{ x: 400, y: 600, pose: "chat" }] },
                        ],
                    },
                ],
            },
        );
        const saved = await game.save(projectId, "room", pub);
        expect(saved.props).toHaveLength(2);
        expect(saved.hotspots[0].target).toMatchObject({ seat: "stool-1", clip: "drink" });

        // Duplicate unconditional props at the same place are still refused.
        expect(
            await game.saveRefusal(projectId, "room", room("pub", [], {
                props: [{ object: "pint", at: "bar-1" }, { object: "pint", at: "bar-1" }],
            })),
        ).toMatch(/already has a prop/);

        // putDown does not take presentWhen.
        expect(
            await game.saveRefusal(projectId, "room", room("pub", [{
                id: "regular", verb: "Talk to", walkTo: { x: 400, y: 600 }, interactions: [],
                target: {
                    entity: "regular", at: { x: 400, y: 600 },
                    patrol: { path: [{ at: { x: 420, y: 600 }, putDown: { object: "pint", at: "bar-1", presentWhen: [{ flag: "door-open" }] } as never }] },
                },
            }])),
        ).toMatch(/Unrecognized key/);

        // hold.state and stop.state cannot both be set.
        expect(
            await game.saveRefusal(projectId, "room", room("pub", [{
                id: "regular", verb: "Talk to", walkTo: { x: 400, y: 600 }, interactions: [],
                target: {
                    entity: "regular", at: { x: 400, y: 600 },
                    patrol: { path: [{ at: { x: 420, y: 600 }, hold: { object: "pint", state: "full" }, state: "half" }] },
                },
            }])),
        ).toMatch(/state/);

        // Placement clip cannot pair with a non-sit pose, and stop seat cannot pair with a non-seated clip.
        expect(
            await game.saveRefusal(projectId, "room", room("pub", [{
                id: "regular", verb: "Talk to", walkTo: { x: 400, y: 600 }, interactions: [],
                target: { entity: "regular", at: { x: 400, y: 600 }, pose: "lean", clip: "drink" },
            }])),
        ).toMatch(/seated placement/i);
        expect(
            await game.saveRefusal(projectId, "room", room("pub", [{
                id: "regular", verb: "Talk to", walkTo: { x: 400, y: 600 }, interactions: [],
                target: { entity: "regular", at: { x: 400, y: 600 }, patrol: { path: [{ at: { x: 420, y: 600 }, seat: "stool-1", clip: "wave" }] } },
            }])),
        ).toMatch(/clip/i);
    });

    it("saves schema 1.59 table service (serves, orders, place, consumeMs) and refuses invalid pairings", async () => {
        const { game, projectId } = await seededGame();
        await game.save(projectId, "model", model("scene/pub", { kind: "scene" }));
        await game.save(projectId, "model", model("object/pint", { kind: "object" }));
        await game.save(projectId, "object", { id: "pint", name: "Pint", model: "object/pint" });
        await game.save(projectId, "model", model("object/tray", { kind: "object" }));
        await game.save(projectId, "object", { id: "tray", name: "Tray", model: "object/tray" });
        await game.save(projectId, "character", { id: "regular", name: "Regular", model: "character/bartender" });

        const pub = room("pub", [
            {
                id: "bartender",
                verb: "Talk to",
                walkTo: { x: 300, y: 600 },
                interactions: [],
                target: {
                    entity: "bartender",
                    at: { x: 300, y: 600 },
                    serves: {
                        from: { place: "hatch", at: { x: 320, y: 600 } },
                        tables: ["table-1", { place: "table-2", at: { x: 500, y: 600 }, faces: "camera" }],
                        back: "hatch",
                        tray: "tray",
                        capacity: 3,
                    },
                },
            },
            {
                id: "regular",
                verb: "Talk to",
                walkTo: { x: 500, y: 600 },
                interactions: [],
                target: {
                    entity: "regular",
                    at: { x: 500, y: 600 },
                    seat: "stool-2",
                    place: "table-2",
                    orders: ["pint"],
                    consumeMs: 12000,
                },
            },
        ]);
        const saved = await game.save(projectId, "room", pub);
        expect(saved.hotspots[0].target).toMatchObject({ serves: { tray: "tray", capacity: 3 } });
        expect(saved.hotspots[1].target).toMatchObject({ orders: ["pint"], place: "table-2", consumeMs: 12000 });

        // Refuses serves + patrol together.
        expect(
            await game.saveRefusal(projectId, "room", room("pub", [{
                id: "bartender", verb: "Talk to", walkTo: { x: 300, y: 600 }, interactions: [],
                target: {
                    entity: "bartender", at: { x: 300, y: 600 },
                    serves: { from: "hatch", tables: ["table-1"] },
                    patrol: { path: [{ x: 320, y: 600 }] },
                },
            }])),
        ).toMatch(/patrol.*serves|serves.*patrol/i);

        // Refuses duplicate serves.tables.
        expect(
            await game.saveRefusal(projectId, "room", room("pub", [{
                id: "bartender", verb: "Talk to", walkTo: { x: 300, y: 600 }, interactions: [],
                target: {
                    entity: "bartender", at: { x: 300, y: 600 },
                    serves: { from: "hatch", tables: ["table-1", { place: "table-1", at: { x: 400, y: 600 } }] },
                },
            }])),
        ).toMatch(/listed more than once/);

        // Refuses orders without seat/seats/place, and consumeMs without orders.
        expect(
            await game.saveRefusal(projectId, "room", room("pub", [{
                id: "regular", verb: "Talk to", walkTo: { x: 500, y: 600 }, interactions: [],
                target: { entity: "regular", at: { x: 500, y: 600 }, orders: ["pint"] },
            }])),
        ).toMatch(/orders/);
        expect(
            await game.saveRefusal(projectId, "room", room("pub", [{
                id: "regular", verb: "Talk to", walkTo: { x: 500, y: 600 }, interactions: [],
                target: { entity: "regular", at: { x: 500, y: 600 }, seat: "stool-2", consumeMs: 5000 },
            }])),
        ).toMatch(/consumeMs/);

        // Refuses unknown object ids in serves.tray and orders.
        expect(
            await game.saveRefusal(projectId, "room", room("pub", [{
                id: "bartender", verb: "Talk to", walkTo: { x: 300, y: 600 }, interactions: [],
                target: { entity: "bartender", at: { x: 300, y: 600 }, serves: { from: "hatch", tables: ["table-1"], tray: "ghost" } },
            }])),
        ).toMatch(/there is no object "ghost"/);
        expect(
            await game.saveRefusal(projectId, "room", room("pub", [{
                id: "regular", verb: "Talk to", walkTo: { x: 500, y: 600 }, interactions: [],
                target: { entity: "regular", at: { x: 500, y: 600 }, place: "table-1", orders: ["ghost"] },
            }])),
        ).toMatch(/there is no object "ghost"/);
    });

    it("saves schema 1.60 errands, queues, seat pools and group visits, and refuses invalid configs", async () => {
        const { game, projectId } = await seededGame();
        await game.save(projectId, "model", model("scene/coop", { kind: "scene" }));
        await game.save(projectId, "model", model("object/basket", { kind: "object" }));
        await game.save(projectId, "object", { id: "basket", name: "Basket", model: "object/basket" });
        await game.save(projectId, "character", { id: "shopper", name: "Shopper", model: "character/bartender" });
        await game.save(projectId, "character", { id: "friend", name: "Friend", model: "character/bartender" });

        const coop = room(
            "coop",
            [
                {
                    id: "front", name: "Front door", verb: "Go out", target: { node: "front" },
                    walkTo: { x: 200, y: 600 }, door: true, interactions: [],
                },
                {
                    id: "bartender", verb: "Talk to", walkTo: { x: 300, y: 600 }, interactions: [],
                    target: { entity: "bartender", at: { x: 300, y: 600 } },
                },
                {
                    id: "shopper", verb: "Talk to", walkTo: { x: 400, y: 600 }, interactions: [],
                    target: {
                        entity: "shopper",
                        at: { x: 400, y: 600 },
                        seats: ["bench-1", "bench-2"],
                        clip: "chat",
                        visit: { via: "front", stayMs: 20000, awayMs: 10000, with: ["friend"] },
                        patrol: {
                            once: true,
                            path: [
                                { at: { x: 420, y: 600 }, hold: { object: "basket", state: "empty" }, pauseMs: 1000 },
                                {
                                    pick: 2,
                                    from: [
                                        { at: { x: 500, y: 600 }, clip: "use", heldState: "next" },
                                        { at: { x: 600, y: 600 }, clip: "use", heldState: "half" },
                                    ],
                                    heldStates: ["half", "full"],
                                },
                                {
                                    at: { x: 340, y: 600 },
                                    queue: { id: "till", spacing: 0.7, max: 4, behind: { x: 1, y: 0 }, cashier: "bartender", cashierClip: "use" },
                                    counterpart: { character: "bartender", clip: "wave" },
                                },
                            ],
                        },
                    },
                },
                {
                    id: "friend", verb: "Talk to", walkTo: { x: 440, y: 600 }, interactions: [],
                    target: { entity: "friend", at: { x: 440, y: 600 } },
                },
            ],
            { seatGroups: [["bench-1", "bench-2"]] },
        );
        const saved = await game.save(projectId, "room", coop);
        expect(saved.seatGroups).toEqual([["bench-1", "bench-2"]]);
        expect(saved.hotspots[2].target).toMatchObject({ seats: ["bench-1", "bench-2"], visit: { with: ["friend"] }, patrol: { once: true } });

        // Refuses pool pick > from.length.
        expect(
            await game.saveRefusal(projectId, "room", room("coop", [{
                id: "shopper", verb: "Talk to", walkTo: { x: 400, y: 600 }, interactions: [],
                target: {
                    entity: "shopper", at: { x: 400, y: 600 },
                    patrol: { path: [{ pick: 3, from: [{ x: 420, y: 600 }, { x: 450, y: 600 }] }] },
                },
            }])),
        ).toMatch(/cannot pick 3 from only 2 stops/);

        // Refuses seat + seats together.
        expect(
            await game.saveRefusal(projectId, "room", room("coop", [{
                id: "shopper", verb: "Talk to", walkTo: { x: 400, y: 600 }, interactions: [],
                target: { entity: "shopper", at: { x: 400, y: 600 }, seat: "bench-1", seats: ["bench-1", "bench-2"] },
            }])),
        ).toMatch(/seat/i);

        // Refuses heldState paired with putAway.
        expect(
            await game.saveRefusal(projectId, "room", room("coop", [{
                id: "shopper", verb: "Talk to", walkTo: { x: 400, y: 600 }, interactions: [],
                target: {
                    entity: "shopper", at: { x: 400, y: 600 },
                    patrol: { path: [{ at: { x: 420, y: 600 }, heldState: "full", putAway: true }] },
                },
            }])),
        ).toMatch(/heldState/);

        // Refuses queue paired with seat, queue.cashierClip without cashier, and zero queue.behind.
        expect(
            await game.saveRefusal(projectId, "room", room("coop", [{
                id: "shopper", verb: "Talk to", walkTo: { x: 400, y: 600 }, interactions: [],
                target: {
                    entity: "shopper", at: { x: 400, y: 600 },
                    patrol: { path: [{ at: { x: 420, y: 600 }, seat: "bench-1", queue: true }] },
                },
            }])),
        ).toMatch(/queue/i);
        expect(
            await game.saveRefusal(projectId, "room", room("coop", [{
                id: "shopper", verb: "Talk to", walkTo: { x: 400, y: 600 }, interactions: [],
                target: {
                    entity: "shopper", at: { x: 400, y: 600 },
                    patrol: { path: [{ at: { x: 420, y: 600 }, queue: { cashierClip: "use" } }] },
                },
            }])),
        ).toMatch(/cashierClip/i);
        expect(
            await game.saveRefusal(projectId, "room", room("coop", [{
                id: "shopper", verb: "Talk to", walkTo: { x: 400, y: 600 }, interactions: [],
                target: {
                    entity: "shopper", at: { x: 400, y: 600 },
                    patrol: { path: [{ at: { x: 420, y: 600 }, queue: { behind: { x: 0, y: 0 } } }] },
                },
            }])),
        ).toMatch(/zero/i);

        // Refuses visit.with including self or duplicates.
        expect(
            await game.saveRefusal(projectId, "room", room("coop", [
                { id: "front", name: "Front", verb: "Go", target: { node: "front" }, walkTo: { x: 200, y: 600 }, door: true, interactions: [] },
                {
                    id: "shopper", verb: "Talk to", walkTo: { x: 400, y: 600 }, interactions: [],
                    target: { entity: "shopper", at: { x: 400, y: 600 }, visit: { via: "front", with: ["shopper"] } },
                },
            ])),
        ).toMatch(/cannot include the visiting character itself/i);
        expect(
            await game.saveRefusal(projectId, "room", room("coop", [
                { id: "front", name: "Front", verb: "Go", target: { node: "front" }, walkTo: { x: 200, y: 600 }, door: true, interactions: [] },
                {
                    id: "shopper", verb: "Talk to", walkTo: { x: 400, y: 600 }, interactions: [],
                    target: { entity: "shopper", at: { x: 400, y: 600 }, visit: { via: "front", with: ["friend", "friend"] } },
                },
            ])),
        ).toMatch(/lists "friend" twice/);

        // Refuses empty seatGroups entries or duplicate seat ids.
        expect(
            await game.saveRefusal(projectId, "room", room("coop", [], { seatGroups: [[]] })),
        ).toMatch(/at least one seat/i);
        expect(
            await game.saveRefusal(projectId, "room", room("coop", [], { seatGroups: [["bench-1", "bench-1"]] })),
        ).toMatch(/lists seat "bench-1" twice/);
    });
});

describe("patch_game_object", () => {
    it("patches top-level fields, upserts hotspots by id preserving interactions, appends new hotspots, and removes by id", async () => {
        const { game, projectId } = await seededGame();
        await game.save(projectId, "room", room("street", [
            FLYER,
            DOOR,
            sign({ verb: "look", effects: [{ say: "Mind the paint." }] }),
        ]));

        const updated = await game.call<GameObjectOutput>("patch_game_object", {
            projectId,
            kind: "room",
            id: "street",
            patch: { description: "A freshly patched street." },
            upsert: {
                hotspots: [
                    { id: "sign", walkTo: { x: 700, y: 550 } },
                    { id: "lamp", name: "Lamp", verb: "Look at", target: { node: "lamp" }, walkTo: { x: 300, y: 500 }, interactions: [] },
                ],
            },
            remove: { hotspots: ["flyer"] },
        });

        expect(updated).toMatchObject({ id: "street", description: "A freshly patched street." });
        const hotspots = (updated as unknown as { hotspots: Hotspot[] }).hotspots;
        expect(hotspots.map((h) => h.id)).toEqual(["door", "sign", "lamp"]);
        expect(hotspots.find((h) => h.id === "sign")).toMatchObject({
            id: "sign",
            name: "Sign",
            walkTo: { x: 700, y: 550 },
            interactions: [{ verb: "look", effects: [{ say: "Mind the paint." }] }],
        });
    });

    it("deletes optional top-level and upserted item keys when set to null", async () => {
        const { game, projectId } = await seededGame();
        await game.save(projectId, "stat", { id: "looks", name: "Looks", start: 0, hidden: true });

        const updated = await game.call<GameObjectOutput>("patch_game_object", {
            projectId,
            kind: "stat",
            id: "looks",
            patch: { hidden: null },
        });
        expect(updated).toEqual({ id: "looks", name: "Looks", start: 0 });
    });

    it("refuses missing objects, id changes, non-array upsert/remove, and schema-invalid merged results", async () => {
        const { game, projectId } = await seededGame();
        await game.save(projectId, "stat", { id: "looks", name: "Looks", start: 0 });

        expect(
            await game.refusal("patch_game_object", { projectId, kind: "stat", id: "missing", patch: { start: 1 } }),
        ).toMatch(/not found/i);

        expect(
            await game.refusal("patch_game_object", { projectId, kind: "stat", id: "looks", patch: { id: "other" } }),
        ).toMatch(/rename_game_object/);

        expect(
            await game.refusal("patch_game_object", { projectId, kind: "stat", id: "looks", upsert: { name: [{ id: "x" }] } }),
        ).toMatch(/not an array/);

        expect(
            await game.refusal("patch_game_object", { projectId, kind: "stat", id: "looks", remove: { name: ["x"] } }),
        ).toMatch(/not an array/);

        expect(
            await game.refusal("patch_game_object", { projectId, kind: "stat", id: "looks", patch: { hidden: "yes" } }),
        ).toMatch(/^hidden: /);
    });
});
