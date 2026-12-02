// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from "vitest";
import { act, Suspense } from "react";
import { createRoot, type Root } from "react-dom/client";
import RoomPage from "@/app/project/[id]/rooms/[roomId]/page";

const push = vi.fn();
const replace = vi.fn();
const router = { push, replace };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

// The editor reports a failed save and leaves for another page; these buttons stand in for it.
vi.mock("@/components/room-editor/room-editor", () => ({
    RoomEditor: ({ onFailedSaveChange, onLeave }: { onFailedSaveChange?: (failed: boolean) => void; onLeave: (href: string) => void }) => (
        <>
            <button onClick={() => onFailedSaveChange?.(true)}>save fails</button>
            <button onClick={() => onLeave("/project/proj-1/game?kind=character&id=cop")}>open the character</button>
        </>
    ),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("leaving a room for another page", () => {
    let root: Root;
    let container: HTMLDivElement;
    let confirm: Mock<(message?: string) => boolean>;

    beforeEach(async () => {
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
        push.mockClear();
        replace.mockClear();
        confirm = vi.fn(() => false);
        vi.stubGlobal("confirm", confirm);
        vi.spyOn(window.history, "pushState");
        await act(async () => {
            root.render(
                <Suspense>
                    <RoomPage params={Promise.resolve({ id: "proj-1", roomId: "pub" })} />
                </Suspense>,
            );
        });
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    const click = (name: string) =>
        act(async () => [...container.querySelectorAll("button")].find((b) => b.textContent === name)!.click());

    it("goes without asking while every save has succeeded", async () => {
        await click("open the character");
        expect(confirm).not.toHaveBeenCalled();
        expect(push).toHaveBeenCalledWith("/project/proj-1/game?kind=character&id=cop");
    });

    it("asks before leaving edits a failed save did not keep", async () => {
        await click("save fails");

        await click("open the character");
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(push).not.toHaveBeenCalled();
        expect(replace).not.toHaveBeenCalled();

        confirm.mockReturnValue(true);
        await click("open the character");
        expect(replace).toHaveBeenCalledWith("/project/proj-1/game?kind=character&id=cop");
    });
});
