import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma, type DbClient } from "@/lib/db";
import { NotFoundError, StaleObjectError, UserFacingError } from "@/lib/controllers/errors";
import { runSerializable } from "@/lib/controllers/serializable";
import { previewConversation, type PreviewResult, type PreviewStep } from "@/lib/game/dialogue";
import { exportGame, type Bundle } from "@/lib/game/export";
import { isOnFloor, pointLabel, unitsOf } from "@/lib/game/floor";
import { goalTree } from "@/lib/game/goal-tree";
import { entityNames, withName, type NamedRoom } from "@/lib/game/hotspot-names";
import { canonical, objectVersion } from "@/lib/game/object-version";
import { lintGame, type LintResult } from "@/lib/game/lint";
import { fetchModelIndex } from "@/lib/game/model-index";
import { modelKindMatches, modelKindText, modelLinksOf, puzzleDependencies, referenceFound, referenceKindText, referencesOf } from "@/lib/game/references";
import { RenameProblem, renameInGame, type Renamed } from "@/lib/game/rename";
import { ruleEditSchema, withRuleEdited } from "@/lib/game/rule-edit";
import { usesOf } from "@/lib/game/used-by";
import {
    formatPath,
    GameObjectEntrySchema,
    isEntityHotspot,
    isGameObjectKind,
    parseGameObject,
    unknownKindMessage,
    type Act,
    type GameObject,
    type GameObjectEntry,
    type GameObjectKind,
    type Model,
    type NodeHotspot,
    type Puzzle,
    type FloorPoint,
    type Room,
} from "@/schemas/game-objects";

type ObjectOf<K extends GameObjectKind> = Extract<GameObjectEntry, { kind: K }>["object"];

/** What a read derives fields from, beyond the object itself. */
interface ViewContext {
    dependencies: ReturnType<typeof puzzleDependencies>;
    /** Room id → the LOCATION story object that holds the room. */
    locations: Map<string, string>;
    /** Model id → the MODEL story object its renders and their notes are kept on. */
    models: Map<string, string>;
    /** Character and object id → name, for a room's entity hotspots. */
    entities: Map<string, string>;
}
type Derive<O> = (object: O, context: ViewContext) => unknown;

const NO_DEPENDENCIES = { dependsOn: [], unlocks: [] };

/** The fields a read adds to an object, by kind, and how each is derived; a write ignores them. */
const DERIVED = {
    act: { final: (act: Act) => !act.next?.length },
    puzzle: {
        dependsOn: (puzzle: Puzzle, { dependencies }) => (dependencies.get(puzzle.id) ?? NO_DEPENDENCIES).dependsOn,
        unlocks: (puzzle: Puzzle, { dependencies }) => (dependencies.get(puzzle.id) ?? NO_DEPENDENCIES).unlocks,
    },
    model: {
        placeholder: (model: Model) => model.status !== "final",
        storyObjectId: (model: Model, { models }) => models.get(model.id) ?? null,
    },
    room: { storyObjectId: (room: Room, { locations }) => locations.get(room.id) ?? null },
} satisfies { [K in GameObjectKind]?: Record<string, Derive<ObjectOf<K>>> };
type Derived = typeof DERIVED;

const derivedFor = (kind: GameObjectKind): Record<string, Derive<never>> | undefined =>
    (DERIVED as Partial<Record<GameObjectKind, Record<string, Derive<never>>>>)[kind];

type Viewed<K extends GameObjectKind> = K extends "room" ? NamedRoom : ObjectOf<K>;

/** What a read returns: the object, plus what Annie derives for it. */
export type GameObjectView =
    | GameObject
    | { [K in keyof Derived]: Viewed<K> & { [F in keyof Derived[K]]: Derived[K][F] extends Derive<never> ? ReturnType<Derived[K][F]> : never } }[keyof Derived];

/** What a rename answers: the renamed object (for a goal, its act) and every object it changed. */
export interface RenameResult {
    kind: GameObjectKind;
    id: string;
    object: GameObjectView;
    changed: { kind: GameObjectKind; id: string }[];
}

export interface UsedBy {
    kind: GameObjectKind;
    id: string;
    field: string;
}

type Row = { kind: string; key: string; data: Prisma.JsonValue };

const CONFLICT = "This game changed at the same time; please try again";

function checkedKind(kind: string): GameObjectKind {
    if (!isGameObjectKind(kind)) throw new UserFacingError(unknownKindMessage(kind));
    return kind;
}

