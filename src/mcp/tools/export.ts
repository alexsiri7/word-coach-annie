import { prisma } from "@/lib/db";
import { mcpCache } from "@/lib/cache";
import { htmlToMarkdown, type MarkdownOptions } from "@/lib/html-to-markdown";
import { buildOutlineTree, type OutlineNode } from "@/lib/outline-tree";
import { UserFacingError } from "@/lib/controllers/errors";

export async function exportManuscript(projectId: string, options: MarkdownOptions = {}): Promise<string> {
    const project = await prisma.project.findUnique({ where: { id: projectId } });
    if (!project) throw new UserFacingError("Project not found");

    const outline = await buildOutlineTree(projectId);

    const lines: string[] = [];
    lines.push(`# ${project.title}`);
    if (project.author) lines.push(`\n*by ${project.author}*`);
    if (project.genre) lines.push(`\n**Genre:** ${project.genre}`);
    if (project.synopsis) lines.push(`\n> ${project.synopsis}`);
    lines.push("\n---\n");

    let chapterNum = 0;

    function renderNode(node: OutlineNode) {
        if (node.type === "PART") {
            lines.push(`\n# ${node.title}\n`);
            for (const child of node.children) renderNode(child);
        } else if (node.type === "CHAPTER") {
            chapterNum++;
            lines.push(`\n## Chapter ${chapterNum}: ${node.title}\n`);
            for (const child of node.children) renderNode(child);
        } else if (node.type === "SCENE") {
            if (node.content) {
                const md = htmlToMarkdown(node.content, options);
                if (md) {
                    lines.push(md);
                    lines.push("\n\n---\n");
                }
            }
        }
    }

    for (const node of outline) renderNode(node);

    return lines.join("\n").replace(/\n{4,}/g, "\n\n\n");
}

export async function exportStoryBible(projectId: string): Promise<string> {
    const project = await prisma.project.findUnique({ where: { id: projectId } });
    if (!project) throw new UserFacingError("Project not found");

    const lines: string[] = [];
    lines.push(`# Story Bible: ${project.title}\n`);

    const storyObjects = await prisma.storyObject.findMany({
        where: { projectId },
        orderBy: [{ type: "asc" }, { name: "asc" }],
    });

    const grouped: Record<string, typeof storyObjects> = {};
    for (const obj of storyObjects) {
        if (!grouped[obj.type]) grouped[obj.type] = [];
        grouped[obj.type].push(obj);
    }

    const typeLabels: Record<string, string> = {
        CHARACTER: "Characters",
        LOCATION: "Locations",
        PLOTLINE: "Plotlines",
        WORLD_ELEMENT: "World Elements",
        NOTE: "Notes",
    };

    for (const [type, label] of Object.entries(typeLabels)) {
        const objects = grouped[type];
        if (!objects || objects.length === 0) continue;

        lines.push(`\n## ${label}\n`);
        for (const obj of objects) {
            lines.push(`### ${obj.name}\n`);
            if (obj.role) lines.push(`**Role:** ${obj.role}\n`);
            if (obj.tags) lines.push(`**Tags:** ${obj.tags}\n`);
            if (obj.description) lines.push(`${obj.description}\n`);
            if (obj.notes) lines.push(`*Notes:* ${obj.notes}\n`);
            lines.push("");
        }
    }

    const nodeIds = (await prisma.structureNode.findMany({
        where: { projectId },
        select: { id: true },
    })).map((n) => n.id);
    const objectIds = storyObjects.map((o) => o.id);

    const projectRelationships = await prisma.relationship.findMany({
        where: {
            OR: [
                { fromNodeId: { in: nodeIds } },
                { toNodeId: { in: nodeIds } },
                { fromObjectId: { in: objectIds } },
                { toObjectId: { in: objectIds } },
            ],
        },
        include: {
            fromNode: true,
            fromObject: true,
            toNode: true,
            toObject: true,
        },
    });

    if (projectRelationships.length > 0) {
        lines.push(`\n## Relationships\n`);
        for (const rel of projectRelationships) {
            const fromName = rel.fromNode?.title || rel.fromObject?.name || "?";
            const toName = rel.toNode?.title || rel.toObject?.name || "?";
            const label = rel.label ? ` (${rel.label})` : "";
            lines.push(
                `- ${fromName} **${rel.type.toLowerCase().replace(/_/g, " ")}** ${toName}${label}`
            );
        }
        lines.push("");
    }

    return lines.join("\n");
}

export { exportHashnode } from "@/lib/export/hashnode";

