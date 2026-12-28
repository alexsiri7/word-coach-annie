import { objectIdsByScene, type SceneObjectLink } from "@/lib/coaching/scene-links";

export type PlotlineStatus = "advancing" | "mentioned" | "dormant";

export interface PlotlineIndicator {
  id: string;
  name: string;
  status: PlotlineStatus;
  lastSeenTitle?: string;
}

export interface ScenePlotThreadStatus {
  sceneId: string;
  sceneTitle: string;
  indicators: PlotlineIndicator[];
}

export interface OrderableOutlineNode {
  id: string;
  parentId: string | null;
  orderIndex: number;
}

export interface OutlineNodeInfo extends OrderableOutlineNode {
  type: string;
  title: string;
}

/** Nodes in outline order: depth-first pre-order traversal, siblings by orderIndex. */
export function orderOutlineNodes<T extends OrderableOutlineNode>(nodes: T[]): T[] {
  const childrenMap = new Map<string | null, T[]>();
  for (const node of nodes) {
    const children = childrenMap.get(node.parentId);
    if (children) children.push(node);
    else childrenMap.set(node.parentId, [node]);
  }
  for (const children of childrenMap.values()) {
    children.sort((a, b) => a.orderIndex - b.orderIndex);
  }

  const ordered: T[] = [];
  const visited = new Set<string>();
  function traverse(parentId: string | null) {
    for (const child of childrenMap.get(parentId) ?? []) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      ordered.push(child);
      traverse(child.id);
    }
  }
  traverse(null);
  return ordered;
}

/** Scenes in reading order: depth-first through the outline, siblings by orderIndex. */
export function orderScenes<T extends OrderableOutlineNode & { type: string }>(nodes: T[]): T[] {
  return orderOutlineNodes(nodes).filter((node) => node.type === "SCENE");
}

/**
 * A plotline is "mentioned" in the first scene linked to it, "advancing" in later linked scenes,
 * and "dormant" in every scene after its first that is not linked to it.
 */
export function plotThreadStatuses(
  orderedScenes: { id: string; title: string }[],
  plotlines: { id: string; name: string }[],
  links: SceneObjectLink[],
): ScenePlotThreadStatus[] {
  const plotlineIdsByScene = objectIdsByScene(links);
  const nameById = new Map(plotlines.map((p) => [p.id, p.name]));
  const lastSeenTitleById = new Map<string, string>();

  return orderedScenes.map((scene) => {
    const activeIds = plotlineIdsByScene.get(scene.id) ?? new Set<string>();
    const indicators: PlotlineIndicator[] = [];

    for (const id of activeIds) {
      indicators.push({
        id,
        name: nameById.get(id) ?? "Unknown",
        status: lastSeenTitleById.has(id) ? "advancing" : "mentioned",
      });
    }
    for (const [id, lastSeenTitle] of lastSeenTitleById) {
      if (activeIds.has(id)) continue;
      indicators.push({ id, name: nameById.get(id) ?? "Unknown", status: "dormant", lastSeenTitle });
    }

    for (const id of activeIds) lastSeenTitleById.set(id, scene.title);
    return { sceneId: scene.id, sceneTitle: scene.title, indicators };
  });
}
