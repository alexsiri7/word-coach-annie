import { NextRequest, NextResponse } from "next/server";
import { getCurrentUserId, verifyProjectAccess } from "@/lib/api-auth";
import { GameObjectsController } from "@/lib/controllers/game-objects";
import { gameObjectErrorResponse } from "../objects/errors";

type Params = { params: Promise<{ id: string }> };

/**
 * A GAME project's version: a hash of its stored game objects, their count and when the last one
 * changed. Cheap to poll; the engine's story sync runs only when it differs from the last one seen.
 */
export async function GET(request: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const access = await verifyProjectAccess(id, getCurrentUserId(request));
    if (!access.authorized) return access.response;
    return NextResponse.json(await GameObjectsController.version(id));
  } catch (error) {
    return gameObjectErrorResponse("GET /api/projects/[id]/game/version", error);
  }
}
