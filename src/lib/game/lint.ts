import { gameIdOf } from "@/lib/game/bundle";
import { engineFindings } from "@/lib/game/engine";
import { modelFileProblem } from "@/lib/game/punland/domain";
import { checkedAt, type ModelIndex } from "@/lib/game/model-index";
import { isOnFloor, pointLabel } from "@/lib/game/floor";
import { earlyFactUses, earlyNameUses } from "@/lib/game/fact-uses";
import { improvQualityIssues } from "@/lib/game/improv-quality";
import { goalTree } from "@/lib/game/goal-tree";
import { entityNames, hotspotName } from "@/lib/game/hotspot-names";
import { canGive, mayKnow } from "@/lib/game/knowledge";
import { linksOf, modelKindMatches, modelKindText, modelLinksOf, nodeConditionsOf, nodeEffectsOf, referenceFound, referenceKindText, referencesOf, type Reference, type ReferenceKind } from "@/lib/game/references";
import {
    CHOICE_TOKEN,
    formatPath,
    heldOf,
    isDirectorPersonality,
    isEntityHotspot,
    isPatrolPool,
    isPatrolStop,
    patrolPointsOf,
    servicePointPlace,
    serviceTablePlace,
    type Act,
    type Condition,
    type Effect,
    type GameObjectEntry,
    type GameObjectKind,
    type Goal,
    type HintStep,
    type EntityHotspot,
    type Hotspot,
    type Room,
    type Knowledge,
    type Path,
    type WeekGate,
} from "@/schemas/game-objects";

/**
 * The game linter (openspec/specs/game-linter): checks a whole game's data and reports what a
 * player would trip over. A pure function of the game's objects, so the app, the MCP tools and
 * the export all report the same findings.
 *
 * Rule: lint reasons only about objects the export emits. Annie-only planning objects such as
 * puzzles never appear in the exported bundle (bundle.ts), so they do not act as triggers and do
 * not count toward reachability, softlocks, or whether a flag or item is used.
 */

export interface ObjectRef {
    kind: GameObjectKind;
    id: string;
}

export interface Finding {
    severity: "error" | "warning";
    message: string;
    object: ObjectRef;
    /** A path in the object, e.g. `hotspots[door].interactions[0].effects[0].goTo`. */
    field: string;
    related?: { object: ObjectRef; field: string }[];
}

export interface LintResult {
    errors: Finding[];
    warnings: Finding[];
}

type Reaction = { when?: Condition[]; effects: Effect[] };

/** A place in the game where effects run: an interaction, a reaction, an outcome… */
interface Trigger {
    object: ObjectRef;
    entry: GameObjectEntry;
    path: Path;
    /** The room the trigger is in, if it is in one. */
    room?: string;
    when: Condition[];
    effects: Effect[];
    /** The item a use interaction uses, or an item combination's other item. */
    uses?: string;
    /** The hotspot the trigger belongs to, for messages. */
    label: string;
}

/**
 * What the engine takes as a game's or a sheet's id (punland frontend/src/content/manifest.ts
 * GAME_ID and GAME_ID_MAX, backend/src/punland_api/bundles.py SHEET_FILE), and the most its
 * backend's conversation key "<game>/<character>" holds (punland_api/saves.py, the width of the
 * conversations table's character column).
 */
const ENGINE_ID = /^[a-z0-9][a-z0-9-]*$/;
const GAME_ID_MAX = 40;
const SAVE_KEY_MAX = 40;

/**
 * A room's id is its file's name in the bundle (punland content/validate.ts ROOM_FILE), which the
 * engine fetches as a URL: # and ? would end its path, a host decodes a % escape in it, and the URL
 * parser drops every tab and line break.
 */
