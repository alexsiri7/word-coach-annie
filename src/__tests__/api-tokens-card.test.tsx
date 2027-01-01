// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ApiTokensCard } from "@/components/api-tokens-card";

// Radix opens a select on pointer events jsdom does not dispatch; render a native one instead.
vi.mock("@/components/ui/select", () => ({
  Select: ({ value, onValueChange, children }: { value: string; onValueChange: (v: string) => void; children: ReactNode }) => (
    <select value={value} onChange={(e) => onValueChange(e.target.value)}>
      <option value="" />
      {children}
    </select>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: ReactNode }) => <option value={value}>{children}</option>,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const token = (name: string, scope: string, projectId: string | null) => ({
  id: name, name, scope, projectId, hint: "abcd", createdAt: "2026-12-01T00:00:00Z", lastUsedAt: null,
});

const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
let tokens: ReturnType<typeof token>[];
let projectsStatus: number;
let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  tokens = [];
  projectsStatus = 200;
  fetchMock.mockReset().mockImplementation(async (url, init) => {
    if (url.startsWith("/api/projects")) {
      const projects = [
        { id: "g1", title: "Punland", projectType: "GAME" },
        { id: "n1", title: "A Novel", projectType: "NOVEL" },
      ];
      return Response.json({ projects }, { status: projectsStatus });
    }
    if (init?.method === "POST") {
      return Response.json({ token: "annie_pat_new", apiToken: token("New", "game-dev", "g1") }, { status: 201 });
    }
    return Response.json({ tokens });
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => {});
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const render = () => act(async () => root.render(<ApiTokensCard />));

function button(name: string): HTMLButtonElement {
  return [...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === name)!;
}

async function change(el: HTMLInputElement | HTMLSelectElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!;
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLInputElement ? "input" : "change", { bubbles: true }));
  });
}

const selects = () => [...container.querySelectorAll("select")];

async function chooseDevSiteAccess() {
  await render();
  await change(container.querySelector<HTMLInputElement>("#api-token-name")!, "Dev site");
  await change(selects()[0], "game-dev");
}

describe("ApiTokensCard", () => {
  it("creates a dev site token only for a chosen game", async () => {
    await chooseDevSiteAccess();
    const game = selects()[1];
    expect([...game.options].map((o) => o.value)).toEqual(["", "g1"]);
    expect(button("Create token").disabled).toBe(true);

    await change(game, "g1");
    await act(async () => button("Create token").click());
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST")!;
    expect(JSON.parse(post[1]!.body as string)).toEqual({ name: "Dev site", scope: "game-dev", projectId: "g1" });
  });

  it("can retry a failed load of the games", async () => {
    projectsStatus = 500;
    await chooseDevSiteAccess();
    expect(selects()).toHaveLength(1);
    projectsStatus = 200;
    await act(async () => button("Try again").click());
    expect(selects()).toHaveLength(2);
  });

  it("marks only a game-dev token without a game as no longer working", async () => {
    tokens = [token("Bound", "game-dev", "g1"), token("Unbound", "game-dev", null), token("Reader", "read", null)];
    await render();
    const marked = [...container.querySelectorAll("li")].filter((row) => /no longer works/i.test(row.textContent!));
    expect(marked.map((row) => row.querySelector("p")!.textContent)).toEqual(["Unbound"]);
  });
});
