import { describe, it, expect, vi, beforeEach } from "vitest";
import { testPrisma } from "./setup";

// ── Mocks ─────────────────────────────────────────────────────────────────────

vi.mock("@/lib/api-auth", () => ({
  getCurrentUserId: vi.fn(() => null),
  verifyProjectWriteAccess: vi.fn(async () => ({ authorized: true })),
}));

vi.mock("@/lib/ai/adk-agent", () => ({
  runChatAgent: vi.fn(async () => ({
    finalContent: "Annie says hello!",
    toolLog: [],
  })),
  runSimpleCompletion: vi.fn(async () => "Draft and Revision"),
}));

vi.mock("@/lib/ai/settings", () => ({
  getAiConfig: vi.fn(async () => ({ apiKey: "test-key", model: "test-model" })),
  getAiPreferences: vi.fn(async () => ({})),
  buildPreferenceInstructions: vi.fn(() => ""),
  getCompressionSettings: vi.fn(async () => ({
    chatWindowSize: 5,
    messagesUntilCompression: 15,
    compressionModel: "",
  })),
}));

vi.mock("@/lib/ai/chat-compression", () => ({
  compressConversation: vi.fn(async () => undefined),
}));

vi.mock("@/lib/logger", () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

vi.mock("@/lib/controllers/coaching", () => ({
  getSceneFocus: vi.fn(),
}));

vi.mock("@/mcp/skills", () => ({
  loadSkill: vi.fn(),
  listSkills: vi.fn(async () => []),
}));

import { getCurrentUserId, verifyProjectWriteAccess } from "@/lib/api-auth";
import { runChatAgent, runSimpleCompletion } from "@/lib/ai/adk-agent";
import { compressConversation } from "@/lib/ai/chat-compression";
import { logger } from "@/lib/logger";
import { getSceneFocus } from "@/lib/controllers/coaching";
import { loadSkill } from "@/mcp/skills";
import { NextRequest } from "next/server";
import type { ChatMessage } from "@prisma/client";

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeGetRequest(conversationId?: string): NextRequest {
  const url = conversationId
    ? `http://localhost/api/chat?conversationId=${conversationId}`
    : "http://localhost/api/chat";
  return new NextRequest(url, { method: "GET" });
}

function makePostRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest("http://localhost/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function makeDeleteRequest(conversationId?: string): NextRequest {
  const url = conversationId
    ? `http://localhost/api/chat?conversationId=${conversationId}`
    : "http://localhost/api/chat";
  return new NextRequest(url, { method: "DELETE" });
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("POST /api/chat", () => {
  let conversationId: string;

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.mocked(getCurrentUserId).mockReturnValue(null);
    vi.mocked(verifyProjectWriteAccess).mockResolvedValue({ authorized: true } as never);

    const project = await testPrisma.project.create({
      data: { title: "Test Novel", author: "Author" },
    });
    const conversation = await testPrisma.conversation.create({
      data: { projectId: project.id, title: "Test chat" },
    });
    conversationId = conversation.id;
  });

  it("returns 400 when conversationId is missing", async () => {
    const { POST } = await import("@/app/api/chat/route");
    const res = await POST(makePostRequest({ message: "hi" }));
    expect(res.status).toBe(400);
  });

  it("returns 400 when message is missing", async () => {
    const { POST } = await import("@/app/api/chat/route");
    const res = await POST(makePostRequest({ conversationId }));
    expect(res.status).toBe(400);
  });

  it("returns 400, not 500, when conversationId is not a string", async () => {
    const { POST } = await import("@/app/api/chat/route");
    const res = await POST(makePostRequest({ conversationId: 5, message: "hi" }));
    expect(res.status).toBe(400);
  });

  it("returns 403 for unauthorized user", async () => {
    const mockResponse = new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 });
    vi.mocked(verifyProjectWriteAccess).mockResolvedValue({
      authorized: false,
      response: mockResponse,
    } as never);

    const { POST } = await import("@/app/api/chat/route");
    const res = await POST(makePostRequest({ conversationId, message: "hi" }));
    expect(res.status).toBe(403);
  });

  it("returns streaming response for valid input", async () => {
    const { POST } = await import("@/app/api/chat/route");
    const res = await POST(makePostRequest({ conversationId, message: "Help with chapter 1" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/event-stream");
  });

  it("runs the agent when sceneContext is exactly at its 10,000 char limit", async () => {
    const { POST } = await import("@/app/api/chat/route");
    const res = await POST(makePostRequest({ conversationId, message: "hi", sceneContext: "a".repeat(10_000) }));
    expect(res.status).toBe(200);
    expect(runChatAgent).toHaveBeenCalledOnce();
  });

  it("passes a toolContext pinned to the conversation's project and caller identity", async () => {
    vi.mocked(getCurrentUserId).mockReturnValue("user-1");
    vi.mocked(verifyProjectWriteAccess).mockResolvedValue({ authorized: true, role: "OWNER" } as never);

    const { POST } = await import("@/app/api/chat/route");
    const req = new NextRequest("http://localhost/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json", "x-user-email": "user1@example.com" },
      body: JSON.stringify({ conversationId, message: "hi" }),
    });
    await POST(req);

    const call = vi.mocked(runChatAgent).mock.lastCall![0];
    const conversation = await testPrisma.conversation.findUniqueOrThrow({ where: { id: conversationId } });
    expect(call.toolContext).toEqual({
      userId: "user-1",
      userEmail: "user1@example.com",
      projectId: conversation.projectId,
      role: "OWNER",
    });
  });

  it("sanitizes user message before saving", async () => {
    const { POST } = await import("@/app/api/chat/route");
    await POST(makePostRequest({ conversationId, message: "<script>alert('xss')</script>Hello" }));

    const messages = await testPrisma.chatMessage.findMany({ where: { conversationId } });
    const userMsg = messages.find((m) => m.role === "user");
    expect(userMsg).toBeDefined();
    expect(userMsg!.content).not.toContain("<script>");
  });

  it("includes shared universe section in system prompt when project has universeId", async () => {
    const universe = await testPrisma.universe.create({
      data: { title: "The Realm", description: "A vast shared world" },
    });
    const wo = await testPrisma.worldObject.create({
      data: {
        universeId: universe.id,
        type: "CHARACTER",
        name: "The Hero",
        description: "An ancient champion",
      },
    });
    await testPrisma.worldObjectTimelineEntry.create({
      data: {
        worldObjectId: wo.id,
        label: "Origin",
        description: "Born of fire",
        orderIndex: 0,
      },
    });
    const linkedProject = await testPrisma.project.create({
      data: { title: "Linked Novel", author: "Author", universeId: universe.id },
    });
    const linkedConversation = await testPrisma.conversation.create({
      data: { projectId: linkedProject.id, title: "Chat" },
    });

    const { POST } = await import("@/app/api/chat/route");
    await POST(makePostRequest({ conversationId: linkedConversation.id, message: "Tell me about the Hero" }));

    const call = vi.mocked(runChatAgent).mock.lastCall![0];
    expect(call.systemPrompt).toContain("Shared Universe");
    expect(call.systemPrompt).toContain("<universe-title>The Realm</universe-title>");
    expect(call.systemPrompt).toContain("The Hero");
    expect(call.systemPrompt).toContain("[Origin]");
  });

  it("includes world objects without timeline entries without brackets", async () => {
    const universe = await testPrisma.universe.create({
      data: { title: "The Realm", description: "A vast shared world" },
    });
    const wo1 = await testPrisma.worldObject.create({
      data: { universeId: universe.id, type: "CHARACTER", name: "The Hero", description: "An ancient champion" },
    });
    await testPrisma.worldObjectTimelineEntry.create({
      data: { worldObjectId: wo1.id, label: "Origin", description: "Born of fire", orderIndex: 0 },
    });
    await testPrisma.worldObject.create({
      data: { universeId: universe.id, type: "CHARACTER", name: "The Sidekick", description: "A plucky companion" },
    });
    const linkedProject = await testPrisma.project.create({
      data: { title: "Linked Novel", author: "Author", universeId: universe.id },
    });
    const linkedConversation = await testPrisma.conversation.create({
      data: { projectId: linkedProject.id, title: "Chat" },
    });

    const { POST } = await import("@/app/api/chat/route");
    await POST(makePostRequest({ conversationId: linkedConversation.id, message: "Hello" }));

    const call = vi.mocked(runChatAgent).mock.lastCall![0];
    expect(call.systemPrompt).toContain("The Hero");
    expect(call.systemPrompt).toContain("[Origin]");
    expect(call.systemPrompt).toContain("The Sidekick");
    expect(call.systemPrompt).not.toMatch(/The Sidekick[\s\S]*?\[/);
  });

  it("omits universe section when linked universe has no world objects", async () => {
    const emptyUniverse = await testPrisma.universe.create({
      data: { title: "Empty World", description: "" },
    });
    const linkedProject = await testPrisma.project.create({
      data: { title: "Sparse Novel", author: "Author", universeId: emptyUniverse.id },
    });
    const linkedConversation = await testPrisma.conversation.create({
      data: { projectId: linkedProject.id, title: "Chat" },
    });

    const { POST } = await import("@/app/api/chat/route");
    await POST(makePostRequest({ conversationId: linkedConversation.id, message: "hello" }));

    const call = vi.mocked(runChatAgent).mock.lastCall![0];
    expect(call.systemPrompt).not.toContain("Shared Universe");
  });
});

