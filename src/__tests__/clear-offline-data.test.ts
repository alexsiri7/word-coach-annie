import { describe, it, expect, vi, beforeEach } from "vitest";

const stores = new Map<string, Map<number | string, { timestamp?: number }>>();

function cursorOver(records: Map<number | string, { timestamp?: number }>, keys: (number | string)[], at = 0) {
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

import { clearOfflineData } from "@/lib/offline/idb";

describe("clearOfflineData", () => {
  beforeEach(() => {
    stores.clear();
    stores.set("projects", new Map([["p1", {}]]));
    stores.set("pendingOps", new Map([[1, { timestamp: 100 }], [2, { timestamp: 200 }], [3, { timestamp: 300 }]]));
  });

  it("clears every store", async () => {
    await clearOfflineData();

    expect(stores.get("projects")!.size).toBe(0);
    expect(stores.get("pendingOps")!.size).toBe(0);
  });

  it("keeps pendingOps queued at or after keepOpsSince", async () => {
    await clearOfflineData(200);

    expect(stores.get("projects")!.size).toBe(0);
    expect([...stores.get("pendingOps")!.keys()]).toEqual([2, 3]);
  });
});
