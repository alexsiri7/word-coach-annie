import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock all heavy dependencies to avoid DB/filesystem calls
vi.mock("../mcp/tools/projects", () => ({
  listProjects: vi.fn(async () => []),
  getProject: vi.fn(async () => ({})),
  createProject: vi.fn(async () => ({ id: "p1" })),
  updateProject: vi.fn(async () => ({ id: "p1" })),
}));

vi.mock("../mcp/tools/structure", () => ({
  getOutline: vi.fn(async () => []),
  createNode: vi.fn(async () => ({ id: "n1" })),
  updateNode: vi.fn(async () => ({ id: "n1" })),
  deleteNode: vi.fn(async () => ({ deleted: true })),
  readSceneContent: vi.fn(async () => ({ content: "" })),
  writeSceneContent: vi.fn(async () => ({})),
  writeSceneContentFromBlocks: vi.fn(async () => ({})),
  updateParagraph: vi.fn(async () => ({})),
  insertBeat: vi.fn(async () => ({})),
  deleteBeat: vi.fn(async () => ({})),
  getSceneVersions: vi.fn(async () => []),
  restoreSceneVersion: vi.fn(async () => ({})),
  addAnnotation: vi.fn(async () => ({})),
  updateAnnotation: vi.fn(async () => ({})),
  deleteAnnotation: vi.fn(async () => ({})),
  resolveAnnotation: vi.fn(async () => ({})),
  getOpenAnnotations: vi.fn(async () => []),
  batchCreateNodes: vi.fn(async () => ({})),
  batchUpdateNodes: vi.fn(async () => ({})),
  batchDeleteNodes: vi.fn(async () => ({})),
}));

vi.mock("../mcp/tools/story-objects", () => ({
  listStoryObjects: vi.fn(async () => []),
  getStoryObject: vi.fn(async () => ({})),
  createStoryObject: vi.fn(async () => ({})),
  updateStoryObject: vi.fn(async () => ({})),
  deleteStoryObject: vi.fn(async () => ({ deleted: true })),
  batchCreateStoryObjects: vi.fn(async () => ({})),
  batchUpdateStoryObjects: vi.fn(async () => ({})),
  batchDeleteStoryObjects: vi.fn(async () => ({})),
}));

vi.mock("../mcp/tools/writing-tasks", () => ({
  listWritingTasks: vi.fn(async () => []),
  createWritingTask: vi.fn(async () => ({})),
  completeWritingTask: vi.fn(async () => ({})),
  updateWritingTask: vi.fn(async () => ({})),
}));

vi.mock("../mcp/tools/relationships", () => ({
  listRelationships: vi.fn(async () => []),
  createRelationship: vi.fn(async () => ({})),
  deleteRelationship: vi.fn(async () => ({ deleted: true })),
}));

vi.mock("../mcp/tools/export", () => ({
  exportManuscript: vi.fn(async () => ""),
  exportStoryBible: vi.fn(async () => ""),
  exportHashnode: vi.fn(async () => ""),
  getProjectSummary: vi.fn(async () => ({})),
}));

vi.mock("../mcp/tools/universes", () => ({
  listUniverses: vi.fn(async () => []),
  getUniverse: vi.fn(async () => ({})),
  createUniverse: vi.fn(async () => ({})),
  updateUniverse: vi.fn(async () => ({})),
  deleteUniverse: vi.fn(async () => ({ deleted: true })),
  listWorldObjects: vi.fn(async () => []),
  getWorldObject: vi.fn(async () => ({})),
  createWorldObject: vi.fn(async () => ({})),
  updateWorldObject: vi.fn(async () => ({})),
  deleteWorldObject: vi.fn(async () => ({ deleted: true })),
  addTimelineEntry: vi.fn(async () => ({})),
  updateTimelineEntry: vi.fn(async () => ({})),
  deleteTimelineEntry: vi.fn(async () => ({ deleted: true })),
  reorderTimelineEntries: vi.fn(async () => ({})),
  transferStoryObjectToUniverse: vi.fn(async () => ({})),
  linkProjectToUniverse: vi.fn(async () => ({})),
  unlinkProjectFromUniverse: vi.fn(async () => ({})),
}));

vi.mock("../mcp/tools/coaching", () => ({
  getPlotThreadStatus: vi.fn(async () => ({})),
  getSceneFocus: vi.fn(async () => ({
    scene: { id: "s1", title: "S1", status: "DRAFT", projectId: "p1", synopsis: "", projectTitle: "Test", wordCount: 0, chapterTitle: null, prevScene: null, nextScene: null },
    relatedElements: [],
    annotations: [],
    timelineScenes: [],
  })),
  getManuscriptContext: vi.fn(async () => ({})),
  getConsistencyContext: vi.fn(async () => ({})),
  getVoiceContext: vi.fn(async () => ({})),
  getStoryBibleCrossReference: vi.fn(async () => ({})),
}));

