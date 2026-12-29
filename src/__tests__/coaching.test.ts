import { describe, it, expect, beforeEach } from "vitest";
import {
    getSceneFocus,
    getManuscriptContext,
    getConsistencyContext,
    getStoryBibleCrossReference,
} from "@/mcp/tools/coaching";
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

async function createTwoPartBook(
    projectId: string,
    scenesPerChapter: number,
    options: { prose?: boolean; status?: string } = {},
) {
    const orderedScenes: Awaited<ReturnType<typeof createNodeDirect>>[] = [];
    const orderedChapters: Awaited<ReturnType<typeof createNodeDirect>>[] = [];

    for (let partIdx = 0; partIdx < 2; partIdx++) {
        const part = await createNodeDirect({
            projectId,
            type: "PART",
            title: `Part ${partIdx + 1}`,
            orderIndex: partIdx,
        });
        for (let chIdx = 0; chIdx < 2; chIdx++) {
            const chapter = await createNodeDirect({
                projectId,
                type: "CHAPTER",
                title: `P${partIdx + 1} Chapter ${chIdx + 1}`,
                parentId: part.id,
                orderIndex: chIdx,
            });
            orderedChapters.push(chapter);
            for (let scIdx = 0; scIdx < scenesPerChapter; scIdx++) {
                const scene = await createNodeDirect({
                    projectId,
                    type: "SCENE",
                    title: `P${partIdx + 1} C${chIdx + 1} S${scIdx + 1}`,
                    parentId: chapter.id,
                    orderIndex: scIdx,
                    status: options.status ?? "DRAFT",
                });
                orderedScenes.push(scene);
            }
        }
    }

    if (options.prose) {
        await testPrisma.contentVersion.createMany({
            data: orderedScenes.map((s) => ({
                nodeId: s.id,
                content: `<p>${s.title}: ${"prose ".repeat(15)}</p>`,
                wordCount: 16,
            })),
        });
    }

    return { chapters: orderedChapters, scenes: orderedScenes };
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

    it("orders neighbours and timelineScenes in outline order across parts", async () => {
        const { scenes } = await createTwoPartBook(projectId, 2);
        // scenes: [P1C1S1, P1C1S2, P1C2S1, P1C2S2, P2C1S1, P2C1S2, P2C2S1, P2C2S2]
        const lastInPart1 = scenes[3];

        const result = await getSceneFocus(lastInPart1.id);

        expect(result.scene.prevScene).toEqual({ id: scenes[2].id, title: scenes[2].title });
        expect(result.scene.nextScene).toEqual({ id: scenes[4].id, title: scenes[4].title });
        expect(result.timelineScenes.map((s) => s.id)).toEqual(scenes.map((s) => s.id));
    });

    it("keeps hidden outline scenes out of neighbours and timeline across parts when excludeOutlineScenes is set", async () => {
        const { scenes } = await createTwoPartBook(projectId, 2);
        const hiddenScene = scenes[4]; // P2 C1 S1
        await testPrisma.structureNode.update({
            where: { id: hiddenScene.id },
            data: { status: "OUTLINE" },
        });

        const result = await getSceneFocus(scenes[3].id, { excludeOutlineScenes: true });

        expect(result.scene.prevScene).toEqual({ id: scenes[2].id, title: scenes[2].title });
        expect(result.scene.nextScene).toEqual({ id: scenes[5].id, title: scenes[5].title });
        expect(result.timelineScenes.map((s) => s.id)).toEqual(
            scenes.filter((s) => s.id !== hiddenScene.id).map((s) => s.id),
        );
    });
});

