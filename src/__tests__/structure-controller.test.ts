import { describe, it, expect, beforeEach } from "vitest";
import { prisma } from "@/lib/db";
import { InputTooLargeError, MAX_SCENE_CONTENT_LENGTH, StructureController } from "@/lib/controllers/structure";
import { parseSceneContent, serializeSceneContent } from "@/lib/scene-document";
import { ProjectsController } from "@/lib/controllers/projects";
import { deleteBeat, insertBeat, readSceneContent } from "@/mcp/tools/structure";
import { computeContentHash, StaleWriteError } from "@/mcp/content-hash";

describe("StructureController", () => {
    describe("parseSceneContent", () => {
        it("parses plain content with no beats", () => {
            const blocks = parseSceneContent("<p>Hello world</p>");
            expect(blocks).toHaveLength(1);
            expect(blocks[0]).toEqual({ type: "CONTENT", content: "<p>Hello world</p>" });
        });

        it("parses content with beats", () => {
            const content = "<p>Before</p><!-- beat: Action beat --><p>After</p>";
            const blocks = parseSceneContent(content);
            expect(blocks).toHaveLength(3);
            expect(blocks[0]).toEqual({ type: "CONTENT", content: "<p>Before</p>" });
            expect(blocks[1]).toEqual({ type: "BEAT", content: "Action beat" });
            expect(blocks[2]).toEqual({ type: "CONTENT", content: "<p>After</p>" });
        });

        it("parses multiple beats", () => {
            const content = "<!-- beat: Beat 1 -->text<!-- beat: Beat 2 -->";
            const blocks = parseSceneContent(content);
            expect(blocks).toHaveLength(3);
            expect(blocks[0].type).toBe("BEAT");
            expect(blocks[1].type).toBe("CONTENT");
            expect(blocks[2].type).toBe("BEAT");
        });

        it("handles empty content", () => {
            const blocks = parseSceneContent("");
            expect(blocks).toHaveLength(0);
        });
    });

    describe("serializeSceneContent", () => {
        it("serializes blocks back to string", () => {
            const blocks = [
                { type: "CONTENT" as const, content: "<p>Hello</p>" },
                { type: "BEAT" as const, content: "Action beat" },
                { type: "CONTENT" as const, content: "<p>World</p>" }
            ];
            const result = serializeSceneContent(blocks);
            expect(result).toBe("<p>Hello</p><!-- beat: Action beat --><p>World</p>");
        });

        it("roundtrips with parseSceneContent", () => {
            const original = "<p>Before</p><!-- beat: Action --><p>After</p>";
            const blocks = parseSceneContent(original);
            const serialized = serializeSceneContent(blocks);
            expect(serialized).toBe(original);
        });
    });

    describe("controller methods with database", () => {
        let projectId: string;

        beforeEach(async () => {
            const project = await ProjectsController.createProject({ title: "Test" });
            projectId = project.id;
        });

        describe("createNode", () => {
            it("creates a chapter with correct orderIndex", async () => {
                const ch1 = await StructureController.createNode({ projectId, type: "CHAPTER", title: "Ch 1" });
                const ch2 = await StructureController.createNode({ projectId, type: "CHAPTER", title: "Ch 2" });
                expect(ch1.orderIndex).toBe(0);
                expect(ch2.orderIndex).toBe(1);
            });

            it("inserts node at specific position", async () => {
                const _ch1 = await StructureController.createNode({ projectId, type: "CHAPTER", title: "Ch 1" });
                const _ch3 = await StructureController.createNode({ projectId, type: "CHAPTER", title: "Ch 3" });
                const ch2 = await StructureController.createNode({
                    projectId, type: "CHAPTER", title: "Ch 2", insertAfterIndex: 0
                });
                expect(ch2.orderIndex).toBe(1);

                const outline = await StructureController.getOutline(projectId);
                expect(outline[0].title).toBe("Ch 1");
                expect(outline[1].title).toBe("Ch 2");
                expect(outline[2].title).toBe("Ch 3");
            });

            it("creates scene with initial empty content version", async () => {
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S1" });
                const content = await StructureController.readSceneContent(scene.id);
                expect(content.content).toBe("");
                expect(content.wordCount).toBe(0);
            });

            it("throws for invalid type", async () => {
                await expect(
                    StructureController.createNode({ projectId, type: "INVALID", title: "X" })
                ).rejects.toThrow("type must be one of");
            });

            it("throws for invalid status", async () => {
                await expect(
                    StructureController.createNode({ projectId, type: "SCENE", title: "X", status: "BAD" })
                ).rejects.toThrow("status must be one of");
            });

            it("throws for non-existent project", async () => {
                await expect(
                    StructureController.createNode({ projectId: "bad", type: "SCENE", title: "X" })
                ).rejects.toThrow("Project not found");
            });

            it("throws for non-existent parent", async () => {
                await expect(
                    StructureController.createNode({ projectId, type: "SCENE", title: "X", parentId: "bad" })
                ).rejects.toThrow("Parent node not found");
            });
        });

        describe("updateNode", () => {
            it("updates title and status", async () => {
                const node = await StructureController.createNode({ projectId, type: "SCENE", title: "S1" });
                const updated = await StructureController.updateNode(node.id, {
                    title: "Updated", status: "DRAFT"
                });
                expect(updated.title).toBe("Updated");
                expect(updated.status).toBe("DRAFT");
            });

            it("throws for self-referencing parent", async () => {
                const node = await StructureController.createNode({ projectId, type: "CHAPTER", title: "Ch" });
                await expect(
                    StructureController.updateNode(node.id, { parentId: node.id })
                ).rejects.toThrow("cannot be its own parent");
            });

            it("throws when re-parenting a chapter under its own scene", async () => {
                const ch = await StructureController.createNode({ projectId, type: "CHAPTER", title: "Ch" });
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S", parentId: ch.id });
                await expect(
                    StructureController.updateNode(ch.id, { parentId: scene.id })
                ).rejects.toThrow("Cannot move a node into its own descendant");

                const outline = await StructureController.getOutline(projectId);
                expect(outline.map((n) => n.id)).toEqual([ch.id]);
                expect(outline[0].children.map((n) => n.id)).toEqual([scene.id]);
            });

            it("throws when re-parenting a part under its own scene", async () => {
                const part = await StructureController.createNode({ projectId, type: "PART", title: "P" });
                const ch = await StructureController.createNode({ projectId, type: "CHAPTER", title: "Ch", parentId: part.id });
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S", parentId: ch.id });
                await expect(
                    StructureController.updateNode(part.id, { parentId: scene.id })
                ).rejects.toThrow("Cannot move a node into its own descendant");
            });

            it("lets only one of two concurrent cross re-parents through", async () => {
                const a = await StructureController.createNode({ projectId, type: "CHAPTER", title: "A" });
                const b = await StructureController.createNode({ projectId, type: "CHAPTER", title: "B" });
                const results = await Promise.allSettled([
                    StructureController.updateNode(a.id, { parentId: b.id }),
                    StructureController.updateNode(b.id, { parentId: a.id }),
                ]);
                expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);

                const outline = await StructureController.getOutline(projectId);
                expect(outline).toHaveLength(1);
            });

            it("bounds orderIndex to 0..10,000", async () => {
                const node = await StructureController.createNode({ projectId, type: "CHAPTER", title: "Ch" });
                await expect(StructureController.updateNode(node.id, { orderIndex: -1 })).rejects.toThrow("orderIndex");
                await expect(StructureController.updateNode(node.id, { orderIndex: 10_001 })).rejects.toThrow("orderIndex");
                await expect(StructureController.updateNode(node.id, { orderIndex: 1.5 })).rejects.toThrow("orderIndex");
                const atMax = await StructureController.updateNode(node.id, { orderIndex: 10_000 });
                expect(atMax.orderIndex).toBe(10_000);
            });

            it("throws for non-existent node", async () => {
                await expect(
                    StructureController.updateNode("bad", { title: "X" })
                ).rejects.toThrow("Node not found");
            });

            it("throws for no fields", async () => {
                const node = await StructureController.createNode({ projectId, type: "CHAPTER", title: "Ch" });
                await expect(
                    StructureController.updateNode(node.id, {})
                ).rejects.toThrow("No fields to update");
            });

            it("throws for invalid status", async () => {
                const node = await StructureController.createNode({ projectId, type: "CHAPTER", title: "Ch" });
                await expect(
                    StructureController.updateNode(node.id, { status: "INVALID" })
                ).rejects.toThrow("status must be one of");
            });
        });

        describe("moveNode", () => {
            async function createChapters(titles: string[]) {
                const chapters = [];
                for (const title of titles) {
                    chapters.push(await StructureController.createNode({ projectId, type: "CHAPTER", title }));
                }
                return chapters;
            }

            const order = (nodes: { title: string; orderIndex: number }[]) => nodes.map((n) => [n.title, n.orderIndex]);

            it.each([
                ["omitted", undefined],
                ["null for a top-level node", null],
            ])("reorders siblings when the new parent is %s", async (_case, newParentId) => {
                const [a] = await createChapters(["A", "B", "C"]);
                await StructureController.moveNode(a.id, { newParentId, newIndex: 1 });

                expect(order(await StructureController.getOutline(projectId))).toEqual([["B", 0], ["A", 1], ["C", 2]]);
            });

            it("closes the gap in the old parent and inserts into the new one", async () => {
                const [a, b] = await createChapters(["A", "B", "C"]);
                for (const title of ["S1", "S2"]) {
                    await StructureController.createNode({ projectId, type: "SCENE", title, parentId: b.id });
                }
                await StructureController.moveNode(a.id, { newParentId: b.id, newIndex: 1 });

                const outline = await StructureController.getOutline(projectId);
                expect(order(outline)).toEqual([["B", 0], ["C", 1]]);
                expect(order(outline[0].children)).toEqual([["S1", 0], ["A", 1], ["S2", 2]]);
            });

            it("keeps a nested node under its parent when the new parent is omitted", async () => {
                const [a] = await createChapters(["A"]);
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S1", parentId: a.id });
                await StructureController.createNode({ projectId, type: "SCENE", title: "S2", parentId: a.id });
                await StructureController.moveNode(scene.id, { newIndex: 1 });

                const outline = await StructureController.getOutline(projectId);
                expect(order(outline)).toEqual([["A", 0]]);
                expect(order(outline[0].children)).toEqual([["S2", 0], ["S1", 1]]);
            });

            it("moves a nested node to the top level", async () => {
                const [a] = await createChapters(["A", "B"]);
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S", parentId: a.id });
                await StructureController.moveNode(scene.id, { newParentId: null, newIndex: 0 });

                expect(order(await StructureController.getOutline(projectId))).toEqual([["S", 0], ["A", 1], ["B", 2]]);
            });

            it("throws for non-existent node", async () => {
                await expect(StructureController.moveNode("bad", { newIndex: 0 })).rejects.toThrow("Node not found");
            });
        });

        // Locking the project is what advances its updatedAt.
        it.each([
            ["moveNode within the same parent", (id: string) => StructureController.moveNode(id, { newIndex: 0 })],
            ["deleteNode", (id: string) => StructureController.deleteNode(id)],
        ])("%s locks the project", async (_case, change) => {
            const node = await StructureController.createNode({ projectId, type: "CHAPTER", title: "Ch" });
            const before = new Date("2020-01-01T00:00:00Z");
            await prisma.project.update({ where: { id: projectId }, data: { updatedAt: before } });

            await change(node.id);

            const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId } });
            expect(project.updatedAt.getTime()).toBeGreaterThan(before.getTime());
        });

        describe("deleteNode", () => {
            it("deletes node and reindexes siblings", async () => {
                const _ch1 = await StructureController.createNode({ projectId, type: "CHAPTER", title: "Ch 1" });
                const ch2 = await StructureController.createNode({ projectId, type: "CHAPTER", title: "Ch 2" });
                const _ch3 = await StructureController.createNode({ projectId, type: "CHAPTER", title: "Ch 3" });

                await StructureController.deleteNode(ch2.id);

                const outline = await StructureController.getOutline(projectId);
                expect(outline).toHaveLength(2);
                expect(outline[0].title).toBe("Ch 1");
                expect(outline[0].orderIndex).toBe(0);
                expect(outline[1].title).toBe("Ch 3");
                expect(outline[1].orderIndex).toBe(1);
            });

            it("throws for non-existent node", async () => {
                await expect(StructureController.deleteNode("bad")).rejects.toThrow("Node not found");
            });
        });

        describe("writeSceneContent", () => {
            it("writes content and calculates word count", async () => {
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S1" });
                const result = await StructureController.writeSceneContent(scene.id, "Hello world foo");
                expect(result.wordCount).toBe(3);
            });

            it("excludes beats from word count", async () => {
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S1" });
                const result = await StructureController.writeSceneContent(
                    scene.id,
                    "Hello world <!-- beat: This beat text is not counted --> more text here"
                );
                expect(result.wordCount).toBe(5); // "Hello world" + "more text here"
            });

            it("throws for non-SCENE node", async () => {
                const chapter = await StructureController.createNode({ projectId, type: "CHAPTER", title: "Ch" });
                await expect(
                    StructureController.writeSceneContent(chapter.id, "content")
                ).rejects.toThrow("Content can only be written to SCENE nodes");
            });

            it("does not deadlock against concurrent updateNode calls on the same scene", async () => {
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S" });
                const results = await Promise.allSettled(Array.from({ length: 20 }, (_, i) =>
                    i % 2
                        ? StructureController.writeSceneContent(scene.id, `<p>Draft ${i}</p>`)
                        : StructureController.updateNode(scene.id, { title: `Title ${i}` })
                ));
                expect(results.filter((r) => r.status === "rejected")).toEqual([]);
            });

            it("throws for malformed beat content", async () => {
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S1" });
                await expect(
                    StructureController.writeSceneContent(scene.id, "<!-- beat: unclosed beat")
                ).rejects.toThrow("Malformed scene content");
            });
        });

        describe("readSceneContent", () => {
            it("reads content with blocks and annotations", async () => {
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S1" });
                await StructureController.writeSceneContent(scene.id, "<p>Hello</p><!-- beat: Action --><p>World</p>");
                await StructureController.addAnnotation(scene.id, "Fix this");

                const result = await StructureController.readSceneContent(scene.id);
                expect(result.blocks).toHaveLength(3);
                expect(result.annotations).toHaveLength(1);
                expect(result.annotations[0].content).toBe("Fix this");
            });

            it("throws for non-existent node", async () => {
                await expect(StructureController.readSceneContent("bad")).rejects.toThrow("Node not found");
            });
        });

        describe("getSceneVersions", () => {
            it("returns version history", async () => {
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S1" });
                await StructureController.writeSceneContent(scene.id, "V1");
                await StructureController.writeSceneContent(scene.id, "V2");

                const result = await StructureController.getSceneVersions(scene.id);
                expect(result.versions.length).toBeGreaterThanOrEqual(2);
                expect(result.title).toBe("S1");
            });

            it("throws for non-existent node", async () => {
                await expect(StructureController.getSceneVersions("bad")).rejects.toThrow("Node not found");
            });
        });

        describe("restoreSceneVersion", () => {
            it("restores a previous version", async () => {
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S1" });
                await StructureController.writeSceneContent(scene.id, "Original content");
                const versions = await StructureController.getSceneVersions(scene.id);
                const originalId = versions.versions[0].id;

                await StructureController.writeSceneContent(scene.id, "Changed content");
                const result = await StructureController.restoreSceneVersion(scene.id, originalId);
                expect(result.restoredFromVersionId).toBe(originalId);
                expect(result.content).toBe("Original content");
                expect(result.contentHash).toBe(computeContentHash("Original content"));

                const content = await StructureController.readSceneContent(scene.id);
                expect(content.content).toBe("Original content");
            });

            it("sanitizes a version stored before writes were sanitized", async () => {
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S1" });
                const legacy = await prisma.contentVersion.create({
                    data: { nodeId: scene.id, content: "<p>Old</p><script>alert(1); one two</script>", wordCount: 4 },
                });

                const result = await StructureController.restoreSceneVersion(scene.id, legacy.id);
                expect(result.content).toBe("<p>Old</p>");
                expect(result.contentHash).toBe(computeContentHash("<p>Old</p>"));
                expect(result.wordCount).toBe(1);
                const content = await StructureController.readSceneContent(scene.id);
                expect(content.content).toBe("<p>Old</p>");
            });

            it("throws for non-existent version", async () => {
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S1" });
                await expect(
                    StructureController.restoreSceneVersion(scene.id, "bad-version")
                ).rejects.toThrow("Version not found");
            });

            it("does not deadlock against concurrent updateNode calls on the same scene", async () => {
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S" });
                await StructureController.writeSceneContent(scene.id, "<p>Original</p>");
                const versionId = (await StructureController.getSceneVersions(scene.id)).versions[0].id;
                const results = await Promise.allSettled(Array.from({ length: 20 }, (_, i) =>
                    i % 2
                        ? StructureController.restoreSceneVersion(scene.id, versionId)
                        : StructureController.updateNode(scene.id, { title: `Title ${i}` })
                ));
                expect(results.filter((r) => r.status === "rejected")).toEqual([]);
            });
        });

        describe("annotations", () => {
            it("adds annotation with range and selectedText", async () => {
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S1" });
                const ann = await StructureController.addAnnotation(
                    scene.id, "Note", JSON.stringify({ from: 0, to: 5 }), "Hello"
                );
                expect(ann.content).toBe("Note");
                expect(ann.selectedText).toBe("Hello");
            });

            it("throws for empty annotation content", async () => {
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S1" });
                await expect(
                    StructureController.addAnnotation(scene.id, "")
                ).rejects.toThrow("Content is required");
            });

            it("resolves and unresolves annotations", async () => {
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S1" });
                const ann = await StructureController.addAnnotation(scene.id, "Note");

                const resolved = await StructureController.resolveAnnotation(ann.id, true);
                expect(resolved.resolved).toBe(true);

                const unresolved = await StructureController.resolveAnnotation(ann.id, false);
                expect(unresolved.resolved).toBe(false);
            });

            it("getOpenAnnotations filters by project", async () => {
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S1" });
                await StructureController.addAnnotation(scene.id, "Open note");

                const p2 = await ProjectsController.createProject({ title: "Other" });
                const s2 = await StructureController.createNode({ projectId: p2.id, type: "SCENE", title: "S2" });
                await StructureController.addAnnotation(s2.id, "Other note");

                const open = await StructureController.getOpenAnnotations(projectId);
                expect(open).toHaveLength(1);
                expect(open[0].content).toBe("Open note");

                const all = await StructureController.getOpenAnnotations();
                expect(all).toHaveLength(2);
            });

            it("getOpenAnnotations drops OUTLINE-scene annotations when excludeOutlineScenes is set", async () => {
                const hidden = await StructureController.createNode({ projectId, type: "SCENE", title: "Hidden", status: "OUTLINE" });
                const drafted = await StructureController.createNode({ projectId, type: "SCENE", title: "Drafted", status: "DRAFT" });
                await StructureController.addAnnotation(hidden.id, "Hidden note");
                await StructureController.addAnnotation(drafted.id, "Visible note");

                const forReader = await StructureController.getOpenAnnotations(projectId, undefined, { excludeOutlineScenes: true });
                expect(forReader.map((a) => a.content)).toEqual(["Visible note"]);

                const forOwner = await StructureController.getOpenAnnotations(projectId);
                expect(forOwner).toHaveLength(2);
            });

            it("getOpenAnnotations includes selectedText in returned shape", async () => {
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S1" });
                await StructureController.addAnnotation(scene.id, "With text", "", "some selected passage");
                await StructureController.addAnnotation(scene.id, "Without text");

                const open = await StructureController.getOpenAnnotations(projectId);
                expect(open).toHaveLength(2);

                const withText = open.find((a) => a.content === "With text");
                expect(withText).toBeDefined();
                expect(withText!.selectedText).toBe("some selected passage");

                const withoutText = open.find((a) => a.content === "Without text");
                expect(withoutText).toBeDefined();
                expect(withoutText!.selectedText).toBeNull();
            });
        });

        describe("insertBeat", () => {
            it("inserts beat after given index", async () => {
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S1" });
                const content = "<p>Before</p><!-- beat: Existing --><p>After</p>";
                await StructureController.writeSceneContent(scene.id, content);

                const result = await insertBeat(scene.id, 0, "New beat", computeContentHash(content));
                expect(result.nodeId).toBe(scene.id);

                const read = await StructureController.readSceneContent(scene.id);
                expect(read.blocks).toHaveLength(4);
                expect(read.blocks[0]).toEqual({ type: "CONTENT", content: "<p>Before</p>" });
                expect(read.blocks[1]).toEqual({ type: "BEAT", content: "New beat" });
                expect(read.blocks[2]).toEqual({ type: "BEAT", content: "Existing" });
                expect(read.blocks[3]).toEqual({ type: "CONTENT", content: "<p>After</p>" });
            });

            it("inserts beat at index -1 (before all blocks)", async () => {
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S1" });
                await StructureController.writeSceneContent(scene.id, "<p>Existing</p>");

                await insertBeat(scene.id, -1, "First beat", computeContentHash("<p>Existing</p>"));

                const read = await StructureController.readSceneContent(scene.id);
                expect(read.blocks).toHaveLength(2);
                expect(read.blocks[0]).toEqual({ type: "BEAT", content: "First beat" });
                expect(read.blocks[1]).toEqual({ type: "CONTENT", content: "<p>Existing</p>" });
            });

            it("throws if afterParagraphIndex is out of range", async () => {
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S1" });
                await StructureController.writeSceneContent(scene.id, "<p>Only</p>");
                const hash = computeContentHash("<p>Only</p>");

                await expect(insertBeat(scene.id, 99, "Bad", hash)).rejects.toThrow("out of range");
                await expect(insertBeat(scene.id, -2, "Bad", hash)).rejects.toThrow("out of range");
            });

            it("shifts existing blocks correctly", async () => {
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S1" });
                await StructureController.writeSceneContentFromBlocks(scene.id, [
                    { type: "CONTENT", content: "<p>A</p>" },
                    { type: "BEAT", content: "Existing beat" },
                    { type: "CONTENT", content: "<p>C</p>" },
                ]);
                const { contentHash } = await readSceneContent(scene.id);

                await insertBeat(scene.id, 1, "Between beat and C", contentHash);

                const read = await StructureController.readSceneContent(scene.id);
                expect(read.blocks).toHaveLength(4);
                expect(read.blocks[0]).toEqual({ type: "CONTENT", content: "<p>A</p>" });
                expect(read.blocks[1]).toEqual({ type: "BEAT", content: "Existing beat" });
                expect(read.blocks[2]).toEqual({ type: "BEAT", content: "Between beat and C" });
                expect(read.blocks[3]).toEqual({ type: "CONTENT", content: "<p>C</p>" });
            });

            it("returns scene metadata", async () => {
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S1" });
                await StructureController.writeSceneContent(scene.id, "<p>Hello</p>");

                const result = await insertBeat(scene.id, 0, "A beat", computeContentHash("<p>Hello</p>"));
                expect(result.nodeId).toBe(scene.id);
                expect(result.versionId).toBeDefined();
                expect(result.wordCount).toBeDefined();
                expect(result.createdAt).toBeDefined();
            });

            it("rejects insert when sceneContentHash is stale", async () => {
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S1" });
                await StructureController.writeSceneContent(scene.id, "<p>Hello</p>");

                const staleHash = computeContentHash("stale-content");
                await expect(insertBeat(scene.id, 0, "New beat", staleHash)).rejects.toThrow(StaleWriteError);
            });

            it("accepts insert when sceneContentHash matches current content", async () => {
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S1" });
                await StructureController.writeSceneContent(scene.id, "<p>Hello</p>");

                const current = await StructureController.readSceneContent(scene.id);
                const hash = computeContentHash(current.content);
                await expect(insertBeat(scene.id, 0, "New beat", hash)).resolves.toBeDefined();
            });

            it("splits single CONTENT block when inserting after first paragraph", async () => {
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S1" });
                await StructureController.writeSceneContent(scene.id, "<p>P1</p><p>P2</p><p>P3</p>");

                await insertBeat(scene.id, 0, "After P1", computeContentHash("<p>P1</p><p>P2</p><p>P3</p>"));

                const read = await StructureController.readSceneContent(scene.id);
                expect(read.blocks).toHaveLength(3);
                expect(read.blocks[0]).toEqual({ type: "CONTENT", content: "<p>P1</p>" });
                expect(read.blocks[1]).toEqual({ type: "BEAT", content: "After P1" });
                expect(read.blocks[2]).toEqual({ type: "CONTENT", content: "<p>P2</p><p>P3</p>" });
            });

            it("splits single CONTENT block when inserting after middle paragraph", async () => {
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S1" });
                await StructureController.writeSceneContent(scene.id, "<p>P1</p><p>P2</p><p>P3</p>");

                await insertBeat(scene.id, 1, "After P2", computeContentHash("<p>P1</p><p>P2</p><p>P3</p>"));

                const read = await StructureController.readSceneContent(scene.id);
                expect(read.blocks).toHaveLength(3);
                expect(read.blocks[0]).toEqual({ type: "CONTENT", content: "<p>P1</p><p>P2</p>" });
                expect(read.blocks[1]).toEqual({ type: "BEAT", content: "After P2" });
                expect(read.blocks[2]).toEqual({ type: "CONTENT", content: "<p>P3</p>" });
            });

            it("does not create empty CONTENT block when inserting after last paragraph", async () => {
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S1" });
                await StructureController.writeSceneContent(scene.id, "<p>P1</p><p>P2</p><p>P3</p>");

                await insertBeat(scene.id, 2, "After last", computeContentHash("<p>P1</p><p>P2</p><p>P3</p>"));

                const read = await StructureController.readSceneContent(scene.id);
                expect(read.blocks).toHaveLength(2);
                expect(read.blocks[0]).toEqual({ type: "CONTENT", content: "<p>P1</p><p>P2</p><p>P3</p>" });
                expect(read.blocks[1]).toEqual({ type: "BEAT", content: "After last" });
            });

            it("treats non-<p> CONTENT block as a single atomic paragraph", async () => {
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S1" });
                await StructureController.writeSceneContentFromBlocks(scene.id, [
                    { type: "CONTENT", content: "raw text without p tags" },
                ]);
                const { contentHash } = await readSceneContent(scene.id);
                await insertBeat(scene.id, 0, "After raw", contentHash);
                const read = await StructureController.readSceneContent(scene.id);
                expect(read.blocks).toHaveLength(2);
                expect(read.blocks[0]).toEqual({ type: "CONTENT", content: "raw text without p tags" });
                expect(read.blocks[1]).toEqual({ type: "BEAT", content: "After raw" });
            });

            it("splits block containing attributed <p> tags correctly", async () => {
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S1" });
                await StructureController.writeSceneContent(
                    scene.id,
                    '<p class="a">First</p><p class="b">Second</p>',
                );
                await insertBeat(scene.id, 0, "Mid beat", computeContentHash('<p class="a">First</p><p class="b">Second</p>'));
                const read = await StructureController.readSceneContent(scene.id);
                expect(read.blocks).toHaveLength(3);
                expect(read.blocks[0]).toEqual({ type: "CONTENT", content: '<p class="a">First</p>' });
                expect(read.blocks[1]).toEqual({ type: "BEAT", content: "Mid beat" });
                expect(read.blocks[2]).toEqual({ type: "CONTENT", content: '<p class="b">Second</p>' });
            });

            it("out-of-range uses total paragraph count not block count", async () => {
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S1" });
                await StructureController.writeSceneContent(scene.id, "<p>A</p><p>B</p><p>C</p>");
                const hash = computeContentHash("<p>A</p><p>B</p><p>C</p>");

                await expect(insertBeat(scene.id, 3, "Bad", hash)).rejects.toThrow("out of range");
                await expect(insertBeat(scene.id, -2, "Bad", hash)).rejects.toThrow("out of range");
            });

            it("rejects an edit that makes the scene too large, leaving it unchanged", async () => {
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S1" });
                await StructureController.writeSceneContent(scene.id, "<p>Hello</p>");
                const before = await StructureController.getSceneVersions(scene.id);

                await expect(insertBeat(scene.id, 0, "x".repeat(MAX_SCENE_CONTENT_LENGTH + 1), computeContentHash("<p>Hello</p>"))).rejects.toThrow(InputTooLargeError);

                expect((await StructureController.readSceneContent(scene.id)).content).toBe("<p>Hello</p>");
                expect((await StructureController.getSceneVersions(scene.id)).versions).toHaveLength(before.versions.length);
            });

            it("rejects an edit that makes the scene malformed, leaving it unchanged", async () => {
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S1" });
                await StructureController.writeSceneContent(scene.id, "<p>Hello</p>");
                const before = await StructureController.getSceneVersions(scene.id);

                await expect(insertBeat(scene.id, 0, "evil <!-- nested", computeContentHash("<p>Hello</p>"))).rejects.toThrow("Malformed scene content");

                expect((await StructureController.readSceneContent(scene.id)).content).toBe("<p>Hello</p>");
                expect((await StructureController.getSceneVersions(scene.id)).versions).toHaveLength(before.versions.length);
            });

            it("accepts only one of two concurrent inserts based on the same scene hash", async () => {
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S1" });
                await StructureController.writeSceneContent(scene.id, "<p>Hello</p>");
                const { contentHash } = await readSceneContent(scene.id);

                const results = await Promise.allSettled([
                    insertBeat(scene.id, 0, "Beat A", contentHash),
                    insertBeat(scene.id, 0, "Beat B", contentHash),
                ]);

                expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
                const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
                expect(rejected).toHaveLength(1);
                expect(rejected[0].reason).toBeInstanceOf(StaleWriteError);
                const beats = (await StructureController.readSceneContent(scene.id)).blocks
                    .filter((b) => b.type === "BEAT")
                    .map((b) => b.content);
                expect(beats).toHaveLength(1);
                expect(["Beat A", "Beat B"]).toContain(beats[0]);
            });
        });

        describe("deleteBeat", () => {
            async function sceneWithBeat() {
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S1" });
                await StructureController.writeSceneContent(
                    scene.id,
                    "<p>Before</p><!-- beat: Doomed --><p>After</p>"
                );
                return scene;
            }

            it("removes the beat at the index and records a new version", async () => {
                const scene = await sceneWithBeat();
                const { paragraphs } = await readSceneContent(scene.id);
                const versionsBefore = await prisma.contentVersion.count({ where: { nodeId: scene.id } });

                const result = await deleteBeat(scene.id, 1, paragraphs[1].contentHash);
                expect(result.nodeId).toBe(scene.id);

                const read = await StructureController.readSceneContent(scene.id);
                expect(read.content).toBe("<p>Before</p><p>After</p>");
                expect(await prisma.contentVersion.count({ where: { nodeId: scene.id } })).toBe(versionsBefore + 1);
                expect((await readSceneContent(scene.id)).paragraphs.map((p) => p.content)).toEqual([
                    "<p>Before</p>",
                    "<p>After</p>",
                ]);
            });

            it("refuses to delete prose", async () => {
                const scene = await sceneWithBeat();
                const { paragraphs } = await readSceneContent(scene.id);
                await expect(deleteBeat(scene.id, 0, paragraphs[0].contentHash)).rejects.toThrow(
                    "Paragraph 0 is prose, not a beat"
                );
            });

            it("rejects a stale paragraph hash", async () => {
                const scene = await sceneWithBeat();
                const staleHash = computeContentHash("1", "BEAT", "Something else");
                await expect(deleteBeat(scene.id, 1, staleHash)).rejects.toThrow(StaleWriteError);
            });

            it("rejects a stale scene hash", async () => {
                const scene = await sceneWithBeat();
                const { paragraphs } = await readSceneContent(scene.id);
                await expect(
                    deleteBeat(scene.id, 1, paragraphs[1].contentHash, computeContentHash("stale-content"))
                ).rejects.toThrow(StaleWriteError);
            });

            it("rejects a paragraph hash taken before the beat became prose", async () => {
                const scene = await sceneWithBeat();
                const { paragraphs } = await readSceneContent(scene.id);
                await StructureController.writeSceneContent(scene.id, "<p>Before</p><p>Now prose</p><p>After</p>");

                await expect(deleteBeat(scene.id, 1, paragraphs[1].contentHash)).rejects.toThrow(StaleWriteError);
                expect((await StructureController.readSceneContent(scene.id)).content)
                    .toBe("<p>Before</p><p>Now prose</p><p>After</p>");
            });

            it("rejects an out-of-range index", async () => {
                const scene = await sceneWithBeat();
                await expect(deleteBeat(scene.id, 3, "hash")).rejects.toThrow("out of range");
                await expect(deleteBeat(scene.id, -1, "hash")).rejects.toThrow("out of range");
            });
        });

        describe("writeSceneContentFromBlocks", () => {
            it("serializes blocks and writes content", async () => {
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S1" });
                const result = await StructureController.writeSceneContentFromBlocks(scene.id, [
                    { type: "CONTENT", content: "<p>Hello</p>" },
                    { type: "BEAT", content: "Action beat" },
                    { type: "CONTENT", content: "<p>World</p>" },
                ]);
                expect(result.wordCount).toBe(2); // "Hello" + "World"
                const read = await StructureController.readSceneContent(scene.id);
                expect(read.content).toBe("<p>Hello</p><!-- beat: Action beat --><p>World</p>");
            });
        });

        describe("batchCreateNodes", () => {
            it("creates multiple nodes in order", async () => {
                const result = await StructureController.batchCreateNodes(projectId, [
                    { type: "CHAPTER", title: "Ch 1" },
                    { type: "CHAPTER", title: "Ch 2" },
                    { type: "CHAPTER", title: "Ch 3" },
                ]);
                expect(result.totalCreated).toBe(3);
                expect(result.totalErrors).toBe(0);
                expect(result.created[0].title).toBe("Ch 1");
                expect(result.created[2].title).toBe("Ch 3");
            });

            it("reports errors for invalid nodes without stopping batch", async () => {
                const result = await StructureController.batchCreateNodes(projectId, [
                    { type: "CHAPTER", title: "Valid" },
                    { type: "INVALID", title: "Bad type" },
                    { type: "SCENE", title: "Also valid" },
                ]);
                expect(result.totalCreated).toBe(2);
                expect(result.totalErrors).toBe(1);
                expect(result.errors[0].error).toContain("type must be one of");
            });

            it("throws for empty array", async () => {
                await expect(
                    StructureController.batchCreateNodes(projectId, [])
                ).rejects.toThrow("nodes array must not be empty");
            });

            it("throws for non-existent project", async () => {
                await expect(
                    StructureController.batchCreateNodes("bad-id", [{ type: "CHAPTER", title: "X" }])
                ).rejects.toThrow("Project not found");
            });
        });

        describe("batchUpdateNodes", () => {
            it("updates multiple nodes", async () => {
                const ch1 = await StructureController.createNode({ projectId, type: "CHAPTER", title: "Ch 1" });
                const ch2 = await StructureController.createNode({ projectId, type: "CHAPTER", title: "Ch 2" });
                const result = await StructureController.batchUpdateNodes([
                    { nodeId: ch1.id, title: "Updated 1" },
                    { nodeId: ch2.id, title: "Updated 2" },
                ]);
                expect(result.totalUpdated).toBe(2);
                expect(result.totalErrors).toBe(0);
                expect(result.updated[0]).toEqual({
                    index: 0,
                    success: true,
                    id: ch1.id,
                    type: "CHAPTER",
                    title: "Updated 1",
                    synopsis: "",
                    status: "OUTLINE",
                    orderIndex: 0,
                    parentId: null,
                });
            });

            it("reports errors for bad updates", async () => {
                const ch = await StructureController.createNode({ projectId, type: "CHAPTER", title: "Ch" });
                const result = await StructureController.batchUpdateNodes([
                    { nodeId: ch.id, title: "Good" },
                    { nodeId: "bad-id", title: "Missing" },
                ]);
                expect(result.totalUpdated).toBe(1);
                expect(result.totalErrors).toBe(1);
            });

            it("rejects re-parenting a chapter under its own scene", async () => {
                const ch = await StructureController.createNode({ projectId, type: "CHAPTER", title: "Ch" });
                const scene = await StructureController.createNode({ projectId, type: "SCENE", title: "S", parentId: ch.id });
                const result = await StructureController.batchUpdateNodes([
                    { nodeId: ch.id, parentId: scene.id },
                ]);
                expect(result.totalUpdated).toBe(0);
                expect(result.errors[0].error).toBe("Cannot move a node into its own descendant");

                const outline = await StructureController.getOutline(projectId);
                expect(outline.map((n) => n.id)).toEqual([ch.id]);
            });

            it("throws for empty array", async () => {
                await expect(
                    StructureController.batchUpdateNodes([])
                ).rejects.toThrow("updates array must not be empty");
            });
        });

        describe("batchDeleteNodes", () => {
            it("deletes multiple nodes", async () => {
                const ch1 = await StructureController.createNode({ projectId, type: "CHAPTER", title: "Ch 1" });
                const ch2 = await StructureController.createNode({ projectId, type: "CHAPTER", title: "Ch 2" });
                const result = await StructureController.batchDeleteNodes([ch1.id, ch2.id]);
                expect(result.totalDeleted).toBe(2);
                expect(result.totalErrors).toBe(0);
                const outline = await StructureController.getOutline(projectId);
                expect(outline).toHaveLength(0);
            });

            it("reports errors for non-existent nodes", async () => {
                const ch = await StructureController.createNode({ projectId, type: "CHAPTER", title: "Ch" });
                const result = await StructureController.batchDeleteNodes([ch.id, "bad-id"]);
                expect(result.totalDeleted).toBe(1);
                expect(result.totalErrors).toBe(1);
            });

            it("throws for empty array", async () => {
                await expect(
                    StructureController.batchDeleteNodes([])
                ).rejects.toThrow("nodeIds array must not be empty");
            });
        });

        describe("getOutline", () => {
            it("throws for non-existent project", async () => {
                await expect(StructureController.getOutline("bad")).rejects.toThrow("Project not found");
            });

            it("includes word count for scenes", async () => {
                const ch = await StructureController.createNode({ projectId, type: "CHAPTER", title: "Ch 1" });
                const scene = await StructureController.createNode({
                    projectId, type: "SCENE", title: "S1", parentId: ch.id
                });
                await StructureController.writeSceneContent(scene.id, "One two three");

                const outline = await StructureController.getOutline(projectId);
                expect(outline[0].children[0].wordCount).toBe(3);
            });
        });
    });
});
