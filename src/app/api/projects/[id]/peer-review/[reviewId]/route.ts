import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/logger";
import { getCurrentUserId, verifyProjectReadAccess } from "@/lib/api-auth";
import { NotFoundError } from "@/lib/controllers/errors";
import { PeerReviewController } from "@/lib/controllers/peer-review";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; reviewId: string }> }
) {
  const { id: projectId, reviewId } = await params;
  const userId = getCurrentUserId(request);
  const access = await verifyProjectReadAccess(projectId, userId, request.headers.get("x-user-email"));
  if (!access.authorized) return access.response;
  if (access.role === "READER") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  try {
    const review = await PeerReviewController.getById(projectId, reviewId);
    return NextResponse.json(review);
  } catch (error) {
    if (error instanceof NotFoundError) {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    logger.error("GET /api/projects/[id]/peer-review/[reviewId] error", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
