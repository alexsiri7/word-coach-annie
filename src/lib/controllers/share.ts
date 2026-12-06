import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { NotFoundError, UserFacingError } from "@/lib/controllers/errors";

export const VALID_SHARE_ROLES = ["READER", "EDITOR"] as const;
export type ShareRole = (typeof VALID_SHARE_ROLES)[number];

export class ShareConflictError extends UserFacingError {}

export class ShareController {
  static async listShares(projectId: string) {
    return prisma.projectShare.findMany({
      where: { projectId },
      select: { id: true, email: true, role: true, createdAt: true },
      orderBy: { createdAt: "asc" },
    });
  }

  static async addShare(projectId: string, rawEmail: string, rawRole?: unknown) {
    const email = rawEmail.trim().toLowerCase();
    const role: ShareRole = VALID_SHARE_ROLES.includes(rawRole as ShareRole)
      ? (rawRole as ShareRole)
      : "READER";

    const existing = await prisma.projectShare.findUnique({
      where: { projectId_email: { projectId, email } },
    });
    if (existing) {
      throw new ShareConflictError("Already shared with this email");
    }

    try {
      return await prisma.projectShare.create({
        data: { projectId, email, role },
        select: { id: true, email: true, role: true, createdAt: true },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ShareConflictError("Already shared with this email");
      }
      throw error;
    }
  }

  static async updateShareRole(projectId: string, rawEmail: string, role: ShareRole) {
    const email = rawEmail.trim().toLowerCase();

    const existing = await prisma.projectShare.findUnique({
      where: { projectId_email: { projectId, email } },
    });
    if (!existing) {
      throw new NotFoundError("Share not found");
    }

    return prisma.projectShare.update({
      where: { id: existing.id },
      data: { role },
      select: { id: true, email: true, role: true, createdAt: true },
    });
  }

  static async removeShare(projectId: string, rawEmail: string) {
    const email = rawEmail.trim().toLowerCase();
    await prisma.projectShare.deleteMany({
      where: { projectId, email },
    });
  }
}
