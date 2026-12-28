import type { Prisma } from "@prisma/client";

/** Storage paths stay server-side: the select reads `storagePath` so `toPublicGameReport` can derive `hasScreenshot` and strip it before any API, MCP, or export response. */
export const GAME_REPORT_SELECT = {
  id: true,
  text: true,
  context: true,
  width: true,
  height: true,
  status: true,
  note: true,
  createdAt: true,
  updatedAt: true,
  storagePath: true,
} satisfies Prisma.GameReportSelect;

export function toPublicGameReport<T extends { storagePath: string | null }>(
  row: T,
): Omit<T, "storagePath"> & { hasScreenshot: boolean } {
  const { storagePath, ...rest } = row;
  return { ...rest, hasScreenshot: storagePath !== null };
}
