import { prisma } from "@/lib/db";
import { getLatestContent } from "@/lib/latest-content";
import { NotFoundError } from "@/lib/controllers/errors";

export interface SceneSearchResult {
  type: "scene";
  id: string;
  title: string;
  parentId: string | null;
  snippet: string;
}

export interface StoryObjectSearchResult {
  type: "story_object";
  id: string;
  name: string;
  objectType: string;
  snippet: string;
}

export interface ProjectSearchResult {
  query: string;
  scenes: SceneSearchResult[];
  storyObjects: StoryObjectSearchResult[];
  totalResults: number;
}

// Repeats until stable so nested/partial tags cannot survive (CodeQL multi-character sanitization).
function stripHtml(html: string): string {
  let text = html;
  let previous;
  do {
    previous = text;
    text = text.replace(/<[^>]+>/g, "");
  } while (text !== previous);
  return text.replace(/&[a-zA-Z]+;/g, " ");
}

function getSnippet(text: string, query: string, contextChars: number = 80): string {
  const lowerText = text.toLowerCase();
  const lowerQuery = query.toLowerCase();
  const idx = lowerText.indexOf(lowerQuery);

  if (idx === -1) return text.slice(0, contextChars * 2) + "...";

  const start = Math.max(0, idx - contextChars);
  const end = Math.min(text.length, idx + query.length + contextChars);

  let snippet = "";
  if (start > 0) snippet += "...";
  snippet += text.slice(start, end);
  if (end < text.length) snippet += "...";

  return snippet;
}

export class SearchController {
  static async searchProject(projectId: string, query: string): Promise<ProjectSearchResult> {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true },
    });
    if (!project) throw new NotFoundError("Project not found");

    const scenes = await prisma.structureNode.findMany({
      where: { projectId, type: "SCENE" },
      select: { id: true, title: true, parentId: true },
    });

    const latestContentMap = await getLatestContent(scenes.map((s) => s.id));

    const sceneResults: SceneSearchResult[] = [];
    const lowerQuery = query.toLowerCase();
    const matchedSceneIds = new Set<string>();

    for (const scene of scenes) {
      const content = latestContentMap.get(scene.id);

      if (content) {
        const plainText = stripHtml(content);
        if (plainText.toLowerCase().includes(lowerQuery)) {
          sceneResults.push({
            type: "scene",
            id: scene.id,
            title: scene.title,
            parentId: scene.parentId,
            snippet: getSnippet(plainText, query),
          });
          matchedSceneIds.add(scene.id);
        }
      }

      if (
        scene.title.toLowerCase().includes(lowerQuery) &&
        !matchedSceneIds.has(scene.id)
      ) {
        sceneResults.push({
          type: "scene",
          id: scene.id,
          title: scene.title,
          parentId: scene.parentId,
          snippet: `Title match: ${scene.title}`,
        });
        matchedSceneIds.add(scene.id);
      }
    }

    const storyObjects = await prisma.storyObject.findMany({
      where: { projectId },
      select: { id: true, name: true, type: true, description: true },
    });

    const objectResults: StoryObjectSearchResult[] = [];

    for (const obj of storyObjects) {
      const nameMatch = obj.name.toLowerCase().includes(lowerQuery);
      const descMatch = obj.description.toLowerCase().includes(lowerQuery);

      if (nameMatch || descMatch) {
        objectResults.push({
          type: "story_object",
          id: obj.id,
          name: obj.name,
          objectType: obj.type,
          snippet: descMatch
            ? getSnippet(obj.description, query)
            : `Name match: ${obj.name}`,
        });
      }
    }

    return {
      query,
      scenes: sceneResults,
      storyObjects: objectResults,
      totalResults: sceneResults.length + objectResults.length,
    };
  }
}