export async function getProjectSummary(projectId: string) {
    return mcpCache.getOrSet(
        `projectSummary:${projectId}`,
        () => _getProjectSummary(projectId),
    );
}

async function _getProjectSummary(projectId: string) {
    const project = await prisma.project.findUnique({
        where: { id: projectId },
    });
    if (!project) throw new UserFacingError("Project not found");

    const nodes = await prisma.structureNode.findMany({
        where: { projectId },
        select: { type: true, status: true, id: true },
    });

    const nodesByType: Record<string, number> = {};
    const scenesByStatus: Record<string, number> = {};

    for (const node of nodes) {
        nodesByType[node.type] = (nodesByType[node.type] || 0) + 1;
        if (node.type === "SCENE") {
            scenesByStatus[node.status] = (scenesByStatus[node.status] || 0) + 1;
        }
    }

    const storyObjects = await prisma.storyObject.groupBy({
        by: ["type"],
        where: { projectId },
        _count: true,
    });

    const objectsByType: Record<string, number> = {};
    for (const group of storyObjects) {
        objectsByType[group.type] = group._count;
    }

    const sceneIds = nodes.filter((n) => n.type === "SCENE").map((n) => n.id);
    let totalWordCount = 0;

    if (sceneIds.length > 0) {
        const allVersions = await prisma.contentVersion.findMany({
            where: { nodeId: { in: sceneIds } },
            orderBy: { createdAt: "desc" },
            select: { nodeId: true, wordCount: true },
        });

        // First match per nodeId is latest due to orderBy desc
        const seen = new Set<string>();
        for (const v of allVersions) {
            if (!seen.has(v.nodeId)) {
                seen.add(v.nodeId);
                totalWordCount += v.wordCount ?? 0;
            }
        }
    }

    const objectIdsForCount = await prisma.storyObject.findMany({
        where: { projectId },
        select: { id: true },
    });
    const nodeIds = nodes.map((n) => n.id);
    const objIds = objectIdsForCount.map((o) => o.id);

    const relationshipCount = await prisma.relationship.count({
        where: {
            OR: [
                { fromNodeId: { in: nodeIds } },
                { fromObjectId: { in: objIds } },
                { toNodeId: { in: nodeIds } },
                { toObjectId: { in: objIds } },
            ],
        },
    });

    return {
        project: {
            id: project.id,
            title: project.title,
            author: project.author,
            synopsis: project.synopsis,
            genre: project.genre,
        },
        structure: {
            nodesByType,
            scenesByStatus,
        },
        storyObjects: objectsByType,
        relationshipCount,
        totalWordCount,
        updatedAt: project.updatedAt.toISOString(),
    };
}

export async function exportUniverse(universeId: string): Promise<string> {
    const universe = await prisma.universe.findUnique({
        where: { id: universeId },
        include: {
            worldObjects: {
                include: {
                    timeline: {
                        orderBy: { orderIndex: 'asc' }
                    }
                },
                orderBy: [{ type: 'asc' }, { name: 'asc' }]
            }
        }
    });

    if (!universe) throw new UserFacingError("Universe not found");

    const lines: string[] = [];
    lines.push(`# Universe: ${universe.title}\n`);
    if (universe.description) lines.push(`> ${universe.description}\n`);
    lines.push("---\n");

    const grouped: Record<string, typeof universe.worldObjects> = {};
    for (const obj of universe.worldObjects) {
        if (!grouped[obj.type]) grouped[obj.type] = [];
        grouped[obj.type].push(obj);
    }

    const typeLabels: Record<string, string> = {
        CHARACTER: "Characters",
        LOCATION: "Locations",
        WORLD_ELEMENT: "World Elements",
    };

    for (const [type, label] of Object.entries(typeLabels)) {
        const objects = grouped[type];
        if (!objects || objects.length === 0) continue;

        lines.push(`\n## ${label}\n`);
        for (const obj of objects) {
            lines.push(`### ${obj.name}\n`);
            if (obj.description) lines.push(`${obj.description}\n`);
            if (obj.tags) lines.push(`**Tags:** ${obj.tags}\n`);
            if (obj.notes) lines.push(`*Notes:* ${obj.notes}\n`);

            if (obj.timeline.length > 0) {
                lines.push(`\n**Timeline (state history):**\n`);
                for (const entry of obj.timeline) {
                    lines.push(`- **${entry.label}**: ${entry.description}`);
                }
                lines.push("");
            }
            lines.push("---\n");
        }
    }

    return lines.join("\n");
}
