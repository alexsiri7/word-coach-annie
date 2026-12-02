// @vitest-environment jsdom
// A GAME project opens on its landing (issue 1684); its story view is the outline with its scenes
// and the story bible, without the manuscript-only buttons, and its scene URLs open the scene.
// A writing project keeps its manuscript.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, Suspense } from "react";
import { createRoot, type Root } from "react-dom/client";
import ProjectPage from "@/app/project/[id]/page";
import FocusModePage from "@/app/project/[id]/scene/[sceneId]/focus/page";

const nav = vi.hoisted(() => ({ search: "", replace: vi.fn() }));

vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: vi.fn(), replace: nav.replace }),
    useSearchParams: () => new URLSearchParams(nav.search),
    useParams: () => ({ id: "p1", sceneId: "s1" }),
}));
vi.mock("@/components/user-menu", () => ({ UserMenu: () => null }));
vi.mock("@/components/share-dialog", () => ({ ShareButton: () => null }));
vi.mock("@/components/scene-editor", () => ({ SceneEditor: () => <div data-testid="scene-editor" /> }));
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

const SCENE = { id: "s1", title: "The Opening Scene", type: "SCENE", status: "DRAFT", orderIndex: 0, children: [] };

describe("a GAME project's landing and story view", () => {
    let root: Root;
    let container: HTMLDivElement;

    beforeEach(() => {
        nav.search = "";
        nav.replace.mockClear();
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
    });

    function serve(projectType: string) {
        vi.stubGlobal("fetch", vi.fn(async (url: string) => {
            if (url === "/api/projects/p1") return Response.json({ id: "p1", title: "Tune Story", projectType, wordCount: 1200 });
            if (url === "/api/projects/p1/nodes") return Response.json({ tree: [SCENE] });
            if (url.startsWith("/api/projects/p1/game/objects")) return Response.json({ objects: [] });
            if (url === "/api/projects/p1/game/lint") return Response.json({ errors: [], warnings: [] });
            if (url.startsWith("/api/projects/p1/search")) {
                return Response.json({
                    query: "harbour",
                    scenes: [{ type: "scene", id: "s1", title: "Harbour at Dawn", parentId: null, snippet: "the harbour" }],
                    storyObjects: [{ type: "story_object", id: "c1", name: "Harbourmaster", objectType: "CHARACTER", snippet: "the harbour" }],
                    totalResults: 2,
                });
            }
            if (url === "/api/focus/s1") return Response.json({ context: { ...SCENE, prevScene: null, nextScene: null }, related: {}, annotations: [] });
            return Response.json([]);
        }));
    }

    async function open(page: React.ReactNode) {
        await act(async () => root.render(<Suspense>{page}</Suspense>));
        await act(async () => {});
    }

    const openProject = () => open(<ProjectPage params={Promise.resolve({ id: "p1" })} />);
    const tabs = () => [...container.querySelectorAll('[role="tab"]')].map((t) => t.textContent?.trim() || t.getAttribute("aria-label"));
    const button = (label: string) => container.querySelector(`[aria-label="${label}"]`);

    it("opens a writing project on its manuscript, as before", async () => {
        serve("FICTION");
        nav.search = "scene=s1";
        await openProject();
        expect(container.querySelector('[data-testid="check-summary"]')).toBeNull();
        expect(tabs()).toContain("Outline");
        expect(button("Writing progress")).not.toBeNull();
        expect(container.textContent).toContain("The Opening Scene");
    });

    it("opens a game on its landing", async () => {
        serve("GAME");
        await openProject();
        await vi.waitFor(() => expect(container.querySelector('[data-testid="check-summary"]')?.textContent).toBe("0 errors, 0 warnings"));
        expect(tabs()).not.toContain("Outline");
    });

    it("shows a game's story view with the outline and the story bible, without the manuscript buttons", async () => {
        serve("GAME");
        nav.search = "view=story";
        await openProject();
        expect(container.querySelector('[data-testid="check-summary"]')).toBeNull();
        expect(tabs()).toContain("Outline");
        expect(tabs()).toContain("Characters");
        expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim()).toBe("Outline");
        expect(container.textContent).toContain("The Opening Scene");
        for (const label of ["Writing progress", "Timeline view", "Story graph", "Preview as reader", "Submissions", "Contests", "Manuscript AI analysis", "Annotations", "Peer Review"]) {
            expect(button(label), label).toBeNull();
        }
    });

    async function search(query: string) {
        await act(async () => (button("Search project") as HTMLElement).click());
        const input = await vi.waitFor(() => {
            const field = container.querySelector<HTMLInputElement>('[role="search"] input');
            if (!field) throw new Error("the search panel has not loaded");
            return field;
        });
        await act(async () => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, query);
            input.dispatchEvent(new Event("input", { bubbles: true }));
        });
        return vi.waitFor(() => {
            const results = container.querySelector('[role="search"]')!.textContent!;
            if (!results.includes("found")) throw new Error("no results yet");
            return results;
        });
    }

    it("searches a writing project's scenes", async () => {
        serve("FICTION");
        await openProject();
        const results = await search("harbour");
        expect(results).toContain("Harbour at Dawn");
        expect(results).toContain("2 results found");
    });

    it("opens a game's scene in its story view", async () => {
        serve("GAME");
        nav.search = "view=story&scene=s1";
        await openProject();
        expect(container.querySelector('[data-testid="scene-editor"]')).not.toBeNull();
    });

    it("opens a game's scene address in its story view, not the landing", async () => {
        serve("GAME");
        nav.search = "scene=s1";
        await openProject();
        expect(container.querySelector('[data-testid="check-summary"]')).toBeNull();
        expect(container.querySelector('[data-testid="scene-editor"]')).not.toBeNull();
    });

    it("searches a game's scenes", async () => {
        serve("GAME");
        nav.search = "view=story";
        await openProject();
        const results = await search("harbour");
        expect(results).toContain("Harbourmaster");
        expect(results).toContain("Harbour at Dawn");
        expect(results).toContain("2 results found");
    });

    it("keeps a game's scene URL on its scene", async () => {
        serve("GAME");
        await open(<FocusModePage />);
        expect(nav.replace).not.toHaveBeenCalled();
        expect(container.querySelector('[data-testid="scene-editor"]')).not.toBeNull();
    });

    it("keeps a writing project's scene URL on its scene", async () => {
        serve("FICTION");
        await open(<FocusModePage />);
        expect(nav.replace).not.toHaveBeenCalled();
        expect(container.querySelector('[data-testid="scene-editor"]')).not.toBeNull();
    });
});
