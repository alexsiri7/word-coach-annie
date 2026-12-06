import { NextRequest, NextResponse } from "next/server";
import { getCurrentUserId, verifyProjectAccess } from "@/lib/api-auth";
import { logger } from "@/lib/logger";
import { NotFoundError } from "@/lib/controllers/errors";
import {
  ShareConflictError,
  ShareController,
  VALID_SHARE_ROLES,
  type ShareRole,
} from "@/lib/controllers/share";

type RouteContext = { params: Promise<{ id: string }> };

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// GET /api/projects/[id]/share - List shares for this project (owner only)
export async function GET(request: NextRequest, { params }: RouteContext) {
  try {
    const { id } = await params;
    const userId = getCurrentUserId(request);
    const access = await verifyProjectAccess(id, userId);
    if (!access.authorized) return access.response;

    const shares = await ShareController.listShares(id);
    return NextResponse.json({ shares });
  } catch (error) {
    logger.error("GET /api/projects/[id]/share error", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

// POST /api/projects/[id]/share - Add a reader (owner only)
export async function POST(request: NextRequest, { params }: RouteContext) {
  try {
    const { id } = await params;
    const userId = getCurrentUserId(request);
    const access = await verifyProjectAccess(id, userId);
    if (!access.authorized) return access.response;

    const body = await request.json();
    const rawEmail = body.email;

    if (!rawEmail || typeof rawEmail !== "string" || !EMAIL_REGEX.test(rawEmail.trim())) {
      return NextResponse.json(
        { error: "Valid email is required" },
        { status: 400 }
      );
    }

    const share = await ShareController.addShare(id, rawEmail, body.role);
    return NextResponse.json(share, { status: 201 });
  } catch (error) {
    if (error instanceof ShareConflictError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    logger.error("POST /api/projects/[id]/share error", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

// PATCH /api/projects/[id]/share - Update a share's role (owner only)
export async function PATCH(request: NextRequest, { params }: RouteContext) {
  try {
    const { id } = await params;
    const userId = getCurrentUserId(request);
    const access = await verifyProjectAccess(id, userId);
    if (!access.authorized) return access.response;

    const body = await request.json();
    const rawEmail = body.email;
    const newRole = body.role;

    if (!rawEmail || typeof rawEmail !== "string") {
      return NextResponse.json(
        { error: "Email is required" },
        { status: 400 }
      );
    }

    if (!VALID_SHARE_ROLES.includes(newRole)) {
      return NextResponse.json(
        { error: "Invalid role. Must be READER or EDITOR" },
        { status: 400 }
      );
    }

    const updated = await ShareController.updateShareRole(id, rawEmail, newRole as ShareRole);
    return NextResponse.json(updated);
  } catch (error) {
    if (error instanceof NotFoundError) {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    logger.error("PATCH /api/projects/[id]/share error", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

// DELETE /api/projects/[id]/share - Remove a reader (owner only)
export async function DELETE(request: NextRequest, { params }: RouteContext) {
  try {
    const { id } = await params;
    const userId = getCurrentUserId(request);
    const access = await verifyProjectAccess(id, userId);
    if (!access.authorized) return access.response;

    const body = await request.json();
    const rawEmail = body.email;

    if (!rawEmail || typeof rawEmail !== "string") {
      return NextResponse.json(
        { error: "Email is required" },
        { status: 400 }
      );
    }

    await ShareController.removeShare(id, rawEmail);
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    logger.error("DELETE /api/projects/[id]/share error", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
