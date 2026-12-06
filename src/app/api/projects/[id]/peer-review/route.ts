import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/logger";
import { getCurrentUserId, verifyProjectReadAccess, verifyProjectWriteAccess } from "@/lib/api-auth";
import { MANUSCRIPT_EMPTY, AI_NOT_CONFIGURED } from "@/lib/ai/peer-review-service";
import { PeerReviewController } from "@/lib/controllers/peer-review";

export type { ReviewFeedback, ConsensusFeedback } from "@/lib/ai/peer-review-service";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: projectId } = await params;
  const userId = getCurrentUserId(request);
  const access = await verifyProjectWriteAccess(projectId, userId, request.headers.get("x-user-email"));
  if (!access.authorized) return access.response;

  try {
    const result = await PeerReviewController.run(projectId, userId);
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message === MANUSCRIPT_EMPTY || message === AI_NOT_CONFIGURED) {
      return NextResponse.json({ warning: message });
    }
    logger.error("POST /api/projects/[id]/peer-review error", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: projectId } = await params;
  const userId = getCurrentUserId(request);
  const access = await verifyProjectReadAccess(projectId, userId, request.headers.get("x-user-email"));
  if (!access.authorized) return access.response;
  if (access.role === "READER") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  try {
    const { searchParams } = request.nextUrl;
    const rawLimit = parseInt(searchParams.get("limit") || "20", 10) || 20;
    const offset = parseInt(searchParams.get("offset") || "0", 10) || 0;

    const result = await PeerReviewController.listSummaries(projectId, rawLimit, offset);
    return NextResponse.json(result);
  } catch (error) {
    logger.error("GET /api/projects/[id]/peer-review error", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
