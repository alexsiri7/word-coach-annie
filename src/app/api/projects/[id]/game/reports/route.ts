import { NextRequest, NextResponse, after } from "next/server";
import { getCurrentUserId, validateCsrfHeader, verifyProjectAccess } from "@/lib/api-auth";
import { GameObjectsController } from "@/lib/controllers/game-objects";
import { GameReportsController } from "@/lib/controllers/game-reports";
import { MAX_IMAGE_BYTES } from "@/lib/location-images/process";
import { locationImageErrorResponse } from "@/app/api/location-images/access";
import { fireReportTask } from "@/lib/report-task";
import {
    GameReportContextSchema,
    GameReportStatusSchema,
    GameReportTextSchema,
    MAX_REPORT_CONTEXT_BYTES,
} from "@/schemas/game-reports";

type Params = { params: Promise<{ id: string }> };

const badRequest = (error: string) => NextResponse.json({ error }, { status: 400 });

/**
 * A report from Punland's dev site (#2005), as multipart/form-data: `text` (what the player wrote),
 * `context` (a JSON object: room, act, the chat open, a save) and `file`, an optional screenshot.
 * The dev site sends it with its game-dev token. Once it is saved, the report task starts
 * (fireReportTask, when its API trigger is configured).
 */
export async function POST(request: NextRequest, { params }: Params) {
    // A game-dev token is a bearer credential a cross-site form cannot send; anyone else needs CSRF.
    if (request.headers.get("x-token-scope") !== "game-dev") {
        const csrfError = validateCsrfHeader(request);
        if (csrfError) return csrfError;
    }
    try {
        const { id: projectId } = await params;
        const access = await verifyProjectAccess(projectId, getCurrentUserId(request));
        if (!access.authorized) return access.response;
        await GameObjectsController.assertGameProject(projectId, "Reports");

        const form = await request.formData().catch(() => null);
        if (!form) return badRequest("Send the report as multipart/form-data");
        const text = GameReportTextSchema.safeParse(form.get("text") ?? "");
        if (!text.success) return badRequest(text.error.issues[0]?.message ?? "Invalid text");

        const rawContext = form.get("context") ?? "{}";
        if (typeof rawContext !== "string") return badRequest("context must be a JSON object");
        if (Buffer.byteLength(rawContext) > MAX_REPORT_CONTEXT_BYTES) return badRequest("context is larger than 512 KB");
        let json: unknown;
        try {
            json = JSON.parse(rawContext);
        } catch {
            return badRequest("context must be a JSON object");
        }
        const context = GameReportContextSchema.safeParse(json);
        if (!context.success) return badRequest("context must be a JSON object");

        const file = form.get("file");
        if (file !== null && !(file instanceof File)) return badRequest("Attach the screenshot as file");
        if (file && file.size > MAX_IMAGE_BYTES) return NextResponse.json({ error: "Image is larger than 20 MB" }, { status: 413 });

        const report = await GameReportsController.create(projectId, {
            text: text.data,
            context: context.data,
            screenshot: file ? Buffer.from(await file.arrayBuffer()) : null,
        });
        // Starts the report task now, after the answer, so the dev site isn't kept waiting.
        after(() => fireReportTask(report));
        return NextResponse.json({ report }, { status: 201 });
    } catch (error) {
        return locationImageErrorResponse("POST /api/projects/[id]/game/reports", error);
    }
}

/** The game's reports, newest first; `?status=open` or `done` keeps only those. */
export async function GET(request: NextRequest, { params }: Params) {
    try {
        const { id: projectId } = await params;
        const access = await verifyProjectAccess(projectId, getCurrentUserId(request));
        if (!access.authorized) return access.response;
        const status = request.nextUrl.searchParams.get("status");
        const parsed = status === null ? undefined : GameReportStatusSchema.safeParse(status);
        if (parsed && !parsed.success) return badRequest('status must be "open" or "done"');
        const reports = await GameReportsController.list(projectId, { status: parsed?.data, limit: 200 });
        return NextResponse.json({ reports });
    } catch (error) {
        return locationImageErrorResponse("GET /api/projects/[id]/game/reports", error);
    }
}
