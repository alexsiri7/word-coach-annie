import { type NextRequest, NextResponse } from "next/server";
import { clearSessionCookies, revokeRequestTokens } from "@/lib/end-session";

/** Signing out revokes this browser's session and every MCP client the user approved (#1573). */
export async function POST(request: NextRequest) {
    await revokeRequestTokens(request);

    const response = NextResponse.json({ ok: true });
    clearSessionCookies(response);
    return response;
}
