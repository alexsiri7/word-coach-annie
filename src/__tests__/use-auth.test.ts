import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { RATE_LIMITS } from "@/lib/rate-limit-config";

vi.mock("@/lib/offline/clear-client-data", () => ({
    claimOfflineCache: vi.fn(async () => true),
    clearClientData: vi.fn(async () => true),
}));

const signedIn = { authenticated: true, user: { userId: "u1", email: "a@example.com", name: "A" } };

function mockMe(...responses: Array<{ status: number; body: unknown }>) {
    const fetchMock = vi.fn();
    for (const { status, body } of responses) {
        fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));
    }
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
}

async function loadFetchCurrentUser() {
    vi.resetModules();
    return (await import("@/hooks/use-auth")).fetchCurrentUser;
}

describe("fetchCurrentUser", () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it("reuses a signed-in answer across page mounts within the auth rate-limit window", async () => {
        const fetchMock = mockMe({ status: 200, body: signedIn }, { status: 200, body: signedIn });
        const fetchCurrentUser = await loadFetchCurrentUser();

        for (let i = 0; i < 10; i++) {
            expect(await fetchCurrentUser()).toEqual(signedIn);
        }
        expect(fetchMock).toHaveBeenCalledTimes(1);

        vi.advanceTimersByTime(RATE_LIMITS.auth.windowMs);
        await fetchCurrentUser();
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("asks again after a signed-out or failed answer", async () => {
        const fetchMock = mockMe(
            { status: 401, body: { authenticated: false } },
            { status: 429, body: { error: "Too many requests." } },
            { status: 200, body: signedIn },
        );
        const fetchCurrentUser = await loadFetchCurrentUser();

        expect(await fetchCurrentUser()).toEqual({ authenticated: false, user: null });
        expect(await fetchCurrentUser()).toEqual({ authenticated: false, user: null });
        expect(await fetchCurrentUser()).toEqual(signedIn);
        expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it("bypasses the cache when asked for a fresh answer", async () => {
        const fetchMock = mockMe({ status: 200, body: signedIn }, { status: 401, body: { authenticated: false } });
        const fetchCurrentUser = await loadFetchCurrentUser();

        await fetchCurrentUser();
        expect(await fetchCurrentUser({ fresh: true })).toEqual({ authenticated: false, user: null });
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });
});

describe("offlineCacheReadable", () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    async function load() {
        vi.resetModules();
        const { claimOfflineCache } = await import("@/lib/offline/clear-client-data");
        const { offlineCacheReadable } = await import("@/hooks/use-auth");
        return { claimOfflineCache: vi.mocked(claimOfflineCache), offlineCacheReadable };
    }

    it("claims the cache for the signed-in user and reports the claim's outcome", async () => {
        mockMe({ status: 200, body: signedIn });
        const { claimOfflineCache, offlineCacheReadable } = await load();
        claimOfflineCache.mockResolvedValueOnce(false);

        expect(await offlineCacheReadable()).toBe(false);
        expect(claimOfflineCache).toHaveBeenCalledWith("u1");
    });

    it("leaves the cache readable when no user is known (offline)", async () => {
        vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
        const { claimOfflineCache, offlineCacheReadable } = await load();

        expect(await offlineCacheReadable()).toBe(true);
        expect(claimOfflineCache).not.toHaveBeenCalled();
    });
});
