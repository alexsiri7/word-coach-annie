import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/offline/idb", () => ({
  clearOfflineData: vi.fn(async () => {}),
  getPendingOps: vi.fn(async () => []),
}));

vi.mock("@/lib/offline/sync-queue", () => ({
  replayPendingOps: vi.fn(async () => {}),
}));

vi.mock("@/lib/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

import { claimOfflineCache, clearClientData, countUnsyncedOps, hasUnsyncedWork } from "@/lib/offline/clear-client-data";
import { clearOfflineData, getPendingOps, type PendingOp } from "@/lib/offline/idb";
import { replayPendingOps } from "@/lib/offline/sync-queue";
import { logger } from "@/lib/logger";

const store = new Map<string, string>();
const localStorageStub = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  get length() {
    return store.size;
  },
  key: (i: number) => [...store.keys()][i] ?? null,
};

const cacheNames = new Set<string>();
const cachesStub = {
  keys: vi.fn(async () => [...cacheNames]),
  delete: vi.fn(async (name: string) => cacheNames.delete(name)),
};

const navigatorStub = { onLine: true };

function op(id: number): PendingOp {
  return { id, url: "/api/x", method: "PUT", body: null, timestamp: id, status: "conflict", retries: 0 };
}

describe("clearClientData", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("localStorage", localStorageStub);
    vi.stubGlobal("caches", cachesStub);
    store.clear();
    store.set("consent:sentry_replay", "true");
    store.set("setup-wizard-dismissed", "true");
    store.set("offline-cache-owner", "u1");
    store.set("theme", "dark");
    cacheNames.clear();
    for (const name of ["app-shell", "pages", "others", "workbox-precache-v2-https://example.test/"]) {
      cacheNames.add(name);
    }
  });

  it("clears offline data and app-owned localStorage keys, keeping theme", async () => {
    await clearClientData();

    expect(clearOfflineData).toHaveBeenCalledOnce();
    expect(store.has("consent:sentry_replay")).toBe(false);
    expect(store.has("setup-wizard-dismissed")).toBe(false);
    expect(store.has("offline-cache-owner")).toBe(false);
    expect(store.get("theme")).toBe("dark");
  });

  it("clears every game project's picked act", async () => {
    store.set("game-act-filter:p1", "2");
    store.set("game-act-filter:p2", "1");

    await clearClientData();

    expect([...store.keys()]).toEqual(["theme"]);
  });

  it("deletes runtime caches and keeps the workbox precache", async () => {
    await clearClientData();

    expect([...cacheNames]).toEqual(["workbox-precache-v2-https://example.test/"]);
  });

  it("reports an IndexedDB failure and still clears localStorage and caches", async () => {
    const err = new Error("idb unavailable");
    vi.mocked(clearOfflineData).mockRejectedValueOnce(err);

    expect(await clearClientData()).toBe(false);

    expect(logger.error).toHaveBeenCalledWith("[logout] Failed to clear offline data", err);
    expect(store.has("consent:sentry_replay")).toBe(false);
    expect(cacheNames.has("app-shell")).toBe(false);
  });

  it("reports a Cache API failure", async () => {
    const err = new Error("caches unavailable");
    cachesStub.keys.mockRejectedValueOnce(err);

    await clearClientData();

    expect(logger.error).toHaveBeenCalledWith("[logout] Failed to clear service-worker caches", err);
  });

  it("does not throw when the Cache API is unavailable", async () => {
    vi.stubGlobal("caches", undefined);

    await expect(clearClientData()).resolves.toBe(true);
    expect(store.has("setup-wizard-dismissed")).toBe(false);
  });
});

