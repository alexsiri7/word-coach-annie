import type { Prisma } from "@prisma/client";
import { prisma, type DbClient } from "@/lib/db";
import { NotFoundError, UserFacingError } from "@/lib/controllers/errors";
import { runSerializable } from "@/lib/controllers/serializable";
import { storedObject } from "@/lib/controllers/game-objects";
import { isTaggableKind, suggestActTags, tagKey, TAGGABLE_KINDS } from "@/lib/game/act-tags";
import { GameObjectEntrySchema, type GameObjectEntry } from "@/schemas/game-objects";

/** The game's acts, in the order they were added, and every tagged object's acts by tagKey. */
export interface ActTags {
    acts: { id: string; name: string }[];
    tags: Record<string, string[]>;
}

const CONFLICT = "This game changed at the same time; please try again";

type Row = { kind: string; key: string; data: Prisma.JsonValue; acts: string[]; createdAt: Date };

async function rowsOf(db: DbClient, projectId: string): Promise<Row[]> {
    const rows = await db.gameObject.findMany({
        where: { projectId },
        select: { kind: true, key: true, data: true, acts: true, createdAt: true },
        orderBy: [{ createdAt: "asc" }, { key: "asc" }],
    });
    return rows;
}

function actsOf(rows: Row[]): ActTags["acts"] {
    return rows.flatMap((row) => {
        if (row.kind !== "act") return [];
        const { name } = storedObject(row);
        return [{ id: row.key, name: typeof name === "string" ? name : row.key }];
    });
}

function tagsOf(rows: Row[]): ActTags {
    const acts = actsOf(rows);
    const known = new Set(acts.map((a) => a.id));
    const tags: Record<string, string[]> = {};
    for (const row of rows) {
        // A tag of an act since deleted names nothing; the object is filed under the acts that remain.
        const kept = (row.acts ?? []).filter((act) => known.has(act));
        if (isTaggableKind(row.kind) && kept.length > 0) tags[tagKey(row.kind, row.key)] = kept;
    }
    return { acts, tags };
}

function entriesOf(rows: Row[]): GameObjectEntry[] {
    return rows.flatMap((row) => {
        const parsed = GameObjectEntrySchema.safeParse({ kind: row.kind, object: storedObject(row) });
        return parsed.success ? [parsed.data] : [];
    });
}

async function gameRows(db: DbClient, projectId: string): Promise<Row[]> {
    const project = await db.project.findUnique({ where: { id: projectId }, select: { projectType: true } });
    if (!project) throw new NotFoundError("Project not found");
    if (project.projectType !== "GAME") throw new UserFacingError(`Act tags belong to game projects; this is a ${project.projectType} project`);
    return rowsOf(db, projectId);
}

export class GameActTagsController {
    static async list(projectId: string): Promise<ActTags> {
        return tagsOf(await gameRows(prisma, projectId));
    }

    /** Files one object under these acts; none leaves it untagged, shown under every act. */
    static async set(projectId: string, kind: string, id: string, acts: unknown): Promise<ActTags> {
        if (!isTaggableKind(kind)) throw new UserFacingError(`A ${kind} can't be tagged with acts; the kinds that can are ${TAGGABLE_KINDS.join(", ")}`);
        if (!Array.isArray(acts) || !acts.every((a) => typeof a === "string")) throw new UserFacingError("acts must be a list of act ids");
        return runSerializable("game act tags conflict", CONFLICT, { projectId, kind, id }, async (tx) => {
            const rows = await gameRows(tx, projectId);
            if (!rows.some((r) => r.kind === kind && r.key === id)) throw new NotFoundError(`There is no ${kind} "${id}" in this game`);
            const order = actsOf(rows).map((a) => a.id);
            const unknown = acts.find((a) => !order.includes(a));
            if (unknown !== undefined) throw new UserFacingError(`There is no act "${unknown}" in this game`);
            const tagged = order.filter((a) => acts.includes(a));
            await tx.gameObject.update({ where: { projectId_kind_key: { projectId, kind, key: id } }, data: { acts: tagged } });
            return tagsOf(rows.map((r) => (r.kind === kind && r.key === id ? { ...r, acts: tagged } : r)));
        });
    }

    /** Tags each untagged object with the acts its rules suggest (suggestActTags); tagged objects keep theirs. */
    static async fill(projectId: string): Promise<ActTags & { filled: number }> {
        return runSerializable("game act tags conflict", CONFLICT, { projectId }, async (tx) => {
            const rows = await gameRows(tx, projectId);
            const current = tagsOf(rows).tags;
            const suggested = suggestActTags(entriesOf(rows));
            const filled = rows.flatMap((row) => {
                const key = tagKey(row.kind, row.key);
                const acts = suggested.get(key);
                return !current[key] && acts && acts.length > 0 ? [{ row, acts }] : [];
            });
            for (const { row, acts } of filled) {
                await tx.gameObject.update({ where: { projectId_kind_key: { projectId, kind: row.kind, key: row.key } }, data: { acts } });
            }
            const updated = new Map(filled.map(({ row, acts }) => [row, acts]));
            return { ...tagsOf(rows.map((r) => (updated.has(r) ? { ...r, acts: updated.get(r)! } : r))), filled: filled.length };
        });
    }
}
