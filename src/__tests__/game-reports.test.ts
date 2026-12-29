// Reports from the dev site (openspec/specs/game-export, "Reports from the dev site", #2005):
// Punland's dev site sends what a playtester reports, with a screenshot and where they were; Annie
// lists them on its Reports screen and over MCP, where an agent marks each done with a note.
import { describe, it, expect, vi, afterEach } from "vitest";

// after() needs a request scope; here it runs the callback at once, so a test can see what it did.
const afterCalls = vi.hoisted(() => [] as Promise<unknown>[]);
vi.mock("next/server", async (importOriginal) => {
    const actual = await importOriginal<typeof import("next/server")>();
    return { ...actual, after: (fn: () => unknown) => void afterCalls.push(Promise.resolve(fn())) };
});

vi.mock("@/lib/api-auth", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/lib/api-auth")>();
    return { ...actual, getCurrentUserId: vi.fn(() => null as string | null) };
});
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
vi.mock("@/lib/storage/object-storage", async (importOriginal) =>
    (await import("./game-acceptance")).fakeStorage(await importOriginal()));

import sharp from "sharp";
import { NextRequest } from "next/server";
import { GET as list, POST } from "@/app/api/projects/[id]/game/reports/route";
import { GET as getOne, PATCH } from "@/app/api/game-reports/[id]/route";
import { DELETE as deleteProject } from "@/app/api/projects/[id]/route";
import { removeObjects } from "@/lib/storage/object-storage";
import { testPrisma } from "./setup";
import { connectGame, seededGame } from "./game-acceptance";
import { fireReportTask, reportTaskText } from "@/lib/report-task";

const png = () => sharp({ create: { width: 64, height: 32, channels: 3, background: "#336699" } }).png().toBuffer();

async function send(projectId: string, fields: { text?: string; context?: string; file?: Buffer }, headers: Record<string, string> = { "x-token-scope": "game-dev" }) {
    const form = new FormData();
    if (fields.text !== undefined) form.set("text", fields.text);
    if (fields.context !== undefined) form.set("context", fields.context);
    if (fields.file) form.set("file", new Blob([new Uint8Array(fields.file)], { type: "image/png" }), "screenshot.png");
    const req = new NextRequest(`http://localhost/api/projects/${projectId}/game/reports`, { method: "POST", body: form, headers });
    const res = await POST(req, { params: Promise.resolve({ id: projectId }) });
    return { status: res.status, body: await res.json() };
}

const context = { room: "pub", act: "act-2", chat: { character: "bartender", lines: [{ by: "player", text: "Hi" }, { by: "bartender", text: "What?" }] }, save: { v: 1 } };

