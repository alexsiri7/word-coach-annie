import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// An in-memory idb: only what offlineFetch, getPendingOps and clearOfflineData use.
const stores = new Map<string, Map<number | string, unknown>>();
let nextOpId = 1;

function cursorOver(records: Map<number | string, unknown>, keys: (number | string)[], at = 0) {
  if (at >= keys.length) return null;
  const key = keys[at];
  return {
    value: records.get(key),
    delete: async () => void records.delete(key),
    continue: async () => cursorOver(records, keys, at + 1),
  };
}

vi.mock("idb", () => ({
  openDB: vi.fn(async () => ({
    objectStoreNames: [...stores.keys()],
    add: async (name: string, value: object) => {
      const id = nextOpId++;
      stores.get(name)!.set(id, { ...value, id });
      return id;
    },
    getAll: async (name: string) => [...stores.get(name)!.values()],
    transaction: () => ({
      objectStore: (name: string) => {
        const records = stores.get(name)!;
        return {
          clear: async () => records.clear(),
          openCursor: async () => cursorOver(records, [...records.keys()]),
        };
      },
      done: Promise.resolve(),
    }),
  })),
}));

vi.mock("@/lib/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

import { claimOfflineCache } from "@/lib/offline/clear-client-data";
import { getPendingOps } from "@/lib/offline/idb";
import { offlineFetch } from "@/lib/offline/sync-queue";

const local = new Map<string, string>();

describe("retrying a failed offline-cache claim", () => {
  beforeEach(() => {
    stores.clear();
    stores.set("projects", new Map([["p1", {}]]));
    stores.set("pendingOps", new Map());
    local.clear();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => local.get(k) ?? null,
      setItem: (k: string, v: string) => void local.set(k, v),
      removeItem: (k: string) => void local.delete(k),
    });
    vi.stubGlobal("navigator", { onLine: false });
    vi.useFakeTimers({ now: 1000, toFake: ["Date"] });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("keeps the edits the claiming user queued offline and drops the previous owner's", async () => {
    local.set("offline-cache-owner", "u1");
    await offlineFetch("/api/u1-edit", { method: "PUT", body: "{}" });
    vi.setSystemTime(2000);
    vi.stubGlobal("caches", { keys: vi.fn().mockRejectedValueOnce(new Error("cache api blocked")) });
    expect(await claimOfflineCache("u2")).toBe(false);

    vi.setSystemTime(3000);
    await offlineFetch("/api/u2-edit", { method: "PUT", body: "{}" });
    vi.stubGlobal("caches", { keys: vi.fn(async () => []), delete: vi.fn() });
    expect(await claimOfflineCache("u2")).toBe(true);

    expect((await getPendingOps()).map((op) => op.url)).toEqual(["/api/u2-edit"]);
    expect(stores.get("projects")!.size).toBe(0);
  });
});
