import { NextRequest, NextResponse } from "next/server";
import { getCurrentUserId } from "@/lib/api-auth";
import { logger } from "@/lib/logger";
import { isGoogleAuthMode } from "@/lib/auth";
import { ProjectCreateSchema } from "@/schemas/projects";
import type { ProjectListItem } from "@/lib/types";
import { isSerializationConflict } from "@/lib/controllers/serializable";
import { ActiveProjectLimitError } from "@/lib/project-limit";
import { ProjectsController } from "@/lib/controllers/projects";
import { UserFacingError } from "@/lib/controllers/errors";

// GET /api/projects - List projects (scoped by userId when authenticated via Google)
export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams;
    const MAX_LIMIT = 200;
    const limit = Math.min(
      Math.max(parseInt(searchParams.get("limit") || "20", 10) || 20, 1),
      MAX_LIMIT
    );
    const offset = Math.max(parseInt(searchParams.get("offset") || "0", 10) || 0, 0);
    const showArchived = searchParams.get("archived") === "true";
    const userId = getCurrentUserId(request);

    const { projects, total } = await ProjectsController.listProjects(limit, offset, userId, {
      archived: showArchived,
    });

    const items = projects.map((project) => ({
      id: project.id,
      title: project.title,
      author: project.author,
      synopsis: project.synopsis,
      genre: project.genre,
      projectType: project.projectType,
      isSample: project.isSample,
      archivedAt: project.archivedAt,
      createdAt: project.createdAt,
      updatedAt: project.updatedAt,
      wordCount: project.wordCount,
      nodeCount: project.nodeCount,
      sceneCount: project.sceneCount,
      characterCount: project.characterCount,
    }) satisfies Record<keyof ProjectListItem, unknown>);

    return NextResponse.json({ projects: items, total });
  } catch (error) {
    logger.error("GET /api/projects error", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

// POST /api/projects - Create a new project (owned by current user)
export async function POST(request: NextRequest) {
  // Declared outside the try block so it's accessible in the catch handler for logging
  const userId = getCurrentUserId(request);
  try {
    if (isGoogleAuthMode() && !userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const parsed = ProjectCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0].message },
        { status: 400 }
      );
    }

    const project = await ProjectsController.createProject({
      ...parsed.data,
      userId,
    });

    return NextResponse.json(project, { status: 201 });
  } catch (error) {
    if (error instanceof ActiveProjectLimitError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    if (error instanceof UserFacingError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    // P2034 = transaction serialization failure (two concurrent requests raced)
    if (isSerializationConflict(error)) {
      logger.warn("POST /api/projects serialization conflict (P2034)", { userId });
      return NextResponse.json(
        { error: "Request conflict, please try again." },
        { status: 409 }
      );
    }
    logger.error("POST /api/projects error", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
