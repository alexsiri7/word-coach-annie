import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/ai/settings", () => ({
  getAiConfig: vi.fn().mockResolvedValue({ apiKey: "test-key", model: "test-model" }),
}));

vi.mock("@/lib/export/markdown", () => ({
  exportManuscript: vi.fn().mockResolvedValue("Once upon a time in a land far away..."),
}));

vi.mock("@/lib/ai/adk-agent", () => ({
  runSimpleCompletion: vi.fn().mockResolvedValue(
    JSON.stringify({
      overallImpression: "Great",
      strengths: ["voice"],
      weaknesses: [],
      detailedFeedback: "Good.",
      recommendation: "publish",
    })
  ),
}));

vi.mock("@/lib/logger", () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    peerReview: {
      create: vi.fn(),
    },
    project: {
      findUniqueOrThrow: vi.fn(),
    },
  },
}));

import { runPeerReview, MANUSCRIPT_EMPTY, AI_NOT_CONFIGURED } from "@/lib/ai/peer-review-service";
import { getAiConfig } from "@/lib/ai/settings";
import { exportManuscript } from "@/lib/export/markdown";
import { runSimpleCompletion } from "@/lib/ai/adk-agent";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/db";
import { REVIEW_PERSONAS } from "@/lib/review-personas";

const DEFAULT_SAVED = {
  id: "rev-1",
  projectId: "proj-1",
  createdAt: new Date("2026-05-01T00:00:00Z"),
  publisher: { overallImpression: "Great", strengths: ["voice"], weaknesses: [], detailedFeedback: "Good.", recommendation: "publish" },
  reader: { overallImpression: "Great", strengths: ["voice"], weaknesses: [], detailedFeedback: "Good.", recommendation: "loved it" },
  writer: { overallImpression: "Great", strengths: ["voice"], weaknesses: [], detailedFeedback: "Good.", recommendation: "strong" },
  comedy: { overallImpression: "Great", strengths: ["timing"], weaknesses: [], detailedFeedback: "Good.", recommendation: "sharp" },
  actor: { overallImpression: "Great", strengths: ["emotional truth"], weaknesses: [], detailedFeedback: "Earned.", recommendation: "emotionally earned" },
  consensus: { pointsOfAgreement: [], pointsOfDisagreement: [], topPriorities: [], synthesizedRecommendation: "Publish" },
};

