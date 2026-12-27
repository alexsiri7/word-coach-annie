interface SceneRef {
  id: string;
  title: string;
}

export function adjacentScenes(
  scenes: SceneRef[],
  sceneId: string,
): { prevScene: SceneRef | null; nextScene: SceneRef | null } {
  const index = scenes.findIndex((s) => s.id === sceneId);
  return {
    prevScene: toSceneRef(scenes[index - 1]),
    nextScene: toSceneRef(scenes[index + 1]),
  };
}

function toSceneRef(scene: SceneRef | undefined): SceneRef | null {
  return scene ? { id: scene.id, title: scene.title } : null;
}

export interface RelatedElement {
  id: string;
  type: string;
  name: string;
  description: string | null;
  role: string | null;
  source: "project" | "universe";
}

type WorldElement = Omit<RelatedElement, "role" | "source">;
type StoryElement = Omit<RelatedElement, "source">;

export interface SceneRelationship {
  fromObject: StoryElement | null;
  toObject: StoryElement | null;
  fromWorldObject: WorldElement | null;
  toWorldObject: WorldElement | null;
}

/** The project and universe elements linked to a scene, each listed once however many relationships it has. */
export function relatedElements(relationships: SceneRelationship[]): RelatedElement[] {
  const elements = new Map<string, RelatedElement>();

  function add({ id, type, name, description }: WorldElement, role: string | null, source: RelatedElement["source"]) {
    if (!elements.has(id)) elements.set(id, { id, type, name, description, role, source });
  }

  for (const rel of relationships) {
    const storyObject = rel.fromObject ?? rel.toObject;
    if (storyObject) add(storyObject, storyObject.role, "project");
    const worldObject = rel.fromWorldObject ?? rel.toWorldObject;
    if (worldObject) add(worldObject, null, "universe");
  }
  return [...elements.values()];
}
