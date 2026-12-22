import { NextRequest, NextResponse } from "next/server";
import { getCurrentUserId, verifyProjectAccess } from "@/lib/api-auth";
import { GameObjectsController } from "@/lib/controllers/game-objects";
import { gameObjectErrorResponse } from "../objects/errors";

type Params = { params: Promise<{ id: string }> };

/**
 * Changes what the game's own moments require and give: the body is `{ edits }`, each naming an
 * object by `kind` and `id`, the `path` to one of its lists of conditions or effects, what the list
 * was (null for none) and what it is now. All are kept, or none. Punland's dev site sends it, with its game-dev token,
 * when the story's own requirements are changed in the chat editor.
 */
export async function POST(request: NextRequest, { params }: Params) {
    try {
        const { id } = await params;
        const access = await verifyProjectAccess(id, getCurrentUserId(request));
        if (!access.authorized) return access.response;
        const body: unknown = await request.json().catch(() => null);
        const edits = typeof body === "object" && body !== null ? Reflect.get(body, "edits") : undefined;
        if (!Array.isArray(edits) || edits.length === 0) return NextResponse.json({ error: "The body must be { edits }" }, { status: 400 });
        await GameObjectsController.saveRules(id, edits);
        return NextResponse.json({ ok: true });
    } catch (error) {
        return gameObjectErrorResponse("POST /api/projects/[id]/game/rules", error);
    }
}
