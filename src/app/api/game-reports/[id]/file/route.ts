import { NextRequest, NextResponse } from "next/server";
import { IMAGE_FILE_CACHE_SECONDS } from "@/lib/controllers/location-images";
import { GameReportsController } from "@/lib/controllers/game-reports";
import { locationImageErrorResponse } from "@/app/api/location-images/access";
import { verifyGameReportAccess } from "../../access";

/** The report's screenshot: a stable <img> URL that redirects to a fresh signed storage URL. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    try {
        const { id } = await params;
        const denied = await verifyGameReportAccess(request, id);
        if (denied) return denied;
        const url = await GameReportsController.screenshotUrl(id);
        if (!url) return NextResponse.json({ error: "This report has no screenshot" }, { status: 404 });
        const response = NextResponse.redirect(url, 302);
        response.headers.set("Cache-Control", `private, max-age=${IMAGE_FILE_CACHE_SECONDS}`);
        return response;
    } catch (error) {
        return locationImageErrorResponse("GET /api/game-reports/[id]/file", error);
    }
}
