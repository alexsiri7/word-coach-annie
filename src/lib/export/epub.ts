import epub from "epub-gen-memory";
import { prisma } from "@/lib/db";
import { buildOutlineTree } from "@/lib/outline-tree";
import { buildEpubChapters } from "@/lib/epub-chapters";
import { NotFoundError } from "@/lib/controllers/errors";
import { sanitizeExportFilename } from "./markdown";

export async function exportProjectEpub(
  projectId: string,
  options: { excludeOutlineScenes?: boolean } = {},
): Promise<{ buffer: Uint8Array; filename: string }> {
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) throw new NotFoundError("Project not found");

  const outline = await buildOutlineTree(projectId, {
    excludeOutlineScenes: options.excludeOutlineScenes,
  });
  const chapters = buildEpubChapters(outline);

  const buffer = await epub(
    {
      title: project.title,
      author: project.author || "Unknown",
    },
    chapters,
  );

  return {
    buffer: new Uint8Array(buffer),
    filename: `${sanitizeExportFilename(project.title)}.epub`,
  };
}
