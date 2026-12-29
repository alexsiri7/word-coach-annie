import { describe, it, expect, vi, beforeEach } from "vitest";
import { testPrisma } from "./setup";
import { NextRequest } from "next/server";

// ── Mocks ─────────────────────────────────────────────────────────────────────

vi.mock("@/lib/api-auth", () => ({
  getCurrentUserId: vi.fn(() => null),
  validateCsrfHeader: vi.fn(() => null),
}));
vi.mock("@/lib/auth", () => ({
  isGoogleAuthMode: vi.fn(() => true),
  SESSION_COOKIE_NAME: "session",
  REFRESH_COOKIE_NAME: "refresh",
  SESSION_MAX_AGE: 3600,
  REFRESH_MAX_AGE: 2592000,
}));
vi.mock("@/lib/auth-server", () => ({
  verifySessionTokenNode: vi.fn(async () => null),
  verifyRefreshToken: vi.fn(async () => null),
  verifyRefreshTokenClaims: vi.fn(async () => null),
}));
vi.mock("@/lib/token-blocklist", () => ({
  revokeToken: vi.fn(),
}));
vi.mock("@/lib/logger", () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));
vi.mock("@/lib/storage/object-storage", () => ({
  removeObjects: vi.fn(async () => undefined),
}));

import { getCurrentUserId, validateCsrfHeader } from "@/lib/api-auth";
import { isGoogleAuthMode } from "@/lib/auth";
import { verifySessionTokenNode, verifyRefreshToken } from "@/lib/auth-server";
import { revokeToken } from "@/lib/token-blocklist";
import { removeObjects } from "@/lib/storage/object-storage";

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeRequest(body: Record<string, unknown> = {}, withCsrf = true): NextRequest {
  return new NextRequest("http://localhost/api/auth/delete-account", {
    method: "DELETE",
    headers: {
      "Content-Type": "application/json",
      ...(withCsrf ? { "X-CSRF-Protection": "1" } : {}),
    },
    body: JSON.stringify(body),
  });
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("DELETE /api/auth/delete-account", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getCurrentUserId).mockReturnValue(null);
    vi.mocked(isGoogleAuthMode).mockReturnValue(true);
    vi.mocked(validateCsrfHeader).mockReturnValue(null);
    vi.mocked(verifySessionTokenNode).mockResolvedValue(null);
    vi.mocked(verifyRefreshToken).mockResolvedValue(null);
  });

  it("returns 403 without CSRF header", async () => {
    const { NextResponse } = await import("next/server");
    vi.mocked(validateCsrfHeader).mockReturnValue(
      NextResponse.json({ error: "Forbidden" }, { status: 403 })
    );

    const { DELETE } = await import("@/app/api/auth/delete-account/route");
    const res = await DELETE(makeRequest({}, false));
    expect(res.status).toBe(403);
  });

  it("returns 403 in API_TOKEN mode", async () => {
    vi.mocked(isGoogleAuthMode).mockReturnValue(false);

    const { DELETE } = await import("@/app/api/auth/delete-account/route");
    const res = await DELETE(makeRequest());
    expect(res.status).toBe(403);
  });

  it("returns 401 when userId is null", async () => {
    vi.mocked(getCurrentUserId).mockReturnValue(null);

    const { DELETE } = await import("@/app/api/auth/delete-account/route");
    const res = await DELETE(makeRequest());
    expect(res.status).toBe(401);
  });

  it("returns 401 when userId not found in DB", async () => {
    vi.mocked(getCurrentUserId).mockReturnValue("nonexistent-user");

    const { DELETE } = await import("@/app/api/auth/delete-account/route");
    const res = await DELETE(makeRequest());
    expect(res.status).toBe(401);
  });

  it("returns 400 when email is missing", async () => {
    const user = await testPrisma.user.create({
      data: { id: "del-u1", email: "del1@test.com", googleId: "g-del1" },
    });
    vi.mocked(getCurrentUserId).mockReturnValue(user.id);

    const { DELETE } = await import("@/app/api/auth/delete-account/route");
    const res = await DELETE(makeRequest({}));
    expect(res.status).toBe(400);
  });

  it("returns 400 when email does not match", async () => {
    const user = await testPrisma.user.create({
      data: { id: "del-u2", email: "del2@test.com", googleId: "g-del2" },
    });
    vi.mocked(getCurrentUserId).mockReturnValue(user.id);

    const { DELETE } = await import("@/app/api/auth/delete-account/route");
    const res = await DELETE(makeRequest({ email: "wrong@test.com" }));
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toBe("Email does not match");
  });

  it("deletes user and returns 200", async () => {
    const user = await testPrisma.user.create({
      data: { id: "del-u3", email: "del3@test.com", googleId: "g-del3" },
    });
    vi.mocked(getCurrentUserId).mockReturnValue(user.id);

    const { DELETE } = await import("@/app/api/auth/delete-account/route");
    const res = await DELETE(makeRequest({ email: "del3@test.com" }));
    expect(res.status).toBe(200);

    const data = await res.json();
    expect(data.ok).toBe(true);

    // Verify user no longer exists
    const deleted = await testPrisma.user.findUnique({ where: { id: user.id } });
    expect(deleted).toBeNull();
  });

  it("removes the files of the user's location images, snapshots and game reports, and no one else's", async () => {
    const user = await testPrisma.user.create({
      data: { id: "del-img", email: "del-img@test.com", googleId: "g-del-img" },
    });
    const other = await testPrisma.user.create({
      data: { id: "del-img-other", email: "del-img-other@test.com", googleId: "g-del-img-other" },
    });
    const addImage = async (userId: string, prefix: string) => {
      const project = await testPrisma.project.create({ data: { title: "P", userId } });
      const location = await testPrisma.storyObject.create({ data: { projectId: project.id, type: "LOCATION", name: "L" } });
      await testPrisma.locationImage.create({
        data: {
          storyObjectId: location.id, storagePath: `${prefix}/full.webp`, thumbPath: `${prefix}/thumb.webp`,
          width: 1, height: 1, bytes: 1, sha256: prefix,
        },
      });
      await testPrisma.locationSnapshot.create({
        data: {
          storyObjectId: location.id, build: "b1", takenAt: new Date(), storagePath: `${prefix}/snap.webp`,
          sha256: prefix, width: 1, height: 1, things: [],
        },
      });
      await testPrisma.gameReport.createMany({
        data: [
          { projectId: project.id, text: "With a screenshot", storagePath: `${prefix}/report.webp` },
          { projectId: project.id, text: "Words only" },
        ],
      });
    };
    await addImage(user.id, "mine");
    await addImage(other.id, "theirs");
    vi.mocked(getCurrentUserId).mockReturnValue(user.id);

    const { DELETE } = await import("@/app/api/auth/delete-account/route");
    const res = await DELETE(makeRequest({ email: "del-img@test.com" }));
    expect(res.status).toBe(200);

    expect(removeObjects).toHaveBeenCalledTimes(1);
    expect(removeObjects).toHaveBeenCalledWith(["mine/full.webp", "mine/thumb.webp", "mine/snap.webp", "mine/report.webp"]);
    expect(await testPrisma.locationImage.count()).toBe(1);
    expect(await testPrisma.locationSnapshot.count()).toBe(1);
    expect(await testPrisma.gameReport.count({ where: { storagePath: "theirs/report.webp" } })).toBe(1);
  });

  it("clears session and refresh cookies in response", async () => {
    const user = await testPrisma.user.create({
      data: { id: "del-u4", email: "del4@test.com", googleId: "g-del4" },
    });
    vi.mocked(getCurrentUserId).mockReturnValue(user.id);

    const { DELETE } = await import("@/app/api/auth/delete-account/route");
    const res = await DELETE(makeRequest({ email: "del4@test.com" }));
    expect(res.status).toBe(200);

    const setCookie = res.headers.get("set-cookie");
    expect(setCookie).toBeTruthy();
    expect(setCookie).toContain("session=");
    expect(setCookie).toContain("refresh=");
    expect(setCookie).toContain("Max-Age=0");
  });

  it("revokes session token on successful deletion", async () => {
    const user = await testPrisma.user.create({
      data: { id: "del-u5", email: "del5@test.com", googleId: "g-del5" },
    });
    vi.mocked(getCurrentUserId).mockReturnValue(user.id);
    vi.mocked(verifySessionTokenNode).mockResolvedValue({ jti: "jti-abc", userId: user.id, email: "del5@test.com", name: "Test" });

    const { DELETE } = await import("@/app/api/auth/delete-account/route");
    const req = new NextRequest("http://localhost/api/auth/delete-account", {
      method: "DELETE",
      headers: { "Content-Type": "application/json", "X-CSRF-Protection": "1", Cookie: "session=tok123" },
      body: JSON.stringify({ email: "del5@test.com" }),
    });
    const res = await DELETE(req);

    expect(res.status).toBe(200);
    expect(vi.mocked(revokeToken)).toHaveBeenCalledWith("jti-abc", user.id, expect.any(Date));
  });

  it("revokes refresh token on successful deletion", async () => {
    const user = await testPrisma.user.create({
      data: { id: "del-u12", email: "del12@test.com", googleId: "g-del12" },
    });
    vi.mocked(getCurrentUserId).mockReturnValue(user.id);
    vi.mocked(verifyRefreshToken).mockResolvedValue({ jti: "jti-refresh", userId: user.id, email: "del12@test.com", name: "Test" });

    const { DELETE } = await import("@/app/api/auth/delete-account/route");
    const req = new NextRequest("http://localhost/api/auth/delete-account", {
      method: "DELETE",
      headers: { "Content-Type": "application/json", "X-CSRF-Protection": "1", Cookie: "refresh=tok789" },
      body: JSON.stringify({ email: "del12@test.com" }),
    });
    const res = await DELETE(req);

    expect(res.status).toBe(200);
    expect(vi.mocked(revokeToken)).toHaveBeenCalledWith("jti-refresh", user.id, expect.any(Date));
  });

  it("still returns 200 when revokeToken throws (best-effort)", async () => {
    const user = await testPrisma.user.create({
      data: { id: "del-u6", email: "del6@test.com", googleId: "g-del6" },
    });
    vi.mocked(getCurrentUserId).mockReturnValue(user.id);
    vi.mocked(verifySessionTokenNode).mockResolvedValue({ jti: "jti-xyz", userId: user.id, email: "del6@test.com", name: "Test" });
    vi.mocked(revokeToken).mockRejectedValue(new Error("DB down"));

    const { DELETE } = await import("@/app/api/auth/delete-account/route");
    const req = new NextRequest("http://localhost/api/auth/delete-account", {
      method: "DELETE",
      headers: { "Content-Type": "application/json", "X-CSRF-Protection": "1", Cookie: "session=tok456" },
      body: JSON.stringify({ email: "del6@test.com" }),
    });
    const res = await DELETE(req);
    expect(res.status).toBe(200);
  });

  it("deletes user's projects and credentials along with account", async () => {
    const user = await testPrisma.user.create({
      data: { id: "del-u7", email: "del7@test.com", googleId: "g-del7" },
    });
    const project = await testPrisma.project.create({
      data: { id: "proj-del7", title: "My Novel", userId: user.id },
    });
    await testPrisma.googleCredential.create({
      data: { userId: user.id, accessToken: "tok", refreshToken: "ref", expiresAt: new Date("2030-01-01") },
    });
    vi.mocked(getCurrentUserId).mockReturnValue(user.id);

    const { DELETE } = await import("@/app/api/auth/delete-account/route");
    const res = await DELETE(makeRequest({ email: "del7@test.com" }));
    expect(res.status).toBe(200);

    expect(await testPrisma.user.findUnique({ where: { id: user.id } })).toBeNull();
    expect(await testPrisma.project.findUnique({ where: { id: project.id } })).toBeNull();
    expect(await testPrisma.googleCredential.findFirst({ where: { userId: user.id } })).toBeNull();
  });

  it("deletes the user's opportunities without tripping the provider's restrict rule", async () => {
    const user = await testPrisma.user.create({
      data: { id: "del-u9", email: "del9@test.com", googleId: "g-del9" },
    });
    const provider = await testPrisma.provider.create({
      data: { userId: user.id, name: "Contest Org" },
    });
    const opportunity = await testPrisma.opportunity.create({
      data: {
        userId: user.id,
        providerId: provider.id,
        title: "Spring Prize",
        closeDate: new Date("2030-04-01"),
      },
    });
    vi.mocked(getCurrentUserId).mockReturnValue(user.id);

    const { DELETE } = await import("@/app/api/auth/delete-account/route");
    const res = await DELETE(makeRequest({ email: "del9@test.com" }));
    expect(res.status).toBe(200);

    expect(await testPrisma.opportunity.findUnique({ where: { id: opportunity.id } })).toBeNull();
    expect(await testPrisma.provider.findUnique({ where: { id: provider.id } })).toBeNull();
  });

  it("deletes the user's project-less writing tasks along with account", async () => {
    const user = await testPrisma.user.create({
      data: { id: "del-u10", email: "del10@test.com", googleId: "g-del10" },
    });
    const task = await testPrisma.writingTask.create({
      data: { userId: user.id, name: "Practice" },
    });
    vi.mocked(getCurrentUserId).mockReturnValue(user.id);

    const { DELETE } = await import("@/app/api/auth/delete-account/route");
    const res = await DELETE(makeRequest({ email: "del10@test.com" }));
    expect(res.status).toBe(200);

    expect(await testPrisma.writingTask.findUnique({ where: { id: task.id } })).toBeNull();
  });

  it("deletes shares granted to the user's email on other owners' projects", async () => {
    const owner = await testPrisma.user.create({
      data: { id: "del-owner11", email: "owner11@test.com", googleId: "g-owner11" },
    });
    const project = await testPrisma.project.create({
      data: { id: "proj-del11", title: "Shared Novel", userId: owner.id },
    });
    await testPrisma.projectShare.createMany({
      data: [
        { projectId: project.id, email: "del11@test.com" },
        { projectId: project.id, email: "someone-else@test.com" },
      ],
    });
    const user = await testPrisma.user.create({
      data: { id: "del-u11", email: "Del11@test.com", googleId: "g-del11" },
    });
    vi.mocked(getCurrentUserId).mockReturnValue(user.id);

    const { DELETE } = await import("@/app/api/auth/delete-account/route");
    const res = await DELETE(makeRequest({ email: "Del11@test.com" }));
    expect(res.status).toBe(200);

    const remaining = await testPrisma.projectShare.findMany({ where: { projectId: project.id } });
    expect(remaining.map((s) => s.email)).toEqual(["someone-else@test.com"]);
  });

  it("returns 400 for malformed email format", async () => {
    const user = await testPrisma.user.create({
      data: { id: "del-u8", email: "del8@test.com", googleId: "g-del8" },
    });
    vi.mocked(getCurrentUserId).mockReturnValue(user.id);

    const { DELETE } = await import("@/app/api/auth/delete-account/route");
    const res = await DELETE(makeRequest({ email: "notanemail" }));
    expect(res.status).toBe(400);
  });
});
