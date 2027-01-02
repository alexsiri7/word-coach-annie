import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { buildSync, transformSync } from "esbuild";
import { describe, expect, it } from "vitest";
import { bundleFile, bundleFilesOf, conversationFiles, objectsOf } from "@/lib/game/bundle";
import { exportGame, sheetOf } from "@/lib/game/export";
import { readManifest, SUPPORTED_SCHEMA } from "@/lib/game/punland/content/manifest";
import { PROTAGONIST } from "@/lib/game/punland/content/protagonist";
import { readSheet, type ReadConditions, type ReadHints } from "@/lib/game/punland/content/sheets";
import { Field, readContent, type ContentFiles, type ContentIssue, type Known } from "@/lib/game/punland/content/validate";
import type { Condition } from "@/lib/game/punland/domain";
import {
    CONDITION_NAMES,
    EFFECT_NAMES,
    GameObjectEntrySchema,
    type GameObjectEntry,
    type GameObjectKind,
    type ImprovNode,
} from "@/schemas/game-objects";

/**
 * Round-trip tests: Punland content -> Annie's GameObjectEntrySchema -> exportGame -> Punland's
 * readContent (#1868). Guards against silent drift between Punland's content validator and Annie's
 * hand-mirrored schemas/game-objects.ts: every field Punland accepts must survive parsing and
 * export untouched, and nothing valid in Punland may be refused or dropped.
 */

const ROOM_FILE = /^content\/rooms\/([^/]+)\.json$/;
const CONVERSATION_FILE = /^content\/conversations\/([^/]+)\.json$/;

const describeIssue = ({ file, field, message }: ContentIssue) => `${file}${field ? ` ${field}` : ""}: ${message}`;

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

const FIXTURE_DIR = process.env.PUNLAND_FIXTURES_OUT || join(process.cwd(), "src/__tests__/punland-fixtures");
const FIXTURE_PATH = join(FIXTURE_DIR, "content.ts.raw");

/** Loads Punland's pinned unit-test content fixture fetched by scripts/punland-validator.mjs --with-fixtures. */
function loadPunlandFixtureFiles(fixturePath = FIXTURE_PATH): ContentFiles {
    let source: string;
    try {
        source = readFileSync(fixturePath, "utf8");
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            throw new Error(
                `Punland test fixture not found at ${fixturePath}. ` +
                    `Run "node scripts/punland-validator.mjs --with-fixtures" to fetch it ` +
                    `(or check whether alexsiri7/punland moved frontend/tests/unit/fixtures/content.ts).`,
            );
        }
        throw error;
    }
    const { code } = transformSync(source, { loader: "ts", format: "cjs" });
    const mod: { exports: Record<string, unknown> } = { exports: {} };
    const loadContent = (files: ContentFiles) => {
        const result = readContent(files);
        if (!result.content) throw new Error(result.issues.map(describeIssue).join("\n"));
        return result.content;
    };
    const fakeRequire = (id: string) => {
        if (id.endsWith("/src/content")) return { loadContent };
        throw new Error(`Unexpected runtime import "${id}" in Punland fixture`);
    };
    vm.runInNewContext(code, { module: mod, exports: mod.exports, require: fakeRequire, structuredClone });
    const files = mod.exports.files;
    if (!isRecord(files)) throw new Error("Punland fixture did not export a `files` record");
    return files as ContentFiles;
}

