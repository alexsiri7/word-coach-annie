import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import * as Sentry from "@sentry/nextjs";
import type { ErrorEvent } from "@sentry/nextjs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { beforeBreadcrumb, beforeSend, beforeSendSpan, dataCollection } from "@/lib/sentry-scrub";
import { getTracer } from "@/lib/telemetry";
import { mcpTransportOptions } from "@/mcp/transport-options";

// setup.ts mocks the SDK; the tests that send through it need the real one.
vi.unmock("@sentry/nextjs");

function makeEvent(overrides: Partial<ErrorEvent> = {}): ErrorEvent {
  return {
    event_id: "test-event",
    ...overrides,
  } as ErrorEvent;
}

describe("sentry-scrub calendar feed token", () => {
  const feedUrl = "https://annie.example/api/calendar/opportunities/SECRET-tok_1.ics";

  it("masks the token in an error event's request URL", () => {
    const result = beforeSend(makeEvent({ request: { url: `${feedUrl}?x=1` } }))!;
    expect(result.request!.url).toBe("https://annie.example/api/calendar/opportunities/[REDACTED]?x=1");
  });

  it("leaves other request URLs alone", () => {
    const url = "https://annie.example/api/opportunities/opp-1";
    expect(beforeSend(makeEvent({ request: { url } }))!.request!.url).toBe(url);
  });

  it("masks the token in span attributes and leaves the others alone", () => {
    const span = {
      name: "GET /api/calendar/opportunities/[token]",
      attributes: {
        "http.target": "/api/calendar/opportunities/SECRET-tok_1.ics/extra",
        "url.full": feedUrl,
        "http.route": "/api/projects/p1",
        "http.status_code": 200,
      },
    } as unknown as Parameters<typeof beforeSendSpan>[0];
    expect(beforeSendSpan(span).attributes).toEqual({
      "http.target": "/api/calendar/opportunities/[REDACTED]/extra",
      "url.full": "https://annie.example/api/calendar/opportunities/[REDACTED]",
      "http.route": "/api/projects/p1",
      "http.status_code": 200,
    });
  });
});