describe("getManuscriptContext", () => {
    let projectId: string;

    beforeEach(async () => {
        const project = await ProjectsController.createProject({ title: "Test Novel" });
        projectId = project.id;
    });

    it("lists chapters and scenes in outline order across two parts of two chapters each", async () => {
        const { chapters } = await createTwoPartBook(projectId, 2);

        const ctx = await getManuscriptContext(projectId);
        const headings = ctx.outlineWithContent
            .split("\n")
            .filter((line) => line.startsWith("Chapter: "));

        expect(headings).toEqual(chapters.map((ch) => `Chapter: ${ch.title}`));
    });

    it("includes top-level scenes with status, synopsis, and content previews when there are no chapters", async () => {
        const opening = await StructureController.createNode({
            projectId,
            type: "SCENE",
            title: "Opening",
            synopsis: "Opening hook",
            status: "DRAFT",
        });
        await StructureController.writeSceneContent(opening.id, "<p>Rain drummed on the tin roof.</p>");
        await StructureController.createNode({
            projectId,
            type: "SCENE",
            title: "Closing",
            status: "OUTLINE",
        });

        const ctx = await getManuscriptContext(projectId);

        expect(ctx.outlineWithContent).toContain("Scene: Opening [DRAFT] — Opening hook");
        expect(ctx.outlineWithContent).toContain("Content preview: Rain drummed on the tin roof.");
        expect(ctx.outlineWithContent).toContain("Scene: Closing [OUTLINE]");
        expect(ctx.outlineWithContent.indexOf("Opening")).toBeLessThan(
            ctx.outlineWithContent.indexOf("Closing"),
        );
    });

    it("includes scenes directly under a part alongside chapters in outline order", async () => {
        const part = await StructureController.createNode({ projectId, type: "PART", title: "Part 1" });
        const prologue = await StructureController.createNode({
            projectId,
            type: "SCENE",
            title: "Prologue",
            parentId: part.id,
            synopsis: "Before chapter one",
            status: "DRAFT",
        });
        await StructureController.writeSceneContent(prologue.id, "<p>Years earlier in the valley.</p>");

        const ch = await StructureController.createNode({
            projectId,
            type: "CHAPTER",
            title: "Chapter 1",
            parentId: part.id,
        });
        const chScene = await StructureController.createNode({
            projectId,
            type: "SCENE",
            title: "Chapter Scene",
            parentId: ch.id,
            status: "DRAFT",
        });
        await StructureController.writeSceneContent(chScene.id, "<p>Inside the chapter.</p>");

        const interlude = await StructureController.createNode({
            projectId,
            type: "SCENE",
            title: "Interlude",
            parentId: part.id,
            status: "REVISED",
        });
        await StructureController.writeSceneContent(interlude.id, "<p>Between chapters.</p>");

        const ctx = await getManuscriptContext(projectId);

        expect(ctx.outlineWithContent).toContain("Scene: Prologue [DRAFT] — Before chapter one");
        expect(ctx.outlineWithContent).toContain("Content preview: Years earlier in the valley.");
        expect(ctx.outlineWithContent).toContain("Chapter: Chapter 1");
        expect(ctx.outlineWithContent).toContain("Scene: Chapter Scene [DRAFT]");
        expect(ctx.outlineWithContent).toContain("Scene: Interlude [REVISED]");
        expect(ctx.outlineWithContent).toContain("Content preview: Between chapters.");

        const prologueIdx = ctx.outlineWithContent.indexOf("Prologue");
        const chapterIdx = ctx.outlineWithContent.indexOf("Chapter: Chapter 1");
        const chapterSceneIdx = ctx.outlineWithContent.indexOf("Chapter Scene");
        const interludeIdx = ctx.outlineWithContent.indexOf("Interlude");
        expect(prologueIdx).toBeLessThan(chapterIdx);
        expect(chapterIdx).toBeLessThan(chapterSceneIdx);
        expect(chapterSceneIdx).toBeLessThan(interludeIdx);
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

    it("lists scenes in outline order across parts and keeps the earliest 20", async () => {
        const { scenes } = await createTwoPartBook(projectId, 6, { prose: true });
        await testPrisma.storyObject.create({
            data: { projectId, type: "CHARACTER", name: "Alice" },
        });

        const ctx = await getConsistencyContext(projectId);
        expect(ctx.scenes.map((s) => s.id)).toEqual(scenes.slice(0, 20).map((s) => s.id));
    });
});

describe("getStoryBibleCrossReference", () => {
    let projectId: string;

    beforeEach(async () => {
        const project = await ProjectsController.createProject({ title: "Test Novel" });
        projectId = project.id;
    });

    it("lists scenes in outline order across parts and keeps the earliest 15", async () => {
        const { scenes } = await createTwoPartBook(projectId, 5, { prose: true });
        await testPrisma.storyObject.create({
            data: { projectId, type: "CHARACTER", name: "Alice" },
        });

        const ctx = await getStoryBibleCrossReference(projectId);
        expect(ctx.scenes.map((s) => s.id)).toEqual(scenes.slice(0, 15).map((s) => s.id));
    });
});
