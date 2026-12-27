import { NextRequest, NextResponse } from "next/server";
import { getCurrentUserId, verifyProjectWriteAccessByNode } from "@/lib/api-auth";
import { logger } from "@/lib/logger";
import { InvalidParentError } from "@/lib/node-tree";
import { StructureController } from "@/lib/controllers/structure";
import { NotFoundError } from "@/lib/controllers/errors";

/**
 * POST /api/nodes/move
 * Moves a node to a new parent at a specific position, reindexing siblings.
 * Body: { nodeId: string, newParentId: string | null, newIndex: number }
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { nodeId, newParentId, newIndex } = body;

    if (!nodeId || newIndex === undefined || newIndex === null) {
      return NextResponse.json(
        { error: "nodeId and newIndex are required" },
        { status: 400 }
      );
    }

    const userId = getCurrentUserId(request);
    const access = await verifyProjectWriteAccessByNode(nodeId, userId, request.headers.get("x-user-email"));
    if (!access.authorized) return access.response;

    await StructureController.moveNode(nodeId, { newParentId, newIndex });

    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof NotFoundError) {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    if (error instanceof InvalidParentError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    logger.error("Failed to move node", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
