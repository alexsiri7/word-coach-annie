import { describe, it, expect, vi, beforeEach } from "vitest";

const { findUnique } = vi.hoisted(() => ({ findUnique: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { project: { findUnique }, structureNode: { findMany: vi.fn(async () => []) } } }));
vi.mock("@/lib/latest-content", () => ({ getLatestContent: vi.fn(async () => new Map()) }));
vi.mock("@/lib/auth", () => ({ isAuthEnabled: () => false }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("next/navigation", () => ({
    redirect: vi.fn((url: string) => {
        throw new Error(`NEXT_REDIRECT ${url}`);
    }),
}));

import ManuscriptLayout from "@/app/project/[id]/(manuscript)/layout";
import ReaderPage from "@/app/read/[id]/page";

const params = Promise.resolve({ id: "p1" });

function projectOfType(projectType: string) {
    findUnique.mockResolvedValue({ id: "p1", title: "Tune Story", author: null, genre: null, synopsis: null, userId: "u1", projectType });
}

describe("a GAME project's manuscript routes", () => {
    beforeEach(() => findUnique.mockReset());

    it("send a manuscript page of a GAME project to its landing", async () => {
        projectOfType("GAME");
        await expect(ManuscriptLayout({ children: "page", params })).rejects.toThrow("NEXT_REDIRECT /project/p1");
    });

    it("send a GAME project's reader view to its landing", async () => {
        projectOfType("GAME");
        await expect(ReaderPage({ params })).rejects.toThrow("NEXT_REDIRECT /project/p1");
    });

    it("show a writing project's manuscript page", async () => {
        projectOfType("FICTION");
        expect(await ManuscriptLayout({ children: "page", params })).toBe("page");
    });

    it("show a writing project's reader view", async () => {
        projectOfType("FICTION");
        await expect(ReaderPage({ params })).resolves.toBeTruthy();
    });
});
