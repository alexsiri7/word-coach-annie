import { NextRequest, NextResponse } from "next/server";
import { getCurrentUserId, validateCsrfHeader, verifyProjectAccess } from "@/lib/api-auth";
import { GameActTagsController } from "@/lib/controllers/game-act-tags";
import { gameObjectErrorResponse } from "../../../objects/errors";

type Params = { params: Promise<{ id: string; kind: string; objectId: string }> };

/** Files the object under the acts in `{ acts }`; an empty list leaves it untagged, shown under every act. */
export async function PUT(request: NextRequest, { params }: Params) {
  const csrf = validateCsrfHeader(request);
  if (csrf) return csrf;
  try {
    const { id, kind, objectId } = await params;
    const access = await verifyProjectAccess(id, getCurrentUserId(request));
    if (!access.authorized) return access.response;
    const body: unknown = await request.json().catch(() => null);
    const acts = typeof body === "object" && body !== null ? Reflect.get(body, "acts") : undefined;
    return NextResponse.json(await GameActTagsController.set(id, kind, objectId, acts));
  } catch (error) {
    return gameObjectErrorResponse("PUT /api/projects/[id]/game/acts/[kind]/[objectId]", error);
  }
}
