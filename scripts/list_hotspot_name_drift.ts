/**
 * Lists every entity hotspot (one that places a character or an object) whose stored name differs
 * from its entity's name (#1704). Annie no longer keeps a name on such a hotspot: it is called by
 * its entity's, and the room's next save drops the stored one. A character or object that does not
 * read is listed too, so a hotspot naming it is not taken for one whose entity is gone. This only
 * reads; the owner runs it.
 *
 *   npx tsx scripts/list_hotspot_name_drift.ts [projectId]
 */
import { prisma } from "../src/lib/db";
import { entityNames } from "../src/lib/game/hotspot-names";
import { isEntityTarget, parseStoredGameObject, type GameObjectEntry } from "../src/schemas/game-objects";

const record = (value: unknown): Record<string, unknown> | null =>
    typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

async function main() {
    const projectId = process.argv[2];
    const rows = await prisma.gameObject.findMany({
        where: { kind: { in: ["room", "character", "object"] }, ...(projectId && { projectId }) },
        select: { projectId: true, kind: true, key: true, data: true },
        orderBy: [{ projectId: "asc" }, { key: "asc" }],
    });

    const entities = new Map<string, GameObjectEntry[]>();
    const unreadable = new Set<string>();
    for (const row of rows) {
        if (row.kind === "room") continue;
        const parsed = parseStoredGameObject(row.kind === "character" ? "character" : "object", { ...record(row.data), id: row.key });
        if (!parsed.success) {
            console.error(`project ${row.projectId} · ${row.kind} ${row.key} does not read: ${parsed.error}`);
            unreadable.add(`${row.projectId}/${row.key}`);
            continue;
        }
        entities.set(row.projectId, [...(entities.get(row.projectId) ?? []), parsed.entry]);
    }
    const names = new Map([...entities].map(([project, entries]) => [project, entityNames(entries)]));

    let drifted = 0;
    for (const row of rows) {
        if (row.kind !== "room") continue;
        const hotspots = record(row.data)?.hotspots;
        for (const hotspot of Array.isArray(hotspots) ? hotspots : []) {
            const h = record(hotspot);
            if (!isEntityTarget(h)) continue;
            const entity = record(h?.target)?.entity;
            if (typeof entity !== "string" || typeof h?.name !== "string") continue;
            const current = names.get(row.projectId)?.get(entity);
            if (h.name === current) continue;
            drifted++;
            const now =
                current !== undefined ? `"${current}"` : unreadable.has(`${row.projectId}/${entity}`) ? "unreadable (see above)" : `no character or object "${entity}"`;
            console.log(`project ${row.projectId} · room ${row.key} · hotspot ${String(h.id)}: stored "${h.name}", ${entity} is ${now}`);
        }
    }
    console.log(drifted === 0 ? "No entity hotspot's stored name differs from its entity's." : `${drifted} entity hotspot name(s) differ.`);
}

main()
    .catch((error) => {
        console.error(error);
        process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
