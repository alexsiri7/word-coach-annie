import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { prisma } from "@/lib/db";
import {
    DEFAULT_PUNLAND_API_URL,
    PlaytestLogsNotConfiguredError,
    getPlaytestLog,
    getPuzzleReport,
    listPlaytestSessions,
    validatePlaytestSessionId,
} from "@/lib/game/playtest-logs";

const SECRET_TOKEN = "super-secret-dev-log-token-12345";

function mockResponse(opts: {
    ok?: boolean;
    status?: number;
    json?: unknown;
    text?: string;
    jsonThrows?: boolean;
}): Response {
    const status = opts.status ?? (opts.ok === false ? 500 : 200);
    const ok = opts.ok ?? (status >= 200 && status < 300);
    return {
        ok,
        status,
        json: async () => {
            if (opts.jsonThrows) throw new SyntaxError("Unexpected token");
            return opts.json;
        },
        text: async () => opts.text ?? "",
    } as unknown as Response;
}

async function connectMcp(userId: string | null) {
    const { createServer } = await import("@/mcp/index");
    const server = createServer({ userId, allowDestructive: false });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "playtest-logs-test", version: "1.0.0" });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    return client;
}

function textOf(result: Awaited<ReturnType<Client["callTool"]>>): string {
    const [first] = result.content as Array<{ text: string }>;
    return first.text;
}

