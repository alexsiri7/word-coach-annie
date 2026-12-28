import { describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";

// ── Mocks ─────────────────────────────────────────────────────────────────────
vi.mock("@/lib/api-auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api-auth")>()),
  getCurrentUserId: vi.fn(() => "user-1"),
  verifyProjectWriteAccess: vi.fn(async () => ({ authorized: true })),
  verifyProjectAccess: vi.fn(async () => ({ authorized: true })),
  verifyProjectReadAccess: vi.fn(async () => ({ authorized: true })),
  verifyProjectWriteAccessByNode: vi.fn(async () => ({ authorized: true })),
}));
vi.mock("@/lib/ai/adk-agent", () => ({
  runChatAgent: vi.fn(async () => ({ finalContent: "ok", toolLog: [] })),
  runSimpleCompletion: vi.fn(async () => "ok"),
}));
vi.mock("@/lib/ai/settings", () => ({
  getAiConfig: vi.fn(async () => ({ apiKey: "test-key", model: "test-model" })),
  getAiPreferences: vi.fn(async () => ({})),
  buildPreferenceInstructions: vi.fn(() => ""),
  getCompressionSettings: vi.fn(async () => ({ chatWindowSize: 5, messagesUntilCompression: 15, compressionModel: "" })),
}));
vi.mock("@/lib/ai/chat-compression", () => ({ compressConversation: vi.fn(async () => undefined) }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
vi.mock("@/lib/db", () => ({ prisma: { conversation: { findUniqueOrThrow: vi.fn(async () => ({ projectId: "proj-1" })) }, chatMessage: { create: vi.fn() }, project: { findUnique: vi.fn(async () => ({ id: "proj-1" })) } } }));
vi.mock("@/lib/import-json", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/import-json")>()),
  importProjectJson: vi.fn(async () => ({ projectId: "imported-1" })),
}));
vi.mock("@/lib/env", () => ({ env: { GITHUB_FEEDBACK_TOKEN: "tok", GITHUB_FEEDBACK_REPO: "owner/repo" } }));
vi.mock("@/lib/auth", () => ({ isGoogleAuthMode: vi.fn(() => false) }));

// Mock fetch for feedback GitHub calls
globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ id: 1 }) })) as unknown as typeof fetch;

import { POST as chatPost } from "@/app/api/chat/route";
import { runChatAgent } from "@/lib/ai/adk-agent";
import { POST as inlinePost } from "@/app/api/ai-inline/route";
import { POST as importPost } from "@/app/api/projects/import/route";
import { importProjectJson, ImportValidationError } from "@/lib/import-json";
import { POST as feedbackPost } from "@/app/api/feedback/route";
import { GET as searchGet } from "@/app/api/projects/[id]/search/route";
import { POST as contentPost } from "@/app/api/nodes/[id]/content/route";
import { MAX_SCENE_CONTENT_LENGTH } from "@/lib/controllers/structure";