/** A stored row as the object it holds: its data with its id. */
export function storedObject(row: { key: string; data: Prisma.JsonValue }): Prisma.JsonObject {
    const data = typeof row.data === "object" && row.data !== null && !Array.isArray(row.data) ? row.data : {};
    return { ...data, id: row.key };
}

/** Rows are written through parseGameObject or, on import, parseStoredGameObject, so a stored object is read with its schema, less the rules it adds on a save. */
function entryOf(row: Row): GameObjectEntry {
    return GameObjectEntrySchema.parse({ kind: row.kind, object: storedObject(row) });
}

function withoutDerived(kind: GameObjectKind, input: unknown): unknown {
    const derived = derivedFor(kind);
    if (!derived || typeof input !== "object" || input === null || Array.isArray(input)) return input;
    return Object.fromEntries(Object.entries(input).filter(([key]) => !Object.hasOwn(derived, key)));
}

function view(entry: GameObjectEntry, context: ViewContext): GameObjectView {
    const derived = derivedFor(entry.kind);
    if (!derived) return entry.object;
    const fields = Object.entries(derived).map(([field, derive]) => [field, derive(entry.object as never, context)]);
    const object = entry.kind === "room" ? { ...entry.object, hotspots: entry.object.hotspots.map((h) => withName(h, context.entities)) } : entry.object;
    return { ...object, ...Object.fromEntries(fields) } as GameObjectView;
}

const dependenciesOf = (entries: GameObjectEntry[]) =>
    puzzleDependencies(entries.flatMap((e) => (e.kind === "puzzle" ? [e.object] : [])));

/**
 * A room is held by the project's LOCATION named with its id, the oldest if there are
 * several: the location's map is the room's overview, and the game's snapshots of the
 * room arrive by that name.
 */
async function roomLocations(db: DbClient, projectId: string, roomIds: string[]): Promise<Map<string, string>> {
    if (roomIds.length === 0) return new Map();
    const locations = await db.storyObject.findMany({
        where: { projectId, type: "LOCATION", name: { in: roomIds } },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, name: true },
    });
    const byName = new Map<string, string>();
    for (const { id, name } of locations) if (!byName.has(name)) byName.set(name, id);
    return byName;
}

/**
 * A model's renders are kept on the project's MODEL story object named with its id (a type the
 * story bible doesn't list), the oldest if there are several.
 */
async function modelObjects(db: DbClient, projectId: string, modelIds: string[]): Promise<Map<string, string>> {
    if (modelIds.length === 0) return new Map();
    const objects = await db.storyObject.findMany({
        where: { projectId, type: "MODEL", name: { in: modelIds } },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, name: true },
    });
    const byName = new Map<string, string>();
    for (const { id, name } of objects) if (!byName.has(name)) byName.set(name, id);
    return byName;
}

/** The model's MODEL story object, made when it has none. */
export async function ensureModelObject(tx: DbClient, projectId: string, modelId: string): Promise<string> {
    const existing = (await modelObjects(tx, projectId, [modelId])).get(modelId);
    if (existing) return existing;
    const created = await tx.storyObject.create({ data: { projectId, type: "MODEL", name: modelId }, select: { id: true } });
    return created.id;
}

async function viewContext(db: DbClient, projectId: string, entries: GameObjectEntry[]): Promise<ViewContext> {
    const roomIds = entries.flatMap((e) => (e.kind === "room" ? [e.object.id] : []));
    const modelIds = entries.flatMap((e) => (e.kind === "model" ? [e.object.id] : []));
    const entities = roomIds.length > 0 ? await projectEntries(db, projectId, ["character", "object"]) : [];
    return {
        dependencies: dependenciesOf(entries),
        locations: await roomLocations(db, projectId, roomIds),
        models: await modelObjects(db, projectId, modelIds),
        entities: entityNames(entities),
    };
}

/** The room's LOCATION, made when it has none. */
async function ensureLocation(tx: DbClient, projectId: string, roomId: string): Promise<string> {
    const existing = (await roomLocations(tx, projectId, [roomId])).get(roomId);
    if (existing) return existing;
    const created = await tx.storyObject.create({ data: { projectId, type: "LOCATION", name: roomId }, select: { id: true } });
    return created.id;
}

function rowOrder(a: { createdAt: Date; key: string }, b: { createdAt: Date; key: string }) {
    return a.createdAt.getTime() - b.createdAt.getTime() || a.key.localeCompare(b.key);
}

async function projectEntries(db: DbClient, projectId: string, kinds?: GameObjectKind[]): Promise<GameObjectEntry[]> {
    const rows = await db.gameObject.findMany({
        where: { projectId, ...(kinds && { kind: { in: kinds } }) },
        select: { kind: true, key: true, data: true, createdAt: true },
    });
    return rows.sort(rowOrder).map(entryOf);
}

