import { NextRequest, NextResponse } from "next/server";
import { isCollaborator } from "@/lib/punland-collaborator";

/**
 * POST /api/auth/google/collaborator — {credential: <Google ID token>} → {allowed: boolean}.
 * Punland's API asks this when someone signs in on its dev site (see punland-collaborator.ts).
 * Public (the token is the credential) and in the proxy's tight auth rate-limit bucket.
 */
export async function POST(request: NextRequest) {
    let credential: unknown;
    try {
        credential = ((await request.json()) as { credential?: unknown })?.credential;
    } catch {
        credential = undefined;
    }
    if (typeof credential !== "string" || credential.length === 0 || credential.length > 4096) {
        return NextResponse.json({ error: "credential: a Google ID token" }, { status: 400 });
    }
    const answer = await isCollaborator(credential);
    if ("invalid" in answer) return NextResponse.json({ error: "not a valid Google sign-in" }, { status: 401 });
    return NextResponse.json({ allowed: answer.allowed });
}
