import { NextRequest, NextResponse } from "next/server";
import { revokeMcpGrant } from "@/lib/mcp-grants";
import { getCurrentUserId, validateCsrfHeader } from "@/lib/api-auth";
import { logger } from "@/lib/logger";

/** Revoke an MCP client the user approved: its access and refresh tokens stop working at once. */
export async function DELETE(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    const csrfError = validateCsrfHeader(request);
    if (csrfError) return csrfError;
    try {
        const userId = getCurrentUserId(request);
        if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

        const { id } = await params;
        if (!(await revokeMcpGrant(userId, id))) {
            return NextResponse.json({ error: "App not found" }, { status: 404 });
        }
        logger.info("DELETE /api/account/mcp-grants/[id]: grant revoked", { userId, grantId: id });
        return NextResponse.json({ ok: true });
    } catch (error) {
        logger.error("DELETE /api/account/mcp-grants/[id] error", error);
        return NextResponse.json({ error: "Internal server error" }, { status: 500 });
    }
}
