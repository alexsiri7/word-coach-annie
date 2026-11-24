// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach, type Mock, type MockInstance } from "vitest";
import { act, Suspense } from "react";
import { createRoot, type Root } from "react-dom/client";
import ConversationPage from "@/app/project/[id]/conversations/[conversationId]/page";

const push = vi.fn();
const replace = vi.fn();
const router = { push, replace };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

// The editor reports a failed save through onFailedSaveChange; these buttons stand in for it.
vi.mock("@/components/conversation-editor/conversation-editor", () => ({
    ConversationEditor: ({ onFailedSaveChange }: { onFailedSaveChange?: (failed: boolean) => void }) => (
        <>
            <button onClick={() => onFailedSaveChange?.(true)}>save fails</button>
            <button onClick={() => onFailedSaveChange?.(false)}>save succeeds</button>
        </>
    ),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("leaving a conversation", () => {
    let root: Root;
    let container: HTMLDivElement;
    let confirm: Mock<(message?: string) => boolean>;
    let pushState: MockInstance<History["pushState"]>;
    let back: MockInstance<History["back"]>;

    beforeEach(async () => {
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
        push.mockClear();
        replace.mockClear();
        confirm = vi.fn(() => false);
        vi.stubGlobal("confirm", confirm);
        pushState = vi.spyOn(window.history, "pushState");
        back = vi.spyOn(window.history, "back").mockImplementation(() => {});
        await act(async () => {
            root.render(
                <Suspense>
                    <ConversationPage params={Promise.resolve({ id: "proj-1", conversationId: "talk" })} />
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

    const button = (name: string) =>
        [...container.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name)!;
    const click = (name: string) => act(async () => button(name).click());
    const browserBack = () => act(async () => {
        window.dispatchEvent(new PopStateEvent("popstate"));
    });

    it("goes back without asking while every save has succeeded", async () => {
        await click("Back to conversations");

        expect(confirm).not.toHaveBeenCalled();
        expect(push).toHaveBeenCalledWith("/project/proj-1/conversations");
        expect(pushState).not.toHaveBeenCalled();
    });

    it("asks before the back button leaves edits a failed save did not keep", async () => {
        await click("save fails");

        await click("Back to conversations");
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(push).not.toHaveBeenCalled();

        confirm.mockReturnValue(true);
        await click("Back to conversations");
        expect(replace).toHaveBeenCalledWith("/project/proj-1/conversations");
        expect(push).not.toHaveBeenCalled();
    });

    it("leaves through the back button in place of the extra entry, even once a later save succeeds", async () => {
        await click("save fails");
        await click("save succeeds");

        await click("Back to conversations");
        expect(confirm).not.toHaveBeenCalled();
        expect(replace).toHaveBeenCalledWith("/project/proj-1/conversations");
        expect(push).not.toHaveBeenCalled();
    });

    it("asks before the browser's Back leaves edits a failed save did not keep", async () => {
        await click("save fails");
        expect(pushState).toHaveBeenCalledTimes(1);

        await browserBack();
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(pushState).toHaveBeenCalledTimes(2);
        expect(back).not.toHaveBeenCalled();

        confirm.mockReturnValue(true);
        await browserBack();
        expect(back).toHaveBeenCalledTimes(1);
        expect(pushState).toHaveBeenCalledTimes(2);
    });

    it("lets the browser's Back past the extra entry once a later save succeeds", async () => {
        await click("save fails");
        await click("save succeeds");
        await click("save fails");
        expect(pushState).toHaveBeenCalledTimes(1);

        await click("save succeeds");
        await browserBack();
        expect(confirm).not.toHaveBeenCalled();
        expect(back).toHaveBeenCalledTimes(1);
    });
});