describe("sentry-scrub beforeSend", () => {
  it("redacts password fields in extra", () => {
    const event = makeEvent({ extra: { password: "hunter2", safe: "ok" } });
    const result = beforeSend(event)!;
    expect(result.extra!.password).toBe("[REDACTED]");
    expect(result.extra!.safe).toBe("ok");
  });

  it("redacts token fields case-insensitively", () => {
    const event = makeEvent({ extra: { Token: "abc", ACCESS_TOKEN: "xyz" } });
    const result = beforeSend(event)!;
    expect(result.extra!.Token).toBe("[REDACTED]");
    expect(result.extra!.ACCESS_TOKEN).toBe("[REDACTED]");
  });

  it("redacts api_key and apiKey variants", () => {
    const event = makeEvent({ extra: { api_key: "k1", apiKey: "k2", "API-KEY": "k3" } });
    const result = beforeSend(event)!;
    expect(result.extra!.api_key).toBe("[REDACTED]");
    expect(result.extra!.apiKey).toBe("[REDACTED]");
    expect(result.extra!["API-KEY"]).toBe("[REDACTED]");
  });

  it("truncates strings longer than 2000 chars", () => {
    const longString = "x".repeat(3000);
    const event = makeEvent({ extra: { detail: longString } });
    const result = beforeSend(event)!;
    const truncated = result.extra!.detail as string;
    expect(truncated).toHaveLength(2000 + "…[truncated]".length);
    expect(truncated.endsWith("…[truncated]")).toBe(true);
  });

  it("replaces objects and arrays nested past the depth limit instead of passing them through", () => {
    const nest = (leaf: unknown) => {
      let node = leaf;
      for (let i = 0; i < 6; i++) node = { nested: node };
      return node;
    };
    const event = makeEvent({
      extra: { obj: nest({ secret: "leak-1" }), list: nest([{ secret: "leak-2" }]), count: nest(3), detail: nest("x".repeat(3000)) },
    });
    const extra = beforeSend(event)!.extra!;
    expect(JSON.stringify(extra)).not.toContain("leak-");
    expect(extra.obj).toEqual(nest("[truncated]"));
    expect(extra.list).toEqual(nest("[truncated]"));
    expect(extra.count).toEqual(nest(3));
    expect(extra.detail).toEqual(nest("x".repeat(2000) + "…[truncated]"));
  });

  it("redacts event.request.cookies to [REDACTED]", () => {
    const event = makeEvent({
      request: { url: "http://localhost", cookies: { session: "abc" } },
    });
    const result = beforeSend(event)!;
    expect(result.request!.cookies).toBe("[REDACTED]");
  });

  it("redacts authorization and cookie headers", () => {
    const event = makeEvent({
      request: {
        url: "http://localhost",
        headers: { authorization: "Bearer secret", cookie: "session=abc", "content-type": "text/html" },
      },
    });
    const result = beforeSend(event)!;
    expect(result.request!.headers!.authorization).toBe("[REDACTED]");
    expect(result.request!.headers!.cookie).toBe("[REDACTED]");
    expect(result.request!.headers!["content-type"]).toBe("text/html");
  });

  it("keeps name and stack frames, not the message, of an error Sentry normalized to a plain object", () => {
    const frame = "    at foo (/app/x.ts:1:1)";
    const stack = `Error: boom\n${frame}`;
    const event = makeEvent({
      extra: { meta: { error: { message: "boom", name: "Error", stack }, projectId: "p1" } },
    });
    const result = beforeSend(event)!;
    expect(result.extra!.meta).toEqual({
      error: { message: "[REDACTED]", name: "Error", stack: frame },
      projectId: "p1",
    });
  });

  it("preserves non-sensitive keys untouched", () => {
    const event = makeEvent({ extra: { userId: "u1", action: "click", count: 42 } });
    const result = beforeSend(event)!;
    expect(result.extra!.userId).toBe("u1");
    expect(result.extra!.action).toBe("click");
    expect(result.extra!.count).toBe(42);
  });

  it("handles null/undefined values in extra without throwing", () => {
    const event = makeEvent({ extra: { a: null, b: undefined, c: "ok" } });
    const result = beforeSend(event)!;
    expect(result.extra!.a).toBeNull();
    expect(result.extra!.b).toBeUndefined();
    expect(result.extra!.c).toBe("ok");
  });

  it("redacts sensitive keys inside array elements in extra", () => {
    const event = makeEvent({
      extra: { items: [{ token: "abc", name: "foo" }, { secret: "xyz" }] },
    });
    const result = beforeSend(event)!;
    const items = result.extra!.items as Array<Record<string, unknown>>;
    expect(items[0].token).toBe("[REDACTED]");
    expect(items[0].name).toBe("foo");
    expect(items[1].secret).toBe("[REDACTED]");
  });

  it("redacts manuscript-derived keys under the logger's meta wrapper", () => {
    const event = makeEvent({
      extra: {
        meta: { raw: "peer review", body: "{}", content: "c", message: "m", text: "t", status: 500 },
      },
    });
    const meta = beforeSend(event)!.extra!.meta as Record<string, unknown>;
    for (const k of ["raw", "body", "content", "message", "text"]) {
      expect(meta[k], k).toBe("[REDACTED]");
    }
    expect(meta.status).toBe(500);
  });

  it("masks email addresses in event.message", () => {
    const event = makeEvent({ message: "No account for jane.doe@example.com or a@x.com" });
    expect(beforeSend(event)!.message).toBe("No account for [EMAIL] or [EMAIL]");
  });

  it("removes exception messages, which can quote manuscript text, but keeps type and stack trace", () => {
    const stacktrace = { frames: [{ filename: "/app/x.ts", function: "save", lineno: 1 }] };
    const event = makeEvent({
      exception: {
        values: [
          { type: "SyntaxError", value: "Unexpected token in She walked into the rain" },
          {
            type: "PrismaClientValidationError",
            value: 'Invalid invocation: { data: { content: "She walked into the rain" } }',
            stacktrace,
          },
        ],
      },
    });
    const result = beforeSend(event)!;
    expect(JSON.stringify(result)).not.toContain("She walked into the rain");
    expect(result.exception!.values).toEqual([
      { type: "SyntaxError", value: "[REDACTED]" },
      { type: "PrismaClientValidationError", value: "[REDACTED]", stacktrace },
    ]);
  });

  it("keeps the logger's diagnostic label on Error-path captures", () => {
    const event = makeEvent({ extra: { label: "verifyRefreshToken: unexpected error" } });
    expect(beforeSend(event)!.extra!.label).toBe("verifyRefreshToken: unexpected error");
  });

  it("redacts x-user-email and x-user-id headers", () => {
    const event = makeEvent({
      request: {
        url: "http://localhost",
        headers: { "x-user-email": "jane@example.com", "X-User-Id": "u1", accept: "*/*" },
      },
    });
    const headers = beforeSend(event)!.request!.headers!;
    expect(headers["x-user-email"]).toBe("[REDACTED]");
    expect(headers["X-User-Id"]).toBe("[REDACTED]");
    expect(headers.accept).toBe("*/*");
  });

  it("returns empty event unchanged", () => {
    const event = makeEvent({});
    const result = beforeSend(event)!;
    expect(result.event_id).toBe("test-event");
  });

  it("redacts email fields in contexts", () => {
    const event = makeEvent({
      contexts: { user: { email: "user@example.com", name: "Test" } } as ErrorEvent["contexts"],
    });
    const result = beforeSend(event)!;
    expect((result.contexts!.user as Record<string, unknown>).email).toBe("[REDACTED]");
    expect((result.contexts!.user as Record<string, unknown>).name).toBe("Test");
  });
});

