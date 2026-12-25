import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/api-auth", () => ({
  getCurrentUserId: vi.fn(() => "user-1"),
  verifyProjectWriteAccess: vi.fn(async () => ({ authorized: true })),
}));
vi.mock("@/lib/ai/settings", () => ({ getAiConfig: vi.fn() }));
vi.mock("@/lib/controllers/coaching", () => ({ getConsistencyContext: vi.fn() }));
vi.mock("@/lib/ai/adk-agent", () => ({ runSimpleCompletion: vi.fn() }));

import { POST } from "@/app/api/projects/[id]/consistency-check/route";
import { getAiConfig } from "@/lib/ai/settings";
import { runSimpleCompletion } from "@/lib/ai/adk-agent";
import { getConsistencyContext } from "@/lib/controllers/coaching";

async function check() {
  const request = new NextRequest("http://localhost/api/projects/p1/consistency-check", {
    method: "POST",
    body: JSON.stringify({ sceneId: "s1" }),
  });
  const res = await POST(request, { params: Promise.resolve({ id: "p1" }) });
  return { status: res.status, body: await res.json() };
}

describe("POST /api/projects/[id]/consistency-check", () => {
  beforeEach(() => {
    vi.mocked(getConsistencyContext).mockResolvedValue({
      project: { title: "Harbour" },
      characters: [{ id: "c1", name: "Mara", role: null, description: "Green eyes", notes: null }],
      scenes: [{ id: "s1", title: "Dusk", content: "Her brown eyes narrowed." }],
    });
    vi.mocked(getAiConfig).mockResolvedValue({ apiKey: "key", model: "m" });
  });

  it("returns no alerts and a warning when no AI key is configured", async () => {
    vi.mocked(getAiConfig).mockResolvedValue({ apiKey: "", model: "m" });

    expect(await check()).toEqual({ status: 200, body: { alerts: [], warning: "AI not configured" } });
    expect(runSimpleCompletion).not.toHaveBeenCalled();
  });

  it("checks the requested scene and returns typed alerts with their severity and scene", async () => {
    vi.mocked(runSimpleCompletion).mockResolvedValue(
      JSON.stringify([
        { type: "CHARACTER_ATTRIBUTE", severity: "high", description: "Eyes change colour", sceneTitle: "Dusk", objectName: "Mara" },
        { type: "NONSENSE", severity: "dire", description: "Something else", sceneTitle: "Dusk" },
      ]),
    );

    const { body } = await check();

    expect(getConsistencyContext).toHaveBeenCalledWith("p1", "s1");
    expect(body.alerts).toMatchObject([
      { type: "CHARACTER_ATTRIBUTE", severity: "high", description: "Eyes change colour", sceneId: "s1", objectName: "Mara" },
      { type: "OTHER", severity: "medium", sceneId: "s1" },
    ]);
  });
});
