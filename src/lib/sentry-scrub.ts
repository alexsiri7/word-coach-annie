import { getClient, type Breadcrumb, type ErrorEvent } from "@sentry/nextjs";
import { maskEmails, redact } from "./redact";

type SentryOptions = NonNullable<Parameters<typeof import("@sentry/nextjs").init>[0]>;

const PII_HEADER_DENY = ["forwarded", "-ip", "remote-", "via", "-user"];

/**
 * Sentry v11 replaced `sendDefaultPii` with `dataCollection`, and leaving it
 * unset now collects cookies, full request/response bodies, user info, DB
 * query data and GenAI inputs/outputs by default. Request bodies here carry
 * manuscript text (user PII), and `beforeSend` does not scrub `request.data`,
 * so pin the v10 `sendDefaultPii: false` baseline explicitly (values taken
 * from the v10 -> v11 migration guide).
 */
export const dataCollection = {
    userInfo: false,
    cookies: false,
    httpHeaders: {
        request: { deny: PII_HEADER_DENY },
        response: { deny: PII_HEADER_DENY },
    },
    httpBodies: [],
    urlQueryParams: { deny: PII_HEADER_DENY },
    genAI: { inputs: false, outputs: false },
    databaseQueryData: false,
    queues: false,
    graphQL: { document: false, variables: false },
} satisfies SentryOptions["dataCollection"];

const SENSITIVE_HEADER = /^(authorization|cookie|x-user-email|x-user-id)$/i;

/** The path segment after this prefix is the calendar feed's only credential. */
const CALENDAR_FEED_TOKEN = /(\/api\/calendar\/opportunities\/)[^/?#\s"'\\]+/gi;

function maskFeedToken(text: string): string {
    return text.replace(CALENDAR_FEED_TOKEN, "$1[REDACTED]");
}

function maskFeedTokenIn(node: unknown): unknown {
    if (typeof node === "string") return maskFeedToken(node);
    if (Array.isArray(node)) return node.map(maskFeedTokenIn);
    if (typeof node !== "object" || node === null) return node;
    return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, maskFeedTokenIn(v)]));
}

/**
 * The MCP SDK answers a client whose `Mcp-Protocol-Version` it doesn't support
 * with a 400 carrying this message. That is spec-defined version negotiation
 * (the client retries with a version from the supported list), not a server
 * fault, so it must not open Sentry issues.
 */
const MCP_PROTOCOL_VERSION_MISMATCH = "Bad Request: Unsupported protocol version:";

function isMcpProtocolVersionMismatch(event: ErrorEvent): boolean {
    const messages = [event.message, ...(event.exception?.values ?? []).map((v) => v.value)];
    return messages.some((m) => m?.startsWith(MCP_PROTOCOL_VERSION_MISMATCH));
}

type Span = Parameters<NonNullable<SentryOptions["beforeSendSpan"]>>[0];
type ExceptionValue = NonNullable<NonNullable<ErrorEvent["exception"]>["values"]>[number];
type StackFrame = NonNullable<NonNullable<ExceptionValue["stacktrace"]>["frames"]>[number];

// Filenames are not compared: SDK integrations rewrite them before `beforeSend` runs.
function isSameFrame(a: StackFrame, b: StackFrame): boolean {
    return a.function === b.function && a.lineno === b.lineno && a.colno === b.colno;
}

/**
 * V8 puts the message at the top of `error.stack`, and Sentry parses every line
 * of it, so message lines such as "She looked at the rain" become frames. Frames
 * are ordered oldest call first, which puts those ones last. Parsing the message
 * again with the same parser tells how many there are.
 */
function dropFramesParsedFromMessage(ex: ExceptionValue): void {
    const frames = ex.stacktrace?.frames;
    const parse = getClient()?.getOptions().stackParser;
    if (!frames || !parse) return;
    for (const line of `${ex.type}: ${ex.value}`.split("\n")) {
        const [parsed] = parse(line);
        const last = frames.at(-1);
        if (parsed && last && isSameFrame(parsed, last)) frames.pop();
    }
}

export function beforeSend(event: ErrorEvent): ErrorEvent | null {
    if (isMcpProtocolVersionMismatch(event)) return null;
    if (event.request?.url) event.request.url = maskFeedToken(event.request.url);
    if (event.request?.cookies) {
        (event.request as Record<string, unknown>).cookies = "[REDACTED]";
    }
    if (event.request?.headers) {
        for (const k of Object.keys(event.request.headers)) {
            if (SENSITIVE_HEADER.test(k)) {
                event.request.headers[k] = "[REDACTED]";
            }
        }
    }
    if (event.message) event.message = maskEmails(event.message);
    // Error messages can quote manuscript text (a Prisma validation error prints the data being saved).
    for (const ex of event.exception?.values ?? []) {
        dropFramesParsedFromMessage(ex);
        if (ex.value) ex.value = "[REDACTED]";
    }
    if (event.extra) event.extra = redact(event.extra);
    // `captureRequestError` puts the raw request path in `contexts.nextjs.request_path`.
    if (event.contexts) event.contexts = maskFeedTokenIn(redact(event.contexts)) as ErrorEvent["contexts"];
    return event;
}

// `beforeSend` never sees spans. Tool, agent and Next.js spans take their status
// message from the error that failed them, and every sampled request's span
// carries its URL, not only requests that fail.
export function beforeSendSpan(span: Span): Span {
    for (const [key, value] of Object.entries(span.attributes ?? {})) {
        if (typeof value === "string") span.attributes[key] = maskFeedToken(value);
    }
    if (span.attributes?.["sentry.status.message"]) {
        span.attributes["sentry.status.message"] = "[REDACTED]";
    }
    return span;
}

// Console breadcrumbs replay whatever was logged, including response bodies.
export function beforeBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb | null {
    return breadcrumb.category === "console" ? null : breadcrumb;
}
