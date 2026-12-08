import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { prisma } from "@/lib/db";

vi.mock("@/lib/db", () => ({
    prisma: {
        project: { count: vi.fn() },
        user: { count: vi.fn() },
    },
}));

describe("GET /api/health", () => {
    let GET: typeof import("../app/api/health/route").GET;

    beforeEach(async () => {
        vi.clearAllMocks();
        // The route caches its result at module level; load a fresh copy per test.
        vi.resetModules();
        ({ GET } = await import("../app/api/health/route"));
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllEnvs();
    });

    it("returns status ok when data exists and does not expose counts", async () => {
        (prisma.project.count as ReturnType<typeof vi.fn>).mockResolvedValue(5);
        (prisma.user.count as ReturnType<typeof vi.fn>).mockResolvedValue(10);

        const res = await GET();
        const body = await res.json();

        expect(res.status).toBe(200);
        expect(body.status).toBe("ok");
        expect(body.commit).toBeNull();
        expect(body.db).toBeUndefined();
        expect(body.projects).toBeUndefined();
        expect(body.users).toBeUndefined();
    });

    it("returns the full RAILWAY_GIT_COMMIT_SHA on ok, degraded, and error responses", async () => {
        const sha = "a1b2c3d4e5f6789012345678901234567890abcd";
        vi.stubEnv("RAILWAY_GIT_COMMIT_SHA", sha);
        (prisma.project.count as ReturnType<typeof vi.fn>).mockResolvedValue(5);
        (prisma.user.count as ReturnType<typeof vi.fn>).mockResolvedValue(10);

        const okRes = await GET();
        expect(okRes.status).toBe(200);
        expect(await okRes.json()).toEqual({ status: "ok", commit: sha });

        vi.resetModules();
        ({ GET } = await import("../app/api/health/route"));
        (prisma.project.count as ReturnType<typeof vi.fn>).mockResolvedValue(0);
        (prisma.user.count as ReturnType<typeof vi.fn>).mockResolvedValue(0);

        const degradedRes = await GET();
        expect(degradedRes.status).toBe(503);
        expect(await degradedRes.json()).toEqual({ status: "degraded", commit: sha });

        vi.resetModules();
        ({ GET } = await import("../app/api/health/route"));
        (prisma.project.count as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("down"));

        const errRes = await GET();
        expect(errRes.status).toBe(503);
        expect(await errRes.json()).toEqual({
            status: "error",
            error: "database unavailable",
            commit: sha,
        });
    });

    it("prefers COMMIT_SHA over RAILWAY_GIT_COMMIT_SHA and trims whitespace", async () => {
        vi.stubEnv("COMMIT_SHA", "  deadbeef0123456789abcdef0123456789abcdef  ");
        vi.stubEnv("RAILWAY_GIT_COMMIT_SHA", "0000000000000000000000000000000000000000");
        (prisma.project.count as ReturnType<typeof vi.fn>).mockResolvedValue(1);
        (prisma.user.count as ReturnType<typeof vi.fn>).mockResolvedValue(0);

        const res = await GET();
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({
            status: "ok",
            commit: "deadbeef0123456789abcdef0123456789abcdef",
        });
    });

    it("returns commit null when commit env vars are blank", async () => {
        vi.stubEnv("COMMIT_SHA", "   ");
        vi.stubEnv("RAILWAY_GIT_COMMIT_SHA", "");
        (prisma.project.count as ReturnType<typeof vi.fn>).mockResolvedValue(1);
        (prisma.user.count as ReturnType<typeof vi.fn>).mockResolvedValue(1);

        const res = await GET();
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ status: "ok", commit: null });
    });

    it("returns status degraded without the data-loss detail when both tables are empty", async () => {
        (prisma.project.count as ReturnType<typeof vi.fn>).mockResolvedValue(0);
        (prisma.user.count as ReturnType<typeof vi.fn>).mockResolvedValue(0);

        const res = await GET();
        const body = await res.json();

        expect(res.status).toBe(503);
        expect(body).toEqual({ status: "degraded", commit: null });
    });

    it("queries the DB at most once per 10s window across many calls", async () => {
        vi.useFakeTimers();
        (prisma.project.count as ReturnType<typeof vi.fn>).mockResolvedValue(5);
        (prisma.user.count as ReturnType<typeof vi.fn>).mockResolvedValue(10);

        const responses = await Promise.all(Array.from({ length: 20 }, () => GET()));
        await GET();
        expect(responses.every((r) => r.status === 200)).toBe(true);
        expect(prisma.project.count).toHaveBeenCalledTimes(1);
        expect(prisma.user.count).toHaveBeenCalledTimes(1);

        vi.advanceTimersByTime(10_000);
        await GET();
        expect(prisma.project.count).toHaveBeenCalledTimes(2);
    });

    it("returns 503 on DB error with generic message, not raw error details", async () => {
        (prisma.project.count as ReturnType<typeof vi.fn>).mockRejectedValue(
            new Error("Connection refused")
        );

        const res = await GET();
        expect(res.status).toBe(503);
        const body = await res.json();
        expect(body.status).toBe("error");
        expect(body.error).toBe("database unavailable");
        expect(JSON.stringify(body)).not.toContain("Connection refused"); // security: no leak anywhere in response
        expect(body.db).toBeUndefined();
        expect(body.stack).toBeUndefined();
    });

    it("returns 503 with generic message when a non-Error value is thrown", async () => {
        (prisma.project.count as ReturnType<typeof vi.fn>).mockRejectedValue("timeout");

        const res = await GET();
        expect(res.status).toBe(503);
        const body = await res.json();
        expect(body.status).toBe("error");
        expect(body.error).toBe("database unavailable");
    });
});
