// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, Suspense } from "react";
import { createRoot, type Root } from "react-dom/client";
import ProjectPage from "@/app/project/[id]/page";

let searchParams = new URLSearchParams();
vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
    useSearchParams: () => searchParams,
}));
vi.mock("@/components/scene-editor", () => ({
    SceneEditor: ({ node }: { node: { title: string } }) => <div data-testid="scene-editor">{node.title}</div>,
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

function serveProject(projectType: string) {
    vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string) => {
            if (url === "/api/projects/p1") {
                return Response.json({ id: "p1", title: "Tune Story", projectType, wordCount: 0 });
            }
            if (url.endsWith("/game/lint")) return Response.json({ errors: [], warnings: [] });
            if (url.includes("/game/objects")) return Response.json({ objects: [] });
            if (url.endsWith("/nodes")) {
                return Response.json({
                    tree: [{ id: "sc-1", projectId: "p1", parentId: null, type: "SCENE", title: "Opening", status: "DRAFT", orderIndex: 0, children: [] }],
                });
            }
            if (url.includes("/search?")) {
                return Response.json({
                    query: "door",
                    scenes: [{ type: "scene", id: "sc-1", title: "The Old Door", parentId: null, snippet: "a door creaks" }],
                    storyObjects: [{ type: "story_object", id: "c1", name: "Doorkeeper", objectType: "CHARACTER", snippet: "guards the door" }],
                    totalResults: 2,
                });
            }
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
        searchParams = new URLSearchParams();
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

    async function searchFor(query: string) {
        await act(async () => (labelled("Search project") as HTMLButtonElement).click());
        let input!: HTMLInputElement;
        await act(async () => {
            await vi.waitFor(() => expect((input = container.querySelector('[role="search"] input')!)).not.toBeNull(), { timeout: 2_000, interval: 10 });
        });
        await act(async () => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, query);
            input.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => {
            await vi.waitFor(() => expect(fetch).toHaveBeenCalledWith(expect.stringContaining(`/search?q=${query}`)), { timeout: 2_000, interval: 10 });
        });
        await act(async () => {});
    }

    it("leaves a GAME project's scenes out of its search", async () => {
        serveProject("GAME");
        await openProject();
        await searchFor("door");

        expect(container.textContent).toContain("Doorkeeper");
        expect(container.textContent).not.toContain("The Old Door");
        expect(container.textContent).toContain("1 result found");
    });

    it("opens a writing project on the manuscript, as before", async () => {
        serveProject("FICTION");
        await openProject();

        expect(tabs()).toEqual(["Outline", "Characters", "Locations", "Plotlines", "World", "Notes", "AI Chat", "Peer Review"]);
        expect(MANUSCRIPT_BUTTONS.filter(labelled)).toEqual(MANUSCRIPT_BUTTONS);
        expect(container.textContent).toContain("Select a scene to start writing");
        expect(container.querySelector('[data-testid="game-tile-rooms"]')).toBeNull();
    });

    it("keeps a writing project's scenes in its search", async () => {
        serveProject("FICTION");
        await openProject();
        await searchFor("door");

        expect(container.textContent).toContain("Doorkeeper");
        expect(container.textContent).toContain("The Old Door");
        expect(container.textContent).toContain("2 results found");
    });

    async function openSceneLink() {
        searchParams = new URLSearchParams("scene=sc-1");
        await openProject();
        await act(async () => {
            await vi.waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/projects/p1/nodes"), { timeout: 2_000, interval: 10 });
        });
        await act(async () => {});
    }

    it("keeps a GAME project on its landing when a link names a scene", async () => {
        serveProject("GAME");
        await openSceneLink();
        await act(async () => {
            await vi.waitFor(() => expect(container.querySelector('[data-testid="game-tile-rooms"]')).not.toBeNull(), { timeout: 2_000, interval: 10 });
        });

        expect(container.querySelector('[data-testid="scene-editor"]')).toBeNull();
    });

    it("opens the scene a link names in a writing project", async () => {
        serveProject("FICTION");
        await openSceneLink();
        await act(async () => {
            await vi.waitFor(() => expect(container.querySelector('[data-testid="scene-editor"]')?.textContent).toBe("Opening"), { timeout: 2_000, interval: 10 });
        });
    });

    async function openShareDialog() {
        await act(async () => (labelled("Share project") as HTMLButtonElement).click());
        await act(async () => {
            await vi.waitFor(() => expect(document.body.textContent).toContain("People with access"), { timeout: 2_000, interval: 10 });
        });
    }

    it("offers no reader link when sharing a GAME project", async () => {
        serveProject("GAME");
        await openProject();
        await openShareDialog();

        expect(document.body.textContent).not.toContain("Reader Link");
    });

    it("offers a reader link when sharing a writing project", async () => {
        serveProject("FICTION");
        await openProject();
        await openShareDialog();

        expect(document.body.textContent).toContain("Reader Link");
    });
});