vi.mock("../mcp/skills", () => ({
  loadSkill: vi.fn(() => null),
  listSkills: vi.fn(() => []),
}));

vi.mock("@/lib/telemetry", () => ({
  getTracer: vi.fn(() => ({
    startActiveSpan: vi.fn((_name: string, fn: (span: unknown) => unknown) =>
      fn({ setAttribute: vi.fn(), setStatus: vi.fn(), end: vi.fn() })
    ),
  })),
}));

vi.mock("@/lib/logger", () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    peerReview: { findMany: vi.fn(async () => []) },
    project: { findFirst: vi.fn(async () => ({ id: "p1" })) },
    structureNode: { findUnique: vi.fn(async () => ({ projectId: "p1" })) },
    storyObject: { findUnique: vi.fn(async () => ({ projectId: "p1" })) },
    relationship: { findUnique: vi.fn(async () => ({ fromNode: { projectId: "p1" }, toNode: null, fromObject: null, toObject: null, fromWorldObject: null, toWorldObject: null })) },
  },
}));

vi.mock("@/lib/ai/peer-review-service", () => ({
  runPeerReview: vi.fn(async () => ({})),
}));

vi.mock("@/lib/review-personas", () => ({
  REVIEW_PERSONAS: {},
}));

vi.mock("../lib/controllers/google-auth", () => ({
  GoogleAuthController: {
    getStatus: vi.fn(async () => ({ connected: false })),
    getAuthUrl: vi.fn(() => "https://example.com/auth"),
    handleCallback: vi.fn(async () => {}),
    disconnect: vi.fn(async () => {}),
  },
}));

vi.mock("../lib/export/google-docs-exporter", () => ({
  GoogleDocsExporter: {
    exportToGoogleDocs: vi.fn(async () => ({ googleDocUrl: "https://docs.google.com/test" })),
  },
}));

import { deleteBeat, deleteNode, getOutline, restoreSceneVersion } from "../mcp/tools/structure";
import { listProjects } from "../mcp/tools/projects";
import { deleteRelationship } from "../mcp/tools/relationships";
import { prisma } from "@/lib/db";

/** Access internal tool registry from McpServer */
function getToolHandler(server: unknown, name: string) {
  const tools = (server as { _registeredTools: Record<string, { handler: (...args: unknown[]) => Promise<unknown> }> })._registeredTools;
  return tools[name];
}

