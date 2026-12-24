import { describe, it, expect } from "vitest";
import { exportGame } from "@/lib/game/export";
import { lintGame } from "@/lib/game/lint";
import { improvNode } from "./game-fixtures";
import { GameObjectEntrySchema, type Condition, type GameObjectEntry } from "@/schemas/game-objects";

const e = (kind: string, object: object) => GameObjectEntrySchema.parse({ kind, object }) as GameObjectEntry;
const floor = [{ x: 0, y: 500 }, { x: 1280, y: 500 }, { x: 1280, y: 640 }, { x: 0, y: 640 }];
const roomObject = (id: string, hotspots: object[] = []) => ({
    id, world: "street", model: "scene/s", label: id, place: { verb: "In", name: id }, hint: "", start: { x: 640, y: 600 }, walkable: floor, hotspots,
});
const room = (id: string, hotspots: object[]) => e("room", roomObject(id, hotspots));
const base = [
    e("model", { id: "scene/s", kind: "scene", file: "models/scenes/s.glb", artSpec: { prompt: "", notes: "", referenceImages: [] }, status: "final" }),
    e("model", { id: "character/c", kind: "character", file: "models/characters/c.glb", artSpec: { prompt: "", notes: "", referenceImages: [] }, status: "final" }),
    e("world", { id: "street", name: "Street", start: "street" }),
    e("game", { id: "game", name: "G", start: { room: "street", items: [] }, protagonist: { name: "P", model: "character/c" } }),
];