describe("POST /api/chat — auto-title", () => {
  let projectId: string;
  let conversationId: string;

  async function drainStream(res: Response) {
    const reader = res.body!.getReader();
    while (!(await reader.read()).done) {}
    // Allow the fire-and-forget auto-title IIFE to settle.
    // The chain involves multiple awaited DB queries plus runSimpleCompletion.
    // Give the IIFE time to schedule before we start polling.
    await new Promise((r) => setTimeout(r, 50));
    // Now poll until all mock calls have settled (or timeout).
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline) {
      const results = vi.mocked(runSimpleCompletion).mock.settledResults;
      const calls = vi.mocked(runSimpleCompletion).mock.calls.length;
      if (calls > 0 && results.length === calls) break;
      await new Promise((r) => setTimeout(r, 5));
    }
    // A fulfilled completion still has to be written to the conversation's
    // title — wait for that write to land too, instead of racing it.
    const lastResult = vi.mocked(runSimpleCompletion).mock.settledResults.at(-1);
    if (lastResult?.type === "fulfilled") {
      const writeDeadline = Date.now() + 2000;
      while (Date.now() < writeDeadline) {
        const conv = await testPrisma.conversation.findUnique({ where: { id: conversationId } });
        if (conv?.title !== "New chat") break;
        await new Promise((r) => setTimeout(r, 5));
      }
    }
  }

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.mocked(getCurrentUserId).mockReturnValue(null);
    vi.mocked(verifyProjectWriteAccess).mockResolvedValue({ authorized: true } as never);
    vi.mocked(runSimpleCompletion).mockResolvedValue("Generated title");

    const project = await testPrisma.project.create({
      data: { title: "Auto-title Test", author: "Author" },
    });
    projectId = project.id;
    const conversation = await testPrisma.conversation.create({
      data: { projectId, title: "New chat" },
    });
    conversationId = conversation.id;
  });

  it("auto-titles the conversation on first assistant reply", async () => {
    const { POST } = await import("@/app/api/chat/route");
    const res = await POST(makePostRequest({ conversationId, message: "Help me outline" }));
    await drainStream(res);

    expect(runSimpleCompletion).toHaveBeenCalledTimes(1);
    const updated = await testPrisma.conversation.findUnique({ where: { id: conversationId } });
    expect(updated!.title).toBe("Generated title");
  });

  it("does NOT auto-title when conversation already has a custom title", async () => {
    await testPrisma.conversation.update({
      where: { id: conversationId },
      data: { title: "User-renamed thread" },
    });

    const { POST } = await import("@/app/api/chat/route");
    const res = await POST(makePostRequest({ conversationId, message: "Another message" }));
    await drainStream(res);

    expect(runSimpleCompletion).not.toHaveBeenCalled();
    const after = await testPrisma.conversation.findUnique({ where: { id: conversationId } });
    expect(after!.title).toBe("User-renamed thread");
  });

  it("does NOT auto-title on the second assistant reply", async () => {
    await testPrisma.chatMessage.create({
      data: { conversationId, role: "assistant", content: "earlier reply" },
    });

    const { POST } = await import("@/app/api/chat/route");
    const res = await POST(makePostRequest({ conversationId, message: "Follow-up" }));
    await drainStream(res);

    expect(runSimpleCompletion).not.toHaveBeenCalled();
  });

  it("strips wrapping quotes and clamps to 100 chars", async () => {
    vi.mocked(runSimpleCompletion).mockResolvedValueOnce(`"${"x".repeat(150)}"`);

    const { POST } = await import("@/app/api/chat/route");
    const res = await POST(makePostRequest({ conversationId, message: "Long titler" }));
    await drainStream(res);

    const updated = await testPrisma.conversation.findUnique({ where: { id: conversationId } });
    expect(updated!.title).toHaveLength(100);
    expect(updated!.title.startsWith('"')).toBe(false);
    expect(updated!.title.endsWith('"')).toBe(false);
  });

  it("leaves title unchanged and logs when runSimpleCompletion rejects", async () => {
    vi.mocked(runSimpleCompletion).mockRejectedValueOnce(new Error("rate limited"));

    const { POST } = await import("@/app/api/chat/route");
    const res = await POST(makePostRequest({ conversationId, message: "Will fail to title" }));
    await drainStream(res);

    const updated = await testPrisma.conversation.findUnique({ where: { id: conversationId } });
    expect(updated!.title).toBe("New chat");
    expect(vi.mocked(logger).error).toHaveBeenCalledWith(
      "autoTitle failed",
      expect.objectContaining({ conversationId }),
    );
  });
});

