import { NextRequest, NextResponse } from "next/server";
import { validateCsrfHeader } from "@/lib/api-auth";
import { GameReportsController } from "@/lib/controllers/game-reports";
import { GameReportUpdateSchema } from "@/schemas/game-reports";
import { locationImageErrorResponse } from "@/app/api/location-images/access";
import { verifyGameReportAccess } from "../access";

type Params = { params: Promise<{ id: string }> };

/** One report, with its full context (the save included). */
export async function GET(request: NextRequest, { params }: Params) {
    try {
        const { id } = await params;
        const denied = await verifyGameReportAccess(request, id);
        if (denied) return denied;
        return NextResponse.json({ report: await GameReportsController.get(id) });
    } catch (error) {
        return locationImageErrorResponse("GET /api/game-reports/[id]", error);
    }
}

/** Marks a report done or open again, and keeps a note of what was done about it. */
export async function PATCH(request: NextRequest, { params }: Params) {
    const csrfError = validateCsrfHeader(request);
    if (csrfError) return csrfError;
    try {
        const { id } = await params;
        const denied = await verifyGameReportAccess(request, id);
        if (denied) return denied;
        const parsed = GameReportUpdateSchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid input" }, { status: 400 });
        return NextResponse.json({ report: await GameReportsController.update(id, parsed.data) });
    } catch (error) {
        return locationImageErrorResponse("PATCH /api/game-reports/[id]", error);
    }
}
