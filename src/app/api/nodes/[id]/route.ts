import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import { getCurrentUserId, verifyProjectReadAccessByNode, verifyProjectWriteAccessByNode } from "@/lib/api-auth";
import { sanitizeInput } from "@/lib/sanitize-server";
import { NodeUpdateSchema } from "@/schemas/nodes";
import { InvalidParentError } from "@/lib/node-tree";
import { StructureController } from "@/lib/controllers/structure";
import { NotFoundError } from "@/lib/controllers/errors";
import { isHiddenOutlineScene } from "@/lib/outline-tree";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  try {
    const userId = getCurrentUserId(request);
    const access = await verifyProjectReadAccessByNode(id, userId, request.headers.get("x-user-email"));
    if (!access.authorized) return access.response;
    const node = await prisma.structureNode.findUnique({
      where: { id },
    });

    if (!node) {
      return NextResponse.json({ error: "Node not found" }, { status: 404 });
    }
    if (access.role === "READER" && isHiddenOutlineScene(node)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const result: Record<string, unknown> = { ...node };

    if (node.type === "SCENE") {
      // A nested `take: 1` would load every version before trimming (#1156); findFirst is LIMIT 1.
      const latestContent = await prisma.contentVersion.findFirst({
        where: { nodeId: id },
        orderBy: { createdAt: "desc" },
      });
      if (latestContent) result.latestContent = latestContent;
    }

    return NextResponse.json(result);
  } catch (error) {
    logger.error("Failed to get node", error);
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
  const { id } = await params;

  try {
    const userId = getCurrentUserId(request);
    const nodeAccess = await verifyProjectWriteAccessByNode(id, userId, request.headers.get("x-user-email"));
    if (!nodeAccess.authorized) return nodeAccess.response;

    const body = await request.json();
    const parsed = NodeUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0].message },
        { status: 400 }
      );
    }
    const data = { ...parsed.data };
    if (data.title !== undefined) data.title = sanitizeInput(data.title);
    if (data.synopsis !== undefined) data.synopsis = sanitizeInput(data.synopsis);

    if (Object.keys(data).length === 0) {
      return NextResponse.json(
        { error: "No valid fields to update" },
        { status: 400 }
      );
    }

    const updated = await StructureController.updateNode(id, data);
    return NextResponse.json(updated);
  } catch (error) {
    if (error instanceof NotFoundError) {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    if (error instanceof InvalidParentError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    logger.error("Failed to update node", error);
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
  const { id } = await params;

  try {
    const userId = getCurrentUserId(request);
    const nodeAccess = await verifyProjectWriteAccessByNode(id, userId, request.headers.get("x-user-email"));
    if (!nodeAccess.authorized) return nodeAccess.response;

    await StructureController.deleteNode(id);

    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof NotFoundError) {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    logger.error("Failed to delete node", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