describe("GET /api/chat", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getCurrentUserId).mockReturnValue(null);
    vi.mocked(verifyProjectWriteAccess).mockResolvedValue({ authorized: true } as never);
  });

  it("returns 400 without conversationId", async () => {
    const { GET } = await import("@/app/api/chat/route");
    const res = await GET(makeGetRequest());
    expect(res.status).toBe(400);
  });

  it("returns conversation and chat history", async () => {
    const project = await testPrisma.project.create({
      data: { title: "Chat Test", author: "Author" },
    });
    const conversation = await testPrisma.conversation.create({
      data: { projectId: project.id, title: "Test chat" },
    });
    await testPrisma.chatMessage.create({
      data: { conversationId: conversation.id, role: "user", content: "Hello" },
    });

    const { GET } = await import("@/app/api/chat/route");
    const res = await GET(makeGetRequest(conversation.id));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.conversation).toBeDefined();
    expect(body.messages).toHaveLength(1);
    expect(body.messages[0].content).toBe("Hello");
  });

  it("does not expose the project row to an EDITOR collaborator", async () => {
    const owner = await testPrisma.user.create({
      data: { email: "owner@test.com", googleId: "g-owner" },
    });
    const universe = await testPrisma.universe.create({ data: { title: "Owner's Realm" } });
    const project = await testPrisma.project.create({
      data: { title: "Shared Novel", userId: owner.id, universeId: universe.id },
    });
    const conversation = await testPrisma.conversation.create({
      data: { projectId: project.id, title: "Test chat" },
    });
    vi.mocked(getCurrentUserId).mockReturnValue("editor-user");
    vi.mocked(verifyProjectWriteAccess).mockResolvedValue({ authorized: true, role: "EDITOR" } as never);

    const { GET } = await import("@/app/api/chat/route");
    for (const res of [
      await GET(makeGetRequest(conversation.id)),
      await GET(new NextRequest(`http://localhost/api/chat?projectId=${project.id}`)),
    ]) {
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.conversation.id).toBe(conversation.id);
      expect(body.conversation).not.toHaveProperty("project");
      expect(JSON.stringify(body)).not.toContain(owner.id);
      expect(JSON.stringify(body)).not.toContain(universe.id);
    }
  });

  it("does not create a conversation when a project has none yet (GET is read-only)", async () => {
    const owner = await testPrisma.user.create({
      data: { email: "owner@test.com", googleId: "g-owner" },
    });
    const universe = await testPrisma.universe.create({ data: { title: "Owner's Realm" } });
    const project = await testPrisma.project.create({
      data: { title: "Shared Novel", userId: owner.id, universeId: universe.id },
    });
    vi.mocked(getCurrentUserId).mockReturnValue("editor-user");
    vi.mocked(verifyProjectWriteAccess).mockResolvedValue({ authorized: true, role: "EDITOR" } as never);

    const { GET } = await import("@/app/api/chat/route");
    const res = await GET(new NextRequest(`http://localhost/api/chat?projectId=${project.id}`));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(await testPrisma.conversation.count({ where: { projectId: project.id } })).toBe(0);
    expect(body.conversation).toBeNull();
    expect(body.messages).toEqual([]);
  });
});