describe("lintGame", () => {
    // The asset contract's location rule, which the game runs on its registry (Punland domain/modelfile.ts):
    // a model's file is the one its id gives it, or its kind's stand-in while it isn't final.
    it("errs on a model whose file the game would refuse, such as another model's", () => {
        const art = { prompt: "", notes: "", referenceImages: [] };
        const borrowed = e("model", { id: "character/pidge", kind: "character", file: "models/characters/crow.glb", artSpec: art, status: "placeholder" });
        const standIn = e("model", { id: "character/gull", kind: "character", file: "models/characters/placeholder.glb", artSpec: art, status: "placeholder" });
        const own = e("model", { id: "object/amp", kind: "object", file: "models/objects/amp.glb", artSpec: art, status: "final" });
        const { errors } = lintGame([...base, borrowed, standIn, own]);
        const models = errors.filter((f) => f.object.kind === "model");
        expect(models).toEqual([
            expect.objectContaining({
                object: { kind: "model", id: "character/pidge" },
                field: "file",
                message: 'model "character/pidge": the file must be "models/characters/pidge.glb", after the model id, or "models/characters/placeholder.glb" while a placeholder',
            }),
        ]);
    });

    // Punland #412: a stop of a character's rounds holds a prop by id, and never both holds and puts away.
    it("checks the prop a character picks up on its rounds, and refuses a stop that holds and puts away", () => {
        const cop = (stop: object) => ({ id: "cop", name: "Cop", verb: "Talk to", target: { entity: "cop", at: { x: 640, y: 600 }, patrol: { path: [stop] } }, walkTo: { x: 640, y: 600 }, interactions: [] });
        const both = GameObjectEntrySchema.safeParse({ kind: "room", object: roomObject("street", [cop({ at: { x: 600, y: 600 }, hold: "plate", putAway: true })]) });
        expect(both.success).toBe(false);
        expect(both.error?.issues[0]).toMatchObject({ message: "a stop puts away what the character holds, so it can't also hold something" });
        const character = e("character", { id: "cop", name: "Cop", model: "character/c" });
        const { errors } = lintGame([...base, character, room("street", [cop({ at: { x: 600, y: 600 }, hold: "plate" })])]);
        expect(errors.map((f) => f.field)).toContain("hotspots[cop].target.patrol.path[0].hold");
    });

    // Punland schema 1.30: an act's starting conditions give a game started there the state earlier acts leave.
    it("refuses a starting condition that isn't state, and checks the ids of the ones that are", () => {
        const act = (startWith: object[]) => ({ kind: "act", object: { id: "2", name: "Act 2", goals: [{ id: "g2", name: "G" }], startWith } });
        for (const bad of [{ goal: "g2" }, { not: { act: "1" } }, { shown: "g2" }, { world: "street" }]) {
            const parsed = GameObjectEntrySchema.safeParse(act([bad]));
            expect(parsed.success).toBe(false);
            expect(parsed.error?.issues[0].message).toMatch(/^a starting condition can't be "(goal|act|shown|world)"/);
        }
        const { errors } = lintGame([...base, room("street", []), e("act", act([{ flag: "arrived" }, { has: "guitar" }]).object)]);
        expect(errors.map((f) => f.field)).toEqual(expect.arrayContaining(["startWith[0].flag", "startWith[1].has"]));
    });

    // Punland #456: an item's model is an object model, as a prop's is.
    it("errs on an item whose model is not an object model, and on one the game lacks", () => {
        const item = (model: string) => e("item", { id: "flyer", name: "Flyer", noUse: "No.", model });
        expect(lintGame([...base, room("street", []), item("character/c")]).errors).toContainEqual(
            expect.objectContaining({ object: { kind: "item", id: "flyer" }, field: "model", message: 'model "character/c" is a character model, not a object model' }),
        );
        expect(lintGame([...base, room("street", []), item("object/flyer")]).errors).toContainEqual(
            expect.objectContaining({ object: { kind: "item", id: "flyer" }, field: "model", message: 'no model "object/flyer" exists' }),
        );
    });

    // Punland #452: only a character turns to face a point; a face effect names a character.
    it("errs on a prop that faces a point, and on a face effect by no character", () => {
        const lamp = { id: "lamp", verb: "Look at", target: { entity: "lamp", at: { x: 640, y: 600 }, faces: { x: 600, y: 560 } }, walkTo: { x: 640, y: 600 }, interactions: [] };
        const cop = { id: "cop", verb: "Talk to", target: { entity: "cop", at: { x: 640, y: 600 }, faces: "camera" }, walkTo: { x: 640, y: 600 }, interactions: [{ verb: "look", effects: [{ face: "player", by: "ghost" }] }] };
        const objects = [e("object", { id: "lamp", name: "Lamp", model: "character/c" }), e("character", { id: "cop", name: "Cop", model: "character/c" })];
        const { errors } = lintGame([...base, ...objects, room("street", [lamp, cop])]);
        expect(errors).toContainEqual(expect.objectContaining({ field: "hotspots[lamp].target.faces", message: "Room street: Lamp is a prop, so it can't face a point: only a character turns to look" }));
        expect(errors).toContainEqual(expect.objectContaining({ message: 'no character "ghost" exists' }));
        expect(errors.filter((f) => f.field.startsWith("hotspots[cop].target"))).toEqual([]);
    });

    it("refuses a facing point written in other units than the room's floor", () => {
        const cop = { id: "cop", verb: "Talk to", target: { entity: "cop", at: { x: 640, y: 600 }, faces: { x: 0, z: -1 } }, walkTo: { x: 640, y: 600 }, interactions: [] };
        const parsed = GameObjectEntrySchema.safeParse({ kind: "room", object: roomObject("street", [cop]) });
        expect(parsed.success).toBe(false);
        expect(parsed.error?.issues[0].path).toEqual(["object", "hotspots", 0, "target", "faces"]);
    });

    // Punland #443 (schema 1.31): knowledge answers a question or a goal; a goal asked in the author's words wants an answer.
    it("takes a goal as what knowledge answers, and warns of an unanswered asked goal and a question with a goal's id", () => {
        const act = e("act", { id: "1", name: "Act 1", goals: [{ id: "go-crows", name: "Go to The Three Crows", ask: "Where are the musicians?" }, { id: "fix", name: "Fix it", ask: "Who fixes guitars?" }, { id: "quiet", name: "Q", ask: false }] });
        const knows = e("knowledge", { id: "crows-road", answers: ["go-crows", "nowhere"], fact: "Up the road.", line: "Up the road." });
        const clash = e("question", { id: "fix", text: "Who fixes guitars?", opensWhen: [] });
        const { errors, warnings } = lintGame([...base, room("street", []), act, knows, clash]);
        const messages = [...errors, ...warnings].map((f) => `${f.field}: ${f.message}`);
        expect(errors.map((f) => f.field)).toContain("answers[1]");
        expect(errors.find((f) => f.field === "answers[1]")?.message).toMatch(/no question or goal "nowhere" exists/);
        expect(errors.some((f) => f.field === "answers[0]")).toBe(false);
        expect(messages).toContainEqual(expect.stringMatching(/^goals\[1\]\.ask: goal "fix" is asked about \("Who fixes guitars\?"\), but no knowledge item answers it/));
        expect(messages.some((m) => m.includes('goal "go-crows" is asked about'))).toBe(false);
        expect(messages.some((m) => m.includes('goal "quiet"'))).toBe(false);
        expect(messages).toContainEqual(expect.stringMatching(/^id: question "fix" has a goal's id/));
    });

    it("counts a hotspot's present-when as reading its flag", () => {
        const coach = { id: "coach", name: "Coach", verb: "Look at", target: { node: "coach" }, walkTo: { x: 640, y: 600 }, interactions: [], presentWhen: [{ flag: "coach", is: "in" }] };
        const bell = { id: "bell", name: "Bell", verb: "Ring", target: { node: "bell" }, walkTo: { x: 640, y: 600 }, interactions: [{ verb: "look", effects: [{ set: "coach", to: "in" }] }] };
        const { warnings } = lintGame([...base, e("flag", { id: "coach" }), room("street", [coach, bell])]);
        expect(warnings.filter((w) => w.object.id === "coach")).toEqual([]);
    });

    it("errs on a question nobody can answer, and warns on one that never opens and knowledge that answers nothing", () => {
        const characters = [
            e("character", { id: "bartender", name: "Bartender", model: "character/c", knows: ["meet-mayor"] }),
            e("character", { id: "dog", name: "Dog", model: "character/c", doesNotKnow: ["strings"] }),
        ];
        const questions = [
            e("question", { id: "prove-it", text: "How do I prove I live here?", opensWhen: [] }),
            e("question", { id: "where-crows", text: "Where are the musicians?", opensWhen: [] }),
            e("question", { id: "where-string", text: "Where do I get a string?", opensWhen: [] }),
            e("question", { id: "dead-end", text: "Who stole my song?", opensWhen: [] }),
            e("question", { id: "never", text: "What is the meaning of life?" }),
        ];
        const knowledge = [
            // Unique, and a character knows it: answerable.
            e("knowledge", { id: "meet-mayor", answers: ["prove-it"], fact: "Win the Mayor over.", line: "Meet the Mayor." }),
            // Unique, and nobody knows it: a dead end.
            e("knowledge", { id: "crows-at-pub", answers: ["where-crows"], fact: "At the pub.", line: "At the pub." }),
            // Common: anyone but a stranger to it gives it.
            e("knowledge", { id: "strings", answers: ["where-string"], fact: "The shop.", line: "The shop.", common: true }),
            e("knowledge", { id: "nothing", answers: ["never"], fact: "", line: "" }),
            e("knowledge", { id: "loose", answers: [], fact: "F.", line: "L." }),
        ];
        const { errors, warnings } = lintGame([...base, ...characters, ...questions, ...knowledge]);
        const of = (list: { object: { kind: string; id: string }; message: string }[]) =>
            list.filter((f) => f.object.kind === "question" || f.object.kind === "knowledge").map((f) => `${f.object.id}: ${f.message}`);
        expect(of(errors)).toEqual([
            "dead-end: question \"dead-end\" has no answer: no knowledge item answers it, so the player would ask around for good",
            'never: question "never" can\'t be answered: no character knows "nothing", and it isn\'t common knowledge',
            'where-crows: question "where-crows" can\'t be answered: no character knows "crows-at-pub", and it isn\'t common knowledge',
        ]);
        expect(of(warnings)).toEqual([
            'loose: fact "loose" is never learned: no effect learns it, and it answers no question or goal',
            'meet-mayor: knowledge item "meet-mayor" can\'t be asked for: its holder "bartender" is not in a room the player can reach with an improvised conversation',
            'nothing: knowledge item "nothing" has no fact for the AI to tell',
            'nothing: knowledge item "nothing" has no line to say without the AI',
            'never: question "never" never opens: it has no opensWhen, and no ask effect opens it',
        ]);
        // An ask opens it; a known condition names the knowledge.
        const ask = room("street", [{ id: "bell", name: "Bell", verb: "Ring", target: { node: "bell" }, walkTo: { x: 640, y: 600 }, interactions: [{ verb: "look", when: [{ known: "loose" }], effects: [{ ask: "never" }] }] }]);
        const asked = lintGame([...base, ...characters, ...questions, ...knowledge, ask]);
        expect(of(asked.warnings)).not.toContain('never: question "never" never opens: it has no opensWhen, and no ask effect opens it');
        expect(asked.errors.filter((f) => f.object.kind === "room")).toEqual([]);
        // Placed in a room the player reaches, with an improvised conversation: it can be asked for.
        const pub = room("street", [{ id: "bartender", verb: "Talk to", target: { entity: "bartender", at: { x: 640, y: 600 } }, walkTo: { x: 640, y: 600 }, interactions: [] }]);
        const talk = e("conversation", { id: "talk", character: "bartender", entry: "improv", nodes: [improvNode()] });
        const askable = lintGame([...base, ...characters, ...questions, ...knowledge, pub, talk]);
        expect(of(askable.warnings).filter((w) => w.includes("can't be asked for"))).toEqual([]);
        const unknown = room("street", [{ id: "bell", name: "Bell", verb: "Ring", target: { node: "bell" }, walkTo: { x: 640, y: 600 }, interactions: [{ verb: "look", when: [{ known: "x" }], effects: [{ ask: "y" }, { learn: "z" }] }] }]);
        expect(lintGame([...base, unknown]).errors.map((f) => f.message)).toEqual(expect.arrayContaining(['no knowledge "x" exists', 'no question "y" exists', 'no knowledge "z" exists']));
    });

    it("blames an ending on the unreachable act before it", () => {
        const bell = { id: "bell", name: "Bell", verb: "Ring", target: { node: "bell" }, walkTo: { x: 640, y: 600 }, interactions: [{ verb: "look", effects: [{ reachGoal: "done" }] }] };
        const acts = [
            e("act", { id: "1", name: "One", goals: [{ id: "done", name: "Done" }, { id: "never", name: "Never" }], next: [{ act: "2" }] }),
            e("act", { id: "2", name: "Two", goals: [{ id: "two", name: "Two" }], next: [{ act: "end" }] }),
            e("act", { id: "end", name: "End", goals: [{ id: "fin", name: "Fin" }] }),
        ];
        const { errors } = lintGame([...base, ...acts, room("street", [bell])]);
        expect(errors.map((f) => `${f.object.id}: ${f.message}`)).toEqual([
            '1: act "1" can never end: nothing reaches its goal never',
            '2: act "2" can never be reached: act "1" never ends (goal never)',
            'end: ending "end" can never be reached: act "2", which leads to it, is never reached',
        ]);
    });

    it("warns, not errs, on an act nothing is written for yet, and on the acts after it", () => {
        const bell = { id: "bell", name: "Bell", verb: "Ring", target: { node: "bell" }, walkTo: { x: 640, y: 600 }, interactions: [{ verb: "look", effects: [{ reachGoal: "done" }] }] };
        const acts = [
            e("act", { id: "1", name: "One", goals: [{ id: "done", name: "Done" }], next: [{ act: "2" }] }),
            e("act", { id: "2", name: "Two", goals: [{ id: "later", name: "Later" }], next: [{ act: "3" }] }),
            e("act", { id: "3", name: "Three", goals: [{ id: "later-still", name: "Later still" }], next: [{ act: "end" }] }),
            e("act", { id: "end", name: "End", goals: [{ id: "fin", name: "Fin" }] }),
        ];
        const { errors, warnings } = lintGame([...base, ...acts, room("street", [bell])]);
        expect(errors.filter((f) => f.object.kind === "act")).toEqual([]);
        expect(warnings.filter((f) => f.object.kind === "act").map((f) => `${f.object.id}: ${f.message}`)).toEqual([
            '2: act "2" is not written yet: nothing reaches any of its goals',
            '3: act "3" waits for an act that is not written yet',
            'end: ending "end" waits for an act that is not written yet',
        ]);
    });

    it("checks an act's goal tree: unknown goals, hidden goals nothing shows, leaves nothing reaches, a reachGoal at a parent", () => {
        const hidden = (id: string, goals?: object[]) => ({ id, name: id, hidden: true, ...(goals && { goals }) });
        const act = e("act", {
            id: "1",
            name: "One",
            goals: [
                { id: "star", name: "Star", goals: [{ id: "go", name: "Go" }, hidden("play", [hidden("crow-1"), hidden("crow-2"), hidden("crow-3")])] },
                hidden("lost"),
                { id: "show", name: "Show", goals: [{ id: "song", name: "Song" }] },
            ],
        });
        const bell = {
            id: "bell", name: "Bell", verb: "Ring", target: { node: "bell" }, walkTo: { x: 640, y: 600 },
            interactions: [
                { verb: "look", effects: [{ reachGoal: "go" }, { reachGoal: "crow-1" }, { addGoal: "crow-2" }, { reachGoal: "show" }] },
                { verb: "talk", when: [{ shown: "ghost" }, { goal: "ghoul" }], effects: [{ addGoal: "phantom" }, { reachGoal: "spook" }] },
            ],
        };
        const { errors, warnings } = lintGame([...base, act, room("street", [bell])]);
        expect(errors.filter((f) => f.object.kind === "act" || f.message.includes("goal")).map((f) => `${f.object.id} ${f.field}: ${f.message}`)).toEqual([
            '1 goals[0].goals[1].goals[1]: act "1" can never end: nothing reaches its goal crow-2',
            '1 goals[0].goals[1].goals[2].hidden: act "1" can never end: goal crow-3 is hidden and nothing adds or reaches it',
            '1 goals[1].hidden: act "1" can never end: goal lost is hidden and nothing adds or reaches it',
            'street hotspots[bell].interactions[1].effects[0].addGoal: no goal "phantom" exists',
            'street hotspots[bell].interactions[1].effects[1].reachGoal: no goal "spook" exists',
            'street hotspots[bell].interactions[1].when[0].shown: no goal "ghost" exists',
            'street hotspots[bell].interactions[1].when[1].goal: no goal "ghoul" exists',
        ]);
        expect(warnings.filter((f) => f.message.includes("goal")).map((f) => `${f.object.id} ${f.field}: ${f.message}`)).toEqual([
            "street hotspots[bell].interactions[0].effects[3].reachGoal: bell: reaches goal show itself, though it holds goals and is reached once they all are: was this meant for one of them?",
        ]);
    });

    it("counts a parent reached once its last child is, and a hidden goal shown once something adds a goal below it", () => {
        const act = e("act", { id: "1", name: "One", goals: [{ id: "arrive", name: "Arrive" }, { id: "play", name: "Play", hidden: true, goals: [{ id: "crow", name: "Crow", hidden: true }] }] });
        const puzzle = () => e("puzzle", { id: "fame", name: "Fame", requires: [{ shown: "play" }], solvedWhen: { goal: "play" }, grants: [] });
        const bell = (effects: object[]) => ({ id: "bell", name: "Bell", verb: "Ring", target: { node: "bell" }, walkTo: { x: 640, y: 600 }, interactions: [{ verb: "look", effects: [{ reachGoal: "arrive" }, ...effects] }] });
        const problems = (effects: object[]) =>
            lintGame([...base, act, puzzle(), room("street", [bell(effects)])]).errors.map((f) => `${f.object.id}: ${f.message}`);
        expect(problems([{ addGoal: "crow" }, { reachGoal: "crow" }])).toEqual([]);
        expect(problems([{ reachGoal: "crow" }])).toEqual([]);
        expect(problems([{ addGoal: "crow" }])).toEqual([
            '1: act "1" can never end: nothing reaches its goal crow',
            'fame: puzzle "fame" can never be solved: nothing reaches goal play',
        ]);
        expect(problems([])).toEqual([
            '1: act "1" can never end: goal play is hidden and nothing adds or reaches it',
            'fame: puzzle "fame" can never be solved: nothing adds or reaches goal play',
        ]);
    });

    it("counts a hidden goal shown once a goal that opens it is reached", () => {
        const act = (opens?: string[]) =>
            e("act", { id: "1", name: "One", goals: [{ id: "fix", name: "Fix", ...(opens && { opens }) }, { id: "bring", name: "Bring", hidden: true }] });
        const bell = { id: "bell", name: "Bell", verb: "Ring", target: { node: "bell" }, walkTo: { x: 640, y: 600 }, interactions: [{ verb: "look", effects: [{ reachGoal: "fix" }, { reachGoal: "bring" }] }] };
        const quiet = { ...bell, interactions: [{ verb: "look", effects: [{ reachGoal: "fix" }] }] };
        const problems = (a: ReturnType<typeof act>, hotspot: object) => lintGame([...base, a, room("street", [hotspot])]).errors.map((f) => `${f.object.id}: ${f.message}`);
        expect(problems(act(["bring"]), bell)).toEqual([]);
        expect(problems(act(["bring"]), quiet)).toEqual(['1: act "1" can never end: nothing reaches its goal bring']);
        expect(problems(act(), quiet)).toEqual(['1: act "1" can never end: goal bring is hidden and nothing adds or reaches it']);
    });

    it("counts what reaching a goal does: a goal its onReach reaches, and a room it goes to", () => {
        const act = (onReach?: object[]) =>
            e("act", { id: "1", name: "One", goals: [{ id: "fix", name: "Fix", ...(onReach && { onReach }) }, { id: "show", name: "Show", hidden: true }] });
        const bell = { id: "bell", name: "Bell", verb: "Ring", target: { node: "bell" }, walkTo: { x: 640, y: 600 }, interactions: [{ verb: "look", effects: [{ reachGoal: "fix" }] }] };
        const problems = (a: ReturnType<typeof act>) =>
            lintGame([...base, a, room("street", [bell]), room("cellar", [])]).errors.map((f) => `${f.object.id}: ${f.message}`);
        expect(problems(act([{ effects: [{ say: "Downstairs!" }, { goTo: "cellar" }, { reachGoal: "show" }] }]))).toEqual([]);
        expect(problems(act())).toEqual([
            '1: act "1" can never end: goal show is hidden and nothing adds or reaches it',
            'cellar: room "cellar" can never be reached: no exit or effect leads to it from the start',
        ]);
    });

    // #1838: what an act's start does runs once the act begins, like a goal's onReach.
    it("counts what an act's start does: a goal it adds, and a room it goes to", () => {
        const act = (onStart?: object[]) =>
            e("act", { id: "1", name: "One", goals: [{ id: "fix", name: "Fix" }, { id: "show", name: "Show", hidden: true }], ...(onStart && { onStart }) });
        const bell = { id: "bell", name: "Bell", verb: "Ring", target: { node: "bell" }, walkTo: { x: 640, y: 600 }, interactions: [{ verb: "look", effects: [{ reachGoal: "fix" }, { reachGoal: "show" }] }] };
        const problems = (a: ReturnType<typeof act>) =>
            lintGame([...base, a, room("street", [bell]), room("cellar", [])]).errors.map((f) => `${f.object.id}: ${f.message}`);
        expect(problems(act([{ say: "Downstairs!" }, { goTo: "cellar" }]))).toEqual([]);
        expect(problems(act())).toEqual(['cellar: room "cellar" can never be reached: no exit or effect leads to it from the start']);
    });

    it("counts a take as after a goal once something reaches a goal below it", () => {
        const act = e("act", { id: "1", name: "One", goals: [{ id: "arrive", name: "Arrive" }, { id: "p", name: "P", goals: [{ id: "c", name: "C" }, { id: "d", name: "D" }] }] });
        const hotspot = (id: string, interaction: object) => ({ id, name: id, verb: "Use", target: { node: id }, walkTo: { x: 640, y: 600 }, interactions: [interaction] });
        const takes = (when: object[]) => lintGame([...base, e("item", { id: "key", name: "Key", noUse: "No." }), act, room("street", [
            hotspot("booth", { verb: "use", item: "key", effects: [{ reachGoal: "arrive" }, { reachGoal: "c" }] }),
            hotspot("door", { verb: "look", effects: [{ reachGoal: "d" }] }),
            hotspot("gate", { verb: "use", item: "key", when, effects: [{ take: "key" }] }),
        ])]).errors.filter((f) => f.message.includes("takes key"));
        expect(takes([])).toHaveLength(1);
        expect(takes([{ goal: "d" }])).toHaveLength(1);
        expect(takes([{ goal: "p" }])).toEqual([]);
    });

    it("counts a hidden goal shown before a take once something adds or reaches a goal below it", () => {
        const act = e("act", { id: "1", name: "One", goals: [{ id: "arrive", name: "Arrive" }, { id: "h", name: "H", hidden: true, goals: [{ id: "c", name: "C" }] }] });
        const hotspot = (id: string, interaction: object) => ({ id, name: id, verb: "Use", target: { node: id }, walkTo: { x: 640, y: 600 }, interactions: [interaction] });
        const takes = (when: object[]) => lintGame([...base, e("item", { id: "key", name: "Key", noUse: "No." }), act, room("street", [
            hotspot("booth", { verb: "use", item: "key", effects: [{ reachGoal: "arrive" }, { reachGoal: "c" }] }),
            hotspot("gate", { verb: "use", item: "key", when, effects: [{ take: "key" }] }),
        ])]).errors.filter((f) => f.message.includes("takes key"));
        expect(takes([])).toHaveLength(1);
        expect(takes([{ shown: "h" }])).toEqual([]);
    });

    // #1867: lint reasons only about objects the export emits; puzzles are Annie-only planning charts.
    it("does not count a puzzle's grants toward reaching goals, acts, rooms, flags, stats or items", () => {
        const bell = { id: "bell", name: "Bell", verb: "Ring", target: { node: "bell" }, walkTo: { x: 640, y: 600 }, interactions: [{ verb: "look", effects: [{ reachGoal: "done" }, { set: "secret", to: true }] }] };
        const acts = [
            e("act", { id: "1", name: "One", goals: [{ id: "done", name: "Done" }, { id: "by-puzzle", name: "By puzzle" }], next: [{ act: "2" }] }),
            e("act", { id: "2", name: "Two", goals: [{ id: "fin", name: "Fin" }] }),
        ];
        const puzzle = e("puzzle", {
            id: "plan",
            name: "Plan",
            requires: [{ flag: "secret" }, { has: "badge" }],
            solvedWhen: { flag: "secret" },
            grants: [{ reachGoal: "by-puzzle" }, { goTo: "cellar" }, { set: "unlocked", to: true }, { give: "badge" }],
        });
        const second = e("puzzle", { id: "after", name: "After", requires: [{ flag: "unlocked" }], solvedWhen: { flag: "unlocked" }, grants: [] });
        const { errors, warnings } = lintGame([
            ...base,
            e("flag", { id: "secret" }),
            e("flag", { id: "unlocked" }),
            e("item", { id: "badge", name: "Badge", noUse: "No." }),
            ...acts,
            puzzle,
            second,
            room("street", [bell]),
            room("cellar", []),
        ]);
        expect(errors.map((f) => `${f.object.id} ${f.field}: ${f.message}`)).toEqual(
            expect.arrayContaining([
                '1 goals[1]: act "1" can never end: nothing reaches its goal by-puzzle',
                '2 : ending "2" can never be reached: act "1" never ends (goal by-puzzle)',
                'cellar : room "cellar" can never be reached: no exit or effect leads to it from the start',
                'after solvedWhen: puzzle "after" can never be solved: nothing sets flag unlocked',
            ]),
        );
        // Puzzle conditions do not count as reading flags or using items in the exported game.
        expect(warnings.map((f) => `${f.object.id}: ${f.message}`)).toEqual(
            expect.arrayContaining([
                'secret: flag "secret" is set but nothing reads it',
                'badge: item "badge" has no use: nothing needs it and it does nothing',
            ]),
        );
    });

    it("does not count a puzzle's grants as reaching a sole goal, an ending condition, or softlock recovery", () => {
        const bell = (effects: object[]) => ({ id: "bell", name: "Bell", verb: "Ring", target: { node: "bell" }, walkTo: { x: 640, y: 600 }, interactions: [{ verb: "look", effects }] });

        // Sole goal granted only by a puzzle: act is still not written yet (warning, not clean).
        const soleGoal = lintGame([
            ...base,
            e("flag", { id: "f" }),
            e("act", { id: "1", name: "One", goals: [{ id: "only", name: "Only" }], next: [{ act: "end" }] }),
            e("act", { id: "end", name: "End", goals: [{ id: "fin", name: "Fin" }] }),
            e("puzzle", { id: "p", name: "P", requires: [], solvedWhen: { flag: "f" }, grants: [{ reachGoal: "only" }] }),
            room("street", [bell([{ set: "f", to: true }])]),
        ]);
        expect(soleGoal.warnings.filter((f) => f.object.kind === "act").map((f) => `${f.object.id}: ${f.message}`)).toEqual([
            '1: act "1" is not written yet: nothing reaches any of its goals',
            'end: ending "end" waits for an act that is not written yet',
        ]);

        // Transition condition granted only by a puzzle: ending is unreachable (error).
        const gatedEnding = lintGame([
            ...base,
            e("flag", { id: "f" }),
            e("flag", { id: "deal" }),
            e("act", { id: "1", name: "One", goals: [{ id: "done", name: "Done" }], next: [{ act: "ending-a", when: [{ flag: "deal" }] }, { act: "ending-b" }] }),
            e("act", { id: "ending-a", name: "A", goals: [{ id: "fin-a", name: "Fin A" }] }),
            e("act", { id: "ending-b", name: "B", goals: [{ id: "fin-b", name: "Fin B" }] }),
            e("puzzle", { id: "p", name: "P", requires: [], solvedWhen: { flag: "f" }, grants: [{ set: "deal", to: true }] }),
            room("street", [bell([{ reachGoal: "done" }, { set: "f", to: true }])]),
        ]);
        expect(gatedEnding.errors.filter((f) => f.object.kind === "act").map((f) => `${f.object.id}: ${f.message}`)).toEqual([
            'ending-a: ending "ending-a" can never be reached: nothing sets flag deal',
        ]);

        // Softlocks: a puzzle's give does not mask an early take, and a puzzle's take does not cause one.
        const hotspot = (id: string, interaction: object) => ({ id, name: id, verb: "Use", target: { node: id }, walkTo: { x: 640, y: 600 }, interactions: [interaction] });
        const softlock = lintGame([
            ...base,
            e("flag", { id: "f" }),
            e("item", { id: "key", name: "Key", noUse: "No." }),
            e("item", { id: "coin", name: "Coin", noUse: "No." }),
            e("puzzle", { id: "p", name: "P", requires: [], solvedWhen: { flag: "f" }, grants: [{ give: "key" }, { take: "coin" }] }),
            room("street", [
                bell([{ set: "f", to: true }]),
                hotspot("gate", { verb: "use", item: "key", effects: [{ take: "key" }] }),
                hotspot("door", { verb: "use", item: "key", effects: [{ say: "Open." }] }),
                hotspot("slot", { verb: "use", item: "coin", effects: [{ say: "Clink." }] }),
            ]),
        ]);
        expect(softlock.errors.filter((f) => f.message.includes("takes key"))).toHaveLength(1);
        expect(softlock.errors.filter((f) => f.message.includes("takes coin"))).toEqual([]);
    });

    it("points an act's onStart goal warning and move/hide errors at its onStart entries", () => {
        const act = e("act", {
            id: "1",
            name: "One",
            goals: [{ id: "show", name: "Show", goals: [{ id: "song", name: "Song" }] }],
            onStart: [{ reachGoal: "song" }, { reachGoal: "show" }, { move: "ghost", to: { x: 640, y: 600 } }, { hide: "player" }],
        });
        const { errors, warnings } = lintGame([...base, room("street", []), act]);
        expect(warnings.filter((f) => f.object.id === "1" && f.message.includes("reaches goal")).map((f) => f.field)).toEqual(["onStart[1].reachGoal"]);
        expect(errors.filter((f) => f.object.id === "1" && f.field.startsWith("onStart")).map((f) => f.field)).toEqual(["onStart[2].move", "onStart[3]"]);
    });

    it("checks a call-out's button: the bag, the goals or a world of the game", () => {
        const bell = { id: "bell", name: "Bell", verb: "Ring", target: { node: "bell" }, walkTo: { x: 640, y: 600 }, interactions: [{ verb: "look", effects: [
            { announce: "Now you can dream!", at: "dream" }, { announce: "Something new.", at: "bag" }, { announce: "Look up.", at: "goals" }, { announce: "Fly!", at: "sky" },
            // A room is not a button: "pub" is a room of the game, not a world.
            { announce: "In the pub!", at: "pub" },
        ] }] };
        const dream = e("world", { id: "dream", name: "Dream", start: "street" });
        const { errors } = lintGame([...base, dream, room("street", [bell]), room("pub", [])]);
        expect(errors.filter((f) => f.field.includes("effects")).map((f) => f.field)).toEqual([
            "hotspots[bell].interactions[0].effects[3].at",
            "hotspots[bell].interactions[0].effects[4].at",
        ]);
        expect(() => e("room", roomObject("street", [{ ...bell, interactions: [{ verb: "look", effects: [{ announce: " ", at: "bag" }] }] }]))).toThrow(/says something/);
    });

    it("checks zooming: a zoom or dolly zoom needs a zoom out after it, on a hotspot of the room or the protagonist", () => {
        const fame = { id: "fame", name: "Fame", verb: "Look at", target: { node: "fame" }, walkTo: { x: 640, y: 600 }, interactions: [] };
        const street = e("room", { ...roomObject("street", [fame]), onStart: [
            { effects: [{ zoom: "fame" }, { say: "Rocks." }, { zoomOut: true }] },
            { effects: [{ zoom: "fame" }] },
            { effects: [{ zoom: "nowhere" }, { zoomOut: true }] },
            // On the protagonist, and a dolly zoom on their face, which needs a zoom out as a zoom does.
            { effects: [{ zoom: "player" }, { dollyZoom: "player", ms: 3000 }, { expression: "surprised" }, { zoomOut: true }, { expression: "neutral" }] },
            { effects: [{ dollyZoom: "player" }] },
            { effects: [{ dollyZoom: "nowhere" }, { zoomOut: true }] },
            // A pull back to a scene camera, which needs a zoom out too.
            { effects: [{ pullBack: "wide", ms: 8000 }, { wait: 4000 }, { zoomOut: true }] },
            { effects: [{ pullBack: "wide" }] },
        ] });
        const { errors } = lintGame([...base, street]);
        expect(errors.filter((f) => f.message.includes("zoom")).map((f) => `${f.field}: ${f.message}`)).toEqual([
            'onStart[1].effects[0]: street on entering: zooms in with no "zoom out" after it, so the camera would stay in',
            'onStart[2].effects[0].zoom: street on entering: zooms on "nowhere", which is neither a hotspot of room street nor the protagonist',
            'onStart[4].effects[0]: street on entering: zooms in with no "zoom out" after it, so the camera would stay in',
            'onStart[5].effects[0].dollyZoom: street on entering: zooms on "nowhere", which is neither a hotspot of room street nor the protagonist',
            'onStart[7].effects[0]: street on entering: zooms in with no "zoom out" after it, so the camera would stay in',
        ]);
    });

    it("warns about a repeating watch that changes what its own condition reads, and checks a watch's effects and a character's quitting", () => {
        const { errors, warnings } = lintGame([
            ...base,
            e("flag", { id: "angry" }),
            e("stat", { id: "fame", name: "Fame", start: 0 }),
            e("character", { id: "drummer", name: "Drummer", model: "character/c", stays: [{ stat: "fame", atLeast: 3 }], onQuit: [{ goTo: "nowhere" }] }),
            e("watch", { id: "loop", when: [{ not: { stat: "fame", atLeast: 5 } }], effects: [{ changeStat: "fame", by: 1 }, { set: "angry", to: true }], repeat: true }),
            e("watch", { id: "once", when: [{ stat: "fame", atLeast: 5 }], effects: [{ changeStat: "fame", by: -5 }] }),
            e("watch", { id: "lost", when: [{ flag: "angry" }], effects: [{ give: "ghost" }] }),
        ]);
        expect(warnings.filter((f) => f.object.kind === "watch" && f.message.includes("again")).map((f) => `${f.object.id} ${f.field}: ${f.message}`)).toEqual([
            "loop effects[0]: watch loop repeats and changes stat fame, which its own condition reads, so it may fire again and again",
        ]);
        expect(errors.map((f) => `${f.object.id} ${f.field}: ${f.message}`)).toEqual(expect.arrayContaining([
            'drummer onQuit[0].goTo: no room "nowhere" exists',
            'lost effects[0].give: no item "ghost" exists',
        ]));
    });

    it("errs on a rank naming an entry its ranking lacks, and lets an entry be off the chart while no row holds", () => {
        const charts = e("ranking", {
            id: "charts", name: "Charts",
            entries: [
                { id: "paws", name: "Paws", player: true, score: [{ value: 10 }] },
                { id: "dog", name: "Dog", score: [{ when: [{ flag: "fed" }], value: 5 }] },
            ],
        });
        const street = e("room", { ...roomObject("street", []), onStart: [
            { when: [{ rank: "charts", entry: "paws", atMost: 1 }], effects: [{ say: "Top!" }] },
            { when: [{ not: { rank: "charts", entry: "cat", atMost: 3 } }], effects: [{ say: "No cat." }] },
            // #1844: the dog is off the chart until it is fed.
            { effects: [{ set: "fed", to: true }] },
        ] });
        const { errors, warnings } = lintGame([...base, e("flag", { id: "fed" }), charts, street]);
        const findings = (list: { object: { kind: string; id: string }; field: string; message: string }[]) =>
            list.filter((f) => f.message.includes("rank") || f.object.kind === "ranking").map((f) => `${f.object.id} ${f.field}: ${f.message}`);
        expect(findings(errors)).toEqual(['street onStart[1].when[0].not.entry: ranking "charts" has no entry "cat"']);
        expect(findings(warnings)).toEqual([]);
    });

    // #1844: an entry with only conditional rows is off the chart while none holds; never on it is a slip.
    it("warns on a ranking entry that is never on the chart, not on one off it for a while", () => {
        const charts = (score: object[]) => e("ranking", { id: "charts", name: "Charts", entries: [{ id: "paws", name: "Paws", player: true, score: [{ value: 10 }] }, { id: "kurt", name: "Kurt", score }] });
        const warned = (score: object[], extra: GameObjectEntry[] = []) =>
            lintGame([...base, room("street", []), charts(score), ...extra]).warnings.filter((f) => f.object.kind === "ranking").map((f) => `${f.field}: ${f.message}`);
        const kurt = e("character", { id: "kurt", name: "Kurt", model: "character/c" });
        expect(warned([{ when: [{ not: { inBand: "kurt" } }], value: 40 }], [kurt])).toEqual([]);
        expect(warned([{ when: [{ flag: "signed" }], value: 40 }], [e("flag", { id: "signed" })])).toEqual([
            'entries[1].score: entry "kurt" of ranking "charts" is never on the chart: no score row of it can hold (nothing sets flag signed)',
        ]);
    });

    // Punland #515/#516 (schema 1.39, 1.40): seats and doors.
    describe("seats and doors", () => {
        const character = (id: string) => e("character", { id, name: id[0].toUpperCase() + id.slice(1), model: "character/c" });
        const lamp = e("object", { id: "lamp", name: "Lamp", model: "object/lamp" });
        const door = (id: string, extra: object = {}) => ({ id, name: "Door", verb: "Go in", target: { node: id }, walkTo: { x: 640, y: 600 }, door: true, interactions: [], ...extra });
        const placed = (id: string, target: object = {}, extra: object = {}) => ({ id, verb: "Talk to", target: { entity: id, at: { x: 640, y: 600 }, ...target }, walkTo: { x: 640, y: 600 }, interactions: [], ...extra });
        const lint = (rooms: GameObjectEntry[]) => lintGame([...base, character("cop"), character("crow"), lamp, ...rooms]);
        const at = (findings: { field: string; message: string; object: { id: string } }[], room = "street") => findings.filter((f) => f.object.id === room).map((f) => `${f.field}: ${f.message}`);

        it("refuses a seat with a pose other than sit, and a stop that sits and has a clip", () => {
            const posed = GameObjectEntrySchema.safeParse({ kind: "room", object: roomObject("street", [placed("cop", { seat: "stool", pose: "lean" })]) });
            expect(posed.error?.issues[0]).toMatchObject({ message: "is sat on, so not with the pose lean" });
            const stop = GameObjectEntrySchema.safeParse({ kind: "room", object: roomObject("street", [placed("cop", { patrol: { path: [{ at: { x: 600, y: 600 }, seat: "stool", clip: "use" }] } })]) });
            expect(stop.error?.issues[0]).toMatchObject({ message: "a stop where the character sits has no clip of its own" });
            const visit = GameObjectEntrySchema.safeParse({ kind: "room", object: roomObject("street", [placed("cop", { visit: { stayMs: 10 } })]) });
            expect(visit.error?.issues[0]).toMatchObject({ message: "say where it comes in: a floor point (from) or a door (via)" });
        });

        it("errs on a prop on a seat, and warns on two who can sit on one seat at once", () => {
            const lampHotspot = { ...placed("lamp", { seat: "stool" }), id: "lamp-spot" };
            const { errors, warnings } = lint([room("street", [placed("cop", { seat: "stool" }), placed("crow", { seat: "stool" }), lampHotspot])]);
            expect(at(errors)).toContain("hotspots[lamp-spot].target.seat: Room street: Lamp is a prop, so it can't sit on a seat: only a character sits");
            expect(at(warnings)).toContain('hotspots[crow].target.seat: Room street: Cop and Crow both sit on seat "stool" and can be there at once');
            const apart = lint([room("street", [placed("cop", { seat: "stool" }, { presentWhen: [{ flag: "day" }] }), placed("crow", { seat: "stool" }, { presentWhen: [{ not: { flag: "day" } }] })])]);
            expect(at(apart.warnings).filter((w) => w.includes("seat"))).toEqual([]);
        });

        it("lets a prop stand on a place, as a glass left on a table (Punland 1.71)", () => {
            const lampHotspot = { ...placed("lamp", { place: "stool" }), id: "lamp-spot" };
            const { errors } = lint([room("street", [lampHotspot])]);
            expect(at(errors).filter((f) => f.includes("is a prop"))).toEqual([]);
        });

        it("errs on a via that is no door of the room, a goTo through no door, and an enter or exit of no character", () => {
            const street = room("street", [
                door("front"),
                { ...door("sign"), name: "Sign", door: undefined },
                placed("cop", { via: "sign" }),
                placed("crow", { visit: { via: "front" } }, { interactions: [{ verb: "talk", effects: [{ exit: "crow", via: "front" }, { enter: "lamp-spot", via: "sign" }, { goTo: "street", via: "sign" }] }] }),
            ]);
            const { errors } = lint([street]);
            expect(at(errors)).toEqual(expect.arrayContaining([
                'hotspots[cop].target.via: Room street: Cop comes in by "sign", which is not a door hotspot (door: true) of the room',
                'hotspots[crow].interactions[0].effects[1].enter: crow: "lamp-spot" is no hotspot that places a character in room street',
                'hotspots[crow].interactions[0].effects[1].via: crow: "sign" is not a door hotspot (door: true) of room street',
                'hotspots[crow].interactions[0].effects[2].via: crow: "sign" is not a door hotspot (door: true) of room street',
            ]));
            expect(at(errors).filter((f) => f.includes("front"))).toEqual([]);
        });
    });

    // Punland #476: a compose spot may rest its candidate in a pose.
    describe("posed compose spots", () => {
        const composing = (spots: object[]) => ({ ...roomObject("street"), onStart: [{ effects: [{ compose: 1, essentials: ["crow"], spots }] }] });
        const parse = (spots: object[]) => GameObjectEntrySchema.safeParse({ kind: "room", object: composing(spots) });

        it("saves a spot with any of the engine's poses and refuses one it lacks, in its words", () => {
            expect(parse([{ x: 600, y: 600, pose: "sit" }, { x: 700, y: 600, pose: "lean" }]).success).toBe(true);
            const bad = parse([{ x: 600, y: 600, pose: "kneel" }]);
            expect(bad.success).toBe(false);
            expect(JSON.stringify(bad.error?.issues)).toContain('must be one of \\"sit\\", \\"play\\", \\"lean\\"');
        });

        it("still refuses a seated spot written in other units than the floor", () => {
            const mixed = parse([{ x: 1, z: -1, pose: "sit" }]);
            expect(mixed.error?.issues.map((i) => i.path.join("."))).toContain("object.onStart.0.effects.0.spots.0");
        });

        it("lints a game with seated spots clean of spot findings", () => {
            const crow = e("character", { id: "crow", name: "Crow", model: "character/c" });
            const { errors } = lintGame([...base, crow, e("room", composing([{ x: 600, y: 600, pose: "sit" }]))]);
            expect(errors.filter((f) => f.field.includes("spots"))).toEqual([]);
        });
    });

    // Punland #483/#490 (schema 1.36): wearing an item, linted as has is.
    describe("wearing an item", () => {
        const disguise = (extra: object = {}) => e("item", { id: "disguise", name: "Cap and glasses", noUse: "No.", ...extra });
        const settings = (items: string[]) => e("game", { id: "game", name: "G", start: { room: "street", items }, protagonist: { name: "P", model: "character/c" } });
        const world = base.filter((entry) => entry.kind !== "game");
        const lint = (items: string[], onStart: object[], extra: GameObjectEntry[] = []) =>
            lintGame([...world, settings(items), disguise(), ...extra, e("room", { ...roomObject("street", []), onStart })]);
        const at = (findings: { field: string; message: string }[], word: string) => findings.filter((f) => f.message.includes(word)).map((f) => `${f.field}: ${f.message}`);

        it("checks the item a wear, takeOff or wearing names", () => {
            const { errors } = lint(["disguise"], [{ when: [{ wearing: "hat" }], effects: [{ wear: "hat" }, { takeOff: "hat" }] }]);
            expect(errors.map((f) => f.field)).toEqual(expect.arrayContaining(["onStart[0].when[0].wearing", "onStart[0].effects[0].wear", "onStart[0].effects[1].takeOff"]));
        });

        it("lets a carried item be worn and taken off, and counts that as a use", () => {
            const { errors, warnings } = lint(["disguise"], [
                { when: [{ wearing: "disguise" }], effects: [{ takeOff: "disguise" }] },
                { effects: [{ wear: "disguise" }] },
            ]);
            expect(at(errors, "disguise")).toEqual([]);
            expect(at(warnings, "disguise")).toEqual([]);
        });

        it("warns on a wear of an item the player can never get, and on a takeOff nothing puts on", () => {
            const { warnings } = lint([], [{ effects: [{ wear: "disguise" }] }, { effects: [{ say: "Hm." }] }]);
            expect(at(warnings, "puts on")).toEqual(['onStart[0].effects[0].wear: "street on entering" puts on disguise, which the player can never get, so it does nothing']);
            const off = lint(["disguise"], [{ effects: [{ takeOff: "disguise" }] }]).warnings;
            expect(at(off, "takes off")).toEqual(['onStart[0].effects[0].takeOff: "street on entering" takes off disguise, which nothing puts on, so it does nothing']);
        });

        it("reports a wearing condition that can never hold", () => {
            const puzzle = (solvedWhen: Condition) => e("puzzle", { id: "p", name: "P", requires: [], solvedWhen, grants: [] });
            const never = (items: string[], onStart: object[]) =>
                lint(items, onStart, [puzzle({ wearing: "disguise" })]).errors.filter((f) => f.object.kind === "puzzle").map((f) => f.message);
            expect(never([], [])).toEqual(['puzzle "p" can never be solved: the player can never get disguise']);
            expect(never(["disguise"], [])).toEqual(['puzzle "p" can never be solved: nothing puts on disguise']);
            expect(never(["disguise"], [{ effects: [{ wear: "disguise" }] }])).toEqual([]);
        });

        it("errs on a take that can run before a wearing condition needs the item", () => {
            const { errors } = lint(["disguise"], [
                { when: [{ wearing: "disguise" }], effects: [{ say: "Nice hat." }] },
                { effects: [{ wear: "disguise" }, { take: "disguise" }] },
            ]);
            expect(at(errors, "takes disguise")).toHaveLength(1);
        });
    });

    it("reads a character's quitting as running once its stay condition fails, not while it holds", () => {
        // The drummer quits once the band is not booked: that is not after the rule that books it, so it can take the sticks first.
        const drummer = e("character", { id: "drummer", name: "Drummer", model: "character/c", stays: [{ flag: "booked" }], onQuit: [{ take: "sticks" }] });
        const street = e("room", { ...roomObject("street", []), onStart: [{ when: [{ has: "sticks" }], effects: [{ set: "booked", to: true }] }] });
        const { errors } = lintGame([...base, e("flag", { id: "booked" }), e("item", { id: "sticks", name: "Sticks", noUse: "No." }), drummer, street]);
        expect(errors.filter((f) => f.message.includes("takes sticks")).map((f) => `${f.field}: ${f.message}`)).toEqual([
            'onQuit[0].take: "drummer quitting" takes sticks, and can run before "street on entering" needs it',
        ]);
    });

    it("errs on a join on an instrument the character does not play, and warns about an instrument nobody plays", () => {
        const kurt = e("character", { id: "kurt", name: "Kurt", model: "character/c", plays: [{ instrument: "guitar", skill: 4 }] });
        const street = e("room", { ...roomObject("street", []), onStart: [
            { effects: [{ join: "kurt", as: "guitar" }] },
            { effects: [{ join: "kurt", as: "drums" }, { leave: "kurt" }] },
        ] });
        const { errors, warnings } = lintGame([...base, e("instrument", { id: "guitar", name: "Guitar" }), e("instrument", { id: "drums", name: "Drums" }), kurt, street]);
        expect(errors.filter((f) => f.message.includes("band")).map((f) => `${f.object.id} ${f.field}: ${f.message}`)).toEqual([
            'street onStart[1].effects[0].as: character "kurt" joins the band as "drums", which they do not play',
        ]);
        expect(warnings.filter((f) => f.object.kind === "instrument").map((f) => f.message)).toEqual(['instrument "drums": no character plays it']);
    });

    it("warns about a board size with no board, and errs on a board naming an unknown ranking", () => {
        const charts = e("ranking", { id: "charts", name: "Charts", entries: [{ id: "paws", name: "Paws", player: true, score: [{ value: 1 }] }] });
        const spot = (id: string, extra: object) => ({ id, name: id, verb: "Look at", target: { node: id }, walkTo: { x: 640, y: 600 }, interactions: [], ...extra });
        const street = room("street", [spot("chart", { board: "charts", size: 5, interactions: [{ verb: "look", effects: [{ showRanking: "charts" }] }] }), spot("poster", { size: 3 }), spot("wall", { board: "top40" })]);
        const { errors, warnings } = lintGame([...base, charts, street]);
        expect(warnings.filter((f) => f.message.includes("board")).map((f) => `${f.field}: ${f.message}`)).toEqual([
            "hotspots[poster].size: hotspot poster says how many places its board shows, but shows no ranking",
        ]);
        expect(errors.filter((f) => f.message.includes("top40")).map((f) => f.field)).toEqual(["hotspots[wall].board"]);
        // A board or a showRanking effect is not a rank condition: it has no entry (#1840).
        expect(errors.filter((f) => f.message.includes("has no entry"))).toEqual([]);
    });

    // #1840: a board and a showRanking name a ranking with no entry: only a rank condition's entry is checked.
    it("does not check an entry on a board hotspot or a showRanking, only on a rank condition", () => {
        const charts = e("ranking", { id: "charts", name: "Charts", entries: [{ id: "paws", name: "Paws", player: true, score: [{ value: 1 }] }] });
        const spot = (id: string, extra: object) => ({ id, name: id, verb: "Look at", target: { node: id }, walkTo: { x: 640, y: 600 }, interactions: [], ...extra });
        const street = e("room", {
            ...roomObject("street", [spot("charts-board", { board: "charts", interactions: [{ verb: "look", effects: [{ say: "The charts." }] }] })]),
            onStart: [{ when: [{ rank: "charts", entry: "paws", atMost: 1 }], effects: [{ showRanking: "charts" }] }],
        });
        expect(lintGame([...base, charts, street]).errors.filter((f) => f.message.includes("has no entry"))).toEqual([]);
    });

    it("warns about a fade out with no fade in after it", () => {
        const street = e("room", { ...roomObject("street", []), onStart: [
            { effects: [{ fade: "out" }, { goTo: "street" }, { fade: "in", ms: 1200, colour: "white" }] },
            { effects: [{ fade: "out", colour: "white" }, { say: "Later." }] },
            { effects: [{ fade: "out" }, { fade: "in" }, { fade: "out", ms: 300 }] },
        ] });
        const { errors, warnings } = lintGame([...base, street]);
        expect(errors.filter((f) => f.message.includes("fade"))).toEqual([]);
        expect(warnings.filter((f) => f.message.includes("fade")).map((f) => `${f.field}: ${f.message}`)).toEqual([
            'onStart[1].effects[0]: street on entering: fades out with no "fade in" after it, so the screen would stay dark',
            'onStart[2].effects[2]: street on entering: fades out with no "fade in" after it, so the screen would stay dark',
        ]);
        expect(() => e("room", { ...roomObject("street", []), onStart: [{ effects: [{ fade: "out", ms: 0 }] }] })).toThrow(/more than 0 ms/);
        expect(() => e("room", { ...roomObject("street", []), onStart: [{ effects: [{ fade: "out", colour: "red" }] }] })).toThrow();
    });

    it("checks hiding the player: a hide needs a show after it, which lands on the floor", () => {
        const street = e("room", { ...roomObject("street", []), onStart: [
            { effects: [{ hide: "player" }, { say: "..." }, { show: "player", at: { x: 640, y: 600 } }] },
            { effects: [{ hide: "player" }, { show: "player", at: { x: 640, y: 100 } }] },
            { effects: [{ show: "player" }, { hide: "player" }] },
        ] });
        const { errors } = lintGame([...base, street]);
        expect(errors.filter((f) => f.message.includes("player")).map((f) => `${f.field}: ${f.message}`)).toEqual([
            "onStart[1].effects[1].at: street on entering: the player cannot appear at (640, 100): it is off room street's floor",
            'onStart[2].effects[1]: street on entering: hides the player with no "show" after it, so the player would be left out of the scene',
        ]);
    });

    it("warns, without blocking export, on a placed character or object standing off its room's walkable floor, by the entity's name", () => {
        const coach = { id: "coach", verb: "Look at", target: { entity: "c", at: { x: -350, y: 541 } }, walkTo: { x: 640, y: 600 }, interactions: [] };
        const { errors, warnings } = lintGame([...base, e("character", { id: "c", name: "Coach", model: "character/c" }), e("room", roomObject("street", [coach]))]);
        expect(errors.filter((f) => f.message.includes("walkable floor"))).toEqual([]);
        expect(warnings.filter((f) => f.message.includes("walkable floor")).map((f) => `${f.field}: ${f.message}`)).toEqual([
            'hotspots[coach].target.at: Room street: Coach stands at (-350, 541), off the room\'s walkable floor: fine behind a counter, if it is on the room\'s 3D floor; to start it off-screen, give its first move a "from" point instead',
        ]);
    });

    it("warns when two hotspots in one room are called the same, and not when a shared entity's hotspots have names of their own (#1738)", () => {
        const pin = (id: string, x: number, name?: string) => ({ id, ...(name && { name }), verb: "Go to", target: { entity: "map-pin", at: { x, y: 600 } }, walkTo: { x, y: 600 }, interactions: [] });
        const pinObject = e("object", { id: "map-pin", name: "Map pin", model: "character/c" });
        const sameName = (room: GameObjectEntry) =>
            lintGame([...base, pinObject, room]).warnings.filter((f) => f.message.includes("both called")).map((f) => `${f.field}: ${f.message}`);

        expect(sameName(e("room", roomObject("street", [pin("coach-station", 100), pin("pub", 300), pin("high-street", 500, "Map pin")])))).toEqual([
            'hotspots[high-street].name: Room street: hotspots coach-station and high-street are both called "Map pin", so the player can\'t tell them apart: give one a name of its own',
            'hotspots[pub].name: Room street: hotspots coach-station and pub are both called "Map pin", so the player can\'t tell them apart: give one a name of its own',
        ]);
        expect(sameName(e("room", roomObject("street", [
            pin("coach-station", 100, "Coach station"), pin("pub", 300, "The Three Crows"), pin("high-street", 500, "High Street"), pin("mayor", 700, "Mayor's office"),
        ])))).toEqual([]);
        const door = (id: string, is: string) => ({ id, name: "Door", verb: "Open", target: { node: id }, walkTo: { x: 640, y: 600 }, interactions: [], presentWhen: [{ flag: "door", is }] });
        expect(sameName(e("room", roomObject("street", [door("door-shut", "shut"), door("door-open", "open")])))).toEqual([]);
        const stand = (id: string, presentWhen: Condition[]) => ({ id, name: "Map stand", verb: "Look at", target: { node: id }, walkTo: { x: 640, y: 600 }, interactions: [], presentWhen });
        expect(sameName(e("room", roomObject("street", [stand("stand", [{ not: { pickedUp: "map" } }]), stand("stand-taken", [{ pickedUp: "map" }])])))).toEqual([]);
        expect(sameName(e("room", roomObject("street", [stand("stand", [{ flag: "night" }]), stand("stand-lit", [{ pickedUp: "map" }])])))).toEqual([
            'hotspots[stand-lit].name: Room street: hotspots stand and stand-lit are both called "Map stand", so the player can\'t tell them apart: give one a name of its own',
        ]);
    });

    it("checks moves: an unknown mover errs, the player stays on the floor, an object may leave the frame", () => {
        const coach = { id: "coach", verb: "Look at", target: { entity: "c", at: { x: 300, y: 541 } }, walkTo: { x: 640, y: 600 }, interactions: [] };
        const street = e("room", { ...roomObject("street", [coach]), onStart: [{ effects: [
            { move: "coach", from: { x: -400, y: 541 }, to: { x: 300, y: 541 } },
            { move: "coach", to: { x: 1700, y: 541 } },
            { move: "player", to: { x: 640, y: 600 } },
            { move: "player", to: { x: 640, y: 100 } },
            { move: "bus", to: { x: 0, y: 0 } },
        ] }] });
        const { errors } = lintGame([...base, e("character", { id: "c", name: "C", model: "character/c" }), street]);
        expect(errors.filter((f) => f.message.includes("move") || f.message.includes("player cannot")).map((f) => `${f.field}: ${f.message}`)).toEqual([
            "onStart[0].effects[3].to: street on entering: the player cannot move to (640, 100): it is off room street's floor",
            'onStart[0].effects[4].move: street on entering: move names "bus", which is no character or object placed in a room (nor "player")',
        ]);
    });

    it("checks the conditions of what a character knows now and of its must-say lines", () => {
        const node = improvNode({
            brief: [{ text: "The guitar works now.", when: [{ goal: "working-guitar" }] }],
            mustSay: [{ text: "Play me something.", when: [{ not: { flag: "tuned" } }] }],
        });
        const talk = e("conversation", { id: "talk", character: "c", entry: "improv", nodes: [node] });
        const { errors } = lintGame([...base, room("street", []), e("character", { id: "c", name: "C", model: "character/c" }), talk]);
        expect(errors.filter((f) => f.object.kind === "conversation").map((f) => `${f.field}: ${f.message}`)).toEqual([
            'nodes[improv].brief[0].when[0].goal: no goal "working-guitar" exists',
            'nodes[improv].mustSay[0].when[0].not.flag: no flag "tuned" exists',
        ]);
    });

    it("counts what a character knows now and its must-say lines as reading their flags and items", () => {
        const bell = { id: "bell", name: "Bell", verb: "Ring", target: { node: "bell" }, walkTo: { x: 640, y: 600 }, interactions: [{ verb: "look", effects: [{ set: "tuned", to: "yes" }, { set: "strung", to: "yes" }] }] };
        const node = improvNode({
            brief: [{ text: "The guitar is tuned.", when: [{ flag: "tuned", is: "yes" }] }],
            mustSay: [{ text: "Show me that map.", when: [{ has: "map" }, { not: { flag: "strung", is: "yes" } }] }],
        });
        const talk = e("conversation", { id: "talk", character: "c", entry: "improv", nodes: [node] });
        const { warnings } = lintGame([
            ...base, e("flag", { id: "tuned" }), e("flag", { id: "strung" }), e("item", { id: "map", name: "Map", noUse: "No." }),
            room("street", [bell]), e("character", { id: "c", name: "C", model: "character/c" }), talk,
        ]);
        expect(warnings.filter((f) => ["tuned", "strung", "map"].includes(f.object.id))).toEqual([]);
    });

    it("warns of a blank line in what a character knows now or must say", () => {
        const node = improvNode({ brief: [{ text: "Known." }, { text: " " }], mustSay: [{ text: "" }] });
        const talk = e("conversation", { id: "talk", character: "c", entry: "improv", nodes: [node] });
        const { warnings } = lintGame([...base, room("street", []), e("character", { id: "c", name: "C", model: "character/c" }), talk]);
        expect(warnings.filter((f) => f.message.includes("blank")).map((f) => `${f.field}: ${f.message}`)).toEqual([
            'nodes[improv].brief[1].text: improv node "improv" has a blank line in what they know now',
            'nodes[improv].mustSay[0].text: improv node "improv" has a blank must-say line',
        ]);
    });

    it("reports ids the engine cannot find a file by, naming the fix", () => {
        const named = (name: string) => e("game", { id: "game", name, start: { room: "street", items: [] }, protagonist: { name: "P", model: "character/c" } });
        const others = base.filter((entry) => entry.kind !== "game");
        const idErrors = (entries: GameObjectEntry[]) =>
            lintGame([...others, room("street", []), ...entries]).errors.filter((f) => f.message.includes("engine") || f.message.includes("bundle")).map((f) => `${f.object.kind} ${f.object.id} ${f.field}: ${f.message}`);
        const talker = (id: string) => [
            e("character", { id, name: id, model: "character/c" }),
            e("conversation", { id: `${id}-talk`, character: id, entry: "improv", nodes: [improvNode()] }),
        ];

        expect(idErrors([named("Café Ünd Bar!"), e("room", roomObject("Main Street"))])).toEqual([]);
        expect(idErrors([named("???")])).toEqual(['game game name: the game\'s name "???" needs a letter or a digit: the engine names the game after it']);
        const long = "One Two Three Four Five Six Seven Eight Nine";
        expect(idErrors([named(long)])).toEqual([
            `game game name: the game's name "${long}" is too long: the engine names the game "one-two-three-four-five-six-seven-eight-nine", 44 characters, and takes at most 40`,
        ]);
        const bad = ["..", ".", "a/b", "a\\b", "back#2", "why?", "100%", "back\tforth", "two\nlines", "two\rlines"];
        expect(idErrors([named("G"), ...bad.map((id) => e("room", roomObject(id)))]).sort()).toEqual(
            bad.map((id) => `room ${id} : the id of room "${id}" names its file in the bundle, so it cannot hold / \\ # ? %, a tab or a line break, or be . or ..`).sort(),
        );
        expect(idErrors([named("A Game Whose Name Is Long"), ...talker("Bartender"), ...talker("the-longest-bartender")])).toEqual([
            'character Bartender : character "Bartender" has an improvised conversation, and the engine reads a character\'s sheet only for an id of lowercase letters, digits and dashes',
            'character the-longest-bartender : the engine saves the conversation with character "the-longest-bartender" as "a-game-whose-name-is-long/the-longest-bartender", 47 characters, and takes at most 40: shorten the game\'s name or the character\'s id',
        ]);
        expect(idErrors([named("G"), e("character", { id: "Bartender", name: "B", model: "character/c" })])).toEqual([]);
    });
});

describe("the highest of several stats", () => {
    const puzzle = (solvedWhen: object) => GameObjectEntrySchema.safeParse({ kind: "puzzle", object: { id: "p", name: "P", requires: [], solvedWhen, grants: [] } });

    it("needs the stat among at least two distinct stats", () => {
        expect(puzzle({ highest: "looks", among: ["music", "looks"] }).success).toBe(true);
        expect(puzzle({ highest: "looks", among: ["music", "lyrics"] }).success).toBe(false);
        expect(puzzle({ highest: "looks", among: ["looks"] }).success).toBe(false);
        expect(puzzle({ highest: "looks", among: ["looks", "music", "looks"] }).success).toBe(false);
    });

    it("errs on a stat among them that does not exist", () => {
        const { errors } = lintGame([
            ...base,
            e("stat", { id: "looks", name: "Looks", start: 0 }),
            e("puzzle", { id: "p", name: "P", requires: [], solvedWhen: { highest: "looks", among: ["looks", "music"] }, grants: [] }),
        ]);
        expect(errors.map((f) => `${f.object.id} ${f.field}: ${f.message}`)).toContain('p solvedWhen.among[1]: no stat "music" exists');
    });
});

describe("a stat compared with another stat", () => {
    const sign = (when: Condition[]) => ({
        id: "sign", name: "Sign", verb: "Look at", target: { node: "sign" }, walkTo: { x: 640, y: 600 }, interactions: [{ verb: "look", when, effects: [] }],
    });

    it("accepts a number or another stat with an optional offset, and nothing else", () => {
        const parse = (atLeast: unknown) => GameObjectEntrySchema.safeParse({ kind: "puzzle", object: { id: "p", name: "P", requires: [], solvedWhen: { stat: "paws", atLeast }, grants: [] } }).success;
        expect(parse(10)).toBe(true);
        expect(parse({ stat: "dog" })).toBe(true);
        expect(parse({ stat: "dog", plus: 1 })).toBe(true);
        expect(parse({ stat: "dog", minus: 1 })).toBe(false);
        expect(parse("dog")).toBe(false);
    });

    it("errs on a comparison with a stat that does not exist", () => {
        const { errors } = lintGame([...base, e("stat", { id: "paws", name: "Paws", start: 0 }), room("street", [sign([{ stat: "paws", atLeast: { stat: "dog", plus: 1 } }])])]);
        expect(errors.map((f) => `${f.field}: ${f.message}`)).toContainEqual(expect.stringMatching(/when\[0\]\.atLeast\.stat: no stat "dog" exists$/));
    });
});

describe("computed stats", () => {
    const stat = (id: string, rest: object) => e("stat", { id, name: id, ...rest });
    const sign = (effects: object[], when?: object[]) => ({
        id: "sign", name: "Sign", verb: "Look at", target: { node: "sign" }, walkTo: { x: 640, y: 600 }, interactions: [{ verb: "look", ...(when && { when }), effects }],
    });

    it("refuses a computed stat with a start, a plain stat without one, and a sum that names the stat itself", () => {
        const parse = (object: object) => GameObjectEntrySchema.safeParse({ kind: "stat", object });
        expect(parse({ id: "total", name: "Total", sumOf: ["looks"] }).success).toBe(true);
        expect(parse({ id: "total", name: "Total", start: 0, sumOf: ["looks"] }).success).toBe(false);
        expect(parse({ id: "looks", name: "Looks" }).success).toBe(false);
        expect(parse({ id: "total", name: "Total", sumOf: ["total"] }).success).toBe(false);
    });

    it("errs on an effect that changes a computed stat, on a sum that adds itself up, and on an unknown part", () => {
        const { errors } = lintGame([
            ...base,
            stat("looks", { start: 0 }),
            stat("total", { sumOf: ["looks", "bonus"] }),
            stat("bonus", { sumOf: ["total"] }),
            stat("odd", { sumOf: ["nope"] }),
            room("street", [sign([{ changeStat: "total", by: 5 }, { changeStat: "looks", by: 5 }])]),
        ]);
        const messages = errors.filter((f) => f.object.kind === "stat" || f.message.includes("total")).map((f) => `${f.object.id} ${f.field}: ${f.message}`);
        expect(messages).toEqual(expect.arrayContaining([
            expect.stringMatching(/^street hotspots\[sign\].*changeStat: .*stat total is the sum of looks, bonus, so only they can change it$/),
            "total sumOf: stat total adds itself up: total → bonus → total",
            "bonus sumOf: stat bonus adds itself up: bonus → total → bonus",
            'odd sumOf[0]: no stat "nope" exists',
        ]));
    });

    it("works out what a condition on a total can reach from its parts", () => {
        const game = (need: number) => lintGame([
            ...base,
            stat("looks", { start: 2 }),
            stat("lyrics", { start: 0 }),
            stat("total", { sumOf: ["looks", "lyrics"] }),
            room("street", [sign([{ changeStat: "looks", by: 3 }, { changeStat: "lyrics", by: 4 }])]),
            e("puzzle", { id: "chart", name: "Top the chart", requires: [], solvedWhen: { stat: "total", atLeast: need }, grants: [] }),
        ]);
        const about = (r: ReturnType<typeof lintGame>) => [...r.errors, ...r.warnings].filter((f) => f.message.includes("total can reach"));
        expect(about(game(9))).toEqual([]);
        expect(about(game(10)).map((f) => f.message)).toEqual([expect.stringContaining("total can reach at most 9, not 10")]);
    });
});

// Punland #588 (schema 1.45): room props, patrol putDown/pickUp/propState, and propState effect.
describe("props on places and prop states (schema 1.45)", () => {
    const parseRoom = (overrides: object) => GameObjectEntrySchema.safeParse({ kind: "room", object: { ...roomObject("street", []), ...overrides } });
    const copWithStop = (stop: object) => ({
        id: "cop", name: "Cop", verb: "Talk to",
        target: { entity: "cop", at: { x: 640, y: 600 }, patrol: { path: [stop] } },
        walkTo: { x: 640, y: 600 }, interactions: [],
    });

    it("refuses duplicate room prop places, unpaired becomes/afterMs, non-positive afterMs, conflicting patrol stops and malformed ids", () => {
        expect(parseRoom({ props: [{ object: "pint", at: "hatch" }, { object: "pint", at: "hatch" }] }).success).toBe(false);
        expect(parseRoom({ props: [{ object: "pint", at: "hatch", becomes: "empty" }] }).success).toBe(false);
        expect(parseRoom({ props: [{ object: "pint", at: "hatch", afterMs: 1000 }] }).success).toBe(false);
        expect(parseRoom({ props: [{ object: "pint", at: "hatch", becomes: "empty", afterMs: 0 }] }).success).toBe(false);
        expect(parseRoom({ props: [{ object: "pint", at: "table 1" }] }).success).toBe(false);
        expect(parseRoom({ props: [{ object: "pint", at: "hatch", state: "all gone" }] }).success).toBe(false);
        expect(parseRoom({ hotspots: [copWithStop({ at: { x: 600, y: 600 }, hold: "pint", putDown: { object: "pint", at: "table-1" } })] }).success).toBe(false);
        expect(parseRoom({ hotspots: [copWithStop({ at: { x: 600, y: 600 }, pickUp: "hatch", putDown: { object: "pint", at: "table-1" } })] }).success).toBe(false);
        expect(parseRoom({ hotspots: [copWithStop({ at: { x: 600, y: 600 }, putAway: true, pickUp: "hatch" })] }).success).toBe(false);
        expect(parseRoom({ onStart: [{ effects: [{ propState: "all gone", at: "table-1" }] }] }).success).toBe(false);
    });

    it("errs on missing prop objects in room props and patrol putDown, and warns on unplaced places in pickUp/propState", () => {
        const character = e("character", { id: "cop", name: "Cop", model: "character/c" });
        const pint = e("object", { id: "pint", name: "Pint", model: "object/pint" });
        const pintModel = e("model", { id: "object/pint", kind: "object", file: "models/objects/pint.glb", artSpec: { prompt: "", notes: "", referenceImages: [] }, status: "final" });
        const badRoom = e("room", {
            ...roomObject("street", [
                copWithStop({ at: { x: 600, y: 600 }, putDown: { object: "ghost-plate", at: "table-1", state: "full", becomes: "empty", afterMs: 10000 } }),
                {
                    ...copWithStop({ at: { x: 620, y: 600 }, pickUp: "nowhere", propState: { state: "half", at: "missing-table" } }),
                    id: "waiter",
                },
            ]),
            props: [{ object: "missing-mug", at: "hatch" }, { object: "pint", at: "bar-1" }],
            onStart: [{ effects: [{ propState: "empty", at: "unknown-place" }, { propState: "empty", at: "table-1" }] }],
        });
        const { errors, warnings } = lintGame([...base, character, pint, pintModel, badRoom]);
        expect(errors.map((f) => `${f.field}: ${f.message}`)).toEqual(
            expect.arrayContaining([
                'props[0].object: no object "missing-mug" exists',
                'hotspots[cop].target.patrol.path[0].putDown.object: no object "ghost-plate" exists',
            ]),
        );
        expect(warnings.map((f) => f.field)).toEqual(
            expect.arrayContaining([
                "hotspots[waiter].target.patrol.path[0].pickUp",
                "hotspots[waiter].target.patrol.path[0].propState.at",
                "onStart[0].effects[0].at",
            ]),
        );
        expect(warnings.map((f) => f.field)).not.toContain("onStart[0].effects[1].at");
    });
});

// Punland #591 (schema 1.46): gate awareness (notYet) on character triggers.
describe("trigger gate awareness: notYet (schema 1.46)", () => {
    it("checks notYet condition references, errs on empty text, warns on digits, and counts flags as read", () => {
        const bell = { id: "bell", name: "Bell", verb: "Ring", target: { node: "bell" }, walkTo: { x: 640, y: 600 }, interactions: [{ verb: "look", effects: [{ set: "vouched", to: true }] }] };
        const character = e("character", {
            id: "bartender",
            name: "Bartender",
            model: "character/c",
            triggers: [
                {
                    id: "join",
                    condition: "you to join the band",
                    when: [{ flag: "vouched" }],
                    notYet: [
                        { when: [{ not: { flag: "vouched" } }], text: "Nobody has vouched for him yet." },
                        { when: [{ has: "no-item" }], text: "   " },
                        { text: "Come back with 400 fans." },
                    ],
                    onFire: [{ effects: [{ set: "vouched", to: true }] }],
                },
            ],
        });
        const { errors, warnings } = lintGame([...base, e("flag", { id: "vouched" }), character, room("street", [bell])]);
        expect(errors.map((f) => `${f.field}: ${f.message}`)).toEqual(
            expect.arrayContaining([
                'triggers[0].notYet[1].when[0].has: no item "no-item" exists',
                'triggers[0].notYet[1].text: trigger "join": notYet text is empty',
            ]),
        );
        expect(warnings.map((f) => `${f.field}: ${f.message}`)).toContain(
            "triggers[0].notYet[2].text: contains digits; describe what is needed in words, never as numbers",
        );
        expect(warnings.filter((w) => w.object.kind === "flag" && w.object.id === "vouched")).toEqual([]);
    });

    it("lints game-wide says lines: warns on digits, errs on empty text and missing condition refs, and counts flags as read", () => {
        const gameWithSays = e("game", {
            id: "game",
            name: "G",
            start: { room: "street", items: [] },
            protagonist: { name: "P", model: "character/c" },
            says: [
                { when: [{ flag: "vouched" }], text: "The cat has earned 50 followers." },
                { when: [{ flag: "missing-flag" }], text: "   " },
            ],
        });
        const entries = [
            ...base.filter((entry) => entry.kind !== "game"),
            gameWithSays,
            e("flag", { id: "vouched" }),
            e("item", { id: "flyer", name: "Flyer", noUse: "No.", onUse: [{ effects: [{ set: "vouched", to: true }] }] }),
        ];
        const { errors, warnings } = lintGame(entries);
        expect(errors.map((f) => `${f.field}: ${f.message}`)).toEqual(
            expect.arrayContaining([
                'says[1].when[0].flag: no flag "missing-flag" exists',
                "says[1].text: says line is empty",
            ]),
        );
        expect(warnings.map((f) => `${f.field}: ${f.message}`)).toContain(
            "says[0].text: contains digits; describe stats and scores in words, never as numbers",
        );
        expect(warnings.filter((w) => w.object.kind === "flag" && w.object.id === "vouched")).toEqual([]);
    });

    it("lints talked and any conditions, act-aware sheet references, and common knowledge acts", () => {
        const entries = [
            ...base,
            e("flag", { id: "a" }),
            e("flag", { id: "b" }),
            e("character", {
                id: "bartender",
                name: "Bartender",
                model: "character/c",
                situation: [{ when: [{ talked: "ghost" }], text: "At the bar." }],
            }),
            e("knowledge", {
                id: "gossip",
                answers: [],
                fact: "Fact.",
                line: "Line.",
                common: true,
                acts: ["no-act"],
            }),
            e("watch", {
                id: "loop",
                repeat: true,
                when: [{ any: [{ flag: "a" }, { flag: "b" }] }],
                effects: [{ set: "a", to: true }],
            }),
            e("conversation", {
                id: "talk",
                character: "bartender",
                entry: "improv",
                nodes: [
                    improvNode({
                        situation: [{ text: " " }],
                        knows: [{ when: [{ any: [{ talked: "missing-char" }] }], text: "A fact." }],
                        mustNotReveal: [{ text: "" }],
                    }),
                ],
            }),
        ];
        const { errors, warnings } = lintGame(entries);
        expect(errors.map((f) => `${f.object.kind} ${f.object.id} ${f.field}: ${f.message}`)).toEqual(
            expect.arrayContaining([
                'character bartender situation[0].when[0].talked: no character "ghost" exists',
                'knowledge gossip acts[0]: no act "no-act" exists',
                'conversation talk nodes[improv].knows[0].when[0].any[0].talked: no character "missing-char" exists',
            ]),
        );
        expect(warnings.map((f) => `${f.object.kind} ${f.object.id} ${f.field}: ${f.message}`)).toEqual(
            expect.arrayContaining([
                "watch loop effects[0]: watch loop repeats and changes flag a, which its own condition reads, so it may fire again and again",
                'conversation talk nodes[improv].situation[0].text: improv node "improv" has a blank situation line',
                'conversation talk nodes[improv].mustNotReveal[0].text: improv node "improv" has a blank must-not-reveal line',
            ]),
        );
    });
});

// Punland #594 (1.47), #595 (1.48), #593 (1.49): deals, memories/songs, and clock/weeks.
describe("deals, memories and songs, and weeks lint (schemas 1.47 to 1.49)", () => {
    it("checks deal reaches act, qualities item names, choose $choice warning, and ungated repeat warning (1.47)", () => {
        const key = e("item", { id: "key", name: "Golden Key", noUse: "No." });
        const flag = e("flag", { id: "vouched" });
        const inst = e("instrument", { id: "vocals", name: "Vocals" });
        const act1 = e("act", { id: "1", name: "One", goals: [{ id: "g1", name: "G1" }], next: [{ act: "2" }] });
        const act2 = e("act", { id: "2", name: "Two", goals: [{ id: "g2", name: "G2" }] });
        const elvis = e("character", {
            id: "elvis",
            name: "Elvis",
            model: "character/c",
            plays: [{ instrument: "vocals", skill: 4 }],
            deals: [
                {
                    id: "bad-act-and-item",
                    reaches: "g1",
                    when: [{ act: "2" }],
                    asks: "Bring me the Golden Key.",
                    show: ["key"],
                    notYet: [{ text: "Still no Golden Key." }],
                    judge: "engine",
                    choose: { from: "plays" },
                    repeat: true,
                    gives: { effects: [{ reachGoal: "g2" }], line: "Thanks." },
                },
            ],
        });
        const { errors, warnings } = lintGame([
            ...base.filter((x) => x.kind !== "act"),
            act1, act2, key, flag, inst, elvis,
            room("street", [{ id: "bell", name: "Bell", verb: "Ring", target: { node: "bell" }, walkTo: { x: 640, y: 600 }, interactions: [{ verb: "look", effects: [{ reachGoal: "g1" }, { give: "key" }] }] }]),
        ]);
        expect(errors.map((f) => `${f.field}: ${f.message}`)).toEqual(
            expect.arrayContaining([
                'deals[0].reaches: is a goal of act "1", which this deal\'s when does not allow',
                'deals[0].asks: names item "Golden Key"; describe what is needed in qualities, never the item',
                'deals[0].notYet[0].text: names item "Golden Key"; describe what is needed in qualities, never the item',
            ]),
        );
        expect(warnings.map((f) => `${f.field}: ${f.message}`)).toEqual(
            expect.arrayContaining([
                'deals[0].choose: never uses "$choice" in gives.effects',
                "deals[0].repeat: has no gate (requires or a non-act condition in when); it would be given every turn",
            ]),
        );
        // Item used in deal.show counts as used.
        expect(warnings.filter((w) => w.object.kind === "item" && w.object.id === "key")).toEqual([]);
    });

    describe("deals that give away the answer, hide their goal or repeat a trigger (#1873)", () => {
        const mane = e("item", { id: "mane", name: "Mayor Mane", noUse: "No." });
        const mayor = e("character", { id: "mayor", name: "The Mayor", model: "character/c" });
        const deal = (fields: object) => ({ id: "string", asks: "something long and strong", judge: "engine", show: ["mane"], gives: { effects: [], line: "Thanks." }, ...fields });
        const lintCrow = (fields: object, ...others: GameObjectEntry[]) => {
            const { errors, warnings } = lintGame([...base, room("street", []), mane, mayor, ...others, e("character", { id: "crow", name: "Crow", model: "character/c", ...fields })]);
            const found = (list: typeof errors) => list.filter((f) => f.object.id === "crow").map((f) => `${f.field}: ${f.message}`);
            return { errors: found(errors), warnings: found(warnings) };
        };

        it("warns on one word of the item's name, and errs only on the whole name", () => {
            const partial = lintCrow({ deals: [deal({ asks: "Bring me the mane" })] });
            expect(partial.errors).toEqual([]);
            expect(partial.warnings).toEqual([expect.stringMatching(/^deals\[0\]\.asks: .*"Mane".*"Mayor Mane"/)]);

            const whole = lintCrow({ deals: [deal({ asks: "Bring me the Mayor Mane" })] });
            expect(whole.errors).toEqual([expect.stringMatching(/^deals\[0\]\.asks: /)]);
            expect(whole.warnings).toEqual([]);

            // "Mayor" is the character's name too, so it does not give the item away.
            expect(lintCrow({ deals: [deal({ asks: "The Mayor's blessing" })] })).toEqual({ errors: [], warnings: [] });
        });

        const hidden = e("act", { id: "1", name: "One", goals: [{ id: "g", name: "G", hidden: true }] });
        const reaching = { reaches: "g", gives: { effects: [{ reachGoal: "g" }], line: "Thanks." } };

        it("warns when a hidden goal shows only as a deal reaches it", () => {
            expect(lintCrow({ deals: [deal(reaching)] }, hidden).warnings).toEqual([expect.stringMatching(/^deals\[0\]\.reaches: goal g is hidden/)]);
            expect(lintCrow({ deals: [deal({ ...reaching, reveal: { effects: [{ addGoal: "g" }] } })] }, hidden).warnings).toEqual([]);
            expect(lintCrow({ deals: [deal(reaching)], triggers: [{ id: "tell", condition: "asked", onFire: [{ effects: [{ addGoal: "g" }] }] }] }, hidden).warnings).toEqual([]);
        });

        it("warns when a trigger does what a deal does while both can run", () => {
            const open = e("act", { id: "1", name: "One", goals: [{ id: "g", name: "G" }], next: [{ act: "2" }] });
            const second = e("act", { id: "2", name: "Two", goals: [{ id: "g2", name: "G2" }] });
            const crow = (triggerAct: string) => ({
                deals: [deal({ ...reaching, when: [{ act: "1" }] })],
                triggers: [{ id: "old", condition: "shown", when: [{ act: triggerAct }], onFire: [{ effects: [{ reachGoal: "g" }] }] }],
                briefs: [{ text: "Be kind." }, { when: [{ not: { goal: "g" } }], text: "Ask for it." }],
            });
            const duplicates = (triggerAct: string) => lintCrow(crow(triggerAct), open, second).warnings.filter((w) => w.startsWith("triggers[0]: does what deal"));
            expect(duplicates("1")).toEqual([expect.stringMatching(/"string".*reaches goal g.*\(briefs\[1\]\)/)]);
            expect(duplicates("2")).toEqual([]);
        });
    });

    it("allows memory knowledge without answers/line, rejects scene model on memory and sumOf stat in compose.quality (1.48)", () => {
        const a = e("stat", { id: "a", name: "A", start: 0 });
        const total = e("stat", { id: "total", name: "Total", sumOf: ["a"] });
        const memOk = e("knowledge", {
            id: "mem-ok",
            fact: "Saw three crows.",
            memory: { name: "Crows", model: "character/c", reminisce: "Loud crows.", line: "Three crows", tags: ["crows"] },
        });
        const memBadModel = e("knowledge", {
            id: "mem-bad",
            fact: "Saw the street.",
            memory: { model: "scene/s", reminisce: "Rainy street.", line: "Wet stones", tags: ["street"] },
        });
        const dreamRoom = room("street", [{
            id: "desk", name: "Desk", verb: "Write", target: { node: "desk" }, walkTo: { x: 640, y: 600 },
            interactions: [{
                verb: "write",
                effects: [{
                    compose: 3, memories: true, quality: "total",
                    spots: [{ x: 200, y: 600 }, { x: 500, y: 600 }, { x: 800, y: 600 }],
                }],
            }],
        }]);
        const { errors, warnings } = lintGame([...base, a, total, memOk, memBadModel, dreamRoom]);
        expect(errors.map((f) => `${f.field}: ${f.message}`)).toEqual(
            expect.arrayContaining([
                'memory.model: model "scene/s" is a scene model, not a character or object model',
                'hotspots[desk].interactions[0].effects[0].quality: "total" is the sum of other stats: raise those instead',
            ]),
        );
        // Memory knowledge item does not warn for missing answers or missing top-level line.
        expect(warnings.filter((w) => w.object.kind === "knowledge" && w.object.id === "mem-ok")).toEqual([]);
    });

    it("checks weeks show hotspot, stuck show warning, director rival/scores/recruitable, and news digits (1.49)", () => {
        const a = e("stat", { id: "a", name: "A", start: 0 });
        const total = e("stat", { id: "total", name: "Total", sumOf: ["a"] });
        const inst = e("instrument", { id: "drums", name: "Drums" });
        const guitar = e("instrument", { id: "guitar", name: "Guitar" });
        const flag = e("flag", { id: "ready" });
        const ranking = e("ranking", { id: "charts", name: "Charts", entries: [{ id: "paws", name: "Paws", player: true, score: [{ value: 0 }] }] });
        const singer = e("character", {
            id: "singer", name: "Singer", model: "character/c",
            plays: [{ instrument: "guitar", skill: 4 }],
        });
        const gatedStage = room("street", [{
            id: "stage", name: "Stage", verb: "Play", target: { node: "stage" }, walkTo: { x: 640, y: 600 },
            interactions: [{ verb: "use", item: "guitar", when: [{ flag: "ready" }], effects: [{ set: "ready", to: true }] }],
        }]);
        const badWeeks = e("weeks", {
            id: "weeks",
            actions: 6,
            show: { room: "street", hotspot: "missing-stage" },
            from: { act: "1" },
            director: {
                ranking: "charts",
                rival: "nobody",
                scores: ["total"],
                recruitable: [{ character: "singer", instrument: "drums" }],
                news: { quiet: ["Only 3 people showed up."] },
            },
        });
        const { errors, warnings } = lintGame([...base, a, total, inst, guitar, flag, ranking, singer, gatedStage, badWeeks]);
        expect(errors.map((f) => `${f.field}: ${f.message}`)).toEqual(
            expect.arrayContaining([
                'show.hotspot: "missing-stage" is not a hotspot of room "street"',
                'director.rival: "nobody" is not an entry of the ranking "charts"',
                'director.scores[0]: "total" is the sum of other stats: swing its parts instead',
                'director.recruitable[0].instrument: is not an instrument "singer" plays',
            ]),
        );
        expect(warnings.map((f) => `${f.field}: ${f.message}`)).toContain(
            "director.news.quiet[0]: contains digits; write week news in words, never as numbers",
        );

        // Existing hotspot whose interactions are gated warns that the week could get stuck.
        const stuckWeeks = e("weeks", { id: "weeks", actions: 6, show: { room: "street", hotspot: "stage" }, from: { act: "1" } });
        const stuckResult = lintGame([...base, flag, gatedStage, stuckWeeks]);
        expect(stuckResult.warnings.map((f) => `${f.field}: ${f.message}`)).toContain(
            'show.hotspot: has no interaction whose "when" can always hold during a week; the week could get stuck unable to close',
        );
    });

    it("warns about a recruitable character who cares about nothing, one who dislikes themselves, and digits in warning lines (#1876)", () => {
        const drums = e("instrument", { id: "drums", name: "Drums" });
        const character = (id: string, fields: object) => e("character", { id, name: id, model: "character/c", plays: [{ instrument: "drums", skill: 3 }], ...fields });
        const recruits = (id: string) => ({ id: `recruit-${id}`, asks: "a real band", judge: "model", say: "Join us!", gives: { effects: [{ join: id, as: "drums" }], line: "In." } });
        const found = lintGame([
            ...base, room("street", []), drums,
            character("agent", { deals: [recruits("agent"), recruits("bea"), recruits("cat")], personality: "Dry." }),
            character("bea", { personality: { dislikes: ["agent", "bea"], grumbles: ["No stage again.", "Only 2 fans came."] } }),
            character("cat", { personality: { caresAbout: ["money"], dislikes: ["bea"] } }),
            character("dan", {}),
        ]);
        const personality = [...found.errors, ...found.warnings].filter((f) => f.field.startsWith("personality")).map((f) => `${f.object.id} ${f.field}`);
        expect(personality.sort()).toEqual([
            "agent personality.caresAbout",
            "bea personality.caresAbout",
            "bea personality.dislikes[1]",
            "bea personality.grumbles[1]",
        ]);
        expect(found.errors.filter((f) => f.field.startsWith("personality"))).toEqual([]);
    });

    it("inspects compose.onWritten, room.hints, bandNamed, songs, nameBand and {band} without false findings (1.50)", () => {
        const wroteFlag = e("flag", { id: "wrote-song" });
        const unusedInOnWritten = e("flag", { id: "unused-song-flag" });
        const lyrics = e("stat", { id: "lyrics", name: "Lyrics", start: 0, hidden: true });
        const studio = room("studio", []);
        const street = e("room", {
            ...roomObject("street", [
                {
                    id: "notebook",
                    name: "Notebook",
                    verb: "Write",
                    target: { node: "notebook" },
                    walkTo: { x: 640, y: 600 },
                    interactions: [
                        {
                            verb: "write",
                            when: [{ bandNamed: true }, { songs: { atLeast: 0, atMost: 3 } }],
                            effects: [
                                { nameBand: true },
                                {
                                    compose: 3,
                                    memories: true,
                                    quality: "lyrics",
                                    needMore: "Need three memories for {band}.",
                                    spots: [{ x: 200, y: 600 }, { x: 500, y: 600 }, { x: 800, y: 600 }],
                                    onWritten: [
                                        { set: "wrote-song", to: true },
                                        { set: "unused-song-flag", to: true },
                                        { reachGoal: "g" },
                                        { goTo: "studio" },
                                    ],
                                },
                            ],
                        },
                    ],
                },
            ]),
            hints: [
                { when: [{ flag: "wrote-song" }], text: "{band} wrote its first song!" },
                { when: [{ not: { bandNamed: true } }], text: "Name {band} first." },
            ],
        });
        const act = e("act", { id: "1", name: "Act 1", goals: [{ id: "g", name: "Write a song" }] });
        const { errors, warnings } = lintGame([
            ...base.filter((x) => x.kind !== "act"),
            act,
            wroteFlag,
            unusedInOnWritten,
            lyrics,
            street,
            studio,
        ]);
        // Goal reached and room reached inside compose.onWritten count; wrote-song read in room.hints has no false warning.
        expect(errors).toEqual([]);
        expect(warnings.filter((w) => w.object.kind === "flag").map((w) => w.object.id)).toEqual(["unused-song-flag"]);

        // Empty conditional room hint text is reported as an error.
        const emptyHintRoom = e("room", {
            ...roomObject("street", []),
            hints: [{ when: [{ bandNamed: true }], text: "   " }],
        });
        const emptyHintLint = lintGame([...base, emptyHintRoom]);
        expect(emptyHintLint.errors.map((f) => `${f.field}: ${f.message}`)).toContain("hints[0].text: Room street: conditional hint is empty");
    });

    it("lints weeks.unit days, big day actions with endDay, weeks.day reactions and sleep room reachability (1.51)", () => {
        const sleptFlag = e("flag", { id: "slept" });
        const unusedDayFlag = e("flag", { id: "unused-day-flag" });
        const bedroom = room("bedroom", []);
        const street = room("street", [
            {
                id: "stage",
                name: "Stage",
                verb: "Play",
                target: { node: "stage" },
                walkTo: { x: 640, y: 600 },
                interactions: [{ verb: "look", when: [{ act: "1" }], effects: [{ closeWeek: true }, { reachGoal: "g" }] }],
            },
            {
                id: "gig",
                name: "Gig",
                verb: "Play",
                target: { node: "gig" },
                walkTo: { x: 640, y: 600 },
                interactions: [
                    {
                        verb: "look",
                        when: [{ day: { atLeast: 1 } }, { not: { showNight: true } }, { not: { dayOver: true } }, { ago: { flag: "slept" }, steps: 1, of: "day" }],
                        effects: [{ startDay: true }, { endDay: true }],
                    },
                ],
            },
        ]);

        const weeks = e("weeks", {
            id: "weeks",
            actions: 6,
            unit: "days",
            show: { room: "street", hotspot: "stage" },
            from: { act: "1" },
            day: {
                endLine: "Time for bed.",
                sleep: { room: "bedroom", at: { x: 640, y: 600 } },
                morningLine: "Morning.",
                onEnd: [{ effects: [{ set: "slept", to: true }, { set: "unused-day-flag", to: true }] }],
                onMorning: [{ when: [{ flag: "slept" }], effects: [{ say: "Slept well." }] }],
                startWith: [{ effects: [{ say: "First night." }] }],
            },
        });
        const watch = e("watch", {
            id: "day-watch",
            when: [{ ago: { flag: "slept" }, steps: 1, of: "day" }],
            effects: [{ say: "A day passed." }],
            repeat: true,
        });
        const act = e("act", { id: "1", name: "Act 1", goals: [{ id: "g", name: "Play show" }] });
        const { errors, warnings } = lintGame([
            ...base.filter((x) => x.kind !== "act"),
            act,
            sleptFlag,
            unusedDayFlag,
            street,
            bedroom,
            weeks,
            watch,
        ]);
        // bedroom is reachable via weeks.day.sleep, slept is read in onMorning, ago of "day" is not treated as a missing stat.
        expect(errors).toEqual([]);
        expect(warnings.map((w) => `${w.object.kind}/${w.object.id}/${w.field}: ${w.message}`)).toEqual([
            'flag/unused-day-flag/: flag "unused-day-flag" is set but nothing reads it',
        ]);

        // Warn when weeks.unit is "days" and nothing in the game has endDay.
        const noEndDayStreet = room("street", [
            {
                id: "stage",
                name: "Stage",
                verb: "Play",
                target: { node: "stage" },
                walkTo: { x: 640, y: 600 },
                interactions: [{ verb: "look", when: [{ act: "1" }], effects: [{ closeWeek: true }, { reachGoal: "g" }] }],
            },
        ]);
        const noEndDay = lintGame([
            ...base.filter((x) => x.kind !== "act"),
            act,
            noEndDayStreet,
            e("weeks", { id: "weeks", actions: 6, unit: "days", show: { room: "street", hotspot: "stage" }, from: { act: "1" } }),
        ]);
        expect(noEndDay.warnings.map((w) => `${w.field}: ${w.message}`)).toContain(
            'unit: weeks uses unit "days", but nothing in the game has an endDay effect, so days will never advance toward the show',
        );

        // Warn when startDay/endDay is used without a weeks config.
        const noWeeks = lintGame([
            ...base.filter((x) => x.kind !== "act"),
            act,
            room("street", [
                {
                    id: "gig",
                    name: "Gig",
                    verb: "Play",
                    target: { node: "gig" },
                    walkTo: { x: 640, y: 600 },
                    interactions: [{ verb: "look", effects: [{ startDay: true }, { endDay: true }, { reachGoal: "g" }] }],
                },
            ]),
        ]);
        expect(noWeeks.warnings.map((w) => w.message)).toEqual(
            expect.arrayContaining([
                "gig: startDay does nothing without a weeks config",
                "gig: endDay does nothing without a weeks config",
            ]),
        );

        // Warn when every always-holding interaction on the show hotspot has endDay (blocked on show night).
        const endDayShowStreet = room("street", [
            {
                id: "stage",
                name: "Stage",
                verb: "Play",
                target: { node: "stage" },
                walkTo: { x: 640, y: 600 },
                interactions: [{ verb: "look", when: [{ act: "1" }], effects: [{ endDay: true }, { closeWeek: true }, { reachGoal: "g" }] }],
            },
        ]);
        const blockedShow = lintGame([
            ...base.filter((x) => x.kind !== "act"),
            act,
            endDayShowStreet,
            e("weeks", { id: "weeks", actions: 6, unit: "days", show: { room: "street", hotspot: "stage" }, from: { act: "1" } }),
        ]);
        expect(blockedShow.warnings.map((w) => `${w.field}: ${w.message}`)).toContain(
            "show.hotspot: every interaction that can always hold during a week has endDay, which is blocked on show night, so the week could get stuck unable to close",
        );
    });

    it("lints computed changeStat.by (allows sumOf source, refuses sumOf target, checks reachability) and schema 1.54 features", () => {
        const stats = [
            e("stat", { id: "music", name: "Music", start: 2 }),
            e("stat", { id: "looks", name: "Looks", start: 1 }),
            e("stat", { id: "total", name: "Total", sumOf: ["music", "looks"] }),
            e("stat", { id: "fans", name: "Fans", start: 0 }),
        ];
        const act = e("act", { id: "1", name: "Act 1", goals: [{ id: "g", name: "Goal" }] });
        const spot = (effects: object[], when?: object[]) => ({
            id: "stage",
            name: "Stage",
            verb: "Play",
            target: { node: "stage" },
            walkTo: { x: 640, y: 600 },
            interactions: [{ verb: "look", ...(when ? { when } : {}), effects }],
        });

        // Computed changeStat reading a sumOf stat is allowed, and uncapped computed gain does not falsely fail reachability.
        const ok = lintGame([
            ...base.filter((x) => x.kind !== "act"),
            act,
            ...stats,
            e("ranking", {
                id: "charts",
                name: "Charts",
                entries: [{ id: "paws", name: "Paws", player: true, score: [{ value: { stat: "fans" }, name: "{band}" }] }],
            }),
            room("street", [
                spot([{ changeStat: "fans", by: { stat: "total", times: 5, plus: 10 } }, { reachGoal: "g" }], [{ highest: "music", among: ["music", "looks"], tie: "recent" }]),
            ]),
            e("puzzle", { id: "big", name: "Big", requires: [], solvedWhen: { stat: "fans", atLeast: 500 }, grants: [] }),
        ]);
        expect(ok.errors).toEqual([]);
        expect(ok.warnings.filter((w) => w.message.includes("fans can reach"))).toEqual([]);

        // Capped computed changeStat respects max as its single-application upper bound.
        const capped = lintGame([
            ...base.filter((x) => x.kind !== "act"),
            act,
            ...stats,
            room("street", [spot([{ changeStat: "fans", by: { stat: "total", times: 5, max: 20 } }, { reachGoal: "g" }])]),
            e("puzzle", { id: "too-high", name: "Too high", requires: [], solvedWhen: { stat: "fans", atLeast: 50 }, grants: [] }),
        ]);
        expect([...capped.errors, ...capped.warnings].some((f) => f.message.includes("fans can reach at most 20, not 50"))).toBe(true);

        // Targeting a sumOf stat with computed changeStat is still an error, and unknown by.stat is an error.
        const bad = lintGame([
            ...base.filter((x) => x.kind !== "act"),
            act,
            ...stats,
            room("street", [
                spot([
                    { changeStat: "total", by: { stat: "music", times: 2 } },
                    { changeStat: "fans", by: { stat: "ghost-stat", times: 2 } },
                    { reachGoal: "g" },
                ]),
            ]),
        ]);
        expect(bad.errors.map((err) => `${err.field}: ${err.message}`)).toEqual(
            expect.arrayContaining([
                expect.stringContaining("stat total is the sum of music, looks"),
                expect.stringContaining('no stat "ghost-stat" exists'),
            ]),
        );
    });

    it("lints hint ladders (schema 1.55): non-decreasing after, digits never, solution item allowed only on last step", () => {
        const maneString = e("item", { id: "mane-string", name: "Mane string", noUse: "No." });
        const goldenKey = e("item", { id: "golden-key", name: "Golden Key", noUse: "No." });
        const actClean = e("act", {
            id: "1",
            name: "Act 1",
            goals: [
                {
                    id: "fix-guitar",
                    name: "Fix the guitar",
                    hints: [
                        { after: { steps: 3, asks: 1 }, text: "Someone near the stables has something long and strong." },
                        { after: { steps: 6, asks: 2 }, text: "Try tying the Mane string onto your guitar." },
                    ],
                },
                {
                    id: "open-door",
                    name: "Open the door",
                    hints: [
                        // Single-step ladder IS the last step: naming the solution item is allowed.
                        { after: { steps: 4 }, text: "Show the bartender the Golden Key." },
                    ],
                },
            ],
        });
        const cleanBartender = e("character", {
            id: "bartender",
            name: "Bartender",
            model: "character/c",
            givesHints: true,
            deals: [
                {
                    id: "unlock",
                    reaches: "open-door",
                    asks: "something shiny that fits a lock",
                    judge: "engine",
                    show: ["golden-key"],
                    gives: { effects: [{ reachGoal: "open-door" }], line: "Right in." },
                    hints: [
                        { after: { steps: 3 }, text: "Look for something shiny in the alley." },
                        { after: { steps: 6, asks: 2 }, text: "Bring the Golden Key to the bartender." },
                    ],
                },
            ],
        });
        const streetClean = room("street", [
            {
                id: "guitar-bench",
                name: "Bench",
                verb: "Use",
                target: { node: "bench" },
                walkTo: { x: 640, y: 600 },
                interactions: [
                    { verb: "look", effects: [{ give: "mane-string" }, { give: "golden-key" }] },
                    { verb: "use", item: "mane-string", effects: [{ reachGoal: "fix-guitar" }] },
                ],
            },
        ]);
        const cleanResult = lintGame([
            ...base.filter((x) => x.kind !== "act" && x.kind !== "character"),
            maneString,
            goldenKey,
            actClean,
            cleanBartender,
            streetClean,
        ]);
        expect(cleanResult.errors).toEqual([]);
        expect(cleanResult.warnings).toEqual([]);

        // Violations: decreasing after.steps and after.asks, digits on any step (including last), and naming solution item on an earlier step.
        const actBad = e("act", {
            id: "1",
            name: "Act 1",
            goals: [
                {
                    id: "fix-guitar",
                    name: "Fix the guitar",
                    hints: [
                        { after: { steps: 5, asks: 3 }, text: "Grab the Mane string after 2 turns." },
                        { after: { steps: 2, asks: 1 }, text: "Tie the Mane string onto 1 guitar." },
                    ],
                },
                { id: "open-door", name: "Open the door" },
            ],
        });
        const badBartender = e("character", {
            id: "bartender",
            name: "Bartender",
            model: "character/c",
            givesHints: true,
            deals: [
                {
                    id: "unlock",
                    reaches: "open-door",
                    asks: "something shiny that fits a lock",
                    judge: "engine",
                    show: ["golden-key"],
                    gives: { effects: [{ reachGoal: "open-door" }], line: "Right in." },
                    hints: [
                        { after: { steps: 4, asks: 2 }, text: "Find the Golden Key in the alley." },
                        { after: { steps: 2, asks: 1 }, text: "Bring the Golden Key in 3 steps." },
                    ],
                },
            ],
        });
        const badResult = lintGame([
            ...base.filter((x) => x.kind !== "act" && x.kind !== "character"),
            maneString,
            goldenKey,
            actBad,
            badBartender,
            streetClean,
        ]);
        expect(badResult.errors).toEqual([]);
        const warnLines = badResult.warnings.map((w) => `${w.object.kind}/${w.object.id}/${w.field}: ${w.message}`);
        expect(warnLines).toEqual([
            'act/1/goals[0].hints[0].text: contains digits; write hints in words, never as numbers',
            'act/1/goals[0].hints[0].text: names solution item "Mane string"; only the last hint step may name the item',
            "act/1/goals[0].hints[1].after.asks: after.asks (1) is less than an earlier hint step's (3); hint steps should be non-decreasing",
            "act/1/goals[0].hints[1].after.steps: after.steps (2) is less than an earlier hint step's (5); hint steps should be non-decreasing",
            'act/1/goals[0].hints[1].text: contains digits; write hints in words, never as numbers',
            'character/bartender/deals[0].hints[0].text: names solution item "Golden Key"; only the last hint step may name the item',
            "character/bartender/deals[0].hints[1].after.asks: after.asks (1) is less than an earlier hint step's (2); hint steps should be non-decreasing",
            "character/bartender/deals[0].hints[1].after.steps: after.steps (2) is less than an earlier hint step's (4); hint steps should be non-decreasing",
            'character/bartender/deals[0].hints[1].text: contains digits; write hints in words, never as numbers',
        ]);
    });

    it("lints 1.56-1.60 props, table service, queues, groups, and bad place_/seat_/state_/door node ids", () => {
        const pint = e("object", { id: "pint", name: "Pint", model: "object/pint" });
        const tray = e("object", { id: "tray", name: "Tray", model: "object/tray" });
        const lamp = e("object", { id: "lamp", name: "Lamp", model: "object/lamp" });
        const server = e("character", { id: "server", name: "Server", model: "character/c" });
        const guest = e("character", { id: "guest", name: "Guest", model: "character/c" });
        const pal = e("character", { id: "pal", name: "Pal", model: "character/c" });
        const ghost = e("character", { id: "ghost", name: "Ghost", model: "character/c" });
        const evening = e("flag", { id: "evening" });
        const door = (id: string, node: string) => ({
            id, name: "Door", verb: "Go in", target: { node }, walkTo: { x: 640, y: 600 }, door: true, interactions: [],
        });

        // 1. Accidental prefixes warn; Room.props[].presentWhen reads its flag; prop-only errors; visit.with & unserved orders & unplaced cashier/counterpart.
        const messy = e("room", {
            ...roomObject("street", [
                door("front", "leaf_front"),
                {
                    id: "lamp-spot", verb: "Look", walkTo: { x: 640, y: 600 }, interactions: [],
                    target: { entity: "lamp", at: { x: 640, y: 600 }, serves: { from: "place_hatch", tables: ["table-1"] } },
                },
                {
                    id: "guest", verb: "Talk", walkTo: { x: 640, y: 600 }, interactions: [],
                    target: {
                        entity: "guest", at: { x: 640, y: 600 },
                        seat: "seat_stool-1",
                        place: "place_table-1",
                        orders: ["pint"],
                        visit: { via: "front", with: ["ghost", "pal"] },
                        patrol: {
                            path: [
                                {
                                    at: { x: 640, y: 600 },
                                    hold: { object: "pint", state: "state_full" },
                                    queue: { cashier: "ghost" },
                                    counterpart: { character: "ghost", clip: "wave" },
                                },
                            ],
                        },
                    },
                },
                {
                    id: "pal", verb: "Talk", walkTo: { x: 640, y: 600 }, interactions: [],
                    target: { entity: "pal", at: { x: 640, y: 600 }, visit: { via: "front", with: ["guest"] } },
                },
            ]),
            props: [{ object: "pint", at: "place_bar", state: "state_empty", presentWhen: [{ flag: "evening" }] }],
            onStart: [{ effects: [{ set: "evening", to: true }] }],
        });

        const res = lintGame([...base, pint, tray, lamp, server, guest, pal, ghost, evening, messy]);
        const errMsgs = res.errors.map((f) => `${f.field}: ${f.message}`);
        const warnMsgs = res.warnings.map((f) => `${f.field}: ${f.message}`);

        expect(errMsgs).toEqual(expect.arrayContaining([
            expect.stringContaining("hotspots[lamp-spot].target.serves"),
            expect.stringContaining("hotspots[guest].target.visit.with[0]"),
            expect.stringContaining("hotspots[guest].target.visit.with[1]"),
        ]));
        expect(warnMsgs).toEqual(expect.arrayContaining([
            expect.stringContaining("leaf_front"),
            expect.stringContaining("place_bar"),
            expect.stringContaining("state_empty"),
            expect.stringContaining("seat_stool-1"),
            expect.stringContaining("place_table-1"),
            expect.stringContaining("state_full"),
            expect.stringContaining("no server in this room serves"),
            expect.stringContaining("queue cashier"),
            expect.stringContaining("counterpart"),
        ]));
        // evening is read by Room.props[].presentWhen, so no unused-flag warning.
        expect(warnMsgs.filter((m) => m.includes("evening") && m.includes("never"))).toEqual([]);

        // 2. When modelIndex.nodes is supplied, missing place_/seat_/state_/leaf_/spawn_ nodes are reported as errors.
        const sceneModel = e("model", { id: "scene/pub", kind: "scene", file: "models/scenes/pub.glb", artSpec: { prompt: "", notes: "", referenceImages: [] }, status: "final" });
        const pintModel = e("model", { id: "object/pint", kind: "object", file: "models/objects/pint.glb", artSpec: { prompt: "", notes: "", referenceImages: [] }, status: "final" });
        const pubRoom = e("room", {
            ...roomObject("street", [
                door("front", "front"),
                {
                    id: "guest", verb: "Talk", walkTo: { x: 640, y: 600 }, interactions: [],
                    target: {
                        entity: "guest", at: { x: 640, y: 600 },
                        seat: "missing-seat",
                        place: "missing-place",
                        orders: ["pint"],
                        patrol: { path: [{ at: { x: 640, y: 600 }, hold: { object: "pint", state: "missing-state" } }] },
                    },
                },
            ]),
            model: "scene/pub",
            props: [{ object: "pint", at: "bar-1", state: "full" }],
        });
        const checked = lintGame(
            [...base, sceneModel, pintModel, pint, guest, pubRoom],
            {
                modelIndex: {
                    files: new Set(["models/scenes/pub.glb", "models/objects/pint.glb"]),
                    nodes: {
                        "models/scenes/pub.glb": new Set(["place_bar-1", "seat_stool-1", "hit_front"]),
                        "models/objects/pint.glb": new Set(["state_full"]),
                    },
                    site: "https://game.example",
                    at: new Date(Date.UTC(2026, 11, 6, 14, 5)),
                },
            },
        );
        const nodeErrs = checked.errors.map((f) => `${f.field}: ${f.message}`);
        expect(nodeErrs).toEqual(expect.arrayContaining([
            expect.stringContaining('door "front" needs node "leaf_front"'),
            expect.stringContaining('door "front" needs node "spawn_front"'),
            expect.stringContaining('no node "seat_missing-seat"'),
            expect.stringContaining('no node "place_missing-place"'),
            expect.stringContaining('no node "state_missing-state"'),
        ]));
        // Existing nodes (place_bar-1 and state_full) do not error.
        expect(nodeErrs.filter((m) => m.includes("place_bar-1") || m.includes("state_full"))).toEqual([]);
    });
});

describe("facts given away too early (Punland schema 1.68)", () => {
    const fact = e("knowledge", { id: "sm-wants-cheese", fact: "The Song Master wants cheese.", mentions: ["cheese"] });
    const flag = e("flag", { id: "sm-said-cheese" });
    const act1 = e("act", { id: "1", name: "One", goals: [{ id: "start", name: "Start" }] });
    const say = (text: string, when?: Condition[], extra: object[] = []) => ({ verb: "look", ...(when && { when }), effects: [...extra, { say: text }] });
    const street = (interactions: object[], more: object[] = []) =>
        room("street", [{ id: "door", name: "Door", verb: "Knock", target: { node: "door" }, walkTo: { x: 640, y: 600 }, interactions }, ...more]);
    const early = (entries: GameObjectEntry[]) =>
        lintGame([...base, act1, fact, flag, ...entries]).warnings.filter((w) => w.message.includes("gives away")).map((w) => w.field);

    it("flags a line that says the fact's word before it can be known", () => {
        expect(early([street([say("Locked. No cheese, no visitors.")])])).toEqual(["hotspots[door].interactions[0].effects[0].say"]);
    });

    it("lets it be once the fact is known, learned there, or behind a flag set only where it is learned", () => {
        expect(early([street([say("Still no cheese.", [{ known: "sm-wants-cheese" }])])])).toEqual([]);
        expect(early([street([say("He wants cheese!", undefined, [{ learn: "sm-wants-cheese" }])])])).toEqual([]);
        const buzzer = { id: "buzzer", name: "Buzzer", verb: "Press", target: { node: "buzzer" }, walkTo: { x: 640, y: 600 }, interactions: [say("Cheese?", undefined, [{ learn: "sm-wants-cheese" }, { set: "sm-said-cheese", to: true }])] };
        expect(early([street([say("No cheese, no visitors.", [{ flag: "sm-said-cheese" }])], [buzzer])])).toEqual([]);
    });

    it("flags it behind a flag also set where the fact may not be known", () => {
        const other = { id: "bin", name: "Bin", verb: "Look", target: { node: "bin" }, walkTo: { x: 640, y: 600 }, interactions: [say("A bin.", undefined, [{ set: "sm-said-cheese", to: true }])] };
        expect(early([street([say("No cheese, no visitors.", [{ flag: "sm-said-cheese" }])], [other])])).toEqual(["hotspots[door].interactions[0].effects[0].say"]);
    });

    it("lets a room say it once entering the room learns it", () => {
        const kitchen = e("room", { ...roomObject("kitchen", [{ id: "glass", name: "Cheese he wants", verb: "Look", target: { node: "glass" }, walkTo: { x: 640, y: 600 }, interactions: [] }]), onStart: [{ effects: [{ learn: "sm-wants-cheese" }] }] });
        expect(early([kitchen])).toEqual([]);
    });

    it("checks hotspot names, and lets a character's sheet say what it knows itself", () => {
        const names = { id: "shelf", name: "Cheese shelf", verb: "Look", target: { node: "shelf" }, walkTo: { x: 640, y: 600 }, interactions: [] };
        expect(early([street([], [names])])).toEqual(["hotspots[shelf].name"]);
        const sm = e("character", { id: "sm", name: "Song Master", model: "character/c", knows: ["sm-wants-cheese"] });
        const landlord = e("character", { id: "landlord", name: "Landlord", model: "character/c" });
        const talk = (id: string, character: string) => e("conversation", { id, character, entry: "improv", nodes: [improvNode({ persona: "Loves cheese." })] });
        expect(early([sm, landlord, talk("sm-talk", "sm"), talk("landlord-talk", "landlord")])).toEqual(["nodes[improv].persona"]);
    });

    it("lets a hidden goal's line say it once only places that learn it show the goal, and a goal's onReach once reaching it needs it", () => {
        const goals = [
            { id: "start", name: "Start" },
            { id: "fetch-cheese", name: "Fetch cheese", hidden: true, onReach: [{ effects: [{ say: "Cheese delivered." }] }] },
            { id: "open-goal", name: "Open goal", onReach: [{ effects: [{ say: "Cheese, for some reason." }] }] },
        ];
        const act = e("act", { id: "1", name: "One", goals });
        const buzzer = { id: "buzzer", name: "Buzzer", verb: "Press", target: { node: "buzzer" }, walkTo: { x: 640, y: 600 }, interactions: [say("Hm.", undefined, [{ learn: "sm-wants-cheese" }, { addGoal: "fetch-cheese" }, { reachGoal: "fetch-cheese" }])] };
        const lines = [say("Off to fetch the cheese.", [{ shown: "fetch-cheese" }]), say("The cheese again.", [{ shown: "open-goal" }])];
        const warned = lintGame([...base, act, fact, flag, street(lines, [buzzer])]).warnings.filter((w) => w.message.includes("gives away")).map((w) => w.field);
        expect(warned.sort()).toEqual(["goals[2].onReach[0].effects[0].say", "hotspots[door].interactions[1].effects[0].say"]);
    });
});

describe("names used before they are heard (Punland schema 1.70)", () => {
    const act1 = e("act", { id: "1", name: "One", goals: [{ id: "start", name: "Start" }] });
    const edgar = e("character", { id: "second-crow", name: "Edgar Allan Caw", model: "character/c", stranger: "Gloomy crow in a scarf" });
    const flag = e("flag", { id: "crow-introduced" });
    const hot = (id: string, interactions: object[], name = id) => ({ id, name, verb: "Look", target: { node: id }, walkTo: { x: 640, y: 600 }, interactions });
    const early = (entries: GameObjectEntry[]) =>
        lintGame([...base, act1, edgar, flag, ...entries]).warnings.filter((w) => w.message.includes("may not have heard")).map((w) => w.field);

    it("flags the player's line that uses a stranger's name before he can have heard it", () => {
        expect(early([room("street", [hot("perch", [{ verb: "look", effects: [{ say: "Edgar looks gloomy." }] }])])])).toEqual(["hotspots[perch].interactions[0].effects[0].say"]);
    });

    it("lets it be behind named, where someone says it, or behind a flag set only where it is heard", () => {
        expect(early([room("street", [hot("perch", [{ verb: "look", when: [{ named: "second-crow" }], effects: [{ say: "Edgar looks gloomy." }] }])])])).toEqual([]);
        expect(early([room("street", [hot("perch", [{ verb: "look", effects: [{ say: "I'm Edgar.", by: "second-crow" }, { say: "Hi, Edgar." }] }])])])).toEqual([]);
        const intro = hot("sign", [{ verb: "look", effects: [{ caption: "Edgar Allan Caw, poet" }, { set: "crow-introduced", to: true }] }]);
        expect(early([room("street", [intro, hot("perch", [{ verb: "look", when: [{ flag: "crow-introduced" }], effects: [{ say: "Edgar again." }] }])])])).toEqual([]);
    });

    it("lets another character say it, and a stranger's own hotspot use its name, but not another hotspot or a choice", () => {
        const own = { id: "crow", name: "Edgar Allan Caw", verb: "Talk", target: { entity: "second-crow", at: { x: 640, y: 600 } }, walkTo: { x: 640, y: 600 }, interactions: [] };
        expect(early([room("street", [own, hot("perch", [{ verb: "look", effects: [{ say: "That's Edgar.", by: "bartender" }] }], "Edgar's perch")])])).toEqual(["hotspots[perch].name"]);
        const choice = e("conversation", { id: "crow-talk", character: "second-crow", entry: "pick", nodes: [{ id: "pick", type: "choice", options: [{ text: "Hello, Edgar.", next: null }] }] });
        expect(early([choice])).toEqual(["nodes[pick].options[0].text"]);
    });

    it("counts a band member as named: the band shows its members by name", () => {
        expect(early([room("street", [hot("perch", [{ verb: "look", when: [{ inBand: "second-crow" }], effects: [{ say: "Edgar looks gloomy." }] }])])])).toEqual([]);
        expect(early([room("street", [hot("perch", [{ verb: "look", effects: [{ join: "second-crow", as: "vocals" }, { say: "Welcome, Edgar." }] }])])])).toEqual([]);
    });
});

describe("improv dialogue quality warnings (non-blocking)", () => {
    const act1 = e("act", { id: "1", name: "Act 1", goals: [{ id: "start", name: "Start" }] });
    const bell = { id: "bell", name: "Bell", verb: "Ring", target: { node: "bell" }, walkTo: { x: 640, y: 600 }, interactions: [{ verb: "look", effects: [{ reachGoal: "start" }] }] };

    it("warns on *stage directions* in spoken and improv lines without blocking export", () => {
        const key = e("item", { id: "key", name: "Brass Key", noUse: "No." });
        const q = e("question", { id: "q-tea", text: "Where is the tea?", opensWhen: [] });
        const k = e("knowledge", { id: "tea-tip", answers: ["q-tea"], fact: "The tea is in the cellar.", line: "*whispers* Try the cellar." });
        const bartender = e("character", {
            id: "bartender",
            name: "Sal",
            model: "character/c",
            knows: ["tea-tip"],
            briefs: [{ text: "Always open with *slurp, slurp, sluuurp* before speaking." }],
            triggers: [
                {
                    id: "give-tea",
                    condition: "asks nicely for tea",
                    line: "*slurp, slurp, sluuurp* Coming right up.",
                    notYet: [{ text: "*taps counter* Not until you pay." }],
                    onFire: [{ effects: [] }],
                },
            ],
            deals: [
                {
                    id: "cellar-deal",
                    asks: "something shiny to open the cellar",
                    judge: "engine",
                    show: ["key"],
                    reveal: { effects: [], line: "*leans in* Bring me something shiny." },
                    notYet: [{ text: "*shakes head* Not shiny enough." }],
                    gives: { effects: [], line: "*chuckles* That will do." },
                },
            ],
        });
        const talk = e("conversation", {
            id: "bartender-talk",
            character: "bartender",
            entry: "improv",
            nodes: [
                improvNode({
                    canned: "*wipes glass* Busy night.",
                    brief: [{ text: "Start by *clearing your throat*." }],
                    mustSay: [{ text: "*winks* Come back after dark." }],
                    outcomes: [{ id: "ok", when: "agrees", line: "*nods* Deal.", effects: [], next: null }],
                    fallback: { line: "*sighs* Later.", effects: [], next: null },
                }),
            ],
        });
        const entries = [
            ...base,
            act1,
            key,
            q,
            k,
            bartender,
            talk,
            room("street", [
                bell,
                { id: "bartender", verb: "Talk to", target: { entity: "bartender", at: { x: 640, y: 600 } }, walkTo: { x: 640, y: 600 }, interactions: [] },
                { id: "shelf", name: "Shelf", verb: "Look", target: { node: "shelf" }, walkTo: { x: 640, y: 600 }, interactions: [{ verb: "look", effects: [{ give: "key" }] }] },
            ]),
        ];
        const lint = lintGame(entries);
        expect(lint.errors).toEqual([]);
        const stageFields = lint.warnings.filter((w) => w.message.includes("stage direction")).map((w) => `${w.object.kind}/${w.object.id}/${w.field}`);
        expect(stageFields).toEqual([
            "character/bartender/briefs[0].text",
            "character/bartender/deals[0].gives.line",
            "character/bartender/deals[0].notYet[0].text",
            "character/bartender/deals[0].reveal.line",
            "character/bartender/triggers[0].line",
            "character/bartender/triggers[0].notYet[0].text",
            "conversation/bartender-talk/nodes[improv].brief[0].text",
            "conversation/bartender-talk/nodes[improv].canned",
            "conversation/bartender-talk/nodes[improv].fallback.line",
            "conversation/bartender-talk/nodes[improv].mustSay[0].text",
            "conversation/bartender-talk/nodes[improv].outcomes[0].line",
            "knowledge/tea-tip/line",
        ]);
        const exported = exportGame(entries, lint);
        expect("bundle" in exported).toBe(true);
    });

    it("does not flag plain dialogue, math asterisks or markdown bold as stage directions", () => {
        const bartender = e("character", {
            id: "bartender",
            name: "Sal",
            model: "character/c",
            briefs: [{ text: "Keep it **strictly** brief. Never say 2 * 3 = 6." }],
        });
        const talk = e("conversation", {
            id: "bartender-talk",
            character: "bartender",
            entry: "improv",
            nodes: [improvNode({ canned: "Busy night, kid." })],
        });
        const { warnings } = lintGame([...base, act1, bartender, talk, room("street", [bell])]);
        expect(warnings.filter((w) => w.message.includes("stage direction"))).toEqual([]);
    });

    it("warns on duplicate asks across concurrent deals on the same character, but allows mutually exclusive deals", () => {
        const a = e("item", { id: "a", name: "Badge", noUse: "No." });
        const b = e("item", { id: "b", name: "Ribbon", noUse: "No." });
        const c = e("item", { id: "c", name: "Trophy", noUse: "No." });
        const done = e("flag", { id: "phase-two" });
        const colonel = e("character", {
            id: "colonel",
            name: "Colonel",
            model: "character/c",
            deals: [
                { id: "d1", asks: "proof of real grit", judge: "engine", show: ["a"], gives: { effects: [{ set: "phase-two", to: true }], line: "Good." } },
                { id: "d2", asks: "Proof of  real grit", judge: "engine", show: ["b"], gives: { effects: [], line: "Better." } },
                { id: "d3", asks: "proof of real grit", judge: "engine", show: ["c"], gives: { effects: [], line: "Best." } },
                { id: "d4", when: [{ flag: "phase-two" }], asks: "a clean uniform", judge: "engine", show: ["a"], gives: { effects: [], line: "Sharp." } },
                { id: "d5", when: [{ not: { flag: "phase-two" } }], asks: "a clean uniform", judge: "engine", show: ["b"], gives: { effects: [], line: "Tidy." } },
            ],
        });
        const { errors, warnings } = lintGame([...base, act1, a, b, c, done, colonel, room("street", [bell])]);
        expect(errors).toEqual([]);
        const dupAsks = warnings.filter((w) => w.message.includes("has the same asks")).map((w) => `${w.field}: ${w.message}`);
        expect(dupAsks).toEqual([
            'deals[1].asks: deal "d2" has the same asks ("Proof of  real grit") as deal "d1" and both can be active at once',
            'deals[2].asks: deal "d3" has the same asks ("proof of real grit") as deal "d1" and both can be active at once',
        ]);
    });

    it("warns when static mustNotReveal contradicts giveable knowledge, and when common knowledge lacks acts or uses character-specific speech", () => {
        const act2 = e("act", { id: "2", name: "Act 2", goals: [{ id: "end", name: "End" }] });
        const actOne = e("act", { id: "1", name: "Act 1", goals: [{ id: "start", name: "Start" }], next: [{ act: "2" }] });
        const q = e("question", { id: "q-strings", text: "Where do I get guitar strings?", opensWhen: [] });
        const shopStrings = e("knowledge", {
            id: "shop-strings",
            answers: ["q-strings"],
            fact: "I ran out of guitar strings at the music shop.",
            line: "We're out of guitar strings here at the shop.",
            common: true,
        });
        const scopedCommon = e("knowledge", {
            id: "scoped-tip",
            answers: ["q-strings"],
            fact: "The music shop sells spare picks.",
            line: "I heard the music shop sells spare picks.",
            common: true,
            acts: ["1"],
        });
        const bartender = e("character", { id: "bartender", name: "Sal", model: "character/c" });
        const clerk = e("character", { id: "clerk", name: "Clerk", model: "character/c", doesNotKnow: ["shop-strings"] });
        const bartenderTalk = e("conversation", {
            id: "bartender-talk",
            character: "bartender",
            entry: "improv",
            nodes: [
                improvNode({
                    mustNotReveal: [
                        { text: "Never mention guitar strings." },
                        { when: [{ act: "2" }], text: "Never mention guitar strings." },
                    ],
                }),
            ],
        });
        const clerkTalk = e("conversation", {
            id: "clerk-talk",
            character: "clerk",
            entry: "improv",
            nodes: [improvNode({ mustNotReveal: [{ text: "Never mention guitar strings." }] })],
        });
        const { warnings } = lintGame([
            ...base,
            actOne,
            act2,
            q,
            shopStrings,
            scopedCommon,
            bartender,
            clerk,
            bartenderTalk,
            clerkTalk,
            room("street", [bell]),
        ]);
        const relevant = warnings
            .filter((w) => w.message.includes("mustNotReveal") || w.message.includes("common knowledge"))
            .map((w) => `${w.object.kind}/${w.object.id}/${w.field}: ${w.message}`);
        expect(relevant).toEqual([
            expect.stringMatching(/^conversation\/bartender-talk\/nodes\[improv\]\.mustNotReveal\[0\]\.text: unconditional mustNotReveal conflicts with knowledge item "shop-strings"/),
            expect.stringMatching(/^knowledge\/shop-strings\/common: common knowledge item "shop-strings" has no acts scope in a multi-act game/),
            expect.stringMatching(/^knowledge\/shop-strings\/fact: common knowledge item "shop-strings" uses first-person wording \("I"\)/),
            expect.stringMatching(/^knowledge\/shop-strings\/line: common knowledge item "shop-strings" has character-specific speech \("We're out of"\)/),
        ]);
        // Clerk has shop-strings in doesNotKnow, and bartender's gated mustNotReveal[1] is conditional: neither warns.
        expect(relevant.some((m) => m.includes("clerk-talk"))).toBe(false);
        expect(relevant.some((m) => m.includes("mustNotReveal[1]"))).toBe(false);
        expect(relevant.some((m) => m.includes("scoped-tip"))).toBe(false);
    });

    it("warns on goals without ask that start with Talk to / Interview or name a role or stranger description instead of character.name", () => {
        const sal = e("character", { id: "bartender", name: "Sal", model: "character/c" });
        const mayor = e("character", { id: "mayor", name: "Mayor Hoot", model: "character/c" });
        const crow = e("character", { id: "crow1", name: "Sheryl Caw", model: "character/c", stranger: "Glamorous crow in pearls" });
        const act = e("act", {
            id: "1",
            name: "Act 1",
            goals: [
                { id: "g1", name: "Talk to the bartender" },
                { id: "g2", name: "Interview Mayor Hoot" },
                { id: "g3", name: "Win over the Mayor" },
                { id: "g4", name: "Win over the glamorous crow" },
                { id: "g5", name: "Talk to Sal", ask: false },
                { id: "g6", name: "Win over Mayor Hoot" },
                { id: "g7", name: "Win over the bartender", ask: "How do I impress Sal?" },
                { id: "g8", name: "Fix the guitar" },
            ],
        });
        const { warnings } = lintGame([...base, act, sal, mayor, crow, room("street", [])]);
        const askWarnings = warnings
            .filter((w) => w.object.kind === "act" && w.message.includes("has no ask field"))
            .map((w) => `${w.field}: ${w.message}`);
        expect(askWarnings).toEqual([
            expect.stringMatching(/^goals\[0\]\.name: goal "g1" starts with "Talk to" and has no ask field/),
            expect.stringMatching(/^goals\[1\]\.name: goal "g2" starts with "Interview" and has no ask field/),
            expect.stringMatching(/^goals\[2\]\.name: goal "g3" refers to "Mayor" without matching any character's name/),
            expect.stringMatching(/^goals\[3\]\.name: goal "g4" refers to "Glamorous crow" \(stranger description of "crow1"\)/),
        ]);
    });

    it("warns on third-person pronouns in character goals", () => {
        const bartender = e("character", {
            id: "bartender",
            name: "Sal",
            model: "character/c",
            goals: [
                { text: "Keep the bar running." },
                { text: "He wants to sell his old amp." },
                { text: "Protect her reputation." },
                { text: "Protect your reputation." },
            ],
        });
        const { warnings } = lintGame([...base, act1, bartender, room("street", [bell])]);
        const goalWarnings = warnings.filter((w) => w.message.includes("third-person")).map((w) => `${w.field}: ${w.message}`);
        expect(goalWarnings).toEqual([
            expect.stringMatching(/^goals\[1\]\.text: uses third-person "He" in character goal/),
            expect.stringMatching(/^goals\[2\]\.text: uses third-person "her" in character goal/),
        ]);
    });

    it("warns when pre-final-act brief or goals gate only with { not: { act: '3' } } and later acts exist", () => {
        const acts = [
            e("act", { id: "1", name: "Act 1", goals: [{ id: "g1", name: "G1" }], next: [{ act: "2" }] }),
            e("act", { id: "2", name: "Act 2", goals: [{ id: "g2", name: "G2" }], next: [{ act: "3" }] }),
            e("act", { id: "3", name: "Act 3", goals: [{ id: "g3", name: "G3" }], next: [{ act: "4a" }, { act: "4b" }] }),
            e("act", { id: "4a", name: "Act 4A", goals: [{ id: "g4a", name: "G4A" }] }),
            e("act", { id: "4b", name: "Act 4B", goals: [{ id: "g4b", name: "G4B" }] }),
        ];
        const bartender = e("character", {
            id: "bartender",
            name: "Sal",
            model: "character/c",
            briefs: [
                { when: [{ not: { act: "3" } }], text: "Still preparing for the festival." },
                { when: [{ not: { act: "3" } }, { not: { act: "4a" } }, { not: { act: "4b" } }], text: "Properly excluded." },
                { when: [{ not: { act: "1" } }], text: "After Act 1." },
                { when: [{ not: { act: "4a" } }], text: "Not ending A." },
            ],
            goals: [
                { when: [{ not: { act: "3" } }], text: "Book an opening band." },
                { when: [{ any: [{ act: "1" }, { act: "2" }] }], text: "Explicit early acts." },
            ],
        });
        const talk = e("conversation", {
            id: "bartender-talk",
            character: "bartender",
            entry: "improv",
            nodes: [
                improvNode({
                    brief: [{ when: [{ not: { act: "3" } }], text: "Node brief leaking into act 4." }],
                }),
            ],
        });
        const { warnings } = lintGame([...base, ...acts, bartender, talk, room("street", [])]);
        const leakWarnings = warnings
            .filter((w) => w.message.includes("also matches later act"))
            .map((w) => `${w.object.kind}/${w.object.id}/${w.field}: ${w.message}`);
        expect(leakWarnings).toEqual([
            'character/bartender/briefs[0].when[0]: gating with { not: { act: "3" } } also matches later acts "4a", "4b": list the intended acts explicitly or exclude the later acts too',
            'character/bartender/goals[0].when[0]: gating with { not: { act: "3" } } also matches later acts "4a", "4b": list the intended acts explicitly or exclude the later acts too',
            'conversation/bartender-talk/nodes[improv].brief[0].when[0]: gating with { not: { act: "3" } } also matches later acts "4a", "4b": list the intended acts explicitly or exclude the later acts too',
        ]);

        // When Act 3 is the final act (no Act 4), { not: { act: "3" } } does not leak and does not warn.
        const threeActs = [
            e("act", { id: "1", name: "Act 1", goals: [{ id: "g1", name: "G1" }], next: [{ act: "2" }] }),
            e("act", { id: "2", name: "Act 2", goals: [{ id: "g2", name: "G2" }], next: [{ act: "3" }] }),
            e("act", { id: "3", name: "Act 3", goals: [{ id: "g3", name: "G3" }] }),
        ];
        const threeRes = lintGame([...base, ...threeActs, bartender, talk, room("street", [])]);
        expect(threeRes.warnings.filter((w) => w.message.includes("also matches later act"))).toEqual([]);
    });
});

// Punland schema 1.90: offline navigability checks on character triggers and leaf goals.
describe("offline navigability (schema 1.90)", () => {
    const act1 = e("act", { id: "1", name: "Act 1", goals: [{ id: "g1", name: "Reach the goal" }] });
    const flag = e("flag", { id: "talked-flag" });
    const bellReachingG1 = {
        id: "bell",
        name: "Bell",
        verb: "Ring",
        target: { node: "bell" },
        walkTo: { x: 640, y: 600 },
        interactions: [{ verb: "look", effects: [{ reachGoal: "g1" }] }],
    };

    it("Rule A: errs when a progression character trigger has no ask, useItem, or give; passes with ask, give, or non-progression effects", () => {
        const aiOnlyTrigger = {
            id: "ai-only",
            condition: "the cat persuades the mayor",
            onFire: [{ effects: [{ set: "talked-flag", to: true }] }],
        };
        const aiOnlyChar = e("character", {
            id: "mayor",
            name: "Mayor",
            model: "character/c",
            triggers: [
                aiOnlyTrigger,
                {
                    id: "flavour-only",
                    condition: "the cat compliments his hat",
                    onFire: [{ effects: [{ say: "Why thank you.", by: "mayor" }] }],
                },
            ],
        });
        const bad = lintGame([...base, act1, flag, aiOnlyChar, room("street", [bellReachingG1])]);
        expect(bad.errors.map((f) => `${f.object.kind}/${f.object.id}/${f.field}: ${f.message}`)).toEqual([
            'character/mayor/triggers[0]: trigger "ai-only" advances the story but has no offline path: add "ask", "useItem", or a "give" effect',
        ]);

        // Adding `ask` resolves Rule A.
        const withAsk = e("character", {
            ...aiOnlyChar.object,
            triggers: [{ ...aiOnlyTrigger, ask: "Can we talk about the key?" }],
        });
        expect(lintGame([...base, act1, flag, withAsk, room("street", [bellReachingG1])]).errors).toEqual([]);

        // Having a `give` effect also resolves Rule A.
        const key = e("item", { id: "key", name: "Key", noUse: "No." });
        const withGive = e("character", {
            ...aiOnlyChar.object,
            triggers: [{ id: "give-key", condition: "asks for the key", onFire: [{ effects: [{ give: "key" }] }] }],
        });
        expect(lintGame([...base, act1, key, withGive, room("street", [bellReachingG1])]).errors).toEqual([]);
    });

    it("errs on empty/whitespace trigger ask and warns on stage directions in ask", () => {
        const mayor = e("character", {
            id: "mayor",
            name: "Mayor",
            model: "character/c",
            triggers: [
                {
                    id: "blank-ask",
                    condition: "asks nicely",
                    ask: "   ",
                    onFire: [{ effects: [{ set: "talked-flag", to: true }] }],
                },
                {
                    id: "stage-ask",
                    condition: "asks politely",
                    ask: "*bows* May I have the key?",
                    onFire: [{ effects: [{ set: "talked-flag", to: true }] }],
                },
            ],
        });
        const { errors, warnings } = lintGame([...base, act1, flag, mayor, room("street", [bellReachingG1])]);
        expect(errors.map((f) => `${f.field}: ${f.message}`)).toEqual(
            expect.arrayContaining([
                'triggers[0].ask: trigger "blank-ask": ask text is empty',
                'triggers[0]: trigger "blank-ask" advances the story but has no offline path: add "ask", "useItem", or a "give" effect',
            ]),
        );
        expect(warnings.some((w) => w.field === "triggers[1].ask" && w.message.includes("stage direction"))).toBe(true);
    });

    it("Rule B: errs on unguarded consumable useItem trap (absent or buried inside any) and passes with top-level has or ask fallback", () => {
        const brokenGuitar = e("item", { id: "broken-guitar", name: "Broken Guitar", noUse: "No." });
        const money = e("stat", { id: "money", name: "Money", start: 25 });
        const consumeSpot = {
            id: "workbench",
            name: "Workbench",
            verb: "Fix",
            target: { node: "bench" },
            walkTo: { x: 640, y: 600 },
            interactions: [
                { verb: "look", effects: [{ give: "broken-guitar" }, { reachGoal: "g1" }] },
                { verb: "use", item: "broken-guitar", effects: [{ take: "broken-guitar" }] },
            ],
        };

        // 1. Consumable useItem without { has } in when → error.
        const unguardedTrigger = {
            id: "asked-for-key",
            condition: "the cat asks for the key",
            useItem: "broken-guitar",
            onFire: [{ effects: [{ set: "talked-flag", to: true }] }],
        };
        const unguarded = e("character", {
            id: "mayor",
            name: "Mayor",
            model: "character/c",
            triggers: [unguardedTrigger],
        });
        const res1 = lintGame([...base, act1, flag, brokenGuitar, unguarded, room("street", [consumeSpot])]);
        expect(res1.errors.map((f) => `${f.field}: ${f.message}`)).toEqual([
            'triggers[0].useItem: trigger "asked-for-key" relies on consumable useItem "broken-guitar" without requiring it in "when" or providing an offline "ask" fallback',
        ]);

        // 2. Consumable useItem buried inside `any` (allowing a branch without carrying it) → error.
        const buriedTrigger = {
            id: "mended-guitar",
            condition: "pays for mending",
            when: [{ any: [{ has: "broken-guitar" }, { stat: "money", atLeast: 20 }] }],
            useItem: "broken-guitar",
            onFire: [{ effects: [{ set: "talked-flag", to: true }] }],
        };
        const buriedInAny = e("character", {
            ...unguarded.object,
            triggers: [buriedTrigger],
        });
        const res2 = lintGame([...base, act1, flag, brokenGuitar, money, buriedInAny, room("street", [consumeSpot])]);
        expect(res2.errors.map((f) => `${f.field}: ${f.message}`)).toEqual([
            'triggers[0].useItem: trigger "mended-guitar" relies on consumable useItem "broken-guitar" without requiring it in "when" or providing an offline "ask" fallback',
        ]);

        // 3. Adding top-level { has: "broken-guitar" } in `when` → passes.
        const guarded = e("character", {
            ...unguarded.object,
            triggers: [{ ...unguardedTrigger, when: [{ has: "broken-guitar" }] }],
        });
        expect(lintGame([...base, act1, flag, brokenGuitar, guarded, room("street", [consumeSpot])]).errors).toEqual([]);

        // 4. Adding an offline `ask` fallback → passes even without top-level { has }.
        const withFallback = e("character", {
            ...buriedInAny.object,
            triggers: [{ ...buriedTrigger, ask: "Can you mend my guitar?" }],
        });
        expect(lintGame([...base, act1, flag, brokenGuitar, money, withFallback, room("street", [consumeSpot])]).errors).toEqual([]);
    });

    it("Rule C: errs when a leaf goal is only reachable via an AI-only trigger, and passes once an offline path reaches it", () => {
        const act = e("act", {
            id: "1",
            name: "Act 1",
            goals: [
                {
                    id: "parent",
                    name: "Parent",
                    goals: [
                        { id: "offline-leaf", name: "Offline leaf" },
                        { id: "ai-only-leaf", name: "AI-only leaf" },
                    ],
                },
            ],
        });
        const bell = {
            id: "bell",
            name: "Bell",
            verb: "Ring",
            target: { node: "bell" },
            walkTo: { x: 640, y: 600 },
            interactions: [{ verb: "look", effects: [{ reachGoal: "offline-leaf" }] }],
        };
        const crowTrigger = {
            id: "convince-crow",
            condition: "the cat convinces the crow",
            onFire: [{ effects: [{ reachGoal: "ai-only-leaf" }] }],
        };
        const crow = e("character", {
            id: "crow",
            name: "Crow",
            model: "character/c",
            triggers: [crowTrigger],
        });
        const bad = lintGame([...base, act, crow, room("street", [bell])]);
        expect(bad.errors.map((f) => `${f.object.kind}/${f.object.id}/${f.field}: ${f.message}`)).toEqual(
            expect.arrayContaining([
                'character/crow/triggers[0]: trigger "convince-crow" advances the story but has no offline path: add "ask", "useItem", or a "give" effect',
                'act/1/goals[0].goals[1]: goal "ai-only-leaf" has no offline path to reach it',
            ]),
        );

        // Adding `ask` makes the trigger offline-navigable, satisfying both Rule A and Rule C.
        const fixedCrow = e("character", {
            ...crow.object,
            triggers: [{ ...crowTrigger, ask: "Will you let me pass?" }],
        });
        expect(lintGame([...base, act, fixedCrow, room("street", [bell])]).errors).toEqual([]);
    });

    it("Rule C: counts knowledge answers to openable questions as offline paths, and does not duplicate already-unreachable goals", () => {
        const act = e("act", {
            id: "1",
            name: "Act 1",
            goals: [{ id: "find-secret", name: "Find the secret" }],
        });
        const q = e("question", { id: "q-secret", text: "What is the secret?", opensWhen: [] });
        const k = e("knowledge", {
            id: "k-secret",
            answers: ["q-secret"],
            fact: "The cellar holds the secret.",
            line: "Check the cellar.",
            effects: [{ reachGoal: "find-secret" }],
        });
        const bartender = e("character", {
            id: "bartender",
            name: "Bartender",
            model: "character/c",
            knows: ["k-secret"],
        });
        expect(lintGame([...base, act, q, k, bartender, room("street", [])]).errors).toEqual([]);

        // A goal nothing reaches at all is already caught as unreachable, not duplicated as an offline-path error.
        const twoGoals = e("act", {
            id: "1",
            name: "Act 1",
            goals: [
                { id: "reached", name: "Reached" },
                { id: "never-reached", name: "Never reached" },
            ],
        });
        const bell = {
            id: "bell",
            name: "Bell",
            verb: "Ring",
            target: { node: "bell" },
            walkTo: { x: 640, y: 600 },
            interactions: [{ verb: "look", effects: [{ reachGoal: "reached" }] }],
        };
        const unreachedRes = lintGame([...base, twoGoals, room("street", [bell])]);
        expect(unreachedRes.errors.some((f) => f.message.includes("has no offline path"))).toBe(false);
        expect(unreachedRes.errors.some((f) => f.message.includes("never-reached"))).toBe(true);
    });
});
