import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma, type DbClient } from "@/lib/db";
import { NotFoundError, StaleObjectError, UserFacingError } from "@/lib/controllers/errors";
import { runSerializable } from "@/lib/controllers/serializable";
import { previewConversation, type PreviewResult, type PreviewStep } from "@/lib/game/dialogue";
import { exportGame, type Bundle } from "@/lib/game/export";
import { withChatStage, withLineFixed } from "@/lib/game/fix-line";
import { entityNames, withName, type NamedRoom } from "@/lib/game/hotspot-names";
import { canonical, objectVersion } from "@/lib/game/object-version";
import { lintGame, type LintResult } from "@/lib/game/lint";
import { fetchModelIndex } from "@/lib/game/model-index";
import { puzzleDependencies } from "@/lib/game/references";
import { RenameProblem, renameInGame, renameNodesInGame, type NodeRenames, type Renamed } from "@/lib/game/rename";
import { ruleEditSchema, withRuleEdited } from "@/lib/game/rule-edit";
import { acceptedEntry, isSame } from "@/lib/game/save-rules";
import { usesOf } from "@/lib/game/used-by";
import {
    GameObjectEntrySchema,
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

/** The rename `make` works out of the game, its refusal turned into the error a caller is told. */
function refusingRename(entries: readonly GameObjectEntry[], make: (entries: readonly GameObjectEntry[]) => Renamed): Renamed {
    try {
        return make(entries);
    } catch (error) {
        if (!(error instanceof RenameProblem)) throw error;
        throw error.missing ? new NotFoundError(error.message) : new UserFacingError(error.message);
    }
}

/** Stores the objects a rename changed, each in its own row. */
async function storeRenamed(tx: DbClient, projectId: string, renamed: Renamed): Promise<void> {
    for (const { before, after } of renamed.changed) {
        const { id: key, ...data } = after.object;
        await tx.gameObject.update({
            where: { projectId_kind_key: { projectId, kind: before.kind, key: before.object.id } },
            data: { key, data: data as Prisma.InputJsonObject },
        });
    }
}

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

const hasId = (value: unknown): value is { id: string } =>
    typeof value === "object" && value !== null && typeof Reflect.get(value, "id") === "string";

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

/** Where other objects name an object, in their rules or links, for a deletion to show the author. */
function usedByOf(target: GameObjectEntry, others: GameObjectEntry[]): UsedBy[] {
    return usesOf(target, others).map(({ kind, id, field }) => ({ kind, id, field }));
}

export interface GameObjectPatch {
    patch?: Record<string, unknown>;
    upsert?: Record<string, Record<string, unknown>[]>;
    remove?: Record<string, string[]>;
}

function applyGameObjectPatch(stored: Record<string, unknown>, changes: GameObjectPatch): Record<string, unknown> {
    const merged: Record<string, unknown> = structuredClone(stored);

    if (changes.patch) {
        for (const [key, value] of Object.entries(changes.patch)) {
            if (key === "id" && value !== stored.id) {
                throw new UserFacingError("patch.id: use rename_game_object to change an object's id");
            }
            if (value === null) {
                delete merged[key];
            } else {
                merged[key] = structuredClone(value);
            }
        }
    }

    if (changes.upsert) {
        for (const [field, items] of Object.entries(changes.upsert)) {
            if (merged[field] !== undefined && !Array.isArray(merged[field])) {
                throw new UserFacingError(`upsert.${field}: field is not an array`);
            }
            const list: unknown[] = Array.isArray(merged[field]) ? [...(merged[field] as unknown[])] : [];
            for (const [i, incoming] of items.entries()) {
                const itemId = incoming.id;
                if (typeof itemId !== "string" || itemId.length === 0) {
                    throw new UserFacingError(`upsert.${field}[${i}].id: each upserted item must have a non-empty string id`);
                }
                const idx = list.findIndex(
                    (el) => typeof el === "object" && el !== null && (el as Record<string, unknown>).id === itemId,
                );
                if (idx >= 0) {
                    const next: Record<string, unknown> = structuredClone(list[idx] as Record<string, unknown>);
                    for (const [k, v] of Object.entries(incoming)) {
                        if (v === null) {
                            delete next[k];
                        } else {
                            next[k] = structuredClone(v);
                        }
                    }
                    list[idx] = next;
                } else {
                    const next: Record<string, unknown> = {};
                    for (const [k, v] of Object.entries(incoming)) {
                        if (v !== null) next[k] = structuredClone(v);
                    }
                    list.push(next);
                }
            }
            merged[field] = list;
        }
    }

    if (changes.remove) {
        for (const [field, ids] of Object.entries(changes.remove)) {
            if (merged[field] === undefined) continue;
            if (!Array.isArray(merged[field])) {
                throw new UserFacingError(`remove.${field}: field is not an array`);
            }
            const toRemove = new Set(ids);
            merged[field] = (merged[field] as unknown[]).filter(
                (el) => !(typeof el === "object" && el !== null && typeof (el as Record<string, unknown>).id === "string" && toRemove.has((el as Record<string, unknown>).id as string)),
            );
        }
    }

    return merged;
}

async function checkGameProject(tx: DbClient, projectId: string) {
    const project = await tx.project.findUnique({ where: { id: projectId }, select: { projectType: true } });
    if (!project) throw new NotFoundError("Project not found");
    if (project.projectType !== "GAME") {
        throw new UserFacingError(`Game objects belong to game projects; this is a ${project.projectType} project`);
    }
}

/** Saves an object into its game, after the checks that need the rest of the game. */
async function write(tx: DbClient, projectId: string, entry: GameObjectEntry): Promise<GameObjectView> {
    await checkGameProject(tx, projectId);
    const { kind } = entry;
    const { id } = entry.object;
    const entries = await projectEntries(tx, projectId);
    const stored = entries.find((e) => isSame(e, kind, id));
    const others = entries.filter((e) => e !== stored);
    const accepted = acceptedEntry(entry, stored, others);
    const { id: _key, ...data } = accepted.object;
    const json = data as Prisma.InputJsonObject;
    await tx.gameObject.upsert({
        where: { projectId_kind_key: { projectId, kind, key: id } },
        create: { projectId, kind, key: id, data: json },
        update: { data: json },
    });
    const game = [...others, accepted];
    const locations = new Map(accepted.kind === "room" ? [[id, await ensureLocation(tx, projectId, id)]] : []);
    const models = new Map(accepted.kind === "model" ? [[id, await ensureModelObject(tx, projectId, id)]] : []);
    return view(accepted, { dependencies: dependenciesOf(game), locations, models, entities: entityNames(game) });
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
     * Partially updates an existing object by applying top-level `patch`, id-keyed array `upsert`,
     * and id-keyed array `remove`, then validating and saving identically to `save`.
     */
    static async patch(projectId: string, kind: string, id: string, changes: GameObjectPatch, base?: string): Promise<GameObjectView> {
        const checked = checkedKind(kind);
        await checkGameProject(prisma, projectId);
        const row = await prisma.gameObject.findUnique({
            where: { projectId_kind_key: { projectId, kind: checked, key: id } },
            select: { kind: true, key: true, data: true },
        });
        if (!row) throw new NotFoundError(`${checked} "${id}" not found`);
        const stored = entryOf(row).object as Record<string, unknown>;
        const version = base ?? objectVersion(checked, stored);
        const merged = applyGameObjectPatch(stored, changes);
        return GameObjectsController.save(projectId, checked, merged, version);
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
            const renamed = refusingRename(entries, (game) => renameInGame(game, kind, id, newId));
            const owner = renamed.act !== undefined ? { kind: "act" as const, id: renamed.act } : { kind: kind as GameObjectKind, id };
            const stored = entries.find((e) => isSame(e, owner.kind, owner.id));
            if (base !== undefined && stored && objectVersion(owner.kind, stored.object as Record<string, unknown>) !== base) {
                const puzzles = entries.filter((e) => e.kind === "puzzle" && e !== stored);
                throw new StaleObjectError(
                    `${owner.kind} "${owner.id}" was changed elsewhere since it was loaded; it was not renamed`,
                    view(stored, await viewContext(tx, projectId, [...puzzles, stored])),
                );
            }

            await storeRenamed(tx, projectId, renamed);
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

    /**
     * Renames nodes of one or more conversations, with the links between them and every `converse`
     * effect that starts at one, in one transaction. Each changed object is stored as a save stores it.
     */
    static async renameNodes(projectId: string, conversations: readonly NodeRenames[]): Promise<Pick<RenameResult, "changed">> {
        const ids = conversations.map((c) => c.id);
        return runSerializable("conversation node rename conflict", CONFLICT, { projectId, conversations: ids.join(", ") }, async (tx) => {
            await checkGameProject(tx, projectId);
            const renamed = refusingRename(await projectEntries(tx, projectId), (entries) => renameNodesInGame(entries, conversations));
            await storeRenamed(tx, projectId, renamed);
            return { changed: renamed.changed.map((c) => ({ kind: c.after.kind, id: c.after.object.id })) };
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

    /**
     * Keeps a written-chat stage on a character (Punland schema 1.94): the stage with that id
     * replaced, or added after the character's others. The dev site sends it when a chat is fixed
     * in dev mode (openspec/specs/game-export, "Fixing a chat on the dev site").
     */
    static async saveChatStage(projectId: string, characterId: string, stage: unknown): Promise<GameObjectView> {
        await GameObjectsController.assertGameProject(projectId, "Written chats");
        if (!hasId(stage)) throw new UserFacingError("stage.id: must be the stage's id");
        return runSerializable("game object save conflict", CONFLICT, { projectId, kind: "character", id: characterId }, async (tx) => {
            const row = await tx.gameObject.findUnique({
                where: { projectId_kind_key: { projectId, kind: "character", key: characterId } },
                select: { kind: true, key: true, data: true },
            });
            const entry = row && entryOf(row);
            if (entry?.kind !== "character") throw new NotFoundError(`There is no character "${characterId}" in this game`);
            const parsed = parseGameObject("character", { ...entry.object, chats: withChatStage(entry.object.chats ?? [], stage) });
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

    /** Changes a hotspot of the room a LOCATION holds, as a snapshot's request asks. */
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
