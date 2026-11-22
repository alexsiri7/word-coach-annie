import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";

type StoredOp = Record<string, unknown> & { id: number };

const ops = new Map<number, StoredOp>();

vi.mock("idb", () => {
  const store = {
    getAll: async () => [...ops.values()].map((op) => ({ ...op })),
    get: async (id: number) => {
      const op = ops.get(id);
      return op ? { ...op } : undefined;
    },
    put: async (op: StoredOp) => {
      ops.set(op.id, { ...op });
    },
    delete: async (id: number) => {
      ops.delete(id);
    },
  };
  const db = {
    getAll: (_name: string) => store.getAll(),
    transaction: () => ({ store, done: Promise.resolve() }),
  };
  return { openDB: vi.fn(async () => db) };
});

type SyncListener = (event: { tag: string; waitUntil: (p: Promise<unknown>) => void }) => void;
let syncListener: SyncListener | undefined;

async function fireSync(): Promise<void> {
  let work: Promise<unknown> | undefined;
  syncListener!({ tag: "annie-write-queue", waitUntil: (p) => { work = p; } });
  await work;
}

function pushOp(op: Partial<StoredOp> & { id: number }) {
  ops.set(op.id, { url: "/api/x", method: "PATCH", body: null, timestamp: op.id, status: "pending", retries: 0, ...op });
}

describe("service worker background sync replay", () => {
  beforeAll(async () => {
    vi.stubGlobal("self", {
      addEventListener: (type: string, fn: SyncListener) => {
        if (type === "sync") syncListener = fn;
      },
    });
    await import("@/worker/index");
    expect(syncListener).toBeDefined();
  });

  beforeEach(() => {
    ops.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("marks a tagged 409 as a content conflict with the server's content", async () => {
    pushOp({ id: 1, url: "/api/nodes/n/content", body: "{}" });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ conflict: true, content: "server version" }), { status: 409 })
    ));

    await fireSync();

    expect(ops.get(1)).toMatchObject({ status: "conflict", serverContent: "server version", retries: 0 });
  });

  it("retries a 409 that is not a content conflict like any other server error", async () => {
    pushOp({ id: 1, url: "/api/projects/p/archive", method: "DELETE" });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: "Request conflict, please try again." }), { status: 409 })
    ));

    await fireSync();

    const op = ops.get(1);
    expect(op?.status).toBe("failed");
    expect(op?.retries).toBe(1);
    expect(op?.serverContent).toBeUndefined();
  });

  it("removes an op the server accepted", async () => {
    pushOp({ id: 1 });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 200 })));

    await fireSync();

    expect(ops.has(1)).toBe(false);
  });
});