describe("MCP destructive tool gating", () => {
  let origEnv: string | undefined;

  beforeEach(() => {
    origEnv = process.env.MCP_ALLOW_DESTRUCTIVE;
    vi.clearAllMocks();
    vi.resetModules();
  });

  afterEach(() => {
    if (origEnv !== undefined) process.env.MCP_ALLOW_DESTRUCTIVE = origEnv;
    else delete process.env.MCP_ALLOW_DESTRUCTIVE;
  });

  it("blocks destructive tools when allowDestructive=false", async () => {
    const { createServer } = await import("../mcp/index");
    const server = createServer({ allowDestructive: false });

    const tool = getToolHandler(server, "delete_node");
    expect(tool).toBeDefined();

    const result = await tool.handler({ nodeId: "test-id" }) as { isError?: boolean; content: Array<{ text: string }> };
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("destructive tool is disabled");
    expect(deleteNode).not.toHaveBeenCalled();
  });

  it("allows destructive tools when allowDestructive=true", async () => {
    const { createServer } = await import("../mcp/index");
    const server = createServer({ allowDestructive: true });

    const tool = getToolHandler(server, "delete_node");
    expect(tool).toBeDefined();

    await tool.handler({ nodeId: "test-id" });
    expect(deleteNode).toHaveBeenCalledWith("test-id");
  });

  it("defaults to blocking when env MCP_ALLOW_DESTRUCTIVE is unset", async () => {
    delete process.env.MCP_ALLOW_DESTRUCTIVE;
    const { createServer } = await import("../mcp/index");
    const server = createServer();

    const tool = getToolHandler(server, "delete_node");
    expect(tool).toBeDefined();

    const result = await tool.handler({ nodeId: "test-id" }) as { isError?: boolean; content: Array<{ text: string }> };
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("destructive tool is disabled");
    expect(deleteNode).not.toHaveBeenCalled();
  });

  it("respects MCP_ALLOW_DESTRUCTIVE=true env when no option provided", async () => {
    process.env.MCP_ALLOW_DESTRUCTIVE = "true";
    const { createServer } = await import("../mcp/index");
    const server = createServer();

    const tool = getToolHandler(server, "delete_relationship");
    expect(tool).toBeDefined();

    await tool.handler({ relationshipId: "rel-1" });
    expect(deleteRelationship).toHaveBeenCalledWith("rel-1");
  });

  it("delete_beat works when MCP_ALLOW_DESTRUCTIVE is unset, since restore_scene_version undoes it", async () => {
    delete process.env.MCP_ALLOW_DESTRUCTIVE;
    const { createServer } = await import("../mcp/index");
    const server = createServer();

    const result = await getToolHandler(server, "delete_beat").handler({ nodeId: "n1", index: 2, paragraphContentHash: "h" }) as { isError?: boolean };
    expect(result.isError).toBeUndefined();
    expect(deleteBeat).toHaveBeenCalledWith("n1", 2, "h", undefined);
  });

  it("restore_scene_version works when MCP_ALLOW_DESTRUCTIVE is unset, since it is the recovery path for scene edits", async () => {
    delete process.env.MCP_ALLOW_DESTRUCTIVE;
    const { createServer } = await import("../mcp/index");
    const server = createServer();

    const result = await getToolHandler(server, "restore_scene_version").handler({ nodeId: "n1", versionId: "v1" }) as { isError?: boolean };
    expect(result.isError).toBeUndefined();
    expect(restoreSceneVersion).toHaveBeenCalledWith("n1", "v1");
  });

  it("non-destructive tools work regardless of allowDestructive=false", async () => {
    const { createServer } = await import("../mcp/index");
    const server = createServer({ allowDestructive: false });

    const tool = getToolHandler(server, "list_projects");
    expect(tool).toBeDefined();

    const result = await tool.handler({}) as { content: Array<{ text: string }>; isError?: boolean };
    expect(result.content).toBeDefined();
    expect(listProjects).toHaveBeenCalled();
    expect(result.isError).toBeUndefined();
  });
});

describe("MCP project ownership checks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("rejects access when userId does not own the project", async () => {
    // Override the default mock to simulate ownership check failure
    vi.mocked(prisma.project.findFirst).mockResolvedValueOnce(null);

    const { createServer } = await import("../mcp/index");
    const server = createServer({ userId: "other-user" });

    const tool = getToolHandler(server, "get_outline");
    expect(tool).toBeDefined();

    const result = await tool.handler({ projectId: "p1" }) as { isError?: boolean; content: Array<{ text: string }> };
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Project not found or access denied");
    expect(getOutline).not.toHaveBeenCalled();
    const { logger } = await import("@/lib/logger");
    expect(logger.warn).toHaveBeenCalledOnce();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("lets an unexpected error out of the handler, so Sentry's MCP instrumentation reports it", async () => {
    const failure = new Error("connection reset");
    vi.mocked(getOutline).mockRejectedValueOnce(failure);

    const { createServer } = await import("../mcp/index");
    const server = createServer({ userId: null });

    await expect(getToolHandler(server, "get_outline").handler({ projectId: "p1" })).rejects.toBe(failure);
  });

  it("rejects delete_beat on a scene in a project the user does not own", async () => {
    vi.mocked(prisma.project.findFirst).mockResolvedValueOnce(null);

    const { createServer } = await import("../mcp/index");
    const server = createServer({ userId: "other-user" });

    const result = await getToolHandler(server, "delete_beat").handler({ nodeId: "n1", index: 0, paragraphContentHash: "h" }) as { isError?: boolean; content: Array<{ text: string }> };
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("access denied");
    expect(deleteBeat).not.toHaveBeenCalled();
  });

  it("allows access when userId is null (single-user mode)", async () => {
    const { createServer } = await import("../mcp/index");
    const server = createServer({ userId: null });

    const tool = getToolHandler(server, "get_outline");
    expect(tool).toBeDefined();

    const result = await tool.handler({ projectId: "p1" }) as { isError?: boolean; content: Array<{ text: string }> };
    expect(result.isError).toBeUndefined();
  });

  it("allows access when userId owns the project", async () => {
    // Default mock returns { id: "p1" } — ownership passes
    const { createServer } = await import("../mcp/index");
    const server = createServer({ userId: "owner-user" });

    const tool = getToolHandler(server, "get_outline");
    expect(tool).toBeDefined();

    const result = await tool.handler({ projectId: "p1" }) as { isError?: boolean; content: Array<{ text: string }> };
    expect(result.isError).toBeUndefined();
  });
});
