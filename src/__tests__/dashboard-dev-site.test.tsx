// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import Dashboard from "@/app/page";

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

function project(id: string, projectType: string) {
    return { id, title: id, author: "", synopsis: "", genre: "", projectType, createdAt: "", updatedAt: "", wordCount: 0 };
}

function respond(url: string): Response {
    if (url === "/api/projects") return Response.json({ projects: [project("novel", "FICTION"), project("game1", "GAME")] });
    if (url === "/api/projects?archived=true") return Response.json({ projects: [project("oldgame", "GAME")] });
    return Response.json({});
}

describe("Dashboard dev site link", () => {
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

    it("opens each active game's dev site in a new tab, and offers none for a book", async () => {
        await act(async () => root.render(<Dashboard />));

        const links = [...container.querySelectorAll<HTMLAnchorElement>('a[href*="punland-dev"]')];
        expect(links.map((a) => a.getAttribute("href"))).toEqual(["https://punland-dev.pages.dev/#annie=game1"]);
        expect(links[0].target).toBe("_blank");
        expect(links[0].rel).toContain("noopener");
        expect(links[0].textContent).toContain("Dev site: game1");
    });
});
