import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getLatestWordCounts } from "@/lib/latest-content";
import { assertActiveProjectLimit } from "@/lib/project-limit";
import { sanitizeInput } from "@/lib/sanitize-server";
import { NotFoundError, UserFacingError } from "@/lib/controllers/errors";
import { runSerializable } from "@/lib/controllers/serializable";
import { collectProjectFilePaths, purgeImageFiles } from "@/lib/location-images/files";

export class ProjectsController {
    static async listProjects(
        limit: number = 20,
        offset: number = 0,
        userId?: string | null,
        options?: { archived?: boolean }
    ) {
        const where = {
            ...(userId ? { userId } : {}),
            ...(options?.archived !== undefined
                ? { archivedAt: options.archived ? { not: null } : null }
                : {}),
        };
        const [projects, total] = await Promise.all([
            prisma.project.findMany({
                where,
                orderBy: { updatedAt: "desc" },
                skip: offset,
                take: limit,
                include: {
                    _count: {
                        select: { structureNodes: true, storyObjects: true },
                    },
                },
            }),
            prisma.project.count({ where }),
        ]);

        // Batch: get all scenes for all projects in one query
        const projectIds = projects.map((p) => p.id);
        const allScenes = await prisma.structureNode.findMany({
            where: { projectId: { in: projectIds }, type: "SCENE" },
            select: { id: true, projectId: true },
        });

        // Batch: get latest content version word counts for all scenes
        const latestWordCounts = await getLatestWordCounts(allScenes.map((s) => s.id));

        // Calculate word counts and scene counts per project
        const projectWordCounts = new Map<string, number>();
        const projectSceneCounts = new Map<string, number>();
        for (const scene of allScenes) {
            const current = projectWordCounts.get(scene.projectId) || 0;
            projectWordCounts.set(scene.projectId, current + (latestWordCounts.get(scene.id) || 0));
            projectSceneCounts.set(scene.projectId, (projectSceneCounts.get(scene.projectId) || 0) + 1);
        }

        const result = projects.map((project) => ({
            id: project.id,
            title: project.title,
            author: project.author,
            synopsis: project.synopsis,
            genre: project.genre,
            projectType: project.projectType,
            isSample: project.isSample,
            archivedAt: project.archivedAt,
            wordCount: projectWordCounts.get(project.id) || 0,
            nodeCount: project._count.structureNodes,
            sceneCount: projectSceneCounts.get(project.id) || 0,
            storyObjectCount: project._count.storyObjects,
            characterCount: project._count.storyObjects,
            createdAt: project.createdAt.toISOString(),
            updatedAt: project.updatedAt.toISOString(),
        }));

        return { projects: result, total };
    }

    static async getProject(projectId: string) {
        const project = await prisma.project.findUnique({
            where: { id: projectId },
            include: {
                _count: {
                    select: { structureNodes: true, storyObjects: true },
                },
            },
        });

        if (!project) throw new NotFoundError("Project not found");

        // Calculate word count from latest content versions of all scenes
        const scenes = await prisma.structureNode.findMany({
            where: { projectId, type: "SCENE" },
            select: { id: true },
        });

        const latestWordCounts = await getLatestWordCounts(scenes.map((s) => s.id));
        let wordCount = 0;
        for (const wc of latestWordCounts.values()) {
            wordCount += wc;
        }

        return {
            id: project.id,
            title: project.title,
            author: project.author,
            synopsis: project.synopsis,
            genre: project.genre,
            projectType: project.projectType,
            wordCount,
            nodeCount: project._count.structureNodes,
            sceneCount: scenes.length,
            storyObjectCount: project._count.storyObjects,
            characterCount: project._count.storyObjects,
            archivedAt: project.archivedAt?.toISOString() ?? null,
            createdAt: project.createdAt.toISOString(),
            updatedAt: project.updatedAt.toISOString(),
        };
    }

