// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { inflateRawSync } from "node:zlib";
import { PlayGameButton, type PlayAt } from "@/components/game-editor/play-game-button";
import { PUNLAND_URL } from "@/lib/game/play";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
const pub = { model: "scene/pub", hotspots: [{ id: "bar", target: { entity: "bartender", at: { x: 1, y: 1 } } }] };
const street = { model: "scene/street", hotspots: [{ id: "map", target: { node: "map" } }] };
const bundle = {
    files: [
        { path: "assets/models.json", encoding: "utf8", content: json({ models: [] }) },
        { path: "characters/bartender.json", encoding: "utf8", content: json({ name: "Bartender", sheet: "", canned: "" }) },
        { path: "content/rooms/pub.json", encoding: "utf8", content: json(pub) },
        { path: "content/rooms/street.json", encoding: "utf8", content: json(street) },
        { path: "manifest.json", encoding: "utf8", content: json({ game: "tune-street" }) },
    ],
    warnings: [],
};

/** The draft a link to the game carries in its fragment. */
function draftOf(link: string): { files: Record<string, unknown>; start: unknown } {
    expect(link.startsWith(`${PUNLAND_URL}#draft=`)).toBe(true);
    const encoded = link.slice(`${PUNLAND_URL}#draft=`.length);
    return JSON.parse(inflateRawSync(Buffer.from(encoded, "base64url")).toString("utf8"));
}

describe("playing the draft in the game", () => {
    let root: Root;
    let container: HTMLDivElement;
    let tab: { opener: unknown; location: { href: string }; close: ReturnType<typeof vi.fn> };
    let exportResponse: () => Response;

    beforeEach(() => {
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
        tab = { opener: window, location: { href: "about:blank" }, close: vi.fn() };
        vi.stubGlobal("open", vi.fn(() => tab));
        exportResponse = () => Response.json(bundle);
        vi.stubGlobal("fetch", vi.fn(async (url: string) => {
            if (url === "/api/projects/proj-1/game/export") return exportResponse();
            if (url === "/api/projects/proj-1/game/objects?kind=conversation")
                return Response.json({ objects: [{ id: "big-talk", character: "bartender" }, { id: "lonely", character: "nobody" }] });
            throw new Error(`unexpected fetch ${url}`);
        }));
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
    });

    async function play(at: PlayAt, beforePlay?: () => Promise<void>) {
        await act(async () => root.render(<PlayGameButton projectId="proj-1" at={at} beforePlay={beforePlay} />));
        await act(async () => {
            container.querySelector("button")!.click();
            // Compressing the draft takes the event loop more than one turn.
            await vi.waitFor(() => expect(tab.location.href !== "about:blank" || tab.close.mock.calls.length > 0).toBe(true));
        });
    }

    it("opens the game on the draft's files, without the backend's character sheets, at the cutscene", async () => {
        const saved = vi.fn(async () => {});
        await play({ room: "pub", cutscene: 1 }, saved);

        expect(saved).toHaveBeenCalled();
        expect(tab.opener).toBeNull();
        const draft = draftOf(tab.location.href);
        expect(draft.start).toEqual({ room: "pub", cutscene: 1 });
        expect(Object.keys(draft.files)).toEqual(["assets/models.json", "content/rooms/pub.json", "content/rooms/street.json", "manifest.json"]);
        expect(draft.files["content/rooms/pub.json"]).toEqual(pub);
    });

    it("opens a conversation in the room its character stands in", async () => {
        await play({ conversation: "big-talk" });

        expect(draftOf(tab.location.href).start).toEqual({ room: "pub", talk: "bartender" });
    });

    it("says why when the conversation's character stands in no room, and closes the tab", async () => {
        await play({ conversation: "lonely" });

        expect(tab.close).toHaveBeenCalled();
        expect(container.querySelector('[role="alert"]')?.textContent).toContain('Character "nobody" stands in no room');
    });

    it("shows why the export refused the draft, and closes the tab", async () => {
        exportResponse = () => Response.json({ error: 'room "pub": no floor' }, { status: 400 });
        await play({ room: "pub" });

        expect(tab.close).toHaveBeenCalled();
        expect(tab.location.href).toBe("about:blank");
        expect(container.querySelector('[role="alert"]')?.textContent).toContain('room "pub": no floor');
    });
});
