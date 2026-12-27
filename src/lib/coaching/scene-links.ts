/** A relationship between a scene and a story object, whichever end each one is on. */
export interface RelationshipEnds {
  fromObjectId: string | null;
  fromNodeId: string | null;
  toObjectId: string | null;
  toNodeId: string | null;
}

export interface SceneObjectLink {
  sceneId: string;
  objectId: string;
}

export function sceneObjectLinks(relationships: RelationshipEnds[]): SceneObjectLink[] {
  return relationships.flatMap((rel) => {
    const sceneId = rel.fromNodeId ?? rel.toNodeId;
    const objectId = rel.fromObjectId ?? rel.toObjectId;
    return sceneId && objectId ? [{ sceneId, objectId }] : [];
  });
}

export function objectIdsByScene(links: SceneObjectLink[]): Map<string, Set<string>> {
  return groupIds(links.map((link) => [link.sceneId, link.objectId]));
}

export function sceneIdsByObject(links: SceneObjectLink[]): Map<string, Set<string>> {
  return groupIds(links.map((link) => [link.objectId, link.sceneId]));
}

function groupIds(pairs: [key: string, id: string][]): Map<string, Set<string>> {
  const groups = new Map<string, Set<string>>();
  for (const [key, id] of pairs) {
    const group = groups.get(key);
    if (group) group.add(id);
    else groups.set(key, new Set([id]));
  }
  return groups;
}
