import { prisma } from "@/lib/db";
import { getLatestContent } from "@/lib/latest-content";
import { ForbiddenError, UserFacingError } from "@/lib/controllers/errors";
import { isHiddenOutlineScene } from "@/lib/outline-tree";
import {
  CONSISTENCY_BUDGET,
  CROSS_REFERENCE_BUDGET,
  CROSS_REFERENCE_INSTRUCTIONS,
  MANUSCRIPT_BUDGET,
  VOICE_BUDGET,
  excerptScenes,
  htmlToText,
  targetSceneIds,
  type SceneExcerpt,
} from "@/lib/coaching/context";
import { orderOutlineNodes, orderScenes, plotThreadStatuses, type ScenePlotThreadStatus } from "@/lib/coaching/plot-threads";
import { adjacentScenes, relatedElements } from "@/lib/coaching/scene-focus";
import { objectIdsByScene, sceneIdsByObject, sceneObjectLinks } from "@/lib/coaching/scene-links";

async function loadOrderedScenes(projectId: string) {
  const nodes = await prisma.structureNode.findMany({
    where: { projectId },
    orderBy: { orderIndex: "asc" },
    select: {
      id: true,
      type: true,
      title: true,
      parentId: true,
      orderIndex: true,
      status: true,
      parent: { select: { title: true } },
    },
  });
  return orderScenes(nodes);
}

// ─── Plot Thread Status ─────────────────────────────────────────────────────

export async function getPlotThreadStatus(projectId: string): Promise<ScenePlotThreadStatus[]> {
  const plotlines = await prisma.storyObject.findMany({
    where: { projectId, type: "PLOTLINE" },
    select: { id: true, name: true },
  });

  if (plotlines.length === 0) return [];

  const scenes = await loadOrderedScenes(projectId);
  if (scenes.length === 0) return [];

  const plotlineIds = plotlines.map((p) => p.id);
  const sceneIds = scenes.map((s) => s.id);

  const relationships = await prisma.relationship.findMany({
    where: {
      OR: [
        { fromObjectId: { in: plotlineIds }, toNodeId: { in: sceneIds } },
        { fromNodeId: { in: sceneIds }, toObjectId: { in: plotlineIds } },
      ],
    },
    select: {
      fromObjectId: true,
      fromNodeId: true,
      toObjectId: true,
      toNodeId: true,
    },
  });

  return plotThreadStatuses(scenes, plotlines, sceneObjectLinks(relationships));
}

// ─── Scene Focus ─────────────────────────────────────────────────────────────

export async function getSceneFocus(
  sceneId: string,
  { excludeOutlineScenes = false }: { excludeOutlineScenes?: boolean } = {},
) {
  const scene = await prisma.structureNode.findUnique({
    where: { id: sceneId },
    include: { project: { select: { title: true, id: true } } },
  });
  if (!scene) throw new UserFacingError("Scene not found");
  if (excludeOutlineScenes && isHiddenOutlineScene(scene)) throw new ForbiddenError("Forbidden");

  const orderedScenes = await loadOrderedScenes(scene.projectId);
  const siblings = excludeOutlineScenes
    ? orderedScenes.filter((s) => !isHiddenOutlineScene(s))
    : orderedScenes;

  const version = await prisma.contentVersion.findFirst({
    where: { nodeId: sceneId },
    orderBy: { createdAt: "desc" },
    select: { wordCount: true },
  });

  let chapterTitle = null;
  if (scene.parentId) {
    const parent = await prisma.structureNode.findUnique({
      where: { id: scene.parentId },
      select: { title: true },
    });
    chapterTitle = parent?.title || null;
  }

  // Related elements
  const relationships = await prisma.relationship.findMany({
    where: { OR: [{ fromNodeId: sceneId }, { toNodeId: sceneId }] },
    include: {
      fromObject: true,
      toObject: true,
      fromWorldObject: true,
      toWorldObject: true,
    },
  });

  // Annotations
  const annotations = await prisma.annotation.findMany({
    where: { nodeId: sceneId },
    orderBy: { createdAt: "desc" },
  });

  return {
    scene: {
      id: scene.id,
      title: scene.title,
      synopsis: scene.synopsis,
      status: scene.status,
      projectId: scene.projectId,
      projectTitle: scene.project.title,
      chapterTitle,
      wordCount: version?.wordCount || 0,
      ...adjacentScenes(siblings, sceneId),
    },
    relatedElements: relatedElements(relationships),
    annotations: annotations.map((a) => ({
      id: a.id,
      content: a.content,
      resolved: a.resolved,
      selectedText: a.selectedText,
    })),
    timelineScenes: siblings.map((s) => ({
      id: s.id,
      title: s.title,
      status: s.status,
      orderIndex: s.orderIndex,
      chapterTitle: s.parent?.title ?? undefined,
    })),
  };
}