describe("DELETE /api/chat", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getCurrentUserId).mockReturnValue(null);
    vi.mocked(verifyProjectWriteAccess).mockResolvedValue({ authorized: true } as never);
  });

  it("clears chat messages and returns 200", async () => {
    const project = await testPrisma.project.create({
      data: { title: "Del Test", author: "Author" },
    });
    const conversation = await testPrisma.conversation.create({
      data: { projectId: project.id, title: "Test chat" },
    });
    await testPrisma.chatMessage.create({
      data: { conversationId: conversation.id, role: "user", content: "old msg" },
    });

    const { DELETE } = await import("@/app/api/chat/route");
    const res = await DELETE(makeDeleteRequest(conversation.id));
    expect(res.status).toBe(200);

    const remaining = await testPrisma.chatMessage.findMany({ where: { conversationId: conversation.id } });
    expect(remaining).toHaveLength(0);
  });

  it("clears the conversation summary so the next POST sends no prior summary", async () => {
    const project = await testPrisma.project.create({
      data: { title: "Del Summary Test", author: "Author" },
    });
    const conversation = await testPrisma.conversation.create({
      data: { projectId: project.id, title: "Test chat" },
    });
    const pivot = await testPrisma.chatMessage.create({
      data: { conversationId: conversation.id, role: "user", content: "old msg" },
    });
    await testPrisma.conversation.update({
      where: { id: conversation.id },
      data: { summary: "The writer killed off Marcus.", summarizedThroughMessageId: pivot.id },
    });

    const { DELETE, POST } = await import("@/app/api/chat/route");
    const res = await DELETE(makeDeleteRequest(conversation.id));
    expect(res.status).toBe(200);

    const cleared = await testPrisma.conversation.findUniqueOrThrow({ where: { id: conversation.id } });
    expect(cleared.summary).toBeNull();
    expect(cleared.summarizedThroughMessageId).toBeNull();

    await POST(makePostRequest({ conversationId: conversation.id, message: "fresh start" }));
    const call = vi.mocked(runChatAgent).mock.lastCall![0];
    expect(call.systemPrompt).not.toContain("Conversation so far");
    expect(call.systemPrompt).not.toContain("Marcus");
  });

  it("discards a summary from a compression that was running when history was cleared", async () => {
    const { compressConversation: realCompress } = await vi.importActual<
      typeof import("@/lib/ai/chat-compression")
    >("@/lib/ai/chat-compression");
    const project = await testPrisma.project.create({
      data: { title: "Del Race Test", author: "Author" },
    });
    const conversation = await testPrisma.conversation.create({
      data: { projectId: project.id, title: "Test chat" },
    });
    const messages = [];
    for (let i = 0; i < 8; i++) {
      messages.push(
        await testPrisma.chatMessage.create({
          data: { conversationId: conversation.id, role: "user", content: `msg ${i}` },
        })
      );
    }

    const { DELETE } = await import("@/app/api/chat/route");
    vi.mocked(runSimpleCompletion).mockImplementationOnce(async () => {
      await DELETE(makeDeleteRequest(conversation.id));
      return "Summary of the cleared chat.";
    });

    await realCompress(
      conversation,
      messages,
      { chatWindowSize: 5, messagesUntilCompression: 15, compressionModel: "" },
      { apiKey: "test-key", model: "test-model" }
    );

    const after = await testPrisma.conversation.findUniqueOrThrow({ where: { id: conversation.id } });
    expect(after.summary).toBeNull();
    expect(after.summarizedThroughMessageId).toBeNull();
  });

  it("discards a summary whose write lands while the clear's transaction is still open", async () => {
    const { compressConversation: realCompress } = await vi.importActual<
      typeof import("@/lib/ai/chat-compression")
    >("@/lib/ai/chat-compression");
    const project = await testPrisma.project.create({
      data: { title: "Del Race Tx Test", author: "Author" },
    });
    const conversation = await testPrisma.conversation.create({
      data: { projectId: project.id, title: "Test chat" },
    });
    const messages: ChatMessage[] = [];
    for (let i = 0; i < 8; i++) {
      messages.push(
        await testPrisma.chatMessage.create({
          data: { conversationId: conversation.id, role: "user", content: `msg ${i}` },
        })
      );
    }

    // Same writes as DELETE /api/chat, held open so the compression write
    // has to wait on the clear's row locks before it can run.
    let compression: Promise<void> | undefined;
    await testPrisma.$transaction(async (tx) => {
      await tx.chatMessage.deleteMany({ where: { conversationId: conversation.id } });
      await tx.conversation.update({
        where: { id: conversation.id },
        data: { summary: null, summarizedThroughMessageId: null },
      });
      compression = realCompress(
        conversation,
        messages,
        { chatWindowSize: 5, messagesUntilCompression: 15, compressionModel: "" },
        { apiKey: "test-key", model: "test-model" }
      );
      await vi.waitFor(async () => {
        const [{ n }] = await testPrisma.$queryRaw<{ n: bigint }[]>`
          SELECT count(*) AS n FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'`;
        expect(n).toBeGreaterThan(BigInt(0));
      }, { timeout: 5_000, interval: 20 });
    });
    await compression;

    const after = await testPrisma.conversation.findUniqueOrThrow({ where: { id: conversation.id } });
    expect(after.summary).toBeNull();
    expect(after.summarizedThroughMessageId).toBeNull();
  });
});