const isSame = (a: GameObjectEntry, kind: GameObjectKind, id: string) => a.kind === kind && a.object.id === id;

/** The ids of the game's objects, by kind; goals count as a kind, holding every act's goals, nested ones included. */
function existingIds(entries: GameObjectEntry[]): Map<string, Set<string>> {
    const ids = new Map<string, Set<string>>();
    const add = (kind: string, id: string) => ids.set(kind, (ids.get(kind) ?? new Set()).add(id));
    for (const entry of entries) {
        add(entry.kind, entry.object.id);
        if (entry.kind === "act") goalTree(entry.object.goals).forEach(({ goal }) => add("goal", goal.id));
    }
    return ids;
}

function checkGoalsAreUnique(act: Act, others: GameObjectEntry[]) {
    const owner = new Map<string, string>();
    for (const other of others) if (other.kind === "act") goalTree(other.object.goals).forEach(({ goal }) => owner.set(goal.id, other.object.id));
    for (const { goal, path } of goalTree(act.goals)) {
        const taken = owner.get(goal.id);
        if (taken !== undefined) {
            throw new UserFacingError(`${formatPath([...path, "id"], act)}: goal "${goal.id}" already belongs to act "${taken}"`);
        }
    }
}

/** A rule may name only objects the game has, the object being saved included. */
function checkReferences(entry: GameObjectEntry, game: GameObjectEntry[]) {
    const ids = existingIds(game);
    const missing = referencesOf(entry).find((ref) => !referenceFound(ref, (kind, id) => ids.get(kind)?.has(id) ?? false));
    if (missing) {
        throw new UserFacingError(`${formatPath(missing.path, entry.object)}: there is no ${referenceKindText(missing)} "${missing.id}" in this game`);
    }
}

/** An object's models must be in the registry and of the kind each use needs. */
function checkModels(entry: GameObjectEntry, game: GameObjectEntry[]) {
    const kinds = new Map(game.flatMap((e) => (e.kind === "model" ? [[e.object.id, e.object.kind]] : [])));
    for (const use of modelLinksOf(entry)) {
        const kind = kinds.get(use.id);
        const where = formatPath(use.path, entry.object);
        if (kind === undefined) throw new UserFacingError(`${where}: there is no model "${use.id}" in this game`);
        if (!modelKindMatches(use, kind)) throw new UserFacingError(`${where}: model "${use.id}" is a ${kind} model, not a ${modelKindText(use)} model`);
    }
}

/** A model saved as another kind would leave the objects that use it as its old kind with the wrong one. */
function checkModelKindKept(model: Model, stored: GameObjectEntry | undefined, others: GameObjectEntry[]) {
    if (stored?.kind !== "model" || stored.object.kind === model.kind) return;
    for (const other of others) {
        const use = modelLinksOf(other).find((u) => u.id === model.id && modelKindMatches(u, stored.object.kind) && !modelKindMatches(u, model.kind));
        if (use) {
            throw new UserFacingError(
                `kind: model "${model.id}" is used as a ${modelKindText(use)} model by ${other.kind} "${other.object.id}" at ${formatPath(use.path, other.object)}`,
            );
        }
    }
}

/**
 * A goTo's arrival must be on the floor of the room it goes to; a missing room is checkReferences'.
 * An arrival written in other units than that floor (a game moving its rooms to metres, Punland
 * #233, one room at a time) can't be placed on it: the linter reports it, and the save goes ahead.
 */
function checkArrivals(entry: GameObjectEntry, game: GameObjectEntry[]) {
    const floors = new Map(game.flatMap((e) => (e.kind === "room" ? [[e.object.id, e.object.walkable]] : [])));
    for (const ref of referencesOf(entry)) {
        const floor = floors.get(ref.id);
        if (ref.kind !== "room" || !ref.arrival || !floor || !sameUnits(ref.arrival.point, floor) || isOnFloor(ref.arrival.point, floor)) continue;
        throw new UserFacingError(
            `${formatPath(ref.arrival.path, entry.object)}: ${pointLabel(ref.arrival.point)} is off the floor of room "${ref.id}"`,
        );
    }
}

/**
 * A room saved with a new floor would leave an arrival that was on its old floor off the new one.
 * A floor moved to other units (scene pixels to metres, Punland #233) takes its arrivals with it:
 * they are moved to its units with it, and the linter reports any that aren't.
 */
