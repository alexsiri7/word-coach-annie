/** What each kind of coaching context may hold: scene counts, and characters per piece of text. */
export const MANUSCRIPT_BUDGET = { relationships: 30, previewChars: 300, descriptionChars: 200 };
export const CONSISTENCY_BUDGET = { scenes: 20, sceneChars: 800, descriptionChars: 300, notesChars: 200 };
export const CROSS_REFERENCE_BUDGET = { scenes: 15, sceneChars: 2000, descriptionChars: 600, notesChars: 400 };
export const VOICE_BUDGET = { sceneChars: 1500, descriptionChars: 400, notesChars: 200 };

/** Scenes with no more text than this are left out: there is too little prose to check. */
export const MIN_SCENE_CHARS = 50;

/** Strip HTML comments and tags (linear comment scan + repeat-until-stable tag strip), collapse whitespace, and truncate. */
export function htmlToText(html: string, limit: number): string {
  let text = html;
  while (true) {
    const start = text.indexOf("<!--");
    if (start === -1) break;
    const end = text.indexOf("-->", start + 4);
    if (end === -1) {
      text = text.slice(0, start);
      break;
    }
    text = text.slice(0, start) + text.slice(end + 3);
  }
  let previous: string;
  do {
    previous = text;
    text = text.replace(/<[^>]+>/g, " ");
  } while (text !== previous);
  return text.replace(/\s+/g, " ").trim().slice(0, limit);
}

/** The one scene asked for, or the first scenes the budget allows. */
export function targetSceneIds(
  scenes: { id: string }[],
  focusSceneId: string | undefined,
  budget: { scenes: number },
): string[] {
  return focusSceneId ? [focusSceneId] : scenes.slice(0, budget.scenes).map((s) => s.id);
}

export interface SceneExcerpt {
  id: string;
  title: string;
  content: string;
}

/** Plain-text excerpts, in scene order, of the scenes that have content in `contentById` and enough prose to check. */
export function excerptScenes(
  scenes: { id: string; title: string }[],
  contentById: Map<string, string>,
  budget: { sceneChars: number },
): SceneExcerpt[] {
  return scenes
    .map(({ id, title }) => ({ id, title, content: htmlToText(contentById.get(id) ?? "", budget.sceneChars) }))
    .filter((excerpt) => excerpt.content.length > MIN_SCENE_CHARS);
}

export const CROSS_REFERENCE_INSTRUCTIONS = `## Cross-Reference Instructions

Compare each story object's defined attributes against how they appear in the prose.
For each mismatch found, report:
- **Object**: which story object (name, type, ID)
- **Attribute**: what differs (e.g. hair color, location description, timeline event)
- **Story Bible says**: the value from the story object definition
- **Prose says**: what the scene text states
- **Scene**: which scene contains the discrepancy (title, ID)
- **Severity**: CRITICAL (reader-facing contradiction), MAJOR (notable inconsistency), MINOR (trivial difference)

IMPORTANT: Do NOT decide which version is correct. Present both versions and ask the author which is the source of truth. Never silently overwrite either the prose or the story object.

After presenting mismatches, offer these resolution options for each:
1. **Update story object** → use \`update_story_object\` to sync the bible to match the prose
2. **Flag scene for revision** → use \`add_annotation\` on the scene to mark the prose for editing
3. **Keep both** → the difference is intentional (e.g. unreliable narrator, character growth)`;
