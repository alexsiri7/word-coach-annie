// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ReaderView } from "@/app/read/[id]/reader-view";
import { ToastProvider } from "@/components/ui/toast";

vi.mock("@/lib/download-blob", () => ({ downloadBlob: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fetchMock = vi.fn(async () => new Response("file"));
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function renderReader(isOwner: boolean) {
  await act(async () =>
    root.render(
      <ToastProvider>
        <ReaderView
          project={{ id: "p1", title: "Book", author: "A", genre: "", synopsis: "" }}
          outline={[]}
          isOwner={isOwner}
        />
      </ToastProvider>
    )
  );
}

async function openMenu() {
  const trigger = container.querySelector('[aria-label="Download manuscript"]')!;
  await act(async () => {
    trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
}

const outlineChoice = () => document.querySelector<HTMLElement>('[role="menuitemcheckbox"]');

async function choose(el: HTMLElement) {
  await act(async () => el.click());
}

async function download(format: string) {
  const item = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
    (el) => el.textContent === `Download ${format.toUpperCase()}`
  );
  await choose(item!);
}

describe("ReaderView download menu", () => {
  it.each(["pdf", "epub", "docx"])("asks for Outline scenes in a %s only when the author chose it for that download", async (format) => {
    await renderReader(true);

    await openMenu();
    expect(outlineChoice()?.getAttribute("aria-checked")).toBe("false");
    await choose(outlineChoice()!);
    expect(outlineChoice()?.getAttribute("aria-checked")).toBe("true");
    await download(format);
    expect(fetchMock).toHaveBeenLastCalledWith(`/api/projects/p1/export/${format}?includeOutlineScenes=true`);

    await openMenu();
    expect(outlineChoice()?.getAttribute("aria-checked")).toBe("false");
    await download(format);
    expect(fetchMock).toHaveBeenLastCalledWith(`/api/projects/p1/export/${format}`);
  });

  it("does not show the choice to anyone but the author", async () => {
    await renderReader(false);
    await openMenu();
    expect(document.querySelectorAll('[role="menuitem"]')).toHaveLength(3);
    expect(outlineChoice()).toBeNull();
  });
});