function checkFloorKeepsArrivals(room: Room, stored: GameObjectEntry | undefined, others: GameObjectEntry[]) {
    if (stored?.kind !== "room") return;
    if (!sameUnits(room.start, stored.object.walkable)) return;
    for (const other of others) {
        const ref = referencesOf(other).find(
            (r) =>
                r.kind === "room" &&
                r.id === room.id &&
                r.arrival &&
                isOnFloor(r.arrival.point, stored.object.walkable) &&
                !isOnFloor(r.arrival.point, room.walkable),
        );
        if (ref?.arrival) {
            throw new UserFacingError(
                `walkable: ${other.kind} "${other.object.id}" arrives at ${pointLabel(ref.arrival.point)} at ${formatPath(ref.arrival.path, other.object)}, which is off this floor`,
            );
        }
    }
}

/** Whether a point is written in the units of a floor (Punland #233: metres or scene pixels). */
function sameUnits(point: FloorPoint, floor: FloorPoint[]): boolean {
    return floor.length === 0 || unitsOf(point) === unitsOf(floor[0]);
}

/** Where other objects name an object, in their rules or links, for a deletion to show the author. */
function usedByOf(target: GameObjectEntry, others: GameObjectEntry[]): UsedBy[] {
    return usesOf(target, others).map(({ kind, id, field }) => ({ kind, id, field }));
}

/** An act saved without a goal it had would leave the rules that name that goal pointing at nothing. */
function checkDroppedGoals(act: Act, stored: GameObjectEntry | undefined, others: GameObjectEntry[]) {
    if (stored?.kind !== "act") return;
    const kept = new Set(goalTree(act.goals).map((p) => p.goal.id));
    const dropped = new Set(goalTree(stored.object.goals).map((p) => p.goal.id).filter((id) => !kept.has(id)));
    for (const other of others) {
        const ref = referencesOf(other).find((r) => r.kind === "goal" && dropped.has(r.id));
        if (ref) {
            throw new UserFacingError(
                `goals: goal "${ref.id}" is still named by ${other.kind} "${other.object.id}" at ${formatPath(ref.path, other.object)}`,
            );
        }
    }
}

/**
 * Checks a whole game at once, as an import brings it: no object twice and no goal in two
 * acts. A rule or a model link naming an object the game lacks is restored as it was exported:
 * a confirmed delete leaves such names behind, and reporting them is the linter's.
 */
export function checkGame(entries: GameObjectEntry[]) {
    entries.forEach((entry, i) => {
        const earlier = entries.slice(0, i);
        const { kind, object } = entry;
        if (earlier.some((e) => isSame(e, kind, object.id))) throw new UserFacingError(`there are two of ${kind} "${object.id}"`);
        try {
            if (entry.kind === "act") checkGoalsAreUnique(entry.object, earlier);
        } catch (error) {
            if (error instanceof UserFacingError) throw new UserFacingError(`${kind} "${object.id}": ${error.message}`);
            throw error;
        }
    });
}

/** Saves an object into its game, after the checks that need the rest of the game. */
/**
 * The room as it is stored: an entity hotspot keeps a name only where it is its own, unlike its
 * entity's. A room saved as it was read (each hotspot named after its entity) stores no names, so
 * renaming the character renames its hotspots; one given another name keeps it.
 */
function withOwnNamesOnly(room: Room, entities: ReadonlyMap<string, string>): Room {
    return {
        ...room,
        hotspots: room.hotspots.map((h) => {
            if (!isEntityHotspot(h) || h.name === undefined) return h;
            const inherited = entities.get(h.target.entity);
            if (inherited === undefined || h.name !== inherited) return h;
            const { name: _inherited, ...rest } = h;
            return rest;
        }),
    };
}

async function checkGameProject(tx: DbClient, projectId: string) {
    const project = await tx.project.findUnique({ where: { id: projectId }, select: { projectType: true } });
    if (!project) throw new NotFoundError("Project not found");
    if (project.projectType !== "GAME") {
        throw new UserFacingError(`Game objects belong to game projects; this is a ${project.projectType} project`);
    }
}

/** The fields of game objects that hold a line someone says or the game shows (a cutscene's line, a look, a refusal). */
const LINE_FIELDS = new Set(["say", "line", "text", "sing", "caption", "snap", "noUse", "done", "refer", "canned", "announce", "right", "wrong", "onWrong", "missing", "needMore", "stay", "reply", "opening", "reminisce", "endLine", "ask"]);

/** Whether `key` of `holder` is a line: a line field, or the question of a `prompt` effect (which has `options`; a model's art prompt has none). */
const isLineField = (key: string, holder: object) => LINE_FIELDS.has(key) || (key === "prompt" && "options" in holder);

