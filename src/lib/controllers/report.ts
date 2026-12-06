import { prisma } from "@/lib/db";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { escapeMarkdown, fenceMarkdown } from "@/lib/sanitize-server";
import { UpstreamServiceError } from "@/lib/controllers/errors";

export const VALID_REPORT_CATEGORIES = ["copyright", "illegal", "harassment", "other"] as const;
export type ReportCategory = (typeof VALID_REPORT_CATEGORIES)[number];

const CATEGORY_LABELS: Record<ReportCategory, string> = {
  copyright: "Copyright Infringement",
  illegal: "Illegal Content",
  harassment: "Harassment",
  other: "Other",
};

export class ReportNotConfiguredError extends Error {}

export interface SubmitContentReportParams {
  projectId: string;
  category: ReportCategory;
  details?: string | null;
  url?: unknown;
}

export class ReportController {
  static async submitContentReport(params: SubmitContentReportParams): Promise<{ submitted: boolean }> {
    const { projectId, category, details, url } = params;

    // Verify the project exists (anyone can report, no auth required for read-accessible content)
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true },
    });

    if (!project) {
      // Caller returns 201 silently — do not reveal whether the project exists (prevents ID enumeration)
      return { submitted: false };
    }

    const token = env.GITHUB_FEEDBACK_TOKEN;
    const repo = env.GITHUB_FEEDBACK_REPO;

    if (!token || !repo) {
      throw new ReportNotConfiguredError("Content reporting is not configured.");
    }

    // Build GitHub issue — escape all user-controlled fields to prevent markdown injection
    const categoryLabel = CATEGORY_LABELS[category];
    let safeUrl = "";
    if (url && typeof url === "string") {
      try {
        const u = new URL(url);
        // pathname only — strips query params and hash to avoid leaking PII (e.g. ref= tracking params)
        if (["http:", "https:"].includes(u.protocol)) safeUrl = escapeMarkdown(u.pathname);
      } catch {
        /* ignore invalid URLs */
      }
    }
    const trimmedDetails = details?.trim().slice(0, 4000);

    const title = `Content Report: ${categoryLabel} — ID: ${project.id}`;

    const bodyParts = [
      `### Content Report: ${categoryLabel}`,
      "",
      `**Project ID:** \`${project.id}\``,
    ];
    if (safeUrl) bodyParts.push(`**URL:** ${safeUrl}`);

    if (trimmedDetails) {
      bodyParts.push("", "### Details", fenceMarkdown(trimmedDetails));
    }

    bodyParts.push(
      "",
      "---",
      "*This report was submitted via the reader view Report Content button.*"
    );

    const issueBody = bodyParts.join("\n");

    try {
      const res = await fetch(`https://api.github.com/repos/${repo}/issues`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "Content-Type": "application/json",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        body: JSON.stringify({
          title,
          body: issueBody,
          labels: ["content-report"],
        }),
      });

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        logger.error("GitHub API error creating content report", {
          status: res.status,
          ...errorData,
        });
        throw new UpstreamServiceError("Failed to submit report. Please try again later.");
      }

      return { submitted: true };
    } catch (err) {
      if (err instanceof UpstreamServiceError) throw err;
      logger.error("Content report submission error", err);
      throw new UpstreamServiceError("Failed to submit report. Please try again later.");
    }
  }
}
