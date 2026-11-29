// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import Dashboard from "@/app/page";
import { cacheProjects, reconcileCachedProjects } from "@/lib/offline/cache-reads";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ error: vi.fn(), success: vi.fn() }) }));
vi.mock("@/components/user-menu", () => ({ UserMenu: () => null }));
vi.mock("@/components/setup-wizard", () => ({ SetupWizard: () => null }));
vi.mock("@/components/writing-heatmap", () => ({ WritingHeatmap: () => null }));
vi.mock("@/lib/offline/cache-reads", () => ({
    cacheProjects: vi.fn(async () => {}),
    getCachedProjects: vi.fn(async () => []),
    reconcileCachedProjects: vi.fn(async () => {}),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function project(id: string) {
    return { id, title: id, author: "", synopsis: "", genre: "", projectType: "FICTION", createdAt: "", updatedAt: "", wordCount: 0 };
}

function respond(url: string): Response {
    if (url === "/api/projects") return Response.json({ projects: [project("active")] });
    if (url === "/api/projects?archived=true") return Response.json({ projects: [project("archived")] });
    return Response.json({});
}

describe("Dashboard offline cache", () => {
    let root: Root;
    let container: HTMLDivElement;

    beforeEach(() => {
        vi.stubGlobal("fetch", vi.fn(async (url: string) => respond(url)));
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
    });

    it("caches the listed projects and evicts cached ones outside them", async () => {
        await act(async () => root.render(<Dashboard />));

        expect(cacheProjects).toHaveBeenCalledWith([
            expect.objectContaining({ id: "active" }),
            expect.objectContaining({ id: "archived" }),
        ]);
        expect(reconcileCachedProjects).toHaveBeenCalledOnce();
        expect(reconcileCachedProjects).toHaveBeenCalledWith(["active", "archived"]);
    });
});