describe("sentry-scrub on what the SDK sends", () => {
  type Transport = ReturnType<NonNullable<NonNullable<Parameters<typeof Sentry.init>[0]>["transport"]>>;
  const sent: unknown[] = [];

  beforeAll(() => {
    const transport: Transport = {
      send: async (envelope) => {
        sent.push(envelope);
        return {};
      },
      flush: async () => true,
    };
    Sentry.init({
      dsn: "https://key@o1.ingest.sentry.io/1",
      dataCollection,
      beforeSend,
      beforeSendSpan,
      beforeBreadcrumb,
      tracesSampleRate: 1,
      transport: () => transport,
    });
  });

  beforeEach(() => {
    sent.length = 0;
  });

  afterAll(async () => {
    await Sentry.close();
  });

  async function flushed(): Promise<string> {
    await Sentry.flush(2000);
    return JSON.stringify(sent);
  }

  // Built at run time: the SDK attaches source lines around each frame, this file's included.
  const manuscript = ["MANU", "SCRIPT"].join("");
  // Each line but the first parses as a stack frame, the third with a line number.
  const message = [
    "Could not save:",
    `She looked at the ${manuscript} rain`,
    `at half past ${manuscript} 10:30:00`,
    `    at ${manuscript} dawn she left`,
  ].join("\n");

  function saveScene(): never {
    throw new Error("save failed", { cause: new Error(message) });
  }

  it("sends an error's own frames but none parsed from its message", async () => {
    try {
      saveScene();
    } catch (err) {
      Sentry.captureException(err);
      Sentry.captureException((err as Error).cause);
    }
    const payload = await flushed();
    expect(payload.match(/"function":"saveScene"/g)).toHaveLength(3);
    expect(payload).not.toContain(manuscript);
  });

  it("sends no message text from an error in metadata", async () => {
    Sentry.captureMessage("save failed", { extra: { meta: { error: new Error(message) } } });
    const payload = await flushed();
    expect(payload).toContain('"name":"Error"');
    expect(payload).not.toContain(manuscript);
  });

  it("sends no message text in a failed span's status", async () => {
    getTracer().startActiveSpan("tool.save", (span) => {
      span.setStatus({ code: 2, message });
      span.end();
    });
    const payload = await flushed();
    expect(payload).toContain("tool.save");
    expect(payload).not.toContain(manuscript);
  });

  it("sends no calendar feed token from a request error Next reports", async () => {
    const token = ["SECRET", "feed-token"].join("-");
    const path = `/api/calendar/opportunities/${token}.ics`;
    Sentry.captureRequestError(
      new Error("boom"),
      { path, method: "GET", headers: {} },
      { routerKind: "App Router", routePath: "/api/calendar/opportunities/[token]", routeType: "route" },
    );
    const payload = await flushed();
    expect(payload).toContain('"request_path":"/api/calendar/opportunities/[REDACTED]"');
    expect(payload).not.toContain(token);
  });

  it("scrubs spans in every Sentry.init config", async () => {
    const { readFileSync } = await import("node:fs");
    for (const f of ["sentry.server.config.ts", "sentry.edge.config.ts", "sentry.client.config.ts"]) {
      expect(readFileSync(f, "utf8"), f).toMatch(/^\s*beforeSendSpan,\s*$/m);
    }
  });
});

