import { NextRequest, NextResponse } from "next/server";
import { getCurrentUserId, validateCsrfHeader, verifyProjectAccess } from "@/lib/api-auth";
import { GameActTagsController } from "@/lib/controllers/game-act-tags";
import { gameObjectErrorResponse } from "../objects/errors";

type Params = { params: Promise<{ id: string }> };

/** The game's acts and the acts each tagged object is filed under (openspec/specs/game-act-filter). */
export async function GET(request: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const access = await verifyProjectAccess(id, getCurrentUserId(request));
    if (!access.authorized) return access.response;
    return NextResponse.json(await GameActTagsController.list(id));
  } catch (error) {
    return gameObjectErrorResponse("GET /api/projects/[id]/game/acts", error);
  }
}

/** Tags every untagged object with the acts its rules suggest; `filled` counts them. */
export async function POST(request: NextRequest, { params }: Params) {
  const csrf = validateCsrfHeader(request);
  if (csrf) return csrf;
  try {
    const { id } = await params;
    const access = await verifyProjectAccess(id, getCurrentUserId(request));
    if (!access.authorized) return access.response;
    return NextResponse.json(await GameActTagsController.fill(id));
  } catch (error) {
    return gameObjectErrorResponse("POST /api/projects/[id]/game/acts", error);
  }
}
