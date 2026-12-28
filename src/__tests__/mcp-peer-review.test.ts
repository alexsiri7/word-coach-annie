import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

vi.mock("@/lib/db", () => ({
  prisma: {
    project: {
      findFirst: vi.fn(),
      findUniqueOrThrow: vi.fn(),
    },
    userAiSettings: {
      findUnique: vi.fn(),
    },
    aiSettings: {
      findUnique: vi.fn(),
    },
    peerReview: {
      create: vi.fn(),
    },
  },
}));

vi.mock("@/lib/crypto", () => ({
  readEncrypted: vi.fn(async (val: string) => val),
}));

vi.mock("@/lib/export/markdown", () => ({
  exportManuscript: vi.fn(),
}));

vi.mock("@/lib/ai/adk-agent", () => ({
  runSimpleCompletion: vi.fn(),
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

import { registerSkillTools } from "@/mcp/register/skills";
import { prisma } from "@/lib/db";
import { exportManuscript } from "@/lib/export/markdown";
import { runSimpleCompletion } from "@/lib/ai/adk-agent";

const SAVED_REVIEW = {
  id: "rev-1",
  projectId: "proj-1",
  createdAt: new Date("2026-05-01T00:00:00Z"),
  publisher: { overallImpression: "Great", strengths: [], weaknesses: [], detailedFeedback: "", recommendation: "publish" },
  reader: { overallImpression: "Great", strengths: [], weaknesses: [], detailedFeedback: "", recommendation: "loved it" },
  writer: { overallImpression: "Great", strengths: [], weaknesses: [], detailedFeedback: "", recommendation: "strong" },
  comedy: { overallImpression: "Great", strengths: [], weaknesses: [], detailedFeedback: "", recommendation: "sharp" },
  actor: { overallImpression: "Great", strengths: [], weaknesses: [], detailedFeedback: "", recommendation: "emotionally earned" },
  consensus: { pointsOfAgreement: [], pointsOfDisagreement: [], topPriorities: [], synthesizedRecommendation: "Publish" },
};

async function callRunPeerReview(userId: string | null, projectId: string) {
  const server = new McpServer({ name: "word-coach-annie", version: "1.0.0" });
  registerSkillTools({ server, userId, allowDestructive: false, allowedTools: null });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1.0.0" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  try {
    return await client.callTool({ name: "run_peer_review", arguments: { projectId } });
  } finally {
    await client.close();
  }
}

describe("MCP run_peer_review tool", () => {
  const envKeys = ["GEMINI_API_KEY", "AI_API_KEY", "AI_MODEL", "REQUESTY_API_KEY", "REQUESTY_MODEL"] as const;
  const origEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of envKeys) {
      origEnv[key] = process.env[key];
      delete process.env[key];
    }

    vi.clearAllMocks();
    vi.mocked(prisma.project.findFirst).mockResolvedValue({ id: "proj-1" } as never);
    vi.mocked(prisma.project.findUniqueOrThrow).mockResolvedValue({ title: "Test Novel" } as never);
    vi.mocked(prisma.userAiSettings.findUnique).mockResolvedValue(null);
    vi.mocked(prisma.aiSettings.findUnique).mockResolvedValue(null);
    vi.mocked(prisma.peerReview.create).mockResolvedValue(SAVED_REVIEW as never);
    vi.mocked(exportManuscript).mockResolvedValue("Once upon a time...");
    vi.mocked(runSimpleCompletion).mockResolvedValue(JSON.stringify(SAVED_REVIEW.publisher));
  });

  afterEach(() => {
    for (const key of envKeys) {
      if (origEnv[key] !== undefined) process.env[key] = origEnv[key];
      else delete process.env[key];
    }
  });

  it("uses the calling author's saved API key and model when no server key is configured", async () => {
    vi.mocked(prisma.userAiSettings.findUnique).mockResolvedValue({
      id: "uas-1",
      userId: "author-1",
      apiKey: "author-key",
      model: "author-model",
    } as never);

    const result = await callRunPeerReview("author-1", "proj-1");

    expect(result.isError).toBeUndefined();
    expect(prisma.userAiSettings.findUnique).toHaveBeenCalledWith({ where: { userId: "author-1" } });
    expect(runSimpleCompletion).toHaveBeenCalledTimes(6);
    for (const [opts] of vi.mocked(runSimpleCompletion).mock.calls) {
      expect(opts.aiConfig).toEqual({ apiKey: "author-key", model: "author-model" });
    }
    const [content] = result.content as Array<{ text: string }>;
    expect(JSON.parse(content.text)).toMatchObject({ id: "rev-1", projectId: "proj-1" });
  });

  it("uses the calling author's saved API key and model over server-wide settings", async () => {
    vi.mocked(prisma.aiSettings.findUnique).mockResolvedValue({
      id: "default",
      apiKey: "server-key",
      model: "server-model",
    } as never);
    vi.mocked(prisma.userAiSettings.findUnique).mockResolvedValue({
      id: "uas-1",
      userId: "author-1",
      apiKey: "author-key",
      model: "author-model",
    } as never);

    const result = await callRunPeerReview("author-1", "proj-1");

    expect(result.isError).toBeUndefined();
    expect(runSimpleCompletion).toHaveBeenCalledTimes(6);
    for (const [opts] of vi.mocked(runSimpleCompletion).mock.calls) {
      expect(opts.aiConfig).toEqual({ apiKey: "author-key", model: "author-model" });
    }
  });

  it("falls back to shared settings when userId is null", async () => {
    vi.mocked(prisma.aiSettings.findUnique).mockResolvedValue({
      id: "default",
      apiKey: "server-key",
      model: "server-model",
    } as never);

    const result = await callRunPeerReview(null, "proj-1");

    expect(result.isError).toBeUndefined();
    expect(prisma.project.findFirst).not.toHaveBeenCalled();
    expect(prisma.userAiSettings.findUnique).not.toHaveBeenCalled();
    expect(runSimpleCompletion).toHaveBeenCalledTimes(6);
    for (const [opts] of vi.mocked(runSimpleCompletion).mock.calls) {
      expect(opts.aiConfig).toEqual({ apiKey: "server-key", model: "server-model" });
    }
  });

  it("refuses to run a peer review on a project the caller does not own", async () => {
    vi.mocked(prisma.project.findFirst).mockResolvedValue(null);
    vi.mocked(prisma.userAiSettings.findUnique).mockResolvedValue({
      id: "uas-2",
      userId: "other-user",
      apiKey: "other-key",
      model: "other-model",
    } as never);

    const result = await callRunPeerReview("other-user", "proj-1");

    expect(result.isError).toBe(true);
    expect(prisma.project.findFirst).toHaveBeenCalledWith({
      where: { id: "proj-1", userId: "other-user" },
      select: { id: true },
    });
    expect(prisma.userAiSettings.findUnique).not.toHaveBeenCalled();
    expect(runSimpleCompletion).not.toHaveBeenCalled();
    expect(prisma.peerReview.create).not.toHaveBeenCalled();
  });
});
