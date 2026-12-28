import { describe, it, expect, vi, beforeEach } from "vitest";
import { testPrisma } from "./setup";
import { NextRequest } from "next/server";
import JSZip from "jszip";

// ── Mocks ─────────────────────────────────────────────────────────────────────

vi.mock("@/lib/api-auth", () => ({
  getCurrentUserId: vi.fn(() => null),
}));

vi.mock("@/lib/auth", () => ({
  isGoogleAuthMode: vi.fn(() => true),
}));

vi.mock("@/lib/export-json", () => ({
  exportProjectJson: vi.fn(async (id: string) => ({
    exportVersion: 1,
    project: { id, title: "Exported" },
    structureNodes: [],
    contentVersions: [],
    storyObjects: [],
  })),
}));

vi.mock("@/lib/logger", () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

import { getCurrentUserId } from "@/lib/api-auth";
import { isGoogleAuthMode } from "@/lib/auth";
import { exportProjectJson } from "@/lib/export-json";
import { logger } from "@/lib/logger";

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeGetRequest(): NextRequest {
  return new NextRequest("http://localhost/api/projects/export-all", {
    method: "GET",
  });
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("GET /api/projects/export-all", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getCurrentUserId).mockReturnValue(null);
    vi.mocked(isGoogleAuthMode).mockReturnValue(true);
  });

  it("returns 401 when no userId in Google auth mode", async () => {
    const { GET } = await import("@/app/api/projects/export-all/route");
    const res = await GET(makeGetRequest());
    expect(res.status).toBe(401);
  });

  it("returns 404 when user has 0 projects", async () => {
    vi.mocked(getCurrentUserId).mockReturnValue("user-no-projects");
    const { GET } = await import("@/app/api/projects/export-all/route");
    const res = await GET(makeGetRequest());
    expect(res.status).toBe(404);
  });

  it("returns ZIP with projects for authenticated user", async () => {
    vi.mocked(getCurrentUserId).mockReturnValue("user-zip");
    const user = await testPrisma.user.create({
      data: { id: "user-zip", email: "zip@test.com", googleId: "g-zip" },
    });
    await testPrisma.project.create({ data: { title: "Project A", author: "Author", userId: user.id } });
    await testPrisma.project.create({ data: { title: "Project B", author: "Author", userId: user.id } });

    const { GET } = await import("@/app/api/projects/export-all/route");
    const res = await GET(makeGetRequest());

    expect(res.status).toBe(200);

    const body = Buffer.from(await res.arrayBuffer());
    expect(body.length).toBeGreaterThan(0);
    // ZIP magic bytes: PK\x03\x04
    expect(body[0]).toBe(0x50);
    expect(body[1]).toBe(0x4b);
  });

  it("logs error when exportProjectJson throws mid-archive", async () => {
    vi.mocked(getCurrentUserId).mockReturnValue("user-err");
    const user = await testPrisma.user.create({
      data: { id: "user-err", email: "err@test.com", googleId: "g-err" },
    });
    await testPrisma.project.create({
      data: { title: "Fail Project", author: "Author", userId: user.id },
    });

    vi.mocked(exportProjectJson).mockRejectedValueOnce(new Error("DB timeout"));

    const { GET } = await import("@/app/api/projects/export-all/route");
    const res = await GET(makeGetRequest());

    // Headers are already flushed as 200 (streaming response); consume the body
    // to allow the background populateArchive() to run and error to propagate.
    try {
      await res.arrayBuffer();
    } catch {
      // Stream error during body consumption is expected when the archive fails mid-stream.
    }

    // Give populateArchive()'s .catch() handler a chance to execute
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(vi.mocked(logger.error)).toHaveBeenCalledWith(
      expect.stringContaining("archive error"),
      expect.any(Error)
    );
  });

  it("response has correct content-type and content-disposition headers", async () => {
    vi.mocked(getCurrentUserId).mockReturnValue("user-headers");
    const user = await testPrisma.user.create({
      data: { id: "user-headers", email: "headers@test.com", googleId: "g-headers" },
    });
    await testPrisma.project.create({ data: { title: "Solo Project", author: "Author", userId: user.id } });

    const { GET } = await import("@/app/api/projects/export-all/route");
    const res = await GET(makeGetRequest());

    expect(res.headers.get("content-type")).toContain("application/zip");
    expect(res.headers.get("content-disposition")).toContain("attachment");
    expect(res.headers.get("content-disposition")).toContain("annie-export-");
    expect(res.headers.get("content-disposition")).toContain(".zip");
  });

  it("returns 200 with ZIP when userId is null in API_TOKEN mode", async () => {
    vi.mocked(getCurrentUserId).mockReturnValue(null);
    vi.mocked(isGoogleAuthMode).mockReturnValue(false);

    const user = await testPrisma.user.create({
      data: { id: "any-user", email: "any@test.com", googleId: "g-any" },
    });
    await testPrisma.project.create({
      data: { title: "Token Project", author: "Author", userId: user.id },
    });

    const { GET } = await import("@/app/api/projects/export-all/route");
    const res = await GET(makeGetRequest());

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/zip");
    expect(res.headers.get("content-disposition")).toMatch(/attachment.*\.zip/);
  });

  it("scopes to user when userId is present", async () => {
    vi.mocked(getCurrentUserId).mockReturnValue("user-abc");

    // Create a project owned by a different user — should not appear
    const otherUser = await testPrisma.user.create({
      data: { id: "other-user", email: "other@test.com", googleId: "g-other" },
    });
    await testPrisma.project.create({
      data: { title: "Other Project", author: "Other", userId: otherUser.id },
    });

    const { GET } = await import("@/app/api/projects/export-all/route");
    const res = await GET(makeGetRequest());

    // user-abc has no projects, so should get 404
    expect(res.status).toBe(404);
  });

  it("keeps distinct ZIP entries when titles are identical or sanitize alike", async () => {
    vi.mocked(getCurrentUserId).mockReturnValue("user-collide");
    const user = await testPrisma.user.create({
      data: { id: "user-collide", email: "collide@test.com", googleId: "g-collide" },
    });
    const created = await Promise.all([
      testPrisma.project.create({ data: { title: "Draft 1", author: "Author", userId: user.id } }),
      testPrisma.project.create({ data: { title: "Draft-1", author: "Author", userId: user.id } }),
      testPrisma.project.create({ data: { title: "Draft 1", author: "Author", userId: user.id } }),
    ]);

    const { GET } = await import("@/app/api/projects/export-all/route");
    const res = await GET(makeGetRequest());
    expect(res.status).toBe(200);

    const zip = await JSZip.loadAsync(Buffer.from(await res.arrayBuffer()));
    const entries = Object.keys(zip.files).sort();
    expect(entries).toHaveLength(3);
    expect(entries).toEqual(created.map((p) => `Draft_1-${p.id}.json`).sort());

    for (const project of created) {
      const data = JSON.parse(
        await zip.file(`Draft_1-${project.id}.json`)!.async("string")
      );
      expect(data.project.id).toBe(project.id);
    }
  });

  it("caps long entry names at 255 bytes while keeping entries distinct", async () => {
    vi.mocked(getCurrentUserId).mockReturnValue("user-long-title");
    const user = await testPrisma.user.create({
      data: { id: "user-long-title", email: "long@test.com", googleId: "g-long" },
    });
    const prefix = "A".repeat(240);
    const first = await testPrisma.project.create({
      data: { title: `${prefix}1`, author: "Author", userId: user.id },
    });
    const second = await testPrisma.project.create({
      data: {
        id: "12345678-1234-1234-1234-123456789012",
        title: `${prefix}2`,
        author: "Author",
        userId: user.id,
      },
    });

    const { GET } = await import("@/app/api/projects/export-all/route");
    const res = await GET(makeGetRequest());
    expect(res.status).toBe(200);

    const zip = await JSZip.loadAsync(Buffer.from(await res.arrayBuffer()));
    const entries = Object.keys(zip.files);
    expect(entries).toHaveLength(2);

    for (const project of [first, second]) {
      const entryName = entries.find((name) => name.endsWith(`-${project.id}.json`));
      expect(entryName).toBeDefined();
      expect(entryName).toMatch(/^A{200,}-/);
      expect(Buffer.byteLength(entryName!, "utf8")).toBeLessThanOrEqual(255);
      const data = JSON.parse(await zip.file(entryName!)!.async("string"));
      expect(data.project.id).toBe(project.id);
    }
  });
});
