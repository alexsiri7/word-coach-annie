import { describe, it, expect, beforeEach } from "vitest";
import { getSceneFocus, getConsistencyContext } from "@/mcp/tools/coaching";
import { ProjectsController } from "@/lib/controllers/projects";
import { StructureController } from "@/lib/controllers/structure";
import { UniversesController } from "@/lib/controllers/universes";
import { testPrisma } from "./setup";

function createNodeDirect(data: {
    projectId: string;
    type: string;
    title: string;
    parentId?: string;
    orderIndex?: number;
    status?: string;
}) {
    return testPrisma.structureNode.create({
        data: {
            projectId: data.projectId,
            type: data.type,
            title: data.title,
            parentId: data.parentId ?? null,
            orderIndex: data.orderIndex ?? 0,
            synopsis: "",
            status: data.status ?? "OUTLINE",
        },
    });
}

describe("getSceneFocus", () => {
    let projectId: string;

    beforeEach(async () => {
        const project = await ProjectsController.createProject({ title: "Test Novel" });
        projectId = project.id;
    });

    it("returns timelineScenes with id, title, status, and orderIndex", async () => {
        const ch = await createNodeDirect({ projectId, type: "CHAPTER", title: "Ch 1" });
        const s1 = await createNodeDirect({ projectId, type: "SCENE", title: "S1", parentId: ch.id, orderIndex: 0, status: "OUTLINE" });
        const s2 = await createNodeDirect({ projectId, type: "SCENE", title: "S2", parentId: ch.id, orderIndex: 1, status: "DRAFT" });

        const result = await getSceneFocus(s1.id);

        expect(result.timelineScenes).toBeDefined();
        expect(result.timelineScenes).toHaveLength(2);
        expect(result.timelineScenes[0]).toMatchObject({ id: s1.id, title: "S1", status: "OUTLINE", orderIndex: 0 });
        expect(result.timelineScenes[1]).toMatchObject({ id: s2.id, title: "S2", status: "DRAFT", orderIndex: 1 });
    });

    it("populates chapterTitle from parent node for each scene", async () => {
        const ch = await createNodeDirect({ projectId, type: "CHAPTER", title: "Chapter One" });
        const s1 = await createNodeDirect({ projectId, type: "SCENE", title: "S1", parentId: ch.id, orderIndex: 0 });

        const result = await getSceneFocus(s1.id);

        const scene = result.timelineScenes.find((s) => s.id === s1.id);
        expect(scene?.chapterTitle).toBe("Chapter One");
    });

    it("returns timelineScenes with single scene when no siblings", async () => {
        const s = await createNodeDirect({ projectId, type: "SCENE", title: "Lone Scene", orderIndex: 0 });
        const result = await getSceneFocus(s.id);
        expect(result.timelineScenes).toHaveLength(1);
        expect(result.timelineScenes[0].id).toBe(s.id);
    });

    it("throws for non-existent sceneId", async () => {
        await expect(getSceneFocus("nonexistent-id")).rejects.toThrow("Scene not found");
    });

    it("returns the scene's project, chapter, word count and neighbours", async () => {
        const ch = await createNodeDirect({ projectId, type: "CHAPTER", title: "Chapter 1" });
        const s1 = await createNodeDirect({ projectId, type: "SCENE", title: "Scene 1", parentId: ch.id, orderIndex: 0 });
        const s2 = await createNodeDirect({ projectId, type: "SCENE", title: "Scene 2", parentId: ch.id, orderIndex: 1 });
        const s3 = await createNodeDirect({ projectId, type: "SCENE", title: "Scene 3", parentId: ch.id, orderIndex: 2 });
        await testPrisma.contentVersion.create({
            data: { nodeId: s2.id, content: "Hello world foo bar", wordCount: 4 },
        });

        const { scene } = await getSceneFocus(s2.id);

        expect(scene).toMatchObject({
            title: "Scene 2",
            projectTitle: "Test Novel",
            chapterTitle: "Chapter 1",
            wordCount: 4,
            prevScene: { id: s1.id, title: "Scene 1" },
            nextScene: { id: s3.id, title: "Scene 3" },
        });
    });

    it("returns no chapter and a zero word count for an empty root-level scene", async () => {
        const s = await createNodeDirect({ projectId, type: "SCENE", title: "Standalone" });
        const { scene } = await getSceneFocus(s.id);
        expect(scene.chapterTitle).toBeNull();
        expect(scene.wordCount).toBe(0);
    });

    it("loads project and universe elements linked from either end", async () => {
        const s = await createNodeDirect({ projectId, type: "SCENE", title: "S1" });
        const universe = await UniversesController.createUniverse({ title: "Test Universe" });
        await UniversesController.linkProjectToUniverse(projectId, universe.id);
        const worldHero = await UniversesController.createWorldObject({
            universeId: universe.id, type: "CHARACTER", name: "Universe Hero",
        });
        const projectHero = await testPrisma.storyObject.create({
            data: { projectId, type: "CHARACTER", name: "Project Hero" },
        });
        await testPrisma.relationship.create({
            data: { type: "APPEARS_IN", fromWorldObjectId: worldHero.id, toNodeId: s.id },
        });
        await testPrisma.relationship.create({
            data: { type: "RELATED_TO", fromNodeId: s.id, toObjectId: projectHero.id },
        });

        const { relatedElements } = await getSceneFocus(s.id);

        expect(relatedElements.map((e) => [e.name, e.source]).sort()).toEqual([
            ["Project Hero", "project"],
            ["Universe Hero", "universe"],
        ]);
    });

    it("returns the scene's annotations newest first", async () => {
        const s = await createNodeDirect({ projectId, type: "SCENE", title: "S1" });
        await testPrisma.annotation.create({
            data: { nodeId: s.id, content: "First note", range: "0:5", createdAt: new Date("2026-01-01") },
        });
        await testPrisma.annotation.create({
            data: { nodeId: s.id, content: "Second note", range: "10:15", resolved: true, createdAt: new Date("2026-01-02") },
        });

        const { annotations } = await getSceneFocus(s.id);

        expect(annotations.map((a) => [a.content, a.resolved])).toEqual([["Second note", true], ["First note", false]]);
    });
});

