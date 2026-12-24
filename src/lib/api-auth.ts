import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import * as Sentry from "@sentry/nextjs";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";

/**
 * Get the authenticated user's ID from the request.
 * Returns the userId from the x-user-id header (set by middleware for JWT sessions),
 * or null for API_TOKEN / unauthenticated (local dev) sessions.
 * Also sets Sentry user context for error attribution on server-side routes.
 */
export function getCurrentUserId(request: NextRequest): string | null {
    const userId = request.headers.get("x-user-id");
    if (userId) {
        Sentry.setUser({ id: userId });
    }
    return userId;
}

/**
 * Verify that a project belongs to the current user (owner-only).
 * Returns the project and role if accessible, or a 403/404 response.
 * When userId is null (API_TOKEN/dev mode), all projects are accessible (role = null).
 * Unowned projects (NULL userId) are denied to authenticated users.
 */
export async function verifyProjectAccess(
    projectId: string,
    userId: string | null
): Promise<
    | { authorized: true; project: { id: string; userId: string | null }; role: "OWNER" | null }
    | { authorized: false; response: NextResponse }
> {
    const project = await prisma.project.findUnique({
        where: { id: projectId },
        select: { id: true, userId: true },
    });

    if (!project) {
        return {
            authorized: false,
            response: NextResponse.json({ error: "Project not found" }, { status: 404 }),
        };
    }

    // No user scoping in API_TOKEN / dev mode
    if (!userId) {
        return { authorized: true, project, role: null };
    }

    if (project.userId !== userId) {
        return {
            authorized: false,
            response: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
        };
    }

    return { authorized: true, project, role: "OWNER" };
}

export type ProjectReadRole = "OWNER" | "READER" | "EDITOR" | null;

/**
 * The read rule: the owner, and readers or editors via a ProjectShare on the
 * user's lowercased email. A null userId (API_TOKEN/dev mode) reads every
 * project with role null. Undefined means no read access.
 */
function projectReadRole(
    project: { userId: string | null },
    userId: string | null,
    share: { role: string } | null
): ProjectReadRole | undefined {
    if (!userId) return null;
    if (project.userId === userId) return "OWNER";
    if (share) return share.role === "EDITOR" ? "EDITOR" : "READER";
    return undefined;
}

/**
 * Verify that the current user has read access to a project.
 * Allows both owners and readers (via ProjectShare).
 * When userId is null (API_TOKEN/dev mode), all projects are accessible (role = null).
 */
export async function verifyProjectReadAccess(
    projectId: string,
    userId: string | null,
    userEmail?: string | null
): Promise<
    | { authorized: true; project: { id: string; userId: string | null }; role: ProjectReadRole }
    | { authorized: false; response: NextResponse }
> {
    const project = await prisma.project.findUnique({
        where: { id: projectId },
        select: { id: true, userId: true },
    });

    if (!project) {
        return {
            authorized: false,
            response: NextResponse.json({ error: "Project not found" }, { status: 404 }),
        };
    }

    const email = userEmail?.toLowerCase();
    const share = userId && project.userId !== userId && email
        ? await prisma.projectShare.findUnique({
            where: { projectId_email: { projectId, email } },
        })
        : null;
    const role = projectReadRole(project, userId, share);
    if (role !== undefined) {
        return { authorized: true, project, role };
    }

    return {
        authorized: false,
        response: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
    };
}

/** The ids among projectIds that exist and pass verifyProjectReadAccess's rule. */
export async function filterReadableProjectIds(
    projectIds: string[],
    userId: string | null,
    userEmail?: string | null
): Promise<string[]> {
    const projects = await prisma.project.findMany({
        where: { id: { in: projectIds } },
        select: { id: true, userId: true },
    });

    const email = userEmail?.toLowerCase();
    const shares = userId && email
        ? await prisma.projectShare.findMany({
            where: { projectId: { in: projectIds }, email },
            select: { projectId: true, role: true },
        })
        : [];
    const shareByProject = new Map(shares.map((s) => [s.projectId, s]));

    return projects
        .filter((p) => projectReadRole(p, userId, shareByProject.get(p.id) ?? null) !== undefined)
        .map((p) => p.id);
}

/**
 * Verify that a universe belongs to the current user.
 * Returns the universe if accessible, or a 403/404 response.
 * When userId is null (API_TOKEN/dev mode), all universes are accessible.
 * Unowned universes (NULL userId) are denied to authenticated users.
 */
export async function verifyUniverseAccess(
    universeId: string,
    userId: string | null
): Promise<{ authorized: true; universe: { id: string; userId: string | null } } | { authorized: false; response: NextResponse }> {
    const universe = await prisma.universe.findUnique({
        where: { id: universeId },
        select: { id: true, userId: true },
    });

    if (!universe) {
        return {
            authorized: false,
            response: NextResponse.json({ error: "Universe not found" }, { status: 404 }),
        };
    }

    if (!userId) {
        return { authorized: true, universe };
    }

    if (universe.userId !== userId) {
        return {
            authorized: false,
            response: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
        };
    }

    return { authorized: true, universe };
}

