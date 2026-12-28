import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@sentry/nextjs", () => ({
  setUser: vi.fn(),
}));

const projects = new Map<string, { id: string; userId: string | null }>();
const shares = new Map<string, { projectId: string; email: string; role: string }>();
const universes = new Map<string, { id: string; userId: string | null }>();
const worldObjects = new Map<string, { id: string; universeId: string }>();

vi.mock("@/lib/db", () => ({
  prisma: {
    project: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => projects.get(where.id) ?? null),
    },
    projectShare: {
      findUnique: vi.fn(
        async ({ where }: { where: { projectId_email: { projectId: string; email: string } } }) =>
          shares.get(`${where.projectId_email.projectId}:${where.projectId_email.email}`) ?? null
      ),
    },
    universe: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => universes.get(where.id) ?? null),
    },
    worldObject: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => worldObjects.get(where.id) ?? null),
    },
  },
}));

vi.mock("@/lib/controllers/universes", () => ({
  UniversesController: {
    copyWorldObjectToProject: vi.fn(async (worldObjectId: string, projectId: string) => ({
      id: "story-obj-1",
      projectId,
      name: `Copied ${worldObjectId}`,
    })),
  },
}));

vi.mock("@/lib/logger", () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

import { UniversesController } from "@/lib/controllers/universes";
import { POST } from "@/app/api/projects/[id]/copy-world-object/route";

function makeRequest(
  body: Record<string, unknown>,
  identity?: { userId: string; userEmail: string }
): NextRequest {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (identity) {
    headers["x-user-id"] = identity.userId;
    headers["x-user-email"] = identity.userEmail;
  }
  return new NextRequest("http://localhost/api/projects/p-1/copy-world-object", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

const mockParams = { params: Promise.resolve({ id: "p-1" }) };

describe("POST /api/projects/[id]/copy-world-object", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    projects.clear();
    shares.clear();
    universes.clear();
    worldObjects.clear();

    projects.set("p-1", { id: "p-1", userId: "owner-1" });
    shares.set("p-1:editor@example.com", {
      projectId: "p-1",
      email: "editor@example.com",
      role: "EDITOR",
    });
    shares.set("p-1:reader@example.com", {
      projectId: "p-1",
      email: "reader@example.com",
      role: "READER",
    });

    universes.set("u-owner", { id: "u-owner", userId: "owner-1" });
    universes.set("u-editor", { id: "u-editor", userId: "editor-1" });
    universes.set("u-reader", { id: "u-reader", userId: "reader-1" });
    universes.set("u-stranger", { id: "u-stranger", userId: "stranger-1" });

    worldObjects.set("wo-owner", { id: "wo-owner", universeId: "u-owner" });
    worldObjects.set("wo-editor", { id: "wo-editor", universeId: "u-editor" });
    worldObjects.set("wo-reader", { id: "wo-reader", universeId: "u-reader" });
    worldObjects.set("wo-stranger", { id: "wo-stranger", universeId: "u-stranger" });
  });

  it("allows a shared EDITOR who owns the source universe to copy", async () => {
    const res = await POST(
      makeRequest(
        { worldObjectId: "wo-editor" },
        { userId: "editor-1", userEmail: "Editor@Example.com" }
      ),
      mockParams
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: "story-obj-1", projectId: "p-1" });
    expect(UniversesController.copyWorldObjectToProject).toHaveBeenCalledWith("wo-editor", "p-1");
  });

  it("refuses a shared READER even when they own the source universe", async () => {
    const res = await POST(
      makeRequest(
        { worldObjectId: "wo-reader" },
        { userId: "reader-1", userEmail: "reader@example.com" }
      ),
      mockParams
    );

    expect(res.status).toBe(403);
    expect(UniversesController.copyWorldObjectToProject).not.toHaveBeenCalled();
  });

  it("refuses an unrelated user even when they own the source universe", async () => {
    const res = await POST(
      makeRequest(
        { worldObjectId: "wo-stranger" },
        { userId: "stranger-1", userEmail: "stranger@example.com" }
      ),
      mockParams
    );

    expect(res.status).toBe(403);
    expect(UniversesController.copyWorldObjectToProject).not.toHaveBeenCalled();
  });

  it("refuses a shared EDITOR who does not own the source universe", async () => {
    const res = await POST(
      makeRequest(
        { worldObjectId: "wo-owner" },
        { userId: "editor-1", userEmail: "editor@example.com" }
      ),
      mockParams
    );

    expect(res.status).toBe(403);
    expect(UniversesController.copyWorldObjectToProject).not.toHaveBeenCalled();
  });

  it("allows the project owner who owns the source universe to copy", async () => {
    const res = await POST(
      makeRequest(
        { worldObjectId: "wo-owner" },
        { userId: "owner-1", userEmail: "owner@example.com" }
      ),
      mockParams
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: "story-obj-1", projectId: "p-1" });
    expect(UniversesController.copyWorldObjectToProject).toHaveBeenCalledWith("wo-owner", "p-1");
  });

  it("returns 400 when worldObjectId is missing", async () => {
    const res = await POST(
      makeRequest({}, { userId: "owner-1", userEmail: "owner@example.com" }),
      mockParams
    );

    expect(res.status).toBe(400);
    expect(UniversesController.copyWorldObjectToProject).not.toHaveBeenCalled();
  });

  it("returns 404 when the world object does not exist", async () => {
    const res = await POST(
      makeRequest(
        { worldObjectId: "wo-missing" },
        { userId: "editor-1", userEmail: "editor@example.com" }
      ),
      mockParams
    );

    expect(res.status).toBe(404);
    expect(UniversesController.copyWorldObjectToProject).not.toHaveBeenCalled();
  });
});
