import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUserId, verifyProjectAccess } from "@/lib/api-auth";

/** Reports are the project owner's, like its snapshots. */
export async function verifyGameReportAccess(request: NextRequest, reportId: string): Promise<NextResponse | null> {
    const report = await prisma.gameReport.findUnique({ where: { id: reportId }, select: { projectId: true } });
    if (!report) return NextResponse.json({ error: "Report not found" }, { status: 404 });
    const access = await verifyProjectAccess(report.projectId, getCurrentUserId(request));
    return access.authorized ? null : access.response;
}