/** Reads the compile-time-checked EFFECTS or CONDITIONS table from Punland's pinned validate.ts. */
function punlandValidatorKinds(table: "EFFECTS" | "CONDITIONS"): string[] {
    const source = readFileSync(join(process.cwd(), "src/lib/game/punland/content/validate.ts"), "utf8");
    const match = new RegExp(`const\\s+${table}\\s*=\\s*kindsOf<[^>]+>\\(\\)\\(\\[([\\s\\S]*?)\\]\\)`).exec(source);
    if (!match) throw new Error(`Could not find ${table} table in Punland validate.ts`);
    return [...match[1].matchAll(/['"]([A-Za-z0-9_]+)['"]/g)].map((m) => m[1]);
}

function asRecord(file: string, value: unknown): Record<string, unknown> {
    if (!isRecord(value)) throw new Error(`${file}: expected a JSON object`);
    return value;
}

function asArray(file: string, key: string, value: unknown): unknown[] {
    if (!Array.isArray(value)) throw new Error(`${file} ${key}: expected an array`);
    return value;
}

function assertOnlyKeys(file: string, obj: Record<string, unknown>, allowed: readonly string[]): void {
    const unexpected = Object.keys(obj).filter((k) => !allowed.includes(k));
    if (unexpected.length > 0) {
        throw new Error(`${file}: unmodeled top-level field(s): ${unexpected.join(", ")}`);
    }
}

/**
 * Parses one raw object through Annie's GameObjectEntrySchema; any field Annie does not model
 * throws with its exact file, kind, id and field path.
 */
function parseEntry(file: string, kind: GameObjectKind, object: unknown): GameObjectEntry {
    const parsed = GameObjectEntrySchema.safeParse({ kind, object });
    if (parsed.success) return parsed.data;
    const id = isRecord(object) && typeof object.id === "string" ? ` "${object.id}"` : "";
    const problems = parsed.error.issues.map((issue) => {
        const path = issue.path
            .slice(1)
            .map((seg) => (typeof seg === "number" ? `[${seg}]` : seg))
            .join(".")
            .replace(/\.\[/g, "[");
        return `${file} (${kind}${id})${path ? ` at ${path}` : ""}: ${issue.message}`;
    });
    throw new Error(problems.join("\n"));
}

/**
 * Fills Annie's sheet-only defaults on a Punland improv node only when those fields are absent,
 * preserving every field Punland wrote (including any unknown field, so strictObject refuses it).
 * `persona` and `canned` must be non-empty because Punland's `sheets.ts` (#524), run by
 * `readContent` over exported `characters/<id>.json` sheets, requires non-empty `sheet` and `canned`.
 */
function withImprovSheetDefaults(node: unknown): unknown {
    if (!isRecord(node) || node.type !== "improv") return node;
    return {
        persona: "A dry, unhurried character.",
        situation: [],
        knows: [],
        mustNotReveal: [],
        mustSay: [],
        escalation: [],
        outcomes: [],
        canned: "Busy night, kid.",
        ...node,
    };
}

/**
 * Turns a Punland ContentFiles map into Annie GameObjectEntrys, strictly validating every file,
 * top-level key and object through GameObjectEntrySchema.
 */
function punlandFilesToEntries(files: ContentFiles): GameObjectEntry[] {
    const entries: GameObjectEntry[] = [];
    const seen = new Set<string>();

    const worldsFile = asRecord("content/worlds.json", files["content/worlds.json"]);
    assertOnlyKeys("content/worlds.json", worldsFile, ["worlds"]);
    seen.add("content/worlds.json");
    const worlds = asArray("content/worlds.json", "worlds", worldsFile.worlds);
    for (const world of worlds) entries.push(parseEntry("content/worlds.json", "world", world));

    const itemsFile = asRecord("content/items.json", files["content/items.json"]);
    assertOnlyKeys("content/items.json", itemsFile, ["start", "items"]);
    seen.add("content/items.json");
    const startItems = asArray("content/items.json", "start", itemsFile.start);
    const itemsRecord = asRecord("content/items.json items", itemsFile.items);
    for (const [id, item] of Object.entries(itemsRecord)) {
        entries.push(parseEntry("content/items.json", "item", { id, ...asRecord(`content/items.json items.${id}`, item) }));
    }

    const charactersFile = asRecord("content/characters.json", files["content/characters.json"]);
    assertOnlyKeys("content/characters.json", charactersFile, ["protagonist", "characters"]);
    seen.add("content/characters.json");
    const rawProtagonist = asRecord("content/characters.json protagonist", charactersFile.protagonist);
    assertOnlyKeys("content/characters.json protagonist", rawProtagonist, ["name", "model"]);
    for (const character of asArray("content/characters.json", "characters", charactersFile.characters)) {
        entries.push(parseEntry("content/characters.json", "character", character));
    }

    let says: unknown[] | undefined;
    if (files["content/says.json"] !== undefined) {
        const saysFile = asRecord("content/says.json", files["content/says.json"]);
        assertOnlyKeys("content/says.json", saysFile, ["says"]);
        seen.add("content/says.json");
        says = asArray("content/says.json", "says", saysFile.says);
    }

    const firstWorld = worlds[0];
    const startRoom = isRecord(firstWorld) ? firstWorld.start : undefined;
    entries.push(
        parseEntry("manifest.json", "game", {
            id: "game",
            name: "Punland Roundtrip",
            start: { room: startRoom, items: startItems },
            protagonist: { name: PROTAGONIST.name, ...rawProtagonist },
            ...(says !== undefined && { says }),
        }),
    );

    const objectsFile = asRecord("content/objects.json", files["content/objects.json"]);
    assertOnlyKeys("content/objects.json", objectsFile, ["objects"]);
    seen.add("content/objects.json");
    for (const prop of asArray("content/objects.json", "objects", objectsFile.objects)) {
        entries.push(parseEntry("content/objects.json", "object", prop));
    }

    const statsFile = asRecord("content/stats.json", files["content/stats.json"]);
    assertOnlyKeys("content/stats.json", statsFile, ["stats"]);
    seen.add("content/stats.json");
    for (const stat of asArray("content/stats.json", "stats", statsFile.stats)) {
        entries.push(parseEntry("content/stats.json", "stat", stat));
    }

    const actsFile = asRecord("content/acts.json", files["content/acts.json"]);
    assertOnlyKeys("content/acts.json", actsFile, ["acts"]);
    seen.add("content/acts.json");
    for (const act of asArray("content/acts.json", "acts", actsFile.acts)) {
        entries.push(parseEntry("content/acts.json", "act", act));
    }

    if (files["content/knowledge.json"] !== undefined) {
        const knowledgeFile = asRecord("content/knowledge.json", files["content/knowledge.json"]);
        assertOnlyKeys("content/knowledge.json", knowledgeFile, ["questions", "knowledge"]);
        seen.add("content/knowledge.json");
        for (const question of asArray("content/knowledge.json", "questions", knowledgeFile.questions)) {
            entries.push(parseEntry("content/knowledge.json", "question", question));
        }
        for (const knowledge of asArray("content/knowledge.json", "knowledge", knowledgeFile.knowledge)) {
            entries.push(parseEntry("content/knowledge.json", "knowledge", knowledge));
        }
    }

    if (files["content/instruments.json"] !== undefined) {
        const instrumentsFile = asRecord("content/instruments.json", files["content/instruments.json"]);
        assertOnlyKeys("content/instruments.json", instrumentsFile, ["instruments"]);
        seen.add("content/instruments.json");
        for (const instrument of asArray("content/instruments.json", "instruments", instrumentsFile.instruments)) {
            entries.push(parseEntry("content/instruments.json", "instrument", instrument));
        }
    }

    if (files["content/rankings.json"] !== undefined) {
        const rankingsFile = asRecord("content/rankings.json", files["content/rankings.json"]);
        assertOnlyKeys("content/rankings.json", rankingsFile, ["rankings"]);
        seen.add("content/rankings.json");
        for (const ranking of asArray("content/rankings.json", "rankings", rankingsFile.rankings)) {
            entries.push(parseEntry("content/rankings.json", "ranking", ranking));
        }
    }

    if (files["content/watches.json"] !== undefined) {
        const watchesFile = asRecord("content/watches.json", files["content/watches.json"]);
        assertOnlyKeys("content/watches.json", watchesFile, ["watches"]);
        seen.add("content/watches.json");
        for (const watch of asArray("content/watches.json", "watches", watchesFile.watches)) {
            entries.push(parseEntry("content/watches.json", "watch", watch));
        }
    }

    if (files["content/weeks.json"] !== undefined) {
        const weeksFile = asRecord("content/weeks.json", files["content/weeks.json"]);
        seen.add("content/weeks.json");
        entries.push(parseEntry("content/weeks.json", "weeks", { id: "weeks", ...weeksFile }));
    }

    for (const [path, raw] of Object.entries(files)) {
        if (seen.has(path)) continue;
        const roomMatch = ROOM_FILE.exec(path);
        if (roomMatch) {
            seen.add(path);
            entries.push(parseEntry(path, "room", { id: roomMatch[1], ...asRecord(path, raw) }));
            continue;
        }
        const convMatch = CONVERSATION_FILE.exec(path);
        if (convMatch) {
            seen.add(path);
            const conv = asRecord(path, raw);
            const nodes = Array.isArray(conv.nodes) ? conv.nodes.map(withImprovSheetDefaults) : conv.nodes;
            entries.push(parseEntry(path, "conversation", { id: convMatch[1], ...conv, nodes }));
            continue;
        }
        if (path.startsWith("content/")) {
            throw new Error(`Unmodeled Punland content file: "${path}"`);
        }
    }

    return entries;
}

/** Runs Punland input -> Annie schema -> exportGame -> Punland readContent and checks equality. */
function roundTrip(files: ContentFiles) {
    const input = readContent(files);
    expect(input.issues, `Punland refused input:\n${input.issues.map(describeIssue).join("\n")}`).toEqual([]);
    expect(input.content).not.toBeNull();

    const entries = punlandFilesToEntries(files);

    const exported = exportGame(entries, { errors: [], warnings: [] });
    if ("refused" in exported) {
        throw new Error(`Annie exportGame refused Punland content:\n${exported.refused.join("\n")}`);
    }

    const exportedFiles: ContentFiles = Object.fromEntries(
        exported.bundle.files.map((f) => [f.path, JSON.parse(f.content)]),
    );
    const output = readContent(exportedFiles);
    expect(output.issues, `Punland refused exported bundle:\n${output.issues.map(describeIssue).join("\n")}`).toEqual([]);
    expect(output.content).not.toBeNull();

    // The export always carries the character sheets, whose parts Punland now reads too; a fixture without them has none to compare.
    const { sheets, ...rest } = output.content!;
    expect(input.content!.sheets ? { ...rest, sheets } : rest).toEqual(input.content);
    return { entries, exported: exported.bundle, input: input.content!, output: output.content! };
}

/** Collects every effect and condition object key used anywhere inside `files`. */
function collectRuleKeys(files: ContentFiles): { effects: Set<string>; conditions: Set<string> } {
    const effects = new Set<string>();
    const conditions = new Set<string>();

    const walkCondition = (cond: unknown) => {
        if (!isRecord(cond)) return;
        for (const [k, v] of Object.entries(cond)) {
            conditions.add(k);
            if (k === "not") walkCondition(v);
            if (k === "any" && Array.isArray(v)) v.forEach(walkCondition);
        }
    };
    const walkEffects = (list: unknown) => {
        if (!Array.isArray(list)) return;
        for (const item of list) {
            if (!isRecord(item)) continue;
            for (const k of Object.keys(item)) {
                if (k === "gesture" && "say" in item) continue;
                effects.add(k);
            }
            if (Array.isArray(item.onWritten)) walkEffects(item.onWritten);
        }
    };
    const walk = (value: unknown) => {
        if (Array.isArray(value)) {
            value.forEach(walk);
            return;
        }
        if (!isRecord(value)) return;
        for (const [k, v] of Object.entries(value)) {
            if (k === "effects" || k === "onQuit" || k === "onStart" || k === "onClose") {
                if (Array.isArray(v) && v.every((item) => isRecord(item) && !("effects" in item))) {
                    walkEffects(v);
                } else {
                    walk(v);
                }
            } else if (
                k === "when" ||
                k === "presentWhen" ||
                k === "unlockWhen" ||
                k === "opensWhen" ||
                k === "closesWhen" ||
                k === "requires" ||
                k === "stays" ||
                k === "startWith" ||
                k === "happyWhen" ||
                k === "if"
            ) {
                if (Array.isArray(v)) v.forEach(walkCondition);
            } else {
                walk(v);
            }
        }
    };
    walk(files);
    return { effects, conditions };
}

/**
 * Valid Punland content exercising every effect, condition, content file, room feature, and
 * dialogue node type that Punland's validator accepts at the pinned commit.
 */
function fullFeatureFixture(): ContentFiles {
    const metresFloor = [
        { x: -3, z: -2 },
        { x: 3, z: -2 },
        { x: 3, z: 0 },
        { x: -3, z: 0 },
    ];
    const sceneFloor = [
        { x: 0, y: 500 },
        { x: 1000, y: 500 },
        { x: 1000, y: 600 },
        { x: 0, y: 600 },
    ];

    return {
        "content/worlds.json": {
            worlds: [
                { id: "street", name: "Street", start: "pub" },
                {
                    id: "dream",
                    name: "Dream",
                    start: "dream",
                    locked: "Not yet.",
                    unlockWhen: [{ flag: "dream-open", is: true }, { not: { flag: "dream-blocked" } }],
                },
            ],
        },
        "content/items.json": {
            start: ["guitar"],
            items: {
                guitar: {
                    name: "Guitar",
                    noUse: "Not here.",
                    model: "object/guitar",
                    uses: [
                        {
                            item: "hat",
                            when: [{ has: "guitar" }, { pickedUp: "hat" }],
                            effects: [{ say: "Fits the case." }, { give: "badge" }],
                        },
                    ],
                    onUse: [
                        {
                            when: [{ world: "street" }, { not: { wearing: "hat" } }],
                            effects: [{ wear: "hat" }, { takeOff: "hat" }, { goTo: "alley", at: { x: 0, z: -1 }, via: "alley-door" }],
                        },
                        {
                            when: [{ world: "dream" }],
                            effects: [{ caption: "Later.", ms: 1200 }, { snap: "Us", ms: 1200 }, { goBack: true }, { enterWorld: "street" }],
                        },
                    ],
                },
                hat: { name: "Hat", noUse: "Not the hat." },
                badge: { name: "Badge", noUse: "Not the badge." },
            },
        },
        "content/characters.json": {
            protagonist: { name: "Paws Anka", model: "character/protagonist" },
            characters: [
                {
                    id: "bartender",
                    name: "Bartender",
                    model: "character/bartender",
                    givesHints: true,
                    knows: ["pub-secret"],
                    doesNotKnow: ["common-rumour"],
                    playerObjective: "Win a slot on the stage.",
                    briefs: [
                        { text: "Keep it brief." },
                        { when: [{ act: "one" }, { shown: "sub-goal" }], text: "Mention the back alley." },
                    ],
                    triggers: [
                        {
                            id: "shown-guitar",
                            condition: "the player showed their guitar",
                            when: [{ has: "guitar" }, { known: "pub-secret" }, { named: "bartender" }, { any: [{ talked: "bartender" }, { goal: "sub-goal" }] }],
                            notYet: [
                                { when: [{ not: { has: "guitar" } }], text: "He has not brought his guitar yet." },
                                { text: "He does not know the stage secret yet." },
                            ],
                            onFire: [
                                {
                                    effects: [
                                        { say: "Nice axe.", by: "bartender", gesture: "nod", mood: "smug" },
                                        { changeStat: "fame", by: 5 },
                                        { set: "dream-open", to: true },
                                    ],
                                },
                            ],
                            line: "Nice axe.",
                            useItem: "guitar",
                        },
                    ],
                    plays: [{ instrument: "drums", skill: 4, raises: [{ stat: "fame", by: 10 }] }],
                    stays: [{ stat: "fame", atLeast: 0 }],
                    onQuit: [{ say: "I'm out.", by: "bartender" }],
                    personality: {
                        caresAbout: ["big crowds", "steady rhythm"],
                        dislikes: ["crow"],
                        happyWhen: [{ flag: "dream-open" }],
                        grumbles: ["The room feels a little quiet lately."],
                    },
                },
                {
                    id: "crow",
                    name: "Sheryl Caw",
                    model: "character/crow",
                    plays: [{ instrument: "bass", skill: 5 }],
                },
            ],
        },
        "content/objects.json": {
            objects: [
                { id: "plate", name: "Plate", model: "object/plate" },
                { id: "flyer", name: "Flyer", model: "object/flyer" },
            ],
        },
        "content/stats.json": {
            stats: [
                { id: "fame", name: "Fame", start: 10 },
                { id: "style", name: "Style", start: 5, hidden: true },
                { id: "total", name: "Total", sumOf: ["fame", "style"] },
                { id: "weight", name: "Weight", start: 7, hidden: true, plusCarried: { guitar: 2 } },
            ],
        },
        "content/acts.json": {
            acts: [
                {
                    id: "one",
                    name: "Act One",
                    goals: [
                        {
                            id: "main-goal",
                            name: "Play the pub",
                            ask: "How do I play here?",
                            hints: [
                                { after: { steps: 3 }, text: "Chat with the locals behind the bar." },
                                { after: { steps: 6, asks: 2 }, text: "Show the bartender your guitar." },
                            ],
                            goals: [
                                {
                                    id: "sub-goal",
                                    name: "Talk to the bartender",
                                    hidden: true,
                                    opens: ["encore-goal"],
                                    ask: false,
                                    onReach: [
                                        {
                                            when: [{ stat: "fame", atLeast: { stat: "style", plus: 1 } }],
                                            effects: [{ addGoal: "encore-goal" }, { ask: "where-stage" }, { learn: "pub-secret" }],
                                        },
                                    ],
                                },
                                { id: "encore-goal", name: "Play an encore", hidden: true },
                            ],
                        },
                    ],
                    next: [
                        {
                            act: "two",
                            when: [
                                { highest: "fame", among: ["fame", "style"], tie: "recent" },
                                { rank: "charts", entry: "paws", atMost: 2 },
                            ],
                        },
                        { act: "two" },
                    ],
                },
                {
                    id: "two",
                    name: "Act Two",
                    goals: [{ id: "finale", name: "Headline" }],
                    startWith: [
                        { has: "guitar" },
                        { flag: "dream-open" },
                        { stat: "fame", atLeast: 10 },
                        { visited: "pub" },
                        { known: "pub-secret" },
                    ],
                    start: { room: "alley", at: { x: 0, z: -1 } },
                    onStart: [{ say: "Act two begins.", mood: "curious" }, { converse: "intro", at: "start", play: "cutscene" }],
                },
            ],
        },
        "content/knowledge.json": {
            questions: [
                {
                    id: "where-stage",
                    text: "Where is the stage?",
                    opensWhen: [{ visited: "pub" }],
                    closesWhen: [{ flag: "stage-found" }],
                },
            ],
            knowledge: [
                {
                    id: "pub-secret",
                    answers: ["where-stage", "main-goal"],
                    fact: "The stage is downstairs.",
                    line: "Downstairs, {protagonist}.",
                    effects: [{ set: "stage-found", to: true }],
                    useItems: ["guitar"],
                },
                {
                    id: "common-rumour",
                    answers: ["where-stage"],
                    fact: "Everyone plays the pub.",
                    line: "Everyone plays the pub.",
                    common: true,
                    acts: ["one"],
                },
            ],
        },
        "content/instruments.json": {
            instruments: [
                { id: "drums", name: "Drums", clip: "drum" },
                { id: "bass", name: "Bass", clip: "bass" },
            ],
        },
        "content/rankings.json": {
            rankings: [
                {
                    id: "charts",
                    name: "Top Charts",
                    entries: [
                        { id: "paws", name: "Paws Anka", player: true, score: [{ value: { stat: "total", plus: 5 } }] },
                        {
                            id: "crow-band",
                            name: "The Crows",
                            character: "crow",
                            score: [
                                { when: [{ flag: "dream-open" }], value: 50, name: "{band} & The Crows" },
                                { value: { stat: "fame" } },
                            ],
                        },
                        { id: "rivals", name: "The Rivals", score: [{ value: 25 }] },
                    ],
                },
            ],
        },
        "content/watches.json": {
            watches: [
                {
                    id: "band-ready",
                    when: [
                        { inBand: "bartender" },
                        { bandHas: "drums", skill: 3 },
                        { bandSize: { atLeast: 1, atMost: 3 } },
                        { ago: { flag: "dream-open" }, steps: 2 },
                        { ago: { talked: "bartender" }, steps: 1, of: "week" },
                        { ago: { flag: "dream-open" }, steps: 2, of: "day" },
                        { ago: { shown: "sub-goal" }, steps: 3, of: "fame" },
                        { week: { atLeast: 1, atMost: 4 } },
                        { day: { atLeast: 1, atMost: 6 } },
                        { showNight: true },
                        { dayOver: true },
                        { ran: "pub" },
                    ],
                    effects: [{ announce: "Band ready!", at: "goals" }, { announce: "Check bag!", at: "bag" }, { announce: "Dream!", at: "dream" }],
                    repeat: true,
                },
            ],
        },
        "content/weeks.json": {
            actions: 6,
            unit: "days",
            show: { room: "pub", hotspot: "bench" },
            from: { act: "two" },
            until: { flag: "dream-open" },
            nudge: "Time to play this week's show, {protagonist}!",
            onClose: [{ when: [{ week: { atLeast: 1 } }], effects: [{ changeStat: "fame", by: { stat: "total", times: 2, plus: 5, max: 50 } }] }],
            day: {
                endLine: "Long day, {protagonist}. Time to sleep.",
                sleep: { room: "pub", at: { x: 0, z: -1 } },
                morningLine: "A brand new morning.",
                fadeMs: 500,
                onEnd: [{ when: [{ day: { atLeast: 1 } }], effects: [{ changeStat: "fame", by: 1 }] }],
                onMorning: [{ when: [{ flag: "dream-open" }], effects: [{ say: "Ready for the day." }] }],
                startWith: [{ effects: [{ say: "Day one begins." }] }],
            },
            director: {
                ranking: "charts",
                rival: "rivals",
                scores: ["fame"],
                maxSwing: 15,
                maxLeaves: 1,
                maxJoins: 1,
                maxMoves: 3,
                minBand: 1,
                ignoreSteps: 6,
                scoreBands: { rising: 200, strong: 500, huge: 900 },
                recruitable: [{ character: "crow", instrument: "bass", when: [{ flag: "dream-open" }] }],
                news: {
                    quiet: ["A quiet week on the circuit."],
                    leave: ["{character} stepped away from the band."],
                },
            },
        },
        "content/conversations/intro.json": {
            id: "intro",
            character: "bartender",
            entry: "start",
            play: "chat",
            nodes: [
                {
                    id: "start",
                    type: "line",
                    speaker: "bartender",
                    text: "Welcome, {protagonist}.",
                    next: "reply",
                    play: "room",
                    gesture: "wave",
                    mood: "curious",
                },
                {
                    id: "reply",
                    type: "choice",
                    options: [
                        { text: "Join my band.", when: [{ not: { inBand: "bartender" } }], next: "act-node" },
                        { text: "See you.", next: null },
                    ],
                },
                {
                    id: "act-node",
                    type: "action",
                    effects: [{ join: "bartender", as: "drums" }, { leave: "bartender" }, { startDay: true }, { endDay: true }, { sleep: true }, { prompt: "Shall we?", options: [{ text: "Yes", when: [{ flag: "door-open" }], effects: [{ say: "Yes." }] }, { text: "Not now", effects: [] }] }],
                    next: "check",
                },
                {
                    id: "check",
                    type: "branch",
                    if: [{ flag: "dream-open" }],
                    then: "chat-improv",
                    else: null,
                },
                {
                    id: "chat-improv",
                    type: "improv",
                    outcomes: [
                        {
                            id: "agreed",
                            when: "the bartender agrees",
                            requires: [{ has: "guitar" }],
                            line: "Deal.",
                            useItem: "badge",
                            effects: [{ reachGoal: "sub-goal" }],
                            next: null,
                        },
                    ],
                    fallback: {
                        line: "Busy night.",
                        effects: [{ say: "Later." }],
                        next: null,
                    },
                },
            ],
        },
        "content/rooms/pub.json": {
            world: "street",
            model: "scene/pub",
            label: "THE PUB",
            place: { verb: "In", name: "the pub" },
            hint: "Look around, {protagonist}.",
            hints: [
                { when: [{ bandNamed: true }, { songs: { atLeast: 1, atMost: 3 } }], text: "{band} already has a song ready." },
            ],
            music: "music/pub-jukebox",
            ambience: "ambience/pub-murmur",
            chatter: [{ id: "bar-talk", between: ["bartender", "crow"], when: [{ bandNamed: true }], lines: [{ by: "bartender", say: "Quiet night." }, { by: "crow", say: "Was." }], once: true, everyMs: 20000 }],
            camera: { follow: true, bounds: { minX: -2, maxX: 2, minZ: -1.5, maxZ: 0 } },
            start: { x: 0, z: -1 },
            walkable: metresFloor,
            props: [{ object: "plate", at: "hatch", state: "full" }],
            onStart: [
                {
                    effects: [
                        { fade: "out", ms: 400, colour: "black" },
                        { hide: "player" },
                        { show: "player", at: { x: 0, z: -1 } },
                        { fade: "in", ms: 400, colour: "white" },
                        { sound: "sfx/crowd-cheer" },
                        { music: "music/pub-theme", ms: 500 },
                        { music: null },
                        { propState: "empty", at: "table-1" },
                    ],
                },
            ],
            hotspots: [
                {
                    id: "pub-door",
                    name: "Alley door",
                    verb: "Go out",
                    target: { node: "pub_door" },
                    walkTo: { x: -2, z: -1 },
                    door: true,
                    interactions: [
                        {
                            verb: "go",
                            clip: "open_door",
                            effects: [{ goTo: "alley", at: { x: 0, z: -1 }, via: "alley-door" }],
                        },
                    ],
                },
                {
                    id: "chart-board",
                    name: "Chart board",
                    verb: "Check",
                    target: { node: "chart_board" },
                    walkTo: { x: -1, z: -1 },
                    board: "charts",
                    size: 5,
                    interactions: [
                        {
                            verb: "look",
                            clip: "look",
                            effects: [{ showRanking: "charts" }],
                        },
                    ],
                },
                {
                    id: "bench",
                    name: "Bench",
                    verb: "Sit on",
                    target: { node: "bench" },
                    walkTo: { x: 0, z: -1.5 },
                    interactions: [
                        {
                            verb: "sit",
                            effects: [{ sit: "bench_1" }, { wait: 250 }, { stand: true }, { lie: "bench_1", stay: "Comfy here." }, { stand: true }, { connect: [{ id: "a", name: "A photo", picture: "pictures/pub/a.webp" }, { id: "b", name: "B photo", picture: "pictures/pub/b.webp" }], links: [["a", "b"]], onSolved: [{ say: "Tied." }] }, { nameBand: true }, { closeWeek: true }],
                        },
                    ],
                },
                {
                    id: "bartender",
                    name: "Bartender",
                    verb: "Talk to",
                    target: {
                        entity: "bartender",
                        at: { x: 1, z: -1 },
                        faces: { x: 0, z: -1 },
                        via: "pub-door",
                        patrol: {
                            path: [
                                { x: 1.5, z: -1 },
                                { at: { x: 2, z: -1 }, clip: "pickup", faces: "camera", hold: "plate" },
                                { at: { x: 1, z: -1.5 }, seat: "stool_1", putAway: true },
                                { at: { x: 0.5, z: -1.5 }, pickUp: "hatch" },
                                {
                                    at: { x: 1.2, z: -1.2 },
                                    putDown: { object: "plate", at: "table-1", state: "full", becomes: "empty", afterMs: 40000 },
                                },
                                { at: { x: 1.4, z: -1.2 }, propState: { state: "half", at: "table-1" } },
                            ],
                            pauseMs: 1200,
                            clip: "lean",
                        },
                    },
                    walkTo: { x: 0.5, z: -1 },
                    interactions: [
                        {
                            verb: "talk",
                            effects: [
                                { chat: "bartender" },
                                { expression: "surprised", by: "bartender" },
                                { expression: "neutral" },
                                { face: "player", by: "bartender" },
                                { face: "camera", by: "bartender" },
                                { face: { x: 0, z: -1 }, by: "bartender" },
                                { gesture: "clap", by: "bartender" },
                                { perform: "drum", by: "bartender" },
                                { perform: null, by: "bartender" },
                                { hold: "plate", by: "bartender" },
                                { putAway: true, by: "bartender" },
                                { zoom: "bartender" },
                                { zoomOut: true },
                                { dollyZoom: "player", ms: 1500 },
                                { zoomOut: true },
                                { pullBack: "wide", ms: 6000 },
                                { zoomOut: true },
                                { closeChat: true },
                                { smoke: ["bartender"], ms: 900 },
                                { recruitCard: "bartender" },
                                { showArticle: true },
                                { arrangeComplaints: true },
                                { lookout: true },
                                { sing: "La.", along: "bartender" },
                                { sing: "La la.", along: "bartender", chorus: true },
                                { move: "player", from: { x: 0, z: -1 }, to: { x: 0.5, z: -1 } },
                                { exit: "bartender", via: "pub-door" },
                                { enter: "bartender", via: "pub-door", to: { x: 1, z: -1 } },
                                { talk: "bartender" },
                            ],
                        },
                    ],
                },
                {
                    id: "crow",
                    name: "Sheryl Caw",
                    verb: "Talk to",
                    target: {
                        entity: "crow",
                        at: { x: 2, z: -1.5 },
                        pose: "sit",
                        seat: "crow_stool",
                        faces: "camera",
                        visit: { via: "pub-door", stayMs: 10000, awayMs: 5000 },
                    },
                    walkTo: { x: 1.5, z: -1.5 },
                    presentWhen: [{ gathered: "melody" }],
                    interactions: [
                        {
                            verb: "look",
                            effects: [
                                {
                                    compose: 2,
                                    essentials: ["crow", "flyer"],
                                    spots: [{ x: -1, z: -1, pose: "sit" }, { x: 1, z: -1, pose: "play" }],
                                    onWritten: [{ set: "dream-open", to: true }, { say: "{band} wrote a hit!" }],
                                },
                                { sing: "La la la." },
                            ],
                        },
                    ],
                },
                {
                    id: "flyer",
                    name: "Flyer",
                    verb: "Pick up",
                    target: { entity: "flyer", at: { x: -1.5, z: -1.5 } },
                    walkTo: { x: -1.5, z: -1 },
                    interactions: [
                        {
                            verb: "pickup",
                            clip: "pickup",
                            effects: [{ gather: "melody" }, { pickUp: "hat" }, { take: "hat" }],
                        },
                    ],
                },
            ],
        },
        "content/rooms/alley.json": {
            world: "street",
            model: "scene/alley",
            label: "ALLEY",
            place: { verb: "In", name: "the alley" },
            hint: "",
            start: { x: 0, z: -1 },
            walkable: metresFloor,
            hotspots: [
                {
                    id: "alley-door",
                    name: "Pub door",
                    verb: "Go in",
                    target: { node: "alley_door" },
                    walkTo: { x: 0, z: -1 },
                    door: true,
                    interactions: [{ verb: "go", effects: [{ goTo: "pub", via: "pub-door" }] }],
                },
                {
                    id: "busker-crow",
                    name: "Crow",
                    verb: "Watch",
                    target: {
                        entity: "crow",
                        at: { x: 1, z: -1 },
                        pose: "lean",
                        visit: { from: { x: -2, z: -1 }, stayMs: 5000, awayMs: 3000 },
                    },
                    walkTo: { x: 0.5, z: -1 },
                    interactions: [],
                },
            ],
        },
        "content/says.json": {
            says: [
                { when: [{ talked: "bartender" }], text: "Word has spread that the cat knows the bartender." },
            ],
        },
        "content/rooms/dream.json": {
            world: "dream",
            model: "scene/dream",
            label: "DREAM",
            place: { verb: "In", name: "the dream" },
            hint: "",
            start: { x: 500, y: 550 },
            walkable: sceneFloor,
            hotspots: [],
        },
    };
}

describe("Punland round-trip: Punland content -> Annie schema -> exportGame -> Punland readContent", () => {
    it("round-trips Punland's pinned content fixture with nothing refused and no field dropped", () => {
        // Strip legacy character onGoal from Punland's pinned fixture until alexsiri7/punland#533 lands.
        const fixtureFiles = structuredClone(loadPunlandFixtureFiles()) as Record<string, Record<string, unknown>>;
        const characters = fixtureFiles["content/characters.json"]?.characters;
        if (Array.isArray(characters)) {
            for (const c of characters) if (isRecord(c)) delete c.onGoal;
        }
        roundTrip(fixtureFiles);
    });

    it("round-trips a full-feature Punland bundle exercising every Punland effect and condition", () => {
        const { exported } = roundTrip(fullFeatureFixture());
        const read = (path: string) => JSON.parse(String(exported.files.find((f) => f.path === path)?.content));
        // The pinned validator may support newer minors; this fixture needs 1.77 (pullBack).
        expect(SUPPORTED_SCHEMA.major).toBe(1);
        expect(SUPPORTED_SCHEMA.minor).toBeGreaterThanOrEqual(66);
        expect(read("manifest.json").schemaVersion).toBe("1.113");
        expect(readManifest(read("manifest.json")).issues).toEqual([]);
        expect(read("content/characters.json").characters[0].givesHints).toBe(true);
        expect(read("characters/bartender.json").givesHints).toBe(true);
        expect(read("content/acts.json").acts[0].goals[0].hints).toEqual([
            { after: { steps: 3 }, text: "Chat with the locals behind the bar." },
            { after: { steps: 6, asks: 2 }, text: "Show the bartender your guitar." },
        ]);
        expect(read("content/knowledge.json").knowledge.find((k: { id: string }) => k.id === "common-rumour")).toMatchObject({
            common: true,
            acts: ["one"],
        });
        expect(read("content/rooms/pub.json").hints).toEqual([
            { when: [{ bandNamed: true }, { songs: { atLeast: 1, atMost: 3 } }], text: "{band} already has a song ready." },
        ]);
        expect(read("content/rooms/pub.json").props).toEqual([{ object: "plate", at: "hatch", state: "full" }]);
        expect(read("content/rooms/pub.json").hotspots.find((h: { id: string }) => h.id === "bartender").target.patrol.path.slice(3)).toEqual([
            { at: { x: 0.5, z: -1.5 }, pickUp: "hatch" },
            { at: { x: 1.2, z: -1.2 }, putDown: { object: "plate", at: "table-1", state: "full", becomes: "empty", afterMs: 40000 } },
            { at: { x: 1.4, z: -1.2 }, propState: { state: "half", at: "table-1" } },
        ]);
        const expectedNotYet = [
            { when: [{ not: { has: "guitar" } }], text: "He has not brought his guitar yet." },
            { text: "He does not know the stage secret yet." },
        ];
        expect(read("content/characters.json").characters[0].triggers[0].notYet).toEqual(expectedNotYet);
        expect(read("characters/bartender.json").triggers[0].notYet).toEqual(expectedNotYet);
        expect(read("content/characters.json").characters[0].personality).toEqual({
            caresAbout: ["big crowds", "steady rhythm"],
            dislikes: ["crow"],
            happyWhen: [{ flag: "dream-open" }],
            grumbles: ["The room feels a little quiet lately."],
        });
        expect(read("content/weeks.json")).toMatchObject({
            actions: 6,
            unit: "days",
            show: { room: "pub", hotspot: "bench" },
            from: { act: "two" },
            until: { flag: "dream-open" },
            day: {
                endLine: "Long day, {protagonist}. Time to sleep.",
                sleep: { room: "pub", at: { x: 0, z: -1 } },
                morningLine: "A brand new morning.",
                fadeMs: 500,
            },
            director: {
                ranking: "charts",
                rival: "rivals",
                scores: ["fame"],
                recruitable: [{ character: "crow", instrument: "bass", when: [{ flag: "dream-open" }] }],
            },
        });
    });

    it("preserves band-join character triggers in characters.json and the sheet, and improv outcomes in the conversation file", () => {
        // Confirm the pinned validator is schema 1.53+ (includes #621 act-aware character sheets).
        expect(SUPPORTED_SCHEMA.major).toBe(1);
        expect(SUPPORTED_SCHEMA.minor).toBeGreaterThanOrEqual(53);

        const joinTrigger = {
            id: "elvis-parsley-joins-vocals",
            condition: "the player convinces Elvis Parsley to join the band on vocals",
            when: [{ flag: "vouched" }, { not: { inBand: "elvis-parsley" } }],
            notYet: [{ when: [{ not: { flag: "vouched" } }], text: "Nobody at the pub has vouched for him yet." }],
            onFire: [
                {
                    effects: [
                        { join: "elvis-parsley", as: "vocals" },
                        { say: "You got yourself a singer.", by: "elvis-parsley" },
                    ],
                },
            ],
            line: "You got yourself a singer.",
        };
        const improvOutcome = {
            id: "elvis-brushes-off",
            when: "the player insults his hair",
            requires: [{ not: { inBand: "elvis-parsley" } }],
            effects: [{ say: "Watch the pompadour, kid.", by: "elvis-parsley" }],
            next: null,
        };
        const entries: GameObjectEntry[] = [
            parseEntry("manifest.json", "game", {
                id: "game",
                name: "Tune Story Check",
                start: { room: "pub", items: [] },
                protagonist: { name: "Paws Anka", model: "character/protagonist" },
            }),
            parseEntry("content/worlds.json", "world", { id: "street", name: "Street", start: "pub" }),
            parseEntry("content/rooms/pub.json", "room", {
                id: "pub",
                world: "street",
                model: "scene/pub",
                label: "PUB",
                place: { verb: "In", name: "the pub" },
                hint: "",
                start: { x: 0, z: -1 },
                walkable: [
                    { x: -3, z: -2 },
                    { x: 3, z: -2 },
                    { x: 3, z: 0 },
                    { x: -3, z: 0 },
                ],
                hotspots: [
                    {
                        id: "elvis-parsley",
                        name: "Elvis Parsley",
                        verb: "Talk to",
                        target: { entity: "elvis-parsley", at: { x: 1, z: -1 } },
                        walkTo: { x: 0.5, z: -1 },
                        interactions: [{ verb: "talk", effects: [{ converse: "elvis-parsley-talk" }] }],
                    },
                ],
            }),
            parseEntry("content/acts.json", "act", { id: "one", name: "Act One", goals: [{ id: "form-band", name: "Form a band" }] }),
            parseEntry("content/stats.json", "stat", { id: "fame", name: "Fame", start: 0 }),
            parseEntry("content/instruments.json", "instrument", { id: "vocals", name: "Vocals" }),
            parseEntry("flag", "flag", { id: "vouched" }),
            parseEntry("content/characters.json", "character", {
                id: "elvis-parsley",
                name: "Elvis Parsley",
                model: "character/elvis-parsley",
                personality: "Smooth, velvet-voiced and picky about who he shares a bill with.",
                plays: [{ instrument: "vocals", skill: 4, raises: [{ stat: "fame", by: 10 }] }],
                triggers: [joinTrigger],
            }),
            parseEntry("content/conversations/elvis-parsley-talk.json", "conversation", {
                id: "elvis-parsley-talk",
                character: "elvis-parsley",
                entry: "improv",
                nodes: [
                    {
                        id: "improv",
                        type: "improv",
                        persona: "Fallback persona.",
                        knows: "",
                        mustNotReveal: "",
                        brief: [],
                        mustSay: [],
                        goal: "",
                        escalation: [],
                        outcomes: [improvOutcome],
                        canned: "Thank ya very much.",
                        turnLimit: 8,
                    },
                ],
            }),
        ];

        const exported = exportGame(entries, { errors: [], warnings: [] });
        if ("refused" in exported) {
            throw new Error(`Annie exportGame refused band-join musician:\n${exported.refused.join("\n")}`);
        }

        const exportedFiles: ContentFiles = Object.fromEntries(
            exported.bundle.files.map((f) => [f.path, JSON.parse(f.content)]),
        );

        // 1. Run Punland's content validator (which also validates characters/<id>.json via sheets.ts).
        const validated = readContent(exportedFiles);
        expect(validated.issues, `Punland refused exported bundle:\n${validated.issues.map(describeIssue).join("\n")}`).toEqual([]);
        expect(validated.warnings).toEqual([]);
        expect(validated.content).not.toBeNull();

        // 2. Assert the band-join trigger is intact in content/characters.json where Punland reads onFire join effects.
        const character = validated.content!.characters["elvis-parsley"];
        expect(character.triggers).toEqual([joinTrigger]);

        // 3. Assert the improv-node outcome is intact in content/conversations/elvis-parsley-talk.json.
        const improvNode = validated.content!.conversations["elvis-parsley-talk"].nodes.improv;
        expect(improvNode).toMatchObject({ type: "improv", outcomes: [improvOutcome] });

        // 4. Run Punland's sheet reader (src/lib/game/punland/content/sheets.ts) directly on characters/elvis-parsley.json
        //    and assert the band-join trigger (including when and notYet) is present on the sheet with nothing lost.
        const sheetPath = "characters/elvis-parsley.json";
        const sheetIssues: ContentIssue[] = [];
        const sheetWarnings: ContentIssue[] = [];
        const known: Known = {
            protagonist: "Paws Anka",
            room: new Set(["pub"]),
            item: new Set(),
            world: new Set(["street"]),
            character: new Set(["elvis-parsley"]),
            object: new Set(),
            stat: new Set(["fame"]),
            sum: new Set(),
            act: new Set(["one"]),
            question: new Set(),
            knowledge: new Set(),
            instrument: new Set(["vocals"]),
            ranking: new Set(),
            entries: new Map(),
            goal: new Set(["form-band"]),
            mover: new Set(["player", "elvis-parsley"]),
            door: new Set(),
            triggers: new Map([["elvis-parsley", ["elvis-parsley-joins-vocals"]]]),
            plays: new Map([["elvis-parsley", new Set(["vocals"])]]),
            conversation: new Map([["elvis-parsley-talk", new Set(["improv"])]]),
            goalAct: new Map(),
            itemNames: new Map(),
        };
        const readSheetConditions: ReadConditions = (list) => list.list((entry) => entry.value as Condition);
        const noHints: ReadHints = () => [];
        const sheet = readSheet(
            new Field(sheetIssues, sheetPath, "", exportedFiles[sheetPath], sheetWarnings),
            "elvis-parsley",
            character,
            known,
            readSheetConditions,
            noHints,
        );
        expect(sheetIssues).toEqual([]);
        expect(sheetWarnings).toEqual([]);
        expect(sheet.triggers).toEqual([
            {
                id: joinTrigger.id,
                condition: joinTrigger.condition,
                when: joinTrigger.when,
                notYet: joinTrigger.notYet,
                line: joinTrigger.line,
            },
        ]);

        // 5. Prove Punland's sheets.ts actively enforces both rules:
        //    (a) copying an improv-node outcome into characters/<id>.json triggers is refused, and
        //    (b) notYet drift between characters/<id>.json and content/characters.json is refused.
        const withOutcomeInSheet: ContentFiles = {
            ...exportedFiles,
            [sheetPath]: {
                ...(exportedFiles[sheetPath] as Record<string, unknown>),
                triggers: [...(sheet.triggers ?? []), { id: improvOutcome.id, condition: improvOutcome.when, when: improvOutcome.requires }],
            },
        };
        expect(readContent(withOutcomeInSheet).issues.map(describeIssue)).toContain(
            'characters/elvis-parsley.json triggers[1].id: "elvis-brushes-off" is not a trigger of "elvis-parsley" in content/characters.json',
        );

        const withDriftedNotYet: ContentFiles = {
            ...exportedFiles,
            [sheetPath]: {
                ...(exportedFiles[sheetPath] as Record<string, unknown>),
                triggers: [{ ...sheet.triggers![0], notYet: [{ text: "Different gate reason." }] }],
            },
        };
        expect(readContent(withDriftedNotYet).issues.map(describeIssue)).toContain(
            'characters/elvis-parsley.json triggers[0].notYet: does not match trigger "elvis-parsley-joins-vocals" in content/characters.json',
        );
    });

    it("round-trips act-aware character sheets (situation, knowsText, mustNotReveal) and common-knowledge acts (schema 1.53)", () => {
        expect(SUPPORTED_SCHEMA.major).toBe(1);
        expect(SUPPORTED_SCHEMA.minor).toBeGreaterThanOrEqual(53);

        const entries: GameObjectEntry[] = [
            parseEntry("manifest.json", "game", {
                id: "game",
                name: "Act Aware Check",
                start: { room: "pub", items: [] },
                protagonist: { name: "Paws Anka", model: "character/protagonist" },
            }),
            parseEntry("content/worlds.json", "world", { id: "street", name: "Street", start: "pub" }),
            parseEntry("content/rooms/pub.json", "room", {
                id: "pub",
                world: "street",
                model: "scene/pub",
                label: "PUB",
                place: { verb: "In", name: "the pub" },
                hint: "",
                start: { x: 0, z: -1 },
                walkable: [
                    { x: -3, z: -2 },
                    { x: 3, z: -2 },
                    { x: 3, z: 0 },
                    { x: -3, z: 0 },
                ],
                hotspots: [
                    {
                        id: "bartender",
                        name: "Bartender",
                        verb: "Talk to",
                        target: { entity: "bartender", at: { x: 1, z: -1 } },
                        walkTo: { x: 0.5, z: -1 },
                        interactions: [{ verb: "talk", effects: [{ talk: "bartender" }] }],
                    },
                ],
            }),
            parseEntry("content/acts.json", "act", {
                id: "one",
                name: "Act One",
                goals: [{ id: "g1", name: "Goal one" }],
                next: [{ act: "two" }],
            }),
            parseEntry("content/acts.json", "act", {
                id: "two",
                name: "Act Two",
                goals: [{ id: "g2", name: "Goal two" }],
            }),
            parseEntry("content/knowledge.json", "question", {
                id: "where-strings",
                text: "Where are the strings?",
                opensWhen: [],
            }),
            parseEntry("content/knowledge.json", "knowledge", {
                id: "act-one-rumour",
                answers: ["where-strings"],
                fact: "The music shop is out of strings in Act 1.",
                line: "Shop is out of strings.",
                common: true,
                acts: ["one"],
            }),
            parseEntry("content/characters.json", "character", {
                id: "bartender",
                name: "Bartender",
                model: "character/bartender",
                personality: "Watchful and dry.",
                situation: [{ when: [{ act: "one" }], text: "Working the bar in Act 1." }],
            }),
            parseEntry("content/conversations/bartender-talk.json", "conversation", {
                id: "bartender-talk",
                character: "bartender",
                entry: "improv",
                nodes: [
                    {
                        id: "improv",
                        type: "improv",
                        persona: "Fallback persona.",
                        situation: [{ when: [{ act: "two" }], text: "Checking the inbox in Act 2." }],
                        knows: [
                            { when: [{ act: "one" }], text: "The music shop is out of strings." },
                            { text: "Regulars come in after six." },
                        ],
                        mustNotReveal: [{ when: [{ act: "one" }], text: "Do not mention the kitchen job until asked." }],
                        brief: [],
                        mustSay: [],
                        escalation: [],
                        outcomes: [],
                        canned: "Busy night.",
                        turnLimit: 8,
                    },
                ],
            }),
        ];

        const exported = exportGame(entries, { errors: [], warnings: [] });
        if ("refused" in exported) {
            throw new Error(`Annie exportGame refused act-aware sheet:\n${exported.refused.join("\n")}`);
        }

        const exportedFiles: ContentFiles = Object.fromEntries(
            exported.bundle.files.map((f) => [f.path, JSON.parse(f.content)]),
        );
        expect((exportedFiles["manifest.json"] as { schemaVersion: string }).schemaVersion).toBe("1.53");
        expect(readManifest(exportedFiles["manifest.json"]).issues).toEqual([]);

        const validated = readContent(exportedFiles);
        expect(validated.issues, `Punland refused act-aware bundle:\n${validated.issues.map(describeIssue).join("\n")}`).toEqual([]);
        expect(validated.warnings).toEqual([]);
        expect(validated.content).not.toBeNull();
        expect(validated.content!.knowledge["act-one-rumour"]).toMatchObject({ common: true, acts: ["one"] });

        const sheetPath = "characters/bartender.json";
        const sheetIssues: ContentIssue[] = [];
        const sheetWarnings: ContentIssue[] = [];
        const known: Known = {
            protagonist: "Paws Anka",
            room: new Set(["pub"]),
            item: new Set(),
            world: new Set(["street"]),
            character: new Set(["bartender"]),
            object: new Set(),
            stat: new Set(),
            sum: new Set(),
            act: new Set(["one", "two"]),
            question: new Set(["where-strings"]),
            knowledge: new Set(["act-one-rumour"]),
            instrument: new Set(),
            ranking: new Set(),
            entries: new Map(),
            goal: new Set(["g1", "g2"]),
            mover: new Set(["player", "bartender"]),
            door: new Set(),
            triggers: new Map(),
            plays: new Map(),
            conversation: new Map(),
            goalAct: new Map(),
            itemNames: new Map(),
        };
        const readSheetConditions: ReadConditions = (list) => list.list((entry) => entry.value as Condition);
        const noHints: ReadHints = () => [];
        const sheet = readSheet(
            new Field(sheetIssues, sheetPath, "", exportedFiles[sheetPath], sheetWarnings),
            "bartender",
            validated.content!.characters.bartender,
            known,
            readSheetConditions,
            noHints,
        );
        expect(sheetIssues).toEqual([]);
        expect(sheetWarnings).toEqual([]);
        expect(sheet.situation).toEqual([
            { when: [{ act: "one" }], text: "Working the bar in Act 1." },
            { when: [{ act: "two" }], text: "Checking the inbox in Act 2." },
        ]);
        expect(sheet.knowsText).toEqual([
            { when: [{ act: "one" }], text: "The music shop is out of strings." },
            { text: "Regulars come in after six." },
        ]);
        expect(sheet.mustNotReveal).toEqual([
            { when: [{ act: "one" }], text: "Do not mention the kitchen job until asked." },
        ]);
        expect(sheet.knowledge).toEqual([
            {
                id: "act-one-rumour",
                answers: ["where-strings"],
                fact: "The music shop is out of strings in Act 1.",
                line: "Shop is out of strings.",
                acts: ["one"],
            },
        ]);

        // Confirm Punland's validator rejects an unknown act in sheet situation/knowledge.acts.
        const withBadAct: ContentFiles = {
            ...exportedFiles,
            [sheetPath]: {
                ...(exportedFiles[sheetPath] as Record<string, unknown>),
                situation: [{ when: [{ act: "no-such-act" }], text: "Bad act." }],
            },
        };
        expect(readContent(withBadAct).issues.map(describeIssue)).toContain(
            'characters/bartender.json situation[0].when[0].act: "no-such-act" is not a known act',
        );
    });

    it("covers every effect and condition in Punland's pinned validator tables", () => {
        const { effects, conditions } = collectRuleKeys(fullFeatureFixture());
        const punlandEffects = punlandValidatorKinds("EFFECTS");
        const punlandConditions = punlandValidatorKinds("CONDITIONS");

        const missingFixtureEffects = punlandEffects.filter((k) => !effects.has(k));
        expect(missingFixtureEffects, `Punland effects not exercised in round-trip fixture: ${missingFixtureEffects.join(", ")}`).toEqual([]);

        const missingFixtureConditions = punlandConditions.filter((k) => !conditions.has(k));
        expect(missingFixtureConditions, `Punland conditions not exercised in round-trip fixture: ${missingFixtureConditions.join(", ")}`).toEqual([]);

        const annieEffects = new Set<string>(EFFECT_NAMES);
        const annieConditions = new Set<string>(CONDITION_NAMES);
        expect(punlandEffects.filter((k) => !annieEffects.has(k))).toEqual([]);
        expect(punlandConditions.filter((k) => !annieConditions.has(k))).toEqual([]);
    });

    it("fails with a clear message when Punland's test fixture has not been fetched", () => {
        const missing = join(FIXTURE_DIR, "does-not-exist.ts.raw");
        expect(() => loadPunlandFixtureFiles(missing)).toThrow(/Punland test fixture not found.*--with-fixtures/);
    });

    it("fails with the exact path when Punland content has a field Annie does not model", () => {
        const fixture = structuredClone(fullFeatureFixture()) as Record<string, Record<string, unknown>>;
        const worlds = fixture["content/worlds.json"].worlds as Record<string, unknown>[];
        worlds[0].unmodeledField = "surprise";

        expect(() => punlandFilesToEntries(fixture)).toThrow(/content\/worlds\.json \(world "street"\).*unmodeledField/);
    });

    it("fails naming the file when Punland adds an unmodeled content file", () => {
        const fixture: ContentFiles = {
            ...fullFeatureFixture(),
            "content/deals.json": { deals: [] },
        };

        expect(() => punlandFilesToEntries(fixture)).toThrow(/Unmodeled Punland content file: "content\/deals\.json"/);
    });
});

/**
 * Loads an unmerged Punland PR's validator (`readManifest` + `readContent`) by fetching its import
 * closure into a temp cache via `scripts/punland-validator.mjs` and bundling it in memory with esbuild.
 *
 * TODO: Re-pin `scripts/punland-validator.lock` to Punland main and switch the 1.47 (#594) and
 * 1.48 (#595) round-trip tests below directly to the pinned `exportGame` + `readContent` once
 * alexsiri7/punland#594 and alexsiri7/punland#595 have merged.
 */
interface ExternalValidator {
    readManifest: (json: unknown) => { manifest: unknown; issues: ContentIssue[] };
    readContent: (files: ContentFiles) => { content: unknown; issues: ContentIssue[]; warnings: ContentIssue[] };
    SUPPORTED_SCHEMA: { major: number; minor: number };
}

/**
 * For tests that download a validator: scripts/punland-validator.mjs may spend 63 s waiting between
 * its 7 tries of a file, and 15 s on each try, before it gives up.
 */
const DOWNLOAD_TIMEOUT_MS = 180_000;

function loadPunlandPrValidator(pr: number, commit: string): ExternalValidator {
    const cacheDir = join(tmpdir(), "annie-punland-pr-validators", `pr-${pr}-${commit.slice(0, 8)}`);
    const validatePath = join(cacheDir, "content", "validate.ts");
    const manifestPath = join(cacheDir, "content", "manifest.ts");
    if (!existsSync(validatePath) || !existsSync(manifestPath)) {
        mkdirSync(cacheDir, { recursive: true });
        execFileSync(process.execPath, [join(process.cwd(), "scripts/punland-validator.mjs"), "--bump", commit], {
            env: {
                ...process.env,
                PUNLAND_OUT: cacheDir,
                PUNLAND_LOCK: join(cacheDir, "validator.lock"),
            },
            stdio: "inherit",
        });
    }
    const bundled = buildSync({
        stdin: {
            contents: `export { readContent } from "./content/validate.ts"; export { readManifest, SUPPORTED_SCHEMA } from "./content/manifest.ts";`,
            resolveDir: cacheDir,
            loader: "ts",
        },
        bundle: true,
        platform: "node",
        format: "cjs",
        write: false,
    });
    const mod: { exports: Record<string, unknown> } = { exports: {} };
    vm.runInNewContext(bundled.outputFiles[0].text, { module: mod, exports: mod.exports, structuredClone });
    return mod.exports as unknown as ExternalValidator;
}

/** Builds Annie's exported bundle files (content, sheets, conversations, manifest) without running the pinned validator. */
function buildBundleFiles(entries: GameObjectEntry[]): ContentFiles {
    const characters = objectsOf(entries, "character");
    const byId = new Map(characters.map((c) => [c.id, c]));
    const world = {
        questions: objectsOf(entries, "question"),
        knowledge: objectsOf(entries, "knowledge"),
        instruments: objectsOf(entries, "instrument"),
    };
    const sheets = objectsOf(entries, "conversation").flatMap((c) => {
        const node = c.nodes.find((n): n is ImprovNode => n.type === "improv");
        if (!node) return [];
        return [bundleFile(`characters/${c.character}.json`, sheetOf(byId.get(c.character), byId.get(c.character)?.name ?? c.character, node, world))];
    });
    const files = bundleFilesOf(entries, [...sheets, ...conversationFiles(entries)]);
    if (!files) throw new Error("bundleFilesOf returned null");
    return Object.fromEntries(files.map((f) => [f.path, JSON.parse(f.content)]));
}

describe("Punland Act 2 PR round-trips: 1.47 deals (#594) and 1.48 memories & songs (#595)", () => {
    // TODO: Re-pin scripts/punland-validator.lock once alexsiri7/punland#594 merges to main.
    const PR_594_COMMIT = "fc5c16907a6afe87b0ca2876c6db49ebbf48d05a";
    // TODO: Re-pin scripts/punland-validator.lock once alexsiri7/punland#595 merges to main.
    const PR_595_COMMIT = "b2570348d399dca70cdcb7f4859f0c9cfaced34b";

    const metresFloor = [
        { x: -3, z: -2 },
        { x: 3, z: -2 },
        { x: 3, z: 0 },
        { x: -3, z: 0 },
    ];

    it("round-trips a RECRUIT deal with choose and repeat (schema 1.47) against Punland PR #594's validator", () => {
        const pr594 = loadPunlandPrValidator(594, PR_594_COMMIT);
        expect(pr594.SUPPORTED_SCHEMA).toEqual({ major: 1, minor: 47 });

        const recruitDeal = {
            id: "recruit",
            reaches: "recruit-elvis",
            asks: "a band with real buzz and someone who has vouched for them",
            when: [{ act: "two" }],
            reveal: {
                when: [{ not: { flag: "vouched" } }],
                effects: [{ addGoal: "recruit-elvis" }],
                line: "Get somebody around here to vouch for you first, kid.",
            },
            requires: [{ flag: "vouched" }, { not: { inBand: "elvis-parsley" } }],
            notYet: [{ when: [{ not: { flag: "vouched" } }], text: "Nobody at the pub has vouched for you yet." }],
            judge: "model",
            say: "Join my band!",
            choose: { from: "plays" },
            repeat: true,
            gives: {
                effects: [
                    { join: "elvis-parsley", as: "$choice" },
                    { reachGoal: "recruit-elvis" },
                ],
                line: "Thank ya very much — count me in.",
            },
            done: "Already in the band.",
        };

        const inputFiles: ContentFiles = {
            "content/worlds.json": { worlds: [{ id: "street", name: "Street", start: "pub" }] },
            "content/items.json": { start: [], items: {} },
            "content/objects.json": { objects: [] },
            "content/stats.json": { stats: [{ id: "fame", name: "Fame", start: 0 }] },
            "content/instruments.json": {
                instruments: [
                    { id: "vocals", name: "Vocals", clip: "sing" },
                    { id: "guitar", name: "Guitar", clip: "strum" },
                ],
            },
            "content/acts.json": {
                acts: [
                    { id: "two", name: "Act Two", goals: [{ id: "recruit-elvis", name: "Recruit Elvis", hidden: true }] },
                ],
            },
            "content/characters.json": {
                protagonist: { name: "Paws Anka", model: "character/protagonist" },
                characters: [
                    {
                        id: "elvis-parsley",
                        name: "Elvis Parsley",
                        model: "character/elvis-parsley",
                        plays: [
                            { instrument: "vocals", skill: 5, raises: [{ stat: "fame", by: 10 }] },
                            { instrument: "guitar", skill: 3 },
                        ],
                        deals: [recruitDeal],
                    },
                ],
            },
            "content/rooms/pub.json": {
                world: "street",
                model: "scene/pub",
                label: "PUB",
                place: { verb: "In", name: "the pub" },
                hint: "",
                start: { x: 0, z: -1 },
                walkable: metresFloor,
                hotspots: [
                    {
                        id: "elvis-parsley",
                        name: "Elvis Parsley",
                        verb: "Talk to",
                        target: { entity: "elvis-parsley", at: { x: 1, z: -1 } },
                        walkTo: { x: 0.5, z: -1 },
                        interactions: [{ verb: "talk", effects: [{ converse: "elvis-talk" }] }],
                    },
                ],
            },
            "content/conversations/elvis-talk.json": {
                id: "elvis-talk",
                character: "elvis-parsley",
                entry: "improv",
                nodes: [{ id: "improv", type: "improv", outcomes: [] }],
            },
        };

        const inputValidated = pr594.readContent(inputFiles);
        expect(inputValidated.issues, inputValidated.issues.map(describeIssue).join("\n")).toEqual([]);
        expect(inputValidated.warnings).toEqual([]);

        const entries = punlandFilesToEntries(inputFiles);
        const exportedFiles = buildBundleFiles(entries);

        expect((exportedFiles["manifest.json"] as { schemaVersion: string }).schemaVersion).toBe("1.47");
        const manifestResult = pr594.readManifest(exportedFiles["manifest.json"]);
        expect(manifestResult.issues, manifestResult.issues.map(describeIssue).join("\n")).toEqual([]);

        // Single-source sheet rule (#594): deals live in content/characters.json and are not repeated on characters/<id>.json.
        expect((exportedFiles["characters/elvis-parsley.json"] as Record<string, unknown>).deals).toBeUndefined();
        expect(((exportedFiles["content/characters.json"] as { characters: { deals?: unknown[] }[] }).characters[0]).deals).toEqual([recruitDeal]);

        const outputValidated = pr594.readContent(exportedFiles);
        expect(outputValidated.issues, outputValidated.issues.map(describeIssue).join("\n")).toEqual([]);
        expect(outputValidated.warnings).toEqual([]);
        expect(outputValidated.content).toEqual(inputValidated.content);
    }, DOWNLOAD_TIMEOUT_MS);

    it("round-trips a memory knowledge item, 3-memory compose, and write verb (schema 1.48) against Punland PR #595's validator", () => {
        const pr595 = loadPunlandPrValidator(595, PR_595_COMMIT);
        expect(pr595.SUPPORTED_SCHEMA).toEqual({ major: 1, minor: 48 });

        const memoryItem = {
            id: "mem-crows",
            fact: "Three crows jeered outside the pub.",
            memory: {
                name: "The three crows",
                model: "object/crow-feather",
                reminisce: "Those three crows laughed at my first chord.",
                line: "Three black birds on a crooked wire",
                tags: ["crows", "rejection"],
            },
        };
        const memoryCompose = {
            compose: 3,
            memories: true,
            quality: "lyrics",
            needMore: "I need three memories before a song will come.",
            spots: [
                { x: -2, z: -1.5 },
                { x: 0, z: -1.5, pose: "sit" },
                { x: 2, z: -1.5 },
            ],
        };

        const inputFiles: ContentFiles = {
            "content/worlds.json": {
                worlds: [
                    { id: "street", name: "Street", start: "flat" },
                    { id: "dream", name: "Dream", start: "dream" },
                ],
            },
            "content/items.json": { start: [], items: {} },
            "content/characters.json": {
                protagonist: { name: "Paws Anka", model: "character/protagonist" },
                characters: [],
            },
            "content/objects.json": { objects: [] },
            "content/stats.json": { stats: [{ id: "lyrics", name: "Lyrics", start: 0, hidden: true }] },
            "content/acts.json": {
                acts: [{ id: "two", name: "Act Two", goals: [{ id: "write-song", name: "Write a song" }] }],
            },
            "content/knowledge.json": {
                questions: [],
                knowledge: [memoryItem],
            },
            "content/rooms/flat.json": {
                world: "street",
                model: "scene/flat",
                label: "FLAT",
                place: { verb: "In", name: "the flat" },
                hint: "",
                start: { x: 0, z: -1 },
                walkable: metresFloor,
                hotspots: [
                    {
                        id: "notebook",
                        name: "Notebook",
                        verb: "Write",
                        target: { node: "notebook" },
                        walkTo: { x: 0, z: -1 },
                        interactions: [
                            {
                                verb: "write",
                                when: [{ act: "two" }],
                                effects: [{ learn: "mem-crows" }, { goTo: "dream" }],
                            },
                        ],
                    },
                ],
            },
            "content/rooms/dream.json": {
                world: "dream",
                model: "scene/dream",
                label: "DREAM",
                place: { verb: "In", name: "the dream" },
                hint: "",
                start: { x: 0, z: -1 },
                walkable: metresFloor,
                hotspots: [],
                onStart: [
                    {
                        effects: [memoryCompose, { sing: "Just a hum for now." }, { goBack: true }],
                    },
                ],
            },
        };

        const inputValidated = pr595.readContent(inputFiles);
        expect(inputValidated.issues, inputValidated.issues.map(describeIssue).join("\n")).toEqual([]);
        expect(inputValidated.warnings).toEqual([]);

        const entries = punlandFilesToEntries(inputFiles);
        const exportedFiles = buildBundleFiles(entries);

        expect((exportedFiles["manifest.json"] as { schemaVersion: string }).schemaVersion).toBe("1.48");
        const manifestResult = pr595.readManifest(exportedFiles["manifest.json"]);
        expect(manifestResult.issues, manifestResult.issues.map(describeIssue).join("\n")).toEqual([]);
        expect((exportedFiles["content/knowledge.json"] as { knowledge: unknown[] }).knowledge).toEqual([memoryItem]);
        expect((exportedFiles["content/rooms/dream.json"] as { onStart: { effects: unknown[] }[] }).onStart[0].effects[0]).toEqual(memoryCompose);

        const outputValidated = pr595.readContent(exportedFiles);
        expect(outputValidated.issues, outputValidated.issues.map(describeIssue).join("\n")).toEqual([]);
        expect(outputValidated.warnings).toEqual([]);
        expect(outputValidated.content).toEqual(inputValidated.content);
    }, DOWNLOAD_TIMEOUT_MS);

    it("round-trips computed changeStat.by, highest.tie, and ranking score-row names at Punland schema 1.54", () => {
        expect(SUPPORTED_SCHEMA.major).toBe(1);
        expect(SUPPORTED_SCHEMA.minor).toBeGreaterThanOrEqual(54);
        const metresFloor = [
            { x: -4, z: 0 },
            { x: 4, z: 0 },
            { x: 4, z: -3 },
            { x: -4, z: -3 },
        ];
        const inputFiles: ContentFiles = {
            "content/worlds.json": { worlds: [{ id: "street", name: "Street", start: "pub" }] },
            "content/items.json": { start: [], items: {} },
            "content/characters.json": {
                protagonist: { name: "Paws Anka", model: "character/protagonist" },
                characters: [],
            },
            "content/objects.json": { objects: [] },
            "content/stats.json": {
                stats: [
                    { id: "music", name: "Music", start: 2 },
                    { id: "looks", name: "Looks", start: 2 },
                    { id: "total", name: "Total", sumOf: ["music", "looks"] },
                    { id: "fans", name: "Fans", start: 0 },
                ],
            },
            "content/acts.json": {
                acts: [{ id: "one", name: "Act One", goals: [{ id: "gig", name: "Play a gig" }] }],
            },
            "content/rankings.json": {
                rankings: [
                    {
                        id: "charts",
                        name: "Charts",
                        entries: [
                            {
                                id: "paws",
                                name: "{protagonist}",
                                player: true,
                                score: [
                                    { when: [{ bandNamed: true }], value: { stat: "total", plus: 10 }, name: "{band}" },
                                    { value: { stat: "fans" }, name: "{protagonist} (solo)" },
                                ],
                            },
                            {
                                id: "rival",
                                name: "Bark Anthony",
                                score: [{ value: 100 }],
                            },
                        ],
                    },
                ],
            },
            "content/rooms/pub.json": {
                world: "street",
                model: "scene/pub",
                label: "PUB",
                place: { verb: "In", name: "the pub" },
                hint: "",
                start: { x: 0, z: -1 },
                walkable: metresFloor,
                hotspots: [
                    {
                        id: "stage",
                        name: "Stage",
                        verb: "Play",
                        target: { node: "stage" },
                        walkTo: { x: 0, z: -1 },
                        interactions: [
                            {
                                verb: "look",
                                when: [{ highest: "looks", among: ["music", "looks"], tie: "recent" }],
                                effects: [
                                    { changeStat: "fans", by: { stat: "total", times: 2, plus: 5, max: 50 } },
                                    { changeStat: "music", by: { stat: "looks" } },
                                ],
                            },
                            {
                                verb: "look",
                                when: [{ highest: "music", among: ["music", "looks"], tie: "first" }],
                                effects: [{ changeStat: "fans", by: 10 }],
                            },
                        ],
                    },
                ],
            },
        };

        const inputValidated = readContent(inputFiles);
        expect(inputValidated.issues, inputValidated.issues.map(describeIssue).join("\n")).toEqual([]);
        expect(inputValidated.warnings).toEqual([]);

        const entries = punlandFilesToEntries(inputFiles);
        const exported = exportGame(entries, { errors: [], warnings: [] });
        if ("refused" in exported) {
            throw new Error(`Annie exportGame refused 1.54 bundle:\n${exported.refused.join("\n")}`);
        }
        const exportedFiles: ContentFiles = Object.fromEntries(
            exported.bundle.files.map((f) => [f.path, JSON.parse(f.content)]),
        );

        expect((exportedFiles["manifest.json"] as { schemaVersion: string }).schemaVersion).toBe("1.54");
        expect(readManifest(exportedFiles["manifest.json"]).issues).toEqual([]);

        const outputValidated = readContent(exportedFiles);
        expect(outputValidated.issues, outputValidated.issues.map(describeIssue).join("\n")).toEqual([]);
        expect(outputValidated.warnings).toEqual([]);
        expect(outputValidated.content).toEqual(inputValidated.content);
    });

    it("round-trips Goal.hints, Deal.hints, and Character.givesHints at Punland schema 1.55", () => {
        expect(SUPPORTED_SCHEMA.major).toBe(1);
        expect(SUPPORTED_SCHEMA.minor).toBeGreaterThanOrEqual(55);
        const metresFloor = [
            { x: -4, z: 0 },
            { x: 4, z: 0 },
            { x: 4, z: -3 },
            { x: -4, z: -3 },
        ];
        const goalHints = [
            { after: { steps: 3 }, text: "Ask around the pub for someone who knows the ropes." },
            { after: { steps: 6, asks: 2 }, text: "Show the bartender your guitar." },
        ];
        const dealHints = [
            { after: { asks: 1 }, text: "Bring something loud to prove you can play." },
            { after: { steps: 5, asks: 2 }, text: "Show the guitar to the bartender." },
        ];
        const inputFiles: ContentFiles = {
            "content/worlds.json": { worlds: [{ id: "street", name: "Street", start: "pub" }] },
            "content/items.json": {
                start: ["guitar"],
                items: { guitar: { name: "Guitar", noUse: "Not now." } },
            },
            "content/characters.json": {
                protagonist: { name: "Paws Anka", model: "character/protagonist" },
                characters: [
                    {
                        id: "bartender",
                        name: "Bartender",
                        model: "character/bartender",
                        givesHints: true,
                        deals: [
                            {
                                id: "audition",
                                reaches: "gig",
                                asks: "something loud you can play on stage",
                                judge: "engine",
                                show: ["guitar"],
                                gives: { effects: [{ reachGoal: "gig" }], line: "You're on!" },
                                hints: dealHints,
                            },
                        ],
                    },
                ],
            },
            "content/objects.json": { objects: [] },
            "content/stats.json": { stats: [] },
            "content/acts.json": {
                acts: [
                    {
                        id: "one",
                        name: "Act One",
                        goals: [{ id: "gig", name: "Play a gig", hints: goalHints }],
                    },
                ],
            },
            "content/rooms/pub.json": {
                world: "street",
                model: "scene/pub",
                label: "PUB",
                place: { verb: "In", name: "the pub" },
                hint: "",
                start: { x: 0, z: -1 },
                walkable: metresFloor,
                hotspots: [
                    {
                        id: "bartender",
                        name: "Bartender",
                        verb: "Talk to",
                        target: { entity: "bartender", at: { x: 1, z: -1 } },
                        walkTo: { x: 0.5, z: -1 },
                        interactions: [{ verb: "talk", effects: [{ talk: "bartender" }] }],
                    },
                ],
            },
        };

        const inputValidated = readContent(inputFiles);
        expect(inputValidated.issues, inputValidated.issues.map(describeIssue).join("\n")).toEqual([]);
        expect(inputValidated.warnings).toEqual([]);

        const entries = punlandFilesToEntries(inputFiles);
        const exported = exportGame(entries, { errors: [], warnings: [] });
        if ("refused" in exported) {
            throw new Error(`Annie exportGame refused 1.55 bundle:\n${exported.refused.join("\n")}`);
        }
        const exportedFiles: ContentFiles = Object.fromEntries(
            exported.bundle.files.map((f) => [f.path, JSON.parse(f.content)]),
        );

        expect((exportedFiles["manifest.json"] as { schemaVersion: string }).schemaVersion).toBe("1.55");
        expect(readManifest(exportedFiles["manifest.json"]).issues).toEqual([]);
        expect((exportedFiles["content/acts.json"] as { acts: { goals: { hints?: unknown }[] }[] }).acts[0].goals[0].hints).toEqual(goalHints);
        expect(
            (exportedFiles["content/characters.json"] as { characters: { givesHints?: boolean; deals?: { hints?: unknown }[] }[] }).characters[0],
        ).toMatchObject({ givesHints: true, deals: [expect.objectContaining({ hints: dealHints })] });

        const outputValidated = readContent(exportedFiles);
        expect(outputValidated.issues, outputValidated.issues.map(describeIssue).join("\n")).toEqual([]);
        expect(outputValidated.warnings).toEqual([]);
        expect(outputValidated.content).toEqual(inputValidated.content);
    });

    it("round-trips Room.props.presentWhen, seated clips, and hold.state at Punland schema 1.56", () => {
        expect(SUPPORTED_SCHEMA.major).toBe(1);
        expect(SUPPORTED_SCHEMA.minor).toBeGreaterThanOrEqual(56);
        const metresFloor = [
            { x: -4, z: 0 },
            { x: 4, z: 0 },
            { x: 4, z: -3 },
            { x: -4, z: -3 },
        ];
        const inputFiles: ContentFiles = {
            "content/worlds.json": { worlds: [{ id: "street", name: "Street", start: "pub" }] },
            "content/items.json": { start: [], items: {} },
            "content/characters.json": {
                protagonist: { name: "Paws Anka", model: "character/protagonist" },
                characters: [{ id: "regular", name: "Regular", model: "character/regular" }],
            },
            "content/objects.json": { objects: [{ id: "pint", name: "Pint", model: "object/pint" }] },
            "content/stats.json": { stats: [] },
            "content/acts.json": { acts: [{ id: "one", name: "Act One", goals: [{ id: "g", name: "G" }] }] },
            "content/rooms/pub.json": {
                world: "street",
                model: "scene/pub",
                label: "PUB",
                place: { verb: "In", name: "the pub" },
                hint: "",
                start: { x: 0, z: -1 },
                walkable: metresFloor,
                props: [
                    { object: "pint", at: "bar-1", state: "full", presentWhen: [{ flag: "open" }] },
                    { object: "pint", at: "bar-1", state: "empty", presentWhen: [{ not: { flag: "open" } }] },
                ],
                onStart: [
                    {
                        effects: [
                            { set: "open", to: true },
                            { hold: "pint", state: "full", by: "regular" },
                            { compose: 1, essentials: ["regular"], spots: [{ x: 0, z: -1, pose: "chat" }] },
                        ],
                    },
                ],
                hotspots: [
                    {
                        id: "regular",
                        name: "Regular",
                        verb: "Talk to",
                        target: {
                            entity: "regular",
                            at: { x: 1, z: -1 },
                            seat: "stool-1",
                            clip: "drink",
                            patrol: {
                                path: [
                                    { at: { x: 1.5, z: -1 }, hold: { object: "pint", state: "full" } },
                                    { at: { x: 2, z: -1 }, seat: "stool-2", clip: "eat" },
                                ],
                            },
                        },
                        walkTo: { x: 0.5, z: -1 },
                        interactions: [],
                    },
                ],
            },
        };

        const { exported } = roundTrip(inputFiles);
        const manifest = JSON.parse(String(exported.files.find((f) => f.path === "manifest.json")?.content));
        expect(manifest.schemaVersion).toBe("1.56");
        expect(readManifest(manifest).issues).toEqual([]);
    });

    it("round-trips table/bar service (serves, orders, place, consumeMs) at Punland schema 1.59", () => {
        expect(SUPPORTED_SCHEMA.major).toBe(1);
        expect(SUPPORTED_SCHEMA.minor).toBeGreaterThanOrEqual(59);
        const metresFloor = [
            { x: -4, z: 0 },
            { x: 4, z: 0 },
            { x: 4, z: -3 },
            { x: -4, z: -3 },
        ];
        const inputFiles: ContentFiles = {
            "content/worlds.json": { worlds: [{ id: "street", name: "Street", start: "pub" }] },
            "content/items.json": { start: [], items: {} },
            "content/characters.json": {
                protagonist: { name: "Paws Anka", model: "character/protagonist" },
                characters: [
                    { id: "barmaid", name: "Barmaid", model: "character/barmaid" },
                    { id: "regular", name: "Regular", model: "character/regular" },
                ],
            },
            "content/objects.json": {
                objects: [
                    { id: "pint", name: "Pint", model: "object/pint" },
                    { id: "tray", name: "Tray", model: "object/tray" },
                ],
            },
            "content/stats.json": { stats: [] },
            "content/acts.json": { acts: [{ id: "one", name: "Act One", goals: [{ id: "g", name: "G" }] }] },
            "content/rooms/pub.json": {
                world: "street",
                model: "scene/pub",
                label: "PUB",
                place: { verb: "In", name: "the pub" },
                hint: "",
                start: { x: 0, z: -1 },
                walkable: metresFloor,
                hotspots: [
                    {
                        id: "barmaid",
                        name: "Barmaid",
                        verb: "Talk to",
                        target: {
                            entity: "barmaid",
                            at: { x: -2, z: -1 },
                            serves: {
                                from: { place: "hatch", at: { x: -2, z: -1.5 } },
                                tables: [
                                    "table-1",
                                    { place: "table-2", at: { x: 2, z: -1 }, faces: "camera" },
                                ],
                                back: "hatch",
                                tray: "tray",
                                capacity: 3,
                            },
                        },
                        walkTo: { x: -1.5, z: -1 },
                        interactions: [],
                    },
                    {
                        id: "regular",
                        name: "Regular",
                        verb: "Talk to",
                        target: {
                            entity: "regular",
                            at: { x: 2, z: -1 },
                            seat: "stool-2",
                            place: "table-2",
                            orders: ["pint"],
                            consumeMs: 15000,
                        },
                        walkTo: { x: 1.5, z: -1 },
                        interactions: [],
                    },
                ],
            },
        };

        const { exported } = roundTrip(inputFiles);
        const manifest = JSON.parse(String(exported.files.find((f) => f.path === "manifest.json")?.content));
        expect(manifest.schemaVersion).toBe("1.59");
        expect(readManifest(manifest).issues).toEqual([]);
    });

    it("round-trips errands, pools, heldState, pauseMs, queues, counterpart, seat pools, seatGroups and visit.with at Punland schema 1.60", () => {
        expect(SUPPORTED_SCHEMA.major).toBe(1);
        expect(SUPPORTED_SCHEMA.minor).toBeGreaterThanOrEqual(60);
        const metresFloor = [
            { x: -4, z: 0 },
            { x: 4, z: 0 },
            { x: 4, z: -3 },
            { x: -4, z: -3 },
        ];
        const inputFiles: ContentFiles = {
            "content/worlds.json": { worlds: [{ id: "street", name: "Street", start: "coop" }] },
            "content/items.json": { start: [], items: {} },
            "content/characters.json": {
                protagonist: { name: "Paws Anka", model: "character/protagonist" },
                characters: [
                    { id: "cashier", name: "Cashier", model: "character/cashier" },
                    { id: "shopper", name: "Shopper", model: "character/shopper" },
                    { id: "pal", name: "Pal", model: "character/pal" },
                ],
            },
            "content/objects.json": { objects: [{ id: "basket", name: "Basket", model: "object/basket" }] },
            "content/stats.json": { stats: [] },
            "content/acts.json": { acts: [{ id: "one", name: "Act One", goals: [{ id: "g", name: "G" }] }] },
            "content/rooms/coop.json": {
                world: "street",
                model: "scene/coop",
                label: "CO-OP",
                place: { verb: "In", name: "the Co-op" },
                hint: "",
                start: { x: 0, z: -1 },
                walkable: metresFloor,
                seatGroups: [["bench-1", "bench-2"]],
                hotspots: [
                    {
                        id: "front",
                        name: "Front door",
                        verb: "Go out",
                        target: { node: "front" },
                        walkTo: { x: -3, z: -1 },
                        door: true,
                        interactions: [],
                    },
                    {
                        id: "cashier",
                        name: "Cashier",
                        verb: "Talk to",
                        target: { entity: "cashier", at: { x: 2.5, z: -1 } },
                        walkTo: { x: 2, z: -1 },
                        interactions: [],
                    },
                    {
                        id: "shopper",
                        name: "Shopper",
                        verb: "Talk to",
                        target: {
                            entity: "shopper",
                            at: { x: -2, z: -1 },
                            seats: ["bench-1", "bench-2"],
                            clip: "chat",
                            visit: { via: "front", stayMs: 25000, awayMs: 12000, with: ["pal"] },
                            patrol: {
                                once: true,
                                path: [
                                    { at: { x: -1.5, z: -1 }, hold: { object: "basket", state: "empty" }, pauseMs: 1200 },
                                    {
                                        pick: 2,
                                        from: [
                                            { at: { x: -0.5, z: -1.5 }, clip: "use", heldState: "next" },
                                            { at: { x: 0.5, z: -1.5 }, clip: "use", heldState: "next" },
                                            { at: { x: 1.0, z: -1.5 }, clip: "use", heldState: "full" },
                                        ],
                                        heldStates: ["half", "full"],
                                    },
                                    {
                                        at: { x: 1.8, z: -1 },
                                        queue: {
                                            id: "till",
                                            spacing: 0.7,
                                            max: 4,
                                            behind: { x: -1, z: 0 },
                                            cashier: "cashier",
                                            cashierClip: "use",
                                        },
                                        counterpart: { character: "cashier", clip: "wave" },
                                        pauseMs: 2000,
                                    },
                                ],
                            },
                        },
                        walkTo: { x: -1.5, z: -1 },
                        interactions: [],
                    },
                    {
                        id: "pal",
                        name: "Pal",
                        verb: "Talk to",
                        target: { entity: "pal", at: { x: -1.8, z: -1 } },
                        walkTo: { x: -1.5, z: -1 },
                        interactions: [],
                    },
                ],
            },
        };

        const { exported } = roundTrip(inputFiles);
        const manifest = JSON.parse(String(exported.files.find((f) => f.path === "manifest.json")?.content));
        expect(manifest.schemaVersion).toBe("1.60");
        expect(readManifest(manifest).issues).toEqual([]);
    });
});