describe("Punland playtest log helper", () => {
    const origToken = process.env.PUNLAND_DEV_LOG_TOKEN;
    const origApiUrl = process.env.PUNLAND_API_URL;

    beforeEach(() => {
        delete process.env.PUNLAND_DEV_LOG_TOKEN;
        delete process.env.PUNLAND_API_URL;
    });

    afterEach(() => {
        if (origToken === undefined) delete process.env.PUNLAND_DEV_LOG_TOKEN;
        else process.env.PUNLAND_DEV_LOG_TOKEN = origToken;
        if (origApiUrl === undefined) delete process.env.PUNLAND_API_URL;
        else process.env.PUNLAND_API_URL = origApiUrl;
        vi.unstubAllGlobals();
    });

    describe("fail-closed configuration", () => {
        it("fails closed when PUNLAND_DEV_LOG_TOKEN is unset without calling fetch", async () => {
            const fetcher = vi.fn();
            await expect(listPlaytestSessions({}, fetcher)).rejects.toThrow(PlaytestLogsNotConfiguredError);
            await expect(getPlaytestLog({}, fetcher)).rejects.toThrow(/PUNLAND_DEV_LOG_TOKEN/);
            await expect(getPuzzleReport({}, fetcher)).rejects.toThrow(/PUNLAND_DEV_LOG_TOKEN/);
            expect(fetcher).not.toHaveBeenCalled();
        });

        it("fails closed when PUNLAND_DEV_LOG_TOKEN is blank whitespace", async () => {
            process.env.PUNLAND_DEV_LOG_TOKEN = "   ";
            const fetcher = vi.fn();
            await expect(listPlaytestSessions({}, fetcher)).rejects.toThrow(PlaytestLogsNotConfiguredError);
            expect(fetcher).not.toHaveBeenCalled();
        });

        it("rejects non-http(s) PUNLAND_API_URL", async () => {
            process.env.PUNLAND_DEV_LOG_TOKEN = SECRET_TOKEN;
            process.env.PUNLAND_API_URL = "file:///etc/passwd";
            const fetcher = vi.fn();
            await expect(listPlaytestSessions({}, fetcher)).rejects.toThrow(/PUNLAND_API_URL/);
            expect(fetcher).not.toHaveBeenCalled();
        });
    });

    describe("session id validation", () => {
        it.each([
            "../secret",
            "../../etc/passwd",
            "..",
            ".",
            "abc/def",
            "abc?foo=bar",
            "abc#frag",
            "with space",
            "",
            "a".repeat(65),
        ])("rejects invalid session id %j", async (badSession) => {
            process.env.PUNLAND_DEV_LOG_TOKEN = SECRET_TOKEN;
            const fetcher = vi.fn();
            expect(() => validatePlaytestSessionId(badSession)).toThrow(/Invalid session id/);
            await expect(getPlaytestLog({ session: badSession }, fetcher)).rejects.toThrow(/Invalid session id/);
            expect(fetcher).not.toHaveBeenCalled();
        });

        it.each(["latest", "sess_2026-12-14.01", "A-Z_0.9", "a".repeat(64)])("accepts valid session id %j", (good) => {
            expect(validatePlaytestSessionId(good)).toBe(good);
        });
    });

    describe("requests, headers, query params, and response formats", () => {
        beforeEach(() => {
            process.env.PUNLAND_DEV_LOG_TOKEN = SECRET_TOKEN;
        });

        it("listPlaytestSessions sends Bearer auth, default limit=20, and optional game filter", async () => {
            const payload = { sessions: [{ id: "sess-1", game: "band-quest" }] };
            const fetcher = vi.fn(async () => mockResponse({ json: payload }));

            const result = await listPlaytestSessions({ limit: 15, game: "band-quest" }, fetcher);
            expect(result).toEqual(payload);

            expect(fetcher).toHaveBeenCalledTimes(1);
            const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
            expect(url).toBe(`${DEFAULT_PUNLAND_API_URL}/dev/sessions?limit=15&game=band-quest`);
            expect(init.method).toBe("GET");
            expect(init.headers).toMatchObject({ Authorization: `Bearer ${SECRET_TOKEN}` });
            expect(init.signal).toBeInstanceOf(AbortSignal);
        });

        it("listPlaytestSessions uses custom PUNLAND_API_URL and strips trailing slash", async () => {
            process.env.PUNLAND_API_URL = "https://api.punland.example///";
            const fetcher = vi.fn(async () => mockResponse({ json: { sessions: [] } }));

            await listPlaytestSessions({}, fetcher);
            const [url] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
            expect(url).toBe("https://api.punland.example/dev/sessions?limit=20");
        });

        it("getPlaytestLog defaults to session=latest and format=markdown", async () => {
            const md = "# Playtest Log\n\n- Entered pub";
            const fetcher = vi.fn(async () => mockResponse({ text: md }));

            const result = await getPlaytestLog({}, fetcher);
            expect(result).toBe(md);

            const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
            expect(url).toBe(`${DEFAULT_PUNLAND_API_URL}/dev/sessions/latest?format=markdown`);
            expect(init.headers).toMatchObject({ Authorization: `Bearer ${SECRET_TOKEN}` });
        });

        it("getPlaytestLog supports explicit session, format=json, and game filter", async () => {
            const payload = { session: "sess-42", game: "band-quest", events: [{ type: "enter", room: "pub" }] };
            const fetcher = vi.fn(async () => mockResponse({ json: payload }));

            const result = await getPlaytestLog({ session: "sess-42", format: "json", game: "band-quest" }, fetcher);
            expect(result).toEqual(payload);

            const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
            expect(url).toBe(`${DEFAULT_PUNLAND_API_URL}/dev/sessions/sess-42?format=json&game=band-quest`);
            expect(init.headers).toMatchObject({ Authorization: `Bearer ${SECRET_TOKEN}` });
        });

        it("getPuzzleReport defaults to site=dev, days=30, format=markdown", async () => {
            const md = "# Puzzle Quality Report\n\n| Goal | Friction |";
            const fetcher = vi.fn(async () => mockResponse({ text: md }));

            const result = await getPuzzleReport({}, fetcher);
            expect(result).toBe(md);

            const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
            expect(url).toBe(`${DEFAULT_PUNLAND_API_URL}/dev/report?site=dev&days=30&format=markdown`);
            expect(init.headers).toMatchObject({ Authorization: `Bearer ${SECRET_TOKEN}` });
        });

        it("getPuzzleReport supports site=prod, custom days, and format=json", async () => {
            const report = { site: "prod", days: 90, goals: [{ id: "form-band", friction: 0.42 }] };
            const fetcher = vi.fn(async () => mockResponse({ json: report }));

            const result = await getPuzzleReport({ site: "prod", days: 90, format: "json" }, fetcher);
            expect(result).toEqual(report);

            const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
            expect(url).toBe(`${DEFAULT_PUNLAND_API_URL}/dev/report?site=prod&days=90&format=json`);
            expect(init.headers).toMatchObject({ Authorization: `Bearer ${SECRET_TOKEN}` });
        });
    });

    describe("error handling without token leakage", () => {
        beforeEach(() => {
            process.env.PUNLAND_DEV_LOG_TOKEN = SECRET_TOKEN;
        });

        it("returns a clean message on 404", async () => {
            const fetcher = vi.fn(async () => mockResponse({ status: 404, text: `missing ${SECRET_TOKEN}` }));
            await expect(getPlaytestLog({ session: "latest" }, fetcher)).rejects.toThrow("no dev playtest session found");
        });

        it("returns a clean message on 401/403 without leaking the token", async () => {
            const fetcher = vi.fn(async () => mockResponse({ status: 401, text: `bad token ${SECRET_TOKEN}` }));
            try {
                await listPlaytestSessions({}, fetcher);
                expect.unreachable();
            } catch (err) {
                const msg = (err as Error).message;
                expect(msg).toContain("HTTP 401");
                expect(msg).not.toContain(SECRET_TOKEN);
            }
        });

        it("returns a clean message on 502/500 without leaking raw body or token", async () => {
            const fetcher = vi.fn(async () => mockResponse({ status: 502, text: `upstream secret ${SECRET_TOKEN}` }));
            try {
                await getPuzzleReport({}, fetcher);
                expect.unreachable();
            } catch (err) {
                const msg = (err as Error).message;
                expect(msg).toContain("HTTP 502");
                expect(msg).not.toContain(SECRET_TOKEN);
                expect(msg).not.toContain("upstream secret");
            }
        });

        it("handles request timeouts cleanly", async () => {
            const timeoutErr = new DOMException("The operation was aborted due to timeout", "TimeoutError");
            const fetcher = vi.fn(async () => {
                throw timeoutErr;
            });
            await expect(getPlaytestLog({}, fetcher)).rejects.toThrow("Punland API request timed out");
        });

        it("handles network failures cleanly without leaking token", async () => {
            const fetcher = vi.fn(async () => {
                throw new TypeError(`fetch failed with ${SECRET_TOKEN}`);
            });
            try {
                await listPlaytestSessions({}, fetcher);
                expect.unreachable();
            } catch (err) {
                const msg = (err as Error).message;
                expect(msg).toBe("Could not reach Punland API");
                expect(msg).not.toContain(SECRET_TOKEN);
            }
        });

        it("handles invalid JSON from upstream cleanly", async () => {
            const fetcher = vi.fn(async () => mockResponse({ status: 200, jsonThrows: true }));
            await expect(listPlaytestSessions({}, fetcher)).rejects.toThrow("Punland API returned invalid JSON");
        });
    });
});

