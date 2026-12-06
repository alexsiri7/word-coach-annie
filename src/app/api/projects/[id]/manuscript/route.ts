import { NextRequest, NextResponse } from "next/server";
import { getCurrentUserId, verifyProjectReadAccess } from "@/lib/api-auth";
import { logger } from "@/lib/logger";
import { NotFoundError } from "@/lib/controllers/errors";
import { ExportController } from "@/lib/controllers/export";

type RouteContext = { params: Promise<{ id: string }> };

// GET /api/projects/[id]/manuscript - Full manuscript as structured JSON (owner + reader)
export async function GET(request: NextRequest, { params }: RouteContext) {
  try {
    const { id } = await params;
    const userId = getCurrentUserId(request);
    const access = await verifyProjectReadAccess(id, userId, request.headers.get("x-user-email"));
    if (!access.authorized) return access.response;

    const result = await ExportController.getStructuredManuscript(id);
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof NotFoundError) {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    logger.error("GET /api/projects/[id]/manuscript error", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
