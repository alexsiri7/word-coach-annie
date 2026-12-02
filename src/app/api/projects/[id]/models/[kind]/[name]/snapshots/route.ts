import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUserId, validateCsrfHeader, verifyProjectAccess } from "@/lib/api-auth";
import { ensureModelObject } from "@/lib/controllers/game-objects";
import { ingestSnapshot } from "@/lib/location-snapshots/ingest-request";
import { locationImageErrorResponse } from "@/app/api/location-images/access";

type Params = { params: Promise<{ id: string; kind: string; name: string }> };

/**
 * The game's render of one of its models (`<kind>/<name>`, the game's model id), as
 * multipart/form-data like a location's snapshot. It is kept on the model's MODEL story object,
 * where the author pins notes on it in the game objects page.
 */
export async function POST(request: NextRequest, { params }: Params) {
  // As for location snapshots: a snapshots token is a bearer credential; anyone else needs CSRF.
  if (request.headers.get("x-token-scope") !== "snapshots") {
    const csrfError = validateCsrfHeader(request);
    if (csrfError) return csrfError;
  }
  try {
    const { id: projectId, kind, name } = await params;
    const access = await verifyProjectAccess(projectId, getCurrentUserId(request));
    if (!access.authorized) return access.response;

    const modelId = `${kind}/${name}`;
    const model = await prisma.gameObject.findUnique({
      where: { projectId_kind_key: { projectId, kind: "model", key: modelId } },
      select: { id: true },
    });
    if (!model) return NextResponse.json({ error: `This game has no model "${modelId}"` }, { status: 404 });
    const storyObjectId = await ensureModelObject(prisma, projectId, modelId);
    return await ingestSnapshot(request, storyObjectId, projectId);
  } catch (error) {
    return locationImageErrorResponse("POST /api/projects/[id]/models/[kind]/[name]/snapshots", error);
  }
}