describe("runPeerReview", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getAiConfig).mockResolvedValue({ apiKey: "test-key", model: "test-model" });
    vi.mocked(exportManuscript).mockResolvedValue("Once upon a time in a land far away...");
    vi.mocked(runSimpleCompletion).mockResolvedValue(
      JSON.stringify({
        overallImpression: "Great",
        strengths: ["voice"],
        weaknesses: [],
        detailedFeedback: "Good.",
        recommendation: "publish",
      })
    );
    vi.mocked(prisma.peerReview.create).mockResolvedValue(DEFAULT_SAVED as never);
    vi.mocked(prisma.project.findUniqueOrThrow).mockResolvedValue({ title: "Test Novel" } as never);
  });

  it("throws when manuscript is empty", async () => {
    vi.mocked(exportManuscript).mockResolvedValueOnce("   ");
    await expect(runPeerReview("proj-1")).rejects.toThrow(MANUSCRIPT_EMPTY);
    expect(vi.mocked(runSimpleCompletion)).not.toHaveBeenCalled();
  });

  it("throws when AI is not configured", async () => {
    vi.mocked(getAiConfig).mockResolvedValueOnce({ apiKey: "", model: "" });
    await expect(runPeerReview("proj-1")).rejects.toThrow(AI_NOT_CONFIGURED);
    expect(vi.mocked(runSimpleCompletion)).not.toHaveBeenCalled();
  });

  it("passes userId to getAiConfig", async () => {
    await runPeerReview("proj-1", "user-42");
    expect(vi.mocked(getAiConfig)).toHaveBeenCalledWith("user-42");
  });

  it("falls back to global AI config when userId is undefined", async () => {
    await runPeerReview("proj-1");
    expect(vi.mocked(getAiConfig)).toHaveBeenCalledWith(undefined);
  });

  it("truncates manuscript to 50k characters", async () => {
    const longManuscript = "x".repeat(100000);
    vi.mocked(exportManuscript).mockResolvedValueOnce(longManuscript);
    await runPeerReview("proj-1");
    // All 5 reviewer calls receive the truncated manuscript; the 6th call (synthesis) does not embed the raw manuscript
    const calls = vi.mocked(runSimpleCompletion).mock.calls;
    for (const [arg] of calls.slice(0, 5)) {
      // Each prompt embeds the manuscript — check it contains exactly 50k x's
      expect(arg.userMessage).toContain("x".repeat(50000));
      expect(arg.userMessage).not.toContain("x".repeat(50001));
    }
  });

  it("passes systemPrompt separately from userMessage for all reviewers", async () => {
    await runPeerReview("proj-1");
    const calls = vi.mocked(runSimpleCompletion).mock.calls;
    // First 5 calls are reviewer prompts; call 6 is the synthesis (no systemPrompt).
    for (const [arg] of calls.slice(0, 5)) {
      expect(arg.systemPrompt).toBeDefined();
      expect(arg.systemPrompt).not.toBe("");
      expect(arg.userMessage).toContain("<manuscript>");
    }
  });

  it("builds every reviewer's system prompt from the shared persona lens", async () => {
    await runPeerReview("proj-1");
    const systemPrompts = vi.mocked(runSimpleCompletion).mock.calls.slice(0, 5).map(([arg]) => arg.systemPrompt);
    const lenses = ["review-editor", "review-fan", "review-author", "review-comedy", "review-actor"].map((id) =>
      REVIEW_PERSONAS[id].lens("Test Novel")
    );
    expect(systemPrompts.map((prompt, i) => prompt?.startsWith(lenses[i]))).toEqual([true, true, true, true, true]);
  });

  it("synthesis call uses only userMessage with no systemPrompt", async () => {
    await runPeerReview("proj-1");
    const calls = vi.mocked(runSimpleCompletion).mock.calls;
    // Call 6 (index 5) is synthesis — it embeds AI-generated reviewer JSON, not user data,
    // so it intentionally has no systemPrompt (lower injection risk).
    const synthesisArg = calls[5][0];
    expect(synthesisArg.systemPrompt).toBeUndefined();
    expect(synthesisArg.userMessage).toContain("COMEDY WRITER");
    expect(synthesisArg.userMessage).toContain("ACTING COACH");
  });

  it("makes exactly 6 AI calls (5 reviewers + 1 synthesis)", async () => {
    await runPeerReview("proj-1");
    expect(vi.mocked(runSimpleCompletion)).toHaveBeenCalledTimes(6);
  });

  it("includes COMEDY WRITER in synthesis prompt", async () => {
    await runPeerReview("proj-1");
    const calls = vi.mocked(runSimpleCompletion).mock.calls;
    expect(calls[5][0].userMessage).toContain("COMEDY WRITER");
  });

  it("includes ACTING COACH in synthesis prompt", async () => {
    await runPeerReview("proj-1");
    const calls = vi.mocked(runSimpleCompletion).mock.calls;
    expect(calls[5][0].userMessage).toContain("ACTING COACH");
  });

  it("returns saved record with id and createdAt", async () => {
    const result = await runPeerReview("proj-1");
    expect(result.id).toBe("rev-1");
    expect(result.projectId).toBe("proj-1");
  });

  it("returns DEFAULT_CONSENSUS and sets consensusError when synthesis fails", async () => {
    vi.mocked(runSimpleCompletion)
      .mockResolvedValueOnce(JSON.stringify({ overallImpression: "A", strengths: [], weaknesses: [], detailedFeedback: "", recommendation: "publish" }))
      .mockResolvedValueOnce(JSON.stringify({ overallImpression: "B", strengths: [], weaknesses: [], detailedFeedback: "", recommendation: "loved it" }))
      .mockResolvedValueOnce(JSON.stringify({ overallImpression: "C", strengths: [], weaknesses: [], detailedFeedback: "", recommendation: "strong" }))
      .mockResolvedValueOnce(JSON.stringify({ overallImpression: "D", strengths: [], weaknesses: [], detailedFeedback: "", recommendation: "sharp" }))
      .mockResolvedValueOnce(JSON.stringify({ overallImpression: "E", strengths: [], weaknesses: [], detailedFeedback: "", recommendation: "emotionally earned" }))
      .mockRejectedValueOnce(new Error("rate limit exceeded"));

    const result = await runPeerReview("proj-1");
    expect(result.consensusError).toBe("rate limit exceeded");
    expect(vi.mocked(logger.error)).toHaveBeenCalledWith(
      "Peer review synthesis failed",
      expect.any(Error)
    );
  });

  it("does not set consensusError on successful synthesis", async () => {
    const result = await runPeerReview("proj-1");
    expect(result.consensusError).toBeUndefined();
  });

  it("parses actor JSON when response has trailing brace content", async () => {
    const validJson = JSON.stringify({
      overallImpression: "Emotionally earned",
      strengths: ["earned emotion"],
      weaknesses: [],
      detailedFeedback: "Works well.",
      recommendation: "emotionally earned",
    });
    // Simulate model appending illustrative brace notation after the JSON
    const rawWithTrailing = validJson + "\n\nTry: {character} feels {emotion} because {setup}.";

    vi.mocked(runSimpleCompletion)
      .mockResolvedValueOnce(JSON.stringify({ overallImpression: "A", strengths: [], weaknesses: [], detailedFeedback: "", recommendation: "publish" }))
      .mockResolvedValueOnce(JSON.stringify({ overallImpression: "B", strengths: [], weaknesses: [], detailedFeedback: "", recommendation: "loved it" }))
      .mockResolvedValueOnce(JSON.stringify({ overallImpression: "C", strengths: [], weaknesses: [], detailedFeedback: "", recommendation: "strong" }))
      .mockResolvedValueOnce(JSON.stringify({ overallImpression: "D", strengths: [], weaknesses: [], detailedFeedback: "", recommendation: "sharp" }))
      .mockResolvedValueOnce(rawWithTrailing) // actor — trailing brace content
      .mockResolvedValueOnce(JSON.stringify({ pointsOfAgreement: [], pointsOfDisagreement: [], topPriorities: [], synthesizedRecommendation: "Revise" }));

    await runPeerReview("proj-1");

    const createArg = vi.mocked(prisma.peerReview.create).mock.calls[0][0];
    expect((createArg.data.actor as { overallImpression?: string })?.overallImpression).toBe("Emotionally earned");
    expect(vi.mocked(logger.error)).not.toHaveBeenCalledWith(
      expect.stringContaining("actor"),
      expect.anything()
    );
  });

  it("falls back to DEFAULT_REVIEW and logs error when actor returns invalid JSON", async () => {
    vi.mocked(runSimpleCompletion)
      .mockResolvedValueOnce(JSON.stringify({ overallImpression: "A", strengths: [], weaknesses: [], detailedFeedback: "", recommendation: "publish" }))
      .mockResolvedValueOnce(JSON.stringify({ overallImpression: "B", strengths: [], weaknesses: [], detailedFeedback: "", recommendation: "loved it" }))
      .mockResolvedValueOnce(JSON.stringify({ overallImpression: "C", strengths: [], weaknesses: [], detailedFeedback: "", recommendation: "strong" }))
      .mockResolvedValueOnce(JSON.stringify({ overallImpression: "D", strengths: [], weaknesses: [], detailedFeedback: "", recommendation: "sharp" }))
      .mockResolvedValueOnce("not valid json at all") // actor — unparseable
      .mockResolvedValueOnce(JSON.stringify({ pointsOfAgreement: [], pointsOfDisagreement: [], topPriorities: [], synthesizedRecommendation: "Revise" }));

    await runPeerReview("proj-1");

    const createArg = vi.mocked(prisma.peerReview.create).mock.calls[0][0];
    expect((createArg.data.actor as { overallImpression?: string })?.overallImpression).toBe("Unable to parse review");
    expect(vi.mocked(logger.error)).toHaveBeenCalledWith(
      expect.stringContaining("actor"),
      expect.objectContaining({ raw: expect.any(String) })
    );
  });

  it("parses actor JSON when string values contain curly braces", async () => {
    const validJson = JSON.stringify({
      overallImpression: "Needs work",
      strengths: [],
      weaknesses: ["Try {substituting} stronger {verbs}"],
      detailedFeedback: "Use {active} voice throughout.",
      recommendation: "revise",
    });

    vi.mocked(runSimpleCompletion)
      .mockResolvedValueOnce(JSON.stringify({ overallImpression: "A", strengths: [], weaknesses: [], detailedFeedback: "", recommendation: "publish" }))
      .mockResolvedValueOnce(JSON.stringify({ overallImpression: "B", strengths: [], weaknesses: [], detailedFeedback: "", recommendation: "loved it" }))
      .mockResolvedValueOnce(JSON.stringify({ overallImpression: "C", strengths: [], weaknesses: [], detailedFeedback: "", recommendation: "strong" }))
      .mockResolvedValueOnce(JSON.stringify({ overallImpression: "D", strengths: [], weaknesses: [], detailedFeedback: "", recommendation: "sharp" }))
      .mockResolvedValueOnce(validJson) // actor — string values contain { }
      .mockResolvedValueOnce(JSON.stringify({ pointsOfAgreement: [], pointsOfDisagreement: [], topPriorities: [], synthesizedRecommendation: "Revise" }));

    await runPeerReview("proj-1");

    const createArg = vi.mocked(prisma.peerReview.create).mock.calls[0][0];
    expect((createArg.data.actor as { overallImpression?: string })?.overallImpression).toBe("Needs work");
    expect(vi.mocked(logger.error)).not.toHaveBeenCalledWith(
      expect.stringContaining("actor"),
      expect.anything()
    );
  });

  it("propagates DB failure without swallowing", async () => {
    vi.mocked(prisma.peerReview.create).mockRejectedValueOnce(new Error("db down"));
    await expect(runPeerReview("proj-1")).rejects.toThrow("db down");
  });
});

