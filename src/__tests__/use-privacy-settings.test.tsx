// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("@sentry/nextjs", () => ({
  getReplay: vi.fn(),
}));

import * as Sentry from "@sentry/nextjs";
import { usePrivacySettings, type PrivacySettings } from "@/components/settings/use-privacy-settings";
import { SENTRY_REPLAY_CONSENT_KEY } from "@/lib/constants";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Harness({ onReady }: { onReady: (privacy: PrivacySettings) => void }) {
  const privacy = usePrivacySettings();
  onReady(privacy);
  return null;
}

describe("usePrivacySettings replay consent enforcement", () => {
  const stop = vi.fn<() => Promise<void>>(async () => {});
  let container: HTMLDivElement;
  let root: Root;
  let latest: PrivacySettings;
  let getStatus = 200;
  let getRows: Array<{ feature: string; consentGiven: boolean }> = [
    { feature: "sentry_replay", consentGiven: true },
  ];
  let putHandler: () => Promise<Response>;

  beforeEach(() => {
    stop.mockClear();
    vi.mocked(Sentry.getReplay).mockReturnValue({ stop } as unknown as ReturnType<typeof Sentry.getReplay>);
    localStorage.clear();
    sessionStorage.clear();
    getStatus = 200;
    getRows = [{ feature: "sentry_replay", consentGiven: true }];
    putHandler = async () => new Response(JSON.stringify({ ok: true }), { status: 200 });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url === "/api/account/consent" && (!init?.method || init.method === "GET")) {
          return new Response(JSON.stringify(getRows), { status: getStatus });
        }
        if (url === "/api/account/consent" && init?.method === "PUT") {
          return putHandler();
        }
        return new Response("{}", { status: 404 });
      }),
    );

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  async function mountHook() {
    await act(async () => {
      root.render(
        <Harness
          onReady={(p) => {
            latest = p;
          }}
        />,
      );
    });
    await vi.waitFor(() => expect(latest.consentLoading).toBe(false));
  }

  it("stops replay with flush: false before the consent PUT completes", async () => {
    localStorage.setItem(SENTRY_REPLAY_CONSENT_KEY, "true");
    let resolvePut!: (res: Response) => void;
    putHandler = () =>
      new Promise<Response>((resolve) => {
        resolvePut = resolve;
      });

    await mountHook();
    expect(stop).not.toHaveBeenCalled();

    let togglePromise!: Promise<void>;
    act(() => {
      togglePromise = latest.toggleReplay(false);
    });

    expect(stop).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledWith({ flush: false });
    expect(latest.replayAllowed).toBe(false);
    expect(localStorage.getItem(SENTRY_REPLAY_CONSENT_KEY)).toBe("false");

    resolvePut(new Response(JSON.stringify({ feature: "sentry_replay", consentGiven: false }), { status: 200 }));
    await act(async () => {
      await togglePromise;
    });
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("keeps replay running and localStorage true when mounted with consent given", async () => {
    localStorage.setItem(SENTRY_REPLAY_CONSENT_KEY, "true");

    await mountHook();

    expect(latest.replayAllowed).toBe(true);
    expect(localStorage.getItem(SENTRY_REPLAY_CONSENT_KEY)).toBe("true");
    expect(stop).not.toHaveBeenCalled();
  });

  it("does not call stop when granting consent", async () => {
    getRows = [{ feature: "sentry_replay", consentGiven: false }];
    await mountHook();
    stop.mockClear();

    await act(async () => {
      await latest.toggleReplay(true);
    });

    expect(stop).not.toHaveBeenCalled();
    expect(latest.replayAllowed).toBe(true);
    expect(localStorage.getItem(SENTRY_REPLAY_CONSENT_KEY)).toBe("true");
  });

  it("restores the UI toggle and localStorage on PUT failure while keeping replay stopped", async () => {
    localStorage.setItem(SENTRY_REPLAY_CONSENT_KEY, "true");
    putHandler = async () => new Response("{}", { status: 500 });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await mountHook();

    await act(async () => {
      await latest.toggleReplay(false);
    });

    expect(stop).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledWith({ flush: false });
    expect(latest.replayAllowed).toBe(true);
    expect(localStorage.getItem(SENTRY_REPLAY_CONSENT_KEY)).toBe("true");
    errorSpy.mockRestore();
  });

  it("stops replay and syncs localStorage on mount when the server reports consent was withdrawn", async () => {
    localStorage.setItem(SENTRY_REPLAY_CONSENT_KEY, "true");
    getRows = [{ feature: "sentry_replay", consentGiven: false }];

    await mountHook();

    expect(latest.replayAllowed).toBe(false);
    expect(localStorage.getItem(SENTRY_REPLAY_CONSENT_KEY)).toBe("false");
    expect(stop).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledWith({ flush: false });
  });

  it("stops replay on mount when the consent fetch fails (fail closed)", async () => {
    localStorage.setItem(SENTRY_REPLAY_CONSENT_KEY, "true");
    getStatus = 500;
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await mountHook();

    expect(latest.replayAllowed).toBe(false);
    expect(localStorage.getItem(SENTRY_REPLAY_CONSENT_KEY)).toBe("true");
    expect(stop).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledWith({ flush: false });
    errorSpy.mockRestore();
  });

  it("does not throw when Sentry has no replay integration", async () => {
    vi.mocked(Sentry.getReplay).mockReturnValue(undefined);

    await mountHook();

    await expect(
      act(async () => {
        await latest.toggleReplay(false);
      }),
    ).resolves.not.toThrow();
    expect(latest.replayAllowed).toBe(false);
  });
});
