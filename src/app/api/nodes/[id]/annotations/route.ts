import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import {
    ANNOTATION_ERRORS,
    InputTooLargeError,
    StructureController,
} from "@/lib/controllers/structure";
import { getCurrentUserId, verifyProjectReadAccessByNode } from "@/lib/api-auth";
import { logger } from "@/lib/logger";
import { isHiddenOutlineSceneId } from "@/lib/outline-tree";

export async function GET(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    const { id: nodeId } = await params;

    try {
        const userId = getCurrentUserId(request);
        const access = await verifyProjectReadAccessByNode(nodeId, userId, request.headers.get("x-user-email"));
        if (!access.authorized) return access.response;
        if (access.role === "READER" && (await isHiddenOutlineSceneId(nodeId))) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }

        const annotations = await prisma.annotation.findMany({
            where: { nodeId },
            orderBy: { createdAt: "desc" },
        });

        return NextResponse.json(annotations);
    } catch (error) {
        logger.error("Failed to fetch annotations", error);
        return NextResponse.json(
            { error: "Internal server error" },
            { status: 500 }
        );
    }
}

export async function POST(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    const { id: nodeId } = await params;

    try {
        const userId = getCurrentUserId(request);
        const access = await verifyProjectReadAccessByNode(nodeId, userId, request.headers.get("x-user-email"));
        if (!access.authorized) return access.response;
        if (access.role === "READER" && (await isHiddenOutlineSceneId(nodeId))) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }

        const body = await request.json();
        const { content = "", range, selectedText } = body;
        if (
            typeof content !== "string" ||
            (range !== undefined && typeof range !== "string") ||
            (selectedText != null && typeof selectedText !== "string")
        ) {
            return NextResponse.json(
                { error: "content, range and selectedText must be strings" },
                { status: 400 }
            );
        }

        const annotation = await StructureController.addAnnotation(nodeId, content, range, selectedText, {
            sanitize: true,
        });

        return NextResponse.json(annotation, { status: 201 });
    } catch (error) {
        if (error instanceof InputTooLargeError) {
            return NextResponse.json({ error: error.message }, { status: 400 });
        }
        logger.error("Failed to create annotation", error);
        const isContentRequired = error instanceof Error && error.message === ANNOTATION_ERRORS.CONTENT_REQUIRED;
        return NextResponse.json(
            { error: isContentRequired ? ANNOTATION_ERRORS.CONTENT_REQUIRED : "Internal server error" },
            { status: isContentRequired ? 400 : 500 }
        );
    }
}
