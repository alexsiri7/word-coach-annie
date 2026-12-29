import { NextRequest, NextResponse } from "next/server";
import { CalendarFeedController } from "@/lib/controllers/calendar-feed";
import { logger } from "@/lib/logger";
import { publicOrigin } from "@/lib/public-origin";

/** Long enough to spare the origin every poll, short enough that an edit lands the same day. */
const CACHE_CONTROL = "private, max-age=900";

function notFound(): NextResponse {
    return new NextResponse("Not found", { status: 404 });
}

/**
 * GET /api/calendar/opportunities/{token}.ics
 *
 * Public: calendar clients cannot perform an interactive login, so the unguessable
 * token in the path is the credential. An unknown token, a malformed one and one whose
 * owner is no longer in ALLOWED_EMAILS are indistinguishable — all are a bare 404.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
    try {
        const { token } = await params;
        if (!token.endsWith(".ics")) return notFound();

        const feed = await CalendarFeedController.renderOpportunityFeed(
            token.slice(0, -".ics".length),
            publicOrigin()
        );
        if (feed === null) return notFound();

        return new NextResponse(feed, {
            headers: {
                "Content-Type": "text/calendar; charset=utf-8",
                "Cache-Control": CACHE_CONTROL,
            },
        });
    } catch (error) {
        logger.error("GET /api/calendar/opportunities/[token] error", error);
        return NextResponse.json({ error: "Internal server error" }, { status: 500 });
    }
}