describe("getConsistencyContext", () => {
    let projectId: string;

    beforeEach(async () => {
        const project = await ProjectsController.createProject({ title: "Test Novel" });
        projectId = project.id;
    });

    it("returns latest content version for each scene", async () => {
        const ch = await StructureController.createNode({ projectId, type: "CHAPTER", title: "Ch" });
        const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S1", parentId: ch.id });

        // Write two versions — the latest should be returned
        await StructureController.writeSceneContent(scene.id,
            "<p>Old content that is long enough to pass the fifty character minimum threshold for inclusion in results</p>");
        await StructureController.writeSceneContent(scene.id,
            "<p>New content that is long enough to pass the fifty character minimum threshold for inclusion in results</p>");

        // Need at least one character for getConsistencyContext to return scenes
        await testPrisma.storyObject.create({
            data: { projectId, type: "CHARACTER", name: "Alice" }
        });

        const ctx = await getConsistencyContext(projectId);
        expect(ctx.scenes.length).toBeGreaterThan(0);
        expect(ctx.scenes[0].content).toContain("New content");
        expect(ctx.scenes[0].content).not.toContain("Old content");
    });

    it("excludes scenes with content shorter than 50 chars", async () => {
        const ch = await StructureController.createNode({ projectId, type: "CHAPTER", title: "Ch" });
        const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S1", parentId: ch.id });
        await StructureController.writeSceneContent(scene.id, "<p>Short</p>");

        await testPrisma.storyObject.create({
            data: { projectId, type: "CHARACTER", name: "Alice" }
        });

        const ctx = await getConsistencyContext(projectId);
        expect(ctx.scenes).toHaveLength(0);
    });

    it("holds only the focus scene when one is given", async () => {
        const ch = await StructureController.createNode({ projectId, type: "CHAPTER", title: "Ch" });
        const other = await StructureController.createNode({ projectId, type: "SCENE", title: "Other", parentId: ch.id });
        const focus = await StructureController.createNode({ projectId, type: "SCENE", title: "Focus", parentId: ch.id });
        for (const scene of [other, focus]) {
            await StructureController.writeSceneContent(scene.id,
                "<p>Content that is long enough to pass the fifty character minimum threshold for inclusion in results</p>");
        }
        await testPrisma.storyObject.create({
            data: { projectId, type: "CHARACTER", name: "Alice" }
        });

        const ctx = await getConsistencyContext(projectId, focus.id);
        expect(ctx.scenes.map((s) => s.id)).toEqual([focus.id]);
    });

    it("returns empty when no characters exist", async () => {
        const ctx = await getConsistencyContext(projectId);
        expect(ctx.characters).toHaveLength(0);
        expect(ctx.scenes).toHaveLength(0);
    });
});