function postJson(url: string, body: unknown, headers?: Record<string, string>): NextRequest {
  return new NextRequest(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

// ── /api/chat ─────────────────────────────────────────────────────────────────
describe("POST /api/chat — input size limits", () => {
  it("returns 413 when message exceeds 10,000 chars", async () => {
    vi.mocked(runChatAgent).mockClear();
    const res = await chatPost(postJson("http://localhost/api/chat", {
      conversationId: "conv-1",
      message: "a".repeat(10_001),
    }));
    expect(res.status).toBe(413);
    const body = await res.json();
    expect(body).toHaveProperty("error");
    expect(runChatAgent).not.toHaveBeenCalled();
  });

  it("passes when message is exactly 10,000 chars", async () => {
    const res = await chatPost(postJson("http://localhost/api/chat", {
      conversationId: "conv-1",
      message: "a".repeat(10_000),
    }));
    expect(res.status).not.toBe(413);
  });

  it("returns 413 when sceneContext exceeds 10,000 chars", async () => {
    vi.mocked(runChatAgent).mockClear();
    const res = await chatPost(postJson("http://localhost/api/chat", {
      conversationId: "conv-1",
      message: "Hello",
      sceneContext: "a".repeat(10_001),
    }));
    expect(res.status).toBe(413);
    expect(runChatAgent).not.toHaveBeenCalled();
  });

  it("returns 413 when conversationId exceeds 100 chars", async () => {
    const res = await chatPost(postJson("http://localhost/api/chat", {
      conversationId: "x".repeat(101),
      message: "Hello",
    }));
    expect(res.status).toBe(413);
    const body = await res.json();
    expect(body).toHaveProperty("error");
  });

  it("passes when conversationId is exactly 100 chars", async () => {
    const res = await chatPost(postJson("http://localhost/api/chat", {
      conversationId: "x".repeat(100),
      message: "Hello",
    }));
    expect(res.status).not.toBe(413);
  });

  it("returns 400 for a missing conversationId even when message is oversized", async () => {
    const res = await chatPost(postJson("http://localhost/api/chat", {
      message: "a".repeat(10_001),
    }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "conversationId and message are required" });
  });
});

// ── /api/ai-inline ────────────────────────────────────────────────────────────
describe("POST /api/ai-inline — input size limits", () => {
  it("returns 413 when selectedText exceeds 50,000 chars", async () => {
    const res = await inlinePost(postJson("http://localhost/api/ai-inline", {
      selectedText: "a".repeat(50_001),
      action: "rewrite-tighter",
    }));
    expect(res.status).toBe(413);
    const body = await res.json();
    expect(body).toHaveProperty("error");
  });

  it("passes when selectedText is exactly 50,000 chars", async () => {
    const res = await inlinePost(postJson("http://localhost/api/ai-inline", {
      selectedText: "a".repeat(50_000),
      action: "rewrite-tighter",
    }));
    expect(res.status).not.toBe(413);
  });

  it("returns 413 when askPrompt exceeds 1,000 chars", async () => {
    const res = await inlinePost(postJson("http://localhost/api/ai-inline", {
      selectedText: "some text",
      action: "ask",
      askPrompt: "a".repeat(1_001),
    }));
    expect(res.status).toBe(413);
    const body = await res.json();
    expect(body).toHaveProperty("error");
  });

  it("passes when askPrompt is exactly 1,000 chars", async () => {
    const res = await inlinePost(postJson("http://localhost/api/ai-inline", {
      selectedText: "some text",
      action: "ask",
      askPrompt: "a".repeat(1_000),
    }));
    expect(res.status).not.toBe(413);
  });

  it("passes when askPrompt is absent", async () => {
    const res = await inlinePost(postJson("http://localhost/api/ai-inline", {
      selectedText: "some text",
      action: "rewrite-tighter",
    }));
    expect(res.status).not.toBe(413);
  });

  it("returns 400 for a missing selectedText even when askPrompt is oversized", async () => {
    const res = await inlinePost(postJson("http://localhost/api/ai-inline", {
      action: "ask",
      askPrompt: "a".repeat(1_001),
    }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "selectedText and action are required" });
  });
});

// ── /api/projects/import ──────────────────────────────────────────────────────
describe("POST /api/projects/import — input size limits", () => {
  it("returns 413 when Content-Length exceeds 5MB", async () => {
    const req = new NextRequest("http://localhost/api/projects/import", {
      method: "POST",
      headers: { "Content-Type": "application/json", "content-length": String(5 * 1024 * 1024 + 1) },
      body: JSON.stringify({ project: {}, exportVersion: 1 }),
    });
    const res = await importPost(req);
    expect(res.status).toBe(413);
    const body = await res.json();
    expect(body).toHaveProperty("error");
  });

  it("passes when Content-Length is exactly 5MB", async () => {
    const req = new NextRequest("http://localhost/api/projects/import", {
      method: "POST",
      headers: { "Content-Type": "application/json", "content-length": String(5 * 1024 * 1024) },
      body: JSON.stringify({ project: {}, exportVersion: 1 }),
    });
    const res = await importPost(req);
    expect(res.status).not.toBe(413);
  });

  const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

  function streamedImportRequest(chunks: Uint8Array[]) {
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        const chunk = chunks.shift();
        if (chunk) controller.enqueue(chunk);
        else controller.close();
      },
    });
    const req = new NextRequest("http://localhost/api/projects/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      duplex: "half",
    });
    expect(req.headers.get("content-length")).toBeNull();
    return req;
  }

  it("returns 413 for a streamed body over 5MB with no Content-Length, without importing it", async () => {
    const chunk = new Uint8Array(1024 * 1024).fill(0x20);
    const res = await importPost(streamedImportRequest(new Array(6).fill(chunk)));
    expect(res.status).toBe(413);
    expect(importProjectJson).not.toHaveBeenCalled();
  });

  it("imports a streamed body of exactly 5MB with no Content-Length", async () => {
    const json = new TextEncoder().encode(JSON.stringify({ project: {}, exportVersion: 1 }));
    const padding = new Uint8Array(MAX_IMPORT_BYTES - json.byteLength).fill(0x20);
    const res = await importPost(streamedImportRequest([json, padding]));
    expect(res.status).not.toBe(413);
    expect(importProjectJson).toHaveBeenCalledOnce();
  });

  it("returns 400 when the payload fails import validation", async () => {
    vi.mocked(importProjectJson).mockRejectedValueOnce(new ImportValidationError("structureNodes exceeds the maximum of 5000"));
    const res = await importPost(postJson("http://localhost/api/projects/import", { project: {}, exportVersion: 1 }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("structureNodes exceeds the maximum of 5000");
  });

  it("does not return 413 when content-length header is absent", async () => {
    const req = new NextRequest("http://localhost/api/projects/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ project: {}, exportVersion: 1 }),
    });
    const res = await importPost(req);
    expect(res.status).not.toBe(413);
  });
});