describe("Punland playtest log MCP tools", () => {
    const origToken = process.env.PUNLAND_DEV_LOG_TOKEN;
    const origApiUrl = process.env.PUNLAND_API_URL;
    let gameProjectId: string;
    let novelProjectId: string;

    beforeEach(async () => {
        delete process.env.PUNLAND_DEV_LOG_TOKEN;
        delete process.env.PUNLAND_API_URL;
        await prisma.user.create({ data: { id: "owner-a", email: "a@test.com", googleId: "g-a" } });
        await prisma.user.create({ data: { id: "owner-b", email: "b@test.com", googleId: "g-b" } });
        const gameProject = await prisma.project.create({
            data: { title: "Band Quest", userId: "owner-a", projectType: "GAME" },
        });
        const novelProject = await prisma.project.create({
            data: { title: "My Novel", userId: "owner-a", projectType: "NOVEL" },
        });
        gameProjectId = gameProject.id;
        novelProjectId = novelProject.id;
    });

    afterEach(() => {
        if (origToken === undefined) delete process.env.PUNLAND_DEV_LOG_TOKEN;
        else process.env.PUNLAND_DEV_LOG_TOKEN = origToken;
        if (origApiUrl === undefined) delete process.env.PUNLAND_API_URL;
        else process.env.PUNLAND_API_URL = origApiUrl;
        vi.unstubAllGlobals();
    });

    it("denies access to another user's GAME project before calling upstream", async () => {
        process.env.PUNLAND_DEV_LOG_TOKEN = SECRET_TOKEN;
        const mockFetch = vi.fn();
        vi.stubGlobal("fetch", mockFetch);

        const client = await connectMcp("owner-b");
        for (const name of ["list_playtest_sessions", "get_playtest_log", "get_puzzle_report"] as const) {
            const res = await client.callTool({ name, arguments: { projectId: gameProjectId } });
            expect(res.isError, name).toBe(true);
            expect(textOf(res)).toContain("access denied");
        }
        expect(mockFetch).not.toHaveBeenCalled();
        await client.close();
    });

    it("rejects non-GAME projects before calling upstream", async () => {
        process.env.PUNLAND_DEV_LOG_TOKEN = SECRET_TOKEN;
        const mockFetch = vi.fn();
        vi.stubGlobal("fetch", mockFetch);

        const client = await connectMcp("owner-a");
        for (const name of ["list_playtest_sessions", "get_playtest_log", "get_puzzle_report"] as const) {
            const res = await client.callTool({ name, arguments: { projectId: novelProjectId } });
            expect(res.isError, name).toBe(true);
            expect(textOf(res)).toContain("game projects");
        }
        expect(mockFetch).not.toHaveBeenCalled();
        await client.close();
    });

    it("fails closed when PUNLAND_DEV_LOG_TOKEN is unset", async () => {
        const mockFetch = vi.fn();
        vi.stubGlobal("fetch", mockFetch);

        const client = await connectMcp("owner-a");
        const res = await client.callTool({
            name: "list_playtest_sessions",
            arguments: { projectId: gameProjectId },
        });
        expect(res.isError).toBe(true);
        expect(textOf(res)).toContain("PUNLAND_DEV_LOG_TOKEN");
        expect(mockFetch).not.toHaveBeenCalled();
        await client.close();
    });

    it("rejects path traversal session ids at MCP schema validation", async () => {
        process.env.PUNLAND_DEV_LOG_TOKEN = SECRET_TOKEN;
        const mockFetch = vi.fn();
        vi.stubGlobal("fetch", mockFetch);

        const client = await connectMcp("owner-a");
        for (const bad of ["../secret", "..", "."]) {
            const res = await client.callTool({
                name: "get_playtest_log",
                arguments: { projectId: gameProjectId, session: bad },
            });
            expect(res.isError, bad).toBe(true);
            expect(textOf(res)).toContain("Invalid session id");
        }
        expect(mockFetch).not.toHaveBeenCalled();
        await client.close();
    });

    it("executes all three tools end-to-end with mocked fetch and returns markdown/JSON cleanly", async () => {
        process.env.PUNLAND_DEV_LOG_TOKEN = SECRET_TOKEN;
        const mockFetch = vi.fn(async (input: string | URL, _init?: RequestInit) => {
            const url = String(input);
            if (url.includes("/dev/sessions?")) {
                return mockResponse({ json: { sessions: [{ id: "s1", game: "band-quest" }] } });
            }
            if (url.includes("/dev/sessions/latest?format=markdown")) {
                return mockResponse({ text: "# Session latest\n- Look at stage" });
            }
            if (url.includes("/dev/sessions/s1?format=json")) {
                return mockResponse({ json: { session: "s1", game: "band-quest", events: [] } });
            }
            if (url.includes("/dev/report?site=dev&days=30&format=markdown")) {
                return mockResponse({ text: "# Report (dev, 30d)" });
            }
            if (url.includes("/dev/report?site=prod&days=7&format=json")) {
                return mockResponse({ json: { site: "prod", days: 7, goals: [] } });
            }
            return mockResponse({ status: 404 });
        });
        vi.stubGlobal("fetch", mockFetch);

        const client = await connectMcp("owner-a");

        const sessionsRes = await client.callTool({
            name: "list_playtest_sessions",
            arguments: { projectId: gameProjectId, limit: 10, game: "band-quest" },
        });
        expect(sessionsRes.isError).toBeFalsy();
        expect(JSON.parse(textOf(sessionsRes))).toEqual({ sessions: [{ id: "s1", game: "band-quest" }] });

        const logMdRes = await client.callTool({
            name: "get_playtest_log",
            arguments: { projectId: gameProjectId },
        });
        expect(logMdRes.isError).toBeFalsy();
        expect(textOf(logMdRes)).toBe("# Session latest\n- Look at stage");

        const logJsonRes = await client.callTool({
            name: "get_playtest_log",
            arguments: { projectId: gameProjectId, session: "s1", format: "json" },
        });
        expect(logJsonRes.isError).toBeFalsy();
        expect(JSON.parse(textOf(logJsonRes))).toEqual({ session: "s1", game: "band-quest", events: [] });

        const reportMdRes = await client.callTool({
            name: "get_puzzle_report",
            arguments: { projectId: gameProjectId },
        });
        expect(reportMdRes.isError).toBeFalsy();
        expect(textOf(reportMdRes)).toBe("# Report (dev, 30d)");

        const reportJsonRes = await client.callTool({
            name: "get_puzzle_report",
            arguments: { projectId: gameProjectId, site: "prod", days: 7, format: "json" },
        });
        expect(reportJsonRes.isError).toBeFalsy();
        expect(JSON.parse(textOf(reportJsonRes))).toEqual({ site: "prod", days: 7, goals: [] });

        const missingRes = await client.callTool({
            name: "get_playtest_log",
            arguments: { projectId: gameProjectId, session: "does-not-exist" },
        });
        expect(missingRes.isError).toBe(true);
        expect(textOf(missingRes)).toContain("no dev playtest session found");
        expect(textOf(missingRes)).not.toContain(SECRET_TOKEN);

        for (const call of mockFetch.mock.calls) {
            const init = call[1] as RequestInit;
            expect(init.headers).toMatchObject({ Authorization: `Bearer ${SECRET_TOKEN}` });
        }

        await client.close();
    });
});
