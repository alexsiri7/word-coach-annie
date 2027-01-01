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
vi.mock("@/lib/export-json", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/export-json")>()),
  exportProjectJson: vi.fn(async (id: string) => ({
    exportVersion: 1,
    project: { id, title: "Test" },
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
import { createPersonalToken } from "@/lib/personal-tokens";
import { createMcpGrant } from "@/lib/mcp-grants";
import { registerClient } from "@/lib/oauth-store";

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeRequest(): NextRequest {
  return new NextRequest("http://localhost/api/auth/export-data", { method: "GET" });
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("GET /api/auth/export-data", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getCurrentUserId).mockReturnValue(null);
    vi.mocked(isGoogleAuthMode).mockReturnValue(true);
  });

  it("returns 401 for unauthenticated request in Google auth mode", async () => {
    const { GET } = await import("@/app/api/auth/export-data/route");
    const res = await GET(makeRequest());
    expect(res.status).toBe(401);
  });

  it("returns 401 when userId exists but user is not in DB", async () => {
    vi.mocked(getCurrentUserId).mockReturnValue("nonexistent-user");
    const { GET } = await import("@/app/api/auth/export-data/route");
    const res = await GET(makeRequest());
    expect(res.status).toBe(401);
  });

  it("returns ZIP without profile/ai-settings in API_TOKEN mode", async () => {
    vi.mocked(getCurrentUserId).mockReturnValue(null);
    vi.mocked(isGoogleAuthMode).mockReturnValue(false);

    const user = await testPrisma.user.create({
      data: { id: "token-user", email: "t@test.com", googleId: "g-t" },
    });
    await testPrisma.project.create({
      data: { title: "Token Project", author: "Author", userId: user.id },
    });

    const { GET } = await import("@/app/api/auth/export-data/route");
    const res = await GET(makeRequest());

    expect(res.status).toBe(200);
    const buf = Buffer.from(await res.arrayBuffer());
    const zip = await JSZip.loadAsync(buf);

    expect(zip.file("profile.json")).toBeNull();
    expect(zip.file("ai-settings.json")).toBeNull();
    const projectFiles = Object.keys(zip.files).filter((n) => n.startsWith("projects/"));
    expect(projectFiles.length).toBeGreaterThan(0);
  });

  it("returns ZIP with correct headers for authenticated user", async () => {
    const user = await testPrisma.user.create({
      data: { id: "u1", email: "x@test.com", googleId: "g1" },
    });
    vi.mocked(getCurrentUserId).mockReturnValue(user.id);

    const { GET } = await import("@/app/api/auth/export-data/route");
    const res = await GET(makeRequest());

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/zip");
    expect(res.headers.get("content-disposition")).toContain("annie-full-export-");

    // ZIP magic bytes: PK\x03\x04
    const buf = Buffer.from(await res.arrayBuffer());
    expect(buf[0]).toBe(0x50);
    expect(buf[1]).toBe(0x4b);
  });

  it("does NOT include apiKey in AI settings export", async () => {
    const user = await testPrisma.user.create({
      data: { id: "u2", email: "y@test.com", googleId: "g2" },
    });
    await testPrisma.userAiSettings.create({
      data: {
        userId: user.id,
        apiKey: "sk-secret-key",
        model: "claude-opus-4-6",
      },
    });
    vi.mocked(getCurrentUserId).mockReturnValue(user.id);

    const { GET } = await import("@/app/api/auth/export-data/route");
    const res = await GET(makeRequest());
    const buf = Buffer.from(await res.arrayBuffer());

    const zip = await JSZip.loadAsync(buf);
    const aiFile = zip.file("ai-settings.json");
    expect(aiFile).not.toBeNull();
    const aiContent = JSON.parse(await aiFile!.async("string"));
    expect(aiContent).not.toHaveProperty("apiKey");
    expect(aiContent).toHaveProperty("model", "claude-opus-4-6");
  });

  it("includes profile.json without sensitive fields", async () => {
    const user = await testPrisma.user.create({
      data: { id: "u3", email: "z@test.com", googleId: "g3", name: "Test User" },
    });
    vi.mocked(getCurrentUserId).mockReturnValue(user.id);

    const { GET } = await import("@/app/api/auth/export-data/route");
    const res = await GET(makeRequest());
    const buf = Buffer.from(await res.arrayBuffer());

    const zip = await JSZip.loadAsync(buf);
    const profileFile = zip.file("profile.json");
    expect(profileFile).not.toBeNull();
    const profile = JSON.parse(await profileFile!.async("string"));
    expect(profile).toHaveProperty("id", user.id);
    expect(profile).toHaveProperty("email", "z@test.com");
    expect(profile).not.toHaveProperty("googleId");
  });

  it("includes consents.json in export for authenticated user", async () => {
    const user = await testPrisma.user.create({
      data: { id: "u-consent", email: "consent@test.com", googleId: "g-consent" },
    });
    await testPrisma.userConsent.create({
      data: {
        userId: user.id,
        feature: "sentry_replay",
        consentGiven: false,
      },
    });
    vi.mocked(getCurrentUserId).mockReturnValue(user.id);

    const { GET } = await import("@/app/api/auth/export-data/route");
    const res = await GET(makeRequest());
    const buf = Buffer.from(await res.arrayBuffer());

    const zip = await JSZip.loadAsync(buf);
    const consentsFile = zip.file("consents.json");
    expect(consentsFile).not.toBeNull();
    const consents = JSON.parse(await consentsFile!.async("string"));
    expect(consents).toHaveLength(1);
    expect(consents[0].feature).toBe("sentry_replay");
    expect(consents[0].consentGiven).toBe(false);
    expect(consents[0]).toHaveProperty("updatedAt");
  });

  it("logs error when exportProjectJson throws mid-archive", async () => {
    const user = await testPrisma.user.create({
      data: { id: "u-err", email: "err@test.com", googleId: "g-err" },
    });
    await testPrisma.project.create({
      data: { title: "Fail Project", author: "Author", userId: user.id },
    });
    vi.mocked(getCurrentUserId).mockReturnValue(user.id);
    vi.mocked(exportProjectJson).mockRejectedValueOnce(new Error("DB timeout"));

    const { GET } = await import("@/app/api/auth/export-data/route");
    const res = await GET(makeRequest());

    // Headers are already flushed as 200 (streaming); consume body to let background work run.
    try {
      await res.arrayBuffer();
    } catch {
      // Stream error on consumption is expected when archive fails mid-stream.
    }

    // Allow populateArchive()'s .catch() handler to execute.
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(vi.mocked(logger.error)).toHaveBeenCalledWith(
      expect.stringContaining("archive error"),
      expect.any(Error)
    );
  });

  it("sanitizes project titles in ZIP filenames", async () => {
    const user = await testPrisma.user.create({
      data: { id: "u4", email: "w@test.com", googleId: "g4" },
    });
    const project = await testPrisma.project.create({
      data: { title: "My Project: Draft #1!", author: "Author", userId: user.id },
    });
    vi.mocked(getCurrentUserId).mockReturnValue(user.id);

    const { GET } = await import("@/app/api/auth/export-data/route");
    const res = await GET(makeRequest());
    const buf = Buffer.from(await res.arrayBuffer());

    const zip = await JSZip.loadAsync(buf);
    const entries = Object.keys(zip.files);
    const projectFiles = entries.filter((n) => n.startsWith("projects/"));
    expect(projectFiles.length).toBeGreaterThan(0);
    // Title should have special chars replaced with underscores
    expect(projectFiles[0]).toBe(`projects/My_Project__Draft__1_-${project.id}.json`);
  });

  async function exportZip(userId: string) {
    vi.mocked(getCurrentUserId).mockReturnValue(userId);
    const { GET } = await import("@/app/api/auth/export-data/route");
    const res = await GET(makeRequest());
    return JSZip.loadAsync(Buffer.from(await res.arrayBuffer()));
  }

  async function readJson(zip: JSZip, name: string) {
    const file = zip.file(name);
    expect(file, name).not.toBeNull();
    return JSON.parse(await file!.async("string"));
  }

  it("keeps both projects when sanitized titles collide", async () => {
    const user = await testPrisma.user.create({
      data: { id: "u-collide", email: "c@test.com", googleId: "g-collide" },
    });
    const a = await testPrisma.project.create({ data: { title: "Draft 1", userId: user.id } });
    const b = await testPrisma.project.create({ data: { title: "Draft-1", userId: user.id } });

    const zip = await exportZip(user.id);

    const projectFiles = Object.keys(zip.files).filter((n) => n.startsWith("projects/"));
    expect(projectFiles.sort()).toEqual(
      [`projects/Draft_1-${a.id}.json`, `projects/Draft_1-${b.id}.json`].sort()
    );
  });

  it("includes project-scoped account data in each project entry", async () => {
    const user = await testPrisma.user.create({
      data: { id: "u-acct", email: "acct@test.com", googleId: "g-acct" },
    });
    const universe = await testPrisma.universe.create({
      data: { title: "World", userId: user.id },
    });
    const project = await testPrisma.project.create({
      data: { title: "Novel", userId: user.id, universeId: universe.id },
    });
    const provider = await testPrisma.provider.create({
      data: { name: "Lit Mag", userId: user.id },
    });
    const opportunity = await testPrisma.opportunity.create({
      data: { title: "Contest", providerId: provider.id, userId: user.id, closeDate: new Date() },
    });
    await testPrisma.projectShare.create({
      data: { projectId: project.id, email: "friend@test.com" },
    });
    await testPrisma.peerReview.create({
      data: { projectId: project.id, publisher: {}, reader: {}, writer: {}, consensus: {} },
    });
    await testPrisma.writingTask.create({
      data: { projectId: project.id, userId: user.id, name: "Revise ch. 1" },
    });
    await testPrisma.contestSubmission.create({
      data: {
        projectId: project.id,
        providerId: provider.id,
        contestName: "Contest",
        submissionDate: new Date(),
      },
    });
    await testPrisma.publicationSubmission.create({
      data: { projectId: project.id, venueName: "Venue", submissionDate: new Date() },
    });
    await testPrisma.opportunityCandidate.create({
      data: { projectId: project.id, opportunityId: opportunity.id },
    });
    const reportWithShot = await testPrisma.gameReport.create({
      data: {
        projectId: project.id,
        text: "Door won't open",
        context: { room: "hall", act: "act-1" },
        storagePath: `${project.id}/reports/shot.webp`,
        width: 800,
        height: 600,
        status: "done",
        note: "Fixed trigger",
      },
    });
    const reportNoShot = await testPrisma.gameReport.create({
      data: {
        projectId: project.id,
        text: "Typo in sign",
        context: { room: "town" },
      },
    });
    const siblingProject = await testPrisma.project.create({
      data: { title: "Side Story", userId: user.id },
    });
    await testPrisma.gameReport.create({
      data: { projectId: siblingProject.id, text: "Other project report" },
    });

    const zip = await exportZip(user.id);
    const data = await readJson(zip, `projects/Novel-${project.id}.json`);

    expect(data.universeId).toBe(universe.id);
    expect(data.shares).toHaveLength(1);
    expect(data.peerReviews).toHaveLength(1);
    expect(data.writingTasks).toHaveLength(1);
    expect(data.contestSubmissions).toHaveLength(1);
    expect(data.publicationSubmissions).toHaveLength(1);
    expect(data.opportunityCandidates).toHaveLength(1);
    expect(data.gameReports).toEqual([
      {
        id: reportWithShot.id,
        text: "Door won't open",
        context: { room: "hall", act: "act-1" },
        width: 800,
        height: 600,
        status: "done",
        note: "Fixed trigger",
        hasScreenshot: true,
        createdAt: reportWithShot.createdAt.toISOString(),
        updatedAt: reportWithShot.updatedAt.toISOString(),
      },
      {
        id: reportNoShot.id,
        text: "Typo in sign",
        context: { room: "town" },
        width: null,
        height: null,
        status: "open",
        note: "",
        hasScreenshot: false,
        createdAt: reportNoShot.createdAt.toISOString(),
        updatedAt: reportNoShot.updatedAt.toISOString(),
      },
    ]);
    expect(JSON.stringify(data.gameReports)).not.toContain("storagePath");
    expect(JSON.stringify(data.gameReports)).not.toContain("shot.webp");
  });

  it("exports user-scoped data once at the top level, scoped to the user", async () => {
    const userA = await testPrisma.user.create({
      data: { id: "u-a", email: "a@test.com", googleId: "g-a" },
    });
    const userB = await testPrisma.user.create({
      data: { id: "u-b", email: "b@test.com", googleId: "g-b" },
    });
    const universe = await testPrisma.universe.create({
      data: { title: "Middle Earth", userId: userA.id },
    });
    const worldObject = await testPrisma.worldObject.create({
      data: { universeId: universe.id, type: "CHARACTER", name: "Frodo" },
    });
    await testPrisma.worldObjectTimelineEntry.create({
      data: { worldObjectId: worldObject.id, label: "Young" },
    });
    const provider = await testPrisma.provider.create({
      data: { name: "A Provider", userId: userA.id },
    });
    await testPrisma.opportunity.create({
      data: { title: "A Opp", providerId: provider.id, userId: userA.id, closeDate: new Date() },
    });
    await testPrisma.writingTask.create({
      data: { userId: userA.id, name: "Practice" },
    });
    const project = await testPrisma.project.create({ data: { title: "P", userId: userA.id } });
    await testPrisma.writingTask.create({
      data: { projectId: project.id, userId: userA.id, name: "Project task" },
    });
    const storyObject = await testPrisma.storyObject.create({
      data: { projectId: project.id, type: "CHARACTER", name: "Frodo (story)" },
    });
    const toFrodo = await testPrisma.relationship.create({
      data: { type: "same_as", fromObjectId: storyObject.id, toWorldObjectId: worldObject.id },
    });
    const fromFrodo = await testPrisma.relationship.create({
      data: { type: "same_as", fromWorldObjectId: worldObject.id, toObjectId: storyObject.id },
    });
    const otherUniverse = await testPrisma.universe.create({
      data: { title: "Other", userId: userB.id },
    });
    const [gollum, smeagol] = await Promise.all(
      ["Gollum", "Smeagol"].map((name) =>
        testPrisma.worldObject.create({
          data: { universeId: otherUniverse.id, type: "CHARACTER", name },
        }),
      ),
    );
    await testPrisma.relationship.create({
      data: { type: "same_as", fromWorldObjectId: gollum.id, toWorldObjectId: smeagol.id },
    });
    const providerB = await testPrisma.provider.create({
      data: { name: "B Provider", userId: userB.id },
    });
    await testPrisma.opportunity.create({
      data: { title: "B Opp", providerId: providerB.id, userId: userB.id, closeDate: new Date() },
    });
    await testPrisma.writingTask.create({ data: { userId: userB.id, name: "B Practice" } });

    const zip = await exportZip(userA.id);

    const universeData = await readJson(zip, `universes/Middle_Earth-${universe.id}.json`);
    expect(universeData.worldObjects).toHaveLength(1);
    expect(universeData.worldObjects[0].timeline).toHaveLength(1);
    expect(universeData.relationships.map((r: { id: string }) => r.id).sort()).toEqual(
      [toFrodo.id, fromFrodo.id].sort(),
    );
    expect(zip.file(`universes/Other-${otherUniverse.id}.json`)).toBeNull();

    const providers = await readJson(zip, "providers.json");
    expect(providers.map((p: { name: string }) => p.name)).toEqual(["A Provider"]);
    const opportunities = await readJson(zip, "opportunities.json");
    expect(opportunities.map((o: { title: string }) => o.title)).toEqual(["A Opp"]);
    const tasks = await readJson(zip, "writing-tasks.json");
    expect(tasks.map((t: { name: string }) => t.name)).toEqual(["Practice"]);
  });

  it("exports API token metadata and MCP grants scoped to the user, omitting secrets", async () => {
    const userA = await testPrisma.user.create({
      data: { id: "u-sec-a", email: "seca@test.com", googleId: "g-sec-a" },
    });
    const userB = await testPrisma.user.create({
      data: { id: "u-sec-b", email: "secb@test.com", googleId: "g-sec-b" },
    });

    const projectA = await testPrisma.project.create({ data: { title: "A Game", userId: userA.id } });
    const { token: tokenA, apiToken: metaA } = await createPersonalToken(userA.id, "Punland dev", "game-dev", projectA.id);
    const { token: tokenB } = await createPersonalToken(userB.id, "Other user token", "read");
    const rowA = await testPrisma.apiToken.findUniqueOrThrow({ where: { id: metaA.id } });

    await registerClient({
      client_id: "client-claude",
      client_name: "Claude Desktop",
      redirect_uris: ["http://localhost:4000/callback"],
      grant_types: ["authorization_code", "refresh_token"],
      registered_at: Date.now(),
    });
    await createMcpGrant("grant-a-1", userA.id, "client-claude");
    await createMcpGrant("grant-b-1", userB.id, "client-claude");

    await testPrisma.gameReport.create({
      data: { projectId: projectA.id, text: "A game report" },
    });
    const projectB = await testPrisma.project.create({ data: { title: "B Game", userId: userB.id } });
    await testPrisma.gameReport.create({
      data: { projectId: projectB.id, text: "B private report", storagePath: `${projectB.id}/reports/b.webp` },
    });

    const zip = await exportZip(userA.id);

    const apiTokens = await readJson(zip, "api-tokens.json");
    expect(apiTokens).toEqual([
      {
        id: metaA.id,
        name: "Punland dev",
        scope: "game-dev",
        hint: tokenA.slice(-4),
        createdAt: metaA.createdAt.toISOString(),
        lastUsedAt: null,
        projectId: projectA.id,
      },
    ]);
    expect(apiTokens[0]).not.toHaveProperty("tokenHash");
    expect(apiTokens[0]).not.toHaveProperty("userId");

    const rawApiTokens = await zip.file("api-tokens.json")!.async("string");
    expect(rawApiTokens).not.toContain(tokenA);
    expect(rawApiTokens).not.toContain(tokenB);
    expect(rawApiTokens).not.toContain(rowA.tokenHash);
    expect(rawApiTokens).not.toContain("Other user token");

    const mcpGrants = await readJson(zip, "mcp-grants.json");
    expect(mcpGrants).toEqual([
      {
        id: "grant-a-1",
        clientId: "client-claude",
        clientName: "Claude Desktop",
        createdAt: expect.any(String),
        lastUsedAt: expect.any(String),
      },
    ]);
    expect(mcpGrants[0]).not.toHaveProperty("userId");
    expect(JSON.stringify(mcpGrants)).not.toContain("grant-b-1");
    expect(zip.file(`projects/B_Game-${projectB.id}.json`)).toBeNull();

    const projectAData = await readJson(zip, `projects/A_Game-${projectA.id}.json`);
    expect(projectAData.gameReports).toHaveLength(1);
    expect(projectAData.gameReports[0]).toMatchObject({ text: "A game report" });
    expect(JSON.stringify(projectAData.gameReports)).not.toContain("B private report");
  });

  it("includes API tokens, MCP grants, and game reports in API_TOKEN single-user mode", async () => {
    vi.mocked(getCurrentUserId).mockReturnValue(null);
    vi.mocked(isGoogleAuthMode).mockReturnValue(false);

    const user = await testPrisma.user.create({
      data: { id: "single-user", email: "single@test.com", googleId: "g-single" },
    });
    const project = await testPrisma.project.create({
      data: { title: "Single Game", userId: user.id },
    });
    await testPrisma.gameReport.create({
      data: { projectId: project.id, text: "Single mode report", storagePath: `${project.id}/reports/s.webp` },
    });
    const { token, apiToken } = await createPersonalToken(user.id, "Local script", "write");
    const tokenRow = await testPrisma.apiToken.findUniqueOrThrow({ where: { id: apiToken.id } });
    await createMcpGrant("grant-single", user.id, "unknown-client");

    const { GET } = await import("@/app/api/auth/export-data/route");
    const res = await GET(makeRequest());
    expect(res.status).toBe(200);
    const zip = await JSZip.loadAsync(Buffer.from(await res.arrayBuffer()));

    expect(zip.file("profile.json")).toBeNull();
    expect(zip.file("ai-settings.json")).toBeNull();

    const tokens = await readJson(zip, "api-tokens.json");
    expect(tokens).toHaveLength(1);
    expect(tokens[0]).toMatchObject({ id: apiToken.id, name: "Local script", scope: "write", hint: token.slice(-4) });
    expect(JSON.stringify(tokens)).not.toContain(token);
    expect(JSON.stringify(tokens)).not.toContain(tokenRow.tokenHash);

    const grants = await readJson(zip, "mcp-grants.json");
    expect(grants).toEqual([
      {
        id: "grant-single",
        clientId: "unknown-client",
        clientName: "",
        createdAt: expect.any(String),
        lastUsedAt: expect.any(String),
      },
    ]);

    const projectData = await readJson(zip, `projects/Single_Game-${project.id}.json`);
    expect(projectData.gameReports).toHaveLength(1);
    expect(projectData.gameReports[0]).toMatchObject({ text: "Single mode report", hasScreenshot: true });
    expect(projectData.gameReports[0]).not.toHaveProperty("storagePath");
  });
});
