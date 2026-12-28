// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AIChatPanel } from "@/components/ai-chat-panel";

const offlineFetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/offline/sync-queue", () => ({ offlineFetch }));
vi.mock("@/lib/offline/use-network-status", () => ({ useNetworkStatus: () => ({ isOnline: true }) }));
vi.mock("@/components/ai-settings-dialog", () => ({ AiSettingsDialog: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("AIChatPanel", () => {
    let root: Root;
    let container: HTMLDivElement;

    beforeEach(() => {
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
        vi.stubGlobal("fetch", vi.fn(async () => Response.json({ conversation: { id: "conv-1" }, messages: [] })));
        offlineFetch.mockImplementation(async () => new Response("data: [DONE]\n\n"));
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
    });

    it("cuts a scene context longer than the chat route accepts", async () => {
        await act(async () => {
            root.render(<AIChatPanel projectId="proj-1" sceneContext={"a".repeat(10_001)} initialMessage="Hello" />);
        });
        await vi.waitFor(() => expect(offlineFetch).toHaveBeenCalledOnce());

        const [url, init] = offlineFetch.mock.calls[0];
        expect(url).toBe("/api/chat");
        expect(JSON.parse(init.body)).toMatchObject({
            conversationId: "conv-1",
            message: "Hello",
            sceneContext: "a".repeat(10_000),
        });
    });
});