/** A copy of `value` with every line field that says `from` saying `to`, and whether there was one. */
export function withLineFixed(value: unknown, from: string, to: string): { value: unknown; found: boolean } {
    let found = false;
    const walk = (v: unknown, isLine = false): unknown => {
        if (typeof v === "string") {
            if (isLine && v.trim() === from) {
                found = true;
                return to;
            }
            return v;
        }
        if (Array.isArray(v)) return v.map((item) => walk(item, isLine));
        if (typeof v === "object" && v !== null) return Object.fromEntries(Object.entries(v).map(([k, item]) => [k, walk(item, isLineField(k, v))]));
        return v;
    };
    const fixed = walk(value);
    return { value: fixed, found };
}

async function write(tx: DbClient, projectId: string, entry: GameObjectEntry): Promise<GameObjectView> {
    await checkGameProject(tx, projectId);
    const { kind } = entry;
    const { id } = entry.object;
    const entries = await projectEntries(tx, projectId);
    const stored = entries.find((e) => isSame(e, kind, id));
    const others = entries.filter((e) => e !== stored);
    if (entry.kind === "act") {
        checkGoalsAreUnique(entry.object, others);
        checkDroppedGoals(entry.object, stored, others);
    }
    if (entry.kind === "model") checkModelKindKept(entry.object, stored, others);
    if (entry.kind === "room") {
        checkFloorKeepsArrivals(entry.object, stored, others);
        entry = { ...entry, object: withOwnNamesOnly(entry.object, entityNames(others)) };
    }
    const game = [...others, entry];
    checkReferences(entry, game);
    checkModels(entry, game);
    checkArrivals(entry, game);

    const { id: _key, ...data } = entry.object;
    const json = data as Prisma.InputJsonObject;
    await tx.gameObject.upsert({
        where: { projectId_kind_key: { projectId, kind, key: id } },
        create: { projectId, kind, key: id, data: json },
        update: { data: json },
    });
    const locations = new Map(entry.kind === "room" ? [[id, await ensureLocation(tx, projectId, id)]] : []);
    const models = new Map(entry.kind === "model" ? [[id, await ensureModelObject(tx, projectId, id)]] : []);
    return view(entry, { dependencies: dependenciesOf(game), locations, models, entities: entityNames(game) });
}

/** A GAME project's objects, for a check of the whole game. */
async function gameEntries(projectId: string, done: "linted" | "exported"): Promise<GameObjectEntry[]> {
    const project = await prisma.project.findUnique({ where: { id: projectId }, select: { projectType: true } });
    if (!project) throw new NotFoundError("Project not found");
    if (project.projectType !== "GAME") throw new UserFacingError(`Only a game project can be ${done}; this is a ${project.projectType} project`);
    return projectEntries(prisma, projectId);
}

/** What GET /api/projects/{id}/game/version answers: see GameObjectsController.version. */
export interface GameVersion {
    version: string;
    objects: number;
    updatedAt: string | null;
}

export class GameObjectsController {
    /** Verifies that the project exists and is a GAME project. */
    static async assertGameProject(projectId: string, feature = "Game objects"): Promise<void> {
        const project = await prisma.project.findUnique({ where: { id: projectId }, select: { projectType: true } });
        if (!project) throw new NotFoundError("Project not found");
        if (project.projectType !== "GAME") {
            throw new UserFacingError(`${feature} are only available for game projects; this is a ${project.projectType} project`);
        }
    }

    static async list(projectId: string, kind: string): Promise<GameObjectView[]> {
        const entries = await projectEntries(prisma, projectId, [checkedKind(kind)]);
        const context = await viewContext(prisma, projectId, entries);
        return entries.map((entry) => view(entry, context));
    }

    static async get(projectId: string, kind: string, id: string): Promise<GameObjectView> {
        const checked = checkedKind(kind);
        const row = await prisma.gameObject.findUnique({
            where: { projectId_kind_key: { projectId, kind: checked, key: id } },
            select: { kind: true, key: true, data: true },
        });
        if (!row) throw new NotFoundError(`There is no ${checked} "${id}" in this game`);
        const entry = entryOf(row);
        const puzzles = checked === "puzzle" ? await projectEntries(prisma, projectId, ["puzzle"]) : [];
        return view(entry, await viewContext(prisma, projectId, [...puzzles, entry]));
    }

    /** The linter's errors and warnings for the whole game (openspec/specs/game-linter). */
    static async lint(projectId: string): Promise<LintResult> {
        const [entries, modelIndex] = await Promise.all([gameEntries(projectId, "linted"), fetchModelIndex()]);
        return lintGame(entries, { modelIndex });
    }

