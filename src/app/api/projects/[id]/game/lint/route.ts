import { NextRequest, NextResponse } from "next/server";
import { getCurrentUserId, verifyProjectAccess } from "@/lib/api-auth";
import { GameObjectsController } from "@/lib/controllers/game-objects";
import { gameObjectErrorResponse } from "../objects/errors";

type Params = { params: Promise<{ id: string }> };

/** The linter's findings on a GAME project: `{ errors, warnings }`, as `lint_game` returns them. */
export async function GET(request: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const access = await verifyProjectAccess(id, getCurrentUserId(request));
    if (!access.authorized) return access.response;

    return NextResponse.json(await GameObjectsController.lint(id));
  } catch (error) {
    return gameObjectErrorResponse("GET /api/projects/[id]/game/lint", error);
  }
}