const isFileName = (id: string) => !/[/\\#?%\t\n\r]/.test(id) && id !== "." && id !== "..";

const conditionKey = (c: Condition): string =>
    "not" in c ? `not ${conditionKey(c.not)}` : JSON.stringify(Object.entries(c).sort(([a], [b]) => a.localeCompare(b)));

/** Whether two conditions can never both hold: one negates the other, or they want one flag at different values. */
const contradicts = (a: Condition, b: Condition): boolean =>
    ("not" in a && conditionKey(a.not) === conditionKey(b)) ||
    ("not" in b && conditionKey(b.not) === conditionKey(a)) ||
    ("flag" in a && "flag" in b && a.flag === b.flag && a.is !== undefined && b.is !== undefined && a.is !== b.is);

/** Whether two lists of conditions, each true when all of its conditions are, can never both be true. */
const neverBoth = (a: Condition[], b: Condition[]) => a.some((x) => b.some((y) => contradicts(x, y)));

/** The path of a trigger's `i`th effect: a character's onQuit and an act's onStart hold their effects directly. */
const effectPath = (t: Trigger, i: number): Path => (t.path.at(-1) === "onQuit" || t.path.at(-1) === "onStart" ? [...t.path, i] : [...t.path, "effects", i]);

/** All effects in `effects`, including any nested `compose.onWritten`, `connect.onSolved` and `prompt` option effects, in execution order. */
function flatEffects(effects: readonly Effect[]): Effect[] {
    const out: Effect[] = [];
    for (const eff of effects) {
        out.push(eff);
        if ("compose" in eff && eff.onWritten) out.push(...flatEffects(eff.onWritten));
        if ("connect" in eff && eff.onSolved) out.push(...flatEffects(eff.onSolved));
        if ("prompt" in eff) for (const option of eff.options) out.push(...flatEffects(option.effects));
    }
    return out;
}

/** Each effect in a trigger with its full path, including nested `compose.onWritten` effects. */
function triggerEffects(t: Trigger): { effect: Effect; path: Path }[] {
    const out: { effect: Effect; path: Path }[] = [];
    const walk = (effects: readonly Effect[], pathAt: (i: number) => Path) => {
        effects.forEach((effect, i) => {
            const path = pathAt(i);
            out.push({ effect, path });
            if ("compose" in effect && effect.onWritten) {
                walk(effect.onWritten, (j) => [...path, "onWritten", j]);
            }
            if ("connect" in effect && effect.onSolved) {
                walk(effect.onSolved, (j) => [...path, "onSolved", j]);
            }
            if ("prompt" in effect) {
                effect.options.forEach((option, o) => walk(option.effects, (j) => [...path, "options", o, "effects", j]));
            }
        });
    };
    walk(t.effects, (i) => effectPath(t, i));
    return out;
}

/** What holds when a band member quits: their one stay condition fails; with several, which one fails is unknown, so nothing is assumed. */
const quitWhen = (stays: Condition[] | undefined): Condition[] => (stays?.length === 1 ? ["not" in stays[0] ? stays[0].not : { not: stays[0] }] : []);

const refOf = (entry: GameObjectEntry): ObjectRef => ({ kind: entry.kind, id: entry.object.id });

function triggersOf(entry: GameObjectEntry): Trigger[] {
    const object = refOf(entry);
    const reactions = (list: Reaction[] | undefined, path: Path, label: string, room?: string): Trigger[] =>
        (list ?? []).map((r, i) => ({ object, entry, path: [...path, i], room, when: r.when ?? [], effects: r.effects, label }));
    switch (entry.kind) {
        case "room": {
            const room = entry.object;
            return [
                ...room.hotspots.flatMap((hotspot, h) =>
                    hotspot.interactions.map((interaction, i): Trigger => ({
                        object,
                        entry,
                        path: ["hotspots", h, "interactions", i],
                        room: room.id,
                        when: [...(hotspot.presentWhen ?? []), ...(interaction.when ?? [])],
                        effects: interaction.effects,
                        uses: interaction.item,
                        label: hotspot.id,
                    })),
                ),
                ...reactions(room.onStart, ["onStart"], `${room.id} on entering`, room.id),
            ];
        }
        case "item":
            return [
                ...(entry.object.uses ?? []).map((use, i): Trigger => ({
                    object,
                    entry,
                    path: ["uses", i],
                    when: use.when ?? [],
                    effects: use.effects,
                    uses: use.item,
                    label: `${entry.object.id} with ${use.item}`,
                })),
                ...reactions(entry.object.onUse, ["onUse"], `using ${entry.object.id}`),
            ];
        case "world":
            return reactions(entry.object.press, ["press"], `pressing ${entry.object.id}`);
        case "watch":
            return [{ object, entry, path: [], when: entry.object.when, effects: entry.object.effects, label: `watch ${entry.object.id}` }];
        case "character":
            return [
                // onQuit runs once stays stops holding: with one condition that is its negation; with several, any of them failing, which no list says.
                ...(entry.object.onQuit ? [{ object, entry, path: ["onQuit"], when: quitWhen(entry.object.stays), effects: entry.object.onQuit, label: `${entry.object.id} quitting` }] : []),
                ...(entry.object.triggers ?? []).flatMap((trigger, t) =>
                    trigger.onFire.map((r, i): Trigger => ({
                        object,
                        entry,
                        path: ["triggers", t, "onFire", i],
                        when: [...(trigger.when ?? []), ...(r.when ?? [])],
                        effects: r.effects,
                        label: `${entry.object.id} trigger ${trigger.id}`,
                    })),
                ),
                ...(entry.object.deals ?? []).flatMap((deal, d): Trigger[] => [
                    ...(deal.reveal
                        ? [
                              {
                                  object,
                                  entry,
                                  path: ["deals", d, "reveal"] as Path,
                                  when: [...(deal.when ?? []), ...(deal.reveal.when ?? [])],
                                  effects: deal.reveal.effects,
                                  label: `${entry.object.id} deal ${deal.id} reveal`,
                              },
                          ]
                        : []),
                    {
                        object,
                        entry,
                        path: ["deals", d, "gives"] as Path,
                        when: [...(deal.when ?? []), ...(deal.requires ?? [])],
                        effects: deal.gives.effects,
                        label: `${entry.object.id} deal ${deal.id}`,
                    },
                ]),
            ];
        case "weeks":
            return [
                ...reactions(entry.object.onClose, ["onClose"], "closing the week"),
                ...reactions(entry.object.day?.onEnd, ["day", "onEnd"], "ending the day"),
                ...reactions(entry.object.day?.onMorning, ["day", "onMorning"], "next morning"),
                ...reactions(entry.object.day?.startWith, ["day", "startWith"], "starting day 1"),
                ...reactions(entry.object.day?.eve?.onArrive, ["day", "eve", "onArrive"], "the eve before show night"),
            ];
        case "puzzle":
            // Puzzles are Annie-only planning objects that bundle.ts never emits, so they do not act in the game.
            return [];
        case "act":
            // What reaching a goal does runs once the goal is reached, wherever that happens; what
            // starting the act does, once the act begins.
            return [
                ...(entry.object.onStart ? [{ object, entry, path: ["onStart"], when: [], effects: entry.object.onStart, label: `act ${entry.object.id} starting` }] : []),
                ...goalTree(entry.object.goals).flatMap(({ goal, path }) =>
                    reactions(goal.onReach, [...path, "onReach"], `reaching goal ${goal.id}`),
                ),
            ];
        case "conversation":
            return entry.object.nodes.flatMap((node, n) =>
                nodeEffectsOf(node).map(({ effects, path }): Trigger => ({ object, entry, path: ["nodes", n, ...path], when: [], effects, label: `${entry.object.id} ${node.id}` })),
            );
        case "knowledge":
            // What learning it does runs once a character gives it.
            return [{ object, entry, path: [], when: [], effects: entry.object.effects ?? [], label: `learning ${entry.object.id}` }];
        default:
            return [];
    }
}

/** What a path leads to in an object. */
function valueAt(object: unknown, path: Path): unknown {
    return path.reduce<unknown>((at, key) => (at !== null && typeof at === "object" ? (at as Record<string | number, unknown>)[key] : undefined), object);
}

/** Every condition in objects the export emits. */
function conditionsOf(entries: GameObjectEntry[]): Condition[] {
    const out: Condition[] = [];
    const walk = (c: Condition) => {
        out.push(c);
        if ("not" in c) walk(c.not);
        if ("any" in c) c.any.forEach(walk);
    };
    for (const entry of entries) {
        for (const t of triggersOf(entry)) t.when.forEach(walk);
        if (entry.kind === "game") (entry.object.says ?? []).flatMap((s) => s.when ?? []).forEach(walk);
        if (entry.kind === "act") (entry.object.next ?? []).forEach((n) => (n.when ?? []).forEach(walk));
        if (entry.kind === "world") [...(entry.object.unlockWhen ?? []), ...(entry.object.press ?? []).flatMap((r) => r.when ?? [])].forEach(walk);
        if (entry.kind === "question") [...(entry.object.opensWhen ?? []), ...(entry.object.closesWhen ?? [])].forEach(walk);
        if (entry.kind === "character") {
            [
                ...(entry.object.situation ?? []).flatMap((s) => s.when ?? []),
                ...(entry.object.goals ?? []).flatMap((g) => g.when ?? []),
                ...(entry.object.stays ?? []),
                ...(entry.object.triggers ?? []).flatMap((t) => (t.notYet ?? []).flatMap((ny) => ny.when ?? [])),
                ...(entry.object.deals ?? []).flatMap((d) => [
                    ...(d.when ?? []),
                    ...(d.reveal?.when ?? []),
                    ...(d.requires ?? []),
                    ...(d.notYet ?? []).flatMap((ny) => ny.when ?? []),
                ]),
                ...(isDirectorPersonality(entry.object.personality) ? (entry.object.personality.happyWhen ?? []) : []),
            ].forEach(walk);
        }
        if (entry.kind === "weeks") {
            (entry.object.director?.recruitable ?? []).forEach((r) => (r.when ?? []).forEach(walk));
        }
        if (entry.kind === "room") {
            entry.object.hotspots.forEach((h) => (h.presentWhen ?? []).forEach(walk));
            (entry.object.props ?? []).forEach((p) => (p.presentWhen ?? []).forEach(walk));
            (entry.object.hints ?? []).forEach((h) => (h.when ?? []).forEach(walk));
        }
        if (entry.kind === "conversation") entry.object.nodes.flatMap(nodeConditionsOf).forEach(({ when }) => (when ?? []).forEach(walk));
        if (entry.kind === "ranking") entry.object.entries.forEach((e) => e.score.forEach((row) => (row.when ?? []).forEach(walk)));
    }
    return out;
}

function existing(entries: GameObjectEntry[]): Map<ReferenceKind, Set<string>> {
    const ids = new Map<ReferenceKind, Set<string>>();
    const add = (kind: ReferenceKind, id: string) => {
        if (!ids.has(kind)) ids.set(kind, new Set());
        ids.get(kind)!.add(id);
    };
    for (const entry of entries) {
        if (entry.kind !== "game" && entry.kind !== "puzzle" && entry.kind !== "weeks" && entry.kind !== "routine" && entry.kind !== "preset") add(entry.kind, entry.object.id);
        if (entry.kind === "act") goalTree(entry.object.goals).forEach(({ goal }) => add("goal", goal.id));
    }
    return ids;
}

const sortFindings = (list: Finding[]) =>
    list.sort((a, b) => `${a.object.kind}/${a.object.id}/${a.field}/${a.message}`.localeCompare(`${b.object.kind}/${b.object.id}/${b.field}/${b.message}`));

/** The stats a computed stat runs through back to itself, or null when its sum ends. */
function sumCycle(start: string, sums: ReadonlyMap<string, readonly string[]>): string[] | null {
    const walk = (id: string, path: string[]): string[] | null => {
        for (const part of sums.get(id) ?? []) {
            if (part === start) return [...path, part];
            if (path.includes(part)) continue;
            const found = walk(part, [...path, part]);
            if (found) return found;
        }
        return null;
    };
    return walk(start, [start]);
}

/** Whether `when` conditions allow `actId` to be active (Punland #594 `whenAllowsAct`). */
function whenAllowsAct(when: readonly Condition[] | undefined, actId: string): boolean {
    const allows = (c: Condition): boolean => {
        if ("act" in c) return c.act === actId;
        if ("not" in c) return "act" in c.not ? c.not.act !== actId : true;
        return true;
    };
    return (when ?? []).every(allows);
}

/** Whether a `repeat: true` deal is gated by `requires` or a non-act condition in `when` (Punland #594). */
function hasRepeatGate(when: readonly Condition[] | undefined, requires: readonly Condition[] | undefined): boolean {
    if (requires !== undefined && requires.length > 0) return true;
    const isActOnly = (c: Condition): boolean => ("act" in c ? true : "not" in c ? isActOnly(c.not) : "any" in c ? c.any.every(isActOnly) : false);
    return (when ?? []).some((c) => !isActOnly(c));
}

/** Item ids positively required via `has` in `conditions` (skipping `not`, matching Punland #594). */
function requiredHasItems(list: readonly Condition[] | undefined): string[] {
    if (!list) return [];
    return list.flatMap((c) => ("has" in c ? [c.has] : []));
}

/** Item ids positively required via `has` or `wearing` in `conditions` (skipping `not`, recursing into `any`). */
function positiveConditionItems(list: readonly Condition[] | undefined): string[] {
    if (!list) return [];
    const walk = (c: Condition): string[] => {
        if ("has" in c) return [c.has];
        if ("wearing" in c) return [c.wearing];
        if ("any" in c) return c.any.flatMap(walk);
        return [];
    };
    return list.flatMap(walk);
}

/** Case-insensitive whole-phrase match for an item name inside qualities prose (Punland #594). */
function mentionsName(text: string, name: string): boolean {
    const escaped = name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`, "i").test(text);
}

const COMMON_WORDS = new Set("a an and the of for to in on at with by from my your his her its".split(" "));

/** The words of a name that could give away what it names: "Mane" and "string" of "Mane string". */
const distinctiveWords = (name: string): string[] => name.split(/[^\p{L}\p{N}]+/u).filter((word) => word.length >= 3 && !COMMON_WORDS.has(word.toLowerCase()));

/** What a deal and a trigger can both bring about, in words, each with the object it is about. */
function outcomesOf(effects: readonly Effect[]): Map<string, string> {
    const out = new Map<string, string>();
    for (const eff of flatEffects(effects)) {
        if ("reachGoal" in eff) out.set(`reaches goal ${eff.reachGoal}`, `goal:${eff.reachGoal}`);
        if ("give" in eff) out.set(`gives ${eff.give}`, `item:${eff.give}`);
        if ("join" in eff) out.set(`adds ${eff.join} to the band`, `character:${eff.join}`);
        if ("set" in eff) out.set(`sets flag ${eff.set} to ${String(eff.to)}`, `flag:${eff.set}`);
    }
    return out;
}

/** Whether a condition names one of the objects `outcomesOf` gives, in its `not` and `any` too. */
function namesOutcome(c: Condition, about: ReadonlySet<string>): boolean {
    if ("not" in c) return namesOutcome(c.not, about);
    if ("any" in c) return c.any.some((sub) => namesOutcome(sub, about));
    if ("goal" in c) return about.has(`goal:${c.goal}`);
    if ("shown" in c) return about.has(`goal:${c.shown}`);
    if ("flag" in c) return about.has(`flag:${c.flag}`);
    if ("has" in c) return about.has(`item:${c.has}`);
    if ("wearing" in c) return about.has(`item:${c.wearing}`);
    if ("pickedUp" in c) return about.has(`item:${c.pickedUp}`);
    if ("inBand" in c) return about.has(`character:${c.inBand}`);
    return false;
}

/** Whether two lists of conditions could hold at once. Unlike `neverBoth`, takes two different acts as exclusive. */
function canCoincide(a: Condition[], b: Condition[]): boolean {
    const actsAllowed = (from: Condition[], to: Condition[]) => from.every((c) => !("act" in c) || whenAllowsAct(to, c.act));
    return !neverBoth(a, b) && actsAllowed(a, b) && actsAllowed(b, a);
}

/** Whether a condition always holds while weeks are active (Punland #593 / #605 `alwaysHoldsDuringWeek`). */
function alwaysHoldsDuringWeek(when: readonly Condition[] | undefined, from: WeekGate, until?: WeekGate): boolean {
    const holds = (c: Condition): boolean => {
        if ("act" in c) return "act" in from && c.act === from.act;
        if ("flag" in c) return "flag" in from && c.flag === from.flag && (c.is === undefined || c.is === true);
        if ("week" in c) return (c.week.atLeast ?? 0) <= 1 && c.week.atMost === undefined;
        if ("day" in c) return (c.day.atLeast ?? 0) === 0 && c.day.atMost === undefined;
        if ("not" in c) {
            if (!until) return false;
            if ("act" in until && "act" in c.not) return c.not.act === until.act;
            if ("flag" in until && "flag" in c.not) return c.not.flag === until.flag && (c.not.is === undefined || c.not.is === true);
            return false;
        }
        if ("any" in c) return c.any.some(holds);
        return false;
    };
    return !when || when.length === 0 || when.every(holds);
}

export interface LintOptions {
    /** The model files the game ships, when fetched: a model whose file is not among them is an error. */
    modelIndex?: ModelIndex | null;
}

export function lintGame(entries: GameObjectEntry[], options: LintOptions = {}): LintResult {
    const errors: Finding[] = [];
    const warnings: Finding[] = [];
    const error = (entry: GameObjectEntry, path: Path, message: string, related?: Finding["related"]) =>
        errors.push({ severity: "error", message, object: refOf(entry), field: formatPath(path, entry.object), ...(related && { related }) });
    const warn = (entry: GameObjectEntry, path: Path, message: string) =>
        warnings.push({ severity: "warning", message, object: refOf(entry), field: formatPath(path, entry.object) });

    const ids = existing(entries);
    const has = (kind: ReferenceKind, id: string) => ids.get(kind)?.has(id) ?? false;
    const game = entries.find((e) => e.kind === "game");
    const triggers = entries.flatMap(triggersOf);
    const goals = new Map(entries.flatMap((e) => (e.kind === "act" ? goalTree(e.object.goals).map((p) => [p.goal.id, p.goal] as const) : [])));
    const allEffects = triggers.flatMap((t) => flatEffects(t.effects));
    const conditions = conditionsOf(entries);

    // ── Schema and references ─────────────────────────────────────────────────
    if (!game) {
        errors.push({ severity: "error", message: "The game has no settings: a start room, start items and a protagonist", object: { kind: "game", id: "game" }, field: "" });
    }
    for (const entry of entries) {
        const refs: Reference[] = [...referencesOf(entry), ...linksOf(entry)];
        // A hotspot's entity is a character or a prop: linksOf names both, one is enough.
        const entityPaths = new Set<string>();
        for (const ref of refs) {
            const key = JSON.stringify(ref.path);
            const isEntity = ref.path.includes("entity");
            if (isEntity) {
                if (entityPaths.has(key)) continue;
                entityPaths.add(key);
                if (has("character", ref.id) || has("object", ref.id)) continue;
                error(entry, ref.path, `no character or prop "${ref.id}" exists`);
                continue;
            }
            if (!referenceFound(ref, has)) error(entry, ref.path, `no ${referenceKindText(ref)} "${ref.id}" exists`);
        }
    }

    // ── Daily routines (Punland schema 1.61) ──────────────────────────────────
    const routineRooms = new Map(entries.flatMap((e) => (e.kind === "room" ? [[e.object.id, e.object] as const] : [])));
    for (const entry of entries) {
        if (entry.kind !== "routine") continue;
        entry.object.slots.forEach((slot, i) => {
            const room = routineRooms.get(slot.room);
            if (!room) return;
            if (slot.door !== undefined && !room.hotspots.some((h) => h.id === slot.door && "door" in h && h.door === true)) {
                error(entry, ["slots", i, "door"], `"${slot.door}" is not a door hotspot of room "${slot.room}"`);
            }
            if (slot.errand !== undefined) {
                const errand = room.hotspots.find((h) => h.id === slot.errand);
                if (!errand) error(entry, ["slots", i, "errand"], `room "${slot.room}" has no hotspot "${slot.errand}" to take the errand from`);
                else if (!("entity" in errand.target) || !errand.target.patrol) {
                    warn(entry, ["slots", i, "errand"], `hotspot "${slot.errand}" of room "${slot.room}" has no patrol, so the character stands by the door`);
                }
            }
        });
    }

    // ── Models of the wrong kind ──────────────────────────────────────────────
    // A save refuses one, but a model can change kind after: an item's picture is an object model.
    const modelKinds = new Map(entries.flatMap((e) => (e.kind === "model" ? [[e.object.id, e.object.kind] as const] : [])));
    for (const entry of entries) {
        for (const use of modelLinksOf(entry)) {
            const kind = modelKinds.get(use.id);
            if (kind !== undefined && !modelKindMatches(use, kind)) {
                error(entry, use.path, `model "${use.id}" is a ${kind} model, not a ${modelKindText(use)} model`);
            }
        }
    }

    // ── Ids the engine finds files by ─────────────────────────────────────────
    if (game?.kind === "game") {
        const { name } = game.object;
        const gameId = gameIdOf(name);
        if (gameId === "") {
            error(game, ["name"], `the game's name "${name}" needs a letter or a digit: the engine names the game after it`);
        } else if (gameId.length > GAME_ID_MAX) {
            error(game, ["name"], `the game's name "${name}" is too long: the engine names the game "${gameId}", ${gameId.length} characters, and takes at most ${GAME_ID_MAX}`);
        }
        const talking = new Set<string>();
        for (const e of entries) {
            if (e.kind === "conversation" && e.object.nodes.some((node) => node.type === "improv")) talking.add(e.object.character);
        }
        for (const character of entries) {
            if (character.kind !== "character" || !talking.has(character.object.id)) continue;
            const { id } = character.object;
            const key = `${gameId}/${id}`;
            if (!ENGINE_ID.test(id)) {
                error(character, [], `character "${id}" has an improvised conversation, and the engine reads a character's sheet only for an id of lowercase letters, digits and dashes`);
            } else if (gameId !== "" && key.length > SAVE_KEY_MAX) {
                error(character, [], `the engine saves the conversation with character "${id}" as "${key}", ${key.length} characters, and takes at most ${SAVE_KEY_MAX}: shorten the game's name or the character's id`);
            }
        }
    }
    for (const room of entries) {
        if (room.kind === "room" && !isFileName(room.object.id)) {
            error(room, [], `the id of room "${room.object.id}" names its file in the bundle, so it cannot hold / \\ # ? %, a tab or a line break, or be . or ..`);
        }
    }

    // ── Moves ─────────────────────────────────────────────────────────────────
    // What a `move` can move: an entity hotspot (a character or an object placed in a room).
    const entityRooms = new Map<string, string[]>();
    for (const room of entries) {
        if (room.kind !== "room") continue;
        for (const h of room.object.hotspots) {
            if ("entity" in h.target) entityRooms.set(h.id, [...(entityRooms.get(h.id) ?? []), room.object.id]);
        }
    }
    const floorOf = (id: string) => entries.find((e): e is Extract<GameObjectEntry, { kind: "room" }> => e.kind === "room" && e.object.id === id)?.object.walkable;
    for (const t of triggers) {
        for (const { effect: eff, path } of triggerEffects(t)) {
            if (!("move" in eff)) continue;
            if (eff.move !== "player") {
                const inRooms = entityRooms.get(eff.move);
                if (!inRooms) {
                    error(t.entry, [...path, "move"], `${t.label}: move names "${eff.move}", which is no character or object placed in a room (nor "player")`);
                } else if (t.room && !inRooms.includes(t.room)) {
                    warn(t.entry, [...path, "move"], `${t.label}: "${eff.move}" is not in room ${t.room}, so this move happens out of sight`);
                }
                continue;
            }
            const floor = t.room ? floorOf(t.room) : undefined;
            if (!floor) {
                warn(t.entry, path, `${t.label}: a move of the player outside a room's cutscene cannot be checked against a floor`);
                continue;
            }
            for (const key of ["from", "to"] as const) {
                const point = eff[key];
                if (point && !isOnFloor(point, floor)) {
                    error(t.entry, [...path, key], `${t.label}: the player cannot move to ${pointLabel(point)}: it is off room ${t.room}'s floor`);
                }
            }
        }
    }

    // ── Hiding the player ─────────────────────────────────────────────────────
    for (const t of triggers) {
        let hiddenAt: Path | null = null;
        for (const { effect: eff, path } of triggerEffects(t)) {
            if ("hide" in eff) hiddenAt = path;
            if (!("show" in eff)) continue;
            hiddenAt = null;
            const floor = t.room ? floorOf(t.room) : undefined;
            if (eff.at && floor && !isOnFloor(eff.at, floor)) {
                error(t.entry, [...path, "at"], `${t.label}: the player cannot appear at ${pointLabel(eff.at)}: it is off room ${t.room}'s floor`);
            }
        }
        if (hiddenAt !== null) {
            error(t.entry, hiddenAt, `${t.label}: hides the player with no "show" after it, so the player would be left out of the scene`);
        }
    }

    // ── Zooming the camera ────────────────────────────────────────────────────
    for (const t of triggers) {
        let zoomedAt: Path | null = null;
        for (const { effect: eff, path } of triggerEffects(t)) {
            if ("zoomOut" in eff) zoomedAt = null;
            if ("pullBack" in eff) {
                zoomedAt = path;
                continue;
            }
            if (!("zoom" in eff) && !("dollyZoom" in eff)) continue;
            zoomedAt = path;
            const [field, on] = "zoom" in eff ? ["zoom", eff.zoom] : ["dollyZoom", eff.dollyZoom];
            // The protagonist ("player") is always there to zoom on.
            if (on === "player") continue;
            const room = t.room ? entries.find((e): e is Extract<GameObjectEntry, { kind: "room" }> => e.kind === "room" && e.object.id === t.room) : undefined;
            if (room && !room.object.hotspots.some((h) => h.id === on)) {
                error(t.entry, [...path, field], `${t.label}: zooms on "${on}", which is neither a hotspot of room ${t.room} nor the protagonist`);
            }
        }
        if (zoomedAt !== null) {
            error(t.entry, zoomedAt, `${t.label}: zooms in with no "zoom out" after it, so the camera would stay in`);
        }
    }

    // ── Smoke over hotspots ───────────────────────────────────────────────────
    for (const t of triggers) {
        const room = t.room ? entries.find((e): e is Extract<GameObjectEntry, { kind: "room" }> => e.kind === "room" && e.object.id === t.room) : undefined;
        if (!room) continue;
        for (const { effect: eff, path } of triggerEffects(t)) {
            if (!("smoke" in eff)) continue;
            eff.smoke.forEach((id, i) => {
                if (!room.object.hotspots.some((h) => h.id === id)) {
                    error(t.entry, [...path, "smoke", i], `${t.label}: puts smoke over "${id}", which is not a hotspot of room ${t.room}`);
                }
            });
        }
    }

    // ── Fading the screen ─────────────────────────────────────────────────────
    for (const t of triggers) {
        let fadedAt: Path | null = null;
        for (const { effect: eff, path } of triggerEffects(t)) {
            if ("fade" in eff) fadedAt = eff.fade === "out" ? path : null;
        }
        if (fadedAt !== null) {
            warn(t.entry, fadedAt, `${t.label}: fades out with no "fade in" after it, so the screen would stay dark`);
        }
    }

    // ── Goals ─────────────────────────────────────────────────────────────────
    for (const t of triggers) {
        for (const { effect: eff, path } of triggerEffects(t)) {
            if (!("reachGoal" in eff) || !goals.get(eff.reachGoal)?.goals?.length) continue;
            warn(t.entry, [...path, "reachGoal"], `${t.label}: reaches goal ${eff.reachGoal} itself, though it holds goals and is reached once they all are: was this meant for one of them?`);
        }
    }

    // ── Placed entities off the walkable floor ────────────────────────────────
    // The engine stands a placed character or object anywhere on its room's 3D floor, which only
    // the engine can check: behind a counter, where the player can't walk, is fine. A warning, then.
    const entities = entityNames(entries);
    for (const room of entries) {
        if (room.kind !== "room") continue;
        room.object.hotspots.forEach((h, index) => {
            if (isEntityHotspot(h) && !isOnFloor(h.target.at, room.object.walkable)) {
                warn(room, ["hotspots", index, "target", "at"], `Room ${room.object.id}: ${hotspotName(h, entities)} stands at ${pointLabel(h.target.at)}, off the room's walkable floor: fine behind a counter, if it is on the room's 3D floor; to start it off-screen, give its first move a "from" point instead`);
            }
        });
    }

    // ── Facing on a prop ──────────────────────────────────────────────────────
    // Only a character turns to look at a point: a prop stands as it was modelled.
    const props = new Set(entries.filter((e) => e.kind === "object").map((e) => e.object.id));
    for (const room of entries) {
        if (room.kind !== "room") continue;
        room.object.hotspots.forEach((h, index) => {
            if (isEntityHotspot(h) && h.target.faces !== undefined && props.has(h.target.entity)) {
                error(room, ["hotspots", index, "target", "faces"], `Room ${room.object.id}: ${hotspotName(h, entities)} is a prop, so it can't face a point: only a character turns to look`);
            }
        });
    }

    // ── Seats, doors, service, queues and groups (schemas 1.39, 1.40, 1.56, 1.59, 1.60) ──
    const NODE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
    const modelFiles = new Map(entries.flatMap((e) => (e.kind === "model" ? [[e.object.id, e.object.file] as const] : [])));
    const objectModelFiles = new Map(
        entries.flatMap((e) => {
            if (e.kind !== "object") return [];
            const file = modelFiles.get(e.object.model);
            return file ? [[e.object.id, file] as const] : [];
        }),
    );
    const modelNodes = options.modelIndex && "nodes" in options.modelIndex ? options.modelIndex.nodes : undefined;
    const checkNodeId = (entry: GameObjectEntry, path: Path, value: string, kind: "place" | "seat" | "state") => {
        if (!NODE_ID.test(value)) {
            error(
                entry,
                path,
                kind === "state"
                    ? `must be the name of a prop state: the <name> of its state_<name> node`
                    : `must be the id of a ${kind} of the scene: the <id> of its ${kind}_<id> node`,
            );
            return;
        }
        if (value.startsWith(`${kind}_`)) {
            const noun = kind === "state" ? "name" : "id";
            warn(entry, path, `"${value}" starts with "${kind}_": write only the <${noun}> without the "${kind}_" prefix (otherwise the engine looks for "${kind}_${value}")`);
        }
    };
    const checkSceneNode = (entry: GameObjectEntry, path: Path, roomId: string, sceneFile: string | undefined, prefix: "place" | "seat", id: string) => {
        if (!sceneFile || !modelNodes || !NODE_ID.test(id)) return;
        const nodes = modelNodes[sceneFile];
        if (nodes && !nodes.has(`${prefix}_${id}`)) {
            error(entry, path, `Room ${roomId}: "${id}" is not a ${prefix} of ${sceneFile} (no node "${prefix}_${id}")`);
        }
    };
    const checkObjectStateNode = (entry: GameObjectEntry, path: Path, objectId: string | undefined, state: string) => {
        if (!objectId || !modelNodes || !NODE_ID.test(state)) return;
        const objFile = objectModelFiles.get(objectId);
        const nodes = objFile ? modelNodes[objFile] : undefined;
        if (nodes && !nodes.has(`state_${state}`)) {
            error(entry, path, `"${state}" is not a state of ${objFile} (no node "state_${state}")`);
        }
    };

    const roomsById = new Map(entries.flatMap((e) => (e.kind === "room" ? [[e.object.id, e.object] as const] : [])));
    const doorsIn = (room: Room) => new Set(room.hotspots.filter((h) => !isEntityHotspot(h) && h.door === true).map((h) => h.id));
    const characterIds = new Set(entries.filter((e) => e.kind === "character").map((e) => e.object.id));
    for (const room of entries) {
        if (room.kind !== "room") continue;
        const sceneFile = modelFiles.get(room.object.model);
        const sceneNodes = sceneFile && modelNodes ? modelNodes[sceneFile] : undefined;
        const doors = doorsIn(room.object);
        const seated = new Map<string, EntityHotspot[]>();
        const placedCharacters = new Set<string>();
        const servedPlaces = new Set<string>();
        for (const h of room.object.hotspots) {
            if (isEntityHotspot(h)) {
                if (characterIds.has(h.target.entity)) placedCharacters.add(h.target.entity);
                if (h.target.serves) {
                    for (const t of h.target.serves.tables) servedPlaces.add(serviceTablePlace(t));
                }
            }
        }
        const claimedCompanions = new Map<string, string>();
        room.object.seatGroups?.forEach((group, gIndex) => {
            group.forEach((seat, sIndex) => {
                checkNodeId(room, ["seatGroups", gIndex, sIndex], seat, "seat");
                checkSceneNode(room, ["seatGroups", gIndex, sIndex], room.object.id, sceneFile, "seat", seat);
            });
        });
        room.object.calls?.forEach((call, i) => {
            if (!room.object.hotspots.some((h) => h.id === call.from)) {
                error(room, ["calls", i, "from"], `Room ${room.object.id}: a voice calls from "${call.from}", which is no hotspot of the room`);
            }
        });
        room.object.creeps?.forEach((creep, i) => {
            for (const key of ["by", "upOn"] as const) {
                const hotspot = room.object.hotspots.find((h) => h.id === creep[key]);
                if (!hotspot) error(room, ["creeps", i, key], `Room ${room.object.id}: "${creep[key]}" creeps or is crept up on, and is no hotspot of the room`);
                else if (!isEntityHotspot(hotspot) || !characterIds.has(hotspot.target.entity)) error(room, ["creeps", i, key], `Room ${room.object.id}: "${creep[key]}" creeps or is crept up on, and places no character`);
                else if (key === "by" && (hotspot.target.patrol || hotspot.target.visit || hotspot.target.serves || hotspot.target.seat || hotspot.target.seats || hotspot.target.pose))
                    error(room, ["creeps", i, key], `Room ${room.object.id}: "${creep.by}" is on its rounds, seated or in a pose, and only one who stands still can creep`);
            }
            if (creep.by === creep.upOn) error(room, ["creeps", i, "upOn"], `Room ${room.object.id}: "${creep.by}" can't creep up on itself`);
        });
        room.object.hotspots.forEach((h, index) => {
            if (!isEntityHotspot(h)) {
                if (h.door === true) {
                    const node = h.target.node;
                    if (/^(?:leaf|spawn|hit)_/.test(node)) {
                        warn(room, ["hotspots", index, "target", "node"], `Room ${room.object.id}: door "${h.id}" targets "${node}" — write the base node name without a prefix (the scene needs leaf_${node} and spawn_${node})`);
                    }
                    if (sceneNodes) {
                        for (const part of [`leaf_${node}`, `spawn_${node}`]) {
                            if (!sceneNodes.has(part)) {
                                error(room, ["hotspots", index, "door"], `Room ${room.object.id}: door "${h.id}" needs node "${part}" in ${sceneFile}`);
                            }
                        }
                    }
                }
                return;
            }
            const at = ["hotspots", index, "target"];
            const who = hotspotName(h, entities);
            const isProp = props.has(h.target.entity);
            if (h.target.seat !== undefined) {
                if (isProp) error(room, [...at, "seat"], `Room ${room.object.id}: ${who} is a prop, so it can't sit on a seat: only a character sits`);
                checkNodeId(room, [...at, "seat"], h.target.seat, "seat");
                checkSceneNode(room, [...at, "seat"], room.object.id, sceneFile, "seat", h.target.seat);
                const earlier = seated.get(h.target.seat) ?? [];
                seated.set(h.target.seat, [...earlier, h]);
                const alongside = earlier.find((other) => !neverBoth(other.presentWhen ?? [], h.presentWhen ?? []));
                if (alongside) warn(room, [...at, "seat"], `Room ${room.object.id}: ${hotspotName(alongside, entities)} and ${who} both sit on seat "${h.target.seat}" and can be there at once`);
            }
            if (h.target.seats !== undefined) {
                if (isProp) error(room, [...at, "seats"], `Room ${room.object.id}: ${who} is a prop, so it can't sit on seats: only a character sits`);
                h.target.seats.forEach((seat, sIndex) => {
                    checkNodeId(room, [...at, "seats", sIndex], seat, "seat");
                    checkSceneNode(room, [...at, "seats", sIndex], room.object.id, sceneFile, "seat", seat);
                });
            }
            if (h.target.clip !== undefined && isProp) {
                error(room, [...at, "clip"], `Room ${room.object.id}: ${who} is a prop, so it can't play a seated clip: only a character sits`);
            }
            if (h.target.patrol !== undefined && isProp) {
                error(room, [...at, "patrol"], `Room ${room.object.id}: ${who} is a prop, so it can't walk rounds: only a character walks`);
            }
            if (h.target.visit !== undefined && isProp) {
                error(room, [...at, "visit"], `Room ${room.object.id}: ${who} is a prop, so it can't come and go: only a character visits`);
            }
            if (h.target.serves !== undefined) {
                if (isProp) error(room, [...at, "serves"], `Room ${room.object.id}: ${who} is a prop, so it can't serve tables: only a character serves`);
                const fromPlace = servicePointPlace(h.target.serves.from);
                if (fromPlace !== undefined) {
                    const p = typeof h.target.serves.from === "string" ? [...at, "serves", "from"] : [...at, "serves", "from", "place"];
                    checkNodeId(room, p, fromPlace, "place");
                    checkSceneNode(room, p, room.object.id, sceneFile, "place", fromPlace);
                }
                const backPlace = h.target.serves.back ? servicePointPlace(h.target.serves.back) : undefined;
                if (backPlace !== undefined) {
                    const p = typeof h.target.serves.back === "string" ? [...at, "serves", "back"] : [...at, "serves", "back", "place"];
                    checkNodeId(room, p, backPlace, "place");
                    checkSceneNode(room, p, room.object.id, sceneFile, "place", backPlace);
                }
                h.target.serves.tables.forEach((t, tIndex) => {
                    const place = serviceTablePlace(t);
                    const p = typeof t === "string" ? [...at, "serves", "tables", tIndex] : [...at, "serves", "tables", tIndex, "place"];
                    checkNodeId(room, p, place, "place");
                    checkSceneNode(room, p, room.object.id, sceneFile, "place", place);
                });
            }
            if (h.target.place !== undefined) {
                checkNodeId(room, [...at, "place"], h.target.place, "place");
                checkSceneNode(room, [...at, "place"], room.object.id, sceneFile, "place", h.target.place);
            }
            if (h.target.orders !== undefined) {
                if (isProp) error(room, [...at, "orders"], `Room ${room.object.id}: ${who} is a prop, so it can't order: only a character orders`);
                const customerPlace = h.target.place ?? h.target.seat;
                if (customerPlace !== undefined) {
                    if (h.target.place === undefined) checkSceneNode(room, [...at, "seat"], room.object.id, sceneFile, "place", customerPlace);
                    if (!servedPlaces.has(customerPlace)) {
                        warn(room, [...at, "orders"], `Room ${room.object.id}: ${who} orders at place "${customerPlace}", which no server in this room serves`);
                    }
                } else if (h.target.seats !== undefined) {
                    h.target.seats.forEach((seat, sIndex) => checkSceneNode(room, [...at, "seats", sIndex], room.object.id, sceneFile, "place", seat));
                    if (!h.target.seats.some((seat) => servedPlaces.has(seat))) {
                        warn(room, [...at, "orders"], `Room ${room.object.id}: ${who} orders at seats [${h.target.seats.join(", ")}], none of which a server in this room serves`);
                    }
                }
            }
            if (h.target.visit?.with) {
                h.target.visit.with.forEach((charId, wi) => {
                    const withPath = [...at, "visit", "with", wi];
                    if (characterIds.has(charId) && !placedCharacters.has(charId)) {
                        error(room, withPath, `Room ${room.object.id}: "${charId}" is not placed in this room`);
                    } else if (claimedCompanions.has(charId)) {
                        error(room, withPath, `Room ${room.object.id}: "${charId}" is already in another visit group in this room`);
                    } else {
                        claimedCompanions.set(charId, h.id);
                    }
                    const companion = room.object.hotspots.find((other) => isEntityHotspot(other) && other.target.entity === charId);
                    if (companion && isEntityHotspot(companion) && companion.target.visit?.with) {
                        error(room, withPath, `Room ${room.object.id}: "${charId}" already has its own visit.with group`);
                    }
                });
            }
            for (const [path, via] of [[[...at, "via"], h.target.via], [[...at, "visit", "via"], h.target.visit?.via]] as const) {
                if (via !== undefined && !doors.has(via)) {
                    error(room, path, `Room ${room.object.id}: ${who} comes in by "${via}", which is not a door hotspot (door: true) of the room`);
                }
            }
            if ((h.target.via !== undefined || h.target.visit?.via !== undefined) && isProp) {
                error(room, [...at, h.target.via !== undefined ? "via" : "visit"], `Room ${room.object.id}: ${who} is a prop, so it can't come and go by a door: only a character walks`);
            }
            // Patrol / errand stops (including stops inside `{ pick, from }` pools).
            let heldObject: string | undefined;
            (h.target.patrol?.path ?? []).forEach((entry, pIndex) => {
                const checkStop = (point: typeof entry, stopPath: Path, inPool: boolean) => {
                    if (!isPatrolStop(point)) return;
                    if (point.seat !== undefined) {
                        checkNodeId(room, [...stopPath, "seat"], point.seat, "seat");
                        checkSceneNode(room, [...stopPath, "seat"], room.object.id, sceneFile, "seat", point.seat);
                    }
                    if (point.seats !== undefined) {
                        point.seats.forEach((seat, sIndex) => {
                            checkNodeId(room, [...stopPath, "seats", sIndex], seat, "seat");
                            checkSceneNode(room, [...stopPath, "seats", sIndex], room.object.id, sceneFile, "seat", seat);
                        });
                    }
                    if (point.place !== undefined) {
                        checkNodeId(room, [...stopPath, "place"], point.place, "place");
                        checkSceneNode(room, [...stopPath, "place"], room.object.id, sceneFile, "place", point.place);
                    }
                    if (point.orders !== undefined) {
                        const stopPlace = point.place ?? point.seat;
                        if (stopPlace !== undefined) {
                            if (point.place === undefined) checkSceneNode(room, [...stopPath, "seat"], room.object.id, sceneFile, "place", stopPlace);
                            if (!servedPlaces.has(stopPlace)) {
                                warn(room, [...stopPath, "orders"], `Room ${room.object.id}: ${who} orders at place "${stopPlace}", which no server in this room serves`);
                            }
                        } else if (point.seats !== undefined) {
                            point.seats.forEach((seat, sIndex) => checkSceneNode(room, [...stopPath, "seats", sIndex], room.object.id, sceneFile, "place", seat));
                            if (!point.seats.some((seat) => servedPlaces.has(seat))) {
                                warn(room, [...stopPath, "orders"], `Room ${room.object.id}: ${who} orders at seats [${point.seats.join(", ")}], none of which a server in this room serves`);
                            }
                        }
                    }
                    const held = heldOf(point);
                    if (held !== undefined) {
                        if (!inPool) heldObject = held.object;
                        if (held.state !== undefined) {
                            const statePath = typeof point.hold === "object" && point.hold.state !== undefined ? [...stopPath, "hold", "state"] : [...stopPath, "state"];
                            checkNodeId(room, statePath, held.state, "state");
                            checkObjectStateNode(room, statePath, held.object, held.state);
                        }
                    } else if (!inPool && (point.putAway || point.putDown !== undefined || point.pickUp !== undefined)) {
                        heldObject = undefined;
                    }
                    if (point.heldState !== undefined && point.heldState !== "next") {
                        checkNodeId(room, [...stopPath, "heldState"], point.heldState, "state");
                        checkObjectStateNode(room, [...stopPath, "heldState"], heldObject, point.heldState);
                    }
                    if (point.putDown !== undefined) {
                        checkNodeId(room, [...stopPath, "putDown", "at"], point.putDown.at, "place");
                        checkSceneNode(room, [...stopPath, "putDown", "at"], room.object.id, sceneFile, "place", point.putDown.at);
                        if (point.putDown.state !== undefined) {
                            checkNodeId(room, [...stopPath, "putDown", "state"], point.putDown.state, "state");
                            checkObjectStateNode(room, [...stopPath, "putDown", "state"], point.putDown.object, point.putDown.state);
                        }
                        if (point.putDown.becomes !== undefined) {
                            checkNodeId(room, [...stopPath, "putDown", "becomes"], point.putDown.becomes, "state");
                            checkObjectStateNode(room, [...stopPath, "putDown", "becomes"], point.putDown.object, point.putDown.becomes);
                        }
                    }
                    if (point.pickUp !== undefined) {
                        checkNodeId(room, [...stopPath, "pickUp"], point.pickUp, "place");
                        checkSceneNode(room, [...stopPath, "pickUp"], room.object.id, sceneFile, "place", point.pickUp);
                    }
                    if (point.propState !== undefined) {
                        checkNodeId(room, [...stopPath, "propState", "at"], point.propState.at, "place");
                        checkSceneNode(room, [...stopPath, "propState", "at"], room.object.id, sceneFile, "place", point.propState.at);
                        checkNodeId(room, [...stopPath, "propState", "state"], point.propState.state, "state");
                    }
                    if (typeof point.queue === "object" && point.queue.cashier !== undefined && characterIds.has(point.queue.cashier) && !placedCharacters.has(point.queue.cashier)) {
                        warn(room, [...stopPath, "queue", "cashier"], `Room ${room.object.id}: queue cashier "${point.queue.cashier}" is not placed in this room`);
                    }
                    if (point.counterpart !== undefined && characterIds.has(point.counterpart.character) && !placedCharacters.has(point.counterpart.character)) {
                        warn(room, [...stopPath, "counterpart", "character"], `Room ${room.object.id}: counterpart "${point.counterpart.character}" is not placed in this room`);
                    }
                };
                if (isPatrolPool(entry)) {
                    entry.heldStates?.forEach((st, sIndex) => {
                        checkNodeId(room, [...at, "patrol", "path", pIndex, "heldStates", sIndex], st, "state");
                        checkObjectStateNode(room, [...at, "patrol", "path", pIndex, "heldStates", sIndex], heldObject, st);
                    });
                    entry.from.forEach((pt, j) => checkStop(pt, [...at, "patrol", "path", pIndex, "from", j], true));
                } else {
                    checkStop(entry, [...at, "patrol", "path", pIndex], false);
                }
            });
        });
    }
    for (const t of triggers) {
        const roomObj = t.room ? roomsById.get(t.room) : undefined;
        const sceneFile = roomObj ? modelFiles.get(roomObj.model) : undefined;
        for (const { effect: eff, path } of triggerEffects(t)) {
            if ("sit" in eff) {
                checkNodeId(t.entry, [...path, "sit"], eff.sit, "seat");
                if (t.room) checkSceneNode(t.entry, [...path, "sit"], t.room, sceneFile, "seat", eff.sit);
            }
            if ("lie" in eff) {
                checkNodeId(t.entry, [...path, "lie"], eff.lie, "seat");
                if (t.room) checkSceneNode(t.entry, [...path, "lie"], t.room, sceneFile, "seat", eff.lie);
            }
            if ("hold" in eff && eff.state !== undefined) {
                checkNodeId(t.entry, [...path, "state"], eff.state, "state");
                checkObjectStateNode(t.entry, [...path, "state"], eff.hold, eff.state);
            }
            if ("propState" in eff) {
                checkNodeId(t.entry, [...path, "at"], eff.at, "place");
                checkNodeId(t.entry, [...path, "propState"], eff.propState, "state");
                if (t.room) checkSceneNode(t.entry, [...path, "at"], t.room, sceneFile, "place", eff.at);
            }
            if ("goTo" in eff && eff.via !== undefined) {
                const to = roomsById.get(eff.goTo);
                if (to && !doorsIn(to).has(eff.via)) error(t.entry, [...path, "via"], `${t.label}: "${eff.via}" is not a door hotspot (door: true) of room ${eff.goTo}`);
            }
            if (!("enter" in eff) && !("exit" in eff)) continue;
            const [field, id] = "enter" in eff ? ["enter", eff.enter] : ["exit", eff.exit];
            // In a room, its own placements and doors; elsewhere, any room's.
            const rooms = t.room ? [roomsById.get(t.room)].filter((r) => r !== undefined) : [...roomsById.values()];
            const placed = rooms.flatMap((r) => r.hotspots).find((h) => h.id === id && isEntityHotspot(h));
            if (!placed || !isEntityHotspot(placed) || !characterIds.has(placed.target.entity)) {
                error(t.entry, [...path, field], `${t.label}: "${id}" is no hotspot that places a character${t.room ? ` in room ${t.room}` : " in a room"}`);
            }
            if (!rooms.some((r) => doorsIn(r).has(eff.via))) {
                error(t.entry, [...path, "via"], `${t.label}: "${eff.via}" is not a door hotspot (door: true)${t.room ? ` of room ${t.room}` : " of any room"}`);
            }
        }
    }

    // ── Props on places and prop states (Punland schema 1.45, 1.56, 1.59) ─────
    const placedPlacesByRoom = new Map<string, Set<string>>();
    for (const room of entries) {
        if (room.kind !== "room") continue;
        const sceneFile = modelFiles.get(room.object.model);
        const placedPlaces = new Set<string>();
        room.object.props?.forEach((p, pIndex) => {
            placedPlaces.add(p.at);
            checkNodeId(room, ["props", pIndex, "at"], p.at, "place");
            checkSceneNode(room, ["props", pIndex, "at"], room.object.id, sceneFile, "place", p.at);
            if (p.state !== undefined) {
                checkNodeId(room, ["props", pIndex, "state"], p.state, "state");
                checkObjectStateNode(room, ["props", pIndex, "state"], p.object, p.state);
            }
            if (p.becomes !== undefined) {
                checkNodeId(room, ["props", pIndex, "becomes"], p.becomes, "state");
                checkObjectStateNode(room, ["props", pIndex, "becomes"], p.object, p.becomes);
            }
        });
        room.object.hotspots.forEach((h) => {
            if (!isEntityHotspot(h)) return;
            h.target.serves?.tables.forEach((t) => placedPlaces.add(serviceTablePlace(t)));
            for (const { point } of patrolPointsOf(h.target.patrol)) {
                if (isPatrolStop(point) && point.putDown !== undefined) placedPlaces.add(point.putDown.at);
            }
        });
        placedPlacesByRoom.set(room.object.id, placedPlaces);
        room.object.hotspots.forEach((h, hIndex) => {
            if (!isEntityHotspot(h)) return;
            for (const { point, path } of patrolPointsOf(h.target.patrol)) {
                if (!isPatrolStop(point)) continue;
                const stopPath: Path = ["hotspots", hIndex, "target", "patrol", ...path];
                if (point.pickUp !== undefined && !placedPlaces.has(point.pickUp)) {
                    warn(room, [...stopPath, "pickUp"], `Room ${room.object.id}: place "${point.pickUp}" has no prop placed on it in this room (neither in room props nor by a patrol putDown)`);
                }
                if (point.propState !== undefined && !placedPlaces.has(point.propState.at)) {
                    warn(room, [...stopPath, "propState", "at"], `Room ${room.object.id}: place "${point.propState.at}" has no prop placed on it in this room (neither in room props nor by a patrol putDown)`);
                }
            }
        });
    }
    for (const t of triggers) {
        for (const { effect: eff, path } of triggerEffects(t)) {
            if (!("propState" in eff) || !t.room) continue;
            const placedPlaces = placedPlacesByRoom.get(t.room);
            if (placedPlaces && !placedPlaces.has(eff.at)) {
                warn(t.entry, [...path, "at"], `${t.label}: place "${eff.at}" has no prop placed on it in room ${t.room} (neither in room props nor by a patrol putDown)`);
            }
        }
    }

    // ── Room conditional hints (Punland schema 1.50) ──────────────────────────
    for (const room of entries) {
        if (room.kind !== "room") continue;
        (room.object.hints ?? []).forEach((hint, i) => {
            if (!hint.text.trim()) error(room, ["hints", i, "text"], `Room ${room.object.id}: conditional hint is empty`);
        });
    }

    // ── Game-wide says lines (Punland schema 1.44) ────────────────────────────
    // Empty text is refused by the engine; digits warn so hidden scores are described in words.
    if (game?.kind === "game") {
        (game.object.says ?? []).forEach((line, i) => {
            const textPath: Path = ["says", i, "text"];
            if (!line.text.trim()) {
                error(game, textPath, "says line is empty");
            } else if (/\d/.test(line.text)) {
                warn(game, textPath, "contains digits; describe stats and scores in words, never as numbers");
            }
        });
    }

    // ── Trigger gate awareness: notYet (Punland schema 1.46) & offline ask (schema 1.90) ──
    // Empty text is refused by the engine; digits warn so hidden scores are described in words.
    for (const entry of entries) {
        if (entry.kind !== "character") continue;
        (entry.object.triggers ?? []).forEach((trigger, tIndex) => {
            if (trigger.ask !== undefined && !trigger.ask.trim()) {
                error(entry, ["triggers", tIndex, "ask"], `trigger "${trigger.id}": ask text is empty`);
            }
            (trigger.notYet ?? []).forEach((ny, nIndex) => {
                const textPath: Path = ["triggers", tIndex, "notYet", nIndex, "text"];
                if (!ny.text.trim()) {
                    error(entry, textPath, `trigger "${trigger.id}": notYet text is empty`);
                } else if (/\d/.test(ny.text)) {
                    warn(entry, textPath, "contains digits; describe what is needed in words, never as numbers");
                }
            });
        });
    }

    // ── Deals (Punland schema 1.47, #594) & Hint ladders (schema 1.55, #652) ──
    const goalActMap = new Map(
        entries.flatMap((e) => (e.kind === "act" ? goalTree(e.object.goals).map(({ goal }) => [goal.id, e.object.id] as const) : [])),
    );
    const itemNames = new Map(entries.flatMap((e) => (e.kind === "item" ? [[e.object.id, e.object.name] as const] : [])));
    // Solution items for each goal id: items used, required, shown, or useItem-bound by rules/deals/triggers/knowledge/outcomes that reach it.
    const directGoalItems = new Map<string, Set<string>>();
    const addGoalItems = (goalId: string, itemIds: Iterable<string>) => {
        let bucket = directGoalItems.get(goalId);
        if (!bucket) {
            bucket = new Set<string>();
            directGoalItems.set(goalId, bucket);
        }
        for (const id of itemIds) bucket.add(id);
    };
    const reachedBy = (effects: readonly Effect[]) =>
        flatEffects(effects).flatMap((eff) => ("reachGoal" in eff ? [eff.reachGoal] : []));
    for (const t of triggers) {
        const hitGoals = reachedBy(t.effects);
        if (hitGoals.length === 0) continue;
        const used = [
            ...(t.uses ? [t.uses] : []),
            ...(t.entry.kind === "item" ? [t.entry.object.id] : []),
            ...positiveConditionItems(t.when),
        ];
        if (used.length > 0) for (const gId of hitGoals) addGoalItems(gId, used);
    }
    for (const entry of entries) {
        if (entry.kind === "character") {
            for (const trigger of entry.object.triggers ?? []) {
                if (!trigger.useItem) continue;
                const hitGoals = trigger.onFire.flatMap((r) => reachedBy(r.effects));
                for (const gId of hitGoals) addGoalItems(gId, [trigger.useItem]);
            }
            for (const deal of entry.object.deals ?? []) {
                const dealItems = [...(deal.show ?? []), ...positiveConditionItems(deal.requires)];
                if (dealItems.length === 0) continue;
                const hitGoals = new Set([...(deal.reaches ? [deal.reaches] : []), ...reachedBy(deal.gives.effects)]);
                for (const gId of hitGoals) addGoalItems(gId, dealItems);
            }
        } else if (entry.kind === "knowledge" && (entry.object.useItems?.length ?? 0) > 0) {
            for (const gId of reachedBy(entry.object.effects ?? [])) addGoalItems(gId, entry.object.useItems!);
        } else if (entry.kind === "conversation") {
            for (const node of entry.object.nodes) {
                if (node.type !== "improv") continue;
                for (const outcome of node.outcomes) {
                    const hitGoals = reachedBy(outcome.effects);
                    if (hitGoals.length === 0) continue;
                    const used = [...(outcome.useItem ? [outcome.useItem] : []), ...positiveConditionItems(outcome.requires)];
                    if (used.length > 0) for (const gId of hitGoals) addGoalItems(gId, used);
                }
            }
        }
    }
    const goalSolutionItems = (goalId: string): Set<string> => {
        const goal = goals.get(goalId);
        const idsForGoal = new Set<string>();
        const members = goal ? goalTree([goal]).map((p) => p.goal.id) : [goalId];
        for (const id of members) {
            for (const itemId of directGoalItems.get(id) ?? []) idsForGoal.add(itemId);
        }
        return idsForGoal;
    };
    const checkHintLadder = (entry: GameObjectEntry, hintsPath: Path, hints: readonly HintStep[] | undefined, solutionItemIds: ReadonlySet<string>) => {
        if (!hints || hints.length === 0) return;
        const solutionNames = [...solutionItemIds]
            .map((id) => itemNames.get(id))
            .filter((name): name is string => name !== undefined && name.trim().length > 0);
        let prevSteps: number | undefined;
        let prevAsks: number | undefined;
        hints.forEach((step, i) => {
            if (step.after.steps !== undefined) {
                if (prevSteps !== undefined && step.after.steps < prevSteps) {
                    warn(
                        entry,
                        [...hintsPath, i, "after", "steps"],
                        `after.steps (${step.after.steps}) is less than an earlier hint step's (${prevSteps}); hint steps should be non-decreasing`,
                    );
                } else {
                    prevSteps = step.after.steps;
                }
            }
            if (step.after.asks !== undefined) {
                if (prevAsks !== undefined && step.after.asks < prevAsks) {
                    warn(
                        entry,
                        [...hintsPath, i, "after", "asks"],
                        `after.asks (${step.after.asks}) is less than an earlier hint step's (${prevAsks}); hint steps should be non-decreasing`,
                    );
                } else {
                    prevAsks = step.after.asks;
                }
            }
            const textPath: Path = [...hintsPath, i, "text"];
            if (!step.text.trim()) {
                error(entry, textPath, "hint text is empty");
                return;
            }
            if (/\d/.test(step.text)) {
                warn(entry, textPath, "contains digits; write hints in words, never as numbers");
            }
            // Owner decision (#1875): only the last hint step may name a solution item; earlier steps follow the qualities rule.
            if (i < hints.length - 1) {
                for (const itemName of solutionNames) {
                    if (mentionsName(step.text, itemName)) {
                        warn(entry, textPath, `names solution item "${itemName}"; only the last hint step may name the item`);
                    }
                }
            }
        });
    };
    // A word that is also in a character's name may mean them, so it names no item.
    const characterWords = new Set(entries.flatMap((e) => (e.kind === "character" ? distinctiveWords(e.object.name) : [])).map((word) => word.toLowerCase()));
    for (const entry of entries) {
        if (entry.kind === "act") {
            for (const { goal, path } of goalTree(entry.object.goals)) {
                checkHintLadder(entry, [...path, "hints"], goal.hints, goalSolutionItems(goal.id));
            }
            continue;
        }
        if (entry.kind !== "character") continue;
        (entry.object.deals ?? []).forEach((deal, dIndex) => {
            if (deal.reaches !== undefined) {
                const goalAct = goalActMap.get(deal.reaches);
                if (goalAct !== undefined && !whenAllowsAct(deal.when, goalAct)) {
                    error(entry, ["deals", dIndex, "reaches"], `is a goal of act "${goalAct}", which this deal's when does not allow`);
                }
            }
            const forbiddenIds = new Set<string>([...(deal.show ?? []), ...requiredHasItems(deal.requires)]);
            const forbiddenNames = [...forbiddenIds]
                .map((id) => itemNames.get(id))
                .filter((name): name is string => name !== undefined && name.trim().length > 0);
            const checkQualities = (path: Path, text: string) => {
                if (/\d/.test(text)) {
                    error(entry, path, "must not contain digits; describe what is needed in qualities, never numbers");
                }
                for (const itemName of forbiddenNames) {
                    if (mentionsName(text, itemName)) {
                        error(entry, path, `names item "${itemName}"; describe what is needed in qualities, never the item`);
                        continue;
                    }
                    const word = distinctiveWords(itemName).find((w) => !characterWords.has(w.toLowerCase()) && mentionsName(text, w));
                    if (word) warn(entry, path, `uses "${word}" from the name of item "${itemName}"; describe what is needed in qualities, never the item`);
                }
            };
            checkQualities(["deals", dIndex, "asks"], deal.asks);
            (deal.notYet ?? []).forEach((ny, nIndex) => checkQualities(["deals", dIndex, "notYet", nIndex, "text"], ny.text));
            if (deal.choose !== undefined && (entry.object.plays?.length ?? 0) === 0) {
                error(entry, ["deals", dIndex, "choose"], `character "${entry.object.id}" has no plays to choose from`);
            }
            if (deal.choose !== undefined && !deal.gives.effects.some((eff) => "join" in eff && eff.as === CHOICE_TOKEN)) {
                warn(entry, ["deals", dIndex, "choose"], `never uses "${CHOICE_TOKEN}" in gives.effects`);
            }
            if (deal.repeat === true && !hasRepeatGate(deal.when, deal.requires)) {
                warn(entry, ["deals", dIndex, "repeat"], "has no gate (requires or a non-act condition in when); it would be given every turn");
            }
            const dealSolutionIds = new Set<string>([
                ...(deal.show ?? []),
                ...positiveConditionItems(deal.requires),
                ...(deal.reaches ? goalSolutionItems(deal.reaches) : []),
            ]);
            checkHintLadder(entry, ["deals", dIndex, "hints"], deal.hints, dealSolutionIds);
            // A trigger from before deals that still does what the deal now does.
            const dealOutcomes = outcomesOf([...(deal.reaches ? [{ reachGoal: deal.reaches }] : []), ...deal.gives.effects]);
            (entry.object.triggers ?? []).forEach((trigger, tIndex) => {
                const alongside = trigger.onFire.filter((r) => canCoincide([...(trigger.when ?? []), ...(r.when ?? [])], deal.when ?? []));
                const shared = [...outcomesOf(alongside.flatMap((r) => r.effects))].filter(([outcome]) => dealOutcomes.has(outcome));
                if (shared.length === 0) return;
                const about = new Set(shared.map(([, object]) => object));
                const briefs = (entry.object.briefs ?? []).flatMap((brief, b) => ((brief.when ?? []).some((c) => namesOutcome(c, about)) ? [`briefs[${b}]`] : []));
                warn(
                    entry,
                    ["triggers", tIndex],
                    `does what deal "${deal.id}" does (${shared.map(([outcome]) => outcome).join(", ")}) while both can run: the deal replaces it, so remove the trigger${briefs.length > 0 ? ` and the briefs written for it (${briefs.join(", ")})` : ""}`,
                );
            });
        });
    }

    // ── Hotspots called the same ──────────────────────────────────────────────
    // The player tells a room's hotspots apart by name: two called the same (as entity hotspots
    // sharing one object are, without names of their own) look like one destination. Two that can
    // never show at once are one thing in two states, so they are left alone.
    for (const room of entries) {
        if (room.kind !== "room") continue;
        const calledBefore = new Map<string, Hotspot[]>();
        room.object.hotspots.forEach((h, index) => {
            const name = hotspotName(h, entities);
            const key = name.trim().toLowerCase();
            const earlier = calledBefore.get(key) ?? [];
            calledBefore.set(key, [...earlier, h]);
            const alongside = earlier.find((other) => !neverBoth(other.presentWhen ?? [], h.presentWhen ?? []));
            if (alongside) warn(room, ["hotspots", index, "name"], `Room ${room.object.id}: hotspots ${alongside.id} and ${h.id} are both called "${name}", so the player can't tell them apart: give one a name of its own`);
        });
    }

    // ── Fame (Punland schema 1.85) ────────────────────────────────────────────
    // Only one stat says how the townsfolk notice the player.
    const noticing = entries.filter((e) => e.kind === "stat" && e.object.notice !== undefined);
    for (const extra of noticing.slice(1)) error(extra, ["notice"], `only one stat says how the townsfolk notice the player, and ${noticing[0]!.object.id} does already`);

    // ── Computed stats ────────────────────────────────────────────────────────
    // A stat that is the sum of others (sumOf) changes only with them, and can't add itself up.
    const sums = new Map(entries.flatMap((e) => (e.kind === "stat" && e.object.sumOf ? [[e.object.id, e.object.sumOf] as const] : [])));
    for (const t of triggers) {
        for (const { effect: eff, path } of triggerEffects(t)) {
            if ("changeStat" in eff && sums.has(eff.changeStat)) {
                error(t.entry, [...path, "changeStat"], `${t.label}: stat ${eff.changeStat} is the sum of ${sums.get(eff.changeStat)!.join(", ")}, so only they can change it`);
            }
            if ("compose" in eff && eff.quality !== undefined && sums.has(eff.quality)) {
                error(t.entry, [...path, "quality"], `"${eff.quality}" is the sum of other stats: raise those instead`);
            }
        }
    }
    for (const stat of entries) {
        if (stat.kind !== "stat" || !stat.object.sumOf) continue;
        const cycle = sumCycle(stat.object.id, sums);
        if (cycle) error(stat, ["sumOf"], `stat ${stat.object.id} adds itself up: ${cycle.join(" → ")}`);
    }

    // ── Reachability ──────────────────────────────────────────────────────────
    const rooms = entries.filter((e) => e.kind === "room");
    const reached = new Set<string>();
    const queue: string[] = [];
    const visit = (id: string | undefined) => {
        if (id && has("room", id) && !reached.has(id)) {
            reached.add(id);
            queue.push(id);
        }
    };
    if (game?.kind === "game") visit(game.object.start.room);
    for (const e of entries) if (e.kind === "world") visit(e.object.start);
    // Sleeping at the end of a day or starting day 1 moves the player to weeks.day.sleep.room (schema 1.51).
    const weeksSleepRoom = entries.find((e): e is Extract<GameObjectEntry, { kind: "weeks" }> => e.kind === "weeks")?.object.day?.sleep?.room;
    if (weeksSleepRoom && allEffects.some((eff) => "endDay" in eff || "startDay" in eff)) visit(weeksSleepRoom);
    // The day before show night ends in weeks.day.eve.room (schema 1.72).
    const weeksEveRoom = entries.find((e): e is Extract<GameObjectEntry, { kind: "weeks" }> => e.kind === "weeks")?.object.day?.eve?.room;
    if (weeksEveRoom && allEffects.some((eff) => "endDay" in eff)) visit(weeksEveRoom);
    // Effects outside rooms (items, characters, conversations, acts, watches, knowledge) can run from anywhere.
    for (const t of triggers) if (!t.room) flatEffects(t.effects).forEach((eff) => "goTo" in eff && visit(eff.goTo));
    while (queue.length) {
        const id = queue.shift()!;
        for (const t of triggers) if (t.room === id) flatEffects(t.effects).forEach((eff) => "goTo" in eff && visit(eff.goTo));
    }
    for (const room of rooms) {
        if (!reached.has(room.object.id)) error(room, [], `room "${room.object.id}" can never be reached: no exit or effect leads to it from the start`);
    }

    // What the game can ever make true, as an upper bound: each effect counted once.
    const statStart = new Map(entries.filter((e) => e.kind === "stat").map((e) => [e.object.id, e.kind === "stat" ? e.object.start : 0]));
    /** The most a stat can reach: its start and every gain, or for a computed stat its parts' most. */
    const mostOf = (id: string, seen: ReadonlySet<string> = new Set()): number => {
        const parts = sums.get(id);
        if (!parts) return (statStart.get(id) ?? 0) + (statGain.get(id) ?? 0);
        return seen.has(id) ? 0 : parts.reduce((total, part) => total + mostOf(part, new Set([...seen, id])), 0);
    };
    const statGain = new Map<string, number>();
    const flagValues = new Map<string, unknown[]>();
    const obtainable = new Set<string>(game?.kind === "game" ? game.object.start.items : []);
    const goalsReached = new Set<string>();
    const gathered = new Set<string>();
    /** The items some `wear` puts on (Punland schema 1.36). */
    const worn = new Set<string>();
    for (const eff of allEffects) {
        if ("changeStat" in eff) {
            if (typeof eff.by === "number") {
                if (eff.by > 0) statGain.set(eff.changeStat, (statGain.get(eff.changeStat) ?? 0) + eff.by);
            } else {
                // A computed amount `stat * times + plus` capped at `max` (schema 1.54):
                // if `times === 0`, the gain is constant (`plus`, capped at `max`); otherwise
                // capped at `max` when given, or unbounded (`Infinity`) without `max`.
                const times = eff.by.times ?? 1;
                const plus = eff.by.plus ?? 0;
                const cap = times === 0 ? (eff.by.max !== undefined ? Math.min(plus, eff.by.max) : plus) : (eff.by.max ?? Infinity);
                if (cap > 0) statGain.set(eff.changeStat, (statGain.get(eff.changeStat) ?? 0) + cap);
            }
        }
        // A memories-based compose raises its `quality` stat by up to 5 × 20 = 100 per song (schema 1.48).
        if ("compose" in eff && eff.memories && eff.quality !== undefined) statGain.set(eff.quality, (statGain.get(eff.quality) ?? 0) + 100);
        if ("set" in eff) flagValues.set(eff.set, [...(flagValues.get(eff.set) ?? []), eff.to]);
        if ("give" in eff) obtainable.add(eff.give);
        if ("pickUp" in eff) obtainable.add(eff.pickUp);
        if ("reachGoal" in eff) goalsReached.add(eff.reachGoal);
        if ("gather" in eff) gathered.add(eff.gather);
        if ("wear" in eff) worn.add(eff.wear);
    }

    const acts = entries.filter((e): e is Extract<GameObjectEntry, { kind: "act" }> => e.kind === "act");
    /** A leaf is reached by a reachGoal; a parent by one, or once all its children are. */
    const completes = (goal: Goal): boolean =>
        goalsReached.has(goal.id) || (!!goal.goals?.length && goal.goals.every(completes));
    const within = (id: string, target: string | undefined) => {
        const goal = goals.get(id);
        return !!goal && goalTree([goal]).some((p) => p.goal.id === target);
    };
    /** Adding or reaching a goal shows it and the hidden goals above it. */
    const showsGoal = (e: Effect, id: string) => within(id, "addGoal" in e ? e.addGoal : "reachGoal" in e ? e.reachGoal : undefined);
    /** A goal some goal opens once reached shows then, with the hidden goals above it. */
    const opened = (goal: Goal) => [...goals.values()].some((g) => (g.opens ?? []).some((id) => within(goal.id, id)) && completes(g));
    const shows = (goal: Goal) => allEffects.some((e) => showsGoal(e, goal.id)) || opened(goal);
    const hiddenForGood = (goal: Goal) => goal.hidden === true && !shows(goal);
    // A hidden goal that shows only as a deal reaches it is never an objective the player can follow.
    const givesReaching = (t: Trigger, id: string) => t.path[0] === "deals" && t.path[2] === "gives" && reachedBy(t.effects).includes(id);
    for (const entry of entries) {
        if (entry.kind !== "character") continue;
        (entry.object.deals ?? []).forEach((deal, i) => {
            for (const id of new Set(reachedBy(deal.gives.effects))) {
                const goal = goals.get(id);
                if (!goal?.hidden || opened(goal)) continue;
                if (triggers.some((t) => !givesReaching(t, id) && flatEffects(t.effects).some((e) => showsGoal(e, id)))) continue;
                warn(
                    entry,
                    deal.reaches === id ? ["deals", i, "reaches"] : ["deals", i, "gives", "effects"],
                    `goal ${id} is hidden and only a deal reaches it, so the player never sees it as an objective: add it in the deal's reveal`,
                );
            }
        });
    }
    /** The goals that keep a goal from completing, each with why: a hidden one nothing shows, or a leaf nothing reaches. */
    const blockers = (goal: Goal, path: Path): { goal: Goal; path: Path; message: string }[] => {
        if (completes(goal)) return [];
        if (hiddenForGood(goal)) return [{ goal, path: [...path, "hidden"], message: `goal ${goal.id} is hidden and nothing adds or reaches it` }];
        if (!goal.goals?.length) return [{ goal, path, message: `nothing reaches its goal ${goal.id}` }];
        return goal.goals.flatMap((child, i) => blockers(child, [...path, "goals", i]));
    };
    const actsReached = new Set<string>();
    /** Why a condition can never hold, or null when it might. */
    const never = (c: Condition): string | null => {
        if ("stat" in c) {
            // Against another stat, which may rise or fall, there is no fixed bar to check.
            if (typeof c.atLeast === "object") return null;
            const best = mostOf(c.stat);
            return best >= c.atLeast ? null : `${c.stat} can reach at most ${best}, not ${c.atLeast}`;
        }
        if ("flag" in c) {
            const values = flagValues.get(c.flag);
            if (!values) return `nothing sets flag ${c.flag}`;
            if (c.is !== undefined && !values.some((v) => v === c.is)) return `nothing sets flag ${c.flag} to ${String(c.is)}`;
            return null;
        }
        if ("has" in c) return obtainable.has(c.has) ? null : `the player can never get ${c.has}`;
        if ("wearing" in c) {
            if (!obtainable.has(c.wearing)) return `the player can never get ${c.wearing}`;
            return worn.has(c.wearing) ? null : `nothing puts on ${c.wearing}`;
        }
        if ("pickedUp" in c) return obtainable.has(c.pickedUp) ? null : `the player can never pick up ${c.pickedUp}`;
        if ("goal" in c) {
            const goal = goals.get(c.goal);
            return goal && completes(goal) ? null : `nothing reaches goal ${c.goal}`;
        }
        if ("shown" in c) {
            const goal = goals.get(c.shown);
            return goal && hiddenForGood(goal) ? `nothing adds or reaches goal ${c.shown}` : null;
        }
        if ("visited" in c) return reached.has(c.visited) ? null : `room ${c.visited} can never be reached`;
        if ("ran" in c) return reached.has(c.ran) ? null : `room ${c.ran} can never be reached`;
        if ("gathered" in c) return gathered.has(c.gathered) ? null : `nothing gathers ${c.gathered}`;
        if ("any" in c) {
            const reasons = c.any.map(never);
            return reasons.every((r) => r !== null) ? (reasons[0] ?? null) : null;
        }
        if ("act" in c) return null; // checked by the act chain below
        return null;
    };

    // Acts: the first is the one no act leads to; an act moves on once all its goals are reached.
    const targeted = new Set(acts.flatMap((a) => (a.object.next ?? []).map((n) => n.act)));
    const roots = acts.filter((a) => !targeted.has(a.object.id));
    const actQueue = roots.map((a) => a.object.id);
    roots.forEach((a) => actsReached.add(a.object.id));
    const why = new Map<string, string>();
    /** Acts no goal of which is reached yet, and the acts only reachable through them. */
    const unwritten = new Set<string>();
    while (actQueue.length) {
        const id = actQueue.shift();
        const act = acts.find((a) => a.object.id === id);
        if (!act) continue;
        const stuck = act.object.goals.flatMap((goal, i) => blockers(goal, ["goals", i]));
        if (stuck.length) {
            // No goal of it is reached by anything: the act is not written yet, and neither is what follows it.
            if (goalTree(act.object.goals).every((p) => !goalsReached.has(p.goal.id))) {
                warn(act, ["goals"], `act "${act.object.id}" is not written yet: nothing reaches any of its goals`);
                unwritten.add(act.object.id);
                (act.object.next ?? []).forEach((n) => why.set(n.act, `act "${act.object.id}" is not written yet`));
                continue;
            }
            for (const { path, message } of stuck) error(act, path, `act "${act.object.id}" can never end: ${message}`);
            (act.object.next ?? []).forEach((n) => why.set(n.act, `act "${act.object.id}" never ends (goal ${stuck[0].goal.id})`));
            continue;
        }
        for (const next of act.object.next ?? []) {
            const blocked = (next.when ?? []).map(never).find((r) => r !== null);
            if (blocked) {
                if (!why.has(next.act)) why.set(next.act, blocked);
                continue;
            }
            if (!actsReached.has(next.act)) {
                actsReached.add(next.act);
                actQueue.push(next.act);
            }
        }
    }
    // Acts after an unwritten act wait for it: a warning, not an error, however far down the chain.
    for (let grew = true; grew; ) {
        grew = false;
        for (const act of acts) {
            const id = act.object.id;
            if (actsReached.has(id) || unwritten.has(id)) continue;
            const leadsHere = acts.filter((a) => (a.object.next ?? []).some((n) => n.act === id));
            if (leadsHere.length > 0 && leadsHere.every((a) => unwritten.has(a.object.id))) {
                unwritten.add(id);
                grew = true;
            }
        }
    }
    for (const act of acts) {
        if (actsReached.has(act.object.id)) continue;
        const final = !(act.object as Act).next?.length;
        const from = acts.find((a) => (a.object.next ?? []).some((n) => n.act === act.object.id));
        if (unwritten.has(act.object.id)) {
            warn(act, [], `${final ? "ending" : "act"} "${act.object.id}" waits for an act that is not written yet`);
            continue;
        }
        const reason = why.get(act.object.id) ?? (from ? `act "${from.object.id}", which leads to it, is never reached` : "no act leads to it");
        error(act, [], `${final ? "ending" : "act"} "${act.object.id}" can never be reached: ${reason}`);
    }

    for (const puzzle of entries) {
        if (puzzle.kind !== "puzzle") continue;
        const blocked = [...puzzle.object.requires, puzzle.object.solvedWhen].map(never).find((r) => r !== null);
        if (blocked) error(puzzle, ["solvedWhen"], `puzzle "${puzzle.object.id}" can never be solved: ${blocked}`);
    }

    // ── Softlocks ─────────────────────────────────────────────────────────────
    const regained = (item: string) => allEffects.some((e) => ("give" in e && e.give === item) || ("pickUp" in e && e.pickUp === item));
    // Wearing an item needs it carried: a take takes it off first.
    const needs = (t: Trigger, item: string) => t.uses === item || t.when.some((c) => ("has" in c && c.has === item) || ("wearing" in c && c.wearing === item));
    const after = (later: Trigger, earlier: Trigger) =>
        later.when.some((c) =>
            flatEffects(earlier.effects).some(
                (e) =>
                    ("goal" in c && "reachGoal" in e && within(c.goal, e.reachGoal)) ||
                    ("shown" in c && showsGoal(e, c.shown)) ||
                    ("flag" in c && "set" in e && e.set === c.flag && (c.is === undefined || c.is === e.to)),
            ),
        );
    for (const taker of triggers) {
        for (const { effect: eff, path } of triggerEffects(taker)) {
            if (!("take" in eff) || regained(eff.take)) continue;
            const item = eff.take;
            // An item combination consumes its own parts: that is its last use.
            if (taker.entry.kind === "item" && (taker.uses === item || taker.entry.object.id === item)) continue;
            for (const other of triggers) {
                if (other === taker || !needs(other, item) || after(taker, other)) continue;
                error(
                    taker.entry,
                    [...path, "take"],
                    `"${taker.label}" takes ${item}, and can run before "${other.label}" needs it`,
                    [{ object: other.object, field: formatPath(other.path, other.entry.object) }],
                );
            }
        }
    }

    // ── Unused and incomplete ─────────────────────────────────────────────────
    const weeksEntry = entries.find((e): e is Extract<GameObjectEntry, { kind: "weeks" }> => e.kind === "weeks");
    const weeksGateFlags = weeksEntry
        ? [
              ...("flag" in weeksEntry.object.from ? [weeksEntry.object.from.flag] : []),
              ...(weeksEntry.object.until && "flag" in weeksEntry.object.until ? [weeksEntry.object.until.flag] : []),
          ]
        : [];
    const flagsRead = new Set([
        ...conditions.flatMap((c) => ("flag" in c ? [c.flag] : "ago" in c && "flag" in c.ago ? [c.ago.flag] : [])),
        ...weeksGateFlags,
    ]);
    for (const entry of entries) {
        if (entry.kind === "flag" && flagValues.has(entry.object.id) && !flagsRead.has(entry.object.id)) {
            warn(entry, [], `flag "${entry.object.id}" is set but nothing reads it`);
        }
    }
    const itemsNeeded = new Set<string>([
        ...triggers.flatMap((t) => (t.uses ? [t.uses] : [])),
        ...conditions.flatMap((c) => ("has" in c ? [c.has] : "wearing" in c ? [c.wearing] : "pickedUp" in c ? [c.pickedUp] : [])),
        // Items shown to fulfill a character deal count as used (schema 1.47).
        ...entries.flatMap((e) => (e.kind === "character" ? (e.object.deals ?? []).flatMap((d) => d.show ?? []) : [])),
        // An item the player puts on changes how they look: that is a use.
        ...worn,
    ]);
    // Wearing (Punland schema 1.36): a wear of an item the player never carries, or a takeOff of
    // one nothing puts on, does nothing. Annie does not know the player model's nodes, so whether
    // it has a worn_<item> node to draw is not checked here.
    for (const t of triggers) {
        for (const { effect: eff, path } of triggerEffects(t)) {
            if ("wear" in eff && !obtainable.has(eff.wear)) {
                warn(t.entry, [...path, "wear"], `"${t.label}" puts on ${eff.wear}, which the player can never get, so it does nothing`);
            }
            if ("takeOff" in eff && !worn.has(eff.takeOff)) {
                warn(t.entry, [...path, "takeOff"], `"${t.label}" takes off ${eff.takeOff}, which nothing puts on, so it does nothing`);
            }
        }
    }
    for (const entry of entries) {
        if (entry.kind !== "item") continue;
        const usable = (entry.object.uses?.length ?? 0) > 0 || (entry.object.onUse?.length ?? 0) > 0;
        if (!usable && !itemsNeeded.has(entry.object.id)) warn(entry, [], `item "${entry.object.id}" has no use: nothing needs it and it does nothing`);
    }
    for (const entry of entries) {
        if (entry.kind === "model") {
            // The asset contract's location rule, the game's own (Punland domain/modelfile.ts): the
            // file the id gives the model, or its kind's stand-in while not final; never another's.
            const { id, kind, file, status } = entry.object;
            const problem = modelFileProblem({ id, kind, file, placeholder: status !== "final" });
            if (problem) error(entry, ["file"], `model "${id}": the file ${problem}`);
            // Files the game does not have yet: the game refuses the content until it ships them.
            else if (options.modelIndex && "files" in options.modelIndex && !options.modelIndex.files.has(file)) {
                error(entry, ["file"], `${file} is not in the game yet (checked ${options.modelIndex.site} at ${checkedAt(options.modelIndex.at)})`);
            }
            if (status !== "final") warn(entry, ["status"], `model "${id}" is still ${status}`);
        }
        if (entry.kind === "conversation") {
            entry.object.nodes.forEach((node, n) => {
                if (node.type !== "improv") return;
                if (!node.fallback) warn(entry, ["nodes", n, "fallback"], `improv node "${node.id}" has no fallback outcome`);
                node.situation.forEach((line, i) => {
                    if (!line.text.trim()) warn(entry, ["nodes", n, "situation", i, "text"], `improv node "${node.id}" has a blank situation line`);
                });
                node.knows.forEach((line, i) => {
                    if (!line.text.trim()) warn(entry, ["nodes", n, "knows", i, "text"], `improv node "${node.id}" has a blank knows line`);
                });
                node.mustNotReveal.forEach((line, i) => {
                    if (!line.text.trim()) warn(entry, ["nodes", n, "mustNotReveal", i, "text"], `improv node "${node.id}" has a blank must-not-reveal line`);
                });
                node.brief.forEach((line, i) => {
                    if (!line.text.trim()) warn(entry, ["nodes", n, "brief", i, "text"], `improv node "${node.id}" has a blank line in what they know now`);
                });
                node.mustSay.forEach((line, i) => {
                    if (!line.text.trim()) warn(entry, ["nodes", n, "mustSay", i, "text"], `improv node "${node.id}" has a blank must-say line`);
                });
            });
        }
    }

    if (options.modelIndex && "unavailable" in options.modelIndex) {
        const first = entries.find((e) => e.kind === "model") ?? game;
        if (first) warnings.push({ severity: "warning", message: `model files were not checked: the game's list at ${options.modelIndex.site} could not be read (${options.modelIndex.unavailable})`, object: refOf(first), field: "" });
    }

    // ── Questions and knowledge (Punland docs/CONVERSATIONS.md) ───────────────
    // A question nobody can answer is a dead end: the player asks around for good.
    const characters = entries.flatMap((e) => (e.kind === "character" ? [e.object] : []));
    const knowledge = entries.flatMap((e) => (e.kind === "knowledge" ? [e] : []));
    // A spread item (Punland schema 1.58) always has holders among its townsfolk.
    const givers = (k: Knowledge) => characters.filter((c) => canGive(c, k) || mayKnow(c, k));
    const asked = new Set(allEffects.flatMap((e) => ("ask" in e ? [e.ask] : [])));
    for (const entry of entries) {
        if (entry.kind !== "question") continue;
        const { id, opensWhen } = entry.object;
        const answering = knowledge.filter((k) => (k.object.answers ?? []).includes(id));
        if (answering.length === 0) {
            error(entry, [], `question "${id}" has no answer: no knowledge item answers it, so the player would ask around for good`);
        } else if (answering.every((k) => givers(k.object).length === 0)) {
            const items = answering.map((k) => `"${k.object.id}"`).join(", ");
            error(entry, [], `question "${id}" can't be answered: no character knows ${items}, and ${answering.length === 1 ? "it isn't" : "none is"} common knowledge`);
        }
        if (opensWhen === undefined && !asked.has(id)) {
            warn(entry, [], `question "${id}" never opens: it has no opensWhen, and no ask effect opens it`);
        }
    }
    // Askable goals (Punland schema 1.31): an answer naming an id that is both a question and a goal is ambiguous.
    for (const entry of entries) {
        if (entry.kind === "question" && goals.has(entry.object.id)) {
            warn(entry, ["id"], `question "${entry.object.id}" has a goal's id: a knowledge item answering "${entry.object.id}" can't say which it answers, and the game refuses it`);
        }
    }
    // A goal the player is to ask about, in their own words, that nothing answers: everyone shrugs.
    for (const entry of entries) {
        if (entry.kind !== "act") continue;
        for (const { goal, path } of goalTree(entry.object.goals)) {
            if (typeof goal.ask === "string" && !knowledge.some((k) => (k.object.answers ?? []).includes(goal.id))) {
                warn(entry, [...path, "ask"], `goal "${goal.id}" is asked about ("${goal.ask}"), but no knowledge item answers it: every character can only shrug`);
            }
        }
    }
    // A unique item is asked of its holders in a conversation: one placed in a room the player can reach.
    const talkers = new Set(entries.flatMap((e) => (e.kind === "conversation" && e.object.nodes.some((n) => n.type === "improv") ? [e.object.character] : [])));
    const placedIn = (character: string) =>
        rooms.filter((r) => r.kind === "room" && r.object.hotspots.some((h) => "entity" in h.target && h.target.entity === character)).map((r) => r.object.id);
    for (const entry of knowledge) {
        const holders = characters.filter((c) => c.knows?.includes(entry.object.id));
        if (entry.object.common || holders.length === 0) continue;
        const askable = holders.some((c) => talkers.has(c.id) && placedIn(c.id).some((room) => reached.has(room)));
        if (!askable) {
            const who = holders.map((c) => `"${c.id}"`).join(", ");
            warn(entry, [], `knowledge item "${entry.object.id}" can't be asked for: ${holders.length === 1 ? `its holder ${who} is not` : `none of its holders ${who} is`} in a room the player can reach with an improvised conversation`);
        }
    }
    const learned = new Set(allEffects.flatMap((eff) => ("learn" in eff ? [eff.learn] : [])));
    for (const entry of knowledge) {
        if (entry.object.memory === undefined) {
            // One that answers nothing is a fact the player finds out by himself (Punland schema 1.68).
            if ((entry.object.answers ?? []).length === 0) {
                if (!learned.has(entry.object.id)) warn(entry, [], `fact "${entry.object.id}" is never learned: no effect learns it, and it answers no question or goal`);
            } else if (!(entry.object.line ?? "").trim()) warn(entry, ["line"], `knowledge item "${entry.object.id}" has no line to say without the AI`);
        }
        if (!entry.object.fact.trim()) warn(entry, ["fact"], `knowledge item "${entry.object.id}" has no fact for the AI to tell`);
    }

    // ── Offline navigability (Punland schema 1.90) ────────────────────────────
    // Every progression character trigger and every act's leaf goals must be reachable without the AI.
    const isProgressionEffect = (eff: Effect): boolean =>
        "reachGoal" in eff ||
        "addGoal" in eff ||
        "set" in eff ||
        "learn" in eff ||
        "startDay" in eff ||
        "endDay" in eff ||
        "goTo" in eff ||
        "join" in eff ||
        "leave" in eff ||
        "changeStat" in eff ||
        "give" in eff;
    const takenItems = new Set<string>(allEffects.flatMap((eff) => ("take" in eff ? [eff.take] : [])));
    const offlineCharacterTriggers = new Set<string>();
    for (const entry of entries) {
        if (entry.kind !== "character") continue;
        (entry.object.triggers ?? []).forEach((trigger, tIndex) => {
            const effects = trigger.onFire.flatMap((r) => flatEffects(r.effects));
            const isProgression = effects.some(isProgressionEffect);
            const hasAsk = typeof trigger.ask === "string" && trigger.ask.trim().length > 0;
            const hasGive = effects.some((eff) => "give" in eff);
            const hasUseItem = trigger.useItem !== undefined;
            let passesOffline = true;
            if (isProgression) {
                if (!hasAsk && !hasGive && !hasUseItem) {
                    passesOffline = false;
                    error(
                        entry,
                        ["triggers", tIndex],
                        `trigger "${trigger.id}" advances the story but has no offline path: add "ask", "useItem", or a "give" effect`,
                    );
                } else if (!hasAsk && !hasGive && hasUseItem && takenItems.has(trigger.useItem!)) {
                    if (!requiredHasItems(trigger.when).includes(trigger.useItem!)) {
                        passesOffline = false;
                        error(
                            entry,
                            ["triggers", tIndex, "useItem"],
                            `trigger "${trigger.id}" relies on consumable useItem "${trigger.useItem}" without requiring it in "when" or providing an offline "ask" fallback`,
                        );
                    }
                }
            }
            if (passesOffline) offlineCharacterTriggers.add(`${entry.object.id}/${tIndex}`);
        });
    }

    const offlineGoalsReached = new Set<string>();
    const offlineLearned = new Set<string>();
    const offlineAsked = new Set<string>();
    const recordOfflineEffects = (effects: readonly Effect[]): boolean => {
        let grew = false;
        for (const eff of flatEffects(effects)) {
            if ("reachGoal" in eff && !offlineGoalsReached.has(eff.reachGoal)) {
                offlineGoalsReached.add(eff.reachGoal);
                grew = true;
            }
            if ("learn" in eff && !offlineLearned.has(eff.learn)) {
                offlineLearned.add(eff.learn);
                grew = true;
            }
            if ("ask" in eff && !offlineAsked.has(eff.ask)) {
                offlineAsked.add(eff.ask);
                grew = true;
            }
        }
        return grew;
    };
    for (const t of triggers) {
        if (t.entry.kind === "knowledge") continue;
        if (t.entry.kind === "act" && t.path[0] !== "onStart") continue;
        if (t.entry.kind === "character" && t.path[0] === "triggers") {
            if (!offlineCharacterTriggers.has(`${t.entry.object.id}/${String(t.path[1])}`)) continue;
        }
        recordOfflineEffects(t.effects);
    }
    const questionsById = new Map(entries.flatMap((e) => (e.kind === "question" ? [[e.object.id, e.object] as const] : [])));
    const completesOffline = (goal: Goal): boolean =>
        offlineGoalsReached.has(goal.id) || (!!goal.goals?.length && goal.goals.every(completesOffline));
    const appliedOfflineGoalOnReach = new Set<string>();
    const appliedOfflineKnowledge = new Set<string>();
    for (let grew = true; grew; ) {
        grew = false;
        for (const act of acts) {
            for (const { goal } of goalTree(act.object.goals)) {
                if (appliedOfflineGoalOnReach.has(goal.id) || !completesOffline(goal)) continue;
                appliedOfflineGoalOnReach.add(goal.id);
                for (const r of goal.onReach ?? []) {
                    if (recordOfflineEffects(r.effects)) grew = true;
                }
            }
        }
        for (const entry of knowledge) {
            const k = entry.object;
            if (appliedOfflineKnowledge.has(k.id)) continue;
            const openableAnswer = (k.answers ?? []).some((ansId) => {
                const q = questionsById.get(ansId);
                if (q) return q.opensWhen !== undefined || offlineAsked.has(q.id);
                const g = goals.get(ansId);
                return g !== undefined && g.ask !== false;
            });
            const reachableOffline =
                offlineLearned.has(k.id) ||
                (givers(k).length > 0 && ((k.useItems?.length ?? 0) > 0 || openableAnswer));
            if (!reachableOffline) continue;
            appliedOfflineKnowledge.add(k.id);
            if (recordOfflineEffects(k.effects ?? [])) grew = true;
        }
    }
    for (const act of acts) {
        for (const { goal, path } of goalTree(act.object.goals)) {
            if (goal.goals?.length) continue;
            if (!goalsReached.has(goal.id) || hiddenForGood(goal)) continue;
            if (!offlineGoalsReached.has(goal.id)) {
                error(act, path, `goal "${goal.id}" has no offline path to reach it`);
            }
        }
    }

    // ── Facts given away too early (Punland schema 1.68) ──────────────────────
    // A text that says a fact's giveaway word must only show once the player knows the fact.
    const factPlaces = triggers.map((t) => ({ ...t, said: triggerEffects(t) }));
    for (const use of earlyFactUses(entries, factPlaces)) {
        warn(use.entry, use.path, use.message);
    }
    // A stranger's name is a fact too (Punland schema 1.70): what the player says or reads as his
    // own uses it only once he has heard it.
    for (const use of earlyNameUses(entries, factPlaces)) {
        warn(use.entry, use.path, use.message);
    }

    // ── Improv dialogue quality ───────────────────────────────────────────────
    // Non-blocking warnings for recurring authoring issues on Punland character sheets, deals,
    // goals and knowledge.
    for (const issue of improvQualityIssues(entries)) {
        warn(issue.entry, issue.path, issue.message);
    }

    // ── Rankings ──────────────────────────────────────────────────────────────
    const rankings = new Map(entries.flatMap((e) => (e.kind === "ranking" ? [[e.object.id, e.object] as const] : [])));
    for (const entry of entries) {
        // A rank condition's entry is one of its ranking's.
        for (const ref of referencesOf(entry)) {
            // A board hotspot or a showRanking effect names a ranking too, but has no entry (#1840).
            if (ref.kind !== "ranking" || ref.path[ref.path.length - 1] !== "rank") continue;
            const ranking = rankings.get(ref.id);
            const condition = valueAt(entry.object, ref.path.slice(0, -1)) as { entry: string } | undefined;
            if (ranking && condition && !ranking.entries.some((e) => e.id === condition.entry)) {
                error(entry, [...ref.path.slice(0, -1), "entry"], `ranking "${ref.id}" has no entry "${condition.entry}"`);
            }
        }
        if (entry.kind === "room") {
            entry.object.hotspots.forEach((h, i) => {
                if (h.size !== undefined && h.board === undefined) warn(entry, ["hotspots", i, "size"], `hotspot ${h.id} says how many places its board shows, but shows no ranking`);
            });
        }
        if (entry.kind !== "ranking") continue;
        // An entry none of whose rows holds is off the chart (#1844): fine while it lasts, such as a
        // musician who has joined the band, but one that is never on it is likely a mistake.
        entry.object.entries.forEach((e, i) => {
            const blocked = e.score.map((row) => (row.when ?? []).map(never).find((r) => r !== null));
            if (blocked.every((r) => r !== undefined)) {
                warn(entry, ["entries", i, "score"], `entry "${e.id}" of ranking "${entry.object.id}" is never on the chart: no score row of it can hold (${blocked[0]})`);
            }
        });
    }

    // ── Watches ───────────────────────────────────────────────────────────────
    // A repeating watch whose effects change what its own condition reads may fire again and again.
    for (const entry of entries) {
        if (entry.kind !== "watch" || !entry.object.repeat) continue;
        const reads = new Set(entry.object.when.flatMap(function read(c: Condition): string[] {
            if ("not" in c) return read(c.not);
            if ("any" in c) return c.any.flatMap(read);
            if ("flag" in c) return [`flag ${c.flag}`];
            if ("stat" in c) return [`stat ${c.stat}`, ...(typeof c.atLeast === "object" ? [`stat ${c.atLeast.stat}`] : [])];
            if ("highest" in c) return c.among.map((id) => `stat ${id}`);
            if ("ago" in c) {
                return [
                    ...("flag" in c.ago ? [`flag ${c.ago.flag}`] : []),
                    ...(c.of !== undefined && c.of !== "week" && c.of !== "day" ? [`stat ${c.of}`] : []),
                ];
            }
            return [];
        }));
        entry.object.effects.forEach((eff, i) => {
            const changes = "set" in eff ? `flag ${eff.set}` : "changeStat" in eff ? `stat ${eff.changeStat}` : null;
            if (changes && reads.has(changes)) {
                warn(entry, ["effects", i], `watch ${entry.object.id} repeats and changes ${changes}, which its own condition reads, so it may fire again and again`);
            }
        });
    }

    // ── The band ──────────────────────────────────────────────────────────────
    const plays = new Map(entries.flatMap((e) => (e.kind === "character" ? [[e.object.id, (e.object.plays ?? []).map((p) => p.instrument)] as const] : [])));
    const played = new Set([...plays.values()].flat());
    for (const entry of entries) {
        // A character joins the band on an instrument they play.
        for (const ref of referencesOf(entry)) {
            if (ref.kind !== "instrument" || ref.path.at(-1) !== "as") continue;
            const effect = valueAt(entry.object, ref.path.slice(0, -1)) as { join: string } | undefined;
            const theirs = effect && plays.get(effect.join);
            if (theirs && !theirs.includes(ref.id)) {
                error(entry, ref.path, `character "${effect.join}" joins the band as "${ref.id}", which they do not play`);
            }
        }
        if (entry.kind === "instrument" && !played.has(entry.object.id)) {
            warn(entry, [], `instrument "${entry.object.id}": no character plays it`);
        }
    }
    // The week director judges a member's mood by their personality (Punland schema 1.49).
    const recruited = new Set(
        triggers
            .filter((t) => t.entry.kind === "character" && t.path[0] === "deals")
            .flatMap((t) => flatEffects(t.effects))
            .flatMap((eff) => ("join" in eff ? [eff.join] : [])),
    );
    for (const entry of entries) {
        if (entry.kind !== "character") continue;
        const { id, personality } = entry.object;
        const { caresAbout = [], dislikes = [], grumbles = [] } = isDirectorPersonality(personality) ? personality : {};
        if (recruited.has(id) && caresAbout.length === 0) {
            warn(entry, ["personality", "caresAbout"], `character "${id}" can be recruited by a deal, but nothing says what they care about`);
        }
        dislikes.forEach((other, i) => {
            if (other === id) warn(entry, ["personality", "dislikes", i], `character "${id}" dislikes themselves`);
        });
        grumbles.forEach((text, i) => {
            if (/\d/.test(text)) warn(entry, ["personality", "grumbles", i], "contains digits; write warning lines in words, never as numbers");
        });
    }

    // ── Weeks, days in a week, and week director (Punland schema 1.49, 1.51) ─
    const knowledgeById = new Map(knowledge.map((k) => [k.object.id, k.object] as const));
    const hasEndDayEffect = (effects: readonly Effect[]): boolean => {
        const seen = new Set<string>();
        const check = (list: readonly Effect[]): boolean => {
            for (const e of flatEffects(list)) {
                if ("endDay" in e) return true;
                if ("learn" in e && !seen.has(e.learn)) {
                    seen.add(e.learn);
                    const k = knowledgeById.get(e.learn);
                    if (k?.effects && check(k.effects)) return true;
                }
            }
            return false;
        };
        return check(effects);
    };
    if (weeksEntry) {
        const weeks = weeksEntry.object;
        const showRoom = roomsById.get(weeks.show.room);
        if (showRoom) {
            const showSpot = showRoom.hotspots.find((h) => h.id === weeks.show.hotspot);
            if (!showSpot) {
                error(weeksEntry, ["show", "hotspot"], `"${weeks.show.hotspot}" is not a hotspot of room "${weeks.show.room}"`);
            } else {
                const alwaysHolding = showSpot.interactions.filter((i) => i.item === undefined && alwaysHoldsDuringWeek(i.when, weeks.from, weeks.until));
                if (alwaysHolding.length === 0) {
                    warn(
                        weeksEntry,
                        ["show", "hotspot"],
                        'has no interaction whose "when" can always hold during a week; the week could get stuck unable to close',
                    );
                } else if (alwaysHolding.every((i) => hasEndDayEffect(i.effects))) {
                    warn(
                        weeksEntry,
                        ["show", "hotspot"],
                        'every interaction that can always hold during a week has endDay, which is blocked on show night, so the week could get stuck unable to close',
                    );
                }
            }
        }
        if (weeks.unit === "days" && !allEffects.some((eff) => "endDay" in eff)) {
            warn(
                weeksEntry,
                ["unit"],
                'weeks uses unit "days", but nothing in the game has an endDay effect, so days will never advance toward the show',
            );
        }
        const director = weeks.director;
        if (director) {
            if (director.rival !== undefined && director.ranking !== undefined) {
                const ranking = rankings.get(director.ranking);
                if (ranking && !ranking.entries.some((e) => e.id === director.rival)) {
                    error(weeksEntry, ["director", "rival"], `"${director.rival}" is not an entry of the ranking "${director.ranking}"`);
                }
            }
            (director.scores ?? []).forEach((statId, sIndex) => {
                if (sums.has(statId)) {
                    error(weeksEntry, ["director", "scores", sIndex], `"${statId}" is the sum of other stats: swing its parts instead`);
                }
            });
            (director.recruitable ?? []).forEach((rec, rIndex) => {
                const theirs = plays.get(rec.character);
                if (theirs && has("instrument", rec.instrument) && !theirs.includes(rec.instrument)) {
                    error(weeksEntry, ["director", "recruitable", rIndex, "instrument"], `is not an instrument "${rec.character}" plays`);
                }
            });
            if (director.news) {
                for (const key of ["quiet", "leave", "poach", "join", "swingUp", "swingDown"] as const) {
                    (director.news[key] ?? []).forEach((text, nIndex) => {
                        if (/\d/.test(text)) {
                            warn(weeksEntry, ["director", "news", key, nIndex], "contains digits; write week news in words, never as numbers");
                        }
                    });
                }
            }
        }
    } else {
        for (const t of triggers) {
            for (const { effect: eff, path } of triggerEffects(t)) {
                if ("endDay" in eff || "startDay" in eff) {
                    warn(t.entry, path, `${t.label}: ${"endDay" in eff ? "endDay" : "startDay"} does nothing without a weeks config`);
                }
            }
        }
    }

    // ── The engine's own validator ────────────────────────────────────────────
    // What Punland refuses on load is an error here too, and its warnings are surfaced as warnings.
    // One the linter already reports, at that field or under it, is said once, in the linter's words.
    const reported = (list: Finding[], f: Finding) =>
        list.some((e) => e.object.kind === f.object.kind && e.object.id === f.object.id && f.field !== "" && (e.field === f.field || (/^[.[]/.test(e.field.slice(f.field.length)) && e.field.startsWith(f.field))));
    for (const f of engineFindings(entries)) {
        const target = f.severity === "warning" ? warnings : errors;
        if (!reported(target, f)) target.push(f);
    }

    return { errors: sortFindings(errors), warnings: sortFindings(warnings) };
}
