import type { NextRequest } from "next/server";
import type { ProjectReadRole } from "@/lib/api-auth";

/**
 * Downloads leave OUTLINE scenes out unless the project's author asks for them with
 * `?includeOutlineScenes=true`. The author is the owner, or the null-role API_TOKEN/dev
 * caller; READER and EDITOR shares never get them.
 */
export function excludeOutlineScenes(request: NextRequest, role: ProjectReadRole): boolean {
  const isAuthor = role === "OWNER" || role === null;
  return !isAuthor || request.nextUrl.searchParams.get("includeOutlineScenes") !== "true";
}