// ── /api/nodes/[id]/content ───────────────────────────────────────────────────
describe("POST /api/nodes/[id]/content — input size limits", () => {
  const params = { params: Promise.resolve({ id: "node-1" }) };

  // The db mock has no structureNode model, so reaching the controller's lookup would 500.
  it("returns 413 when content exceeds the cap, before touching the scene", async () => {
    const res = await contentPost(postJson("http://localhost/api/nodes/node-1/content", {
      content: "a".repeat(MAX_SCENE_CONTENT_LENGTH + 1),
    }), params);
    expect(res.status).toBe(413);
    expect(await res.json()).toHaveProperty("error");
  });

  it("returns 400 when content is not a string", async () => {
    const res = await contentPost(postJson("http://localhost/api/nodes/node-1/content", {
      content: { html: "<p>hi</p>" },
    }), params);
    expect(res.status).toBe(400);
  });
});

// ── /api/feedback ─────────────────────────────────────────────────────────────
describe("POST /api/feedback — input size limits", () => {
  it("returns 413 when message exceeds 10,000 chars", async () => {
    vi.mocked(globalThis.fetch).mockClear();
    const res = await feedbackPost(postJson("http://localhost/api/feedback", {
      type: "bug",
      message: "a".repeat(10_001),
    }));
    expect(res.status).toBe(413);
    const body = await res.json();
    expect(body).toHaveProperty("error");
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("returns 400 for a blank message even when email is oversized", async () => {
    const res = await feedbackPost(postJson("http://localhost/api/feedback", {
      type: "bug",
      message: "   ",
      email: "a".repeat(321),
    }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Message is required" });
  });

  it("returns 413 when email exceeds 320 chars", async () => {
    const res = await feedbackPost(postJson("http://localhost/api/feedback", {
      type: "bug",
      message: "Bug report",
      email: "a".repeat(321),
    }));
    expect(res.status).toBe(413);
    const body = await res.json();
    expect(body).toHaveProperty("error");
  });

  it("passes when email is exactly 320 chars", async () => {
    const res = await feedbackPost(postJson("http://localhost/api/feedback", {
      type: "bug",
      message: "Bug report",
      email: "a".repeat(320),
    }));
    expect(res.status).not.toBe(413);
  });

  it("passes when email is absent", async () => {
    const res = await feedbackPost(postJson("http://localhost/api/feedback", {
      type: "bug",
      message: "Bug report",
    }));
    expect(res.status).not.toBe(413);
  });

  it("returns 413 when screenshot exceeds 2MB binary (as base64)", async () => {
    const maxBase64 = Math.ceil(2 * 1024 * 1024 * (4 / 3));
    const res = await feedbackPost(postJson("http://localhost/api/feedback", {
      type: "bug",
      message: "Bug report",
      screenshot: "a".repeat(maxBase64 + 1),
    }));
    expect(res.status).toBe(413);
    const body = await res.json();
    expect(body).toHaveProperty("error");
  });

  it("passes when screenshot is exactly at the 2MB binary base64 limit", async () => {
    const maxBase64 = Math.ceil(2 * 1024 * 1024 * (4 / 3));
    const res = await feedbackPost(postJson("http://localhost/api/feedback", {
      type: "bug",
      message: "Bug report",
      screenshot: "a".repeat(maxBase64),
    }));
    expect(res.status).not.toBe(413);
  });
});

// ── /api/projects/[id]/search ─────────────────────────────────────────────────
describe("GET /api/projects/[id]/search — input size limits", () => {
  function makeSearchRequest(q: string): NextRequest {
    return new NextRequest(`http://localhost/api/projects/proj-1/search?q=${encodeURIComponent(q)}`);
  }

  it("returns 413 when q exceeds 200 chars", async () => {
    const res = await searchGet(makeSearchRequest("a".repeat(201)), {
      params: Promise.resolve({ id: "proj-1" }),
    });
    expect(res.status).toBe(413);
    const body = await res.json();
    expect(body).toHaveProperty("error");
  });

  it("passes when q is exactly 200 chars", async () => {
    const res = await searchGet(makeSearchRequest("a".repeat(200)), {
      params: Promise.resolve({ id: "proj-1" }),
    });
    expect(res.status).not.toBe(413);
  });
});