describe("runPeerReview concurrency", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getAiConfig).mockResolvedValue({ apiKey: "test-key", model: "test-model" });
    vi.mocked(exportManuscript).mockResolvedValue("Once upon a time in a land far away...");
    vi.mocked(runSimpleCompletion).mockResolvedValue(JSON.stringify(DEFAULT_SAVED.publisher));
    vi.mocked(prisma.peerReview.create).mockResolvedValue(DEFAULT_SAVED as never);
    vi.mocked(prisma.project.findUniqueOrThrow).mockResolvedValue({ title: "Test Novel" } as never);
  });

  function holdManuscriptExport() {
    let release!: () => void;
    vi.mocked(exportManuscript).mockReturnValueOnce(
      new Promise((resolve) => {
        release = () => resolve("Once upon a time in a land far away...");
      })
    );
    return () => release();
  }

  it("returns the in-progress run instead of starting another for the same project", async () => {
    const release = holdManuscriptExport();
    const first = runPeerReview("proj-1");
    const second = runPeerReview("proj-1");
    release();

    const [a, b] = await Promise.all([first, second]);
    expect(b).toBe(a);
    expect(exportManuscript).toHaveBeenCalledTimes(1);
    expect(runSimpleCompletion).toHaveBeenCalledTimes(6);
    expect(prisma.peerReview.create).toHaveBeenCalledTimes(1);
  });

  it("runs a joined review with the first caller's AI config, not the joiner's", async () => {
    const release = holdManuscriptExport();
    const first = runPeerReview("proj-1", "user-A");
    const second = runPeerReview("proj-1", "user-B");
    release();

    await Promise.all([first, second]);
    expect(getAiConfig).toHaveBeenCalledTimes(1);
    expect(getAiConfig).toHaveBeenCalledWith("user-A");
  });

  it("runs reviews for different projects independently", async () => {
    await Promise.all([runPeerReview("proj-1"), runPeerReview("proj-2")]);
    expect(prisma.peerReview.create).toHaveBeenCalledTimes(2);
  });

  it("starts a fresh run once the previous one has finished", async () => {
    await runPeerReview("proj-1");
    await runPeerReview("proj-1");
    expect(prisma.peerReview.create).toHaveBeenCalledTimes(2);
  });

  it("rejects every waiter when the run fails, then lets a new run start", async () => {
    vi.mocked(prisma.peerReview.create).mockRejectedValueOnce(new Error("db down"));
    const release = holdManuscriptExport();
    const first = runPeerReview("proj-1");
    const second = runPeerReview("proj-1");
    release();

    await expect(first).rejects.toThrow("db down");
    await expect(second).rejects.toThrow("db down");
    await expect(runPeerReview("proj-1")).resolves.toMatchObject({ id: "rev-1" });
    expect(prisma.peerReview.create).toHaveBeenCalledTimes(2);
  });
});
