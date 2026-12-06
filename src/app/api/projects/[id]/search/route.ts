import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { logger } from "@/lib/logger";
import { getCurrentUserId, verifyProjectReadAccess } from "@/lib/api-auth";
import { validationErrorResponse } from "@/lib/request-validation";
import { NotFoundError } from "@/lib/controllers/errors";
import { SearchController } from "@/lib/controllers/search";

const MAX_SEARCH_QUERY_LENGTH = 200;
const SEARCH_QUERY_REQUIRED = "Search query 'q' is required";

const SearchQuerySchema = z
  .string({ error: SEARCH_QUERY_REQUIRED })
  .refine((q) => q.trim().length > 0, SEARCH_QUERY_REQUIRED)
  .max(MAX_SEARCH_QUERY_LENGTH, `Search query exceeds maximum length of ${MAX_SEARCH_QUERY_LENGTH} characters`);

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: projectId } = await params;
  const userId = getCurrentUserId(request);
  const access = await verifyProjectReadAccess(projectId, userId, request.headers.get("x-user-email"));
  if (!access.authorized) return access.response;

  try {
    const parsed = SearchQuerySchema.safeParse(request.nextUrl.searchParams.get("q"));
    if (!parsed.success) return validationErrorResponse(parsed.error);

    const results = await SearchController.searchProject(projectId, parsed.data.trim());
    return NextResponse.json(results);
  } catch (error) {
    if (error instanceof NotFoundError) {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    logger.error("GET /api/projects/[id]/search error", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
