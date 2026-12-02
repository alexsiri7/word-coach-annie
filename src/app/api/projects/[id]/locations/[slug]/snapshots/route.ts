import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUserId, validateCsrfHeader, verifyProjectAccess } from "@/lib/api-auth";
import { locationSlugs } from "@/lib/location-snapshots/slug";
import { ingestSnapshot } from "@/lib/location-snapshots/ingest-request";
import { locationImageErrorResponse } from "@/app/api/location-images/access";

type Params = { params: Promise<{ id: string; slug: string }> };

/**
 * A game's screenshot of a location, as multipart/form-data: `file`, `build`, `takenAt`
 * and `things` (a JSON array). The location is named by the story-sync export's slug.
 * Posting the latest snapshot again changes nothing and answers 200 instead of 201.
 */
export async function POST(request: NextRequest, { params }: Params) {
  // x-token-scope is set only by the proxy, so a snapshots token is a bearer credential
  // that a cross-site form cannot send; any other caller needs the CSRF header.
  if (request.headers.get("x-token-scope") !== "snapshots") {
    const csrfError = validateCsrfHeader(request);
    if (csrfError) return csrfError;
  }
  try {
    const { id: projectId, slug } = await params;
    const access = await verifyProjectAccess(projectId, getCurrentUserId(request));
    if (!access.authorized) return access.response;

    const locations = await prisma.storyObject.findMany({
      where: { projectId, type: "LOCATION" },
      select: { id: true, name: true },
    });
    const slugs = locationSlugs(locations);
    const locationId = slugs.get(slug);
    if (!locationId) {
      return NextResponse.json({ error: "Unknown location", knownSlugs: [...slugs.keys()].sort() }, { status: 404 });
    }

    return await ingestSnapshot(request, locationId, projectId);
  } catch (error) {
    return locationImageErrorResponse("POST /api/projects/[id]/locations/[slug]/snapshots", error);
  }
}