// ─── Manuscript Context ──────────────────────────────────────────────────────

export async function getManuscriptContext(projectId: string) {
  const [project, nodes, storyObjects, relationships] = await Promise.all([
    prisma.project.findUnique({ where: { id: projectId } }),
    prisma.structureNode.findMany({
      where: { projectId },
      orderBy: { orderIndex: "asc" },
    }),
    prisma.storyObject.findMany({
      where: { projectId },
      select: { id: true, type: true, name: true, description: true, role: true },
    }),
    prisma.relationship.findMany({
      where: {
        OR: [
          { fromObject: { projectId } },
          { toObject: { projectId } },
        ],
      },
      include: {
        fromObject: { select: { name: true, type: true } },
        toObject: { select: { name: true, type: true } },
      },
      take: MANUSCRIPT_BUDGET.relationships,
    }),
  ]);

  if (!project) throw new UserFacingError("Project not found");

  const orderedNodes = orderOutlineNodes(nodes);
  const chapterIds = new Set(orderedNodes.filter((n) => n.type === "CHAPTER").map((n) => n.id));
  const scenes = orderedNodes.filter((n) => n.type === "SCENE");
  const contentByNode = await getLatestContent(scenes.map((s) => s.id));

  const formatScene = (s: (typeof scenes)[number], indent: string) => {
    const content = contentByNode.get(s.id) || "";
    const preview = htmlToText(content, MANUSCRIPT_BUDGET.previewChars);
    return `${indent}Scene: ${s.title} [${s.status}]${s.synopsis ? ` — ${s.synopsis}` : ""}${preview ? `\n${indent}  Content preview: ${preview}...` : ""}`;
  };

  const outlineWithContent = orderedNodes
    .flatMap((node) => {
      if (node.type === "CHAPTER") {
        const chScenes = scenes
          .filter((s) => s.parentId === node.id)
          .map((s) => formatScene(s, "    "))
          .join("\n");
        return [`Chapter: ${node.title}${node.synopsis ? ` — ${node.synopsis}` : ""}\n${chScenes}`];
      }
      if (node.type === "SCENE" && (!node.parentId || !chapterIds.has(node.parentId))) {
        return [formatScene(node, "")];
      }
      return [];
    })
    .join("\n\n");

  const characters = storyObjects
    .filter((o) => o.type === "CHARACTER")
    .map((o) => `${o.name}${o.role ? ` (${o.role})` : ""}${o.description ? `: ${o.description.slice(0, MANUSCRIPT_BUDGET.descriptionChars)}` : ""}`)
    .join("\n");

  const plotlines = storyObjects
    .filter((o) => o.type === "PLOTLINE")
    .map((o) => `${o.name}${o.description ? `: ${o.description.slice(0, MANUSCRIPT_BUDGET.descriptionChars)}` : ""}`)
    .join("\n");

  const relationshipsText = relationships
    .filter((r) => r.fromObject && r.toObject)
    .map((r) => `${r.fromObject!.name} → ${r.toObject!.name}: ${r.type}`)
    .join("\n");

  return {
    project: { id: project.id, title: project.title, genre: project.genre },
    outlineWithContent,
    characters,
    plotlines,
    relationships: relationshipsText,
  };
}

// ─── Consistency Context ─────────────────────────────────────────────────────

export async function getConsistencyContext(projectId: string, focusSceneId?: string) {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { title: true },
  });
  if (!project) throw new UserFacingError("Project not found");

  const characters = await prisma.storyObject.findMany({
    where: { projectId, type: "CHARACTER" },
    select: { id: true, name: true, description: true, notes: true, role: true },
  });

  if (characters.length === 0) return { project, characters: [], scenes: [] };

  const scenes = await loadOrderedScenes(projectId);

  const contentByScene = await getLatestContent(targetSceneIds(scenes, focusSceneId, CONSISTENCY_BUDGET));

  return {
    project,
    characters: characters.map((c) => ({
      id: c.id,
      name: c.name,
      role: c.role,
      description: c.description?.slice(0, CONSISTENCY_BUDGET.descriptionChars) || null,
      notes: c.notes?.slice(0, CONSISTENCY_BUDGET.notesChars) || null,
    })),
    scenes: excerptScenes(scenes, contentByScene, CONSISTENCY_BUDGET),
  };
}

// ─── Story Bible Cross-Reference ────────────────────────────────────────────

