// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import * as Sentry from "@sentry/nextjs";
import { usePrivacySettings, type PrivacySettings } from "@/components/settings/use-privacy-settings";
import { SENTRY_REPLAY_CONSENT_KEY } from "@/lib/constants";

// Vitest resolves @sentry/nextjs via its "node" export condition (server SDK, without Replay)
// even under jsdom; bind @sentry/nextjs to the real client SDK (@sentry/react) instead.
vi.mock("@sentry/nextjs", async () => await vi.importActual<typeof import("@sentry/react")>("@sentry/react"));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Transport = ReturnType<NonNullable<NonNullable<Parameters<typeof import("@sentry/react").init>[0]>["transport"]>>;
type Envelope = Parameters<Transport["send"]>[0];

function hasReplayPayload(envelopes: Envelope[]): boolean {
  return envelopes.some(([, items]) =>
    items.some(([header]) => header.type === "replay_event" || header.type === "replay_recording"),
  );
}

function Harness({ onReady }: { onReady: (privacy: PrivacySettings) => void }) {
  const privacy = usePrivacySettings();
  onReady(privacy);
  return null;
}

describe("usePrivacySettings replay consent withdrawal", () => {
  const sent: Envelope[] = [];
  let client: ReturnType<typeof Sentry.init>;
  let container: HTMLDivElement;
  let root: Root;
  let latest: PrivacySettings;
  let getStatus = 200;
  let getRows: Array<{ feature: string; consentGiven: boolean }> = [
    { feature: "sentry_replay", consentGiven: true },
  ];
  let putStatus = 200;

  beforeAll(() => {
    // Let @sentry/core's isBrowser() treat jsdom as a browser rather than Node SSR.
    (globalThis as { __SENTRY_BROWSER_BUNDLE__?: boolean }).__SENTRY_BROWSER_BUNDLE__ = true;
    client = Sentry.init({
      dsn: "https://key@o1.ingest.sentry.io/1",
      replaysSessionSampleRate: 0,
      replaysOnErrorSampleRate: 1.0,
      integrations: [
        Sentry.replayIntegration({
          minReplayDuration: 0,
          useCompression: false,
        }),
      ],
      transport: (): Transport => ({
        send: async (envelope: Envelope) => {
          sent.push(envelope);
          return {};
        },
        flush: async () => true,
      }),
    });
  });

  afterAll(async () => {
    await Sentry.close();
    delete (globalThis as { __SENTRY_BROWSER_BUNDLE__?: boolean }).__SENTRY_BROWSER_BUNDLE__;
  });

  beforeEach(async () => {
    Sentry.getCurrentScope().setClient(client);
    await Sentry.getReplay()?.stop({ flush: false });
    sent.length = 0;
    localStorage.clear();
    sessionStorage.clear();
    getStatus = 200;
    getRows = [{ feature: "sentry_replay", consentGiven: true }];
    putStatus = 200;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url === "/api/account/consent" && (!init?.method || init.method === "GET")) {
          return new Response(JSON.stringify(getRows), { status: getStatus });
        }
        if (url === "/api/account/consent" && init?.method === "PUT") {
          return new Response(JSON.stringify({ feature: "sentry_replay", consentGiven: false }), {
            status: putStatus,
          });
        }
        return new Response("{}", { status: 404 });
      }),
    );

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    act(() => root.unmount());
    container.remove();
    await Sentry.getReplay()?.stop({ flush: false });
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

  it("stops an active session replay without flushing buffered events when consent is withdrawn", async () => {
    localStorage.setItem(SENTRY_REPLAY_CONSENT_KEY, "true");
    const replay = Sentry.getReplay();
    expect(replay).toBeDefined();
    replay!.start();
    expect(replay!.getRecordingMode()).toBe("session");
    expect(replay!.getReplayId()).toBeTruthy();

    await mountHook();
    expect(latest.replayAllowed).toBe(true);

    // Mutate DOM while recording so the event buffer holds unsent session events.
    const marker = document.createElement("p");
    marker.textContent = "before withdrawal";
    document.body.appendChild(marker);
    marker.remove();

    await act(async () => {
      await latest.toggleReplay(false);
    });
    await Sentry.flush(2000);

    expect(latest.replayAllowed).toBe(false);
    expect(localStorage.getItem(SENTRY_REPLAY_CONSENT_KEY)).toBe("false");
    expect(replay!.getRecordingMode()).toBeUndefined();
    expect(replay!.getReplayId()).toBeUndefined();
    // stop({ flush: false }) discards the buffered segment instead of uploading it.
    expect(hasReplayPayload(sent)).toBe(false);

    // Subsequent errors in the same page must not restart or send a replay.
    Sentry.captureException(new Error("after withdrawal"));
    await Sentry.flush(2000);
    expect(hasReplayPayload(sent)).toBe(false);
  });

  it("stops a buffered replay immediately so subsequent errors send no replay", async () => {
    localStorage.setItem(SENTRY_REPLAY_CONSENT_KEY, "true");
    const replay = Sentry.getReplay()!;
    replay.startBuffering();
    expect(replay.getRecordingMode()).toBe("buffer");

    await mountHook();

    await act(async () => {
      await latest.toggleReplay(false);
    });

    expect(replay.getRecordingMode()).toBeUndefined();
    expect(replay.getReplayId()).toBeUndefined();

    Sentry.captureException(new Error("post-withdrawal error"));
    await Sentry.flush(2000);
    expect(hasReplayPayload(sent)).toBe(false);
  });

  it("restores the UI toggle and localStorage on PUT failure while keeping the recorder stopped", async () => {
    localStorage.setItem(SENTRY_REPLAY_CONSENT_KEY, "true");
    const replay = Sentry.getReplay()!;
    replay.start();
    putStatus = 500;
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await mountHook();

    await act(async () => {
      await latest.toggleReplay(false);
    });

    expect(latest.replayAllowed).toBe(true);
    expect(localStorage.getItem(SENTRY_REPLAY_CONSENT_KEY)).toBe("true");
    // Uncertain consent stays on the non-recording side.
    expect(replay.getRecordingMode()).toBeUndefined();
    expect(replay.getReplayId()).toBeUndefined();
    expect(hasReplayPayload(sent)).toBe(false);
    errorSpy.mockRestore();
  });

  it("stops replay on mount when the server reports consent was withdrawn", async () => {
    localStorage.setItem(SENTRY_REPLAY_CONSENT_KEY, "true");
    const replay = Sentry.getReplay()!;
    replay.start();
    getRows = [{ feature: "sentry_replay", consentGiven: false }];

    await mountHook();

    expect(latest.replayAllowed).toBe(false);
    expect(localStorage.getItem(SENTRY_REPLAY_CONSENT_KEY)).toBe("false");
    expect(replay.getRecordingMode()).toBeUndefined();
    expect(hasReplayPayload(sent)).toBe(false);
  });

  it("stops replay on mount when the consent fetch fails (fail closed)", async () => {
    localStorage.setItem(SENTRY_REPLAY_CONSENT_KEY, "true");
    const replay = Sentry.getReplay()!;
    replay.start();
    getStatus = 500;
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await mountHook();

    expect(latest.replayAllowed).toBe(false);
    expect(replay.getRecordingMode()).toBeUndefined();
    expect(hasReplayPayload(sent)).toBe(false);
    errorSpy.mockRestore();
  });

  it("does not throw when Sentry is disabled or no recording is running", async () => {
    await mountHook();
    // No recording running
    await expect(
      act(async () => {
        await latest.toggleReplay(false);
      }),
    ).resolves.not.toThrow();

    // Sentry disabled (no active client)
    Sentry.getCurrentScope().setClient(undefined);
    expect(Sentry.getReplay()).toBeUndefined();
    await expect(
      act(async () => {
        await latest.toggleReplay(false);
      }),
    ).resolves.not.toThrow();
  });
});
