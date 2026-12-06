import { prisma } from "@/lib/db";
import { htmlToMarkdown, type MarkdownOptions } from "@/lib/html-to-markdown";
import { buildOutlineTree, type OutlineNode } from "@/lib/outline-tree";
import { NotFoundError } from "@/lib/controllers/errors";

export interface ManuscriptExportOptions extends MarkdownOptions {
  includeSynopsis?: boolean;
  includeNodeSynopsis?: boolean;
  includeSceneBreaks?: boolean;
  chapterNumbering?: boolean;
}

export function sanitizeExportFilename(title: string): string {
  return title.replace(/[^a-zA-Z0-9]/g, "_");
}

export function formatFullManuscript(
  project: { title: string; author: string; synopsis: string; genre: string },
  outline: OutlineNode[],
  options: ManuscriptExportOptions = {},
): string {
  const includeSynopsis = options.includeSynopsis ?? true;
  const includeNodeSynopsis = options.includeNodeSynopsis ?? false;
  const includeSceneBreaks = options.includeSceneBreaks ?? true;
  const chapterNumbering = options.chapterNumbering ?? true;

  const lines: string[] = [];

  lines.push(`# ${project.title}`);
  if (project.author) lines.push(`\n*by ${project.author}*`);
  if (project.genre) lines.push(`\n**Genre:** ${project.genre}`);
  if (includeSynopsis && project.synopsis) lines.push(`\n> ${project.synopsis}`);
  lines.push("\n---\n");

  let chapterNum = 0;

  function renderNode(node: OutlineNode) {
    if (node.type === "PART") {
      lines.push(`\n# ${node.title}\n`);
      if (includeNodeSynopsis && node.synopsis) {
        lines.push(`> ${node.synopsis}\n`);
      }
      for (const child of node.children) renderNode(child);
    } else if (node.type === "CHAPTER") {
      chapterNum++;
      const heading = chapterNumbering
        ? `\n## Chapter ${chapterNum}: ${node.title}\n`
        : `\n## ${node.title}\n`;
      lines.push(heading);
      if (includeNodeSynopsis && node.synopsis) {
        lines.push(`> ${node.synopsis}\n`);
      }
      for (const child of node.children) renderNode(child);
    } else if (node.type === "SCENE") {
      if (includeNodeSynopsis && node.synopsis) {
        lines.push(`*${node.synopsis}*\n`);
      }
      if (node.content) {
        const md = htmlToMarkdown(node.content, options);
        if (md) {
          lines.push(md);
          lines.push(includeSceneBreaks ? "\n\n---\n" : "\n");
        }
      }
    }
  }

  for (const node of outline) renderNode(node);

  return lines.join("\n").replace(/\n{4,}/g, "\n\n\n");
}

export function formatChapters(
  outline: OutlineNode[],
  options: ManuscriptExportOptions = {},
): { filename: string; content: string }[] {
  const includeSynopsis = options.includeSynopsis ?? true;
  const includeSceneBreaks = options.includeSceneBreaks ?? true;
  const chapterNumbering = options.chapterNumbering ?? true;

  const chapters: { filename: string; content: string }[] = [];
  let chapterNum = 0;

  function collectChapters(nodes: OutlineNode[]) {
    for (const node of nodes) {
      if (node.type === "PART") {
        collectChapters(node.children);
      } else if (node.type === "CHAPTER") {
        chapterNum++;
        const lines: string[] = [];
        const heading = chapterNumbering
          ? `# Chapter ${chapterNum}: ${node.title}`
          : `# ${node.title}`;
        lines.push(heading);
        if (includeSynopsis && node.synopsis) {
          lines.push(`\n> ${node.synopsis}`);
        }
        lines.push("\n");

        for (const scene of node.children) {
          if (scene.type === "SCENE" && scene.content) {
            if (includeSynopsis && scene.synopsis) {
              lines.push(`*${scene.synopsis}*\n`);
            }
            const md = htmlToMarkdown(scene.content, options);
            if (md) {
              lines.push(md);
              lines.push(includeSceneBreaks ? "\n\n---\n" : "\n");
            }
          }
        }

        const safeTitle = sanitizeExportFilename(node.title);
        const numStr = String(chapterNum).padStart(2, "0");
        chapters.push({
          filename: `${numStr}_${safeTitle}.md`,
          content: lines.join("\n").replace(/\n{4,}/g, "\n\n\n"),
        });
      }
    }
  }

  collectChapters(outline);
  return chapters;
}