describe("claimOfflineCache", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("localStorage", localStorageStub);
    vi.stubGlobal("caches", undefined);
    store.clear();
  });

  it("adopts the cache when no owner is recorded", async () => {
    await claimOfflineCache("u1");

    expect(clearOfflineData).not.toHaveBeenCalled();
    expect(store.get("offline-cache-owner")).toBe("u1");
  });

  it("keeps the cache for the same user", async () => {
    store.set("offline-cache-owner", "u1");

    await claimOfflineCache("u1");

    expect(clearOfflineData).not.toHaveBeenCalled();
    expect(store.get("offline-cache-owner")).toBe("u1");
  });

  it("clears another user's data and records the new owner", async () => {
    store.set("offline-cache-owner", "u1");
    store.set("setup-wizard-dismissed", "true");

    await claimOfflineCache("u2");

    expect(clearOfflineData).toHaveBeenCalledOnce();
    expect(store.has("setup-wizard-dismissed")).toBe(false);
    expect(store.get("offline-cache-owner")).toBe("u2");
  });

  it("keeps the previous owner when clearing fails, so the next claim retries", async () => {
    store.set("offline-cache-owner", "u1");
    vi.mocked(clearOfflineData).mockRejectedValueOnce(new Error("idb blocked"));

    expect(await claimOfflineCache("u2")).toBe(false);
    expect(store.get("offline-cache-owner")).toBe("u1");

    expect(await claimOfflineCache("u2")).toBe(true);
    expect(clearOfflineData).toHaveBeenCalledTimes(2);
    expect(store.get("offline-cache-owner")).toBe("u2");
    expect(store.has("offline-cache-failed-claim")).toBe(false);
  });

  it("keeps what the claiming user queued since a failed clear when it retries", async () => {
    vi.useFakeTimers({ now: 1000, toFake: ["Date"] });
    store.set("offline-cache-owner", "u1");
    vi.mocked(clearOfflineData).mockRejectedValueOnce(new Error("idb blocked"));
    await claimOfflineCache("u2");
    vi.setSystemTime(5000);

    await claimOfflineCache("u2");

    expect(clearOfflineData).toHaveBeenNthCalledWith(1, undefined);
    expect(clearOfflineData).toHaveBeenNthCalledWith(2, 1000);
    vi.useRealTimers();
  });

  it("clears everything when a different user retries another's failed claim", async () => {
    store.set("offline-cache-owner", "u1");
    vi.mocked(clearOfflineData).mockRejectedValueOnce(new Error("idb blocked"));
    await claimOfflineCache("u2");

    expect(await claimOfflineCache("u3")).toBe(true);

    expect(clearOfflineData).toHaveBeenLastCalledWith(undefined);
    expect(store.get("offline-cache-owner")).toBe("u3");
  });

  it("clears everything when a failed claim is retried after the previous owner re-claimed", async () => {
    store.set("offline-cache-owner", "u1");
    vi.mocked(clearOfflineData).mockRejectedValueOnce(new Error("idb blocked"));
    await claimOfflineCache("u2");
    await claimOfflineCache("u1");

    expect(await claimOfflineCache("u2")).toBe(true);

    expect(clearOfflineData).toHaveBeenLastCalledWith(undefined);
  });

  it("shares one claim between concurrent callers", async () => {
    store.set("offline-cache-owner", "u1");

    const claims = [claimOfflineCache("u2"), claimOfflineCache("u2")];

    expect(await Promise.all(claims)).toEqual([true, true]);
    expect(clearOfflineData).toHaveBeenCalledOnce();
  });
});

describe("countUnsyncedOps", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("navigator", navigatorStub);
  });

  it("replays the queue when online and counts what remains", async () => {
    navigatorStub.onLine = true;
    vi.mocked(getPendingOps).mockResolvedValueOnce([op(1), op(2)]);

    expect(await countUnsyncedOps()).toBe(2);
    expect(replayPendingOps).toHaveBeenCalledOnce();
  });

  it("does not replay when offline", async () => {
    navigatorStub.onLine = false;
    vi.mocked(getPendingOps).mockResolvedValueOnce([op(1)]);

    expect(await countUnsyncedOps()).toBe(1);
    expect(replayPendingOps).not.toHaveBeenCalled();
  });

  it("returns null, not 0, when the queue cannot be read", async () => {
    navigatorStub.onLine = false;
    vi.mocked(getPendingOps).mockRejectedValueOnce(new Error("idb unavailable"));

    expect(await countUnsyncedOps()).toBeNull();
  });
});

describe("hasUnsyncedWork", () => {
  it("treats an unreadable queue as unsynced work", () => {
    expect(hasUnsyncedWork(null)).toBe(true);
  });

  it("is true only when ops are queued", () => {
    expect(hasUnsyncedWork(0)).toBe(false);
    expect(hasUnsyncedWork(3)).toBe(true);
  });
});
