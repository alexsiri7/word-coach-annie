import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUserId } from "@/lib/api-auth";
import { logger } from "@/lib/logger";

const MAX_IDS = 100;

// GET /api/projects/accessible?ids=a,b,c - The subset of ids the caller may read,
// by the same rule as verifyProjectReadAccess (owner, or shared with their email).
export async function GET(request: NextRequest) {
  try {
    const raw = request.nextUrl.searchParams.get("ids") ?? "";
    const ids = [...new Set(raw.split(",").map((id) => id.trim()).filter(Boolean))];
    if (ids.length === 0) {
      return NextResponse.json({ accessibleIds: [] });
    }
    if (ids.length > MAX_IDS) {
      return NextResponse.json(
        { error: `At most ${MAX_IDS} ids per request` },
        { status: 400 }
      );
    }

    const userId = getCurrentUserId(request);
    const email = request.headers.get("x-user-email")?.toLowerCase();

    // No user scoping in API_TOKEN / dev mode
    const access = userId
      ? { OR: [{ userId }, ...(email ? [{ shares: { some: { email } } }] : [])] }
      : {};

    const projects = await prisma.project.findMany({
      where: { id: { in: ids }, ...access },
      select: { id: true },
    });

    return NextResponse.json({ accessibleIds: projects.map((p) => p.id) });
  } catch (error) {
    logger.error("GET /api/projects/accessible error", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
