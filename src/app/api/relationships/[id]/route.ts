import { NextRequest, NextResponse } from "next/server";
import { getCurrentUserId, verifyProjectAccess, verifyUniverseAccess } from "@/lib/api-auth";
import { logger } from "@/lib/logger";
import { NotFoundError, UserFacingError } from "@/lib/controllers/errors";
import { RelationshipsController } from "@/lib/controllers/relationships";

async function verifyRelationshipAccess(
  relationshipId: string,
  userId: string | null
): Promise<{ authorized: true } | { authorized: false; response: NextResponse }> {
  const owner = await RelationshipsController.getOwner(relationshipId);
  if (!owner) {
    return {
      authorized: false,
      response: NextResponse.json({ error: "Relationship not found" }, { status: 404 }),
    };
  }

  if (owner.projectId) {
    const access = await verifyProjectAccess(owner.projectId, userId);
    if (!access.authorized) return access;
    return { authorized: true };
  }

  if (owner.universeId) {
    const access = await verifyUniverseAccess(owner.universeId, userId);
    if (!access.authorized) return access;
    return { authorized: true };
  }

  // Orphaned relationship — deny by default
  return {
    authorized: false,
    response: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
  };
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const userId = getCurrentUserId(request);
    const access = await verifyRelationshipAccess(id, userId);
    if (!access.authorized) return access.response;

    const relationship = await RelationshipsController.getById(id);
    return NextResponse.json(relationship);
  } catch (error) {
    if (error instanceof NotFoundError) {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    logger.error("GET /api/relationships/[id] error", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const userId = getCurrentUserId(request);
    const access = await verifyRelationshipAccess(id, userId);
    if (!access.authorized) return access.response;

    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch (parseError) {
      logger.warn("PATCH /api/relationships/[id] invalid JSON body", parseError);
      return NextResponse.json(
        { error: "Invalid JSON body" },
        { status: 400 }
      );
    }

    const { type, label } = body as {
      type?: string;
      label?: string;
    };

    const relationship = await RelationshipsController.update(id, { type, label });
    return NextResponse.json(relationship);
  } catch (error) {
    if (error instanceof NotFoundError) {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    if (error instanceof UserFacingError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    logger.error("PATCH /api/relationships/[id] error", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const userId = getCurrentUserId(request);
    const access = await verifyRelationshipAccess(id, userId);
    if (!access.authorized) return access.response;

    await RelationshipsController.delete(id);
    return NextResponse.json({ success: true }, { status: 200 });
  } catch (error) {
    if (error instanceof NotFoundError) {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    logger.error("DELETE /api/relationships/[id] error", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
