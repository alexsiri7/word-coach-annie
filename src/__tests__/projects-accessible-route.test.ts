import { describe, it, expect, beforeEach, vi } from "vitest";
import { testPrisma } from "./setup";
import { ACCESSIBLE_PROJECT_IDS_MAX } from "@/lib/constants";

class MockNextRequest {
    nextUrl: { searchParams: URLSearchParams };
    headers: Map<string, string>;

    constructor(url: string) {
        this.nextUrl = { searchParams: new URL(url, "http://localhost").searchParams };
        this.headers = new Map();
    }
}

const MockNextResponse = {
    json: (data: unknown, init?: { status?: number }) => ({
        data,
        status: init?.status || 200,
        async json() { return data; },
    }),
};

vi.mock("next/server", () => ({
    NextRequest: MockNextRequest,
    NextResponse: MockNextResponse,
}));

function mockReq(ids: string[], user?: { id: string; email: string }) {
    const req = new MockNextRequest(`http://localhost/api/projects/accessible?ids=${ids.join(",")}`);
    if (user) {
        req.headers.set("x-user-id", user.id);
        req.headers.set("x-user-email", user.email);
    }
    return req;
}

async function accessibleIds(ids: string[], user?: { id: string; email: string }) {
    const { GET } = await import("@/app/api/projects/accessible/route");
    const res = await GET(mockReq(ids, user) as never);
    expect(res.status).toBe(200);
    return ((await res.json()) as { accessibleIds: string[] }).accessibleIds.sort();
}

describe("GET /api/projects/accessible", () => {
    let owner: { id: string; email: string };
    let reader: { id: string; email: string };
    let ownedId: string;
    let sharedId: string;
    let otherId: string;

    beforeEach(async () => {
        owner = await testPrisma.user.create({ data: { email: "owner@example.com", googleId: "g-owner", name: "Owner" } });
        reader = await testPrisma.user.create({ data: { email: "reader@example.com", googleId: "g-reader", name: "Reader" } });
        const stranger = await testPrisma.user.create({ data: { email: "x@example.com", googleId: "g-x", name: "X" } });
        ownedId = (await testPrisma.project.create({ data: { title: "Owned", userId: owner.id } })).id;
        sharedId = (await testPrisma.project.create({ data: { title: "Shared", userId: owner.id } })).id;
        otherId = (await testPrisma.project.create({ data: { title: "Other", userId: stranger.id } })).id;
        await testPrisma.projectShare.create({ data: { projectId: sharedId, email: reader.email, role: "READER" } });
    });

    it("returns the owner's own projects", async () => {
        expect(await accessibleIds([ownedId, sharedId, otherId], owner)).toEqual([ownedId, sharedId].sort());
    });

    it("returns a project shared with the caller, matching email case-insensitively", async () => {
        const caller = { id: reader.id, email: "Reader@Example.com" };
        expect(await accessibleIds([ownedId, sharedId], caller)).toEqual([sharedId]);
    });

    it("leaves out a project once its share is revoked", async () => {
        await testPrisma.projectShare.deleteMany({ where: { projectId: sharedId } });
        expect(await accessibleIds([sharedId], reader)).toEqual([]);
    });

    it("leaves out another user's project and an id that doesn't exist", async () => {
        expect(await accessibleIds([otherId, "missing"], owner)).toEqual([]);
    });

    it("returns every existing id without a user (API_TOKEN/dev mode)", async () => {
        expect(await accessibleIds([ownedId, otherId, "missing"])).toEqual([ownedId, otherId].sort());
    });

    it("refuses more than ACCESSIBLE_PROJECT_IDS_MAX ids", async () => {
        const { GET } = await import("@/app/api/projects/accessible/route");
        const ids = Array.from({ length: ACCESSIBLE_PROJECT_IDS_MAX + 1 }, (_, i) => `p${i}`);
        const res = await GET(mockReq(ids, owner) as never);
        expect(res.status).toBe(400);
    });
});
