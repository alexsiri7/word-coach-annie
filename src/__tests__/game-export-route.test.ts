import { describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";
import JSZip from "jszip";

vi.mock("@/lib/api-auth", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/lib/api-auth")>();
    return { ...actual, getCurrentUserId: vi.fn(() => null as string | null) };
});
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
vi.mock("@/lib/storage/object-storage", async (importOriginal) =>
    (await import("./game-acceptance")).fakeStorage(await importOriginal()));

import { seededGame } from "./game-acceptance";
import { GET } from "@/app/api/projects/[id]/game/export/route";

async function downloadZip(projectId: string): Promise<Response> {
    const req = new NextRequest(`http://localhost/api/projects/${projectId}/game/export?format=zip`);
    return GET(req, { params: Promise.resolve({ id: projectId }) });
}

describe("GET /api/projects/[id]/game/export?format=zip", () => {
    it("zips the bundle's files at their paths, to the same bytes each time", async () => {
        const { game, projectId } = await seededGame();
        const { files } = await game.exportGame(projectId);

        const first = await downloadZip(projectId);
        expect(first.status).toBe(200);
        expect(first.headers.get("content-type")).toBe("application/zip");
        const bytes = Buffer.from(await first.arrayBuffer());

        const zip = await JSZip.loadAsync(bytes);
        const entries = await Promise.all(
            Object.values(zip.files).filter((f) => !f.dir).map(async (f) => ({ path: f.name, encoding: "utf8", content: await f.async("string") })),
        );
        expect(entries.sort((a, b) => (a.path < b.path ? -1 : 1))).toEqual(files);
        expect(Buffer.from(await (await downloadZip(projectId)).arrayBuffer())).toEqual(bytes);
    });
});
