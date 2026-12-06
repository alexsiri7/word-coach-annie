import { prisma } from "@/lib/db";
import { exportProjectJson } from "@/lib/export-json";
import { getLatestContent } from "@/lib/latest-content";
import { buildOutlineTree, isHiddenOutlineScene } from "@/lib/outline-tree";
import { NotFoundError } from "@/lib/controllers/errors";
import {
  exportManuscript,
  exportStoryBible,
  exportUniverse,
  formatChapters,
  formatFullManuscript,
  sanitizeExportFilename,
  type ManuscriptExportOptions,
} from "@/lib/export/markdown";
import { exportHashnode } from "@/lib/export/hashnode";
import { exportProjectDocx } from "@/lib/export/docx";
import { exportProjectEpub } from "@/lib/export/epub";
import { exportProjectPdf } from "@/lib/export/pdf";

export interface ManuscriptScene {
  title: string;
  content: string;
}

export interface ManuscriptChapter {
  title: string;
  scenes: ManuscriptScene[];
}

export interface ManuscriptPart {
  title: string;
  chapters: ManuscriptChapter[];
}

export interface StructuredManuscript {
  title: string;
  author: string;
  chapters?: ManuscriptChapter[];
  parts?: ManuscriptPart[];
}

export type ProjectExportResult =
  | { kind: "json"; content: string; filename: string }
  | { kind: "markdown"; content: string; filename: string }
  | { kind: "chapters"; chapters: { filename: string; content: string }[] };

export class ExportController {
  static exportManuscript(projectId: string, options?: ManuscriptExportOptions) {
    return exportManuscript(projectId, options);
  }

  static exportStoryBible(projectId: string) {
    return exportStoryBible(projectId);
  }

  static exportHashnode(projectId: string, nodeId?: string) {
    return exportHashnode(projectId, nodeId);
  }

  static exportUniverse(universeId: string) {
    return exportUniverse(universeId);
  }

  static exportDocx(projectId: string, options?: { excludeOutlineScenes?: boolean }) {
    return exportProjectDocx(projectId, options);
  }

  static exportEpub(projectId: string, options?: { excludeOutlineScenes?: boolean }) {
    return exportProjectEpub(projectId, options);
  }

  static exportPdf(projectId: string, options?: { excludeOutlineScenes?: boolean }) {
    return exportProjectPdf(projectId, options);
  }

  static async exportProject(
    projectId: string,
    format: string,
    options: {
      includeSynopsis: boolean;
      includeSceneBreaks: boolean;
      chapterNumbering: boolean;
    },
  ): Promise<ProjectExportResult> {
    const project = await prisma.project.findUnique({ where: { id: projectId } });
    if (!project) throw new NotFoundError("Project not found");

    const baseName = sanitizeExportFilename(project.title);
    let resolvedFormat = format;
    if (format === "manuscript") resolvedFormat = "full";
    if (format === "story-bible") resolvedFormat = "bible";

    if (resolvedFormat === "json") {
      const data = await exportProjectJson(projectId);
      return {
        kind: "json",
        content: JSON.stringify(data, null, 2),
        filename: `${baseName}.json`,
      };
    }

    if (resolvedFormat === "bible") {
      const markdown = await exportStoryBible(projectId);
      return {
        kind: "markdown",
        content: markdown,
        filename: `${baseName}_story_bible.md`,
      };
    }

    if (resolvedFormat === "chapters") {
      const outline = await buildOutlineTree(projectId);
      return {
        kind: "chapters",
        chapters: formatChapters(outline, options),
      };
    }

    const outline = await buildOutlineTree(projectId);
    const markdown = formatFullManuscript(project, outline, {
      ...options,
      includeNodeSynopsis: options.includeSynopsis,
    });
    return {
      kind: "markdown",
      content: markdown,
      filename: `${baseName}.md`,
    };
  }

  static async getStructuredManuscript(projectId: string): Promise<StructuredManuscript> {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { title: true, author: true },
    });
    if (!project) throw new NotFoundError("Project not found");

    const nodes = await prisma.structureNode.findMany({
      where: { projectId },
      select: {
        id: true,
        parentId: true,
        type: true,
        title: true,
        status: true,
        orderIndex: true,
      },
      orderBy: { orderIndex: "asc" },
    });

    const sceneIds = nodes
      .filter((n) => n.type === "SCENE" && !isHiddenOutlineScene(n))
      .map((n) => n.id);
    const latestContent = await getLatestContent(sceneIds);

    const visibleNodes = nodes.filter((n) => !isHiddenOutlineScene(n));

    const childrenMap = new Map<string | null, typeof visibleNodes>();
    for (const node of visibleNodes) {
      const key = node.parentId;
      if (!childrenMap.has(key)) childrenMap.set(key, []);
      childrenMap.get(key)!.push(node);
    }

    const topLevel = childrenMap.get(null) ?? [];

    function buildScene(node: (typeof visibleNodes)[0]): ManuscriptScene {
      return {
        title: node.title,
        content: latestContent.get(node.id) ?? "",
      };
    }

    function buildChapter(node: (typeof visibleNodes)[0]): ManuscriptChapter {
      const children = childrenMap.get(node.id) ?? [];
      return {
        title: node.title,
        scenes: children.filter((c) => c.type === "SCENE").map(buildScene),
      };
    }

    const hasParts = topLevel.some((n) => n.type === "PART");
    const hasChapters = topLevel.some((n) => n.type === "CHAPTER");

    const result: StructuredManuscript = {
      title: project.title,
      author: project.author,
    };

    if (hasParts) {
      result.parts = topLevel
        .filter((n) => n.type === "PART")
        .map((part) => {
          const partChildren = childrenMap.get(part.id) ?? [];
          return {
            title: part.title,
            chapters: partChildren
              .filter((c) => c.type === "CHAPTER")
              .map(buildChapter),
          };
        });
    } else if (hasChapters) {
      result.chapters = topLevel
        .filter((n) => n.type === "CHAPTER")
        .map(buildChapter);
    } else {
      result.chapters = [
        {
          title: project.title,
          scenes: topLevel.filter((n) => n.type === "SCENE").map(buildScene),
        },
      ];
    }

    return result;
  }
}
