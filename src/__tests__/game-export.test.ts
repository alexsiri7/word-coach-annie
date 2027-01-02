import { describe, it, expect } from "vitest";
import { bundleFilesOf, conversationFiles } from "@/lib/game/bundle";
import { exportGame, sheetOf } from "@/lib/game/export";
import { lintGame } from "@/lib/game/lint";
import { referencesOf } from "@/lib/game/references";
import { renameInGame } from "@/lib/game/rename";
import { EffectSchema, GameObjectEntrySchema, type Character, type GameObjectEntry } from "@/schemas/game-objects";
import { improvNode } from "./game-fixtures";

const e = (kind: string, object: object) => GameObjectEntrySchema.parse({ kind, object }) as GameObjectEntry;
const settings = e("game", { id: "game", name: "G", start: { room: "street", items: [] }, protagonist: { name: "P", model: "character/c" } });
const clean = { errors: [], warnings: [] };
const floor = [{ x: 0, y: 500 }, { x: 1280, y: 500 }, { x: 1280, y: 640 }, { x: 0, y: 640 }];
/** A world, its room and, unless `entries` have acts, an act: what the engine needs to play anything. */
const playable = (entries: GameObjectEntry[]) => [
    settings,
    e("world", { id: "street", name: "Street", start: "street" }),
    e("room", { id: "street", world: "street", model: "scene/s", label: "Street", place: { verb: "In", name: "the street" }, hint: "", start: { x: 640, y: 600 }, walkable: floor, hotspots: [] }),
    ...(entries.some((entry) => entry.kind === "act") ? [] : [e("act", { id: "1", name: "One", goals: [{ id: "start", name: "Start" }] })]),
    ...entries,
];
const conversation = (id: string, nodes: object[]) => e("conversation", { id, character: "bartender", entry: "improv", nodes });
/** The character the conversations are with: one with outcomes is its own file, which names it. */
const bartender = e("character", { id: "bartender", name: "Bartender", model: "character/c" });

const refusal = (entries: GameObjectEntry[]) => {
    const result = exportGame(playable(entries), clean);
    return "refused" in result ? result.refused : [];
};