export interface StoryBibleEntry {
  id: string;
  type: string;
  name: string;
  description: string | null;
  notes: string | null;
  role: string | null;
  tags: string[];
  linkedSceneIds: string[];
}

export interface CrossReferenceScene extends SceneExcerpt {
  linkedObjectIds: string[];
}

export async function getStoryBibleCrossReference(projectId: string, sceneId?: string) {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { title: true },
  });
  if (!project) throw new UserFacingError("Project not found");

  // Fetch ALL story object types — not just characters
  const storyObjects = await prisma.storyObject.findMany({
    where: { projectId },
    select: { id: true, type: true, name: true, description: true, notes: true, role: true, tags: true },
  });

  if (storyObjects.length === 0) return { project, storyObjects: [], scenes: [], instructions: "" };

  const scenes = await loadOrderedScenes(projectId);

  const targetIds = targetSceneIds(scenes, sceneId, CROSS_REFERENCE_BUDGET);

  // Fetch relationships to map objects ↔ scenes
  const objectIds = storyObjects.map((o) => o.id);
  const relationships = await prisma.relationship.findMany({
    where: {
      OR: [
        { fromObjectId: { in: objectIds }, toNodeId: { in: targetIds } },
        { fromNodeId: { in: targetIds }, toObjectId: { in: objectIds } },
      ],
    },
    select: { fromObjectId: true, fromNodeId: true, toObjectId: true, toNodeId: true },
  });

  const links = sceneObjectLinks(relationships);
  const objectToScenes = sceneIdsByObject(links);
  const sceneToObjects = objectIdsByScene(links);

  const contentByScene = await getLatestContent(targetIds);
  const scenesWithContent: CrossReferenceScene[] = excerptScenes(scenes, contentByScene, CROSS_REFERENCE_BUDGET)
    .map((excerpt) => ({ ...excerpt, linkedObjectIds: Array.from(sceneToObjects.get(excerpt.id) ?? []) }));

  const storyBibleEntries: StoryBibleEntry[] = storyObjects.map((o) => ({
    id: o.id,
    type: o.type,
    name: o.name,
    description: o.description?.slice(0, CROSS_REFERENCE_BUDGET.descriptionChars) || null,
    notes: o.notes?.slice(0, CROSS_REFERENCE_BUDGET.notesChars) || null,
    role: o.role,
    tags: o.tags ? (typeof o.tags === "string" ? (o.tags as string).split(",").map((t: string) => t.trim()) : o.tags as string[]) : [],
    linkedSceneIds: Array.from(objectToScenes.get(o.id) ?? []),
  }));

  return {
    project,
    storyObjects: storyBibleEntries,
    scenes: scenesWithContent,
    instructions: CROSS_REFERENCE_INSTRUCTIONS,
  };
}

// ─── Voice Context ───────────────────────────────────────────────────────────

export async function getVoiceContext(projectId: string, sceneId: string) {
  // Verify the scene belongs to the project before fetching any content
  const sceneNode = await prisma.structureNode.findFirst({
    where: { id: sceneId, projectId },
    select: { id: true },
  });
  if (!sceneNode) {
    throw new UserFacingError("Scene not found in this project");
  }

  const sceneRelationships = await prisma.relationship.findMany({
    where: { OR: [{ fromNodeId: sceneId }, { toNodeId: sceneId }] },
    select: { fromObjectId: true, toObjectId: true },
  });

  const linkedObjectIds = new Set<string>();
  for (const rel of sceneRelationships) {
    if (rel.fromObjectId) linkedObjectIds.add(rel.fromObjectId);
    if (rel.toObjectId) linkedObjectIds.add(rel.toObjectId);
  }

  const characters = linkedObjectIds.size > 0
    ? await prisma.storyObject.findMany({
        where: { id: { in: Array.from(linkedObjectIds) }, type: "CHARACTER", projectId },
        select: { id: true, name: true, description: true, notes: true, role: true },
      })
    : [];

  // Get scene text
  const version = await prisma.contentVersion.findFirst({
    where: { nodeId: sceneId },
    orderBy: { createdAt: "desc" },
    select: { content: true },
  });
  const sceneText = version?.content ? htmlToText(version.content, VOICE_BUDGET.sceneChars) : "";

  return {
    characters: characters.map((c) => ({
      id: c.id,
      name: c.name,
      role: c.role,
      description: c.description?.slice(0, VOICE_BUDGET.descriptionChars) || null,
      notes: c.notes?.slice(0, VOICE_BUDGET.notesChars) || null,
    })),
    sceneText,
  };
}
