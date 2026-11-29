// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, Suspense } from "react";
import { createRoot, type Root } from "react-dom/client";
import ProjectPage from "@/app/project/[id]/page";
import { evictCachedProject } from "@/lib/offline/cache-reads";

vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
    useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/components/user-menu", () => ({ UserMenu: () => null }));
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

describe("ProjectPage offline cache", () => {
    let root: Root;
    let container: HTMLDivElement;

    beforeEach(() => {
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
    });

    async function openProjectAnswering(status: number) {
        vi.stubGlobal("fetch", vi.fn(async (url: string) =>
            url === "/api/projects/p1"
                ? Response.json({ error: "x" }, { status })
                : Response.json([])
        ));
        await act(async () => {
            root.render(
                <Suspense>
                    <ProjectPage params={Promise.resolve({ id: "p1" })} />
                </Suspense>,
            );
        });
    }

    it.each([403, 404])("evicts the cached project when the server answers %i", async (status) => {
        await openProjectAnswering(status);

        expect(evictCachedProject).toHaveBeenCalledWith("p1");
    });

    it.each([401, 429, 500])("keeps the cached project when the server answers %i", async (status) => {
        await openProjectAnswering(status);

        expect(evictCachedProject).not.toHaveBeenCalled();
    });
});
