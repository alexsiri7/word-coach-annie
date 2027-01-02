import { describe, it, expect } from "vitest";
import { getConsistencyContext, getStoryBibleCrossReference, getVoiceContext } from "@/mcp/tools/coaching";
import { testPrisma } from "./setup";

function createProject(title: string) {
    return testPrisma.project.create({ data: { title } });
}

async function createScene(projectId: string, title: string, text: string, orderIndex = 0) {
    const scene = await testPrisma.structureNode.create({
        data: { projectId, type: "SCENE", title, orderIndex },
    });
    await testPrisma.contentVersion.create({ data: { nodeId: scene.id, content: `<p>${text}</p>` } });
    return scene;
}

describe("coaching context for a scene from another project", () => {
    async function setup() {
        const projectA = await createProject("A");
        await testPrisma.storyObject.create({ data: { projectId: projectA.id, type: "CHARACTER", name: "Hero" } });
        const projectB = await createProject("B");
        const sceneB = await createScene(projectB.id, "B scene", `Foreign secret ${"x".repeat(60)}`);
        return { projectA, sceneB };
    }

    it.each([
        ["getConsistencyContext", getConsistencyContext],
        ["getStoryBibleCrossReference", getStoryBibleCrossReference],
    ])("%s returns no scenes and none of the foreign text", async (_name, getContext) => {
        const { projectA, sceneB } = await setup();

        const result = await getContext(projectA.id, sceneB.id);

        expect(result.scenes).toEqual([]);
        expect(JSON.stringify(result)).not.toContain("Foreign secret");
    });

    it("getVoiceContext refuses the scene", async () => {
        const { projectA, sceneB } = await setup();

        await expect(getVoiceContext(projectA.id, sceneB.id)).rejects.toThrow("Scene not found in this project");
    });
});

describe("coaching context limits, tags and links", () => {
    async function setup() {
        const project = await createProject("P");
        const longScene = await createScene(project.id, "Long", "s".repeat(5000), 0);
        await createScene(project.id, "Short", "Too short.", 1);
        const character = await testPrisma.storyObject.create({
            data: {
                projectId: project.id,
                type: "CHARACTER",
                name: "Hero",
                description: "d".repeat(1000),
                notes: "n".repeat(1000),
                tags: "brave, tall",
            },
        });
        await testPrisma.relationship.create({
            data: { type: "APPEARS_IN", fromObjectId: character.id, toNodeId: longScene.id },
        });
        return { project, longScene, character };
    }

    it("cross-reference cuts long text, splits tags and links scenes and characters both ways", async () => {
        const { project, longScene, character } = await setup();

        const { storyObjects, scenes } = await getStoryBibleCrossReference(project.id);

        expect(scenes).toEqual([
            { id: longScene.id, title: "Long", content: "s".repeat(2000), linkedObjectIds: [character.id] },
        ]);
        expect(storyObjects).toMatchObject([{
            id: character.id,
            description: "d".repeat(600),
            notes: "n".repeat(400),
            tags: ["brave", "tall"],
            linkedSceneIds: [longScene.id],
        }]);
    });

    it("voice context returns only the linked character, with cut text", async () => {
        const { project, longScene, character } = await setup();
        await testPrisma.storyObject.create({ data: { projectId: project.id, type: "CHARACTER", name: "Unlinked" } });

        const { characters, sceneText } = await getVoiceContext(project.id, longScene.id);

        expect(characters).toMatchObject([{ id: character.id, description: "d".repeat(400), notes: "n".repeat(200) }]);
        expect(characters).toHaveLength(1);
        expect(sceneText).toBe("s".repeat(1500));
    });

    it("cross-reference of an empty project returns no story objects or scenes", async () => {
        const project = await createProject("Empty");

        const result = await getStoryBibleCrossReference(project.id);

        expect(result.storyObjects).toEqual([]);
        expect(result.scenes).toEqual([]);
    });
});
