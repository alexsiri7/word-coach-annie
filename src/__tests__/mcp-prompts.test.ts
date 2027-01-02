import { describe, it, expect } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { prisma } from "@/lib/db";
import { ANNIE_HARD_RULE } from "@/lib/ai/annie-voice";

/** Fetches a prompt over the MCP protocol and returns the text of its first message. */
async function getPromptText(name: string, args: Record<string, string>): Promise<string> {
    const { createServer } = await import("../mcp/index");
    const server = createServer({ userId: null });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "1.0.0" });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    const { messages } = await client.getPrompt({ name, arguments: args });
    return (messages[0].content as { text: string }).text;
}

describe("scene prompts", () => {
    async function createScene(status: string, parentId?: string) {
        const project = await prisma.project.create({ data: { title: "P" } });
        const scene = await prisma.structureNode.create({
            data: { projectId: project.id, type: "SCENE", title: "S1", status, parentId },
        });
        return { project, scene };
    }

    it.each([
        ["OUTLINE", "outline-review", "# Outline Review"],
        ["DRAFT", "developmental-edit", "# Developmental Edit"],
        ["REVISED", "line-edit", "# Line Edit"],
        ["FINAL", "consistency-check", "# Consistency Check"],
    ])("review of a %s scene uses the %s skill", async (status, skill, heading) => {
        const { scene } = await createScene(status);

        const text = await getPromptText("review", { sceneId: scene.id });

        expect(text.startsWith(ANNIE_HARD_RULE)).toBe(true);
        expect(text).toContain(`Using skill: **${skill}**`);
        expect(text).toContain(`${heading}\n\n## When to Use`);
    });

    it("plan_beats describes the scene's status, chapter and word count", async () => {
        const { project, scene } = await createScene("DRAFT");
        const chapter = await prisma.structureNode.create({
            data: { projectId: project.id, type: "CHAPTER", title: "Chapter 4" },
        });
        await prisma.structureNode.update({ where: { id: scene.id }, data: { parentId: chapter.id } });
        await prisma.contentVersion.create({ data: { nodeId: scene.id, content: "<p>Draft</p>", wordCount: 1234 } });

        const text = await getPromptText("plan_beats", { sceneId: scene.id });

        expect(text.startsWith(ANNIE_HARD_RULE)).toBe(true);
        expect(text).toContain("Status: DRAFT");
        expect(text).toContain("Chapter: Chapter 4");
        expect(text).toContain("Word Count: 1234");
    });
});

describe("reviewer prompts", () => {
    it.each([
        ["review-editor", "Acquisitions Editor", "seasoned acquisitions editor"],
        ["review-fan", "Fan Reader", "avid fan of this genre"],
        ["review-author", "Peer Author", "published author in the same genre"],
        ["review-comedy", "Comedy Writer", "TV comedy writer"],
        ["review-actor", "Acting Coach", "You are an acting coach"],
    ])("%s asks for a %s review of the exported manuscript", async (name, mode, lens) => {
        const text = await getPromptText(name, { projectId: "project-123" });

        expect(text.startsWith(ANNIE_HARD_RULE)).toBe(true);
        expect(text).toContain("Project ID: project-123");
        expect(text).toContain("export_manuscript");
        expect(text).toContain(`## Review Mode: ${mode}`);
        expect(text).toContain(lens);
    });
});
