// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { act, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { devSiteLink, devSiteStart } from "@/lib/dev-site";
import { playLink } from "@/lib/game/play";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

describe("the dev site's start", () => {
    it("carries a room and its cutscene or a character through, and drops anything else", () => {
        expect(devSiteStart(new URLSearchParams("room=pub&cutscene=1"))).toBe("&room=pub&cutscene=1");
        expect(devSiteStart(new URLSearchParams("room=pub&talk=bartender"))).toBe("&room=pub&talk=bartender");
        expect(devSiteStart(new URLSearchParams("room=pub&cutscene=1&talk=x"))).toBe("&room=pub&cutscene=1");
        expect(devSiteStart(new URLSearchParams("talk=x"))).toBe("");
        expect(devSiteStart(new URLSearchParams("room=<script>&token=stolen"))).toBe("");
    });

    it("carries the act a new game begins in, with a room or alone", () => {
        expect(devSiteStart(new URLSearchParams("room=pub&act=act-2"))).toBe("&room=pub&act=act-2");
        expect(devSiteStart(new URLSearchParams("act=act-2"))).toBe("&act=act-2");
        expect(devSiteStart(new URLSearchParams("room=pub&act=Act 2!"))).toBe("&room=pub");
        expect(playLink("p1", { room: "pub", act: "act-2" })).toBe("https://punland-dev.pages.dev/#annie=p1&room=pub&act=act-2");
        expect(playLink("p1", { act: "act-2" })).toBe("https://punland-dev.pages.dev/#annie=p1&act=act-2");
    });

    it("opens the game on its title screen, with no token, when no start is given", () => {
        expect(playLink("p1")).toBe("https://punland-dev.pages.dev/#annie=p1");
    });

    it("puts the token in the fragment, never the query", () => {
        expect(devSiteLink("p1", "annie_pat_abc", "&room=pub")).toBe("https://punland-dev.pages.dev/#annie=p1&token=annie_pat_abc&room=pub");
    });
});

describe("connecting the dev site", () => {
    afterEach(() => vi.unstubAllGlobals());

    it("mints a game-dev token on the author's click and opens the dev site with it", async () => {
        const fetch = vi.fn(async () => ({ ok: true, status: 201, json: async () => ({ token: "annie_pat_new" }) }));
        vi.stubGlobal("fetch", fetch);
        const assign = vi.fn();
        vi.stubGlobal("location", { ...window.location, search: "?room=pub&talk=bartender", assign });
        const { default: DevSitePage } = await import("@/app/project/[id]/dev-site/page");
        const container = document.createElement("div");
        const root = createRoot(container);
        await act(async () => root.render(<Suspense><DevSitePage params={Promise.resolve({ id: "p1" })} /></Suspense>));
        expect(fetch).not.toHaveBeenCalled();
        const button = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Connect"))!;
        await act(async () => button.click());
        await vi.waitFor(() => expect(assign).toHaveBeenCalled());
        const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
        expect(JSON.parse(init.body as string)).toMatchObject({ scope: "game-dev", projectId: "p1", name: expect.stringMatching(/^Punland dev site/) });
        expect(assign).toHaveBeenCalledWith("https://punland-dev.pages.dev/#annie=p1&token=annie_pat_new&room=pub&talk=bartender");
        act(() => root.unmount());
    });

    it("shows the reason when connecting fails", async () => {
        const fetch = vi.fn(async () => ({ ok: false, status: 403, json: async () => ({ error: "Forbidden" }) }));
        vi.stubGlobal("fetch", fetch);
        const { default: DevSitePage } = await import("@/app/project/[id]/dev-site/page");
        const container = document.createElement("div");
        const root = createRoot(container);
        await act(async () => root.render(<Suspense><DevSitePage params={Promise.resolve({ id: "p1" })} /></Suspense>));
        const button = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Connect"))!;
        await act(async () => button.click());
        await vi.waitFor(() => expect(container.querySelector('[role="alert"]')?.textContent).toBe("Could not connect: Forbidden"));
        act(() => root.unmount());
    });
});