describe("sentry-scrub beforeBreadcrumb", () => {
  it("drops console breadcrumbs", () => {
    expect(beforeBreadcrumb({ category: "console", message: "body" })).toBeNull();
  });

  it("keeps other breadcrumbs", () => {
    const crumb = { category: "navigation", data: { to: "/" } };
    expect(beforeBreadcrumb(crumb)).toBe(crumb);
  });

  it("is passed to every Sentry.init config", async () => {
    const { readFileSync } = await import("node:fs");
    for (const f of ["sentry.server.config.ts", "sentry.edge.config.ts", "sentry.client.config.ts"]) {
      expect(readFileSync(f, "utf8"), f).toMatch(/^\s*beforeBreadcrumb,\s*$/m);
    }
  });
});

describe("sentry-scrub beforeSend MCP protocol-version negotiation", () => {
  // Generated by the installed SDK rather than hand-typed, so an SDK release
  // that rewords the message fails these tests instead of silently reopening #1291.
  let mismatch: string;
  let responseMessage: string;

  beforeAll(async () => {
    const transport = new WebStandardStreamableHTTPServerTransport(mcpTransportOptions);
    const errors: Error[] = [];
    transport.onerror = (e) => errors.push(e);
    const server = new McpServer({ name: "sentry-scrub-test", version: "1.0.0" });
    await server.connect(transport);
    const response = await transport.handleRequest(
      new Request("http://localhost/api/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          "Mcp-Protocol-Version": "1999-01-01",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      }),
    );
    await server.close();
    expect(response.status).toBe(400);
    expect(errors).toHaveLength(1);
    mismatch = errors[0].message;
    responseMessage = ((await response.json()) as { error: { message: string } }).error.message;
  });

  it("drops the SDK's unsupported-protocol-version exception", () => {
    const event = makeEvent({ exception: { values: [{ type: "Error", value: mismatch }] } });
    expect(beforeSend(event)).toBeNull();
  });

  it("drops the unsupported-protocol-version message event", () => {
    expect(beforeSend(makeEvent({ message: mismatch }))).toBeNull();
  });

  it("drops the SDK's JSON-RPC error response message", () => {
    const event = makeEvent({ exception: { values: [{ type: "Error", value: responseMessage }] } });
    expect(beforeSend(event)).toBeNull();
  });

  it("drops the mismatch when it is not the first exception value", () => {
    const event = makeEvent({
      exception: {
        values: [
          { type: "Error", value: "some wrapping error" },
          { type: "Error", value: mismatch },
        ],
      },
    });
    expect(beforeSend(event)).toBeNull();
  });

  it("keeps other MCP transport errors", () => {
    const event = makeEvent({
      exception: { values: [{ type: "Error", value: "Invalid Host header: evil.com" }] },
    });
    expect(beforeSend(event)).toBe(event);
  });
});

// Sentry v11 collects bodies, cookies, user info, DB queries and GenAI I/O by
// default when `dataCollection` is unset. Request bodies carry manuscript text,
// so the restrictive v10 (`sendDefaultPii: false`) baseline must stay pinned.
describe("sentry-scrub dataCollection", () => {
  it("keeps the restrictive v10 baseline", () => {
    expect(dataCollection.userInfo).toBe(false);
    expect(dataCollection.cookies).toBe(false);
    expect(dataCollection.httpBodies).toEqual([]);
    expect(dataCollection.databaseQueryData).toBe(false);
    expect(dataCollection.queues).toBe(false);
    expect(dataCollection.genAI).toEqual({ inputs: false, outputs: false });
    expect(dataCollection.graphQL).toEqual({ document: false, variables: false });
  });

  it("is passed to every Sentry.init config", async () => {
    const { readFileSync } = await import("node:fs");
    for (const f of ["sentry.server.config.ts", "sentry.edge.config.ts", "sentry.client.config.ts"]) {
      const src = readFileSync(f, "utf8");
      expect(src, f).toMatch(/^\s*dataCollection,\s*$/m);
      expect(src, f).not.toMatch(/^\s*sendDefaultPii\s*:/m);
    }
  });
});
