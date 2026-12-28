import type { Prisma } from "@prisma/client";

/** Storage paths stay server-side: no API, MCP, or export response carries them. */
export const GAME_REPORT_BASE_FIELDS = {
  id: true,
  text: true,
  context: true,
  width: true,
  height: true,
  status: true,
  note: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.GameReportSelect;

export const GAME_REPORT_EXPORT_SELECT = {
  ...GAME_REPORT_BASE_FIELDS,
  storagePath: true,
} satisfies Prisma.GameReportSelect;

export function toPublicGameReport<T extends { storagePath: string | null }>(
  row: T,
): Omit<T, "storagePath"> & { hasScreenshot: boolean } {
  const { storagePath, ...rest } = row;
  return { ...rest, hasScreenshot: storagePath !== null };
}
