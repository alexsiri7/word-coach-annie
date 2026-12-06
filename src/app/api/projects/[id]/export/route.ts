import { NextRequest, NextResponse } from "next/server";
import { getCurrentUserId, verifyProjectAccess } from "@/lib/api-auth";
import { logger } from "@/lib/logger";
import { NotFoundError } from "@/lib/controllers/errors";
import { ExportController } from "@/lib/controllers/export";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const userId = getCurrentUserId(request);
    const access = await verifyProjectAccess(id, userId);
    if (!access.authorized) return access.response;

    const searchParams = request.nextUrl.searchParams;
    const format = searchParams.get("format") || searchParams.get("type") || "full";
    const options = {
      includeSynopsis: searchParams.get("includeSynopsis") !== "false",
      includeSceneBreaks: searchParams.get("includeSceneBreaks") !== "false",
      chapterNumbering: searchParams.get("chapterNumbering") !== "false",
    };

    const result = await ExportController.exportProject(id, format, options);

    if (result.kind === "json") {
      return new NextResponse(result.content, {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="${result.filename}"`,
        },
      });
    }

    if (result.kind === "chapters") {
      return NextResponse.json({ chapters: result.chapters });
    }

    return new NextResponse(result.content, {
      headers: {
        "Content-Type": "text/markdown; charset=utf-8",
        "Content-Disposition": `attachment; filename="${result.filename}"`,
      },
    });
  } catch (error) {
    if (error instanceof NotFoundError) {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    logger.error("GET /api/projects/[id]/export error", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