    /**
     * The game's version: a sha256 of every stored game object (kind, id and data, in a fixed order),
     * with their count and when the last one changed. It changes when any object is saved with new
     * data, added or deleted, and costs no export or lint, so a watcher can poll it and start the
     * engine's story sync only when there is something to sync.
     */
    static async version(projectId: string): Promise<GameVersion> {
        await GameObjectsController.assertGameProject(projectId, "A game version");
        const rows = await prisma.gameObject.findMany({ where: { projectId }, select: { kind: true, key: true, data: true, updatedAt: true } });
        rows.sort((a, b) => (a.kind === b.kind ? (a.key < b.key ? -1 : a.key > b.key ? 1 : 0) : a.kind < b.kind ? -1 : 1));
        const hash = createHash("sha256");
        for (const row of rows) hash.update(`${row.kind}\t${row.key}\t${canonical(row.data)}\n`);
        const updated = rows.reduce<Date | null>((latest, row) => (!latest || row.updatedAt > latest ? row.updatedAt : latest), null);
        return { version: hash.digest("hex"), objects: rows.length, updatedAt: updated?.toISOString() ?? null };
    }

    /** The game as the engine's files (openspec/specs/game-export); refused while it has lint errors or uses what the engine cannot play. */
    static async exportGame(projectId: string): Promise<Bundle> {
        const [entries, modelIndex] = await Promise.all([gameEntries(projectId, "exported"), fetchModelIndex()]);
        const result = exportGame(entries, lintGame(entries, { modelIndex }));
        if ("refused" in result) throw new UserFacingError(`The game cannot be exported:\n${result.refused.join("\n")}`);
        return result.bundle;
    }

    /**
     * Creates or replaces the object of its kind with its id. With `base`, the version of the copy
     * the edit was made from (object-version.ts), a save over a stored object that has changed since
     * is refused with StaleObjectError, carrying the stored one; without it, the last write wins.
     */
    static async save(projectId: string, kind: string, input: unknown, base?: string): Promise<GameObjectView> {
        const checked = checkedKind(kind);
        const parsed = parseGameObject(checked, withoutDerived(checked, input));
        if (!parsed.success) throw new UserFacingError(parsed.error);
        const { entry } = parsed;
        return runSerializable("game object save conflict", CONFLICT, { projectId, kind: checked, id: entry.object.id }, async (tx) => {
            if (base !== undefined) {
                const row = await tx.gameObject.findUnique({
                    where: { projectId_kind_key: { projectId, kind: checked, key: entry.object.id } },
                    select: { kind: true, key: true, data: true },
                });
                if (row) {
                    const stored = entryOf(row);
                    if (objectVersion(checked, stored.object as Record<string, unknown>) !== base) {
                        const others = checked === "puzzle" ? await projectEntries(tx, projectId, ["puzzle"]) : [];
                        const current = view(stored, await viewContext(tx, projectId, [...others, stored]));
                        throw new StaleObjectError(`${checked} "${entry.object.id}" was changed elsewhere since it was loaded; this edit was not saved`, current);
                    }
                }
            }
            return write(tx, projectId, entry);
        });
    }