describe("exportGame", () => {
    it("exports a scripted conversation as its own file, naming schema 1.15 (Punland's conversations as graphs)", () => {
        const nodes = [
            { id: "hello", type: "line", speaker: "bartender", text: "Hello.", next: "ask" },
            { id: "ask", type: "choice", options: [{ text: "A job?", next: "hire" }, { text: "Bye.", when: [{ goal: "start" }], next: null }] },
            { id: "hire", type: "action", effects: [{ reachGoal: "start" }], next: "check" },
            { id: "check", type: "branch", if: [{ goal: "start" }], then: null, else: "hello" },
        ];
        const result = exportGame(playable([e("character", { id: "bartender", name: "Bartender", model: "character/c" }), e("conversation", { id: "scripted", character: "bartender", entry: "hello", nodes })]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.15");
        expect(read("manifest.json").files).toContain("content/conversations/scripted.json");
        expect(read("content/conversations/scripted.json")).toEqual({ id: "scripted", character: "bartender", entry: "hello", nodes });
        // A lone improv node is its character's sheet, with no file of its own until a converse names it.
        const improvOnly = exportGame(playable([e("character", { id: "bartender", name: "Bartender", model: "character/c" }), conversation("talk", [improvNode({ outcomes: [] })])]), clean);
        if ("refused" in improvOnly) throw new Error(improvOnly.refused.join("\n"));
        expect(improvOnly.bundle.files.map((f) => f.path)).not.toContain("content/conversations/talk.json");
    });

    it("exports an improv node's several outcomes, with their effects, in its conversation while keeping sheet triggers aligned with characters.json", () => {
        const outcomes = [
            { id: "promised", when: "she promises", requires: [{ goal: "start" }], line: "I promise.", effects: [{ set: "door-open", to: true }], next: null },
            { id: "refused", when: "she refuses", useItem: "map", effects: [], next: null },
        ];
        const result = exportGame(playable([e("character", { id: "bartender", name: "Bartender", model: "character/c" }), e("flag", { id: "door-open" }), e("item", { id: "map", name: "Map", noUse: "No." }), conversation("talk", [improvNode({ outcomes })])]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(read("content/conversations/talk.json").nodes[0].outcomes).toEqual(outcomes);
        expect(read("characters/bartender.json").triggers).toBeUndefined();
    });

    it("exports a conversation another conversation goes on to, and lets the protagonist speak a line", () => {
        // The crows' introductions: lines (the player's among them), then the crow's own improvised conversation.
        const intro = e("conversation", {
            id: "intro",
            character: "bartender",
            entry: "hi",
            nodes: [
                { id: "hi", type: "line", speaker: "bartender", text: "Evening.", next: "me" },
                { id: "me", type: "line", speaker: "player", text: "Evening!", next: "on" },
                { id: "on", type: "action", effects: [{ converse: "talk" }], next: null },
            ],
        });
        const opening = e("act", { id: "1", name: "One", goals: [{ id: "start", name: "Start", onReach: [{ effects: [{ converse: "intro" }] }] }] });
        const entries = playable([bartender, opening, intro, conversation("talk", [improvNode({ outcomes: [] })])]);
        expect(lintGame(entries).errors.filter((f) => f.object.kind === "conversation" || f.object.kind === "act")).toEqual([]);
        const result = exportGame(entries, clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const paths = result.bundle.files.map((f) => f.path);
        expect(paths).toContain("content/conversations/intro.json");
        expect(paths).toContain("content/conversations/talk.json");
    });

    it("writes the player's questions and the knowledge that answers them, and each character's NPC model into its sheet, as schema 1.16", () => {
        const bartender = e("character", {
            id: "bartender",
            name: "Bartender",
            model: "character/c",
            personality: "Dry, unhurried and quietly kind.",
            goals: [{ text: "Keep the bar running." }, { text: "Find a cook.", when: [{ not: { flag: "door-open" } }] }],
            knows: ["meet-mayor"],
        });
        const dog = e("character", { id: "dog", name: "Dog", model: "character/c", doesNotKnow: ["mayor-office"] });
        const questions = [
            e("question", { id: "where-mayor", text: "Where do I find the Mayor?", opensWhen: [{ flag: "door-open" }] }),
            e("question", { id: "prove-it", text: "How do I prove I live here?" }),
        ];
        const knowledge = [
            e("knowledge", { id: "mayor-office", answers: ["where-mayor"], fact: "Her office is off the High Street.", line: "Off the High Street, kid.", common: true, effects: [{ set: "door-open", to: true }] }),
            e("knowledge", { id: "meet-mayor", answers: ["prove-it"], fact: "Win the Mayor over.", line: "Meet the Mayor." }),
        ];
        const result = exportGame(
            playable([bartender, dog, e("flag", { id: "door-open" }), ...questions, ...knowledge, conversation("talk", [improvNode({ persona: "Old persona." })])]),
            clean,
        );
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.16");
        expect(read("content/knowledge.json")).toEqual({ questions: questions.map((q) => q.object), knowledge: knowledge.map((k) => k.object) });
        // The engine gets what the rules need; the personality and goals are the sheet's.
        expect(read("content/characters.json").characters).toEqual([
            { id: "bartender", name: "Bartender", model: "character/c", knows: ["meet-mayor"] },
            { id: "dog", name: "Dog", model: "character/c", doesNotKnow: ["mayor-office"] },
        ]);
        const sheet = read("characters/bartender.json");
        expect(sheet.sheet.startsWith("Dry, unhurried and quietly kind.")).toBe(true);
        expect(sheet.sheet).not.toContain("Old persona.");
        expect(sheet.goals).toEqual([{ line: "Keep the bar running." }, { line: "Find a cook.", when: [{ not: { flag: "door-open" } }] }]);
        // What it can give: the common item, and its own.
        expect(sheet.knowledge).toEqual([
            { id: "mayor-office", answers: ["where-mayor"], fact: "Her office is off the High Street.", line: "Off the High Street, kid." },
            { id: "meet-mayor", answers: ["prove-it"], fact: "Win the Mayor over.", line: "Meet the Mayor.", own: true },
        ]);
        expect(sheet.questions).toEqual([
            { id: "where-mayor", text: "Where do I find the Mayor?" },
            { id: "prove-it", text: "How do I prove I live here?" },
        ]);
        // A game without questions or knowledge has no knowledge.json.
        const none = exportGame(playable([]), clean);
        if ("refused" in none) throw new Error(none.refused.join("\n"));
        expect(none.bundle.files.map((f) => f.path)).not.toContain("content/knowledge.json");
    });

    it("puts spread knowledge on each of its townsfolk's sheets marked spread, and names schema 1.58 (Punland knowledge spread around town)", () => {
        const spread = { among: ["bartender", "dog"], holders: 1, pointers: 1, refer: "Ask {name}, in {where}." };
        const item = e("knowledge", { id: "mayor-office", answers: ["where-mayor"], fact: "Her office is off the High Street.", line: "Off the High Street.", spread });
        const question = e("question", { id: "where-mayor", text: "Where do I find the Mayor?" });
        const dog = e("character", { id: "dog", name: "Dog", model: "character/c" });
        const stranger = e("character", { id: "cat", name: "Cat", model: "character/c" });
        const world = { questions: [question.object], knowledge: [item.object] } as Parameters<typeof sheetOf>[3];
        const sheet = (c: GameObjectEntry) => sheetOf(c.object as Character, "N", improvNode({ outcomes: [] }), world);
        expect(sheet(dog).knowledge).toEqual([{ id: "mayor-office", answers: ["where-mayor"], fact: "Her office is off the High Street.", line: "Off the High Street.", spread: true }]);
        expect(sheet(stranger).knowledge).toBeUndefined();
        const result = exportGame(playable([bartender, dog, question, item, conversation("talk", [improvNode({ outcomes: [] })])]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.58");
        expect(read("content/knowledge.json").knowledge[0].spread).toEqual(spread);
        // Nobody has it in their knows, and it isn't common: its townsfolk still answer it.
        expect(lintGame(playable([bartender, dog, question, item])).errors.filter((f) => f.message.includes("where-mayor"))).toEqual([]);
    });

    it("refuses a spread that is common, counts out of range, or a refer without {name}", () => {
        const k = (spread: object, extra: object = {}) => GameObjectEntrySchema.safeParse({ kind: "knowledge", object: { id: "k", answers: ["q"], fact: "f", line: "l", spread, ...extra } });
        expect(k({ among: ["a", "b"], holders: 1, pointers: 1 }).success).toBe(true);
        expect(k({ among: ["a"], holders: 1 }, { common: true }).success).toBe(false);
        expect(k({ among: ["a"], holders: 2 }).success).toBe(false);
        expect(k({ among: ["a", "b"], holders: 1, pointers: 2 }).success).toBe(false);
        expect(k({ among: ["a"], holders: 1, refer: "Ask around." }).success).toBe(false);
    });

    it("names schema 1.17 and writes how a conversation plays: in the room or as a cutscene", () => {
        const nodes = [
            { id: "hello", type: "line", speaker: "bartender", text: "Hello.", next: "chat" },
            { id: "chat", type: "line", speaker: "bartender", text: "Sit down.", next: null, play: "chat" },
        ];
        const scene = e("conversation", { id: "scene", character: "bartender", entry: "hello", play: "cutscene", nodes });
        const opening = e("act", { id: "1", name: "One", goals: [{ id: "start", name: "Start", onReach: [{ effects: [{ converse: "scene", play: "room" }] }] }] });
        const result = exportGame(playable([bartender, scene, opening]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.17");
        expect(read("content/conversations/scene.json")).toMatchObject({ play: "cutscene", nodes: [{ id: "hello" }, { id: "chat", play: "chat" }] });
        expect(read("content/acts.json").acts[0].goals[0].onReach[0].effects[0]).toEqual({ converse: "scene", play: "room" });
    });

    it("names schema 1.84 and writes a converse the character ends (`stay`), and refuses stay: false", () => {
        const talk = conversation("talk", [improvNode({ outcomes: [] })]);
        const opening = e("act", { id: "1", name: "One", goals: [{ id: "start", name: "Start", onReach: [{ effects: [{ converse: "talk", stay: true }] }] }] });
        expect(EffectSchema.safeParse({ converse: "talk", stay: false }).success).toBe(false);
        const result = exportGame(playable([bartender, talk, opening]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.84");
        expect(read("content/acts.json").acts[0].goals[0].onReach[0].effects[0]).toEqual({ converse: "talk", stay: true });
    });

    it("names schema 1.89 and writes a line the protagonist says `to` a character, and refuses `to` with `by`", () => {
        const talk = conversation("talk", [improvNode({ outcomes: [] })]);
        const line = { say: "Hi, I'm {protagonist}, and I want to be a star!", to: "bartender" };
        const opening = e("act", { id: "1", name: "One", goals: [{ id: "start", name: "Start", onReach: [{ effects: [line, { converse: "talk" }] }] }] });
        expect(EffectSchema.safeParse({ say: "Hi.", by: "bartender", to: "bartender" }).success).toBe(false);
        const result = exportGame(playable([bartender, talk, opening]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.89");
        expect(read("content/acts.json").acts[0].goals[0].onReach[0].effects[0]).toEqual(line);
    });

    it("names schema 1.92 and writes a sing sung along, with its chorus", () => {
        const opening = e("act", { id: "1", name: "One", goals: [{ id: "start", name: "Start", onReach: [{ effects: [{ sing: "La.", along: "bartender" }, { sing: "La la.", along: "bartender", chorus: true }, { perform: null, by: "bartender" }] }] }] });
        expect(EffectSchema.safeParse({ sing: "La.", chorus: false }).success).toBe(false);
        const result = exportGame(playable([bartender, opening]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.92");
        expect(read("content/acts.json").acts[0].goals[0].onReach[0].effects[1]).toEqual({ sing: "La la.", along: "bartender", chorus: true });
    });

    it("names schema 1.91 and writes a closeChat, which must be true", () => {
        const opening = e("act", { id: "1", name: "One", goals: [{ id: "start", name: "Start", onReach: [{ effects: [{ say: "Munchies.", by: "bartender" }, { wait: 1000 }, { closeChat: true }] }] }] });
        expect(EffectSchema.safeParse({ closeChat: false }).success).toBe(false);
        const result = exportGame(playable([bartender, opening]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.91");
        expect(read("content/acts.json").acts[0].goals[0].onReach[0].effects[2]).toEqual({ closeChat: true });
    });

    it("refuses what the engine cannot play, naming it", () => {
        const fallback = { line: "Busy night.", effects: [{ set: "door-open", to: true }], next: null };
        expect(refusal([bartender, e("flag", { id: "door-open" }), conversation("effects", [improvNode({ fallback })])])).toEqual([]);
        expect(refusal([bartender, conversation("two", [improvNode(), improvNode({ id: "again" })])])).toEqual([
            'conversation "two" has 2 improv nodes, and schema version 1 allows one per conversation',
        ]);
        expect(refusal([bartender, conversation("a", [improvNode()]), conversation("b", [improvNode()])])).toEqual([
            'character "bartender" has improvised conversations "a" and "b", and schema version 1 gives a character one',
        ]);
    });

    it("refuses with the linter's errors, before building anything", () => {
        const error = { severity: "error" as const, message: "no way in", object: { kind: "room" as const, id: "shop" }, field: "" };
        expect(exportGame(playable([]), { errors: [error], warnings: [] })).toEqual({ refused: ['room "shop": no way in'] });
        const nameless = { ...error, message: "no name", object: { kind: "game" as const, id: "game" }, field: "name" };
        expect(exportGame(playable([]), { errors: [nameless], warnings: [] })).toEqual({ refused: ["game settings at name: no name"] });
    });

    it("names schema 1.1 when the game uses a move, 1.0 otherwise", () => {
        const manifest = (entries: GameObjectEntry[]) => {
            const result = exportGame(playable(entries), clean);
            if ("refused" in result) throw new Error(result.refused.join("\n"));
            return JSON.parse(String(result.bundle.files.find((f) => f.path === "manifest.json")?.content)).schemaVersion;
        };
        expect(manifest([])).toBe("1.0");
        expect(manifest([e("item", { id: "it", name: "It", noUse: "No.", onUse: [{ effects: [{ move: "player", to: { x: 1, y: 2 } }] }] })])).toBe("1.1");
        expect(manifest([e("item", { id: "it", name: "It", noUse: "No.", onUse: [{ effects: [{ hide: "player" }, { show: "player" }] }] })])).toBe("1.2");
    });

    it("names schema 1.11 and writes the patrol when a character walks rounds of its room", () => {
        const result = exportGame(
            [
                settings,
                e("world", { id: "street", name: "Street", start: "street" }),
                e("character", { id: "cop", name: "Cop", model: "character/cop" }),
                e("room", {
                    id: "street", world: "street", model: "scene/s", label: "Street", place: { verb: "In", name: "the street" }, hint: "",
                    start: { x: 0, z: -0.5 }, walkable: [{ x: -3, z: -1.5 }, { x: 3, z: -1.5 }, { x: 3, z: 0 }, { x: -3, z: 0 }],
                    hotspots: [{
                        id: "cop", verb: "Talk to", walkTo: { x: 1, z: -0.5 }, interactions: [],
                        target: { entity: "cop", at: { x: 1, z: -1 }, patrol: { path: [{ x: -2, z: -1 }], pauseMs: 1000, clip: "use" } },
                    }],
                }),
                e("act", { id: "a", name: "A", goals: [{ id: "g", name: "G" }] }),
            ],
            clean,
        );
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.11");
        expect(read("content/rooms/street.json").hotspots[0].target).toEqual({ entity: "cop", at: { x: 1, z: -1 }, patrol: { path: [{ x: -2, z: -1 }], pauseMs: 1000, clip: "use" } });
    });

    // Punland #412: a stop of the rounds plays its own clip and picks up or puts down a prop.
    it("names schema 1.29 and writes patrol stops when a character fetches a prop on its rounds", () => {
        const stops = [{ at: { x: -2, z: -1 }, clip: "pickup", hold: "plate" }, { x: 0, z: -1 }, { at: { x: 2, z: -1 }, clip: "use", putAway: true }];
        const result = exportGame(
            [
                settings,
                e("world", { id: "street", name: "Street", start: "street" }),
                e("character", { id: "waitress", name: "Waitress", model: "character/waitress" }),
                e("object", { id: "plate", name: "Plate", model: "object/plate" }),
                e("room", {
                    id: "street", world: "street", model: "scene/s", label: "Street", place: { verb: "In", name: "the street" }, hint: "",
                    start: { x: 0, z: -0.5 }, walkable: [{ x: -3, z: -1.5 }, { x: 3, z: -1.5 }, { x: 3, z: 0 }, { x: -3, z: 0 }],
                    hotspots: [{
                        id: "waitress", verb: "Talk to", walkTo: { x: 1, z: -0.5 }, interactions: [],
                        target: { entity: "waitress", at: { x: 1, z: -1 }, patrol: { path: stops } },
                    }],
                }),
                e("act", { id: "a", name: "A", goals: [{ id: "g", name: "G" }] }),
            ],
            clean,
        );
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.29");
        expect(read("content/rooms/street.json").hotspots[0].target.patrol).toEqual({ path: stops });
    });

    // What a game started in an act begins with (Punland schema 1.30): the state the earlier acts leave.
    it("names schema 1.30 and writes an act's starting conditions", () => {
        const startWith = [{ flag: "arrived" }, { has: "guitar" }, { stat: "followers", atLeast: 50 }, { visited: "street" }, { not: { flag: "fired" } }];
        const result = exportGame(
            [
                settings,
                e("world", { id: "street", name: "Street", start: "street" }),
                e("room", {
                    id: "street", world: "street", model: "scene/s", label: "Street", place: { verb: "In", name: "the street" }, hint: "",
                    start: { x: 0, z: -0.5 }, walkable: [{ x: -3, z: -1.5 }, { x: 3, z: -1.5 }, { x: 3, z: 0 }, { x: -3, z: 0 }], hotspots: [],
                }),
                e("flag", { id: "arrived" }),
                e("flag", { id: "fired" }),
                e("item", { id: "guitar", name: "Guitar", noUse: "No." }),
                e("stat", { id: "followers", name: "Followers", start: 0 }),
                e("act", { id: "a", name: "A", goals: [{ id: "g", name: "G" }], next: [{ act: "b" }] }),
                e("act", { id: "b", name: "B", goals: [{ id: "h", name: "H" }], startWith }),
            ],
            clean,
        );
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.30");
        expect(read("content/acts.json").acts.find((a: { id: string }) => a.id === "b").startWith).toEqual(startWith);
    });

    // Punland #443: the player asks characters about open goals, and knowledge can answer a goal.
    it("names schema 1.31 and writes a goal's ask and knowledge answering a goal", () => {
        const result = exportGame(
            [
                settings,
                e("world", { id: "street", name: "Street", start: "street" }),
                e("character", { id: "cop", name: "Cop", model: "character/cop", knows: ["crows-road"] }),
                e("room", {
                    id: "street", world: "street", model: "scene/s", label: "Street", place: { verb: "In", name: "the street" }, hint: "",
                    start: { x: 0, z: -0.5 }, walkable: [{ x: -3, z: -1.5 }, { x: 3, z: -1.5 }, { x: 3, z: 0 }, { x: -3, z: 0 }],
                    hotspots: [{ id: "cop", verb: "Talk to", walkTo: { x: 1, z: -0.5 }, interactions: [], target: { entity: "cop", at: { x: 1, z: -1 } } }],
                }),
                e("knowledge", { id: "crows-road", answers: ["go-crows"], fact: "The Three Crows is up the road.", line: "Up the road, son." }),
                e("act", { id: "a", name: "A", goals: [{ id: "go-crows", name: "Go to The Three Crows", ask: "Where are the musicians?" }, { id: "g", name: "G", ask: false }] }),
            ],
            clean,
        );
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.31");
        expect(read("content/acts.json").acts[0].goals).toEqual([{ id: "go-crows", name: "Go to The Three Crows", ask: "Where are the musicians?" }, { id: "g", name: "G", ask: false }]);
        expect(read("content/knowledge.json").knowledge[0].answers).toEqual(["go-crows"]);
    });

    // Punland #452: a crowd faces the stage, and a cutscene turns a character to the protagonist.
    it("names schema 1.32 and writes where characters face, and a face effect", () => {
        const result = exportGame(
            [
                settings,
                e("world", { id: "street", name: "Street", start: "street" }),
                e("character", { id: "crow", name: "Crow", model: "character/crow" }),
                e("room", {
                    id: "street", world: "street", model: "scene/s", label: "Street", place: { verb: "In", name: "the street" }, hint: "",
                    start: { x: 0, z: -0.5 }, walkable: [{ x: -3, z: -1.5 }, { x: 3, z: -1.5 }, { x: 3, z: 0 }, { x: -3, z: 0 }],
                    hotspots: [{
                        id: "crow", verb: "Talk to", walkTo: { x: 1, z: -0.5 },
                        target: { entity: "crow", at: { x: 1, z: -1 }, faces: { x: -0.1, z: -1.4 } },
                        interactions: [{ verb: "look", effects: [{ face: "player", by: "crow" }, { say: "Caw." }, { face: { x: -0.1, z: -1.4 }, by: "crow" }] }],
                    }],
                }),
                e("act", { id: "a", name: "A", goals: [{ id: "g", name: "G" }] }),
            ],
            clean,
        );
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.32");
        const crow = read("content/rooms/street.json").hotspots[0];
        expect(crow.target).toEqual({ entity: "crow", at: { x: 1, z: -1 }, faces: { x: -0.1, z: -1.4 } });
        expect(crow.interactions[0].effects[0]).toEqual({ face: "player", by: "crow" });
    });

    // Punland #456: the bag shows an item by its object model.
    it("names schema 1.33 and writes an item's model", () => {
        const result = exportGame(
            [
                settings,
                e("world", { id: "street", name: "Street", start: "street" }),
                e("room", {
                    id: "street", world: "street", model: "scene/s", label: "Street", place: { verb: "In", name: "the street" }, hint: "",
                    start: { x: 0, z: -0.5 }, walkable: [{ x: -3, z: -1.5 }, { x: 3, z: -1.5 }, { x: 3, z: 0 }, { x: -3, z: 0 }], hotspots: [],
                }),
                e("item", { id: "lesson-flyer", name: "Lesson flyer", noUse: "No.", model: "object/flyer" }),
                e("act", { id: "a", name: "A", goals: [{ id: "g", name: "G" }] }),
            ],
            clean,
        );
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.33");
        expect(read("content/items.json").items["lesson-flyer"]).toMatchObject({ model: "object/flyer" });
    });

    // Punland #474: a game started in an act begins where the act says.
    it("names schema 1.34 and writes where an act starts", () => {
        const result = exportGame(
            [
                settings,
                e("world", { id: "street", name: "Street", start: "street" }),
                e("room", {
                    id: "street", world: "street", model: "scene/s", label: "Street", place: { verb: "In", name: "the street" }, hint: "",
                    start: { x: 0, z: -0.5 }, walkable: [{ x: -3, z: -1.5 }, { x: 3, z: -1.5 }, { x: 3, z: 0 }, { x: -3, z: 0 }], hotspots: [],
                }),
                e("act", { id: "a", name: "A", goals: [{ id: "g", name: "G" }], next: [{ act: "b" }] }),
                e("act", { id: "b", name: "B", goals: [{ id: "h", name: "H" }], start: { room: "street", at: { x: 1, z: -1 } } }),
            ],
            clean,
        );
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.34");
        expect(read("content/acts.json").acts.find((a: { id: string }) => a.id === "b").start).toEqual({ room: "street", at: { x: 1, z: -1 } });
    });

    // Punland #481: what plays when an act begins, written once.
    it("names schema 1.35 and writes what plays when an act begins", () => {
        const onStart = [{ say: "Milk, on the house." }, { say: "Paws, you're up!", by: "bartender" }];
        const result = exportGame(
            playable([
                e("character", { id: "bartender", name: "Bartender", model: "character/c" }),
                e("act", { id: "1", name: "One", goals: [{ id: "g", name: "G" }], next: [{ act: "2" }] }),
                e("act", { id: "2", name: "Two", goals: [{ id: "h", name: "H" }], onStart }),
            ]),
            clean,
        );
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.35");
        expect(read("content/acts.json").acts.find((a: { id: string }) => a.id === "2").onStart).toEqual(onStart);
    });

    // #1828: from schema 1.35 a goal of a finished act still counts.
    it("names schema 1.35 when a condition reads a goal of an act that leads on", () => {
        const acts = (when: object[]) =>
            playable([
                e("act", { id: "1", name: "One", goals: [{ id: "g", name: "G" }], next: [{ act: "2" }] }),
                e("act", { id: "2", name: "Two", goals: [{ id: "h", name: "H" }], next: [{ act: "3", when }, { act: "3" }] }),
                e("act", { id: "3", name: "Three", goals: [{ id: "i", name: "I" }] }),
            ]);
        const version = (when: object[]) => {
            const result = exportGame(acts(when), clean);
            if ("refused" in result) throw new Error(result.refused.join("\n"));
            return JSON.parse(String(result.bundle.files.find((f) => f.path === "manifest.json")?.content)).schemaVersion;
        };
        expect(version([{ not: { goal: "g" } }])).toBe("1.35");
        expect(version([{ shown: "h" }])).toBe("1.35");
        expect(version([{ goal: "i" }])).not.toBe("1.35");
    });

    // Punland #483/#490: wearing an item, schema 1.36.
    it("names schema 1.36 and writes wear, takeOff and wearing as they are", () => {
        const onUse = [
            { when: [{ not: { wearing: "disguise" } }], effects: [{ wear: "disguise" }] },
            { effects: [{ takeOff: "disguise" }] },
        ];
        const result = exportGame(playable([e("item", { id: "disguise", name: "Cap and glasses", noUse: "No.", onUse })]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.36");
        expect(read("content/items.json").items.disguise.onUse).toEqual(onUse);
        const without = exportGame(playable([e("item", { id: "disguise", name: "Cap and glasses", noUse: "No.", onUse: [{ effects: [{ say: "Hm." }] }] })]), clean);
        if ("refused" in without) throw new Error(without.refused.join("\n"));
        expect(JSON.parse(String(without.bundle.files.find((f) => f.path === "manifest.json")?.content)).schemaVersion).not.toBe("1.36");
    });

    // Punland #514–#518 (schema 1.37–1.42): poses, clips from content, seats, doors, interaction clips, body language.
    describe("motion (schema 1.37 to 1.42)", () => {
        const metres = [{ x: -3, z: -1.5 }, { x: 3, z: -1.5 }, { x: 3, z: 0 }, { x: -3, z: 0 }];
        const room = (id: string, hotspots: object[], onStart?: object[]) =>
            e("room", {
                id, world: "street", model: "scene/s", label: id, place: { verb: "In", name: id }, hint: "",
                start: { x: 0, z: -0.5 }, walkable: metres, hotspots, ...(onStart && { onStart }),
            });
        const door = (id: string, extra: object = {}) => ({ id, name: "Door", verb: "Go in", target: { node: id }, walkTo: { x: 2, z: -1 }, door: true, interactions: [], ...extra });
        const crow = (target: object = {}, extra: object = {}) => ({ id: "crow", verb: "Talk to", target: { entity: "crow", at: { x: 1, z: -1 }, ...target }, walkTo: { x: 1, z: -0.8 }, interactions: [], ...extra });
        const game = (rooms: GameObjectEntry[], extra: GameObjectEntry[] = []) => [
            settings,
            e("world", { id: "street", name: "Street", start: "street" }),
            e("act", { id: "1", name: "One", goals: [{ id: "g", name: "G" }] }),
            e("character", { id: "crow", name: "Crow", model: "character/c" }),
            ...rooms,
            ...extra,
        ];
        const exported = (entries: GameObjectEntry[]) => {
            const result = exportGame(entries, clean);
            if ("refused" in result) throw new Error(result.refused.join("\n"));
            return (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        };
        const version = (entries: GameObjectEntry[]) => exported(entries)("manifest.json").schemaVersion;

        it("names the oldest schema that plays what the game uses", () => {
            expect(version(game([room("street", [crow()])]))).not.toMatch(/^1\.(3[7-9]|4[0-2])$/);
            expect(version(game([room("street", [crow({ pose: "play" })])]))).toBe("1.37");
            expect(version(game([room("street", [])], [e("instrument", { id: "guitar", name: "Guitar", clip: "strum" })]))).toBe("1.37");
            expect(version(game([room("street", [crow({ pose: "lean" })])]))).toBe("1.38");
            expect(version(game([room("street", [crow({ patrol: { path: [{ x: 0, z: -1 }], clip: "wave" } })])]))).toBe("1.38");
            expect(version(game([room("street", [crow({ patrol: { path: [{ at: { x: 0, z: -1 }, faces: "camera" }] } })])]))).toBe("1.38");
            expect(version(game([room("street", [], [{ effects: [{ gesture: "shrug", by: "crow" }, { perform: null }] }])]))).toBe("1.38");
            expect(version(game([room("street", [crow({ seat: "bench" })])]))).toBe("1.39");
            expect(version(game([room("street", [], [{ effects: [{ sit: "bench" }, { stand: true }] }])]))).toBe("1.39");
            expect(version(game([room("street", [door("front")])]))).toBe("1.40");
            expect(version(game([room("street", [door("front", { interactions: [{ verb: "look", clip: "knock", effects: [{ say: "Knock knock." }] }] })])]))).toBe("1.41");
            expect(version(game([room("street", [], [{ effects: [{ say: "Hm.", by: "crow", mood: "bored" }] }])]))).toBe("1.42");
        });

        // Punland #476: a compose spot may rest its candidate in a pose; it came with schema 1.34.
        it("writes a compose spot's pose as authored, naming 1.34 for sit, 1.37 for play and 1.38 for lean, and the engine reads it", () => {
            const spots = (pose?: string) => [{ x: -1, z: -1, pose: "sit" }, { x: 1, z: -1, ...(pose && { pose }) }];
            const lamp = e("object", { id: "lamp", name: "Lamp", model: "object/lamp" });
            const compose = (pose?: string) => game([room("street", [crow()], [{ effects: [{ compose: 2, essentials: ["crow", "lamp"], spots: spots(pose) }] }])], [lamp]);
            const read = exported(compose());
            expect(read("manifest.json").schemaVersion).toBe("1.34");
            expect(read("content/rooms/street.json").onStart[0].effects[0].spots).toEqual([{ x: -1, z: -1, pose: "sit" }, { x: 1, z: -1 }]);
            expect(version(compose("play"))).toBe("1.37");
            expect(version(compose("lean"))).toBe("1.38");
            expect(version(compose("strum"))).toBe("1.38");
            const plain = game([room("street", [crow()], [{ effects: [{ compose: 1, essentials: ["crow"], spots: [{ x: 0, z: -1 }] }] }])]);
            expect(Number(version(plain).split(".")[1])).toBeLessThan(34);
        });

        it("writes seats, doors, arrivals, exits and visits by doors as they are, and the engine plays them", () => {
            const pub = room(
                "pub",
                [door("pub-door"), crow({ seat: "stool", pose: "sit", via: "pub-door" }), { ...crow({ visit: { via: "pub-door", stayMs: 1000 } }), id: "regular" }],
                [{ effects: [{ exit: "crow", via: "pub-door" }, { enter: "crow", via: "pub-door", to: { x: 0, z: -1 } }] }],
            );
            const street = room("street", [door("street-door", { interactions: [{ verb: "go", effects: [{ goTo: "pub", via: "pub-door" }] }] })]);
            const read = exported(game([street, pub]));
            expect(read("manifest.json").schemaVersion).toBe("1.40");
            const hotspots = read("content/rooms/pub.json").hotspots;
            expect(hotspots[0].door).toBe(true);
            expect(hotspots[1].target).toEqual({ entity: "crow", at: { x: 1, z: -1 }, seat: "stool", pose: "sit", via: "pub-door" });
            expect(hotspots[2].target.visit).toEqual({ via: "pub-door", stayMs: 1000 });
            expect(read("content/rooms/street.json").hotspots[0].interactions[0].effects).toEqual([{ goTo: "pub", via: "pub-door" }]);
        });

        it("writes a line's and a say's gesture and mood, and refuses a mood the engine lacks", () => {
            const nodes = [{ id: "hi", type: "line", speaker: "crow", text: "Caw.", next: null, gesture: "wave", mood: "smug" }];
            const read = exported(game([room("street", [], [{ effects: [{ say: "Hm.", gesture: "nod" }, { converse: "talk" }] }])], [e("conversation", { id: "talk", character: "crow", entry: "hi", nodes })]));
            expect(read("manifest.json").schemaVersion).toBe("1.42");
            expect(read("content/conversations/talk.json").nodes).toEqual(nodes);
            expect(read("content/rooms/street.json").onStart[0].effects[0]).toEqual({ say: "Hm.", gesture: "nod" });
            expect(GameObjectEntrySchema.safeParse({ kind: "room", object: { id: "x", world: "w", model: "m", label: "", place: { verb: "", name: "" }, hint: "", start: { x: 0, z: -0.5 }, walkable: metres, hotspots: [], onStart: [{ effects: [{ say: "Hm.", mood: "grumpy" }] }] } }).success).toBe(false);
        });

        it("refuses a goTo through a hotspot that is no door of the room arrived in, in the engine's words", () => {
            const street = room("street", [{ id: "sign", name: "Sign", verb: "Look", target: { node: "sign" }, walkTo: { x: 0, z: -1 }, interactions: [{ verb: "go", effects: [{ goTo: "street", via: "sign" }] }] }]);
            const result = exportGame(game([street]), clean);
            expect("refused" in result ? result.refused.join("\n") : "").toMatch(/via.*"sign" is not a door hotspot/);
        });
    });

    it("refuses a wear of an item the game does not have, in the engine's words", () => {
        const parsed = GameObjectEntrySchema.parse({ kind: "item", object: { id: "map", name: "Map", noUse: "No.", onUse: [{ effects: [{ wear: "hat" }] }] } }) as GameObjectEntry;
        expect(refusal([parsed]).join("\n")).toMatch(/onUse\[0\]\.effects\[0\]\.wear.*"hat" is not a known item/);
    });

    it("refuses an act's start that talks, in the engine's words", () => {
        const act = e("act", { id: "1", name: "One", goals: [{ id: "g", name: "G" }], onStart: [{ talk: "bartender" }] });
        expect(refusal([act, e("character", { id: "bartender", name: "Bartender", model: "character/c" })]).join("\n")).toMatch(/onStart\[0\].*goes only in a hotspot's interactions/);
    });

    it("names schema 1.19 and writes a hidden stat as hidden", () => {
        const result = exportGame(
            [
                settings,
                e("world", { id: "street", name: "Street", start: "street" }),
                e("room", {
                    id: "street", world: "street", model: "scene/s", label: "Street", place: { verb: "In", name: "the street" }, hint: "",
                    start: { x: 0, z: -0.5 }, walkable: [{ x: -3, z: -1.5 }, { x: 3, z: -1.5 }, { x: 3, z: 0 }, { x: -3, z: 0 }], hotspots: [],
                }),
                e("stat", { id: "looks", name: "Looks", start: 0, hidden: true }),
                e("stat", { id: "followers", name: "Followers", start: 0 }),
                e("act", { id: "a", name: "A", goals: [{ id: "g", name: "G" }] }),
            ],
            clean,
        );
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.19");
        expect(read("content/stats.json").stats).toEqual([
            { id: "looks", name: "Looks", start: 0, hidden: true },
            { id: "followers", name: "Followers", start: 0 },
        ]);
    });

    it("names schema 1.20 and writes a computed stat with its sum and no start", () => {
        // The engine at the pinned commit can't play a computed stat yet (punland#400), so this reads the files Annie writes.
        const files = bundleFilesOf([
            settings,
            e("world", { id: "street", name: "Street", start: "street" }),
            e("stat", { id: "looks", name: "Looks", start: 0 }),
            e("stat", { id: "lyrics", name: "Lyrics", start: 0 }),
            e("stat", { id: "total", name: "Total", sumOf: ["looks", "lyrics"] }),
            e("act", { id: "a", name: "A", goals: [{ id: "g", name: "G" }] }),
        ]);
        const read = (path: string) => JSON.parse(String(files?.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.20");
        expect(read("content/stats.json").stats[2]).toEqual({ id: "total", name: "Total", sumOf: ["looks", "lyrics"] });
    });

    it("names schema 1.21 and writes a stat compared with another stat", () => {
        const ahead = { stat: "paws", atLeast: { stat: "dog", plus: 1 } };
        // The engine at the pinned commit can't compare two stats yet (punland#401), so this reads the files Annie writes.
        const files = bundleFilesOf(
            [
                settings,
                e("world", { id: "street", name: "Street", start: "street" }),
                e("room", {
                    id: "street", world: "street", model: "scene/s", label: "Street", place: { verb: "In", name: "the street" }, hint: "",
                    start: { x: 0, z: -0.5 }, walkable: [{ x: -3, z: -1.5 }, { x: 3, z: -1.5 }, { x: 3, z: 0 }, { x: -3, z: 0 }], hotspots: [],
                }),
                e("stat", { id: "paws", name: "Paws", start: 0 }),
                e("stat", { id: "dog", name: "Dog", start: 50 }),
                e("act", { id: "a", name: "A", goals: [{ id: "g", name: "G" }], next: [{ act: "b", when: [ahead] }, { act: "c" }] }),
                e("act", { id: "b", name: "B", goals: [] }),
                e("act", { id: "c", name: "C", goals: [] }),
            ],
        );
        const read = (path: string) => JSON.parse(String(files?.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.21");
        expect(JSON.stringify(read("content/acts.json"))).toContain(JSON.stringify(ahead));
    });

    it("names schema 1.22 and writes which stat is highest", () => {
        const highest = { highest: "looks", among: ["music", "looks"] };
        // The engine at the pinned commit doesn't know this condition yet (punland#402), so this reads the files Annie writes.
        const files = bundleFilesOf([
            settings,
            e("world", { id: "street", name: "Street", start: "street" }),
            e("stat", { id: "music", name: "Music", start: 0 }),
            e("stat", { id: "looks", name: "Looks", start: 0 }),
            e("act", { id: "a", name: "A", goals: [{ id: "g", name: "G" }], next: [{ act: "b", when: [highest] }, { act: "c" }] }),
            e("act", { id: "b", name: "B", goals: [] }),
            e("act", { id: "c", name: "C", goals: [] }),
        ]);
        const read = (path: string) => JSON.parse(String(files?.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.22");
        expect(JSON.stringify(read("content/acts.json"))).toContain(JSON.stringify(highest));
    });

    it("names schema 1.18 and writes the visit when a character comes and goes", () => {
        const result = exportGame(
            [
                settings,
                e("world", { id: "street", name: "Street", start: "street" }),
                e("character", { id: "cop", name: "Cop", model: "character/cop" }),
                e("room", {
                    id: "street", world: "street", model: "scene/s", label: "Street", place: { verb: "In", name: "the street" }, hint: "",
                    start: { x: 0, z: -0.5 }, walkable: [{ x: -3, z: -1.5 }, { x: 3, z: -1.5 }, { x: 3, z: 0 }, { x: -3, z: 0 }],
                    hotspots: [{
                        id: "cop", verb: "Talk to", walkTo: { x: 1, z: -0.5 }, interactions: [],
                        target: { entity: "cop", at: { x: 1, z: -1 }, visit: { from: { x: -3, z: -0.5 }, stayMs: 40000, awayMs: 20000 } },
                    }],
                }),
                e("act", { id: "a", name: "A", goals: [{ id: "g", name: "G" }] }),
            ],
            clean,
        );
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.18");
        expect(read("content/rooms/street.json").hotspots[0].target).toEqual({ entity: "cop", at: { x: 1, z: -1 }, visit: { from: { x: -3, z: -0.5 }, stayMs: 40000, awayMs: 20000 } });
    });

    it("names schema 1.27, writes the instruments to their own file and what a character plays with the character", () => {
        // The engine at the pinned commit has no band yet (punland#405), so this reads the files Annie writes.
        const plays = [{ instrument: "guitar", skill: 4, raises: [{ stat: "fans", by: 10 }] }];
        const files = bundleFilesOf([
            settings,
            e("world", { id: "street", name: "Street", start: "street" }),
            e("stat", { id: "fans", name: "Fans", start: 0 }),
            e("instrument", { id: "guitar", name: "Guitar" }),
            e("character", { id: "kurt", name: "Kurt", model: "character/c", plays }),
            e("act", { id: "a", name: "A", goals: [{ id: "g", name: "G" }] }),
        ]);
        const read = (path: string) => JSON.parse(String(files?.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.27");
        expect(read("content/instruments.json")).toEqual({ instruments: [{ id: "guitar", name: "Guitar" }] });
        expect(read("content/characters.json").characters[0]).toMatchObject({ plays });
    });

    it("tells a character in improv what it plays, and how well", () => {
        const kurt = { id: "kurt", name: "Kurt", model: "character/c", personality: "Mumbles.", plays: [{ instrument: "guitar", skill: 4 }, { instrument: "drums", skill: 1 }] };
        const sheet = sheetOf(kurt, "Kurt", improvNode({ outcomes: [] }), { questions: [], knowledge: [], instruments: [{ id: "guitar", name: "Guitar" }] });
        expect(sheet.sheet).toContain("Mumbles.\n\nWhat you play: Guitar (good), drums (can keep a beat)");
    });

    it("names schema 1.26 and writes a ranking board as authored", () => {
        const charts = { id: "charts", name: "Charts", entries: [{ id: "paws", name: "Paws", player: true, score: [{ value: 1 }] }] };
        const chart = { id: "chart", name: "Chart", verb: "Look at", target: { node: "chart" }, walkTo: { x: 0, z: -0.5 }, board: "charts", size: 5, interactions: [{ verb: "look", effects: [{ showRanking: "charts" }] }] };
        const files = bundleFilesOf([
            settings,
            e("world", { id: "street", name: "Street", start: "street" }),
            e("ranking", charts),
            e("room", {
                id: "street", world: "street", model: "scene/s", label: "Street", place: { verb: "In", name: "the street" }, hint: "",
                start: { x: 0, z: -0.5 }, walkable: [{ x: -3, z: -1.5 }, { x: 3, z: -1.5 }, { x: 3, z: 0 }, { x: -3, z: 0 }], hotspots: [chart],
            }),
            e("act", { id: "a", name: "A", goals: [{ id: "g", name: "G" }] }),
        ]);
        const read = (path: string) => JSON.parse(String(files?.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.26");
        expect(read("content/rooms/street.json").hotspots[0]).toMatchObject({ board: "charts", size: 5, interactions: [{ effects: [{ showRanking: "charts" }] }] });
    });

    // #1876: the "dog seen chatting" warning has no personality field in the engine; it is an ordinary
    // line at a spot, shown while the member is in the band and unhappy and the dog tops the chart.
    it("exports a line the dog says about an unhappy band member while the dog tops the chart, which the engine accepts", () => {
        const when = [{ inBand: "drummer" }, { rank: "charts", entry: "dog", atMost: 1 }, { not: { stat: "looks", atLeast: 120 } }];
        const effects = [{ say: "Your drummer was seen chatting with me.", by: "dog" }];
        const spot = { id: "corner", name: "Corner", verb: "Listen at", target: { node: "corner" }, walkTo: { x: 0, z: -0.5 }, interactions: [{ verb: "look", when, effects }] };
        const entries = [
            settings,
            e("world", { id: "street", name: "Street", start: "street" }),
            e("stat", { id: "looks", name: "Looks", start: 0 }),
            e("character", { id: "dog", name: "Dog", model: "character/c" }),
            e("character", { id: "drummer", name: "Drummer", model: "character/c", personality: { caresAbout: ["looking good"], happyWhen: [{ stat: "looks", atLeast: 120 }] } }),
            e("ranking", { id: "charts", name: "Charts", entries: [{ id: "dog", name: "Dog", character: "dog", score: [{ value: 2 }] }, { id: "paws", name: "Paws", player: true, score: [{ value: 1 }] }] }),
            e("room", {
                id: "street", world: "street", model: "scene/s", label: "Street", place: { verb: "In", name: "the street" }, hint: "",
                start: { x: 0, z: -0.5 }, walkable: [{ x: -3, z: -1.5 }, { x: 3, z: -1.5 }, { x: 3, z: 0 }, { x: -3, z: 0 }], hotspots: [spot],
            }),
            e("act", { id: "a", name: "A", goals: [{ id: "g", name: "G" }] }),
        ];
        const result = exportGame(entries, clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const room = result.bundle.files.find((f) => f.path === "content/rooms/street.json");
        expect(JSON.parse(String(room?.content)).hotspots[0].interactions[0]).toEqual({ verb: "look", when, effects });
    });

    it("names schema 1.25 and writes the watches to their own file and a band member's terms with the character", () => {
        // The engine at the pinned commit can't run watches yet (punland#406), so this reads the files Annie writes.
        const watch = { id: "walk-out", when: [{ flag: "angry" }], effects: [{ say: "Bye." }], repeat: true };
        const files = bundleFilesOf([
            settings,
            e("world", { id: "street", name: "Street", start: "street" }),
            e("flag", { id: "angry" }),
            e("character", { id: "drummer", name: "Drummer", model: "character/c", stays: [{ flag: "angry", is: false }], onQuit: [{ say: "I'm off." }] }),
            e("watch", watch),
            e("act", { id: "a", name: "A", goals: [{ id: "g", name: "G" }] }),
        ]);
        const read = (path: string) => JSON.parse(String(files?.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.25");
        expect(read("content/watches.json")).toEqual({ watches: [watch] });
        expect(read("content/characters.json").characters[0]).toMatchObject({ stays: [{ flag: "angry", is: false }], onQuit: [{ say: "I'm off." }] });
    });

    it("names schema 1.24 and writes the rankings to their own file", () => {
        // The engine at the pinned commit can't play a ranking yet (punland#403), so this reads the files Annie writes.
        const charts = {
            id: "charts", name: "Charts",
            entries: [
                { id: "paws", name: "Paws", player: true, score: [{ value: { stat: "total" } }] },
                { id: "dog", name: "Dog", score: [{ when: [{ flag: "fed" }], value: 0 }, { value: { stat: "total", plus: 50 } }] },
            ],
        };
        const files = bundleFilesOf([
            settings,
            e("world", { id: "street", name: "Street", start: "street" }),
            e("stat", { id: "total", name: "Total", start: 0 }),
            e("ranking", charts),
            e("act", { id: "a", name: "A", goals: [{ id: "g", name: "G" }] }),
        ]);
        const read = (path: string) => JSON.parse(String(files?.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.24");
        expect(read("content/rankings.json")).toEqual({ rankings: [charts] });
    });

    // #1844: Punland places an entry by its first row that holds, and leaves it off the chart while none does.
    it("exports an entry that is off the chart while none of its rows holds, which the engine accepts", () => {
        const charts = {
            id: "charts", name: "Charts",
            entries: [
                { id: "paws", name: "Paws", player: true, score: [{ value: 10 }] },
                { id: "kurt", name: "Kurt", character: "kurt", score: [{ when: [{ not: { inBand: "kurt" } }], value: 40 }] },
            ],
        };
        const result = exportGame(playable([e("character", { id: "kurt", name: "Kurt", model: "character/c" }), e("ranking", charts)]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        expect(JSON.parse(String(result.bundle.files.find((f) => f.path === "content/rankings.json")?.content))).toEqual({ rankings: [charts] });
    });

    it("names schema 1.28 and writes a room's sound and the sound effects as authored", () => {
        const sounds = [{ sound: "sfx/crowd-cheer" }, { music: "music/stolen-song", ms: 500 }, { music: null }];
        const files = bundleFilesOf([
            settings,
            e("world", { id: "street", name: "Street", start: "street" }),
            e("room", {
                id: "street", world: "street", model: "scene/s", label: "Street", place: { verb: "In", name: "the street" }, hint: "",
                music: "music/pub-jukebox", ambience: "ambience/coach-station",
                start: { x: 0, z: -0.5 }, walkable: [{ x: -3, z: -1.5 }, { x: 3, z: -1.5 }, { x: 3, z: 0 }, { x: -3, z: 0 }],
                hotspots: [], onStart: [{ effects: sounds }],
            }),
            e("act", { id: "a", name: "A", goals: [{ id: "g", name: "G" }] }),
        ]);
        const read = (path: string) => JSON.parse(String(files?.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.28");
        const street = read("content/rooms/street.json");
        expect([street.music, street.ambience]).toEqual(["music/pub-jukebox", "ambience/coach-station"]);
        expect(street.onStart[0].effects).toEqual(sounds);
    });

    it("names schema 1.23 and writes a fade as authored", () => {
        const fade = [{ fade: "out", ms: 800 }, { goTo: "street" }, { fade: "in", colour: "white" }];
        const files = bundleFilesOf([
            settings,
            e("world", { id: "street", name: "Street", start: "street" }),
            e("room", {
                id: "street", world: "street", model: "scene/s", label: "Street", place: { verb: "In", name: "the street" }, hint: "",
                start: { x: 0, z: -0.5 }, walkable: [{ x: -3, z: -1.5 }, { x: 3, z: -1.5 }, { x: 3, z: 0 }, { x: -3, z: 0 }],
                hotspots: [], onStart: [{ effects: fade }],
            }),
            e("act", { id: "a", name: "A", goals: [{ id: "g", name: "G" }] }),
        ]);
        const read = (path: string) => JSON.parse(String(files?.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.23");
        expect(read("content/rooms/street.json").onStart[0].effects).toEqual(fade);
    });

    it("names schema 1.12 and writes the pose when a character sits", () => {
        const result = exportGame(
            [
                settings,
                e("world", { id: "street", name: "Street", start: "street" }),
                e("character", { id: "cop", name: "Cop", model: "character/cop" }),
                e("room", {
                    id: "street", world: "street", model: "scene/s", label: "Street", place: { verb: "In", name: "the street" }, hint: "",
                    start: { x: 0, z: -0.5 }, walkable: [{ x: -3, z: -1.5 }, { x: 3, z: -1.5 }, { x: 3, z: 0 }, { x: -3, z: 0 }],
                    hotspots: [{
                        id: "cop", verb: "Talk to", walkTo: { x: 1, z: -0.5 }, interactions: [],
                        target: { entity: "cop", at: { x: 1, z: -1 }, pose: "sit" },
                    }],
                }),
                e("act", { id: "a", name: "A", goals: [{ id: "g", name: "G" }] }),
            ],
            clean,
        );
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.12");
        expect(read("content/rooms/street.json").hotspots[0].target).toEqual({ entity: "cop", at: { x: 1, z: -1 }, pose: "sit" });
    });

    it("names schema 1.13 and writes what reaching a goal does", () => {
        const onReach = [{ when: [{ flag: "loud" }], effects: [{ say: "Encore!" }] }, { effects: [{ say: "Thanks." }, { goTo: "street" }] }];
        const result = exportGame(playable([e("act", { id: "1", name: "One", goals: [{ id: "play", name: "Play", goals: [{ id: "tune", name: "Tune", onReach }] }] })]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.13");
        expect(read("content/acts.json").acts[0].goals[0].goals[0]).toEqual({ id: "tune", name: "Tune", onReach });
    });

    it("names schema 1.6 when a room is in metres (Punland #233)", () => {
        const result = exportGame(
            [
                settings,
                e("world", { id: "street", name: "Street", start: "street" }),
                e("room", {
                    id: "street", world: "street", model: "scene/s", label: "Street", place: { verb: "In", name: "the street" }, hint: "",
                    start: { x: 0, z: -0.5 }, walkable: [{ x: -3, z: -1.5 }, { x: 3, z: -1.5 }, { x: 3, z: 0 }, { x: -3, z: 0 }], hotspots: [],
                    camera: { follow: true },
                }),
                e("act", { id: "a", name: "A", goals: [{ id: "g", name: "G" }] }),
            ],
            clean,
        );
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.6");
        expect(read("content/rooms/street.json")).toMatchObject({ start: { x: 0, z: -0.5 }, camera: { follow: true } });
    });

    it("writes nested and hidden goals as authored, and names schema 1.3 when the game uses them, addGoal or shown", () => {
        const bundle = (entries: GameObjectEntry[]) => {
            const result = exportGame(playable(entries), clean);
            if ("refused" in result) throw new Error(result.refused.join("\n"));
            const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
            return { schema: read("manifest.json").schemaVersion, acts: read("content/acts.json").acts };
        };
        const tree = [{ id: "star", name: "Star", goals: [{ id: "crows", name: "Crows", hidden: true, goals: [{ id: "crow-1", name: "Crow", hidden: true }] }] }];
        expect(bundle([e("act", { id: "1", name: "One", goals: tree })])).toEqual({ schema: "1.3", acts: [{ id: "1", name: "One", goals: tree }] });
        expect(bundle([e("act", { id: "1", name: "One", goals: [{ id: "lost", name: "Lost", hidden: false }] })]).schema).toBe("1.3");
        expect(bundle([e("act", { id: "1", name: "One", goals: [{ id: "star", name: "Star" }] })]).schema).toBe("1.0");
        const zooming = e("act", { id: "1", name: "One", goals: [{ id: "star", name: "Star" }] });
        const reacting = (effects: object[], when?: object[]) => e("item", { id: "it", name: "It", noUse: "No.", onUse: [{ effects, ...(when && { when }) }] });
        expect(bundle([zooming, reacting([{ zoom: "fame" }, { zoomOut: true }])]).schema).toBe("1.4");
        expect(bundle([zooming, e("character", { id: "c", name: "C", model: "character/c" }), reacting([{ chat: "c" }])]).schema).toBe("1.5");
        const holding = reacting([{ hold: "g", by: "c" }, { putAway: true, by: "c" }]);
        expect(bundle([zooming, e("character", { id: "c", name: "C", model: "character/c" }), holding, e("object", { id: "g", name: "Guitar", model: "object/g" })]).schema).toBe("1.7");
        expect(bundle([zooming, reacting([{ sing: "La." }])]).schema).toBe("1.9");
        const realising = reacting([{ dollyZoom: "player" }, { expression: "surprised" }, { zoomOut: true }]);
        expect(bundle([zooming, realising]).schema).toBe("1.10");
        expect(bundle([zooming, reacting([{ pullBack: "wide", ms: 8000 }, { wait: 4000 }, { zoomOut: true }])]).schema).toBe("1.77");
        const patchBay = {
            connect: [{ id: "lead", name: "BASS lead" }, { id: "hole", name: "A socket", socket: "triangle" }],
            look: "cables",
            shuffle: true,
            links: [["lead", "hole"]],
            onRight: "That's it!",
            onWrong: "Ouch! That wasn't it. I'll try again.",
        };
        expect(bundle([zooming, reacting([patchBay])]).schema).toBe("1.78");
        const saying = { ...patchBay, connect: patchBay.connect.map((pin, i) => (i === 0 ? { ...pin, says: "A lead marked BASS." } : pin)) };
        expect(bundle([zooming, reacting([saying])]).schema).toBe("1.80");
        const announcing = reacting([{ announce: "Now you can dream!", at: "street" }]);
        expect(bundle([zooming, announcing]).schema).toBe("1.14");
        expect(bundle([zooming, reacting([{ addGoal: "star" }])]).schema).toBe("1.3");
        expect(bundle([zooming, reacting([{ hide: "player" }, { show: "player" }], [{ not: { shown: "star" } }])]).schema).toBe("1.3");
    });

    it("writes what the character knows now and when it says its must-say lines into its sheet, leaving out what is empty", () => {
        const knowsNow = [
            { text: "The cat's guitar works now: you heard it.", when: [{ goal: "working-guitar" }] },
            { text: "The cat's guitar is broken.", when: [{ not: { goal: "working-guitar" } }] },
            { text: "The bar opens at six." },
        ];
        const mustSay = [{ text: "Play me something.", when: [{ goal: "working-guitar" }], unlessHas: "ticket" }, { text: "Evening.", when: [] }];
        const node = improvNode({ brief: knowsNow, mustSay, outcomes: [] });
        const saved = conversation("bartender-talk", [node]);
        expect(saved.object).toMatchObject({ nodes: [{ brief: knowsNow, mustSay }] });
        const sheet = (entry: GameObjectEntry) => {
            const result = exportGame(
                playable([
                    e("act", { id: "1", name: "One", goals: [{ id: "working-guitar", name: "Working guitar" }] }),
                    e("item", { id: "ticket", name: "Ticket", noUse: "No." }),
                    bartender,
                    entry,
                ]),
                clean,
            );
            if ("refused" in result) throw new Error(result.refused.join("\n"));
            return JSON.parse(String(result.bundle.files.find((f) => f.path === "characters/bartender.json")?.content));
        };

        expect(sheet(saved)).toMatchObject({
            brief: [
                { line: "The cat's guitar works now: you heard it.", when: [{ goal: "working-guitar" }] },
                { line: "The cat's guitar is broken.", when: [{ not: { goal: "working-guitar" } }] },
                { line: "The bar opens at six." },
            ],
            must_say: [{ line: "Play me something.", when: [{ goal: "working-guitar" }], unless_carrying: "ticket" }, { line: "Evening." }],
        });
        const { brief: _brief, ...stored } = improvNode();
        expect(sheet(conversation("bartender-talk", [stored]))).not.toHaveProperty("brief");
    });

    it("writes a character's objective, improv instructions and triggers into its sheet and the engine's characters, as schema 1.8", () => {
        // Punland dialogue spec, "Objectives and triggers".
        const trigger = {
            id: "heard-it",
            condition: "the cat has played you a song",
            when: [{ not: { goal: "start" } }],
            onFire: [{ effects: [{ reachGoal: "start" }] }],
            line: "Not bad, kid.",
        };
        const bartender = e("character", {
            id: "bartender",
            name: "Bartender",
            model: "character/c",
            playerObjective: "get a job behind your bar",
            briefs: [{ when: [{ goal: "start" }], text: "You have heard the cat play." }],
            triggers: [trigger],
        });
        const result = exportGame(playable([bartender, conversation("bartender-talk", [improvNode({ brief: [{ text: "The bar opens at six." }], outcomes: [] })])]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(read("characters/bartender.json")).toMatchObject({
            player_objective: "get a job behind your bar",
            brief: [{ line: "The bar opens at six." }, { line: "You have heard the cat play.", when: [{ goal: "start" }] }],
            triggers: [{ id: "heard-it", condition: "the cat has played you a song", when: [{ not: { goal: "start" } }], line: "Not bad, kid." }],
        });
        expect(read("content/characters.json").characters[0]).toMatchObject({ id: "bartender", triggers: [trigger] });
        expect(read("manifest.json").schemaVersion).toBe("1.8");
    });

    it("refuses a trigger the engine can't run, in the engine's words", () => {
        const bartender = e("character", {
            id: "bartender",
            name: "Bartender",
            model: "character/c",
            triggers: [{ id: "t", condition: "", onFire: [{ effects: [{ goTo: "street" }] }] }],
        });
        expect(refusal([bartender]).join("\n")).toMatch(/triggers\[0\]\.condition.*is empty[\s\S]*goes only in a hotspot's interactions|goes only in a hotspot's interactions[\s\S]*triggers\[0\]\.condition.*is empty/);
    });

    it("writes an entity hotspot's name from its character's current name unless it has its own, and a node hotspot's own", () => {
        const hotspots = [
            { id: "cop", verb: "Talk to", target: { entity: "cop", at: { x: 600, y: 580 } }, walkTo: { x: 600, y: 590 }, interactions: [] },
            { id: "door", name: "Door", verb: "Go out", target: { node: "door" }, walkTo: { x: 1100, y: 590 }, interactions: [] },
        ];
        const station = e("room", {
            id: "street", world: "street", model: "scene/street", label: "STREET", place: { verb: "On", name: "the street" }, hint: "",
            start: { x: 640, y: 600 }, walkable: [{ x: 100, y: 560 }, { x: 1180, y: 560 }, { x: 1180, y: 630 }, { x: 100, y: 630 }], hotspots,
        });
        const exported = (copName: string) => {
            const cop = e("character", { id: "cop", name: copName, model: "character/cop" });
            const result = exportGame([...playable([cop]).filter((entry) => entry.kind !== "room"), station], clean);
            if ("refused" in result) throw new Error(result.refused.join("\n"));
            return JSON.parse(String(result.bundle.files.find((f) => f.path === "content/rooms/street.json")?.content)).hotspots;
        };
        expect(exported("Beet cop")).toEqual([{ ...hotspots[0], name: "Beet cop" }, hotspots[1]]);
        expect(exported("Sergeant Beet")[0].name).toBe("Sergeant Beet");
        expect(Object.keys(exported("Beet cop")[0]).slice(0, 2)).toEqual(["id", "name"]);
        const own = e("room", { ...station.object, hotspots: [{ ...hotspots[0], name: "Beetroot cop" }, hotspots[1]] });
        const cop = e("character", { id: "cop", name: "Beet cop", model: "character/cop" });
        const result = exportGame([...playable([cop]).filter((entry) => entry.kind !== "room"), own], clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const written = JSON.parse(String(result.bundle.files.find((f) => f.path === "content/rooms/street.json")?.content));
        expect(written.hotspots[0].name).toBe("Beetroot cop");
    });

    it("lists acts in the order they are played, whatever order they were added in", () => {
        const acts = [
            e("act", { id: "4-band", name: "Band", goals: [{ id: "band", name: "Band" }] }),
            e("act", { id: "4-star", name: "Star", goals: [{ id: "star", name: "Star" }] }),
            e("act", { id: "3", name: "Three", goals: [{ id: "three", name: "Three" }], next: [{ act: "4-star", when: [{ stat: "followers", atLeast: 10 }] }, { act: "4-band" }] }),
            e("act", { id: "2", name: "Two", goals: [{ id: "two", name: "Two" }], next: [{ act: "3" }] }),
            e("act", { id: "1", name: "One", goals: [{ id: "one", name: "One" }], next: [{ act: "2" }] }),
        ];
        const result = exportGame(playable([e("stat", { id: "followers", name: "Followers", start: 0 }), ...acts]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const file = result.bundle.files.find((f) => f.path === "content/acts.json");
        expect(JSON.parse(String(file?.content)).acts.map((a: { id: string }) => a.id)).toEqual(["1", "2", "3", "4-star", "4-band"]);
    });

    // Punland #588 (schema 1.45) & #591 (schema 1.46): props on places, prop states, and trigger notYet.
    describe("props on places, prop states and trigger notYet (schema 1.45 to 1.46)", () => {
        const metres = [{ x: -3, z: -1.5 }, { x: 3, z: -1.5 }, { x: 3, z: 0 }, { x: -3, z: 0 }];
        const room = (overrides: object = {}) =>
            e("room", {
                id: "street", world: "street", model: "scene/s", label: "Street", place: { verb: "In", name: "the street" }, hint: "",
                start: { x: 0, z: -0.5 }, walkable: metres, hotspots: [],
                ...overrides,
            });
        const exported = (entries: GameObjectEntry[]) => {
            const result = exportGame(
                [
                    settings,
                    e("world", { id: "street", name: "Street", start: "street" }),
                    e("act", { id: "1", name: "One", goals: [{ id: "g", name: "G" }] }),
                    e("object", { id: "pint", name: "Pint", model: "object/pint" }),
                    ...entries,
                ],
                clean,
            );
            if ("refused" in result) throw new Error(result.refused.join("\n"));
            return (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        };

        it("emits room props, patrol putDown/pickUp/propState and propState effect, naming schema 1.45", () => {
            const props = [{ object: "pint", at: "hatch", state: "full" }];
            const patrolPath = [
                { at: { x: -1, z: -1 }, pickUp: "hatch" },
                { at: { x: 1, z: -1 }, putDown: { object: "pint", at: "table-1", state: "full", becomes: "empty", afterMs: 40000 } },
                { at: { x: 1.5, z: -1 }, propState: { state: "half", at: "table-1" } },
            ];
            const waitress = {
                id: "waitress", verb: "Talk to", walkTo: { x: 0, z: -1 }, interactions: [],
                target: { entity: "waitress", at: { x: -1.5, z: -1 }, patrol: { path: patrolPath, pauseMs: 500 } },
            };
            const read = exported([
                e("character", { id: "waitress", name: "Waitress", model: "character/c" }),
                room({ props, hotspots: [waitress], onStart: [{ effects: [{ propState: "empty", at: "table-1" }] }] }),
            ]);
            expect(read("manifest.json").schemaVersion).toBe("1.45");
            expect(read("content/rooms/street.json").props).toEqual(props);
            expect(read("content/rooms/street.json").hotspots[0].target.patrol.path).toEqual(patrolPath);
            expect(read("content/rooms/street.json").onStart[0].effects).toEqual([{ propState: "empty", at: "table-1" }]);

            // Each individual 1.45 feature bumps the minor to 1.45.
            expect(exported([room({ props })])("manifest.json").schemaVersion).toBe("1.45");
            expect(exported([room({ onStart: [{ effects: [{ propState: "empty", at: "table-1" }] }] })])("manifest.json").schemaVersion).toBe("1.45");
            expect(
                exported([
                    e("character", { id: "waitress", name: "Waitress", model: "character/c" }),
                    room({ hotspots: [{ ...waitress, target: { entity: "waitress", at: { x: 0, z: -1 }, patrol: { path: [{ at: { x: 0, z: -1 }, pickUp: "hatch" }] } } }] }),
                ])("manifest.json").schemaVersion,
            ).toBe("1.45");
        });

        it("emits trigger notYet in content/characters.json and the character's sheet, naming schema 1.46", () => {
            const notYet = [
                { when: [{ not: { flag: "vouched" } }], text: "Nobody at the pub has vouched for him yet." },
                { text: "He needs more buzz around town first." },
            ];
            const keeper = e("character", {
                id: "bartender",
                name: "Bartender",
                model: "character/c",
                triggers: [
                    {
                        id: "join-band",
                        condition: "you to join his band",
                        when: [{ flag: "vouched" }],
                        notYet,
                        onFire: [{ effects: [{ reachGoal: "g" }] }],
                    },
                ],
            });
            const read = exported([
                e("flag", { id: "vouched" }),
                keeper,
                room(),
                conversation("talk", [improvNode({ outcomes: [] })]),
            ]);
            expect(read("manifest.json").schemaVersion).toBe("1.46");
            expect(read("content/characters.json").characters[0].triggers[0].notYet).toEqual(notYet);
            expect(read("characters/bartender.json").triggers[0].notYet).toEqual(notYet);
        });

        it("exports old games unchanged without bumping schemaVersion or adding props/notYet", () => {
            const read = exported([
                e("character", { id: "bartender", name: "Bartender", model: "character/c" }),
                room(),
            ]);
            expect(read("manifest.json").schemaVersion).toBe("1.6");
            expect(read("content/rooms/street.json")).not.toHaveProperty("props");
            expect(read("content/characters.json").characters[0]).not.toHaveProperty("triggers");
        });
    });

    // Punland #594 (1.47), #595 (1.48), #593 (1.49): deals, memories/songs, and clock/weeks.
    describe("deals, memories and songs, and weeks export (schema 1.47 to 1.49)", () => {
        const metres = [{ x: -3, z: -1.5 }, { x: 3, z: -1.5 }, { x: 3, z: 0 }, { x: -3, z: 0 }];
        const room = (overrides: object = {}) =>
            e("room", {
                id: "street", world: "street", model: "scene/s", label: "Street", place: { verb: "In", name: "the street" }, hint: "",
                start: { x: 0, z: -0.5 }, walkable: metres, hotspots: [],
                ...overrides,
            });
        const bundleRead = (entries: GameObjectEntry[]) => {
            const all: GameObjectEntry[] = [
                settings,
                e("world", { id: "street", name: "Street", start: "street" }),
                e("act", { id: "1", name: "One", goals: [{ id: "g", name: "G" }] }),
                ...entries,
            ];
            const files = bundleFilesOf(all, conversationFiles(all));
            if (!files) throw new Error("bundleFilesOf returned null");
            return (path: string) => {
                const found = files.find((f) => f.path === path);
                return found ? JSON.parse(found.content) : undefined;
            };
        };

        it("emits deals once in content/characters.json (never on the sheet) and bumps schemaVersion to 1.47", () => {
            const deal = {
                id: "recruit",
                asks: "a band with real buzz",
                requires: [{ not: { inBand: "bartender" } }],
                judge: "model" as const,
                say: "Join my band!",
                choose: { from: "plays" as const },
                repeat: true,
                gives: { effects: [{ join: "bartender", as: "$choice" }], line: "Count me in." },
            };
            const keeper = e("character", {
                id: "bartender",
                name: "Bartender",
                model: "character/c",
                personality: "Dry and crisp.",
                plays: [{ instrument: "vocals", skill: 4 }],
                deals: [deal],
            });
            const read = bundleRead([e("instrument", { id: "vocals", name: "Vocals" }), keeper, room()]);
            expect(read("manifest.json").schemaVersion).toBe("1.47");
            expect(read("content/characters.json").characters[0].deals).toEqual([deal]);
            expect(read("content/characters.json").characters[0]).not.toHaveProperty("personality");
            // Sheet does not repeat deals (#594 single-source rule).
            const sheet = sheetOf(keeper.object as Character, "Bartender", improvNode({ outcomes: [] }));
            expect(sheet).not.toHaveProperty("deals");
            expect(sheet.sheet).toContain("Dry and crisp.");
        });

        it("emits memory knowledge, 3-memory compose, and write verb, bumping schemaVersion to 1.48", () => {
            const mem = e("knowledge", {
                id: "mem-1",
                fact: "A rainy gig.",
                memory: { name: "Rainy gig", model: "object/guitar", reminisce: "Strings soaked.", line: "Rain on chrome", tags: ["rain"] },
            });
            expect(bundleRead([mem, room()])("manifest.json").schemaVersion).toBe("1.48");
            expect(bundleRead([mem, room()])("content/knowledge.json").knowledge[0]).toEqual(mem.object);

            const writeRoom = room({
                hotspots: [{
                    id: "desk", name: "Desk", verb: "Write", target: { node: "desk" }, walkTo: { x: 0, z: -0.5 },
                    interactions: [{ verb: "write", effects: [{ say: "Writing." }] }],
                }],
            });
            expect(bundleRead([writeRoom])("manifest.json").schemaVersion).toBe("1.48");

            const composeRoom = room({
                onStart: [{
                    effects: [{
                        compose: 3, memories: true, quality: "lyrics", needMore: "Need more.",
                        spots: [{ x: -1, z: -1 }, { x: 0, z: -1 }, { x: 1, z: -1 }],
                    }],
                }],
            });
            expect(bundleRead([e("stat", { id: "lyrics", name: "Lyrics", start: 0 }), composeRoom])("manifest.json").schemaVersion).toBe("1.48");
        });

        it("emits what a song weighs in a memory, and who teaches it, bumping schemaVersion to 1.109", () => {
            const memory = { model: "object/guitar", reminisce: "Strings soaked.", line: "Rain on chrome", tags: ["rain"], topic: "The guitar", feeling: "angry", listener: "crowd" };
            const mem = e("knowledge", { id: "mem-1", fact: "A rainy gig.", memory });
            expect(bundleRead([mem, room()])("manifest.json").schemaVersion).toBe("1.109");
            expect(bundleRead([mem, room()])("content/knowledge.json").knowledge[0]).toEqual(mem.object);

            const lesson = e("knowledge", { id: "song-topic", fact: "A good song sticks to one thing.", aspect: "topic" });
            expect(bundleRead([lesson, room()])("manifest.json").schemaVersion).toBe("1.109");

            const refused = (object: Record<string, unknown>) => expect(() => e("knowledge", { id: "k", fact: "F.", ...object })).toThrow();
            refused({ memory: { ...memory, listener: undefined } });
            refused({ memory: { ...memory, feeling: "peckish" } });
            refused({ aspect: "tempo" });
        });

        it("emits content/weeks.json, structured character personality, ago/week, and closeWeek, bumping schemaVersion to 1.49", () => {
            const stage = {
                id: "stage", name: "Stage", verb: "Play", target: { node: "stage" }, walkTo: { x: 0, z: -0.5 },
                interactions: [{ verb: "look", effects: [{ closeWeek: true }] }],
            };
            const personality = {
                caresAbout: ["big crowds"],
                dislikes: ["bartender"],
                happyWhen: [{ flag: "vouched" }],
                grumbles: ["Too quiet."],
            };
            const keeper = e("character", {
                id: "bartender",
                name: "Bartender",
                model: "character/c",
                persona: "Velvet-voiced rock star.",
                personality,
            });
            const weeks = e("weeks", {
                id: "weeks",
                actions: 6,
                show: { room: "street", hotspot: "stage" },
                from: { act: "1" },
                nudge: "Time for the show!",
            });
            const result = exportGame(
                [
                    settings,
                    e("world", { id: "street", name: "Street", start: "street" }),
                    e("act", { id: "1", name: "One", goals: [{ id: "g", name: "G" }] }),
                    e("flag", { id: "vouched" }),
                    keeper,
                    room({ hotspots: [stage] }),
                    weeks,
                    conversation("talk", [improvNode({ outcomes: [] })]),
                ],
                clean,
            );
            if ("refused" in result) throw new Error(result.refused.join("\n"));
            const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
            expect(read("manifest.json").schemaVersion).toBe("1.49");
            expect(read("content/weeks.json")).toEqual({
                actions: 6,
                show: { room: "street", hotspot: "stage" },
                from: { act: "1" },
                nudge: "Time for the show!",
            });
            expect(read("content/characters.json").characters[0].personality).toEqual(personality);
            expect(read("content/characters.json").characters[0]).not.toHaveProperty("persona");
            expect(read("characters/bartender.json").sheet).toContain("Velvet-voiced rock star.");

            // Each individual 1.49 feature bumps schemaVersion to 1.49.
            expect(bundleRead([e("flag", { id: "vouched" }), keeper, room()])("manifest.json").schemaVersion).toBe("1.49");
            expect(bundleRead([e("flag", { id: "vouched" }), room({ onStart: [{ when: [{ ago: { flag: "vouched" }, steps: 2 }], effects: [] }] })])("manifest.json").schemaVersion).toBe("1.49");
            expect(bundleRead([room({ onStart: [{ when: [{ week: { atLeast: 1 } }], effects: [] }] })])("manifest.json").schemaVersion).toBe("1.49");
            expect(bundleRead([room({ onStart: [{ effects: [{ closeWeek: true }] }] })])("manifest.json").schemaVersion).toBe("1.49");
        });
    });

    // Issue #1871 / #1897 (Punland 1.43–1.44 & 1.53): talked, any, says lines, act-aware sheet, common knowledge acts, drop goal & onGoal.
    describe("talked, any, says lines, act-aware sheet and dropping goal/onGoal (schema 1.43–1.44, 1.53)", () => {
        it("names schema 1.43 for talked and any conditions and passes the engine validator", () => {
            const withTalked = exportGame(
                playable([
                    bartender,
                    e("item", { id: "ticket", name: "Ticket", noUse: "No.", onUse: [{ when: [{ talked: "bartender" }], effects: [{ say: "Already met." }] }] }),
                ]),
                clean,
            );
            if ("refused" in withTalked) throw new Error(withTalked.refused.join("\n"));
            expect(JSON.parse(withTalked.bundle.files.find((f) => f.path === "manifest.json")!.content).schemaVersion).toBe("1.43");

            const withAny = exportGame(
                playable([
                    bartender,
                    e("flag", { id: "vouched" }),
                    e("item", {
                        id: "ticket",
                        name: "Ticket",
                        noUse: "No.",
                        onUse: [{ when: [{ any: [{ talked: "bartender" }, { flag: "vouched" }] }], effects: [{ say: "Come in." }] }],
                    }),
                ]),
                clean,
            );
            if ("refused" in withAny) throw new Error(withAny.refused.join("\n"));
            expect(JSON.parse(withAny.bundle.files.find((f) => f.path === "manifest.json")!.content).schemaVersion).toBe("1.43");
        });

        it("writes content/says.json, lists it in manifest.files and names schema 1.44", () => {
            const says = [
                { when: [{ flag: "gig-booked" }], text: "Word has spread that the cat has a gig at The Three Crows." },
                { text: "Punland loves a good melody." },
            ];
            const gameWithSays = e("game", {
                id: "game",
                name: "G",
                start: { room: "street", items: [] },
                protagonist: { name: "P", model: "character/c" },
                says,
            });
            const entries = [
                ...playable([e("flag", { id: "gig-booked" })]).filter((entry) => entry.kind !== "game"),
                gameWithSays,
            ];
            const result = exportGame(entries, clean);
            if ("refused" in result) throw new Error(result.refused.join("\n"));
            const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
            expect(read("manifest.json").schemaVersion).toBe("1.44");
            expect(read("manifest.json").files).toContain("content/says.json");
            expect(read("content/says.json")).toEqual({ says });

            // Without says, content/says.json is omitted.
            const without = exportGame(playable([]), clean);
            if ("refused" in without) throw new Error(without.refused.join("\n"));
            expect(without.bundle.files.map((f) => f.path)).not.toContain("content/says.json");
        });

        it("emits structured sheet parts (situation, knowsText, mustNotReveal) in sheetOf and names schema 1.53", () => {
            const starchy = e("character", {
                id: "bartender",
                name: "Bartender",
                model: "character/c",
                personality: "Watchful and dry.",
                situation: [{ when: [{ act: "1" }], text: "Working the bar in Act 1." }],
            });
            const node = improvNode({
                situation: [{ when: [{ act: "2" }], text: "Checking the inbox in Act 2." }],
                knows: [
                    { when: [{ act: "1" }], text: "The music shop is out of strings." },
                    { text: "Regulars come in after six." },
                ],
                mustNotReveal: [
                    { when: [{ act: "1" }], text: "Do not mention the kitchen job until asked." },
                ],
                outcomes: [],
            });
            const direct = sheetOf(starchy.object as Extract<GameObjectEntry, { kind: "character" }>["object"], "Bartender", node);
            expect(direct).toMatchObject({
                name: "Bartender",
                sheet: "Watchful and dry.",
                situation: [
                    { when: [{ act: "1" }], text: "Working the bar in Act 1." },
                    { when: [{ act: "2" }], text: "Checking the inbox in Act 2." },
                ],
                knowsText: [
                    { when: [{ act: "1" }], text: "The music shop is out of strings." },
                    { text: "Regulars come in after six." },
                ],
                mustNotReveal: [
                    { when: [{ act: "1" }], text: "Do not mention the kitchen job until asked." },
                ],
            });
            expect(direct).not.toHaveProperty("goal");

            const result = exportGame(
                playable([
                    e("act", { id: "1", name: "One", goals: [{ id: "g1", name: "G1" }], next: [{ act: "2" }] }),
                    e("act", { id: "2", name: "Two", goals: [{ id: "g2", name: "G2" }] }),
                    starchy,
                    conversation("bartender-talk", [node]),
                ]),
                clean,
            );
            if ("refused" in result) throw new Error(result.refused.join("\n"));
            const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
            expect(read("manifest.json").schemaVersion).toBe("1.53");
            // Character situation stays in the sheet, not content/characters.json.
            expect(read("content/characters.json").characters[0]).not.toHaveProperty("situation");
            expect(read("characters/bartender.json")).toMatchObject({
                situation: direct.situation,
                knowsText: direct.knowsText,
                mustNotReveal: direct.mustNotReveal,
            });
        });

        it("supports act-limited common knowledge (acts), emits it in knowledge.json and sheets, and names schema 1.53", () => {
            const q = e("question", { id: "where-strings", text: "Where are the strings?", opensWhen: [] });
            const k = e("knowledge", {
                id: "shop-strings",
                answers: ["where-strings"],
                fact: "The shop is out of strings.",
                line: "Try the street.",
                common: true,
                acts: ["1"],
            });
            const result = exportGame(
                playable([
                    bartender,
                    q,
                    k,
                    conversation("bartender-talk", [improvNode({ outcomes: [] })]),
                ]),
                clean,
            );
            if ("refused" in result) throw new Error(result.refused.join("\n"));
            const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
            expect(read("manifest.json").schemaVersion).toBe("1.53");
            expect(read("content/knowledge.json").knowledge[0]).toMatchObject({ id: "shop-strings", common: true, acts: ["1"] });
            expect(read("characters/bartender.json").knowledge[0]).toMatchObject({ id: "shop-strings", acts: ["1"] });
            // `acts` without `common: true` is refused by the schema.
            expect(
                GameObjectEntrySchema.safeParse({
                    kind: "knowledge",
                    object: { id: "bad", answers: [], fact: "F", line: "L", acts: ["1"] },
                }).success,
            ).toBe(false);
        });

        it("drops legacy empty goal and onGoal silently, refuses non-empty onGoal, and emits no goal in exported conversations", () => {
            const parsedChar = e("character", { id: "bartender", name: "Bartender", model: "character/c", onGoal: [] });
            expect(parsedChar.object).not.toHaveProperty("onGoal");
            expect(
                GameObjectEntrySchema.safeParse({
                    kind: "character",
                    object: { id: "bartender", name: "Bartender", model: "character/c", onGoal: [{ effects: [{ say: "Hi" }] }] },
                }).success,
            ).toBe(false);

            const legacyImprov = {
                ...improvNode({ outcomes: [{ id: "deal", when: "agrees", effects: [], next: null }] }),
                knows: "Legacy plain knowledge.",
                mustNotReveal: "",
                goal: "",
            };
            const parsedConv = e("conversation", { id: "talk", character: "bartender", entry: "improv", nodes: [legacyImprov] });
            const parsedNode = (parsedConv.object as Extract<GameObjectEntry, { kind: "conversation" }>["object"]).nodes[0];
            expect(parsedNode).not.toHaveProperty("goal");
            expect(parsedNode.type === "improv" && parsedNode.knows).toEqual([{ text: "Legacy plain knowledge." }]);
            expect(parsedNode.type === "improv" && parsedNode.mustNotReveal).toEqual([]);

            const result = exportGame(playable([parsedChar, parsedConv]), clean);
            if ("refused" in result) throw new Error(result.refused.join("\n"));
            const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
            expect(read("content/conversations/talk.json").nodes[0]).not.toHaveProperty("goal");
            expect(read("characters/bartender.json")).not.toHaveProperty("goal");
        });

        it("exports bandNamed, songs, nameBand, compose.onWritten, room.hints and {band} as schema 1.50", () => {
            const schemaOf = (entries: GameObjectEntry[]) => {
                const result = exportGame(entries, clean);
                if ("refused" in result) throw new Error(result.refused.join("\n"));
                const manifest = JSON.parse(String(result.bundle.files.find((f) => f.path === "manifest.json")?.content));
                return { schemaVersion: manifest.schemaVersion, files: result.bundle.files };
            };
            const streetWith = (effects: object[], when?: object[], hints?: { when?: object[]; text: string }[]) => [
                ...playable([]).filter((entry) => entry.kind !== "room"),
                e("room", {
                    id: "street", world: "street", model: "scene/s", label: "STREET", place: { verb: "On", name: "the street" }, hint: "",
                    ...(hints ? { hints } : {}),
                    start: { x: 640, y: 600 }, walkable: [{ x: 100, y: 560 }, { x: 1180, y: 560 }, { x: 1180, y: 630 }, { x: 100, y: 630 }],
                    hotspots: [{
                        id: "spot", name: "Spot", verb: "Look at", target: { node: "spot" }, walkTo: { x: 640, y: 600 },
                        interactions: [{ verb: "look", ...(when ? { when } : {}), effects }],
                    }],
                }),
            ];

            expect(schemaOf(streetWith([{ say: "Hi." }], [{ bandNamed: true }])).schemaVersion).toBe("1.50");
            expect(schemaOf(streetWith([{ say: "Hi." }], [{ songs: { atLeast: 1 } }])).schemaVersion).toBe("1.50");
            expect(schemaOf(streetWith([{ nameBand: true }])).schemaVersion).toBe("1.50");
            expect(schemaOf(streetWith([{ say: "Welcome {band}!" }])).schemaVersion).toBe("1.50");

            const withHints = schemaOf(streetWith([{ say: "Hi." }], undefined, [{ when: [{ bandNamed: true }], text: "{band}'s street." }]));
            expect(withHints.schemaVersion).toBe("1.50");
            const roomJson = JSON.parse(String(withHints.files.find((f) => f.path === "content/rooms/street.json")?.content));
            expect(roomJson.hints).toEqual([{ when: [{ bandNamed: true }], text: "{band}'s street." }]);

            const withOnWritten = schemaOf([
                ...streetWith([{
                    compose: 3, memories: true,
                    spots: [{ x: 200, y: 600 }, { x: 500, y: 600 }, { x: 800, y: 600 }],
                    onWritten: [{ set: "wrote", to: true }],
                }]),
                e("flag", { id: "wrote" }),
            ]);
            expect(withOnWritten.schemaVersion).toBe("1.50");
            const composeRoom = JSON.parse(String(withOnWritten.files.find((f) => f.path === "content/rooms/street.json")?.content));
            expect(composeRoom.hotspots[0].interactions[0].effects[0].onWritten).toEqual([{ set: "wrote", to: true }]);
        });

        it("exports weeks.unit, weeks.day, startDay/endDay, day/showNight/dayOver and ago of day as schema 1.51", () => {
            const schemaOf = (entries: GameObjectEntry[]) => {
                const result = exportGame(entries, clean);
                if ("refused" in result) throw new Error(result.refused.join("\n"));
                const manifest = JSON.parse(String(result.bundle.files.find((f) => f.path === "manifest.json")?.content));
                return { schemaVersion: manifest.schemaVersion, files: result.bundle.files };
            };
            const streetWith = (effects: object[], when?: object[]) => [
                ...playable([]).filter((entry) => entry.kind !== "room"),
                e("room", {
                    id: "street", world: "street", model: "scene/s", label: "STREET", place: { verb: "On", name: "the street" }, hint: "",
                    start: { x: 640, y: 600 }, walkable: [{ x: 100, y: 560 }, { x: 1180, y: 560 }, { x: 1180, y: 630 }, { x: 100, y: 630 }],
                    hotspots: [{
                        id: "spot", name: "Spot", verb: "Look at", target: { node: "spot" }, walkTo: { x: 640, y: 600 },
                        interactions: [{ verb: "look", ...(when ? { when } : {}), effects }],
                    }],
                }),
            ];

            expect(schemaOf(streetWith([{ say: "Hi." }], [{ day: { atLeast: 1 } }])).schemaVersion).toBe("1.51");
            expect(schemaOf(streetWith([{ say: "Hi." }], [{ showNight: true }])).schemaVersion).toBe("1.51");
            expect(schemaOf(streetWith([{ say: "Hi." }], [{ dayOver: true }])).schemaVersion).toBe("1.51");
            expect(schemaOf(streetWith([{ startDay: true }])).schemaVersion).toBe("1.51");
            expect(schemaOf(streetWith([{ endDay: true }])).schemaVersion).toBe("1.51");
            expect(schemaOf([...streetWith([{ say: "Hi." }], [{ ago: { flag: "f" }, steps: 2, of: "day" }]), e("flag", { id: "f" })]).schemaVersion).toBe("1.51");

            const weeksDay = {
                id: "weeks",
                actions: 6,
                unit: "days" as const,
                show: { room: "street", hotspot: "spot" },
                from: { act: "1" },
                day: {
                    endLine: "Time to rest.",
                    sleep: { room: "street", at: { x: 640, y: 600 } },
                    morningLine: "Up again.",
                    fadeMs: 300,
                    onEnd: [{ effects: [{ say: "Day done." }] }],
                    onMorning: [{ effects: [{ say: "Morning." }] }],
                    startWith: [{ effects: [{ say: "First sleep." }] }],
                },
            };
            const withWeeksDay = schemaOf([...streetWith([{ say: "Show time." }]), e("weeks", weeksDay)]);
            expect(withWeeksDay.schemaVersion).toBe("1.51");
            const weeksJson = JSON.parse(String(withWeeksDay.files.find((f) => f.path === "content/weeks.json")?.content));
            expect(weeksJson).toMatchObject({ actions: 6, unit: "days", day: weeksDay.day });
            // The seat slept on (weeks.day.sleep.lie, schema 1.96): each morning starts lying there.
            const lying = { ...weeksDay, day: { ...weeksDay.day, sleep: { ...weeksDay.day.sleep, lie: "bed" } } };
            const withLie = schemaOf([...streetWith([{ say: "Show time." }]), e("weeks", lying)]);
            expect(withLie.schemaVersion).toBe("1.96");
            expect(JSON.parse(String(withLie.files.find((f) => f.path === "content/weeks.json")?.content)).day.sleep.lie).toBe("bed");
        });

        it("exports the eve before show night (weeks.day.eve) and the sleep effect as schema 1.72", () => {
            const exported = (entries: GameObjectEntry[]) => {
                const result = exportGame(entries, clean);
                if ("refused" in result) throw new Error(result.refused.join("\n"));
                const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
                return { schemaVersion: read("manifest.json").schemaVersion, read };
            };
            const street = (effects: object[]) => [
                ...playable([]).filter((entry) => entry.kind !== "room"),
                e("flag", { id: "shift" }),
                e("room", {
                    id: "street", world: "street", model: "scene/s", label: "STREET", place: { verb: "On", name: "the street" }, hint: "",
                    start: { x: 640, y: 600 }, walkable: [{ x: 100, y: 560 }, { x: 1180, y: 560 }, { x: 1180, y: 630 }, { x: 100, y: 630 }],
                    hotspots: [
                        { id: "spot", name: "Spot", verb: "Look at", target: { node: "spot" }, walkTo: { x: 640, y: 600 }, interactions: [{ verb: "look", effects: [{ say: "Busy." }, { endDay: true }] }] },
                        { id: "home", name: "Home", verb: "Go", target: { node: "home" }, walkTo: { x: 640, y: 600 }, presentWhen: [{ flag: "shift" }], interactions: [{ verb: "look", effects }] },
                    ],
                }),
            ];
            const eve = { room: "street", at: { x: 640, y: 600 }, onArrive: [{ effects: [{ set: "shift", to: true }, { say: "Glasses everywhere." }] }] };
            const weeks = { id: "weeks", actions: 6, unit: "days" as const, show: { room: "street", hotspot: "spot" }, from: { act: "1" }, day: { endLine: "To the bar.", eve } };
            expect(exported(street([{ sleep: true }])).schemaVersion).toBe("1.72");
            const withEve = exported([...street([{ set: "shift", to: false }, { sleep: true }]), e("weeks", weeks)]);
            expect(withEve.schemaVersion).toBe("1.72");
            expect(withEve.read("content/weeks.json").day.eve).toEqual(eve);
            expect(withEve.read("content/rooms/street.json").hotspots[1].interactions[0].effects).toEqual([{ set: "shift", to: false }, { sleep: true }]);
        });

        it("exports a prompt, a question put to the player, as schema 1.73, and refuses one inside another", () => {
            const street = (effects: object[]) => ({
                id: "street", world: "street", model: "scene/s", label: "STREET", place: { verb: "On", name: "the street" }, hint: "",
                start: { x: 640, y: 600 }, walkable: [{ x: 100, y: 560 }, { x: 1180, y: 560 }, { x: 1180, y: 630 }, { x: 100, y: 630 }],
                hotspots: [{ id: "camera", name: "Camera", verb: "Look at", target: { node: "camera" }, walkTo: { x: 640, y: 600 }, interactions: [{ verb: "look", when: [{ not: { flag: "shot" } }], effects }] }],
            });
            const room = (effects: object[]) => [...playable([]).filter((entry) => entry.kind !== "room"), e("flag", { id: "shot" }), e("room", street(effects))];
            const prompt = {
                prompt: "Should we do a photo shoot?",
                options: [
                    { text: "Yes", effects: [{ set: "shot", to: true }, { move: "player", to: { x: 600, y: 600 } }] },
                    { text: "Not now", effects: [] },
                ],
            };
            const result = exportGame(room([prompt]), clean);
            if ("refused" in result) throw new Error(result.refused.join("\n"));
            const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
            expect(read("manifest.json").schemaVersion).toBe("1.73");
            expect(read("content/rooms/street.json").hotspots[0].interactions[0].effects).toEqual([prompt]);
            const nested = GameObjectEntrySchema.safeParse({ kind: "room", object: street([{ prompt: "Again?", options: [{ text: "Yes", effects: [prompt] }] }]) });
            expect(nested.success).toBe(false);
            const empty = GameObjectEntrySchema.safeParse({ kind: "room", object: street([{ prompt: "Well?", options: [] }]) });
            expect(empty.success).toBe(false);
        });

        it("refuses sleep inside weeks.day reactions, the eve's onArrive included", () => {
            const bad = GameObjectEntrySchema.safeParse({ kind: "weeks", object: {
                id: "weeks", actions: 6, show: { room: "street", hotspot: "spot" }, from: { act: "1" },
                day: { eve: { room: "street", onArrive: [{ effects: [{ sleep: true }] }] }, onEnd: [{ effects: [{ sleep: true }] }] },
            } });
            expect(bad.success).toBe(false);
            const paths = bad.success ? [] : bad.error.issues.map((i) => i.path.join("."));
            expect(paths).toEqual(expect.arrayContaining(["object.day.eve.onArrive.0.effects.0", "object.day.onEnd.0.effects.0"]));
        });

        it("exports computed changeStat.by, highest.tie, and ranking score row names as schema 1.54", () => {
            const schemaOf = (entries: GameObjectEntry[]) => {
                const result = exportGame(entries, clean);
                if ("refused" in result) throw new Error(result.refused.join("\n"));
                const manifest = JSON.parse(String(result.bundle.files.find((f) => f.path === "manifest.json")?.content));
                return { schemaVersion: manifest.schemaVersion, files: result.bundle.files };
            };
            const stats = [
                e("stat", { id: "music", name: "Music", start: 1 }),
                e("stat", { id: "looks", name: "Looks", start: 1 }),
                e("stat", { id: "total", name: "Total", sumOf: ["music", "looks"] }),
                e("stat", { id: "fans", name: "Fans", start: 0 }),
            ];
            const streetWith = (effects: object[], when?: object[]) => [
                ...playable([]).filter((entry) => entry.kind !== "room"),
                ...stats,
                e("room", {
                    id: "street", world: "street", model: "scene/s", label: "STREET", place: { verb: "On", name: "the street" }, hint: "",
                    start: { x: 640, y: 600 }, walkable: [{ x: 100, y: 560 }, { x: 1180, y: 560 }, { x: 1180, y: 630 }, { x: 100, y: 630 }],
                    hotspots: [{
                        id: "spot", name: "Spot", verb: "Look at", target: { node: "spot" }, walkTo: { x: 640, y: 600 },
                        interactions: [{ verb: "look", ...(when ? { when } : {}), effects }],
                    }],
                }),
            ];

            // Fixed changeStat, plain highest, and plain ranking rows stay below 1.54.
            expect(schemaOf(streetWith([{ changeStat: "fans", by: 5 }])).schemaVersion).toBe("1.20");
            expect(schemaOf(streetWith([{ say: "Hi." }], [{ highest: "music", among: ["music", "looks"] }])).schemaVersion).toBe("1.22");
            expect(
                schemaOf([
                    ...streetWith([{ say: "Hi." }]),
                    e("ranking", { id: "charts", name: "Charts", entries: [{ id: "paws", name: "Paws", player: true, score: [{ value: 10 }] }] }),
                ]).schemaVersion,
            ).toBe("1.24");

            // Computed changeStat.by (including sumOf source), highest.tie, and ranking score row name each stamp 1.54.
            const computed = schemaOf(streetWith([{ changeStat: "fans", by: { stat: "total", times: 2, plus: 5, max: 100 } }]));
            expect(computed.schemaVersion).toBe("1.54");
            const computedRoom = JSON.parse(String(computed.files.find((f) => f.path === "content/rooms/street.json")?.content));
            expect(computedRoom.hotspots[0].interactions[0].effects[0]).toEqual({
                changeStat: "fans",
                by: { stat: "total", times: 2, plus: 5, max: 100 },
            });

            expect(schemaOf(streetWith([{ say: "Hi." }], [{ highest: "music", among: ["music", "looks"], tie: "recent" }])).schemaVersion).toBe("1.54");
            expect(schemaOf(streetWith([{ say: "Hi." }], [{ highest: "music", among: ["music", "looks"], tie: "first" }])).schemaVersion).toBe("1.54");

            const withRowName = schemaOf([
                ...streetWith([{ say: "Hi." }]),
                e("ranking", {
                    id: "charts",
                    name: "Charts",
                    entries: [
                        {
                            id: "paws",
                            name: "{protagonist}",
                            player: true,
                            score: [
                                { when: [{ bandNamed: true }], value: { stat: "total" }, name: "{band}" },
                                { value: 10, name: "{protagonist} (solo)" },
                            ],
                        },
                    ],
                }),
            ]);
            expect(withRowName.schemaVersion).toBe("1.54");
            const rankingsJson = JSON.parse(String(withRowName.files.find((f) => f.path === "content/rankings.json")?.content));
            expect(rankingsJson.rankings[0].entries[0].score[0].name).toBe("{band}");
            expect(rankingsJson.rankings[0].entries[0].score[1].name).toBe("{protagonist} (solo)");
        });

        it("exports Goal.hints, Deal.hints, and Character.givesHints at schema 1.55 (including sheet givesHints)", () => {
            const schemaOf = (entries: GameObjectEntry[]) => {
                const result = exportGame(entries, clean);
                if ("refused" in result) throw new Error(result.refused.join("\n"));
                const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
                return { schemaVersion: read("manifest.json").schemaVersion as string, read };
            };

            // Goal.hints bumps schemaVersion to 1.55 and exports hints in content/acts.json.
            const goalHints = [{ after: { steps: 3, asks: 1 }, text: "Try looking near the pub." }];
            const withGoalHints = schemaOf([
                ...playable([]).filter((entry) => entry.kind !== "act"),
                e("act", { id: "1", name: "One", goals: [{ id: "g", name: "Goal", hints: goalHints }] }),
            ]);
            expect(withGoalHints.schemaVersion).toBe("1.55");
            expect(withGoalHints.read("content/acts.json").acts[0].goals[0].hints).toEqual(goalHints);

            // Character.givesHints: true bumps schemaVersion to 1.55 and emits givesHints: true in both characters.json and sheet.
            const hintGiver = e("character", {
                id: "bartender",
                name: "Bartender",
                model: "character/c",
                givesHints: true,
            });
            const withHintGiver = schemaOf(playable([hintGiver, conversation("bartender-talk", [improvNode({ outcomes: [] })])]));
            expect(withHintGiver.schemaVersion).toBe("1.55");
            expect(withHintGiver.read("content/characters.json").characters[0].givesHints).toBe(true);
            expect(withHintGiver.read("characters/bartender.json").givesHints).toBe(true);

            // Character.givesHints: false is omitted from export and does NOT bump schemaVersion to 1.55.
            const notHintGiver = e("character", {
                id: "bartender",
                name: "Bartender",
                model: "character/c",
                givesHints: false,
            });
            const withoutHints = schemaOf(playable([notHintGiver, conversation("bartender-talk", [improvNode({ outcomes: [] })])]));
            expect(withoutHints.schemaVersion).toBe("1.0");
            expect(withoutHints.read("content/characters.json").characters[0]).not.toHaveProperty("givesHints");
            expect(withoutHints.read("characters/bartender.json")).not.toHaveProperty("givesHints");

            // Deal.hints bumps schemaVersion to 1.55 and exports hints in content/characters.json only (not on sheet).
            const dealHints = [{ after: { asks: 1 }, text: "Show her something loud." }];
            const withDealHints = schemaOf(
                playable([
                    e("character", {
                        id: "bartender",
                        name: "Bartender",
                        model: "character/c",
                        deals: [
                            {
                                id: "gig",
                                asks: "a loud instrument",
                                judge: "model",
                                say: "Let me play!",
                                gives: { effects: [], line: "Sure." },
                                hints: dealHints,
                            },
                        ],
                    }),
                    conversation("bartender-talk", [improvNode({ outcomes: [] })]),
                ]),
            );
            expect(withDealHints.schemaVersion).toBe("1.55");
            expect(withDealHints.read("content/characters.json").characters[0].deals[0].hints).toEqual(dealHints);
            expect(withDealHints.read("characters/bartender.json")).not.toHaveProperty("deals");
        });

        it("exports living places (1.56), table service (1.59), and errands/queues/groups (1.60) at their exact schema versions", () => {
            const metres = [{ x: -3, z: -2 }, { x: 3, z: -2 }, { x: 3, z: 0 }, { x: -3, z: 0 }];
            const baseEntries = (roomObj: object, extra: GameObjectEntry[] = []): GameObjectEntry[] => [
                settings,
                e("world", { id: "street", name: "Street", start: "pub" }),
                e("flag", { id: "evening" }),
                e("object", { id: "pint", name: "Pint", model: "object/pint" }),
                e("object", { id: "tray", name: "Tray", model: "object/tray" }),
                e("character", { id: "server", name: "Server", model: "character/c" }),
                e("character", { id: "guest", name: "Guest", model: "character/c" }),
                e("character", { id: "pal", name: "Pal", model: "character/c" }),
                e("room", {
                    id: "pub", world: "street", model: "scene/pub", label: "PUB",
                    place: { verb: "In", name: "the pub" }, hint: "",
                    start: { x: 0, z: -1 }, walkable: metres,
                    ...roomObj,
                }),
                e("act", { id: "1", name: "One", goals: [{ id: "g", name: "G" }] }),
                ...extra,
            ];
            const versionOf = (entries: GameObjectEntry[]) => {
                const res = exportGame(entries, clean);
                if ("refused" in res) throw new Error(res.refused.join("\n"));
                return JSON.parse(String(res.bundle.files.find((f) => f.path === "manifest.json")?.content)).schemaVersion as string;
            };
            const spot = (id: string, target: object, interactions: object[] = []) => ({
                id, verb: "Talk to", walkTo: { x: 0, z: -1 }, interactions,
                target: { entity: id, at: { x: 1, z: -1 }, ...target },
            });
            const door = { id: "front", name: "Front", verb: "Go", target: { node: "front" }, walkTo: { x: -2, z: -1 }, door: true, interactions: [] };

            // 1.56 triggers: Room.props[].presentWhen, seated clip on placement/stop/compose, hold effect state, stop hold.state
            expect(versionOf(baseEntries({ hotspots: [], props: [{ object: "pint", at: "bar", presentWhen: [{ flag: "evening" }] }] }))).toBe("1.56");
            expect(versionOf(baseEntries({ hotspots: [spot("guest", { seat: "stool", clip: "drink" })] }))).toBe("1.56");
            expect(versionOf(baseEntries({ hotspots: [spot("guest", { pose: "eat" })] }))).toBe("1.56");
            expect(versionOf(baseEntries({ hotspots: [spot("guest", { patrol: { path: [{ at: { x: 1, z: -1 }, hold: { object: "pint", state: "full" } }] } })] }))).toBe("1.56");
            expect(versionOf(baseEntries({ hotspots: [spot("guest", {}, [{ verb: "talk", effects: [{ hold: "pint", state: "half", by: "guest" }] }])] }))).toBe("1.56");
            expect(versionOf(baseEntries({ hotspots: [], onStart: [{ effects: [{ compose: 1, essentials: ["guest"], spots: [{ x: 0, z: -1, pose: "laugh" }] }] }] }))).toBe("1.56");

            // 1.59 triggers: server serves, customer orders/place/consumeMs
            expect(versionOf(baseEntries({ hotspots: [spot("server", { serves: { from: "hatch", tables: ["table-1"], tray: "tray", capacity: 2 } })] }))).toBe("1.59");
            expect(versionOf(baseEntries({ hotspots: [spot("guest", { seat: "stool", place: "table-1", orders: ["pint"], consumeMs: 8000 })] }))).toBe("1.59");

            // 1.60 triggers: Patrol.once, pool, heldState, pauseMs, queue, counterpart, seats, seatGroups, visit.with
            expect(versionOf(baseEntries({ hotspots: [spot("guest", { patrol: { once: true, path: [{ x: 1, z: -1 }] } })] }))).toBe("1.60");
            expect(versionOf(baseEntries({ hotspots: [spot("guest", { patrol: { path: [{ pick: 1, from: [{ x: 1, z: -1 }, { x: 2, z: -1 }] }] } })] }))).toBe("1.60");
            expect(versionOf(baseEntries({ hotspots: [spot("guest", { patrol: { path: [{ at: { x: 1, z: -1 }, heldState: "next" }] } })] }))).toBe("1.60");
            expect(versionOf(baseEntries({ hotspots: [spot("guest", { patrol: { path: [{ at: { x: 1, z: -1 }, pauseMs: 1500 }] } })] }))).toBe("1.60");
            expect(versionOf(baseEntries({ hotspots: [spot("guest", { patrol: { path: [{ at: { x: 1, z: -1 }, queue: true }] } })] }))).toBe("1.60");
            expect(versionOf(baseEntries({ hotspots: [spot("server", {}), spot("guest", { patrol: { path: [{ at: { x: 1, z: -1 }, counterpart: { character: "server", clip: "wave" } }] } })] }))).toBe("1.60");
            expect(versionOf(baseEntries({ hotspots: [spot("guest", { seats: ["stool-1", "stool-2"] })] }))).toBe("1.60");
            expect(versionOf(baseEntries({ hotspots: [], seatGroups: [["stool-1", "stool-2"]] }))).toBe("1.60");
            expect(versionOf(baseEntries({ hotspots: [door, spot("guest", { visit: { via: "front", with: ["pal"] } }), spot("pal", {})] }))).toBe("1.60");
        });
    });
});

describe("daily routines (Punland schema 1.61)", () => {
    const door = { id: "door", name: "Door", verb: "Go in", door: true, target: { node: "door" }, walkTo: { x: 640, y: 600 }, interactions: [] };
    const shopper = {
        id: "dog-shop", name: "Dog", verb: "Talk to",
        target: { entity: "dog", at: { x: 600, y: 600 }, patrol: { path: [{ x: 600, y: 600 }, { x: 700, y: 600 }] } },
        walkTo: { x: 600, y: 600 }, interactions: [],
    };
    const shop = e("room", { id: "shop", world: "street", model: "scene/s", label: "Shop", place: { verb: "In", name: "the shop" }, hint: "", start: { x: 640, y: 600 }, walkable: floor, hotspots: [door, shopper] });
    const dog = e("character", { id: "dog", name: "Dog", model: "character/c" });
    const cat = e("character", { id: "cat", name: "Cat", model: "character/c" });

    it("exports content/routines.json, each routine named by its character, and names schema 1.61", () => {
        const routine = e("routine", {
            id: "cat",
            slots: [
                { from: "09:00", to: "10:30", room: "shop", door: "door", errand: "dog-shop", jitter: 10 },
                { from: "17:00", to: "24:00", room: "street", when: [{ flag: "late" }] },
            ],
        });
        const result = exportGame(playable([dog, cat, shop, e("flag", { id: "late" }), routine]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.61");
        expect(read("manifest.json").files).toContain("content/routines.json");
        expect(read("content/routines.json")).toEqual({
            routines: [
                {
                    character: "cat",
                    slots: [
                        { from: "09:00", to: "10:30", room: "shop", door: "door", errand: "dog-shop", jitter: 10 },
                        { from: "17:00", to: "24:00", room: "street", when: [{ flag: "late" }] },
                    ],
                },
            ],
        });
        // A game without routines has no routines.json.
        const none = exportGame(playable([]), clean);
        if ("refused" in none) throw new Error(none.refused.join("\n"));
        expect(none.bundle.files.map((f) => f.path)).not.toContain("content/routines.json");
    });

    it("refuses a slot that ends before it starts, and overlapping slots without conditions", () => {
        const parsed = (object: object) => GameObjectEntrySchema.safeParse({ kind: "routine", object });
        expect(parsed({ id: "cat", slots: [{ from: "10:00", to: "09:00", room: "shop" }] }).success).toBe(false);
        expect(parsed({ id: "cat", slots: [{ from: "9:00", to: "10:00", room: "shop" }] }).success).toBe(false);
        expect(parsed({ id: "cat", slots: [{ from: "09:00", to: "11:00", room: "shop" }, { from: "10:00", to: "12:00", room: "street" }] }).success).toBe(false);
        expect(parsed({ id: "cat", slots: [{ from: "09:00", to: "11:00", room: "shop" }, { from: "10:00", to: "12:00", room: "street", when: [{ flag: "x" }] }] }).success).toBe(true);
    });

    it("lints a routine's character, room, door and errand", () => {
        const routine = (slot: object, id = "cat") => e("routine", { id, slots: [{ from: "09:00", to: "10:00", room: "shop", ...slot }] });
        const lint = (r: GameObjectEntry) => lintGame(playable([dog, cat, shop, r]));
        expect(lint(routine({ door: "door", errand: "dog-shop" })).errors.filter((f) => f.object.kind === "routine")).toEqual([]);
        expect(lint(routine({}, "ghost")).errors).toContainEqual(expect.objectContaining({ object: { kind: "routine", id: "ghost" }, message: 'no character "ghost" exists' }));
        expect(lint(routine({ room: "moon" })).errors).toContainEqual(expect.objectContaining({ field: "slots[0].room", message: 'no room "moon" exists' }));
        expect(lint(routine({ door: "dog-shop" })).errors).toContainEqual(expect.objectContaining({ field: "slots[0].door", message: '"dog-shop" is not a door hotspot of room "shop"' }));
        expect(lint(routine({ errand: "nothing" })).errors).toContainEqual(expect.objectContaining({ field: "slots[0].errand" }));
        expect(lint(routine({ errand: "door" })).warnings).toContainEqual(expect.objectContaining({ field: "slots[0].errand" }));
    });
});

describe("playtest presets (Punland schema 1.99)", () => {
    const preset = (object: object) => e("preset", { id: "start", name: "Act 1: the start", about: "Just started, with the flag set.", act: "1", when: [{ flag: "late" }], ...object });

    it("exports content/presets.json in the game's order and names schema 1.99", () => {
        const second = e("preset", { id: "second", name: "Act 1 again", about: "From the opening.", act: "1", room: "street", after: [], when: [], opening: true });
        const result = exportGame(playable([e("flag", { id: "late" }), preset({}), second]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.99");
        expect(read("content/presets.json").presets.map((p: { id: string }) => p.id)).toEqual(["start", "second"]);
        expect(read("content/presets.json").presets[0]).toEqual({ id: "start", name: "Act 1: the start", about: "Just started, with the flag set.", act: "1", when: [{ flag: "late" }] });
        // A game without presets has no presets.json.
        const none = exportGame(playable([]), clean);
        if ("refused" in none) throw new Error(none.refused.join("\n"));
        expect(none.bundle.files.map((f) => f.path)).not.toContain("content/presets.json");
    });

    it("refuses a preset without a name or with opening other than true, and lints what it names", () => {
        const parsed = (object: object) => GameObjectEntrySchema.safeParse({ kind: "preset", object: { id: "p", name: "P", about: "A", act: "1", when: [], ...object } });
        expect(parsed({}).success).toBe(true);
        expect(parsed({ name: "" }).success).toBe(false);
        expect(parsed({ opening: false }).success).toBe(false);
        const errors = lintGame(playable([e("flag", { id: "late" }), preset({ act: "9", room: "moon", after: ["8"], when: [{ has: "ghost" }] })])).errors.filter((f) => f.object.kind === "preset");
        expect(errors.map((f) => f.field)).toEqual(expect.arrayContaining(["act", "room", "after[0]", "when[0].has"]));
    });
});

describe("title cards and going into a world (Punland schema 1.62)", () => {
    const online = e("world", { id: "online", name: "Online", start: "feed" });
    const feed = e("room", { id: "feed", world: "online", model: "scene/s", label: "Feed", place: { verb: "On", name: "the feed" }, hint: "", start: { x: 640, y: 600 }, walkable: floor, hotspots: [] });
    const home = (effects: object[]) => e("room", {
        id: "home", world: "street", model: "scene/s", label: "Home", place: { verb: "At", name: "home" }, hint: "", start: { x: 640, y: 600 }, walkable: floor, hotspots: [],
        onStart: [{ effects }],
    });

    it("exports caption and enterWorld as authored and names schema 1.62", () => {
        const effects = [{ fade: "out" }, { caption: "Three months later.", ms: 3000 }, { fade: "in" }, { enterWorld: "online" }];
        const result = exportGame(playable([online, feed, home(effects)]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.62");
        expect(read("content/rooms/home.json").onStart[0].effects).toEqual(effects);
    });

    it("exports snap as authored and names schema 1.106", () => {
        const effects = [{ sound: "sfx/camera-shutter" }, { snap: "{band}", ms: 2600 }, { snap: "Us" }];
        const result = exportGame(playable([online, feed, home(effects)]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.106");
        expect(read("content/rooms/home.json").onStart[0].effects).toEqual(effects);
    });

    it("refuses a print with nothing written on it, or one up for no time", () => {
        const parsed = (effect: object) => GameObjectEntrySchema.safeParse({ kind: "watch", object: { id: "w", when: [{ flag: "x" }], effects: [effect] } });
        expect(parsed({ snap: "Us" }).success).toBe(true);
        expect(parsed({ snap: " " }).success).toBe(false);
        expect(parsed({ snap: "Us", ms: 0 }).success).toBe(false);
    });

    it("refuses an empty title card, or one that takes no time", () => {
        const parsed = (effect: object) => GameObjectEntrySchema.safeParse({ kind: "watch", object: { id: "w", when: [{ flag: "x" }], effects: [effect] } });
        expect(parsed({ caption: "Later." }).success).toBe(true);
        expect(parsed({ caption: " " }).success).toBe(false);
        expect(parsed({ caption: "Later.", ms: 0 }).success).toBe(false);
    });
});

describe("lying down, running and a world's press (Punland schema 1.63)", () => {
    const online = (press?: object[]) => e("world", { id: "online", name: "Online", start: "feed", ...(press && { press }) });
    const feed = e("room", { id: "feed", world: "online", model: "scene/s", label: "Feed", place: { verb: "On", name: "the feed" }, hint: "", start: { x: 640, y: 600 }, walkable: floor, hotspots: [] });
    const home = (effects: object[]) => e("room", {
        id: "home", world: "street", model: "scene/s", label: "Home", place: { verb: "At", name: "home" }, hint: "", start: { x: 640, y: 600 }, walkable: floor, hotspots: [],
        onStart: [{ effects }],
    });
    const read = (entries: GameObjectEntry[]) => {
        const result = exportGame(playable(entries), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        return (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
    };

    it("exports lie and a running move as authored and names schema 1.63", () => {
        const effects = [{ lie: "bed", stay: "Don't want to move right now." }, { stand: true }, { move: "player", to: { x: 600, y: 600 }, run: true }];
        const file = read([online(), feed, home(effects)]);
        expect(file("manifest.json").schemaVersion).toBe("1.63");
        expect(file("content/rooms/home.json").onStart[0].effects).toEqual(effects);
    });

    it("exports a world's press and names schema 1.63", () => {
        const press = [{ when: [{ not: { flag: "warned" } }], effects: [{ say: "Not in months." }, { set: "warned", to: true }] }];
        const file = read([online(press), feed, home([{ say: "Home." }])]);
        expect(file("manifest.json").schemaVersion).toBe("1.63");
        expect(file("content/worlds.json").worlds.find((w: { id: string }) => w.id === "online").press).toEqual(press);
    });

    it("takes run on the player and on a character (Punland schema 1.86), and only as true", () => {
        const parsed = (effect: object) => GameObjectEntrySchema.safeParse({ kind: "watch", object: { id: "w", when: [{ flag: "x" }], effects: [effect] } });
        expect(parsed({ move: "player", to: { x: 1, y: 1 }, run: true }).success).toBe(true);
        expect(parsed({ move: "cat", to: { x: 1, y: 1 }, run: true }).success).toBe(true);
        expect(parsed({ move: "cat", to: { x: 1, y: 1 }, run: false }).success).toBe(false);
        expect(parsed({ lie: "bed", allow: ["phone"] }).success).toBe(true);
    });
});

describe("an act's look over the view (Punland schema 1.64)", () => {
    const room = e("room", { id: "home", world: "street", model: "scene/s", label: "Home", place: { verb: "At", name: "home" }, hint: "", start: { x: 640, y: 600 }, walkable: floor, hotspots: [] });

    it("exports an act's filter as authored and names schema 1.64", () => {
        const entries = playable([room]).map((entry) =>
            entry.kind === "act" ? { ...entry, object: { ...entry.object, filter: "sepia" as const } } : entry,
        );
        const result = exportGame(entries, clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const file = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(file("manifest.json").schemaVersion).toBe("1.64");
        expect(file("content/acts.json").acts.every((a: { filter?: string }) => a.filter === "sepia")).toBe(true);
    });

    it("refuses any other filter", () => {
        const parsed = (filter: string) => GameObjectEntrySchema.safeParse({ kind: "act", object: { id: "1", name: "One", goals: [], filter } });
        expect(parsed("glitter").success).toBe(true);
        expect(parsed("vhs").success).toBe(false);
    });
});

describe("a string board (Punland schema 1.66)", () => {
    const pins = [
        { id: "carton", name: "A carton", picture: "pictures/home/carton.webp" },
        { id: "stain", name: "The red on the floor", picture: "pictures/home/stain.webp" },
        { id: "cuffs", name: "Handcuffs", picture: "pictures/home/cuffs.webp" },
    ];
    const board = (extra: Record<string, unknown> = {}) => ({
        connect: pins,
        links: [["carton", "stain"]],
        onSolved: [{ set: "solved", to: true }],
        ...extra,
    });
    const room = (effect: unknown) =>
        e("room", {
            id: "home", world: "street", model: "scene/s", label: "Home", place: { verb: "At", name: "home" }, hint: "", start: { x: 640, y: 600 }, walkable: floor,
            hotspots: [{ id: "board", name: "Board", verb: "Look at", target: { node: "board" }, walkTo: { x: 640, y: 600 }, interactions: [{ verb: "look", effects: [effect] }] }],
            onStart: [{ when: [{ flag: "solved" }], effects: [{ say: "Solved." }] }],
        });

    it("exports the board as authored and names schema 1.66", () => {
        const result = exportGame(playable([room(board())]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const file = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(file("manifest.json").schemaVersion).toBe("1.66");
        expect(file("content/rooms/home.json").hotspots[0].interactions[0].effects[0]).toEqual(board());
    });

    it("refuses a link to a missing pin, a pin to itself, a pair twice and a photo that isn't a .webp under pictures/", () => {
        const parsed = (effect: unknown) => EffectSchema.safeParse(effect);
        expect(parsed(board()).success).toBe(true);
        expect(parsed(board({ links: [["carton", "ghost"]] })).success).toBe(false);
        expect(parsed(board({ links: [["carton", "carton"]] })).success).toBe(false);
        expect(parsed(board({ links: [["carton", "stain"], ["stain", "carton"]] })).success).toBe(false);
        expect(parsed(board({ connect: [...pins.slice(1), { id: "carton", name: "A carton", picture: "carton.png" }] })).success).toBe(false);
        expect(parsed(board({ onSolved: [board()] })).success).toBe(false);
    });

    it("exports a board judged at the end (check: \"end\") and names schema 1.69", () => {
        const result = exportGame(playable([room(board({ check: "end" }))]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const file = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(file("manifest.json").schemaVersion).toBe("1.69");
        expect(file("content/rooms/home.json").hotspots[0].interactions[0].effects[0]).toEqual(board({ check: "end" }));
    });

    it("refuses any check but \"end\"", () => {
        expect(EffectSchema.safeParse(board({ check: "end" })).success).toBe(true);
        expect(EffectSchema.safeParse(board({ check: "now" })).success).toBe(false);
        expect(EffectSchema.safeParse(board({ check: true })).success).toBe(false);
    });
    const patchBay = (extra: Record<string, unknown> = {}) => ({
        connect: [
            { id: "lead-bass", name: "BASS lead" },
            { id: "lead-mains", name: "MAINS lead" },
            { id: "socket-1", name: "A socket", socket: "triangle" },
            { id: "socket-2", name: "A socket", socket: "square" },
        ],
        look: "cables",
        shuffle: true,
        links: [["lead-bass", "socket-1"], ["lead-mains", "socket-2"]],
        onRight: "That's it!",
        onWrong: "Ouch! That wasn't it. I'll try again.",
        ...extra,
    });

    it("exports a patch bay (look: \"cables\", shuffle, the player's lines) with no pictures and names schema 1.78", () => {
        const result = exportGame(playable([room(patchBay())]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const file = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(file("manifest.json").schemaVersion).toBe("1.78");
        expect(file("content/rooms/home.json").hotspots[0].interactions[0].effects[0]).toEqual(patchBay());
    });

    it("refuses a socket or shuffle off a patch bay, a pin without a picture on a board of photos, and an unknown shape", () => {
        expect(EffectSchema.safeParse(patchBay()).success).toBe(true);
        expect(EffectSchema.safeParse(patchBay({ look: undefined })).success).toBe(false);
        expect(EffectSchema.safeParse(patchBay({ connect: [{ id: "a", name: "A" }, { id: "b", name: "B", socket: "blob" }] })).success).toBe(false);
        expect(EffectSchema.safeParse(patchBay({ connect: [{ id: "lead-bass", name: "A" }, { id: "socket-1", name: "B" }], links: [["lead-bass", "socket-1"]] })).success).toBe(false);
        expect(EffectSchema.safeParse(board({ shuffle: true })).success).toBe(false);
    });

    const colouredBay = (extra: Record<string, unknown> = {}) =>
        patchBay({
            connect: [
                { id: "lead-bass", name: "BASS lead", cable: "red" },
                { id: "lead-mains", name: "MAINS lead", cable: "yellow" },
                { id: "socket-1", name: "A socket", socket: "triangle" },
                { id: "socket-2", name: "A socket", socket: "square" },
            ],
            check: "end",
            chart: true,
            ...extra,
        });

    it("exports a patch bay's coloured leads and hook-up chart and names schema 1.79", () => {
        const result = exportGame(playable([room(colouredBay())]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const file = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(file("manifest.json").schemaVersion).toBe("1.79");
        expect(file("content/rooms/home.json").hotspots[0].interactions[0].effects[0]).toEqual(colouredBay());
    });

    it("refuses a colour on a socket or off a patch bay, an unknown colour, and a chart off a patch bay", () => {
        const ok = (effect: unknown) => EffectSchema.safeParse(effect).success;
        expect(ok(colouredBay())).toBe(true);
        expect(ok(colouredBay({ connect: [{ id: "lead-bass", name: "A", cable: "pink" }, { id: "socket-1", name: "B", socket: "star" }], links: [["lead-bass", "socket-1"]] }))).toBe(false);
        expect(ok(colouredBay({ connect: [{ id: "lead-bass", name: "A" }, { id: "socket-1", name: "B", socket: "star", cable: "red" }], links: [["lead-bass", "socket-1"]] }))).toBe(false);
        expect(ok(board({ chart: true }))).toBe(false);
        expect(ok(colouredBay({ chart: false }))).toBe(false);
    });

    it("takes a pin's says line (schema 1.80), at most 140 characters", () => {
        const says = (line: string) => patchBay({ connect: patchBay().connect.map((pin, i) => (i === 0 ? { ...pin, says: line } : pin)) });
        expect(EffectSchema.safeParse(says("A lead marked BASS.")).success).toBe(true);
        expect(EffectSchema.safeParse(says("x".repeat(141))).success).toBe(false);
        expect(EffectSchema.safeParse(says("")).success).toBe(false);
    });

    const deduction = (extra: Record<string, unknown> = {}) =>
        board({
            // Each photo proves one card, and each card takes two photos or more (Punland #827).
            connect: [...pins, { id: "keys", name: "A ring of keys", picture: "pictures/home/keys.webp" }],
            links: [["carton", "juice"], ["stain", "juice"], ["cuffs", "kept"], ["keys", "kept"]],
            cards: [{ id: "juice", text: "It isn't blood." }, { id: "kept", text: "Bark has him locked up." }],
            story: { by: "bartender", right: ["It all fits."], wrong: ["That doesn't make sense."] },
            ...extra,
        });

    it("exports a deduction board (cards and story) and names schema 1.74", () => {
        const middle = { name: "Bark Anthony", picture: "pictures/detectives-office/bark.webp" };
        const result = exportGame(playable([bartender, room(deduction({ middle }))]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const file = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(file("manifest.json").schemaVersion).toBe("1.74");
        expect(file("content/rooms/home.json").hotspots[0].interactions[0].effects[0]).toEqual(deduction({ middle }));
    });

    it("exports a card's says line (schema 1.81), at most 140 characters, and names schema 1.81", () => {
        const cards = [{ id: "juice", text: "It isn't blood.", says: "Juice and a carton. No blood, then." }, { id: "kept", text: "Bark has him locked up." }];
        expect(EffectSchema.safeParse(deduction({ cards })).success).toBe(true);
        expect(EffectSchema.safeParse(deduction({ cards: [{ ...cards[0], says: "x".repeat(141) }, cards[1]] })).success).toBe(false);
        const result = exportGame(playable([bartender, room(deduction({ cards }))]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const file = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(file("manifest.json").schemaVersion).toBe("1.81");
        expect(file("content/rooms/home.json").hotspots[0].interactions[0].effects[0].cards[0].says).toBe("Juice and a carton. No blood, then.");
    });

    it("exports a photo not found yet (when, missing, hunt; schema 1.95) and refuses them off a deduction board or without when", () => {
        const gap = { when: [{ flag: "keys-found" }], missing: "Whose keys?" };
        const missing = (extra: Record<string, unknown>) => ({ connect: deduction().connect.map((pin, i) => (i === 3 ? { ...pin, ...extra } : pin)) });
        expect(EffectSchema.safeParse(deduction(missing({ ...gap, hunt: "find-keys" }))).success).toBe(true);
        expect(EffectSchema.safeParse(deduction(missing({ missing: "Whose keys?" }))).success).toBe(false);
        expect(EffectSchema.safeParse(deduction(missing({ hunt: "find-keys" }))).success).toBe(false);
        expect(EffectSchema.safeParse(board({ connect: pins.map((pin, i) => (i === 0 ? { ...pin, ...gap } : pin)) })).success).toBe(false);
        const result = exportGame(playable([bartender, room(deduction(missing(gap)))]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const file = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(file("manifest.json").schemaVersion).toBe("1.95");
        expect(file("content/rooms/home.json").hotspots[0].interactions[0].effects[0].connect[3]).toMatchObject(gap);
    });

    it("refuses a deduction board's photo-to-photo link, a photo or card in no link, cards without a story, a story without cards, and a check", () => {
        const ok = (effect: unknown) => EffectSchema.safeParse(effect).success;
        expect(ok(deduction())).toBe(true);
        expect(ok(deduction({ links: [["carton", "stain"], ["stain", "juice"], ["cuffs", "kept"]] }))).toBe(false);
        expect(ok(deduction({ links: [["carton", "juice"], ["cuffs", "kept"]] }))).toBe(false);
        expect(ok(deduction({ links: [["carton", "juice"], ["stain", "juice"], ["cuffs", "juice"]] }))).toBe(false);
        expect(ok(deduction({ story: undefined }))).toBe(false);
        expect(ok(board({ story: { by: "bartender", right: ["a"], wrong: ["b"] } }))).toBe(false);
        expect(ok(deduction({ check: "end" }))).toBe(false);
        expect(ok(board({ middle: { name: "Bark", picture: "pictures/detectives-office/bark.webp" } }))).toBe(false);
        expect(ok(deduction({ middle: { name: "Bark", picture: "bark.png" } }))).toBe(false);
    });

    it("names the story's teller as a reference: a teller the game lacks is refused", () => {
        expect(refusal([room(deduction())]).join("\n")).toMatch(/bartender/);
    });
});

describe("an object on a place of the scene (Punland schema 1.71)", () => {
    const metres = [{ x: -3, z: -2 }, { x: 3, z: -2 }, { x: 3, z: 0 }, { x: -3, z: 0 }];
    const entries = (target: object): GameObjectEntry[] => [
        settings,
        e("world", { id: "street", name: "Street", start: "pub" }),
        e("object", { id: "pint", name: "Pint", model: "object/pint" }),
        e("room", {
            id: "pub", world: "street", model: "scene/pub", label: "PUB", place: { verb: "In", name: "the pub" }, hint: "",
            start: { x: 0, z: -1 }, walkable: metres,
            hotspots: [{ id: "pint", verb: "Pick up", walkTo: { x: 0, z: -1 }, interactions: [{ verb: "pickup", effects: [{ say: "Empty." }] }], target: { entity: "pint", at: { x: 1, z: -1 }, ...target } }],
        }),
        e("act", { id: "1", name: "One", goals: [{ id: "g", name: "G" }] }),
    ];
    const exported = (target: object) => {
        const res = exportGame(entries(target), clean);
        if ("refused" in res) throw new Error(res.refused.join("\n"));
        const file = (path: string) => JSON.parse(String(res.bundle.files.find((f) => f.path === path)?.content));
        return { schema: file("manifest.json").schemaVersion as string, target: file("content/rooms/pub.json").hotspots[0].target };
    };

    it("exports an object standing on a place, showing a state, and names schema 1.71", () => {
        const { schema, target } = exported({ place: "table-1", state: "empty" });
        expect(schema).toBe("1.71");
        expect(target).toEqual({ entity: "pint", at: { x: 1, z: -1 }, place: "table-1", state: "empty" });
        expect(exported({ place: "table-1" }).schema).toBe("1.71");
    });

    it("refuses a state written with its state_ prefix spelled wrong", () => {
        expect(() => exported({ place: "table-1", state: "state empty" })).toThrow();
    });
});

describe("a stranger until named (Punland schema 1.65)", () => {
    it("exports a character's stranger description and names schema 1.65", () => {
        const stew = e("character", { id: "stew", name: "Stew Brock", model: "character/c", stranger: "Badger in a flat cap" });
        const result = exportGame(playable([stew]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const file = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(file("manifest.json").schemaVersion).toBe("1.65");
        const exported = file("content/characters.json").characters.find((c: { id: string }) => c.id === "stew");
        expect(exported.stranger).toBe("Badger in a flat cap");
    });

    it("refuses an empty description", () => {
        const parsed = (stranger: string) =>
            GameObjectEntrySchema.safeParse({ kind: "character", object: { id: "stew", name: "Stew Brock", model: "character/c", stranger } });
        expect(parsed("Badger in a flat cap").success).toBe(true);
        expect(parsed("  ").success).toBe(false);
    });
});

describe("a character that sits down (Punland schema 1.76)", () => {
    const flat = (effects: object[]) => ({
        id: "street", world: "street", model: "scene/s", label: "FLAT", place: { verb: "In", name: "the flat" }, hint: "",
        start: { x: 640, y: 600 }, walkable: floor,
        hotspots: [
            { id: "door", name: "Door", verb: "Answer", target: { node: "door" }, walkTo: { x: 640, y: 600 }, interactions: [{ verb: "go", effects }] },
            { id: "bartender", name: "Bartender", verb: "Talk to", target: { entity: "bartender", at: { x: 500, y: 600 } }, walkTo: { x: 560, y: 600 }, interactions: [] },
        ],
    });
    const game = (effects: object[]) => [...playable([]).filter((entry) => entry.kind !== "room"), bartender, e("room", flat(effects))];

    it("exports sit and stand with by as schema 1.76", () => {
        const effects = [{ sit: "sofa-2", by: "bartender" }, { stand: true, by: "bartender" }];
        const result = exportGame(game(effects), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.76");
        expect(read("content/rooms/street.json").hotspots[0].interactions[0].effects).toEqual(effects);
    });

    it("takes nothing else on sit", () => {
        expect(GameObjectEntrySchema.safeParse({ kind: "room", object: flat([{ sit: "sofa-2", by: "bartender" }]) }).success).toBe(true);
        expect(GameObjectEntrySchema.safeParse({ kind: "room", object: flat([{ sit: "sofa-2", by: "bartender", lying: true }]) }).success).toBe(false);
    });
});

describe("a companion that keeps the room's view (Punland schema 1.75)", () => {
    it("exports closeUp: false and names schema 1.75", () => {
        const starchy = e("character", { id: "starchy", name: "Starchy", model: "character/c", closeUp: false });
        const result = exportGame(playable([starchy]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const file = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(file("manifest.json").schemaVersion).toBe("1.75");
        const exported = file("content/characters.json").characters.find((c: { id: string }) => c.id === "starchy");
        expect(exported.closeUp).toBe(false);
    });

    it("takes only false", () => {
        const parsed = (closeUp: unknown) =>
            GameObjectEntrySchema.safeParse({ kind: "character", object: { id: "starchy", name: "Starchy", model: "character/c", closeUp } });
        expect(parsed(false).success).toBe(true);
        expect(parsed(true).success).toBe(false);
    });
});

describe("a character's pronouns (Punland schema 1.87)", () => {
    it("exports pronouns in content/characters.json and names schema 1.87", () => {
        const nina = e("character", { id: "nina", name: "Nina", model: "character/c", pronouns: "she" });
        const result = exportGame(playable([nina]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const file = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(file("manifest.json").schemaVersion).toBe("1.87");
        expect(file("content/characters.json").characters.find((c: { id: string }) => c.id === "nina").pronouns).toBe("she");
    });

    it("takes only he, she or they", () => {
        const parsed = (pronouns: unknown) =>
            GameObjectEntrySchema.safeParse({ kind: "character", object: { id: "nina", name: "Nina", model: "character/c", pronouns } });
        expect(parsed("she").success).toBe(true);
        expect(parsed("they").success).toBe(true);
        expect(parsed("female").success).toBe(false);
    });

    it("puts them on the character's sheet too, for a backend without content/characters.json", () => {
        const nina = { id: "nina", name: "Nina", model: "character/c", personality: "Dry.", pronouns: "she" as const };
        expect(sheetOf(nina, "Nina", improvNode({ outcomes: [] })).pronouns).toBe("she");
    });
});

describe("a goal's description (Punland schema 1.88)", () => {
    it("exports it in content/acts.json and names schema 1.88", () => {
        const act = e("act", { id: "1", name: "One", goals: [{ id: "start", name: "Start", goals: [{ id: "string", name: "Find a new string", description: "It is one string short." }] }] });
        const result = exportGame(playable([act]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const file = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(file("manifest.json").schemaVersion).toBe("1.88");
        expect(file("content/acts.json").acts[0].goals[0].goals[0].description).toBe("It is one string short.");
    });

    it("takes words, never an empty one", () => {
        const parsed = (description: unknown) =>
            GameObjectEntrySchema.safeParse({ kind: "act", object: { id: "1", name: "One", goals: [{ id: "start", name: "Start", description }] } });
        expect(parsed("Somewhere to begin.").success).toBe(true);
        expect(parsed("").success).toBe(false);
        expect(parsed(3).success).toBe(false);
    });
});

describe("a hotspot's names as the player learns more (Punland schema 1.67)", () => {
    const door = (extra: object) => ({
        id: "door", name: "Door", verb: "Go up", target: { node: "door" }, walkTo: { x: 640, y: 600 }, interactions: [], ...extra,
    });
    const room = (hotspot: object) =>
        ({ id: "street", world: "street", model: "scene/s", label: "Street", place: { verb: "In", name: "the street" }, hint: "", start: { x: 640, y: 600 }, walkable: floor, hotspots: [hotspot] });
    const street = (hotspot: object) => e("room", room(hotspot));

    it("exports a hotspot's names and names schema 1.67", () => {
        const names = [{ when: [{ flag: "flyer" }], name: "Song Master's door" }];
        const result = exportGame(
            [settings, e("world", { id: "street", name: "Street", start: "street" }), street(door({ names })), e("flag", { id: "flyer" }), e("act", { id: "1", name: "One", goals: [{ id: "start", name: "Start" }] })],
            clean,
        );
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const file = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(file("manifest.json").schemaVersion).toBe("1.67");
        expect(file("content/rooms/street.json").hotspots[0].names).toEqual(names);
    });

    it("refuses a name without its conditions", () => {
        const parsed = (names: object) => GameObjectEntrySchema.safeParse({ kind: "room", object: room(door({ names })) });
        expect(parsed([{ when: [{ flag: "flyer" }], name: "Song Master's door" }]).success).toBe(true);
        expect(parsed([{ name: "Song Master's door" }]).success).toBe(false);
    });
});

describe("facts the player finds out (Punland schema 1.68)", () => {
    it("exports a fact with no answers or line and its giveaway words, names 1.68, and keeps it out of sheets", () => {
        const fact = e("knowledge", { id: "sm-wants-cheese", fact: "The Song Master wants cheese.", mentions: ["cheese"] });
        const sm = e("character", { id: "bartender", name: "Bartender", model: "character/c", knows: ["sm-wants-cheese"] });
        const result = exportGame(playable([fact, sm, conversation("bartender-talk", [improvNode()])]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const file = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(file("manifest.json").schemaVersion).toBe("1.68");
        expect(file("content/knowledge.json").knowledge).toEqual([{ id: "sm-wants-cheese", fact: "The Song Master wants cheese.", mentions: ["cheese"] }]);
        expect(file("characters/bartender.json").knowledge).toBeUndefined();
    });

    it("still needs a line for an answer", () => {
        const parsed = (object: object) => GameObjectEntrySchema.safeParse({ kind: "knowledge", object }).success;
        expect(parsed({ id: "k", answers: ["q"], fact: "F." })).toBe(false);
        expect(parsed({ id: "k", fact: "F.", mentions: [" "] })).toBe(false);
        expect(parsed({ id: "k", fact: "F." })).toBe(true);
    });

    it("tells every character a fact once the player has found it out, after the game's own says lines", () => {
        const fact = e("knowledge", { id: "sm-is-rat", fact: "The Song Master is a rat." });
        const answer = e("knowledge", { id: "where", answers: ["q"], fact: "Upstairs.", line: "Upstairs." });
        const question = e("question", { id: "q", text: "Where?" });
        const result = exportGame(playable([fact, answer, question]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const says = JSON.parse(String(result.bundle.files.find((f) => f.path === "content/says.json")?.content)).says;
        expect(says).toEqual([{ when: [{ known: "sm-is-rat" }], text: "The cat has found out: The Song Master is a rat." }]);
    });

    it("tells every character an answer's found text once it is known, and keeps found out of knowledge.json", () => {
        const answer = e("knowledge", { id: "crows-named", answers: ["q"], fact: "The musicians play at The Three Crows.", line: "The Three Crows.", found: "The musicians play at The Three Crows." });
        const question = e("question", { id: "q", text: "Where do the musicians play?" });
        const result = exportGame(playable([answer, question]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const file = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(file("content/says.json").says).toEqual([{ when: [{ known: "crows-named" }], text: "The cat has found out: The musicians play at The Three Crows." }]);
        expect(file("content/knowledge.json").knowledge).toEqual([{ id: "crows-named", answers: ["q"], fact: "The musicians play at The Three Crows.", line: "The Three Crows." }]);
    });

    it("refuses a blank found text", () => {
        const parsed = (object: object) => GameObjectEntrySchema.safeParse({ kind: "knowledge", object }).success;
        expect(parsed({ id: "k", answers: ["q"], fact: "F.", line: "L.", found: " " })).toBe(false);
        expect(parsed({ id: "k", answers: ["q"], fact: "F.", line: "L.", found: "F." })).toBe(true);
    });
});

describe("a duet (Punland schema 1.82)", () => {
    it("exports a sing with a character, names schema 1.82, and refuses a duet with nobody", () => {
        expect(EffectSchema.safeParse({ sing: "La la.", with: "bartender" }).success).toBe(true);
        expect(EffectSchema.safeParse({ sing: "La la.", with: "" }).success).toBe(false);
        const stage = e("room", {
            id: "stage",
            world: "street",
            model: "scene/s",
            label: "Stage",
            place: { verb: "On", name: "the stage" },
            hint: "",
            start: { x: 640, y: 600 },
            walkable: floor,
            hotspots: [{ id: "mic", name: "Mic", verb: "Sing at", target: { node: "mic" }, walkTo: { x: 640, y: 600 }, interactions: [{ verb: "look", effects: [{ sing: "La la.", with: "bartender" }] }] }],
        });
        const result = exportGame(playable([bartender, stage]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const file = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(file("manifest.json").schemaVersion).toBe("1.82");
        expect(file("content/rooms/stage.json").hotspots[0].interactions[0].effects[0]).toEqual({ sing: "La la.", with: "bartender" });
    });
});

// Alex 2026-12-13: a room's lighting mood is a setting of the room, not a list in the engine (Punland schema 1.83).
describe("a room's lighting (Punland schema 1.83)", () => {
    const street = { id: "street", world: "street", model: "scene/s", label: "Street", place: { verb: "In", name: "the street" }, hint: "", start: { x: 640, y: 600 }, walkable: floor, hotspots: [] };
    const lit = (lighting?: string) => [...playable([]).filter((entry) => entry.kind !== "room"), e("room", { ...street, ...(lighting && { lighting }) })];
    const exported = (entries: GameObjectEntry[]) => {
        const result = exportGame(entries, clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        return (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
    };

    it("exports a room's lighting and names schema 1.83", () => {
        const file = exported(lit("noir"));
        expect(file("content/rooms/street.json").lighting).toBe("noir");
        expect(file("manifest.json").schemaVersion).toBe("1.83");
    });

    it("leaves it out when the room names none, and refuses a mood the engine doesn't have", () => {
        expect(exported(lit())("content/rooms/street.json")).not.toHaveProperty("lighting");
        expect(GameObjectEntrySchema.safeParse({ kind: "room", object: { ...street, lighting: "dream" } }).success).toBe(true);
        expect(GameObjectEntrySchema.safeParse({ kind: "room", object: { ...street, lighting: "spooky" } }).success).toBe(false);
    });
});

describe("fame that turns heads (Punland schema 1.85)", () => {
    it("exports a stat's notice, names schema 1.85, and refuses a full not above from", () => {
        const parsed = (object: object) => GameObjectEntrySchema.safeParse({ kind: "stat", object }).success;
        expect(parsed({ id: "followers", name: "Followers", start: 0, notice: { from: 50, full: 1000 } })).toBe(true);
        expect(parsed({ id: "followers", name: "Followers", start: 0, notice: { from: 50, full: 50 } })).toBe(false);
        const notice = { from: 50, full: 1000, when: [{ not: { act: "1" } }] };
        const result = exportGame(playable([e("stat", { id: "followers", name: "Followers", start: 0, notice })]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const file = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(file("manifest.json").schemaVersion).toBe("1.85");
        expect(file("content/stats.json").stats.find((s: { id: string }) => s.id === "followers").notice).toEqual(notice);
    });
});

describe("a stat that adds what is carried (Punland schema 1.93)", () => {
    it("exports a stat's plusCarried, names schema 1.93, and refuses it on a sum", () => {
        const parsed = (object: object) => GameObjectEntrySchema.safeParse({ kind: "stat", object }).success;
        expect(parsed({ id: "weight", name: "Weight", start: 7, plusCarried: { guitar: 3 } })).toBe(true);
        expect(parsed({ id: "weight", name: "Weight", start: 7, plusCarried: { guitar: "heavy" } })).toBe(false);
        expect(parsed({ id: "both", name: "Both", sumOf: ["weight"], plusCarried: { guitar: 3 } })).toBe(false);
        const result = exportGame(playable([e("item", { id: "map", name: "Map", noUse: "A map." }), e("stat", { id: "weight", name: "Weight", start: 7, hidden: true, plusCarried: { map: 1 } })]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const file = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(file("manifest.json").schemaVersion).toBe("1.93");
        expect(file("content/stats.json").stats.find((s: { id: string }) => s.id === "weight").plusCarried).toEqual({ map: 1 });
    });
});

describe("a character runs (Punland schema 1.86)", () => {
    it("exports a character's running move as authored and names schema 1.86", () => {
        const effects = [{ move: "bartender", to: { x: 560, y: 600 }, from: { x: 300, y: 600 }, run: true }];
        const street = {
            id: "street", world: "street", model: "scene/s", label: "STREET", place: { verb: "On", name: "the street" }, hint: "",
            start: { x: 640, y: 600 }, walkable: floor,
            hotspots: [
                { id: "steps", name: "Steps", verb: "Go down", target: { node: "steps" }, walkTo: { x: 640, y: 600 }, interactions: [{ verb: "go", effects }] },
                { id: "bartender", name: "Bartender", verb: "Talk to", target: { entity: "bartender", at: { x: 500, y: 600 } }, walkTo: { x: 560, y: 600 }, interactions: [] },
            ],
        };
        const game = [...playable([]).filter((entry) => entry.kind !== "room"), bartender, e("room", street)];
        const result = exportGame(game, clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const file = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(file("manifest.json").schemaVersion).toBe("1.86");
        expect(file("content/rooms/street.json").hotspots[0].interactions[0].effects).toEqual(effects);
    });
});

describe("dancing and a room lit for a party (Punland schema 1.100)", () => {
    const street = playable([]).find((entry) => entry.kind === "room")!.object as { id: string; hotspots: object[] };
    const version = (room: object, more: Parameters<typeof playable>[0] = []) => {
        const result = exportGame([...playable(more).filter((entry) => entry.kind !== "room"), e("room", { ...street, ...room } as never)], clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const file = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        return { schema: file("manifest.json").schemaVersion, room: file(`content/rooms/${street.id}.json`) };
    };

    it("exports the party lighting and a dancing player as authored, and names schema 1.100", () => {
        const lit = version({ lighting: "party" });
        expect(lit.schema).toBe("1.100");
        expect(lit.room.lighting).toBe("party");
        const onStart = [{ effects: [{ perform: "disco" }, { wait: 1000 }, { perform: null }] }];
        const danced = version({ onStart });
        expect(danced.schema).toBe("1.100");
        expect(danced.room.onStart).toEqual(onStart);
        expect(version({ onStart: [{ effects: [{ perform: "strum" }] }] }).schema).not.toBe("1.100");
    });

    it("takes a dance as a pose, and refuses one the engine doesn't know", () => {
        const posed = (pose: string) =>
            GameObjectEntrySchema.safeParse({ kind: "room", object: { ...street, hotspots: [...street.hotspots, { id: "crow", name: "Crow", verb: "Look at", target: { entity: "crow", at: { x: 1, y: 1 }, pose }, walkTo: { x: 1, y: 1 }, interactions: [] }] } }).success;
        expect(posed("twist")).toBe(true);
        expect(posed("macarena")).toBe(false);
    });
});

describe("a watch for the player running across a room (Punland schema 1.105)", () => {
    const street = playable([]).find((entry) => entry.kind === "room")!.object.id;
    const watch = (when: object) => e("watch", { id: "runner", when: [when], effects: [{ announce: "Zoom!", at: "goals" }] } as never);

    it("exports the condition as authored and names schema 1.105", () => {
        const result = exportGame([...playable([]), watch({ ran: street })], clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const file = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(file("manifest.json").schemaVersion).toBe("1.105");
        expect(JSON.stringify(file("content/watches.json"))).toContain(JSON.stringify({ ran: street }));
    });

    it("lints a room that isn't there", () => {
        expect(JSON.stringify(lintGame([...playable([]), watch({ ran: "nowhere" })]))).toContain("nowhere");
        expect(JSON.stringify(lintGame([...playable([]), watch({ ran: street })]).errors)).not.toContain("runner");
    });
});

describe("a cloud of smoke over hotspots (Punland schema 1.107)", () => {
    const smoking = (on: string[]) => playable([]).map((entry) => {
        if (entry.kind !== "room") return entry;
        const wall = { id: "wall", name: "Wall", verb: "Look at", target: { node: "wall" }, walkTo: entry.object.start, interactions: [{ verb: "look", effects: [{ smoke: on, ms: 900 }] }] };
        return e("room", { ...entry.object, hotspots: [...entry.object.hotspots, wall] });
    });

    it("exports the effect as authored and names schema 1.107", () => {
        const result = exportGame(smoking(["wall"]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const manifest = JSON.parse(String(result.bundle.files.find((f) => f.path === "manifest.json")?.content));
        expect(manifest.schemaVersion).toBe("1.107");
        expect(result.bundle.files.some((f) => f.path.startsWith("content/rooms/") && /"smoke":\s*\[/.test(String(f.content)))).toBe(true);
    });

    it("needs a hotspot, and some time", () => {
        expect(EffectSchema.safeParse({ smoke: ["mural"] }).success).toBe(true);
        expect(EffectSchema.safeParse({ smoke: [] }).success).toBe(false);
        expect(EffectSchema.safeParse({ smoke: ["mural"], ms: 0 }).success).toBe(false);
    });

    it("lints a hotspot the room does not have", () => {
        expect(JSON.stringify(lintGame(smoking(["nowhere"])).errors)).toContain('puts smoke over \\"nowhere\\"');
        expect(JSON.stringify(lintGame(smoking(["wall"])).errors)).not.toContain("puts smoke");
    });
});

describe("characters talking to each other in a room (Punland schema 1.104)", () => {
    const found = playable([]).find((entry) => entry.kind === "room")!.object as { id: string };
    const chatter = { id: "bench", between: ["elvis", "frank"], when: [{ not: { visited: found.id } }], everyMs: 32000, lines: [{ by: "elvis", say: "Cold, Frank?" }, { by: "frank", say: "Always." }] };
    const cast = [e("character", { id: "elvis", name: "Elvis", model: "character/c" }), e("character", { id: "frank", name: "Frank", model: "character/c" })];

    it("exports the chatter as authored and names schema 1.104", () => {
        const result = exportGame([...playable(cast).filter((entry) => entry.kind !== "room"), e("room", { ...found, chatter: [chatter] } as never)], clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const file = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(file("manifest.json").schemaVersion).toBe("1.104");
        expect(file(`content/rooms/${found.id}.json`).chatter).toEqual([chatter]);
    });

    it("refuses one the engine would, and lints a character the game does not have", () => {
        const parsed = (list: object[]) => GameObjectEntrySchema.safeParse({ kind: "room", object: { ...found, chatter: list } }).success;
        expect(parsed([chatter])).toBe(true);
        expect(parsed([chatter, chatter])).toBe(false);
        expect(parsed([{ ...chatter, between: ["elvis"] }])).toBe(false);
        expect(parsed([{ ...chatter, between: ["elvis", "elvis", "frank"] }])).toBe(false);
        expect(parsed([{ ...chatter, lines: [] }])).toBe(false);
        expect(parsed([{ ...chatter, lines: [{ by: "bob", say: "Hi." }] }])).toBe(false);
        expect(parsed([{ ...chatter, everyMs: 10 }])).toBe(false);
        const lint = (characters: typeof cast) => JSON.stringify(lintGame([...playable(characters).filter((entry) => entry.kind !== "room"), e("room", { ...found, chatter: [chatter] } as never)]).errors);
        expect(lint(cast)).not.toContain("chatter");
        expect(lint(cast.slice(1))).toContain("chatter");
    });

    const withChatter = (extra: object) => [...playable(cast).filter((entry) => entry.kind !== "room"), e("room", { ...found, chatter: [{ ...chatter, ...extra }] } as never)];

    it("lints a condition on something the game does not have", () => {
        const game = withChatter({ when: [{ visited: "nowhere" }] });
        expect(lintGame(game).errors.map((f) => f.field)).toContain("chatter[0].when[0].visited");
        // Saving, used-by and renaming go by the reference list, not the engine's validator.
        expect(game.flatMap(referencesOf)).toContainEqual({ kind: "room", id: "nowhere", path: ["chatter", 0, "when", 0, "visited"] });
    });

    it("counts its conditions as reading a flag", () => {
        const flag = e("flag", { id: "cold" });
        const setter = e("watch", { id: "w", when: [{ visited: found.id }], effects: [{ set: "cold", to: true }] });
        const unread = (extra: object) => lintGame([...withChatter(extra), flag, setter]).warnings.filter((w) => w.message.includes("nothing reads it"));
        expect(unread({})).toHaveLength(1);
        expect(unread({ when: [{ flag: "cold" }] })).toEqual([]);
    });

    it("renames a character everywhere it takes part", () => {
        const room = renameInGame(withChatter({}), "character", "elvis", "presley").changed.find((c) => c.after.kind === "room")!.after;
        expect(room.object).toMatchObject({ chatter: [{ between: ["presley", "frank"], lines: [{ by: "presley" }, { by: "frank" }] }] });
        expect(GameObjectEntrySchema.safeParse(room).success).toBe(true);
    });
});

describe("what a conversation is called (Punland schema 1.111)", () => {
    const nodes = [{ id: "hello", type: "line", speaker: "bartender", text: "Hello.", next: null }];
    const scene = (title: string) => e("conversation", { id: "scene", character: "bartender", title, entry: "hello", nodes });

    it("exports the title as authored and names schema 1.111", () => {
        const opening = e("act", { id: "1", name: "One", goals: [{ id: "start", name: "Start", onReach: [{ effects: [{ converse: "scene" }] }] }] });
        const result = exportGame(playable([bartender, scene("The House Band"), opening]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const read = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(read("manifest.json").schemaVersion).toBe("1.111");
        expect(read("content/conversations/scene.json").title).toBe("The House Band");
    });

    it("keeps the version when only a conversation nothing plays has a title", () => {
        const opening = e("act", { id: "1", name: "One", goals: [{ id: "start", name: "Start", onReach: [{ effects: [{ converse: "scene" }] }] }] });
        const played = e("conversation", { id: "scene", character: "bartender", entry: "hello", nodes });
        const unplayed = e("conversation", { id: "unplayed", character: "bartender", title: "Never written", entry: "hello", nodes: [] });
        const version = (entries: GameObjectEntry[]) => {
            const result = exportGame(playable(entries), clean);
            if ("refused" in result) throw new Error(result.refused.join("\n"));
            return JSON.parse(String(result.bundle.files.find((f) => f.path === "manifest.json")?.content)).schemaVersion;
        };
        expect(version([bartender, played, opening, unplayed])).toBe(version([bartender, played, opening]));
    });

    it("refuses a blank title", () => {
        expect(() => scene(" ")).toThrow();
    });
});

describe("a musician's card (Punland schema 1.110)", () => {
    const opening = (character: string) => playable([]).map((entry) => {
        if (entry.kind !== "room") return entry;
        const wall = { id: "wall", name: "Wall", verb: "Look at", target: { node: "wall" }, walkTo: entry.object.start, interactions: [{ verb: "look", effects: [{ recruitCard: character }] }] };
        return e("room", { ...entry.object, hotspots: [...entry.object.hotspots, wall] });
    });
    const elvis = e("character", { id: "elvis", name: "Elvis", model: "character/elvis" });

    it("exports the effect as authored and names schema 1.110", () => {
        const result = exportGame([...opening("elvis"), elvis], clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const manifest = JSON.parse(String(result.bundle.files.find((f) => f.path === "manifest.json")?.content));
        expect(manifest.schemaVersion).toBe("1.110");
        expect(result.bundle.files.some((f) => f.path.startsWith("content/rooms/") && /"recruitCard":\s*"elvis"/.test(String(f.content)))).toBe(true);
    });

    it("lints a card of a character the game does not have", () => {
        expect(JSON.stringify(lintGame(opening("nobody")).errors)).toContain("recruitCard");
        expect(JSON.stringify(lintGame([...opening("elvis"), elvis]).errors)).not.toContain("recruitCard");
    });
});

describe("showArticle effect and Goal.icon", () => {
    it("accepts and exports showArticle and Goal.icon", () => {
        const entries = playable([]).map((entry) => {
            if (entry.kind === "room") {
                const wall = {
                    id: "wall",
                    name: "Wall",
                    verb: "Look at",
                    target: { node: "wall" },
                    walkTo: entry.object.start,
                    interactions: [{ verb: "look", effects: [{ showArticle: true }] }],
                };
                return e("room", { ...entry.object, hotspots: [...entry.object.hotspots, wall] });
            }
            if (entry.kind === "act") {
                return e("act", {
                    ...entry.object,
                    goals: entry.object.goals.map((g, i) => (i === 0 ? { ...g, icon: "star" as const } : g)),
                });
            }
            return entry;
        });
        const result = exportGame(entries, clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        expect(result.bundle.files.some((f) => f.path.startsWith("content/rooms/") && /"showArticle":\s*true/.test(String(f.content)))).toBe(true);
        const acts = JSON.parse(String(result.bundle.files.find((f) => f.path === "content/acts.json")?.content));
        expect(acts.acts[0].goals[0].icon).toBe("star");
    });

    it("rejects invalid showArticle value and unknown Goal.icon", () => {
        const room = playable([]).find((entry) => entry.kind === "room")!.object as { id: string; start: object; hotspots: object[] };
        const badRoom = {
            ...room,
            hotspots: [
                ...room.hotspots,
                { id: "wall", name: "Wall", verb: "Look at", target: { node: "wall" }, walkTo: room.start, interactions: [{ verb: "look", effects: [{ showArticle: false }] }] },
            ],
        };
        expect(GameObjectEntrySchema.safeParse({ kind: "room", object: badRoom }).success).toBe(false);

        const act = playable([]).find((entry) => entry.kind === "act")!.object as { id: string; name: string; goals: { id: string; name: string }[] };
        const badAct = { ...act, goals: [{ ...act.goals[0], icon: "not-an-icon" }] };
        expect(GameObjectEntrySchema.safeParse({ kind: "act", object: badAct }).success).toBe(false);
    });
});

describe("arrangeComplaints effect and Goal.note", () => {
    it("accepts and exports arrangeComplaints and Goal.note", () => {
        const entries = playable([]).map((entry) => {
            if (entry.kind === "room") {
                const board = {
                    id: "board",
                    name: "Board",
                    verb: "Look at",
                    target: { node: "board" },
                    walkTo: entry.object.start,
                    interactions: [{ verb: "look", effects: [{ arrangeComplaints: true }] }],
                };
                return e("room", { ...entry.object, hotspots: [...entry.object.hotspots, board] });
            }
            if (entry.kind === "act") {
                return e("act", {
                    ...entry.object,
                    goals: entry.object.goals.map((g, i) => (i === 0 ? { ...g, note: "get someone into the band?" } : g)),
                });
            }
            return entry;
        });
        const result = exportGame(entries, clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        expect(result.bundle.files.some((f) => f.path.startsWith("content/rooms/") && /"arrangeComplaints":\s*true/.test(String(f.content)))).toBe(true);
        const acts = JSON.parse(String(result.bundle.files.find((f) => f.path === "content/acts.json")?.content));
        expect(acts.acts[0].goals[0].note).toBe("get someone into the band?");
    });

    it("rejects invalid arrangeComplaints value and empty Goal.note", () => {
        const room = playable([]).find((entry) => entry.kind === "room")!.object as { id: string; start: object; hotspots: object[] };
        const badRoom = {
            ...room,
            hotspots: [
                ...room.hotspots,
                { id: "board", name: "Board", verb: "Look at", target: { node: "board" }, walkTo: room.start, interactions: [{ verb: "look", effects: [{ arrangeComplaints: false }] }] },
            ],
        };
        expect(GameObjectEntrySchema.safeParse({ kind: "room", object: badRoom }).success).toBe(false);

        const act = playable([]).find((entry) => entry.kind === "act")!.object as { id: string; name: string; goals: { id: string; name: string }[] };
        const badAct = { ...act, goals: [{ ...act.goals[0], note: "" }] };
        expect(GameObjectEntrySchema.safeParse({ kind: "act", object: badAct }).success).toBe(false);
    });
});

describe("lookout effect (Punland schema 1.113)", () => {
    it("accepts and exports lookout and names schema 1.113", () => {
        const entries = playable([]).map((entry) => {
            if (entry.kind === "room") {
                const lookout = {
                    id: "baa-lookout",
                    name: "Baa-nksy",
                    verb: "Talk to",
                    target: { node: "baa-lookout" },
                    walkTo: entry.object.start,
                    interactions: [{ verb: "talk", effects: [{ lookout: true }] }],
                };
                return e("room", { ...entry.object, hotspots: [...entry.object.hotspots, lookout] });
            }
            return entry;
        });
        const result = exportGame(entries, clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const manifest = JSON.parse(String(result.bundle.files.find((f) => f.path === "manifest.json")?.content));
        expect(manifest.schemaVersion).toBe("1.113");
        expect(result.bundle.files.some((f) => f.path.startsWith("content/rooms/") && /"lookout":\s*true/.test(String(f.content)))).toBe(true);
    });

    it("rejects non-true lookout value", () => {
        const room = playable([]).find((entry) => entry.kind === "room")!.object as { id: string; start: object; hotspots: object[] };
        const badRoom = {
            ...room,
            hotspots: [
                ...room.hotspots,
                { id: "baa-lookout", name: "Baa-nksy", verb: "Talk to", target: { node: "baa-lookout" }, walkTo: room.start, interactions: [{ verb: "talk", effects: [{ lookout: false }] }] },
            ],
        };
        expect(GameObjectEntrySchema.safeParse({ kind: "room", object: badRoom }).success).toBe(false);
    });
});

describe("voices calling from a part of a room (Punland schema 1.102)", () => {
    const found = playable([]).find((entry) => entry.kind === "room")!.object as { id: string; start: object; hotspots: object[] };
    const alley = { id: "alley", name: "Alley", verb: "Look at", target: { node: "alley" }, walkTo: found.start, interactions: [] };
    const street = { ...found, hotspots: [...found.hotspots, alley] };
    const call = { by: "crow", from: alley.id, say: ["Psst!"], every: 12, when: [{ not: { visited: street.id } }] };

    it("exports the calls as authored and names schema 1.102", () => {
        const result = exportGame([...playable([e("character", { id: "crow", name: "Crow", model: "character/c" })]).filter((entry) => entry.kind !== "room"), e("room", { ...street, calls: [call] } as never)], clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const file = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(file("manifest.json").schemaVersion).toBe("1.102");
        expect(file(`content/rooms/${street.id}.json`).calls).toEqual([call]);
    });

    it("refuses a call with no line, and lints one from no hotspot of the room", () => {
        const parsed = (calls: object[]) => GameObjectEntrySchema.safeParse({ kind: "room", object: { ...street, calls } }).success;
        expect(parsed([call])).toBe(true);
        expect(parsed([{ ...call, say: [] }])).toBe(false);
        const lint = (from: string) => lintGame([...playable([]).filter((entry) => entry.kind !== "room"), e("room", { ...street, calls: [{ ...call, from }] } as never)]);
        expect(JSON.stringify(lint("nowhere"))).toContain("is no hotspot of the room");
        expect(JSON.stringify(lint(call.from))).not.toContain("is no hotspot of the room");
    });
});

describe("a character creeping up during a chat (Punland schema 1.108)", () => {
    const found = playable([]).find((entry) => entry.kind === "room")!.object as { id: string; start: object; hotspots: object[] };
    const placed = (id: string, more: object = {}) => ({ id, name: id, verb: "Talk to", target: { entity: id, at: found.start, ...more }, walkTo: found.start, interactions: [] });
    const cast = ["husk", "cop"].map((id) => e("character", { id, name: id, model: "character/c" }));
    const game = (creep: object, husk: object = {}) => [
        ...playable(cast).filter((entry) => entry.kind !== "room"),
        e("room", { ...found, hotspots: [...found.hotspots, placed("husk", husk), placed("cop")], creeps: [creep] } as never),
    ];
    const creep = { by: "husk", upOn: "cop", when: [{ not: { visited: found.id } }] };

    it("exports it as authored and names schema 1.108", () => {
        const result = exportGame(game(creep), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const file = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(file("manifest.json").schemaVersion).toBe("1.108");
        expect(file(`content/rooms/${found.id}.json`).creeps).toEqual([creep]);
    });

    it("lints one that is not of two characters, the creeper standing still", () => {
        const errors = (...of: Parameters<typeof game>) => JSON.stringify(lintGame(game(...of)).errors);
        expect(errors(creep)).not.toContain("creep");
        expect(errors({ ...creep, upOn: "nowhere" })).toContain("is no hotspot of the room");
        expect(errors({ by: "husk", upOn: "husk" })).toContain("can't creep up on itself");
        expect(errors(creep, { pose: "lean" })).toContain("only one who stands still can creep");
        expect(errors(creep, { patrol: { path: [found.start] } })).toContain("only one who stands still can creep");
    });
});

describe("a character walking along with the player (Punland schema 1.112)", () => {
    const found = {
        ...playable([]).find((entry) => entry.kind === "room")!.object,
        start: { x: 0, z: -1 }, walkable: [{ x: -3, z: -2 }, { x: 3, z: -2 }, { x: 3, z: 0 }, { x: -3, z: 0 }],
    } as unknown as { id: string; start: object; hotspots: object[] };
    const game = (follow: object, fox: object = {}) => [
        ...playable([e("character", { id: "fox", name: "Fox", model: "character/c" })]).filter((entry) => entry.kind !== "room"),
        e("room", {
            ...found,
            hotspots: [...found.hotspots, { id: "fox", name: "Fox", verb: "Talk to", target: { entity: "fox", at: found.start, ...fox }, walkTo: found.start, interactions: [] }],
            follows: [follow],
        } as never),
    ];
    const follow = { by: "fox", when: [{ not: { visited: found.id } }] };

    it("exports it as authored and names schema 1.112", () => {
        const result = exportGame(game(follow), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const file = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(file("manifest.json").schemaVersion).toBe("1.112");
        expect(file(`content/rooms/${found.id}.json`).follows).toEqual([follow]);
    });

    it("lints one that is not of a character who stands still", () => {
        const errors = (...of: Parameters<typeof game>) => JSON.stringify(lintGame(game(...of)).errors);
        expect(errors(follow)).not.toContain("follow");
        expect(errors({ by: "nowhere" })).toContain("is no hotspot of the room");
        expect(errors(follow, { pose: "lean" })).toContain("only one who stands still can follow");
        expect(errors(follow, { patrol: { path: [found.start] } })).toContain("only one who stands still can follow");
    });
});

describe("instant photo items (Punland schema 1.98)", () => {
    it("exports an item's photo as authored, names schema 1.98, and refuses a bad one", () => {
        const parsed = (photo: string) => GameObjectEntrySchema.safeParse({ kind: "item", object: { id: "snap", name: "Photo", noUse: "A photo.", photo } }).success;
        expect(parsed("pictures/detectives-office/paw-print.webp")).toBe(true);
        expect(parsed("paw-print.png")).toBe(false);
        const snap = e("item", { id: "snap", name: "Photo: the paw print", noUse: "A photo.", photo: "pictures/detectives-office/paw-print.webp" });
        const result = exportGame([...playable([]), snap], clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const file = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(file("manifest.json").schemaVersion).toBe("1.98");
        expect(file("content/items.json").items.snap.photo).toBe("pictures/detectives-office/paw-print.webp");
    });
});

describe("what a character has on (Punland schema 1.97)", () => {
    it("exports a character's wears as authored, names schema 1.97, and refuses a bad one", () => {
        const wears = [{ item: "key", when: [{ not: { has: "key" } }] }];
        const street = {
            id: "street", world: "street", model: "scene/s", label: "STREET", place: { verb: "On", name: "the street" }, hint: "",
            start: { x: 640, y: 600 }, walkable: floor,
            hotspots: [{ id: "bartender", name: "Bartender", verb: "Talk to", target: { entity: "bartender", at: { x: 500, y: 600 }, wears }, walkTo: { x: 560, y: 600 }, interactions: [] }],
        };
        const parsed = (target: object) => GameObjectEntrySchema.safeParse({ kind: "room", object: { ...street, hotspots: [{ ...street.hotspots[0], target }] } }).success;
        expect(parsed({ entity: "bartender", at: { x: 500, y: 600 }, wears: [{ item: "key" }] })).toBe(true);
        expect(parsed({ entity: "bartender", at: { x: 500, y: 600 }, wears: [] })).toBe(false);
        expect(parsed({ entity: "bartender", at: { x: 500, y: 600 }, wears: [{ item: "key", colour: "gold" }] })).toBe(false);
        const key = e("item", { id: "key", name: "Key", noUse: "A key." });
        const game = [...playable([]).filter((entry) => entry.kind !== "room"), bartender, key, e("room", street)];
        const result = exportGame(game, clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const file = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(file("manifest.json").schemaVersion).toBe("1.97");
        expect(file("content/rooms/street.json").hotspots[0].target.wears).toEqual(wears);
    });
});

describe("a character trigger's offline ask (Punland schema 1.90)", () => {
    it("preserves trigger ask in content/characters.json and names schema 1.90", () => {
        const trigger = {
            id: "ask-for-key",
            condition: "the cat asks for the key",
            ask: "Can I have the key to the cellar?",
            line: "Alright, take it.",
            onFire: [{ effects: [{ reachGoal: "start" }] }],
        };
        const keeper = e("character", {
            id: "bartender",
            name: "Bartender",
            model: "character/c",
            triggers: [trigger],
        });
        const result = exportGame(playable([keeper, conversation("bartender-talk", [improvNode({ outcomes: [] })])]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const file = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(file("manifest.json").schemaVersion).toBe("1.90");
        expect(file("content/characters.json").characters[0].triggers[0]).toEqual(trigger);
        expect(file("characters/bartender.json").triggers[0]).not.toHaveProperty("ask");
    });
});

describe("written chats (Punland schema 1.94)", () => {
    it("exports each character's chats in content/chats.json, not in content/characters.json, and names schema 1.94", () => {
        const chats = [
            { id: "base", opening: "Evening.", topics: [{ ask: "Who are you?", reply: "The law, son." }] },
            { id: "late", when: [{ flag: "late" }], note: "After hours.", opening: "We're shut.", topics: [] },
        ];
        const cop = e("character", { id: "cop", name: "Cop", model: "character/c", chats });
        const result = exportGame(playable([cop, e("flag", { id: "late" })]), clean);
        if ("refused" in result) throw new Error(result.refused.join("\n"));
        const file = (path: string) => JSON.parse(String(result.bundle.files.find((f) => f.path === path)?.content));
        expect(file("manifest.json").schemaVersion).toBe("1.94");
        expect(file("manifest.json").files).toContain("content/chats.json");
        expect(file("content/chats.json")).toEqual({ chats: { cop: chats } });
        expect(file("content/characters.json").characters[0]).not.toHaveProperty("chats");
        // A game without written chats has no chats.json.
        const none = exportGame(playable([]), clean);
        if ("refused" in none) throw new Error(none.refused.join("\n"));
        expect(none.bundle.files.map((f) => f.path)).not.toContain("content/chats.json");
    });

    it("refuses two stages with one id, and an empty question or reply", () => {
        const parsed = (chats: unknown) => GameObjectEntrySchema.safeParse({ kind: "character", object: { id: "cop", name: "Cop", model: "character/c", chats } });
        expect(parsed([{ id: "base", opening: "Hi.", topics: [] }]).success).toBe(true);
        expect(parsed([{ id: "base", opening: "Hi.", topics: [] }, { id: "base", opening: "Hello.", topics: [] }]).success).toBe(false);
        expect(parsed([{ id: "base", opening: "Hi.", topics: [{ ask: " ", reply: "Yes." }] }]).success).toBe(false);
    });
});