/**
 * Verify that the current user has write access to a project.
 * Allows owners and editors (via ProjectShare with role EDITOR).
 * When userId is null (API_TOKEN/dev mode), all projects are accessible (role = null).
 */
export async function verifyProjectWriteAccess(
    projectId: string,
    userId: string | null,
    userEmail?: string | null
): Promise<
    | { authorized: true; project: { id: string; userId: string | null }; role: "OWNER" | "EDITOR" | null }
    | { authorized: false; response: NextResponse }
> {
    const project = await prisma.project.findUnique({
        where: { id: projectId },
        select: { id: true, userId: true },
    });

    if (!project) {
        return {
            authorized: false,
            response: NextResponse.json({ error: "Project not found" }, { status: 404 }),
        };
    }

    if (!userId) {
        return { authorized: true, project, role: null };
    }

    if (project.userId === userId) {
        return { authorized: true, project, role: "OWNER" };
    }

    if (userEmail) {
        const share = await prisma.projectShare.findUnique({
            where: {
                projectId_email: {
                    projectId,
                    email: userEmail.toLowerCase(),
                },
            },
        });
        if (share && share.role === "EDITOR") {
            return { authorized: true, project, role: "EDITOR" };
        }
    }

    return {
        authorized: false,
        response: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
    };
}

/**
 * Verify that the current user may modify a writing task.
 * Project tasks defer to project write access; project-less (practice) tasks
 * are writable only by their owner. When userId is null (API_TOKEN/dev mode), all tasks are accessible.
 */
export async function verifyWritingTaskWriteAccess(
    task: { projectId: string | null; userId: string | null },
    userId: string | null,
    userEmail?: string | null
): Promise<{ authorized: true } | { authorized: false; response: NextResponse }> {
    if (task.projectId) {
        const access = await verifyProjectWriteAccess(task.projectId, userId, userEmail);
        return access.authorized ? { authorized: true } : access;
    }

    if (userId && task.userId !== userId) {
        return {
            authorized: false,
            response: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
        };
    }

    return { authorized: true };
}

/**
 * Verify access to a resource via its parent project.
 * Looks up the resource's projectId, then checks project ownership.
 */
export async function verifyProjectAccessByNode(
    nodeId: string,
    userId: string | null
): Promise<{ authorized: true; projectId: string } | { authorized: false; response: NextResponse }> {
    const node = await prisma.structureNode.findUnique({
        where: { id: nodeId },
        select: { projectId: true },
    });

    if (!node) {
        return {
            authorized: false,
            response: NextResponse.json({ error: "Node not found" }, { status: 404 }),
        };
    }

    const access = await verifyProjectAccess(node.projectId, userId);
    if (!access.authorized) return access;
    return { authorized: true, projectId: node.projectId };
}

/**
 * Verify read access to a resource via its parent project.
 * Allows owners, editors, and readers (via ProjectShare).
 */
export async function verifyProjectReadAccessByNode(
    nodeId: string,
    userId: string | null,
    userEmail?: string | null
): Promise<{ authorized: true; projectId: string; role: "OWNER" | "READER" | "EDITOR" | null } | { authorized: false; response: NextResponse }> {
    const node = await prisma.structureNode.findUnique({
        where: { id: nodeId },
        select: { projectId: true },
    });

    if (!node) {
        return {
            authorized: false,
            response: NextResponse.json({ error: "Node not found" }, { status: 404 }),
        };
    }

    const access = await verifyProjectReadAccess(node.projectId, userId, userEmail);
    if (!access.authorized) return access;
    return { authorized: true, projectId: node.projectId, role: access.role };
}

/**
 * Verify write access to a resource via its parent project.
 * Allows owners and editors (via ProjectShare with role EDITOR).
 */
export async function verifyProjectWriteAccessByNode(
    nodeId: string,
    userId: string | null,
    userEmail?: string | null
): Promise<{ authorized: true; projectId: string; role: "OWNER" | "EDITOR" | null } | { authorized: false; response: NextResponse }> {
    const node = await prisma.structureNode.findUnique({
        where: { id: nodeId },
        select: { projectId: true },
    });

    if (!node) {
        return {
            authorized: false,
            response: NextResponse.json({ error: "Node not found" }, { status: 404 }),
        };
    }

    const access = await verifyProjectWriteAccess(node.projectId, userId, userEmail);
    if (!access.authorized) return access;
    return { authorized: true, projectId: node.projectId, role: access.role };
}

/**
 * Validate the CSRF custom header to protect state-changing endpoints.
 *
 * Expects the `x-csrf-protection` header to be present with the exact value `"1"`.
 * Returns a 403 NextResponse if the header is absent or has any other value; null otherwise.
 *
 * @param request - The incoming Next.js request.
 * @returns null on success, or a 403 NextResponse on CSRF validation failure.
 */
export function validateCsrfHeader(request: NextRequest): NextResponse | null {
    const header = request.headers.get("x-csrf-protection");
    if (header !== "1") {
        logger.warn("CSRF header missing or invalid", { url: request.url });
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    return null;
}
