import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { prisma } from "@/lib/db";
import { mcpCache } from "@/lib/cache";
import { PeerReviewController } from "@/lib/controllers/peer-review";

vi.mock("../lib/controllers/google-auth", () => ({
    GoogleAuthController: {
        getStatus: vi.fn(async () => ({ connected: false })),
        getAuthUrl: vi.fn(() => "https://example.com/auth"),
        handleCallback: vi.fn(async () => ({})),
        disconnect: vi.fn(async () => {}),
        getValidClient: vi.fn(async () => null),
    },
}));

vi.mock("@/lib/storage/object-storage", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/lib/storage/object-storage")>();
    return {
        ...actual,
        uploadObject: vi.fn(async () => {}),
        createSignedUrl: vi.fn(async (path: string) => `https://storage.test/${path}?token=t`),
        createSignedUrls: vi.fn(async (paths: string[]) => new Map(paths.map((p) => [p, `https://storage.test/${p}?token=t`]))),
        removeObjects: vi.fn(async () => {}),
    };
});

import { GoogleAuthController } from "../lib/controllers/google-auth";
import { GoogleDocsApi } from "../lib/google-api";
import { logger } from "../lib/logger";

type ToolResult = { isError?: boolean; content: Array<{ text: string }> };

/**
 * Calls a tool's handler directly, bypassing the MCP protocol dispatch layer, which
 * would turn a thrown error into an error result. Sentry reports anything a handler
 * throws, so a denied call must return its error result itself.
 */
async function callTool(userId: string | null, name: string, args: Record<string, unknown>): Promise<ToolResult> {
    const { createServer } = await import("../mcp/index");
    const server: McpServer = createServer({ userId, allowDestructive: true });
    const tools = (server as unknown as { _registeredTools: Record<string, { handler: (args: unknown) => Promise<ToolResult> }> })._registeredTools;
    return tools[name].handler(args);
}

/** Calls each tool as owner-b, asserting it is refused; returns the response texts. */
async function expectDeniedForB(calls: ReadonlyArray<readonly [string, Record<string, unknown>]>): Promise<string[]> {
    const texts: string[] = [];
    for (const [tool, args] of calls) {
        const result = await callTool("owner-b", tool, args);
        expect(result.isError, tool).toBe(true);
        expect(result.content[0].text, tool).toContain("access denied");
        texts.push(result.content[0].text);
    }
    return texts;
}

/** Calls a tool that must succeed for owner-a and returns its parsed JSON. */
async function readAsA(tool: string, args: Record<string, unknown>) {
    const result = await callTool("owner-a", tool, args);
    expect(result.isError, tool).toBeUndefined();
    return JSON.parse(result.content[0].text);
}

async function createUser(id: string) {
    return prisma.user.create({ data: { id, email: `${id}@test.com`, googleId: `google-${id}` } });
}