    /**
     * Renames an object's id, or a goal's, and every rule and link of the game that names it, in one
     * transaction (game-world-model, "Renaming an id"). The object keeps its place in the game's order
     * and its act tags; an act's new id replaces the old in every object's tags, and a room's LOCATION
     * and a model's MODEL story object take the new id as their name. Each changed object is stored as
     * a save stores it, so an editor holding an older copy of one is refused its next save. With
     * `base`, the version of the copy the rename was asked from (of the act, for a goal), a stored
     * object that has changed since is refused as a save is.
     */
    static async rename(projectId: string, kind: string, id: string, newId: string, base?: string): Promise<RenameResult> {
        return runSerializable("game object rename conflict", CONFLICT, { projectId, kind, id, newId }, async (tx) => {
            await checkGameProject(tx, projectId);
            const entries = await projectEntries(tx, projectId);
            let renamed: Renamed;
            try {
                renamed = renameInGame(entries, kind, id, newId);
            } catch (error) {
                if (!(error instanceof RenameProblem)) throw error;
                throw error.missing ? new NotFoundError(error.message) : new UserFacingError(error.message);
            }
            const owner = renamed.act !== undefined ? { kind: "act" as const, id: renamed.act } : { kind: kind as GameObjectKind, id };
            const stored = entries.find((e) => isSame(e, owner.kind, owner.id));
            if (base !== undefined && stored && objectVersion(owner.kind, stored.object as Record<string, unknown>) !== base) {
                const puzzles = entries.filter((e) => e.kind === "puzzle" && e !== stored);
                throw new StaleObjectError(
                    `${owner.kind} "${owner.id}" was changed elsewhere since it was loaded; it was not renamed`,
                    view(stored, await viewContext(tx, projectId, [...puzzles, stored])),
                );
            }

            for (const { before, after } of renamed.changed) {
                const { id: key, ...data } = after.object;
                await tx.gameObject.update({
                    where: { projectId_kind_key: { projectId, kind: before.kind, key: before.object.id } },
                    data: { key, data: data as Prisma.InputJsonObject },
                });
            }
            if (kind === "act") {
                const tagged = await tx.gameObject.findMany({ where: { projectId, acts: { has: id } }, select: { id: true, acts: true } });
                for (const row of tagged) {
                    await tx.gameObject.update({ where: { id: row.id }, data: { acts: row.acts.map((act) => (act === id ? newId : act)) } });
                }
            }
            if (kind === "room" || kind === "model") {
                const held = (await (kind === "room" ? roomLocations : modelObjects)(tx, projectId, [id])).get(id);
                if (held) await tx.storyObject.update({ where: { id: held }, data: { name: newId } });
            }

            const after = new Map(renamed.changed.map((c) => [c.before, c.after]));
            const game = entries.map((e) => after.get(e) ?? e);
            const ownerId = renamed.act ?? newId;
            const entry = game.find((e) => isSame(e, owner.kind, ownerId))!;
            const puzzles = game.filter((e) => e.kind === "puzzle" && e !== entry);
            return {
                kind: owner.kind,
                id: ownerId,
                object: view(entry, await viewContext(tx, projectId, [...puzzles, entry])),
                changed: renamed.changed.map((c) => ({ kind: c.after.kind, id: c.after.object.id })),
            };
        });
    }

    /** Plays a conversation without the AI, as the preview does, for the items the player carries. */
    static async preview(projectId: string, conversationId: string, steps: PreviewStep[], items: string[] = []): Promise<PreviewResult> {
        const rows = await prisma.gameObject.findMany({
            where: { projectId, OR: [{ kind: "conversation", key: conversationId }, { kind: "game", key: "game" }] },
            select: { kind: true, key: true, data: true },
        });
        const entries = rows.map(entryOf);
        const conversation = entries.find((e) => e.kind === "conversation");
        const game = entries.find((e) => e.kind === "game");
        if (!conversation) throw new NotFoundError(`There is no conversation "${conversationId}" in this game`);
        return previewConversation(conversation.object, steps, { items, protagonist: game?.object.protagonist.name });
    }

    /** Changes a hotspot of the room a LOCATION holds, as a snapshot's request asks. */
    /**
     * Keeps a written-chat stage on a character (Punland schema 1.94): the stage with that id
     * replaced, or added after the character's others. The dev site sends it when a chat is fixed
     * in dev mode (openspec/specs/game-export, "Fixing a chat on the dev site").
     */
    static async saveChatStage(projectId: string, characterId: string, stage: unknown): Promise<GameObjectView> {
        await GameObjectsController.assertGameProject(projectId, "Written chats");
        const stageId = typeof stage === "object" && stage !== null ? Reflect.get(stage, "id") : undefined;
        if (typeof stageId !== "string") throw new UserFacingError("stage.id: must be the stage's id");
        return runSerializable("game object save conflict", CONFLICT, { projectId, kind: "character", id: characterId }, async (tx) => {
            const row = await tx.gameObject.findUnique({
                where: { projectId_kind_key: { projectId, kind: "character", key: characterId } },
                select: { kind: true, key: true, data: true },
            });
            const entry = row && entryOf(row);
            if (entry?.kind !== "character") throw new NotFoundError(`There is no character "${characterId}" in this game`);
            const chats = entry.object.chats ?? [];
            const at = chats.findIndex((s) => s.id === stageId);
            const next = at >= 0 ? chats.with(at, stage as (typeof chats)[number]) : [...chats, stage as (typeof chats)[number]];
            const parsed = parseGameObject("character", { ...entry.object, chats: next });
            if (!parsed.success) throw new UserFacingError(parsed.error);
            return write(tx, projectId, parsed.entry);
        });
    }

