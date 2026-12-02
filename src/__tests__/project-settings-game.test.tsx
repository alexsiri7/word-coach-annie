// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, Suspense } from "react";
import { createRoot, type Root } from "react-dom/client";
import SettingsPage from "@/app/project/[id]/settings/page";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ error: vi.fn() }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const MANUSCRIPT_EXPORTS = ["Export Options", "Full Manuscript", "Per Chapter", "Publish to Hashnode", "Export to Google Docs"];

function serveProject(projectType: string) {
    vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string) => {
            if (url === "/api/projects/p1") return Response.json({ id: "p1", title: "Tune Story", projectType, archivedAt: null });
            if (url.startsWith("/api/integrations/")) return Response.json({ connected: true, exports: [] });
            return Response.json({});
        }),
    );
}

describe("a project's settings by its type", () => {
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

    async function openSettings() {
        await act(async () => {
            root.render(
                <Suspense>
                    <SettingsPage params={Promise.resolve({ id: "p1" })} />
                </Suspense>,
            );
        });
        await act(async () => {
            await vi.waitFor(() => expect(container.textContent).toContain("Story Bible"), { timeout: 2_000, interval: 10 });
        });
    }

    const offered = () => MANUSCRIPT_EXPORTS.filter((label) => container.textContent!.includes(label));

    it("offers a GAME project no manuscript export, only its story bible and data", async () => {
        serveProject("GAME");
        await openSettings();

        expect(offered()).toEqual([]);
        expect(container.textContent).toContain("JSON Export");
    });

    it("keeps a writing project's manuscript exports", async () => {
        serveProject("FICTION");
        await openSettings();

        expect(offered()).toEqual(MANUSCRIPT_EXPORTS);
    });
});