describe("MCP cross-tenant access (SEC-02)", () => {
    beforeEach(async () => {
        vi.clearAllMocks();
        // User ids repeat between tests, so cached per-user results would otherwise carry over.
        mcpCache.clear();
        await createUser("owner-a");
        await createUser("owner-b");
    });

    describe("annotations", () => {
        async function setup() {
            const project = await prisma.project.create({ data: { title: "P", userId: "owner-a" } });
            const node = await prisma.structureNode.create({ data: { projectId: project.id, type: "SCENE", title: "S1" } });
            const annotation = await prisma.annotation.create({ data: { nodeId: node.id, content: "note" } });
            return { project, node, annotation };
        }

        it("denies update/delete/resolve of another user's annotation", async () => {
            const { annotation } = await setup();
            for (const [tool, args] of [
                ["update_annotation", { annotationId: annotation.id, content: "hijacked" }],
                ["delete_annotation", { annotationId: annotation.id }],
                ["resolve_annotation", { annotationId: annotation.id, resolved: true }],
            ] as const) {
                const result = await callTool("owner-b", tool, args);
                expect(result.isError).toBe(true);
                expect(result.content[0].text).toContain("access denied");
            }
        });

        it("allows the owner to update/resolve their own annotation", async () => {
            const { annotation } = await setup();
            const result = await callTool("owner-a", "resolve_annotation", { annotationId: annotation.id, resolved: true });
            expect(result.isError).toBeUndefined();
        });

        it("get_open_annotations with no projectId scopes to the caller's own projects", async () => {
            const { annotation: annotationA } = await setup();
            const projectB = await prisma.project.create({ data: { title: "PB", userId: "owner-b" } });
            const nodeB = await prisma.structureNode.create({ data: { projectId: projectB.id, type: "SCENE", title: "S1" } });
            await prisma.annotation.create({ data: { nodeId: nodeB.id, content: "b-note" } });

            const resultA = await callTool("owner-a", "get_open_annotations", {});
            expect(resultA.isError).toBeUndefined();
            const idsA = JSON.parse(resultA.content[0].text).map((a: { id: string }) => a.id);
            expect(idsA).toEqual([annotationA.id]);
            expect(idsA).not.toContain(undefined);

            const resultB = await callTool("owner-b", "get_open_annotations", {});
            const idsB = JSON.parse(resultB.content[0].text).map((a: { id: string }) => a.id);
            expect(idsB).not.toContain(annotationA.id);
        });

        it("denies get_open_annotations for another user's projectId", async () => {
            const { project } = await setup();
            const result = await callTool("owner-b", "get_open_annotations", { projectId: project.id });
            expect(result.isError).toBe(true);
        });
    });

    describe("relationships", () => {
        it("denies deleting a relationship owned by another user's project", async () => {
            const project = await prisma.project.create({ data: { title: "P", userId: "owner-a" } });
            const node = await prisma.structureNode.create({ data: { projectId: project.id, type: "SCENE", title: "S1" } });
            const rel = await prisma.relationship.create({ data: { type: "RELATED_TO", fromNodeId: node.id } });

            const result = await callTool("owner-b", "delete_relationship", { relationshipId: rel.id });
            expect(result.isError).toBe(true);
            expect(result.content[0].text).toContain("access denied");
        });

        it("allows the owner to delete their own relationship", async () => {
            const project = await prisma.project.create({ data: { title: "P", userId: "owner-a" } });
            const node = await prisma.structureNode.create({ data: { projectId: project.id, type: "SCENE", title: "S1" } });
            const rel = await prisma.relationship.create({ data: { type: "RELATED_TO", fromNodeId: node.id } });

            const result = await callTool("owner-a", "delete_relationship", { relationshipId: rel.id });
            expect(result.isError).toBeUndefined();
        });
    });

    describe("batch tools", () => {
        async function setup() {
            const project = await prisma.project.create({ data: { title: "P", userId: "owner-a" } });
            const node = await prisma.structureNode.create({ data: { projectId: project.id, type: "SCENE", title: "S1" } });
            const storyObject = await prisma.storyObject.create({ data: { projectId: project.id, type: "CHARACTER", name: "Hero" } });
            return { project, node, storyObject };
        }

        it("denies batch node update/delete for another user's nodes", async () => {
            const { node } = await setup();
            for (const [tool, args] of [
                ["batch_update_nodes", { updates: [{ nodeId: node.id, title: "Hijacked" }] }],
                ["batch_delete_nodes", { nodeIds: [node.id] }],
            ] as const) {
                const result = await callTool("owner-b", tool, args);
                expect(result.isError).toBe(true);
                expect(result.content[0].text).toContain("access denied");
            }
        });

        it("denies batch story-object update/delete for another user's story objects", async () => {
            const { storyObject } = await setup();
            for (const [tool, args] of [
                ["batch_update_story_objects", { updates: [{ objectId: storyObject.id, name: "Hijacked" }] }],
                ["batch_delete_story_objects", { objectIds: [storyObject.id] }],
            ] as const) {
                const result = await callTool("owner-b", tool, args);
                expect(result.isError).toBe(true);
                expect(result.content[0].text).toContain("access denied");
            }
        });

        it("allows the owner to batch update their own nodes and story objects", async () => {
            const { node, storyObject } = await setup();
            const nodeResult = await callTool("owner-a", "batch_update_nodes", { updates: [{ nodeId: node.id, title: "Renamed" }] });
            expect(nodeResult.isError).toBeUndefined();

            const objectResult = await callTool("owner-a", "batch_update_story_objects", { updates: [{ objectId: storyObject.id, name: "Renamed" }] });
            expect(objectResult.isError).toBeUndefined();
        });

        it("allows the owner to batch delete their own nodes and story objects", async () => {
            const { node, storyObject } = await setup();
            const nodeResult = await callTool("owner-a", "batch_delete_nodes", { nodeIds: [node.id] });
            expect(nodeResult.isError).toBeUndefined();
            expect(await prisma.structureNode.findUnique({ where: { id: node.id } })).toBeNull();

            const objectResult = await callTool("owner-a", "batch_delete_story_objects", { objectIds: [storyObject.id] });
            expect(objectResult.isError).toBeUndefined();
            expect(await prisma.storyObject.findUnique({ where: { id: storyObject.id } })).toBeNull();
        });
    });

    describe("universes", () => {
        async function setupUniverse() {
            const universe = await prisma.universe.create({ data: { title: "U", userId: "owner-a" } });
            const worldObject = await prisma.worldObject.create({ data: { universeId: universe.id, type: "CHARACTER", name: "Hero" } });
            const entry = await prisma.worldObjectTimelineEntry.create({ data: { worldObjectId: worldObject.id, label: "Birth" } });
            return { universe, worldObject, entry };
        }

        it("list_universes only returns the caller's own universes", async () => {
            const { universe } = await setupUniverse();
            const resultA = await callTool("owner-a", "list_universes", {});
            const idsA = JSON.parse(resultA.content[0].text).map((u: { id: string }) => u.id);
            expect(idsA).toContain(universe.id);

            const resultB = await callTool("owner-b", "list_universes", {});
            const idsB = JSON.parse(resultB.content[0].text).map((u: { id: string }) => u.id);
            expect(idsB).not.toContain(universe.id);
        });

        it("denies get/update/delete of another user's universe", async () => {
            const { universe } = await setupUniverse();
            for (const [tool, args] of [
                ["get_universe", { universeId: universe.id }],
                ["update_universe", { universeId: universe.id, title: "Hijacked" }],
                ["delete_universe", { universeId: universe.id }],
            ] as const) {
                const result = await callTool("owner-b", tool, args);
                expect(result.isError).toBe(true);
                expect(result.content[0].text).toContain("access denied");
            }
        });

        it("denies world-object tools scoped to another user's universe", async () => {
            const { universe, worldObject } = await setupUniverse();
            for (const [tool, args] of [
                ["list_world_objects", { universeId: universe.id }],
                ["get_world_object", { objectId: worldObject.id }],
                ["create_world_object", { universeId: universe.id, type: "CHARACTER", name: "Intruder" }],
                ["update_world_object", { objectId: worldObject.id, name: "Hijacked" }],
                ["delete_world_object", { objectId: worldObject.id }],
            ] as const) {
                const result = await callTool("owner-b", tool, args);
                expect(result.isError).toBe(true);
                expect(result.content[0].text).toContain("access denied");
            }
        });

        it("denies timeline-entry tools scoped to another user's universe", async () => {
            const { worldObject, entry } = await setupUniverse();
            for (const [tool, args] of [
                ["add_timeline_entry", { worldObjectId: worldObject.id, label: "Intruder entry" }],
                ["update_timeline_entry", { entryId: entry.id, label: "Hijacked" }],
                ["delete_timeline_entry", { entryId: entry.id }],
                ["reorder_timeline_entries", { worldObjectId: worldObject.id, orderedIds: [entry.id] }],
            ] as const) {
                const result = await callTool("owner-b", tool, args);
                expect(result.isError).toBe(true);
                expect(result.content[0].text).toContain("access denied");
            }
        });

        it("allows the owner full access to their own universe and world objects", async () => {
            const { universe, worldObject, entry } = await setupUniverse();
            expect((await callTool("owner-a", "get_universe", { universeId: universe.id })).isError).toBeUndefined();
            expect((await callTool("owner-a", "get_world_object", { objectId: worldObject.id })).isError).toBeUndefined();
            expect((await callTool("owner-a", "update_timeline_entry", { entryId: entry.id, label: "Birthday" })).isError).toBeUndefined();
        });

        it("create_universe assigns ownership to the caller", async () => {
            const result = await callTool("owner-a", "create_universe", { title: "New Universe" });
            expect(result.isError).toBeUndefined();
            const created = JSON.parse(result.content[0].text);
            const row = await prisma.universe.findUnique({ where: { id: created.id } });
            expect(row?.userId).toBe("owner-a");
        });

        it("denies transferring a story object into another user's universe", async () => {
            const { universe } = await setupUniverse();
            const projectB = await prisma.project.create({ data: { title: "PB", userId: "owner-b" } });
            const storyObject = await prisma.storyObject.create({ data: { projectId: projectB.id, type: "CHARACTER", name: "B's Hero" } });

            const result = await callTool("owner-b", "transfer_story_object_to_universe", {
                storyObjectId: storyObject.id,
                universeId: universe.id,
            });
            expect(result.isError).toBe(true);
            expect(result.content[0].text).toContain("access denied");
        });

        it("denies linking another user's universe to a project the caller owns", async () => {
            const { universe } = await setupUniverse();
            const projectB = await prisma.project.create({ data: { title: "PB", userId: "owner-b" } });

            const result = await callTool("owner-b", "link_project_to_universe", {
                projectId: projectB.id,
                universeId: universe.id,
            });
            expect(result.isError).toBe(true);
            expect(result.content[0].text).toContain("access denied");
        });
    });

    describe("location images", () => {
        const PNG_BASE64 =
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

        async function setupLocation() {
            const project = await prisma.project.create({ data: { title: "P", userId: "owner-a" } });
            const location = await prisma.storyObject.create({ data: { projectId: project.id, type: "LOCATION", name: "Harbour" } });
            const image = await prisma.locationImage.create({
                data: {
                    storyObjectId: location.id, storagePath: "secret/full.webp", thumbPath: "secret/thumb.webp",
                    width: 1, height: 1, bytes: 10, sha256: "abc", isCover: true,
                },
            });
            return { location, image };
        }

        it("denies every location image tool on another user's location", async () => {
            const { location, image } = await setupLocation();
            for (const [tool, args] of [
                ["list_location_images", { storyObjectId: location.id }],
                ["add_location_image", { storyObjectId: location.id, base64: PNG_BASE64 }],
                ["update_location_image", { imageId: image.id, caption: "hijacked" }],
                ["delete_location_image", { imageId: image.id }],
            ] as const) {
                const result = await callTool("owner-b", tool, args);
                expect(result.isError, tool).toBe(true);
                expect(result.content[0].text).toContain("access denied");
            }
            expect(await prisma.locationImage.findUniqueOrThrow({ where: { id: image.id } })).toMatchObject({ caption: "" });
        });

        it("lists signed URLs to the owner without storage paths as fields", async () => {
            const { location, image } = await setupLocation();
            const result = await callTool("owner-a", "list_location_images", { storyObjectId: location.id });
            expect(result.isError).toBeUndefined();
            const [listed] = JSON.parse(result.content[0].text);
            expect(listed).toMatchObject({
                id: image.id, sha256: "abc", bytes: 10, isCover: true,
                url: "https://storage.test/secret/full.webp?token=t",
                thumbUrl: "https://storage.test/secret/thumb.webp?token=t",
            });
            expect(listed).not.toHaveProperty("storagePath");
            expect(listed).not.toHaveProperty("thumbPath");
        });

        it("adds an image from base64 with a data URL prefix", async () => {
            const { location } = await setupLocation();
            const result = await callTool("owner-a", "add_location_image", {
                storyObjectId: location.id, base64: `data:image/png;base64,${PNG_BASE64}`, kind: "sketch", caption: "Plan",
            });
            expect(result.isError).toBeUndefined();
            expect(JSON.parse(result.content[0].text)).toMatchObject({ kind: "sketch", caption: "Plan", orderIndex: 1, isCover: false });
        });

        it("requires exactly one of url or base64", async () => {
            const { location } = await setupLocation();
            for (const args of [{}, { url: "https://example.com/a.png", base64: PNG_BASE64 }]) {
                const result = await callTool("owner-a", "add_location_image", { storyObjectId: location.id, ...args });
                expect(result.isError).toBe(true);
                expect(result.content[0].text).toContain("Provide exactly one of url or base64");
            }
        });

        it("gates delete_location_image behind MCP_ALLOW_DESTRUCTIVE", async () => {
            const { image } = await setupLocation();
            const { createServer } = await import("../mcp/index");
            const server = createServer({ userId: "owner-a", allowDestructive: false });
            const tools = (server as unknown as { _registeredTools: Record<string, { handler: (args: unknown) => Promise<ToolResult> }> })._registeredTools;
            const result = await tools.delete_location_image.handler({ imageId: image.id });
            expect(result.isError).toBe(true);
            expect(result.content[0].text).toContain("MCP_ALLOW_DESTRUCTIVE");
            expect(await prisma.locationImage.count({ where: { id: image.id } })).toBe(1);
        });
    });

    describe("location maps", () => {
        const bar = { id: "bar", kind: "object", x: 3, y: 2, w: 4, h: 1 };

        async function setupMap() {
            const project = await prisma.project.create({ data: { title: "P", userId: "owner-a" } });
            const location = await prisma.storyObject.create({ data: { projectId: project.id, type: "LOCATION", name: "Harbour" } });
            await prisma.locationMap.create({ data: { storyObjectId: location.id, widthM: 12, heightM: 8, items: [bar] } });
            return { project, location };
        }

        async function readMap(storyObjectId: string) {
            const result = await callTool("owner-a", "get_location_map", { storyObjectId });
            expect(result.isError).toBeUndefined();
            return JSON.parse(result.content[0].text);
        }

        it("denies every location map tool on another user's location", async () => {
            const { location } = await setupMap();
            for (const [tool, args] of [
                ["get_location_map", { storyObjectId: location.id }],
                ["set_location_map", { storyObjectId: location.id, map: { widthM: 1, heightM: 1, items: [] } }],
                ["upsert_location_map_item", { storyObjectId: location.id, item: { ...bar, label: "hijacked" } }],
                ["delete_location_map_item", { storyObjectId: location.id, itemId: "bar" }],
            ] as const) {
                const result = await callTool("owner-b", tool, args);
                expect(result.isError, tool).toBe(true);
                expect(result.content[0].text).toContain("access denied");
            }
            expect(await prisma.locationMap.findUniqueOrThrow({ where: { storyObjectId: location.id } })).toMatchObject({ widthM: 12, items: [bar] });
        });

        it("refuses an invalid map with the schema's message", async () => {
            const project = await prisma.project.create({ data: { title: "P", userId: "owner-a" } });
            const location = await prisma.storyObject.create({ data: { projectId: project.id, type: "LOCATION", name: "Inn" } });
            const result = await callTool("owner-a", "set_location_map", {
                storyObjectId: location.id,
                map: { widthM: 12, heightM: 8, items: [{ id: "a", kind: "area", x: 1, y: 1, w: 1, h: 1 }] },
            });
            expect(result.isError).toBe(true);
            expect(result.content[0].text).toContain("items.0.points: points are required on area items");
            expect(await prisma.locationMap.count()).toBe(0);
        });

        it("creates a map without a contentHash but replaces one only with the current hash", async () => {
            const { location } = await setupMap();
            const next = { widthM: 20, heightM: 10, items: [] };

            const missing = await callTool("owner-a", "set_location_map", { storyObjectId: location.id, map: next });
            expect(missing.isError).toBe(true);
            expect(missing.content[0].text).toContain("pass its contentHash");

            const stale = await callTool("owner-a", "set_location_map", { storyObjectId: location.id, map: next, contentHash: "0".repeat(64) });
            expect(stale.isError).toBe(true);
            expect(stale.content[0].text).toContain("Stale write rejected");

            const { contentHash } = await readMap(location.id);
            const ok = await callTool("owner-a", "set_location_map", { storyObjectId: location.id, map: next, contentHash });
            expect(ok.isError).toBeUndefined();
            expect(JSON.parse(ok.content[0].text)).toMatchObject({ widthM: 20, items: [] });
        });

        it("appends an item without an id and replaces one with an existing id in place", async () => {
            const { location } = await setupMap();
            const added = await callTool("owner-a", "upsert_location_map_item", {
                storyObjectId: location.id, item: { kind: "note", label: "Draughty", x: 1, y: 1, w: 0.4, h: 0.4 },
            });
            expect(added.isError).toBeUndefined();
            const newId = JSON.parse(added.content[0].text).item.id;
            expect(newId).toMatch(/^[0-9a-f-]{36}$/);

            const replaced = await callTool("owner-a", "upsert_location_map_item", {
                storyObjectId: location.id, item: { ...bar, label: "Long bar", w: 6 },
            });
            expect(replaced.isError).toBeUndefined();
            expect((await readMap(location.id)).items.map((i: { id: string; label: string; w: number }) => [i.id, i.label, i.w]))
                .toEqual([["bar", "Long bar", 6], [newId, "Draughty", 0.4]]);
        });

        it("deletes one item, and says so when it is not there", async () => {
            const { location } = await setupMap();
            const result = await callTool("owner-a", "delete_location_map_item", { storyObjectId: location.id, itemId: "bar" });
            expect(result.isError).toBeUndefined();
            expect((await readMap(location.id)).items).toEqual([]);

            const again = await callTool("owner-a", "delete_location_map_item", { storyObjectId: location.id, itemId: "bar" });
            expect(again.isError).toBe(true);
            expect(again.content[0].text).toContain("Map item not found");
        });

        it("gates delete_location_map_item behind MCP_ALLOW_DESTRUCTIVE", async () => {
            const { location } = await setupMap();
            const { createServer } = await import("../mcp/index");
            const server = createServer({ userId: "owner-a", allowDestructive: false });
            const tools = (server as unknown as { _registeredTools: Record<string, { handler: (args: unknown) => Promise<ToolResult> }> })._registeredTools;
            const result = await tools.delete_location_map_item.handler({ storyObjectId: location.id, itemId: "bar" });
            expect(result.isError).toBe(true);
            expect(result.content[0].text).toContain("MCP_ALLOW_DESTRUCTIVE");
            expect(await prisma.locationMap.findUniqueOrThrow({ where: { storyObjectId: location.id } })).toMatchObject({ items: [bar] });
        });
    });

    describe("game objects", () => {
        async function setupGame() {
            const project = await prisma.project.create({ data: { title: "G", userId: "owner-a", projectType: "GAME" } });
            await prisma.gameObject.create({ data: { projectId: project.id, kind: "flag", key: "door-open", data: {} } });
            return project;
        }

        it("denies every game object tool on another user's project", async () => {
            const project = await setupGame();
            for (const [tool, args] of [
                ["list_game_objects", { projectId: project.id, kind: "flag" }],
                ["get_game_object", { projectId: project.id, kind: "flag", id: "door-open" }],
                ["save_game_object", { projectId: project.id, kind: "flag", object: { id: "hijacked" } }],
                ["patch_game_object", { projectId: project.id, kind: "flag", id: "door-open", patch: { description: "hijacked" } }],
                ["delete_game_object", { projectId: project.id, kind: "flag", id: "door-open", confirm: true }],
                ["rename_game_object", { projectId: project.id, kind: "flag", id: "door-open", newId: "hijacked" }],
                ["rename_conversation_nodes", { projectId: project.id, conversations: [{ id: "talk", nodes: { a: "hijacked" } }] }],
                ["preview_conversation", { projectId: project.id, conversationId: "talk", steps: [] }],
                ["lint_game", { projectId: project.id }],
                ["export_game", { projectId: project.id }],
                ["list_playtest_sessions", { projectId: project.id }],
                ["get_playtest_log", { projectId: project.id }],
                ["get_puzzle_report", { projectId: project.id }],
            ] as const) {
                const result = await callTool("owner-b", tool, args);
                expect(result.isError, tool).toBe(true);
                expect(result.content[0].text).toContain("access denied");
            }
            expect((await prisma.gameObject.findMany({ where: { projectId: project.id } })).map((o) => o.key)).toEqual(["door-open"]);
        });

        it("gates delete_game_object behind MCP_ALLOW_DESTRUCTIVE", async () => {
            const project = await setupGame();
            const { createServer } = await import("../mcp/index");
            const server = createServer({ userId: "owner-a", allowDestructive: false });
            const tools = (server as unknown as { _registeredTools: Record<string, { handler: (args: unknown) => Promise<ToolResult> }> })._registeredTools;
            const result = await tools.delete_game_object.handler({ projectId: project.id, kind: "flag", id: "door-open", confirm: true });
            expect(result.isError).toBe(true);
            expect(result.content[0].text).toContain("MCP_ALLOW_DESTRUCTIVE");
            expect(await prisma.gameObject.count({ where: { projectId: project.id } })).toBe(1);
        });
    });

    describe("location snapshots", () => {
        const THINGS = [{ key: "lamp", name: "Lamp", description: "Old", kind: "", box: { x: 1, y: 2, w: 3, h: 4 } }];

        async function setupSnapshot() {
            const project = await prisma.project.create({ data: { title: "P", userId: "owner-a" } });
            const location = await prisma.storyObject.create({ data: { projectId: project.id, type: "LOCATION", name: "Harbour" } });
            const snapshot = await prisma.locationSnapshot.create({
                data: {
                    storyObjectId: location.id, build: "b1", takenAt: new Date(), storagePath: "secret/snap.webp",
                    sha256: "abc", width: 640, height: 480, things: THINGS,
                },
            });
            const note = await prisma.snapshotAnnotation.create({
                data: { locationId: location.id, snapshotId: snapshot.id, kind: "note", text: "mine" },
            });
            return { location, snapshot, note };
        }

        it("denies every location snapshot tool on another user's location", async () => {
            const { location, snapshot, note } = await setupSnapshot();
            for (const [tool, args] of [
                ["list_location_snapshots", { storyObjectId: location.id }],
                ["get_location_snapshot", { snapshotId: snapshot.id }],
                ["get_location_snapshot", { storyObjectId: location.id }],
                ["add_snapshot_annotation", { snapshotId: snapshot.id, kind: "note", text: "hijacked" }],
                ["update_snapshot_annotation", { annotationId: note.id, text: "hijacked" }],
            ] as const) {
                const result = await callTool("owner-b", tool, args);
                expect(result.isError, tool).toBe(true);
                expect(result.content[0].text).toContain("access denied");
            }
            expect(await prisma.snapshotAnnotation.findMany()).toMatchObject([{ id: note.id, text: "mine" }]);
        });

        it("gives the owner the latest snapshot with a signed URL, things and annotations, without its storage path", async () => {
            const { location, snapshot, note } = await setupSnapshot();
            const result = await callTool("owner-a", "get_location_snapshot", { storyObjectId: location.id });
            expect(result.isError).toBeUndefined();
            const got = JSON.parse(result.content[0].text);
            expect(got).toMatchObject({
                id: snapshot.id, width: 640, height: 480, things: THINGS,
                imageUrl: "https://storage.test/secret/snap.webp?token=t",
                annotations: [{ id: note.id, text: "mine" }],
            });
            expect(got).not.toHaveProperty("storagePath");
        });

        it("lets the owner request a description change and resolve it", async () => {
            const { snapshot } = await setupSnapshot();
            const added = await callTool("owner-a", "add_snapshot_annotation", {
                snapshotId: snapshot.id, kind: "description", thingKey: "lamp", text: "A brass lamp",
            });
            expect(added.isError).toBeUndefined();
            const edit = JSON.parse(added.content[0].text);
            expect(edit).toMatchObject({ kind: "description", thingKey: "lamp", status: "open" });

            const updated = await callTool("owner-a", "update_snapshot_annotation", { annotationId: edit.id, status: "done" });
            expect(JSON.parse(updated.content[0].text)).toMatchObject({ status: "done" });
        });

        it("requires exactly one of snapshotId or storyObjectId", async () => {
            const result = await callTool("owner-a", "get_location_snapshot", {});
            expect(result.isError).toBe(true);
            expect(result.content[0].text).toContain("Provide exactly one of snapshotId or storyObjectId");
        });
    });

    describe("scene prompts", () => {
        async function getPrompt(userId: string, name: string, args: Record<string, string>) {
            const { createServer } = await import("../mcp/index");
            const server = createServer({ userId });
            const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
            const client = new Client({ name: "test", version: "1.0.0" });
            await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
            return client.getPrompt({ name, arguments: args });
        }

        it("refuses review and plan_beats on a scene in another user's project", async () => {
            const project = await prisma.project.create({ data: { title: "P", userId: "owner-a" } });
            const scene = await prisma.structureNode.create({ data: { projectId: project.id, type: "SCENE", title: "Secret scene" } });
            for (const name of ["review", "plan_beats"]) {
                await expect(getPrompt("owner-b", name, { sceneId: scene.id })).rejects.toThrow(/access denied/);
                await expect(getPrompt("owner-a", name, { sceneId: scene.id })).resolves.toBeDefined();
            }
        });
    });

    describe("peer reviews", () => {
        it("denies listing another user's peer reviews, logged as a rejection rather than reported to Sentry", async () => {
            const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
            const error = vi.spyOn(logger, "error").mockImplementation(() => {});
            try {
                const projectA = await prisma.project.create({ data: { title: "PA", userId: "owner-a" } });
                const result = await callTool("owner-b", "get_peer_reviews", { projectId: projectA.id, limit: 5 });
                expect(result.isError).toBe(true);
                expect(result.content[0].text).toContain("access denied");
                expect(warn).toHaveBeenCalledWith("get_peer_reviews: rejected", expect.anything());
                expect(error).not.toHaveBeenCalled();
            } finally {
                warn.mockRestore();
                error.mockRestore();
            }
        });
    });

    describe("google docs", () => {
        // A denied export is an expected rejection: warn, never page Sentry via logger.error.
        let warn: ReturnType<typeof vi.spyOn>;
        let error: ReturnType<typeof vi.spyOn>;
        beforeEach(() => {
            warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
            error = vi.spyOn(logger, "error").mockImplementation(() => {});
        });
        afterEach(() => {
            warn.mockRestore();
            error.mockRestore();
        });
        function expectLoggedAsRejection() {
            expect(warn).toHaveBeenCalledWith("export_to_google_docs: rejected", expect.anything());
            expect(error).not.toHaveBeenCalled();
        }

        it("forwards the caller's userId to GoogleAuthController", async () => {
            await callTool("owner-a", "google_auth_status", {});
            expect(GoogleAuthController.getStatus).toHaveBeenCalledWith("owner-a");

            await callTool("owner-a", "google_auth_disconnect", {});
            expect(GoogleAuthController.disconnect).toHaveBeenCalledWith("owner-a");

            await callTool("owner-a", "google_auth_callback", { code: "auth-code" });
            expect(GoogleAuthController.handleCallback).toHaveBeenCalledWith("auth-code", "", "owner-a");
        });

        it("denies exporting another user's project to Google Docs", async () => {
            const projectA = await prisma.project.create({ data: { title: "PA", userId: "owner-a" } });
            const result = await callTool("owner-b", "export_to_google_docs", {
                projectId: projectA.id,
                exportMode: "STORY_READER",
            });
            expect(result.isError).toBe(true);
            expect(result.content[0].text).toContain("access denied");
            expectLoggedAsRejection();
        });

        it("denies exporting another user's universe to Google Docs", async () => {
            const universe = await prisma.universe.create({ data: { title: "U", userId: "owner-a" } });
            const result = await callTool("owner-b", "export_to_google_docs", {
                universeId: universe.id,
                exportMode: "UNIVERSE",
            });
            expect(result.isError).toBe(true);
            expect(result.content[0].text).toContain("access denied");
            expectLoggedAsRejection();
        });

        it("tells the caller to reconnect when Google auth is missing", async () => {
            const projectA = await prisma.project.create({ data: { title: "PA", userId: "owner-a" } });
            const result = await callTool("owner-a", "export_to_google_docs", {
                projectId: projectA.id,
                exportMode: "STORY_READER",
            });
            expect(result.isError).toBe(true);
            expect(result.content[0].text).toBe("Export failed: Not authenticated");
        });

        it("tells the caller to retry when the mapped Google Doc was deleted", async () => {
            const projectA = await prisma.project.create({ data: { title: "PA", userId: "owner-a" } });
            const create = vi.spyOn(GoogleDocsApi, "createDocument").mockResolvedValue("doc-1");
            const replace = vi.spyOn(GoogleDocsApi, "replaceContent").mockRejectedValue(Object.assign(new Error("gone"), { code: 404 }));
            try {
                const result = await callTool("owner-a", "export_to_google_docs", {
                    projectId: projectA.id,
                    exportMode: "STORY_READER",
                });
                expect(result.isError).toBe(true);
                expect(result.content[0].text).toBe(
                    "Export failed: Google Doc not found. Mapping removed. Please try again to create a new doc.",
                );
                expect(await prisma.googleDocExport.count({ where: { projectId: projectA.id } })).toBe(0);
            } finally {
                create.mockRestore();
                replace.mockRestore();
            }
        });
    });

    describe("scene content tools", () => {
        async function setup() {
            const project = await prisma.project.create({ data: { title: "P", userId: "owner-a" } });
            const scene = await prisma.structureNode.create({ data: { projectId: project.id, type: "SCENE", title: "S1" } });
            const version = await prisma.contentVersion.create({ data: { nodeId: scene.id, content: "<p>Secret prose</p>" } });
            return { scene, version };
        }

        it("refuses every scene content tool on another user's scene and leaks no prose", async () => {
            const { scene, version } = await setup();
            const read = await readAsA("read_scene_content", { nodeId: scene.id });
            const nodeId = scene.id;
            const sceneContentHash = read.contentHash;
            const paragraphContentHash = read.paragraphs[0].contentHash;

            const texts = await expectDeniedForB([
                ["read_scene_content", { nodeId }],
                ["write_scene_content", { nodeId, contentHash: sceneContentHash, content: "<p>Hijacked</p>" }],
                ["write_scene_content", { nodeId, contentHash: sceneContentHash, blocks: [{ type: "BEAT", content: "Hijacked" }] }],
                ["update_paragraph", { nodeId, index: 0, content: "Hijacked", paragraphContentHash, sceneContentHash, intent: "editorial" }],
                ["insert_beat", { nodeId, afterParagraphIndex: 0, beatContent: "Hijacked", sceneContentHash }],
                ["delete_beat", { nodeId, index: 0, paragraphContentHash, sceneContentHash }],
                ["get_scene_versions", { nodeId, limit: 20 }],
                ["restore_scene_version", { nodeId, versionId: version.id }],
            ]);

            for (const text of texts) expect(text).not.toContain("Secret prose");
            expect(await prisma.contentVersion.findMany({ where: { nodeId } }))
                .toMatchObject([{ id: version.id, content: "<p>Secret prose</p>" }]);
        });

        it("lets the owner read their own scene", async () => {
            const { scene } = await setup();
            const read = await readAsA("read_scene_content", { nodeId: scene.id });
            expect(read.content).toContain("Secret prose");
        });
    });

    describe("outline and annotation tools", () => {
        async function setup() {
            const project = await prisma.project.create({ data: { title: "P", userId: "owner-a" } });
            const node = await prisma.structureNode.create({ data: { projectId: project.id, type: "SCENE", title: "S1" } });
            return { project, node };
        }

        it("refuses outline and annotation writes and reads on another user's project", async () => {
            const { project, node } = await setup();
            const [listed] = await readAsA("get_outline", { projectId: project.id });
            const projectId = project.id;
            const nodeId = node.id;

            await expectDeniedForB([
                ["get_outline", { projectId }],
                ["create_node", { projectId, type: "SCENE", title: "Intruder", synopsis: "", status: "OUTLINE" }],
                ["update_node", { nodeId, contentHash: listed.contentHash, title: "Hijacked" }],
                ["delete_node", { nodeId }],
                ["batch_create_nodes", { projectId, nodes: [{ type: "SCENE", title: "Intruder" }] }],
                ["add_annotation", { nodeId, content: "Hijacked", range: "", selectedText: "" }],
            ]);

            expect(await prisma.structureNode.findMany({ where: { projectId } })).toMatchObject([{ id: nodeId, title: "S1" }]);
            expect(await prisma.annotation.count()).toBe(0);
        });

        it("lets the owner get their own outline", async () => {
            const { project, node } = await setup();
            const outline = await readAsA("get_outline", { projectId: project.id });
            expect(outline).toMatchObject([{ id: node.id, title: "S1" }]);
        });
    });

    describe("coaching tools and peer review", () => {
        async function setup() {
            const project = await prisma.project.create({ data: { title: "P", userId: "owner-a" } });
            const scene = await prisma.structureNode.create({ data: { projectId: project.id, type: "SCENE", title: "S1" } });
            return { project, scene };
        }

        it("refuses every coaching tool and peer review on another user's project", async () => {
            const { project, scene } = await setup();
            const projectId = project.id;
            const sceneId = scene.id;
            const run = vi.spyOn(PeerReviewController, "run").mockResolvedValue({} as never);
            try {
                await expectDeniedForB([
                    ["get_plot_thread_status", { projectId }],
                    ["get_scene_focus", { sceneId }],
                    ["get_manuscript_context", { projectId }],
                    ["get_consistency_context", { projectId, sceneId }],
                    ["cross_reference_story_bible", { projectId, sceneId }],
                    ["get_voice_context", { projectId, sceneId }],
                    ["run_peer_review", { projectId }],
                ]);
                expect(run).not.toHaveBeenCalled();
            } finally {
                run.mockRestore();
            }
        });

        it("lets the owner focus their own scene", async () => {
            const { scene } = await setup();
            const focus = await readAsA("get_scene_focus", { sceneId: scene.id });
            expect(focus.scene.id).toBe(scene.id);
        });
    });

    describe("story objects and relationships", () => {
        it("refuses story object and relationship tools on another user's project and leaks nothing", async () => {
            const project = await prisma.project.create({ data: { title: "P", userId: "owner-a" } });
            const projectId = project.id;
            const hero = await prisma.storyObject.create({
                data: { projectId, type: "CHARACTER", name: "Hero", description: "Secret backstory" },
            });
            const rival = await prisma.storyObject.create({ data: { projectId, type: "CHARACTER", name: "Rival" } });
            const objectId = hero.id;
            const { contentHash } = await readAsA("get_story_object", { objectId });
            const readObjects = () => prisma.storyObject.findMany({ where: { projectId }, orderBy: { name: "asc" } });
            const before = await readObjects();

            const texts = await expectDeniedForB([
                ["list_story_objects", { projectId, limit: 50, offset: 0 }],
                ["get_story_object", { objectId }],
                ["create_story_object", { projectId, type: "CHARACTER", name: "Intruder" }],
                ["update_story_object", { objectId, contentHash, name: "Hijacked" }],
                ["delete_story_object", { objectId }],
                ["batch_create_story_objects", { projectId, objects: [{ type: "CHARACTER", name: "Intruder" }] }],
                ["list_relationships", { projectId }],
                ["create_relationship", { projectId, type: "RELATED_TO", fromObjectId: hero.id, toObjectId: rival.id }],
            ]);

            for (const text of texts) expect(text).not.toContain("Secret backstory");
            expect(await readObjects()).toEqual(before);
            expect(await prisma.relationship.count()).toBe(0);
        });
    });

    describe("projects and exports", () => {
        it("refuses reading, updating and exporting another user's project", async () => {
            const project = await prisma.project.create({ data: { title: "A's book", userId: "owner-a" } });
            const projectId = project.id;
            const { contentHash } = await readAsA("get_project", { projectId });

            await expectDeniedForB([
                ["get_project", { projectId }],
                ["update_project", { projectId, contentHash, title: "Hijacked" }],
                ["export_manuscript", { projectId }],
                ["export_story_bible", { projectId }],
                ["export_hashnode", { projectId }],
                ["get_project_summary", { projectId }],
            ]);

            expect(await prisma.project.findUniqueOrThrow({ where: { id: projectId } })).toMatchObject({ title: "A's book" });
        });

        it("lists only the caller's own projects", async () => {
            const projectA = await prisma.project.create({ data: { title: "PA", userId: "owner-a" } });
            const projectB = await prisma.project.create({ data: { title: "PB", userId: "owner-b" } });

            for (const [userId, own] of [["owner-a", projectA], ["owner-b", projectB]] as const) {
                const result = await callTool(userId, "list_projects", { limit: 20, offset: 0 });
                const listed = JSON.parse(result.content[0].text);
                expect(listed.projects.map((p: { id: string }) => p.id)).toEqual([own.id]);
                expect(listed.total).toBe(1);
            }
        });
    });
});
