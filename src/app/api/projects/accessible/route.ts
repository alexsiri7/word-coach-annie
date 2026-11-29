import { NextRequest, NextResponse } from "next/server";
import { filterReadableProjectIds, getCurrentUserId } from "@/lib/api-auth";
import { ACCESSIBLE_PROJECT_IDS_MAX } from "@/lib/constants";
import { logger } from "@/lib/logger";

// GET /api/projects/accessible?ids=a,b,c - The subset of ids the caller may read,
// by the same rule as verifyProjectReadAccess (owner, or shared with their email).
export async function GET(request: NextRequest) {
  try {
    const raw = request.nextUrl.searchParams.get("ids") ?? "";
    const ids = [...new Set(raw.split(",").map((id) => id.trim()).filter(Boolean))];
    if (ids.length === 0) {
      return NextResponse.json({ accessibleIds: [] });
    }
    if (ids.length > ACCESSIBLE_PROJECT_IDS_MAX) {
      return NextResponse.json(
        { error: `At most ${ACCESSIBLE_PROJECT_IDS_MAX} ids per request` },
        { status: 400 }
      );
    }

    const accessibleIds = await filterReadableProjectIds(
      ids,
      getCurrentUserId(request),
      request.headers.get("x-user-email")
    );
    return NextResponse.json({ accessibleIds });
  } catch (error) {
    logger.error("GET /api/projects/accessible error", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