export async function exportManuscript(
  projectId: string,
  options: ManuscriptExportOptions = {},
): Promise<string> {
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) throw new NotFoundError("Project not found");

  const outline = await buildOutlineTree(projectId);
  return formatFullManuscript(project, outline, options);
}

export async function exportStoryBible(projectId: string): Promise<string> {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true, title: true },
  });
  if (!project) throw new NotFoundError("Project not found");

  const lines: string[] = [];
  lines.push(`# Story Bible: ${project.title}\n`);

  const storyObjects = await prisma.storyObject.findMany({
    where: { projectId },
    orderBy: [{ type: "asc" }, { name: "asc" }],
  });

  const grouped: Record<string, typeof storyObjects> = {};
  for (const obj of storyObjects) {
    if (!grouped[obj.type]) grouped[obj.type] = [];
    grouped[obj.type].push(obj);
  }

  const typeLabels: Record<string, string> = {
    CHARACTER: "Characters",
    LOCATION: "Locations",
    PLOTLINE: "Plotlines",
    WORLD_ELEMENT: "World Elements",
    NOTE: "Notes",
  };

  for (const [type, label] of Object.entries(typeLabels)) {
    const objects = grouped[type];
    if (!objects || objects.length === 0) continue;

    lines.push(`\n## ${label}\n`);
    for (const obj of objects) {
      lines.push(`### ${obj.name}\n`);
      if (obj.role) lines.push(`**Role:** ${obj.role}\n`);
      if (obj.tags) lines.push(`**Tags:** ${obj.tags}\n`);
      if (obj.description) lines.push(`${obj.description}\n`);
      if (obj.notes) lines.push(`*Notes:* ${obj.notes}\n`);
      lines.push("");
    }
  }

  const nodeIds = (
    await prisma.structureNode.findMany({
      where: { projectId },
      select: { id: true },
    })
  ).map((n) => n.id);
  const objectIds = storyObjects.map((o) => o.id);

  const projectRelationships = await prisma.relationship.findMany({
    where: {
      OR: [
        { fromNodeId: { in: nodeIds } },
        { toNodeId: { in: nodeIds } },
        { fromObjectId: { in: objectIds } },
        { toObjectId: { in: objectIds } },
      ],
    },
    include: {
      fromNode: true,
      fromObject: true,
      toNode: true,
      toObject: true,
    },
  });

  if (projectRelationships.length > 0) {
    lines.push(`\n## Relationships\n`);
    for (const rel of projectRelationships) {
      const fromName = rel.fromNode?.title || rel.fromObject?.name || "?";
      const toName = rel.toNode?.title || rel.toObject?.name || "?";
      const label = rel.label ? ` (${rel.label})` : "";
      lines.push(
        `- ${fromName} **${rel.type.toLowerCase().replace(/_/g, " ")}** ${toName}${label}`,
      );
    }
    lines.push("");
  }

  return lines.join("\n");
}

export async function exportUniverse(universeId: string): Promise<string> {
  const universe = await prisma.universe.findUnique({
    where: { id: universeId },
    include: {
      worldObjects: {
        include: {
          timeline: {
            orderBy: { orderIndex: "asc" },
          },
        },
        orderBy: [{ type: "asc" }, { name: "asc" }],
      },
    },
  });

  if (!universe) throw new NotFoundError("Universe not found");

  const lines: string[] = [];
  lines.push(`# Universe: ${universe.title}\n`);
  if (universe.description) lines.push(`> ${universe.description}\n`);
  lines.push("---\n");

  const grouped: Record<string, typeof universe.worldObjects> = {};
  for (const obj of universe.worldObjects) {
    if (!grouped[obj.type]) grouped[obj.type] = [];
    grouped[obj.type].push(obj);
  }

  const typeLabels: Record<string, string> = {
    CHARACTER: "Characters",
    LOCATION: "Locations",
    WORLD_ELEMENT: "World Elements",
  };

  for (const [type, label] of Object.entries(typeLabels)) {
    const objects = grouped[type];
    if (!objects || objects.length === 0) continue;

    lines.push(`\n## ${label}\n`);
    for (const obj of objects) {
      lines.push(`### ${obj.name}\n`);
      if (obj.description) lines.push(`${obj.description}\n`);
      if (obj.tags) lines.push(`**Tags:** ${obj.tags}\n`);
      if (obj.notes) lines.push(`*Notes:* ${obj.notes}\n`);

      if (obj.timeline.length > 0) {
        lines.push(`\n**Timeline (state history):**\n`);
        for (const entry of obj.timeline) {
          lines.push(`- **${entry.label}**: ${entry.description}`);
        }
        lines.push("");
      }
      lines.push("---\n");
    }
  }

  return lines.join("\n");
}
