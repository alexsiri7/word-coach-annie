import {
  idbGet,
  idbPut,
  idbDelete,
  idbGetAll,
  idbGetNodesByProject,
  idbGetContentByNode,
  idbGetStoryObjectsByProject,
  idbGetAnnotationsByNode,
  type AnnieDBSchema,
} from "./idb";
import type { OutlineNode, SceneStatus, StructureNodeType } from "@/lib/types";
import { ACCESSIBLE_PROJECT_IDS_MAX } from "@/lib/constants";
import { logger } from "@/lib/logger";
import { apiPath } from "@/lib/api-path";
import { offlineCacheReadable } from "@/hooks/use-auth";

// ─── Cache Writers ─────────────────────────────────────────────────────────

/** Persist projects into IndexedDB after a successful fetch. */
export async function cacheProjects(
  projects: AnnieDBSchema["projects"]["value"][]
): Promise<void> {
  for (const p of projects) {
    await idbPut("projects", p);
  }
}

/** Persist a flat list of structure nodes (from an OutlineNode tree) into IndexedDB. */
export async function cacheStructureNodes(tree: OutlineNode[]): Promise<void> {
  const flat = flattenTree(tree);
  for (const n of flat) {
    await idbPut("structureNodes", n);
  }
}

/** Persist a single content version into IndexedDB. */
export async function cacheContentVersion(
  version: AnnieDBSchema["contentVersions"]["value"]
): Promise<void> {
  await idbPut("contentVersions", version);
}

/** Persist story objects into IndexedDB after a successful fetch. */
export async function cacheStoryObjects(
  objects: AnnieDBSchema["storyObjects"]["value"][]
): Promise<void> {
  for (const o of objects) {
    await idbPut("storyObjects", o);
  }
}

// ─── Cache Readers ─────────────────────────────────────────────────────────
// Each reader waits for offlineCacheReadable, so a previous user's leftovers
// are cleared before they could be shown, and reads nothing when they can't be.

/** Return all cached projects from IndexedDB. */
export async function getCachedProjects(): Promise<
  AnnieDBSchema["projects"]["value"][]
> {
  if (!(await offlineCacheReadable())) return [];
  return idbGetAll("projects");
}

/** Return one cached project from IndexedDB. */
export async function getCachedProject(
  projectId: string
): Promise<AnnieDBSchema["projects"]["value"] | undefined> {
  if (!(await offlineCacheReadable())) return undefined;
  return idbGet("projects", projectId);
}

/** Rebuild an OutlineNode tree from cached flat structure nodes. */
export async function getCachedOutline(
  projectId: string
): Promise<OutlineNode[]> {
  if (!(await offlineCacheReadable())) return [];
  const nodes = await idbGetNodesByProject(projectId);
  return buildTree(nodes);
}

/** Return the latest cached content version for a node (by createdAt). */
export async function getCachedContent(
  nodeId: string
): Promise<AnnieDBSchema["contentVersions"]["value"] | undefined> {
  if (!(await offlineCacheReadable())) return undefined;
  const versions = await idbGetContentByNode(nodeId);
  if (versions.length === 0) return undefined;
  return versions.reduce((latest, v) =>
    new Date(v.createdAt) > new Date(latest.createdAt) ? v : latest
  );
}

/** Return all cached story objects for a project. */
export async function getCachedStoryObjects(
  projectId: string
): Promise<AnnieDBSchema["storyObjects"]["value"][]> {
  if (!(await offlineCacheReadable())) return [];
  return idbGetStoryObjectsByProject(projectId);
}

// ─── Cache Eviction ────────────────────────────────────────────────────────

/**
 * Remove a project the user can no longer read from the offline cache.
 * The project record goes last: reconciliation keys on it, so an interrupted
 * eviction is finished by the next one. pendingOps stay — they are the user's
 * own unsynced edits and surface in the failed-ops UI when replay is refused.
 */
export async function evictCachedProject(projectId: string): Promise<void> {
  for (const node of await idbGetNodesByProject(projectId)) {
    for (const v of await idbGetContentByNode(node.id)) {
      await idbDelete("contentVersions", v.id);
    }
    for (const a of await idbGetAnnotationsByNode(node.id)) {
      await idbDelete("annotations", a.id);
    }
    await idbDelete("structureNodes", node.id);
  }
  for (const o of await idbGetStoryObjectsByProject(projectId)) {
    await idbDelete("storyObjects", o.id);
  }
  await idbDelete("projects", projectId);
}

/**
 * Evict cached projects the user has lost access to. `listedIds` are the
 * projects the server just listed; the project list is owner-only and
 * paginated, so every other cached id is checked with the server before
 * eviction rather than assumed lost.
 */
export async function reconcileCachedProjects(listedIds: string[]): Promise<void> {
  const listed = new Set(listedIds);
  const unlisted = (await getCachedProjects())
    .map((p) => p.id)
    .filter((id) => !listed.has(id));

  for (let i = 0; i < unlisted.length; i += ACCESSIBLE_PROJECT_IDS_MAX) {
    const batch = unlisted.slice(i, i + ACCESSIBLE_PROJECT_IDS_MAX);
    try {
      await evictInaccessible(batch);
    } catch (err) {
      logger.error("[offline] Access check for cached projects failed", err);
    }
  }
}

async function evictInaccessible(ids: string[]): Promise<void> {
  const res = await fetch(
    apiPath`/api/projects/accessible?ids=${ids.join(",")}`
  );
  if (!res.ok) throw new Error(`status ${res.status}`);
  const { accessibleIds } = (await res.json()) as { accessibleIds: string[] };
  const accessible = new Set(accessibleIds);
  for (const id of ids) {
    if (accessible.has(id)) continue;
    try {
      await evictCachedProject(id);
    } catch (err) {
      logger.error(`[offline] Failed to evict cached project ${id}`, err);
    }
  }
}

// ─── Internal Helpers ──────────────────────────────────────────────────────

/** Flatten an OutlineNode tree into StructureNode-compatible records (no children/plotIndicators/hasNewFeedback). */
function flattenTree(
  nodes: OutlineNode[]
): AnnieDBSchema["structureNodes"]["value"][] {
  return nodes.flatMap((n) => {
    const { children, plotIndicators: _plotIndicators, hasNewFeedback: _hasNewFeedback, ...node } = n;
    return [node, ...flattenTree(children)];
  });
}

/** Rebuild an OutlineNode tree from flat structure-node records. */
function buildTree(
  nodes: AnnieDBSchema["structureNodes"]["value"][]
): OutlineNode[] {
  const map = new Map<string, OutlineNode>();
  const roots: OutlineNode[] = [];

  // First pass: create OutlineNode shells
  for (const n of nodes) {
    map.set(n.id, {
      ...n,
      type: n.type as StructureNodeType,
      status: n.status as SceneStatus,
      children: [],
    });
  }

  // Second pass: attach children
  for (const n of map.values()) {
    if (n.parentId && map.has(n.parentId)) {
      map.get(n.parentId)!.children.push(n);
    } else {
      roots.push(n);
    }
  }

  // Sort children by orderIndex
  for (const n of map.values()) {
    n.children.sort((a, b) => a.orderIndex - b.orderIndex);
  }
  roots.sort((a, b) => a.orderIndex - b.orderIndex);

  return roots;
}