    static async createProject(params: {
        title: string;
        author?: string;
        synopsis?: string;
        genre?: string;
        projectType?: string;
        userId?: string | null;
    }) {
        const { title, author, synopsis, genre, projectType, userId } = params;

        if (!title || title.trim().length === 0) {
            throw new UserFacingError("Title is required");
        }

        const project = await prisma.$transaction(
            async (tx) => {
                await assertActiveProjectLimit(tx, userId);
                return tx.project.create({
                    data: {
                        title: sanitizeInput(title.trim()),
                        author: author ? sanitizeInput(author.trim()) : "",
                        synopsis: synopsis ? sanitizeInput(synopsis.trim()) : "",
                        genre: genre ? sanitizeInput(genre.trim()) : "",
                        projectType: projectType || "FICTION",
                        ...(userId && { userId }),
                    },
                });
            },
            { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
        );

        return {
            id: project.id,
            title: project.title,
            author: project.author,
            synopsis: project.synopsis,
            genre: project.genre,
            projectType: project.projectType,
            userId: project.userId,
            universeId: project.universeId,
            isSample: project.isSample,
            archivedAt: project.archivedAt?.toISOString() ?? null,
            createdAt: project.createdAt.toISOString(),
            updatedAt: project.updatedAt.toISOString(),
        };
    }

    static async updateProject(
        projectId: string,
        data: { title?: string; author?: string; synopsis?: string; genre?: string; universeId?: string | null; projectType?: string }
    ) {
        const project = await runSerializable("project update conflict", "This project changed at the same time; please try again", { projectId }, async (tx) => {
            const existing = await tx.project.findUnique({ where: { id: projectId } });
            if (!existing) throw new NotFoundError("Project not found");

            const updateData: Record<string, string> = {};
            if (data.title !== undefined) updateData.title = sanitizeInput(data.title.trim());
            if (data.author !== undefined) updateData.author = sanitizeInput(data.author.trim());
            if (data.synopsis !== undefined) updateData.synopsis = sanitizeInput(data.synopsis.trim());
            if (data.genre !== undefined) updateData.genre = sanitizeInput(data.genre.trim());
            if (data.projectType !== undefined) {
                if (existing.projectType === "GAME" && data.projectType !== "GAME" && (await tx.gameObject.count({ where: { projectId } })) > 0) {
                    throw new UserFacingError("A game project keeps its type while it has game objects");
                }
                updateData.projectType = data.projectType;
            }
            if (data.universeId !== undefined) (updateData as Record<string, unknown>).universeId = data.universeId;

            if (Object.keys(updateData).length === 0) {
                throw new UserFacingError("No fields to update");
            }

            return tx.project.update({
                where: { id: projectId },
                data: updateData,
            });
        });

        return {
            id: project.id,
            title: project.title,
            author: project.author,
            synopsis: project.synopsis,
            genre: project.genre,
            projectType: project.projectType,
            updatedAt: project.updatedAt.toISOString(),
        };
    }

    static async archiveProject(projectId: string) {
        const project = await prisma.project.findUnique({ where: { id: projectId } });
        if (!project) throw new NotFoundError("Project not found");
        if (project.archivedAt) throw new UserFacingError("Project is already archived");

        const updated = await prisma.project.update({
            where: { id: projectId },
            data: { archivedAt: new Date() },
        });

        return { status: "archived" as const, archivedAt: updated.archivedAt };
    }

    static async unarchiveProject(projectId: string, userId: string | null) {
        const project = await prisma.project.findUnique({ where: { id: projectId } });
        if (!project) throw new NotFoundError("Project not found");
        if (!project.archivedAt) throw new UserFacingError("Project is not archived");

        await prisma.$transaction(
            async (tx) => {
                await assertActiveProjectLimit(tx, userId);
                await tx.project.update({
                    where: { id: projectId },
                    data: { archivedAt: null },
                });
            },
            { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
        );

        return { status: "unarchived" as const };
    }

    static async deleteProject(projectId: string, confirmTitle?: string) {
        const project = await prisma.project.findUnique({ where: { id: projectId } });
        if (!project) throw new NotFoundError("Project not found");
        if (!project.archivedAt) {
            throw new UserFacingError("Project must be archived before it can be deleted");
        }
        if (confirmTitle !== project.title) {
            throw new UserFacingError("You must type the project title to confirm deletion");
        }

        const filePaths = await collectProjectFilePaths({ id: projectId });
        await prisma.project.delete({ where: { id: projectId } });
        await purgeImageFiles(filePaths);

        return { status: "deleted" as const };
    }

    static async getProjectSummary(projectId: string) {
        const project = await prisma.project.findUnique({
            where: { id: projectId },
        });
        if (!project) throw new NotFoundError("Project not found");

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
        const latestWordCounts = await getLatestWordCounts(sceneIds);
        let totalWordCount = 0;
        for (const wc of latestWordCounts.values()) {
            totalWordCount += wc;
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
}
