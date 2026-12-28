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

  it("keeps distinct ZIP entries when sanitized titles collide", async () => {
    vi.mocked(getCurrentUserId).mockReturnValue("user-collide");
    const user = await testPrisma.user.create({
      data: { id: "user-collide", email: "collide@test.com", googleId: "g-collide" },
    });
    const draftSpace = await testPrisma.project.create({
      data: { title: "Draft 1", author: "Author", userId: user.id },
    });
    const draftHyphen = await testPrisma.project.create({
      data: { title: "Draft-1", author: "Author", userId: user.id },
    });

    const { GET } = await import("@/app/api/projects/export-all/route");
    const res = await GET(makeGetRequest());
    expect(res.status).toBe(200);

    const zip = await JSZip.loadAsync(Buffer.from(await res.arrayBuffer()));
    const entries = Object.keys(zip.files).sort();
    expect(entries).toEqual(
      [`Draft_1-${draftSpace.id}.json`, `Draft_1-${draftHyphen.id}.json`].sort()
    );
    expect(entries[0]).not.toBe(entries[1]);

    const dataSpace = JSON.parse(
      await zip.file(`Draft_1-${draftSpace.id}.json`)!.async("string")
    );
    const dataHyphen = JSON.parse(
      await zip.file(`Draft_1-${draftHyphen.id}.json`)!.async("string")
    );
    expect(dataSpace.project.id).toBe(draftSpace.id);
    expect(dataHyphen.project.id).toBe(draftHyphen.id);
  });

  it("keeps distinct ZIP entries when projects have identical titles", async () => {
    vi.mocked(getCurrentUserId).mockReturnValue("user-identical");
    const user = await testPrisma.user.create({
      data: { id: "user-identical", email: "identical@test.com", googleId: "g-identical" },
    });
    const first = await testPrisma.project.create({
      data: { title: "Untitled Novel", author: "Author", userId: user.id },
    });
    const second = await testPrisma.project.create({
      data: { title: "Untitled Novel", author: "Author", userId: user.id },
    });

    const { GET } = await import("@/app/api/projects/export-all/route");
    const res = await GET(makeGetRequest());
    expect(res.status).toBe(200);

    const zip = await JSZip.loadAsync(Buffer.from(await res.arrayBuffer()));
    const entries = Object.keys(zip.files).sort();
    expect(entries).toEqual(
      [`Untitled_Novel-${first.id}.json`, `Untitled_Novel-${second.id}.json`].sort()
    );

    const dataFirst = JSON.parse(
      await zip.file(`Untitled_Novel-${first.id}.json`)!.async("string")
    );
    const dataSecond = JSON.parse(
      await zip.file(`Untitled_Novel-${second.id}.json`)!.async("string")
    );
    expect(dataFirst.project.id).toBe(first.id);
    expect(dataSecond.project.id).toBe(second.id);
  });
});
