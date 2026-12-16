import { NextRequest, NextResponse } from "next/server";
import { getCurrentUserId, verifyProjectAccess } from "@/lib/api-auth";
import { GameObjectsController } from "@/lib/controllers/game-objects";
import { gameObjectErrorResponse } from "../../objects/errors";

type Params = { params: Promise<{ id: string; character: string }> };

/**
 * Keeps a written-chat stage on a character (Punland schema 1.94, `content/chats.json`): the body
 * is `{ stage }`, which replaces the character's stage with its id or is added after the others.
 * Punland's dev site sends it, with its game-dev token, when a chat is fixed in dev mode.
 */
export async function POST(request: NextRequest, { params }: Params) {
    try {
        const { id, character } = await params;
        const access = await verifyProjectAccess(id, getCurrentUserId(request));
        if (!access.authorized) return access.response;
        const body: unknown = await request.json().catch(() => null);
        const stage = typeof body === "object" && body !== null ? Reflect.get(body, "stage") : undefined;
        if (typeof stage !== "object" || stage === null) return NextResponse.json({ error: "The body must be { stage }" }, { status: 400 });
        await GameObjectsController.saveChatStage(id, character, stage);
        return NextResponse.json({ ok: true });
    } catch (error) {
        return gameObjectErrorResponse("POST /api/projects/[id]/game/chats/[character]", error);
    }
}