describe("POST /api/chat — reviewSceneId skill routing", () => {
  let projectId: string;
  let conversationId: string;

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.mocked(getCurrentUserId).mockReturnValue(null);
    vi.mocked(verifyProjectWriteAccess).mockResolvedValue({ authorized: true } as never);
    vi.mocked(loadSkill).mockReturnValue(null);

    const project = await testPrisma.project.create({
      data: { title: "Review Test", author: "Author" },
    });
    projectId = project.id;
    const conversation = await testPrisma.conversation.create({
      data: { projectId, title: "Review chat" },
    });
    conversationId = conversation.id;
  });

  it("injects skill note into system prompt when reviewSceneId resolves", async () => {
    vi.mocked(getSceneFocus).mockResolvedValue({
      scene: { id: "scene-1", title: "Act One", status: "DRAFT", projectId, synopsis: "", projectTitle: "Review Test", wordCount: 500, chapterTitle: "Ch 1", prevScene: null, nextScene: null },
      timelineScenes: [],
    } as never);
    vi.mocked(loadSkill).mockReturnValue({
      metadata: { name: "Developmental Edit", description: "Big-picture feedback" },
      instructions: "Focus on structure and pacing.",
    } as never);

    const { POST } = await import("@/app/api/chat/route");
    await POST(makePostRequest({ conversationId, message: "Review this scene", reviewSceneId: "scene-1" }));

    const call = vi.mocked(runChatAgent).mock.lastCall![0];
    expect(call.systemPrompt).toContain("## Active Skill: Developmental Edit");
    expect(call.systemPrompt).toContain("Focus on structure and pacing.");
    expect(vi.mocked(loadSkill)).toHaveBeenCalledWith("developmental-edit");
  });

  it("routes OUTLINE status to outline-review skill", async () => {
    vi.mocked(getSceneFocus).mockResolvedValue({
      scene: { id: "scene-2", title: "Ch 1 S1", status: "OUTLINE", projectId, synopsis: "", projectTitle: "Review Test", wordCount: 100, chapterTitle: "Ch 1", prevScene: null, nextScene: null },
      timelineScenes: [],
    } as never);
    vi.mocked(loadSkill).mockReturnValue({
      metadata: { name: "Outline Review", description: "Plot structure check" },
      instructions: "Review the outline.",
    } as never);

    const { POST } = await import("@/app/api/chat/route");
    await POST(makePostRequest({ conversationId, message: "Review outline", reviewSceneId: "scene-2" }));

    expect(vi.mocked(loadSkill)).toHaveBeenCalledWith("outline-review");
  });

  it("falls back to DRAFT skill for unknown scene status", async () => {
    vi.mocked(getSceneFocus).mockResolvedValue({
      scene: { id: "scene-3", title: "Unknown", status: "UNKNOWN_STATUS", projectId, synopsis: "", projectTitle: "Review Test", wordCount: 0, chapterTitle: null, prevScene: null, nextScene: null },
      timelineScenes: [],
    } as never);
    vi.mocked(loadSkill).mockReturnValue({
      metadata: { name: "Developmental Edit", description: "" },
      instructions: "",
    } as never);

    const { POST } = await import("@/app/api/chat/route");
    await POST(makePostRequest({ conversationId, message: "Review this", reviewSceneId: "scene-3" }));

    expect(vi.mocked(loadSkill)).toHaveBeenCalledWith("developmental-edit");
  });

  it("gracefully degrades and returns 200 when getSceneFocus throws", async () => {
    vi.mocked(getSceneFocus).mockRejectedValue(new Error("Scene not found"));

    const { POST } = await import("@/app/api/chat/route");
    const res = await POST(makePostRequest({ conversationId, message: "Review this", reviewSceneId: "bad-id" }));

    expect(res.status).toBe(200);
    expect(vi.mocked(logger).warn).toHaveBeenCalledWith(
      "Could not load review skill for scene",
      expect.objectContaining({ reviewSceneId: "bad-id" }),
    );
    const call = vi.mocked(runChatAgent).mock.lastCall![0];
    expect(call.systemPrompt).not.toContain("## Active Skill:");
  });

  it("omits skill note when reviewSceneId is not provided", async () => {
    const { POST } = await import("@/app/api/chat/route");
    await POST(makePostRequest({ conversationId, message: "General question" }));

    expect(vi.mocked(getSceneFocus)).not.toHaveBeenCalled();
    const call = vi.mocked(runChatAgent).mock.lastCall![0];
    expect(call.systemPrompt).not.toContain("## Active Skill:");
  });

  it("ignores skill and logs warning when reviewSceneId belongs to a different project", async () => {
    vi.mocked(getSceneFocus).mockResolvedValue({
      scene: { id: "scene-x", title: "Other Scene", status: "DRAFT", projectId: "other-project-id", synopsis: "", projectTitle: "Other Novel", wordCount: 0, chapterTitle: null, prevScene: null, nextScene: null },
      timelineScenes: [],
    } as never);

    const { POST } = await import("@/app/api/chat/route");
    await POST(makePostRequest({ conversationId, message: "Review this", reviewSceneId: "scene-x" }));

    expect(vi.mocked(loadSkill)).not.toHaveBeenCalled();
    expect(vi.mocked(logger).warn).toHaveBeenCalledWith(
      "reviewSceneId belongs to a different project — ignoring",
      expect.objectContaining({ reviewSceneId: "scene-x" }),
    );
    const call = vi.mocked(runChatAgent).mock.lastCall![0];
    expect(call.systemPrompt).not.toContain("## Active Skill:");
  });
});

