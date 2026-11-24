import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { assertActiveProjectLimit } from "@/lib/project-limit";
import { sanitizeInput } from "@/lib/sanitize-server";
import { UserFacingError } from "@/lib/controllers/errors";
import { runSerializable } from "@/lib/controllers/serializable";

export class ProjectsController {
    static async listProjects(limit: number = 20, offset: number = 0, userId?: string | null) {
        const where = userId ? { userId } : {};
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
        const sceneIds = allScenes.map((s) => s.id);
        const allVersions = sceneIds.length > 0
            ? await prisma.contentVersion.findMany({
                where: { nodeId: { in: sceneIds } },
                orderBy: { createdAt: "desc" },
                select: { nodeId: true, wordCount: true },
            })
            : [];

        // Build map: nodeId -> latest wordCount (first per nodeId due to orderBy desc)
        const latestWordCounts = new Map<string, number>();
        for (const v of allVersions) {
            if (!latestWordCounts.has(v.nodeId)) {
                latestWordCounts.set(v.nodeId, v.wordCount ?? 0);
            }
        }

        // Calculate word counts per project
        const projectWordCounts = new Map<string, number>();
        for (const scene of allScenes) {
            const current = projectWordCounts.get(scene.projectId) || 0;
            projectWordCounts.set(scene.projectId, current + (latestWordCounts.get(scene.id) || 0));
        }

        const result = projects.map((project) => ({
            id: project.id,
            title: project.title,
            author: project.author,
            synopsis: project.synopsis,
            genre: project.genre,
            projectType: project.projectType,
            wordCount: projectWordCounts.get(project.id) || 0,
            nodeCount: project._count.structureNodes,
            storyObjectCount: project._count.storyObjects,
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

        if (!project) throw new UserFacingError("Project not found");

        // Calculate word count from latest content versions of all scenes
        const scenes = await prisma.structureNode.findMany({
            where: { projectId, type: "SCENE" },
            select: { id: true },
        });

        let wordCount = 0;
        if (scenes.length > 0) {
            const sceneIds = scenes.map((s) => s.id);
            const versions = await prisma.contentVersion.findMany({
                where: { nodeId: { in: sceneIds } },
                orderBy: { createdAt: "desc" },
                select: { nodeId: true, wordCount: true },
            });

            const latestWordCounts = new Map<string, number>();
            for (const v of versions) {
                if (!latestWordCounts.has(v.nodeId)) {
                    latestWordCounts.set(v.nodeId, v.wordCount ?? 0);
                }
            }

            for (const wc of latestWordCounts.values()) {
                wordCount += wc;
            }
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
                        title: title.trim(),
                        ...(author && { author: author.trim() }),
                        ...(synopsis && { synopsis: synopsis.trim() }),
                        ...(genre && { genre: genre.trim() }),
                        ...(projectType && { projectType }),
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
            createdAt: project.createdAt.toISOString(),
        };
    }

    static async updateProject(
        projectId: string,
        data: { title?: string; author?: string; synopsis?: string; genre?: string; universeId?: string | null; projectType?: string }
    ) {
        const project = await runSerializable("project update conflict", "This project changed at the same time; please try again", { projectId }, async (tx) => {
            const existing = await tx.project.findUnique({ where: { id: projectId } });
            if (!existing) throw new UserFacingError("Project not found");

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
}
