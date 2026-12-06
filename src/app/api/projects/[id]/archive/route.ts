import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/logger";
import { getCurrentUserId, verifyProjectAccess } from "@/lib/api-auth";
import { isSerializationConflict } from "@/lib/controllers/serializable";
import { ActiveProjectLimitError } from "@/lib/project-limit";
import { NotFoundError, UserFacingError } from "@/lib/controllers/errors";
import { ProjectsController } from "@/lib/controllers/projects";

// POST /api/projects/[id]/archive - Archive a project
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const userId = getCurrentUserId(request);
    const access = await verifyProjectAccess(id, userId);
    if (!access.authorized) return access.response;

    const result = await ProjectsController.archiveProject(id);
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof NotFoundError) {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    if (error instanceof UserFacingError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    logger.error("POST /api/projects/[id]/archive error", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// DELETE /api/projects/[id]/archive - Unarchive a project
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const userId = getCurrentUserId(request);
    const access = await verifyProjectAccess(id, userId);
    if (!access.authorized) return access.response;

    const result = await ProjectsController.unarchiveProject(id, userId);
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof NotFoundError) {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    if (error instanceof ActiveProjectLimitError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    if (error instanceof UserFacingError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    // P2034 = transaction serialization failure (two concurrent requests raced)
    if (isSerializationConflict(error)) {
      logger.warn("DELETE /api/projects/[id]/archive serialization conflict (P2034)");
      return NextResponse.json(
        { error: "Request conflict, please try again." },
        { status: 409 }
      );
    }
    logger.error("DELETE /api/projects/[id]/archive error", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