describe("POST /api/projects/[id]/game/reports", () => {
    it("keeps a report with its screenshot and context, lists it open, and an agent marks it done over MCP", async () => {
        const { game, projectId } = await seededGame();
        const sent = await send(projectId, { text: "  The bartender forgot my name  ", context: JSON.stringify(context), file: await png() });
        expect(sent.status).toBe(201);
        expect(sent.body.report).toMatchObject({ text: "The bartender forgot my name", status: "open", hasScreenshot: true, width: 64, height: 32 });
        expect(sent.body.report).not.toHaveProperty("storagePath");
        const id = sent.body.report.id as string;

        const listed = await list(new NextRequest(`http://localhost/api/projects/${projectId}/game/reports?status=open`), { params: Promise.resolve({ id: projectId }) });
        const reports = (await listed.json()).reports;
        expect(reports).toHaveLength(1);
        expect(reports[0]).toMatchObject({ id, where: "room pub, act act-2, talking to bartender" });
        expect(reports[0]).not.toHaveProperty("context");

        const open = await game.call<{ id: string }[]>("list_game_reports", { projectId, status: "open" });
        expect(open.map((r) => r.id)).toEqual([id]);
        const one = await game.call<{ context: unknown; screenshotUrl: string }>("get_game_report", { reportId: id });
        expect(one.context).toEqual(context);
        expect(one.screenshotUrl).toMatch(/^https:\/\/storage\.test\/signed\//);

        const done = await game.call<{ status: string; note: string }>("update_game_report", { reportId: id, status: "done", note: "Fixed in PR 1" });
        expect(done).toMatchObject({ status: "done", note: "Fixed in PR 1" });
        expect(await game.call("list_game_reports", { projectId, status: "open" })).toEqual([]);
    });

    it("hands the agent the screenshot as an image", async () => {
        const { projectId } = await seededGame();
        const id = (await send(projectId, { text: "Look", file: await png() })).body.report.id as string;
        const { createServer } = await import("@/mcp/index");
        const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
        const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");
        const server = createServer({ userId: "game-author", allowDestructive: false });
        const [a, b] = InMemoryTransport.createLinkedPair();
        const client = new Client({ name: "t", version: "1" });
        await Promise.all([server.connect(b), client.connect(a)]);
        const result = (await client.callTool({ name: "get_game_report", arguments: { reportId: id } })) as { content: { type: string; mimeType?: string }[] };
        expect(result.content.map((c) => c.type)).toEqual(["text", "image"]);
        expect(result.content[1]!.mimeType).toBe("image/webp");
    });

    it("takes words without a screenshot, and refuses an empty report or a context that isn't an object", async () => {
        const { projectId } = await seededGame();
        expect((await send(projectId, { text: "No picture" })).body.report).toMatchObject({ hasScreenshot: false });
        expect((await send(projectId, { text: "   " })).status).toBe(400);
        expect((await send(projectId, { text: "x", context: "[1]" })).status).toBe(400);
        expect((await send(projectId, { text: "x", context: "{nope" })).status).toBe(400);
    });

    it("deletes the screenshot from storage with its project", async () => {
        const { projectId } = await seededGame();
        const { id } = (await send(projectId, { text: "Look", file: await png() })).body.report;
        const { storagePath } = await testPrisma.gameReport.findUniqueOrThrow({ where: { id } });
        const { title } = await testPrisma.project.update({ where: { id: projectId }, data: { archivedAt: new Date() } });

        const req = new NextRequest(`http://localhost/api/projects/${projectId}`, { method: "DELETE", body: JSON.stringify({ confirmTitle: title }) });
        expect((await deleteProject(req, { params: Promise.resolve({ id: projectId }) })).status).toBe(200);
        expect(vi.mocked(removeObjects).mock.calls.flatMap(([paths]) => paths)).toContain(storagePath);
    });

    it("asks a browser session for the CSRF header; the dev site's token needs none", async () => {
        const { projectId } = await seededGame();
        expect((await send(projectId, { text: "Hi" }, {})).status).toBe(403);
        expect((await send(projectId, { text: "Hi" }, { "x-csrf-protection": "1" })).status).toBe(201);
    });

    it("is for game projects only", async () => {
        const game = await connectGame();
        const { id } = await game.call<{ id: string }>("create_project", { title: "A novel" });
        expect((await send(id, { text: "Hi" })).status).toBe(400);
    });
});

describe("starting the report task when a report comes in", () => {
    const FIRE_URL = "https://api.anthropic.com/v1/claude_code/routines/trig_01Abc/fire";
    afterEach(() => {
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
        afterCalls.length = 0;
    });

    it("fires the task's API trigger with the report's id once the report is saved", async () => {
        vi.stubEnv("REPORT_TASK_FIRE_URL", FIRE_URL);
        vi.stubEnv("REPORT_TASK_FIRE_TOKEN", "sk-ant-oat01-test");
        const realFetch = globalThis.fetch;
        const fired = vi.fn(async (..._args: unknown[]) => new Response(JSON.stringify({ type: "routine_fire" }), { status: 200 }));
        vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
            String(input) === FIRE_URL ? fired(input, init) : realFetch(input, init));
        const { projectId } = await seededGame();
        const sent = await send(projectId, { text: "Stuck at the door" });
        expect(sent.status).toBe(201);
        await Promise.all(afterCalls);
        expect(fired).toHaveBeenCalledTimes(1);
        const [, init] = fired.mock.calls[0] as [string, RequestInit];
        expect(init.method).toBe("POST");
        expect((init.headers as Record<string, string>).Authorization).toBe("Bearer sk-ant-oat01-test");
        expect(JSON.parse(String(init.body))).toEqual({ text: reportTaskText({ id: sent.body.report.id, projectId }) });
        expect(reportTaskText({ id: "r1", projectId: "p1" })).toContain("r1");
    });

    it("does nothing without the trigger's URL and token, and never fails when the endpoint does", async () => {
        const fetchSpy = vi.fn(async () => new Response("{}", { status: 500 }));
        vi.stubGlobal("fetch", fetchSpy);
        expect(await fireReportTask({ id: "r1", projectId: "p1" })).toBe(false);
        expect(fetchSpy).not.toHaveBeenCalled();
        vi.stubEnv("REPORT_TASK_FIRE_URL", FIRE_URL);
        vi.stubEnv("REPORT_TASK_FIRE_TOKEN", "sk-ant-oat01-test");
        expect(await fireReportTask({ id: "r1", projectId: "p1" })).toBe(false);
        vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
        expect(await fireReportTask({ id: "r1", projectId: "p1" })).toBe(false);
    });
});

describe("/api/game-reports/[id]", () => {
    it("shows one report whole, and marks it done or open again with a note", async () => {
        const { projectId } = await seededGame();
        const id = (await send(projectId, { text: "Stuck", context: JSON.stringify(context) })).body.report.id as string;
        const got = await getOne(new NextRequest(`http://localhost/api/game-reports/${id}`), { params: Promise.resolve({ id }) });
        expect((await got.json()).report.context).toEqual(context);
        const patch = (body: unknown, headers: Record<string, string> = { "x-csrf-protection": "1" }) =>
            PATCH(new NextRequest(`http://localhost/api/game-reports/${id}`, { method: "PATCH", body: JSON.stringify(body), headers }), { params: Promise.resolve({ id }) });
        expect((await patch({ status: "done" }, {})).status).toBe(403);
        expect((await patch({ status: "maybe" })).status).toBe(400);
        const res = await patch({ status: "done", note: "Moved the stool" });
        expect((await res.json()).report).toMatchObject({ status: "done", note: "Moved the stool" });
    });
});
