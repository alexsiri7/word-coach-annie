// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ApiTokensCard } from "@/components/api-tokens-card";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
  if (!Element.prototype.hasPointerCapture) Element.prototype.hasPointerCapture = () => false;
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

function jsonResponse(body: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function openSelect(selector: string) {
  const trigger = container.querySelector<HTMLElement>(selector)!;
  await act(async () => {
    trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
}

async function chooseOption(match: string | RegExp) {
  const option = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find((el) =>
    typeof match === "string" ? el.textContent === match : match.test(el.textContent ?? "")
  );
  if (!option) throw new Error(`Option not found: ${String(match)}`);
  await act(async () => {
    option.click();
  });
}

async function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

describe("ApiTokensCard", () => {
  it("marks only unbound game-dev tokens as no longer working and binds new game-dev tokens to a game project", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/account/api-tokens" && (!init?.method || init.method === "GET")) {
        return jsonResponse({
          tokens: [
            {
              id: "tok-legacy",
              name: "Old dev token",
              scope: "game-dev",
              projectId: null,
              hint: "0001",
              createdAt: "2026-12-01T00:00:00.000Z",
              lastUsedAt: null,
            },
            {
              id: "tok-bound",
              name: "Bound dev token",
              scope: "game-dev",
              projectId: "g1",
              hint: "0002",
              createdAt: "2026-12-30T00:00:00.000Z",
              lastUsedAt: null,
            },
          ],
        });
      }
      if (url.startsWith("/api/projects")) {
        return jsonResponse({
          projects: [
            { id: "f1", title: "Novel", projectType: "FICTION" },
            { id: "g1", title: "Tune Story", projectType: "GAME" },
            { id: "g2", title: "Punland Mystery", projectType: "GAME" },
          ],
        });
      }
      if (url === "/api/account/api-tokens" && init?.method === "POST") {
        const body = JSON.parse(init.body as string);
        return jsonResponse(
          {
            token: "annie_pat_new_1234",
            apiToken: {
              id: "tok-new",
              name: body.name,
              scope: body.scope,
              projectId: body.projectId,
              hint: "1234",
              createdAt: "2026-12-31T00:00:00.000Z",
              lastUsedAt: null,
            },
          },
          201
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    await act(async () => root.render(<ApiTokensCard />));
    await flush();

    const warnings = Array.from(container.querySelectorAll("p")).filter((p) =>
      p.textContent?.includes("No longer works: connect again from the game's Dev site page")
    );
    expect(warnings).toHaveLength(1);

    await openSelect("#api-token-scope");
    await chooseOption(/Punland dev site/);
    await flush();

    const createButton = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Create token")
    )!;
    expect(createButton.disabled).toBe(true);

    await setInputValue(container.querySelector<HTMLInputElement>("#api-token-name")!, "My Game Token");
    expect(createButton.disabled).toBe(true);

    await openSelect("#api-token-game");
    const optionTexts = Array.from(document.querySelectorAll('[role="option"]')).map((el) => el.textContent);
    expect(optionTexts).toEqual(["Tune Story", "Punland Mystery"]);
    await chooseOption("Tune Story");
    expect(createButton.disabled).toBe(false);

    await act(async () => {
      createButton.click();
    });
    await flush();

    const postCall = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(postCall![1]!.body as string)).toEqual({
      name: "My Game Token",
      scope: "game-dev",
      projectId: "g1",
    });
    expect(container.querySelector<HTMLInputElement>('input[aria-label="New API token"]')?.value).toBe(
      "annie_pat_new_1234"
    );
  });

  it("shows loading, error with retry, and empty states for the game picker", async () => {
    let resolveProjects!: (res: Response) => void;
    let projectsAttempt = 0;
    const fetchMock = vi.fn((url: string) => {
      if (url === "/api/account/api-tokens") {
        return Promise.resolve(jsonResponse({ tokens: [] }));
      }
      if (url.startsWith("/api/projects")) {
        projectsAttempt++;
        if (projectsAttempt === 1) {
          return new Promise<Response>((resolve) => {
            resolveProjects = resolve;
          });
        }
        return Promise.resolve(jsonResponse({ projects: [{ id: "f1", title: "Novel", projectType: "FICTION" }] }));
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "error").mockImplementation(() => {});

    await act(async () => root.render(<ApiTokensCard />));
    await flush();

    await openSelect("#api-token-scope");
    await chooseOption(/Punland dev site/);
    expect(container.textContent).toContain("Loading games…");

    await act(async () => {
      resolveProjects(jsonResponse({ error: "Server error" }, 500));
    });
    await flush();
    expect(container.textContent).toContain("Couldn't load your games.");

    const retryButton = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Try again")
    )!;
    await act(async () => {
      retryButton.click();
    });
    await flush();
    expect(container.textContent).toContain("No game projects yet.");
  });
});
