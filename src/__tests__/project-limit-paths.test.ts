import { describe, it, expect, vi, beforeEach } from "vitest";
import { testPrisma } from "./setup";
import { NextRequest } from "next/server";

// Every path that makes a project active, other than POST /api/projects (covered
// in projects-limit-route.test.ts), must enforce UserAiSettings.maxActiveProjects.

vi.mock("@/lib/api-auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api-auth")>()),
  getCurrentUserId: vi.fn(() => null),
}));

vi.mock("@/lib/auth", () => ({
  isGoogleAuthMode: vi.fn(() => false),
}));

vi.mock("@/lib/logger", () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));

import { getCurrentUserId } from "@/lib/api-auth";
import { createServer } from "@/mcp/index";
import { createProject } from "@/mcp/tools/projects";
import { getAdkToolByName } from "@/lib/ai/adk-tools";
import { ActiveProjectLimitError } from "@/lib/project-limit";

const LIMIT_MESSAGE = new ActiveProjectLimitError(3).message;

const exportPayload = {
  exportVersion: 1,
  project: { title: "Imported", author: "", synopsis: "", genre: "", projectType: "FICTION" },
  structureNodes: [],
  contentVersions: [],
  storyObjects: [],
  annotations: [],
  relationships: [],
};

async function userWithProjects(count: number) {
  const user = await testPrisma.user.create({
    data: { email: "at-limit@test.com", googleId: "g-at-limit" },
  });
  await testPrisma.project.createMany({
    data: Array.from({ length: count }, (_, i) => ({ title: `P${i + 1}`, userId: user.id })),
  });
  vi.mocked(getCurrentUserId).mockReturnValue(user.id);
  return user;
}

const userAtLimit = () => userWithProjects(3);

function projectCount(userId: string) {
  return testPrisma.project.count({ where: { userId } });
}

function activeCount(userId: string) {
  return testPrisma.project.count({ where: { userId, archivedAt: null } });
}

function post(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("active project limit on non-REST creation paths", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("POST /api/projects/import returns 403 with the limit message and creates no project", async () => {
    const user = await userAtLimit();
    const { POST } = await import("@/app/api/projects/import/route");

    const res = await POST(post("http://localhost/api/projects/import", exportPayload));

    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe(LIMIT_MESSAGE);
    expect(await projectCount(user.id)).toBe(3);
  });

  it("POST /api/projects/import succeeds below the limit", async () => {
    const user = await userAtLimit();
    await testPrisma.project.updateMany({ where: { userId: user.id, title: "P3" }, data: { archivedAt: new Date() } });
    const { POST } = await import("@/app/api/projects/import/route");

    const res = await POST(post("http://localhost/api/projects/import", exportPayload));

    expect(res.status).toBe(201);
    expect(await projectCount(user.id)).toBe(4);
  });

  it("MCP create_project returns the limit message as an error result and creates no project", async () => {
    const user = await userAtLimit();
    const server = createServer({ userId: user.id });
    const { create_project } = (server as unknown as {
      _registeredTools: Record<string, { handler: (args: unknown) => Promise<unknown> }>;
    })._registeredTools;

    expect(await create_project.handler({ title: "P4" })).toEqual({
      isError: true,
      content: [{ type: "text", text: expect.stringContaining(LIMIT_MESSAGE) }],
    });
    expect(await projectCount(user.id)).toBe(3);
  });

  it("chat-agent create_project rejects at the limit and creates no project", async () => {
    const user = await userAtLimit();
    const tool = getAdkToolByName(
      { userId: user.id, userEmail: user.email, projectId: "any", role: "OWNER" },
      "create_project"
    )!;

    await expect(
      tool.runAsync({ args: { title: "P4" }, toolContext: undefined as never })
    ).rejects.toThrow(LIMIT_MESSAGE);
    expect(await projectCount(user.id)).toBe(3);
  });

  it("onboarding sample is exempt from the limit", async () => {
    const user = await userAtLimit();
    const { POST } = await import("@/app/api/onboarding/sample/route");

    const res = await POST(post("http://localhost/api/onboarding/sample", {}));

    expect(res.status).toBe(201);
    expect(await testPrisma.project.count({ where: { userId: user.id, isSample: true } })).toBe(1);
  });

  it("onboarding sample counts toward the limit once created", async () => {
    const user = await userWithProjects(2);
    const { POST: createSample } = await import("@/app/api/onboarding/sample/route");
    expect((await createSample(post("http://localhost/api/onboarding/sample", {}))).status).toBe(201);

    await expect(createProject({ title: "P4", userId: user.id })).rejects.toThrow(LIMIT_MESSAGE);
    expect(await projectCount(user.id)).toBe(3);
  });

  // Node is single-threaded, so the two transactions are interleaved rather than
  // truly simultaneous; the loser fails either the limit check or with P2034.
  it("concurrent imports one slot below the limit create only one project", async () => {
    const user = await userWithProjects(2);
    const { POST } = await import("@/app/api/projects/import/route");

    const responses = await Promise.all([
      POST(post("http://localhost/api/projects/import", exportPayload)),
      POST(post("http://localhost/api/projects/import", exportPayload)),
    ]);

    const statuses = responses.map((r) => r.status).sort();
    expect(statuses[0]).toBe(201);
    expect([403, 409]).toContain(statuses[1]);
    expect(await projectCount(user.id)).toBe(3);
  });

  it("concurrent create_project calls one slot below the limit create only one project", async () => {
    const user = await userWithProjects(2);

    const results = await Promise.allSettled([
      createProject({ title: "A", userId: user.id }),
      createProject({ title: "B", userId: user.id }),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await projectCount(user.id)).toBe(3);
  });
});

describe("active project limit on unarchive (DELETE /api/projects/:id/archive)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  async function archivedProjectFor(userId: string) {
    return testPrisma.project.create({
      data: { title: "Archived", userId, archivedAt: new Date() },
    });
  }

  async function unarchive(projectId: string) {
    const { DELETE } = await import("@/app/api/projects/[id]/archive/route");
    return DELETE(
      new NextRequest(`http://localhost/api/projects/${projectId}/archive`, { method: "DELETE" }),
      { params: Promise.resolve({ id: projectId }) }
    );
  }

  it("returns 403 with the limit message and leaves the project archived", async () => {
    const user = await userAtLimit();
    const archived = await archivedProjectFor(user.id);

    const res = await unarchive(archived.id);

    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe(LIMIT_MESSAGE);
    expect(await activeCount(user.id)).toBe(3);
    const after = await testPrisma.project.findUnique({ where: { id: archived.id } });
    expect(after?.archivedAt).toBeInstanceOf(Date);
  });

  it("succeeds below the limit", async () => {
    const user = await userWithProjects(2);
    const archived = await archivedProjectFor(user.id);

    const res = await unarchive(archived.id);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "unarchived" });
    expect(await activeCount(user.id)).toBe(3);
  });

  it("concurrent unarchives one slot below the limit activate only one project", async () => {
    const user = await userWithProjects(2);
    const a = await archivedProjectFor(user.id);
    const b = await archivedProjectFor(user.id);

    const statuses = (await Promise.all([unarchive(a.id), unarchive(b.id)]))
      .map((r) => r.status)
      .sort();

    expect(statuses[0]).toBe(200);
    expect([403, 409]).toContain(statuses[1]);
    expect(await activeCount(user.id)).toBe(3);
  });
});
