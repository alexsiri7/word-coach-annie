import { Document, Packer, Paragraph, TextRun, AlignmentType } from "docx";
import { prisma } from "@/lib/db";
import { buildOutlineTree, type OutlineNode } from "@/lib/outline-tree";
import { sceneHtmlToPlainText } from "@/lib/scene-text";
import { NotFoundError } from "@/lib/controllers/errors";
import { sanitizeExportFilename } from "./markdown";

function headingParagraph(title: string, size: number): Paragraph {
  return new Paragraph({
    children: [new TextRun({ text: title, font: "Arial", size, bold: true })],
    alignment: AlignmentType.LEFT,
  });
}

function buildDocxParagraphs(nodes: OutlineNode[]): Paragraph[] {
  const paragraphs: Paragraph[] = [];

  function walk(node: OutlineNode) {
    if (node.type === "PART" || node.type === "CHAPTER") {
      const size = node.type === "PART" ? 32 : 28;
      paragraphs.push(headingParagraph(node.title, size));
      for (const child of node.children) walk(child);
    } else if (node.type === "SCENE" && node.content) {
      const text = sceneHtmlToPlainText(node.content);
      if (text) {
        for (const block of text.split("\n\n")) {
          const trimmed = block.trim();
          if (trimmed) {
            paragraphs.push(
              new Paragraph({
                children: [new TextRun({ text: trimmed, font: "Arial", size: 24 })],
                alignment: AlignmentType.LEFT,
              })
            );
          }
        }
      }
    }
  }

  for (const node of nodes) walk(node);
  return paragraphs;
}

export async function exportProjectDocx(
  projectId: string,
  options: { excludeOutlineScenes?: boolean } = {},
): Promise<{ buffer: Uint8Array; filename: string }> {
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) throw new NotFoundError("Project not found");

  const outline = await buildOutlineTree(projectId, {
    excludeOutlineScenes: options.excludeOutlineScenes,
  });

  const titleParagraphs: Paragraph[] = [headingParagraph(project.title, 32)];
  if (project.author) {
    titleParagraphs.push(
      new Paragraph({
        children: [new TextRun({ text: project.author, font: "Arial", size: 24 })],
        alignment: AlignmentType.LEFT,
      })
    );
  }

  const doc = new Document({
    sections: [
      {
        properties: {},
        children: [...titleParagraphs, ...buildDocxParagraphs(outline)],
      },
    ],
  });

  const buffer = await Packer.toBuffer(doc);
  return {
    buffer: new Uint8Array(buffer),
    filename: `${sanitizeExportFilename(project.title)}.docx`,
  };
}
