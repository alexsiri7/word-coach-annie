import { NextRequest, NextResponse } from "next/server";
import { listMcpGrants } from "@/lib/mcp-grants";
import { getCurrentUserId } from "@/lib/api-auth";
import { logger } from "@/lib/logger";

/** The MCP clients the user approved (#1573). MCP and personal API tokens cannot reach this route. */
export async function GET(request: NextRequest) {
    try {
        const userId = getCurrentUserId(request);
        if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

        return NextResponse.json({ grants: await listMcpGrants(userId) });
    } catch (error) {
        logger.error("GET /api/account/mcp-grants error", error);
        return NextResponse.json({ error: "Internal server error" }, { status: 500 });
    }
}
