// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { UpdateBanner } from "@/components/update-banner";

// WCA-037: a service worker taking control only surfaces the update banner;
// the page reloads only when the author clicks its refresh action.
// #1735: the first worker taking control of an uncontrolled page is its install, not an update.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const reload = vi.fn();
let controllerAtMount: object | null;
const serviceWorker = Object.defineProperty(new EventTarget(), "controller", {
  get: () => controllerAtMount,
});

let root: Root;
let container: HTMLDivElement;

async function mount() {
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: serviceWorker });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(<UpdateBanner />);
  });
}

beforeEach(() => {
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...window.location, reload },
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function refreshButton(): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === "Refresh to update"
  );
}

describe("UpdateBanner reload policy (WCA-037)", () => {
  beforeEach(async () => {
    controllerAtMount = {};
    await mount();
  });

  it("shows the banner on controllerchange without reloading", async () => {
    expect(refreshButton()).toBeUndefined();

    await act(async () => {
      serviceWorker.dispatchEvent(new Event("controllerchange"));
    });

    expect(refreshButton()).toBeDefined();
    expect(reload).not.toHaveBeenCalled();
  });

  it("reloads only when the refresh action is clicked", async () => {
    await act(async () => {
      serviceWorker.dispatchEvent(new Event("controllerchange"));
    });
    await act(async () => {
      refreshButton()!.click();
    });

    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe("UpdateBanner on a page no worker controls yet (#1735)", () => {
  beforeEach(async () => {
    controllerAtMount = null;
    await mount();
  });

  it("ignores the first worker taking control, then shows the banner for the next", async () => {
    await act(async () => {
      serviceWorker.dispatchEvent(new Event("controllerchange"));
    });
    expect(refreshButton()).toBeUndefined();

    await act(async () => {
      serviceWorker.dispatchEvent(new Event("controllerchange"));
    });
    expect(refreshButton()).toBeDefined();
  });
});
