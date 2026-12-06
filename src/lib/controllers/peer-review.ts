import { prisma } from "@/lib/db";
import { runPeerReview } from "@/lib/ai/peer-review-service";
import { NotFoundError } from "@/lib/controllers/errors";

export class PeerReviewController {
  static run(projectId: string, userId?: string | null) {
    return runPeerReview(projectId, userId);
  }

  static async listSummaries(projectId: string, limit: number = 20, offset: number = 0) {
    const safeLimit = Math.min(Math.max(limit, 1), 100);
    const safeOffset = Math.max(offset, 0);

    const [rows, total] = await Promise.all([
      prisma.peerReview.findMany({
        where: { projectId },
        orderBy: { createdAt: "desc" },
        select: { id: true, createdAt: true, consensus: true },
        take: safeLimit,
        skip: safeOffset,
      }),
      prisma.peerReview.count({ where: { projectId } }),
    ]);

    const data = rows.map((r) => ({
      id: r.id,
      createdAt: r.createdAt,
      synthesizedRecommendation:
        (r.consensus as { synthesizedRecommendation?: string } | null)?.synthesizedRecommendation ?? "",
    }));

    return { data, total, limit: safeLimit, offset: safeOffset };
  }

  static async list(projectId: string, limit: number = 10) {
    return prisma.peerReview.findMany({
      where: { projectId },
      orderBy: { createdAt: "desc" },
      take: Math.min(Math.max(limit, 1), 20),
    });
  }

  static async getById(projectId: string, reviewId: string) {
    const review = await prisma.peerReview.findFirst({
      where: { id: reviewId, projectId },
    });
    if (!review) throw new NotFoundError("Review not found");
    return review;
  }
}
