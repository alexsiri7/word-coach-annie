import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit, isRateLimitBypassed, RATE_LIMITS } from "@/lib/rate-limit";
import { getClientIp } from "@/lib/client-ip";
import { UpstreamServiceError } from "@/lib/controllers/errors";
import {
  ReportController,
  ReportNotConfiguredError,
  VALID_REPORT_CATEGORIES,
  type ReportCategory,
} from "@/lib/controllers/report";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: projectId } = await params;

  // IP-based rate limit to prevent enumeration and report spam
  if (!isRateLimitBypassed()) {
    const ip = getClientIp(request.headers);
    const rl = await checkRateLimit(`report:${ip}`, RATE_LIMITS.report);
    if (!rl.allowed) {
      const retryAfterSec = Math.ceil((rl.retryAfterMs ?? RATE_LIMITS.report.windowMs) / 1000);
      return NextResponse.json(
        { error: "Too many requests. Please try again later." },
        {
          status: 429,
          headers: {
            "Retry-After": String(retryAfterSec),
            "X-RateLimit-Limit": String(RATE_LIMITS.report.limit),
            "X-RateLimit-Remaining": "0",
            "X-RateLimit-Reset": String(Math.ceil(rl.resetMs / 1000)),
          },
        }
      );
    }
  }

  const body = await request.json().catch(() => null);
  if (!body) {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { category, details, url } = body;

  if (!category || !VALID_REPORT_CATEGORIES.includes(category)) {
    return NextResponse.json(
      { error: "Category must be one of: copyright, illegal, harassment, other" },
      { status: 400 }
    );
  }
  if (details !== undefined && details !== null && typeof details !== "string") {
    return NextResponse.json({ error: "Details must be a string" }, { status: 400 });
  }

  try {
    await ReportController.submitContentReport({
      projectId,
      category: category as ReportCategory,
      details,
      url,
    });
    return NextResponse.json({ success: true }, { status: 201 });
  } catch (err) {
    if (err instanceof ReportNotConfiguredError) {
      return NextResponse.json({ error: err.message }, { status: 503 });
    }
    if (err instanceof UpstreamServiceError) {
      return NextResponse.json(
        { error: "Failed to submit report. Please try again later." },
        { status: 502 }
      );
    }
    return NextResponse.json(
      { error: "Failed to submit report. Please try again later." },
      { status: 502 }
    );
  }
}
