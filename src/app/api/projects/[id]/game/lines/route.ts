import { NextRequest, NextResponse } from "next/server";
import { getCurrentUserId, verifyProjectAccess } from "@/lib/api-auth";
import { GameObjectsController } from "@/lib/controllers/game-objects";
import { gameObjectErrorResponse } from "../objects/errors";

type Params = { params: Promise<{ id: string }> };

/**
 * Fixes a stored line by its words: the body is `{ was, text }`, and every line of the game's
 * objects that says `was` word for word says `text` instead. Punland's dev site sends it, with its
 * game-dev token, when a cutscene's line is fixed in dev mode. Answers `{ ok, changed }`, or 404
 * when no stored line says it (an AI's line, say).
 */
export async function POST(request: NextRequest, { params }: Params) {
    try {
        const { id } = await params;
        const access = await verifyProjectAccess(id, getCurrentUserId(request));
        if (!access.authorized) return access.response;
        const body: unknown = await request.json().catch(() => null);
        const was = typeof body === "object" && body !== null ? Reflect.get(body, "was") : undefined;
        const text = typeof body === "object" && body !== null ? Reflect.get(body, "text") : undefined;
        if (typeof was !== "string" || typeof text !== "string") return NextResponse.json({ error: "The body must be { was, text }" }, { status: 400 });
        const { changed } = await GameObjectsController.fixLine(id, was, text);
        return NextResponse.json({ ok: true, changed });
    } catch (error) {
        return gameObjectErrorResponse("POST /api/projects/[id]/game/lines", error);
    }
}