    /**
     * Fixes a stored line by its words (Punland's dev site, a cutscene's line fixed in dev mode):
     * every line field of the game's objects that says `was` word for word says `text` instead.
     * Answers how many objects changed; none holds it, a NotFoundError (an AI's line, or one with
     * a name or number filled in).
     */
    static async fixLine(projectId: string, was: string, text: string): Promise<{ changed: number }> {
        await GameObjectsController.assertGameProject(projectId, "Lines");
        const from = was.trim();
        const to = text.trim();
        if (from === "" || to === "") throw new UserFacingError("was and text: must both be a line");
        return runSerializable("game object save conflict", CONFLICT, { projectId, line: from }, async (tx) => {
            const entries = await projectEntries(tx, projectId);
            let changed = 0;
            for (const entry of entries) {
                const { value, found } = withLineFixed(entry.object, from, to);
                if (!found) continue;
                const parsed = parseGameObject(entry.kind, value);
                if (!parsed.success) throw new UserFacingError(parsed.error);
                await write(tx, projectId, parsed.entry);
                changed += 1;
            }
            if (changed === 0) throw new NotFoundError("No stored line says that word for word: it may be the AI's, or have a name or number filled in");
            return { changed };
        });
    }

    /**
     * Changes what moments of the game require or give (Punland's dev site, the story's own rules
     * changed in the chat editor): every edit kept, each object checked as any save is, or none.
     */
    static async saveRules(projectId: string, edits: unknown[]): Promise<void> {
        await GameObjectsController.assertGameProject(projectId, "Rules");
        const checked = edits.map((edit) => {
            const parsed = ruleEditSchema.safeParse(edit);
            if (!parsed.success) throw new UserFacingError("edits: each must be { kind, id, path, was, now }");
            return { ...parsed.data, kind: checkedKind(parsed.data.kind) };
        });
        await runSerializable("game object save conflict", CONFLICT, { projectId, edits: String(checked.length) }, async (tx) => {
            for (const edit of checked) {
                const row = await tx.gameObject.findUnique({
                    where: { projectId_kind_key: { projectId, kind: edit.kind, key: edit.id } },
                    select: { kind: true, key: true, data: true },
                });
                const entry = row && entryOf(row);
                if (!entry) throw new NotFoundError(`There is no ${edit.kind} "${edit.id}" in this game`);
                const parsed = parseGameObject(edit.kind, withRuleEdited(entry.object, edit));
                if (!parsed.success) throw new UserFacingError(parsed.error);
                await write(tx, projectId, parsed.entry);
            }
        });
    }

    static async editHotspot(locationId: string, hotspotId: string, change: Pick<NodeHotspot, "name">): Promise<GameObjectView> {
        return runSerializable("game object save conflict", CONFLICT, { locationId, hotspotId }, async (tx) => {
            const location = await tx.storyObject.findUnique({ where: { id: locationId }, select: { projectId: true, name: true } });
            if (!location) throw new NotFoundError("Location not found");
            const { projectId, name: roomId } = location;
            const row = await tx.gameObject.findUnique({
                where: { projectId_kind_key: { projectId, kind: "room", key: roomId } },
                select: { kind: true, key: true, data: true },
            });
            const held = (await roomLocations(tx, projectId, [roomId])).get(roomId);
            const entry = row && entryOf(row);
            if (entry?.kind !== "room" || held !== locationId) throw new UserFacingError(`Location "${roomId}" holds no room of a game`);
            const { hotspots } = entry.object;
            const at = hotspots.findIndex((h) => h.id === hotspotId);
            if (at < 0) throw new UserFacingError(`Room "${roomId}" has no hotspot "${hotspotId}"`);
            const hotspot = hotspots[at];
            const parsed = parseGameObject("room", { ...entry.object, hotspots: hotspots.with(at, { ...hotspot, ...change }) });
            if (!parsed.success) throw new UserFacingError(parsed.error);
            return write(tx, projectId, parsed.entry);
        });
    }

    /**
     * Deletes an object, unless other objects name it and the author has not
     * confirmed: then nothing changes and `usedBy` lists where it is used.
     */
    static async delete(projectId: string, kind: string, id: string, confirm = false): Promise<{ deleted: boolean; usedBy: UsedBy[] }> {
        const checked = checkedKind(kind);
        return runSerializable("game object delete conflict", CONFLICT, { projectId, kind: checked, id }, async (tx) => {
            const entries = await projectEntries(tx, projectId);
            const target = entries.find((e) => isSame(e, checked, id));
            if (!target) throw new NotFoundError(`There is no ${checked} "${id}" in this game`);
            const usedBy = usedByOf(target, entries.filter((e) => e !== target));
            if (usedBy.length > 0 && !confirm) return { deleted: false, usedBy };

            await tx.gameObject.delete({ where: { projectId_kind_key: { projectId, kind: checked, key: id } } });
            return { deleted: true, usedBy };
        });
    }
}
