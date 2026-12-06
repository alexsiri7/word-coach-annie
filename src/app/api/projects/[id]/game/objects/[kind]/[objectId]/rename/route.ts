import { NextRequest, NextResponse } from "next/server";
import { getCurrentUserId, validateCsrfHeader, verifyProjectAccess } from "@/lib/api-auth";
import { GameObjectsController } from "@/lib/controllers/game-objects";
import { gameObjectErrorResponse } from "../../../errors";

type Params = { params: Promise<{ id: string; kind: string; objectId: string }> };

/**
 * Renames the object (kind `goal` for a goal of an act) to the body's `id`, with every rule and
 * link of the game that names it. If-Match, as on a save, refuses a rename asked from an older copy.
 */
export async function POST(request: NextRequest, { params }: Params) {
  const csrf = validateCsrfHeader(request);
  if (csrf) return csrf;
  try {
    const { id, kind, objectId } = await params;
    const access = await verifyProjectAccess(id, getCurrentUserId(request));
    if (!access.authorized) return access.response;

    const body: unknown = await request.json().catch(() => null);
    const newId = typeof body === "object" && body !== null ? Reflect.get(body, "id") : undefined;
    if (typeof newId !== "string") return NextResponse.json({ error: "The body names the new id: { id }" }, { status: 400 });
    const base = request.headers.get("if-match")?.replace(/^(W\/)?"|"$/g, "") || undefined;
    return NextResponse.json(await GameObjectsController.rename(id, kind, objectId, newId, base));
  } catch (error) {
    return gameObjectErrorResponse("POST /api/projects/[id]/game/objects/[kind]/[objectId]/rename", error);
  }
}
