import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/offline/idb", () => ({
  idbGet: vi.fn(async () => undefined),
  idbPut: vi.fn(async () => "id"),
  idbDelete: vi.fn(async () => {}),
  idbGetAll: vi.fn(async () => []),
  idbGetNodesByProject: vi.fn(async () => []),
  idbGetContentByNode: vi.fn(async () => []),
  idbGetStoryObjectsByProject: vi.fn(async () => []),
  idbGetAnnotationsByNode: vi.fn(async () => []),
}));

vi.mock("@/hooks/use-auth", () => ({
  offlineCacheReadable: vi.fn(async () => true),
}));

vi.mock("@/lib/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

import {
  cacheProjects,
  getCachedProjects,
  getCachedProject,
  cacheStructureNodes,
  getCachedOutline,
  cacheContentVersion,
  getCachedContent,
  cacheStoryObjects,
  getCachedStoryObjects,
  evictCachedProject,
  reconcileCachedProjects,
} from "@/lib/offline/cache-reads";
import {
  idbGet,
  idbPut,
  idbDelete,
  idbGetAnnotationsByNode,
  idbGetAll,
  idbGetNodesByProject,
  idbGetContentByNode,
  idbGetStoryObjectsByProject,
} from "@/lib/offline/idb";
import { offlineCacheReadable } from "@/hooks/use-auth";
import { logger } from "@/lib/logger";
import { ACCESSIBLE_PROJECT_IDS_MAX } from "@/lib/constants";

describe("cache-reads", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  // ─── cacheProjects / getCachedProjects ────────────────────────

  it("cacheProjects calls idbPut for each project", async () => {
    const projects = [
      { id: "p1", title: "Novel A", author: "", synopsis: "", genre: "", projectType: "FICTION", createdAt: "", updatedAt: "" },
      { id: "p2", title: "Novel B", author: "", synopsis: "", genre: "", projectType: "FICTION", createdAt: "", updatedAt: "" },
    ] as Parameters<typeof cacheProjects>[0];

    await cacheProjects(projects);

    expect(idbPut).toHaveBeenCalledTimes(2);
    expect(idbPut).toHaveBeenCalledWith("projects", projects[0]);
    expect(idbPut).toHaveBeenCalledWith("projects", projects[1]);
  });

  it("getCachedProjects returns result of idbGetAll", async () => {
    const mockProjects = [{ id: "p1", title: "Cached" }];
    vi.mocked(idbGetAll).mockResolvedValue(mockProjects as never);

    const result = await getCachedProjects();

    expect(idbGetAll).toHaveBeenCalledWith("projects");
    expect(result).toBe(mockProjects);
  });

  // ─── cacheStructureNodes / getCachedOutline ───────────────────

  it("cacheStructureNodes flattens tree and stores nodes without children", async () => {
    const tree = [
      {
        id: "ch1",
        projectId: "p1",
        parentId: null,
        type: "CHAPTER" as const,
        title: "Chapter 1",
        synopsis: "",
        status: "OUTLINE" as const,
        orderIndex: 0,
        createdAt: "",
        updatedAt: "",
        children: [
          {
            id: "sc1",
            projectId: "p1",
            parentId: "ch1",
            type: "SCENE" as const,
            title: "Scene 1",
            synopsis: "",
            status: "DRAFT" as const,
            orderIndex: 0,
            createdAt: "",
            updatedAt: "",
            children: [],
          },
        ],
        plotIndicators: [{ id: "pl1", name: "Thread", status: "advancing" as const }],
        hasNewFeedback: true,
      },
    ];

    await cacheStructureNodes(tree);

    expect(idbPut).toHaveBeenCalledTimes(2);
    // First call should be the chapter, without children/plotIndicators/hasNewFeedback
    const firstCallValue = vi.mocked(idbPut).mock.calls[0][1] as Record<string, unknown>;
    expect(firstCallValue).not.toHaveProperty("children");
    expect(firstCallValue).not.toHaveProperty("plotIndicators");
    expect(firstCallValue).not.toHaveProperty("hasNewFeedback");
    expect(firstCallValue.id).toBe("ch1");
  });

  it("getCachedOutline reconstructs tree from flat nodes", async () => {
    const flatNodes = [
      { id: "ch1", projectId: "p1", parentId: null, type: "CHAPTER", title: "Ch1", synopsis: "", status: "OUTLINE", orderIndex: 0, createdAt: "", updatedAt: "" },
      { id: "sc1", projectId: "p1", parentId: "ch1", type: "SCENE", title: "Sc1", synopsis: "", status: "DRAFT", orderIndex: 0, createdAt: "", updatedAt: "" },
      { id: "sc2", projectId: "p1", parentId: "ch1", type: "SCENE", title: "Sc2", synopsis: "", status: "OUTLINE", orderIndex: 1, createdAt: "", updatedAt: "" },
    ];
    vi.mocked(idbGetNodesByProject).mockResolvedValue(flatNodes as never);

    const tree = await getCachedOutline("p1");

    expect(idbGetNodesByProject).toHaveBeenCalledWith("p1");
    expect(tree).toHaveLength(1);
    expect(tree[0].id).toBe("ch1");
    expect(tree[0].children).toHaveLength(2);
    expect(tree[0].children[0].id).toBe("sc1");
    expect(tree[0].children[1].id).toBe("sc2");
  });

  it("getCachedOutline returns empty array when cache is empty", async () => {
    vi.mocked(idbGetNodesByProject).mockResolvedValue([]);

    const tree = await getCachedOutline("p1");

    expect(tree).toEqual([]);
  });

  // ─── cacheContentVersion / getCachedContent ───────────────────

  it("cacheContentVersion calls idbPut with the version", async () => {
    const version = { id: "v1", nodeId: "n1", content: "<p>Hello</p>", wordCount: 1, createdAt: "2026-01-01" };

    await cacheContentVersion(version);

    expect(idbPut).toHaveBeenCalledWith("contentVersions", version);
  });

  it("getCachedContent returns the latest version by createdAt", async () => {
    const versions = [
      { id: "v1", nodeId: "n1", content: "old", wordCount: 1, createdAt: "2026-01-01T00:00:00Z" },
      { id: "v2", nodeId: "n1", content: "new", wordCount: 2, createdAt: "2026-06-01T00:00:00Z" },
      { id: "v3", nodeId: "n1", content: "mid", wordCount: 1, createdAt: "2026-03-01T00:00:00Z" },
    ];
    vi.mocked(idbGetContentByNode).mockResolvedValue(versions as never);

    const result = await getCachedContent("n1");

    expect(result?.id).toBe("v2");
    expect(result?.content).toBe("new");
  });

  it("getCachedContent returns undefined when cache is empty", async () => {
    vi.mocked(idbGetContentByNode).mockResolvedValue([]);

    const result = await getCachedContent("n1");

    expect(result).toBeUndefined();
  });

  // ─── cacheStoryObjects / getCachedStoryObjects ────────────────

  it("cacheStoryObjects calls idbPut for each object", async () => {
    const objects = [
      { id: "so1", projectId: "p1", type: "CHARACTER", name: "Alice", description: "", notes: "", role: null, tags: "", createdAt: "", updatedAt: "" },
      { id: "so2", projectId: "p1", type: "LOCATION", name: "Castle", description: "", notes: "", role: null, tags: "", createdAt: "", updatedAt: "" },
    ] as Parameters<typeof cacheStoryObjects>[0];

    await cacheStoryObjects(objects);

    expect(idbPut).toHaveBeenCalledTimes(2);
    expect(idbPut).toHaveBeenCalledWith("storyObjects", objects[0]);
    expect(idbPut).toHaveBeenCalledWith("storyObjects", objects[1]);
  });

  it("getCachedStoryObjects returns result of idbGetStoryObjectsByProject", async () => {
    const mockObjects = [{ id: "so1", name: "Alice" }];
    vi.mocked(idbGetStoryObjectsByProject).mockResolvedValue(mockObjects as never);

    const result = await getCachedStoryObjects("p1");

    expect(idbGetStoryObjectsByProject).toHaveBeenCalledWith("p1");
    expect(result).toBe(mockObjects);
  });

  // ─── evictCachedProject / reconcileCachedProjects ─────────────

  function cacheHolds(projectIds: string[]) {
    vi.mocked(idbGetAll).mockResolvedValue(projectIds.map((id) => ({ id })) as never);
    vi.mocked(idbGetNodesByProject).mockImplementation(async (projectId) =>
      [{ id: `${projectId}-n1` }] as never
    );
    vi.mocked(idbGetContentByNode).mockImplementation(async (nodeId) =>
      [{ id: `${nodeId}-v1` }] as never
    );
    vi.mocked(idbGetAnnotationsByNode).mockImplementation(async (nodeId) =>
      [{ id: `${nodeId}-a1` }] as never
    );
    vi.mocked(idbGetStoryObjectsByProject).mockImplementation(async (projectId) =>
      [{ id: `${projectId}-so1` }] as never
    );
  }

  function evictedProjects() {
    return vi.mocked(idbDelete).mock.calls.filter(([store]) => store === "projects").map(([, key]) => key);
  }

  it("evictCachedProject deletes the project's cached rows, the project record last", async () => {
    cacheHolds(["p1"]);

    await evictCachedProject("p1");

    expect(vi.mocked(idbDelete).mock.calls).toEqual([
      ["contentVersions", "p1-n1-v1"],
      ["annotations", "p1-n1-a1"],
      ["structureNodes", "p1-n1"],
      ["storyObjects", "p1-so1"],
      ["projects", "p1"],
    ]);
  });

  it("reconcileCachedProjects checks only unlisted ids and evicts those no longer accessible", async () => {
    cacheHolds(["listed", "shared", "revoked"]);
    const fetchMock = vi.fn(async () => Response.json({ accessibleIds: ["shared"] }));
    vi.stubGlobal("fetch", fetchMock);

    await reconcileCachedProjects(["listed"]);

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledWith(`/api/projects/accessible?ids=${encodeURIComponent("shared,revoked")}`);
    expect(evictedProjects()).toEqual(["revoked"]);
    vi.unstubAllGlobals();
  });

  it("reconcileCachedProjects evicts nothing and reports it when the access check fails", async () => {
    cacheHolds(["revoked"]);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 500 })));

    await reconcileCachedProjects([]);

    expect(idbDelete).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith(
      "[offline] Access check for cached projects failed",
      new Error("status 500")
    );
    vi.unstubAllGlobals();
  });

  it("reconcileCachedProjects still checks later batches when one batch's check fails", async () => {
    const ids = Array.from({ length: ACCESSIBLE_PROJECT_IDS_MAX + 1 }, (_, i) => `p${i}`);
    cacheHolds(ids);
    vi.stubGlobal(
      "fetch",
      vi.fn()
        .mockRejectedValueOnce(new TypeError("Failed to fetch"))
        .mockResolvedValueOnce(Response.json({ accessibleIds: [] }))
    );

    await reconcileCachedProjects([]);

    expect(evictedProjects()).toEqual([`p${ACCESSIBLE_PROJECT_IDS_MAX}`]);
    vi.unstubAllGlobals();
  });

  it("reconcileCachedProjects keeps evicting the other projects when one eviction fails", async () => {
    cacheHolds(["a", "b"]);
    const err = new Error("transaction aborted");
    vi.mocked(idbDelete).mockImplementation(async (store, key) => {
      if (store === "projects" && key === "a") throw err;
    });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ accessibleIds: [] })));

    await reconcileCachedProjects([]);

    expect(evictedProjects()).toEqual(["a", "b"]);
    expect(logger.error).toHaveBeenCalledWith("[offline] Failed to evict cached project a", err);
    vi.mocked(idbDelete).mockImplementation(async () => {});
    vi.unstubAllGlobals();
  });

  it("reconcileCachedProjects asks nothing when every cached project was listed", async () => {
    cacheHolds(["p1"]);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await reconcileCachedProjects(["p1"]);

    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("reconcileCachedProjects checks access in batches the route accepts", async () => {
    const ids = Array.from({ length: ACCESSIBLE_PROJECT_IDS_MAX + 50 }, (_, i) => `p${i}`);
    cacheHolds(ids);
    const fetchMock = vi.fn(async () => Response.json({ accessibleIds: ids }));
    vi.stubGlobal("fetch", fetchMock);

    await reconcileCachedProjects([]);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(idbDelete).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  // ─── Reads wait for the user's claim on the cache ─────────────

  it("readers return nothing when the cache can't be claimed for the signed-in user", async () => {
    vi.mocked(offlineCacheReadable).mockResolvedValue(false);
    vi.mocked(idbGetAll).mockResolvedValue([{ id: "p1" }] as never);
    vi.mocked(idbGet).mockResolvedValue({ id: "p1" } as never);
    vi.mocked(idbGetNodesByProject).mockResolvedValue([{ id: "n1", parentId: null, orderIndex: 0 }] as never);
    vi.mocked(idbGetContentByNode).mockResolvedValue([{ id: "v1", createdAt: "" }] as never);
    vi.mocked(idbGetStoryObjectsByProject).mockResolvedValue([{ id: "so1" }] as never);

    expect(await getCachedProjects()).toEqual([]);
    expect(await getCachedProject("p1")).toBeUndefined();
    expect(await getCachedOutline("p1")).toEqual([]);
    expect(await getCachedContent("n1")).toBeUndefined();
    expect(await getCachedStoryObjects("p1")).toEqual([]);
    vi.mocked(offlineCacheReadable).mockResolvedValue(true);
  });

  it("readers wait for the claim before touching IndexedDB", async () => {
    let settle!: (readable: boolean) => void;
    vi.mocked(offlineCacheReadable).mockReturnValueOnce(new Promise((r) => (settle = r)));
    vi.mocked(idbGet).mockResolvedValue({ id: "p1" } as never);

    const read = getCachedProject("p1");
    await Promise.resolve();
    expect(idbGet).not.toHaveBeenCalled();

    settle(true);
    expect(await read).toEqual({ id: "p1" });
  });
});