describe("POST /api/chat — compression trigger boundary", () => {
  // chatWindowSize=5, messagesUntilCompression=15 → MAX_MESSAGES_TO_LOAD=20
  const CHAT_WINDOW = 5;
  const UNTIL_COMPRESSION = 15;
  const MAX_LOAD = UNTIL_COMPRESSION + CHAT_WINDOW; // 20

  let conversationId: string;

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.mocked(getCurrentUserId).mockReturnValue(null);
    vi.mocked(verifyProjectWriteAccess).mockResolvedValue({ authorized: true } as never);

    const project = await testPrisma.project.create({
      data: { title: "Compression Test", author: "Author" },
    });
    const conversation = await testPrisma.conversation.create({
      data: { projectId: project.id, title: "Compression chat" },
    });
    conversationId = conversation.id;
  });

  it("does NOT trigger compression when message count is below the threshold", async () => {
    // Insert fewer messages than messagesUntilCompression + chatWindowSize
    for (let i = 0; i < MAX_LOAD - 1; i++) {
      await testPrisma.chatMessage.create({
        data: { conversationId, role: i % 2 === 0 ? "user" : "assistant", content: `msg ${i}` },
      });
    }

    const { POST } = await import("@/app/api/chat/route");
    await POST(makePostRequest({ conversationId, message: "hello" }));

    expect(vi.mocked(compressConversation)).not.toHaveBeenCalled();
  });

  it("triggers compression when message count reaches the threshold (>= check)", async () => {
    // Insert exactly MAX_MESSAGES_TO_LOAD messages so allMessages.length === MAX_LOAD
    for (let i = 0; i < MAX_LOAD; i++) {
      await testPrisma.chatMessage.create({
        data: { conversationId, role: i % 2 === 0 ? "user" : "assistant", content: `msg ${i}` },
      });
    }

    const { POST } = await import("@/app/api/chat/route");
    await POST(makePostRequest({ conversationId, message: "hello" }));

    expect(vi.mocked(compressConversation)).toHaveBeenCalledTimes(1);
  });

  it("caps chatHistory passed to agent at chatWindowSize even with many messages", async () => {
    // Insert more than MAX_MESSAGES_TO_LOAD to confirm the query cap and window slice work
    for (let i = 0; i < MAX_LOAD + 10; i++) {
      await testPrisma.chatMessage.create({
        data: { conversationId, role: i % 2 === 0 ? "user" : "assistant", content: `msg ${i}` },
      });
    }

    const { POST } = await import("@/app/api/chat/route");
    await POST(makePostRequest({ conversationId, message: "hello" }));

    const call = vi.mocked(runChatAgent).mock.lastCall![0];
    expect(call.chatHistory.length).toBeLessThanOrEqual(CHAT_WINDOW);
  });
});
