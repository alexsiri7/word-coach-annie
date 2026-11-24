// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, Suspense } from "react";
import { createRoot, type Root } from "react-dom/client";
import ConversationsPage from "@/app/project/[id]/conversations/page";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body });

describe("the new conversation dialog", () => {
    let root: Root;
    let container: HTMLDivElement;

    beforeEach(() => {
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
        vi.stubGlobal(
            "fetch",
            vi.fn(async (url: string) => {
                const kind = new URL(url, "http://x").searchParams.get("kind");
                if (kind === "conversation") return json({ objects: [{ id: "talk", character: "barb", entry: "a", nodes: [] }] });
                return json({ objects: [{ id: "barb", name: "Barb", model: "character/barb" }] });
            }),
        );
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
    });

    const button = (name: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === name)!;

    it("refuses an id an existing conversation has, since saving it would replace that conversation", async () => {
        await act(async () => {
            root.render(
                <Suspense>
                    <ConversationsPage params={Promise.resolve({ id: "proj-1" })} />
                </Suspense>,
            );
        });
        await act(async () => {
            await vi.waitFor(() => expect(button("New conversation")?.disabled).toBe(false), { timeout: 2_000, interval: 10 });
        });
        await act(async () => button("New conversation").click());

        const id = document.querySelector<HTMLInputElement>("#conversation-id")!;
        await act(async () => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(id, "talk");
            id.dispatchEvent(new Event("input", { bubbles: true }));
        });

        expect(id.getAttribute("aria-invalid")).toBe("true");
        expect(document.getElementById(id.getAttribute("aria-errormessage")!)?.textContent).toBe('A conversation called "talk" already exists');
        expect(button("Create conversation").disabled).toBe(true);
    });
});
