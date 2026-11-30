// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, Suspense } from "react";
import { createRoot, type Root } from "react-dom/client";
import ProjectPage from "@/app/project/[id]/page";
import FocusModePage from "@/app/project/[id]/scene/[sceneId]/focus/page";

const replace = vi.fn();
vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: vi.fn(), replace }),
    useSearchParams: () => new URLSearchParams(),
    useParams: () => ({ id: "p1", sceneId: "sc-1" }),
}));
vi.mock("@/components/user-menu", () => ({ UserMenu: () => null }));
vi.mock("@/components/submission-activity-summary", () => ({ SubmissionActivitySummary: () => null }));
vi.mock("@/lib/offline/cache-reads", () => ({
    cacheProjects: vi.fn(async () => {}),
    evictCachedProject: vi.fn(async () => {}),
    getCachedProject: vi.fn(async () => undefined),
    cacheStructureNodes: vi.fn(async () => {}),
    getCachedOutline: vi.fn(async () => []),
    cacheStoryObjects: vi.fn(async () => {}),
    getCachedStoryObjects: vi.fn(async () => []),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const MANUSCRIPT_BUTTONS = ["Annotations", "Writing progress", "Timeline view", "Story graph", "Preview as reader", "Submissions", "Contests", "Manuscript AI analysis"];

function serveProject(projectType: string | null) {
    vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string) => {
            if (url === "/api/projects/p1") {
                return projectType ? Response.json({ id: "p1", title: "Tune Story", projectType, wordCount: 0 }) : Response.json({ error: "Internal error" }, { status: 500 });
            }
            if (url.endsWith("/game/lint")) return Response.json({ errors: [], warnings: [] });
            if (url.includes("/game/objects")) return Response.json({ objects: [] });
            if (url.endsWith("/nodes")) return Response.json({ tree: [] });
            if (url.startsWith("/api/focus/")) return Response.json({ context: null, related: {}, annotations: [] });
            return Response.json([]);
        }),
    );
}

describe("a project's page by its type", () => {
    let root: Root;
    let container: HTMLDivElement;

    beforeEach(() => {
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
        replace.mockClear();
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
    });

    async function openProject() {
        await act(async () => {
            root.render(
                <Suspense>
                    <ProjectPage params={Promise.resolve({ id: "p1" })} />
                </Suspense>,
            );
        });
        await act(async () => {
            await vi.waitFor(() => expect(container.querySelector("header")).not.toBeNull(), { timeout: 2_000, interval: 10 });
        });
    }

    const labelled = (label: string) => container.querySelector(`[aria-label="${label}"]`);
    const tabs = () => [...container.querySelectorAll('[role="tab"]')].map((t) => t.getAttribute("aria-label") ?? t.textContent);

    it("opens a GAME project on the game landing, with its story bible and no manuscript", async () => {
        serveProject("GAME");
        await openProject();
        await act(async () => {
            await vi.waitFor(() => expect(container.querySelector('[data-testid="game-tile-rooms"]')).not.toBeNull(), { timeout: 2_000, interval: 10 });
        });

        expect(tabs()).toEqual(["Characters", "Locations", "World", "Notes"]);
        expect(container.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute("aria-label")).toBe("Characters");
        expect(labelled("Add chapter")).toBeNull();
        expect(MANUSCRIPT_BUTTONS.filter(labelled)).toEqual([]);
        expect(container.textContent).not.toContain("words");
    });

    it("opens a writing project on the manuscript, as before", async () => {
        serveProject("FICTION");
        await openProject();

        expect(tabs()).toEqual(["Outline", "Characters", "Locations", "Plotlines", "World", "Notes", "AI Chat", "Peer Review"]);
        expect(MANUSCRIPT_BUTTONS.filter(labelled)).toEqual(MANUSCRIPT_BUTTONS);
        expect(container.textContent).toContain("Create a chapter to get started");
        expect(container.querySelector('[data-testid="game-tile-rooms"]')).toBeNull();
    });

    it("sends a GAME project's scene URL to the project's landing", async () => {
        serveProject("GAME");
        await act(async () => root.render(<FocusModePage />));
        await act(async () => {
            await vi.waitFor(() => expect(replace).toHaveBeenCalledWith("/project/p1"), { timeout: 2_000, interval: 10 });
        });
    });

    it("shows no scene when the project's type cannot be loaded", async () => {
        serveProject(null);
        await act(async () => root.render(<FocusModePage />));
        await act(async () => {
            await vi.waitFor(() => expect(container.textContent).toContain("Failed to load scene"), { timeout: 2_000, interval: 10 });
        });
        expect(replace).not.toHaveBeenCalled();
    });
});
