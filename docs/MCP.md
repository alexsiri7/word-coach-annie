# MCP Server Reference

Annie exposes a Model Context Protocol (MCP) server with **119 tools** and **17 prompts** for full read/write access to all project data.

## Connection

### Claude Desktop

Add to your `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "word-coach-annie": {
      "command": "docker",
      "args": ["compose", "exec", "-T", "app", "npx", "tsx", "src/mcp/index.ts"],
      "cwd": "/path/to/word-coach-annie"
    }
  }
}
```

### Claude Code CLI

The repo ships `.claude/settings.json` which auto-registers the MCP server and pre-approves all non-destructive tools for Claude Code. Run `claude` from the project root — no manual configuration required.

### HTTP Transport (Web Clients)

Use the HTTP proxy at `POST /api/mcp` (JSON-RPC). See [API.md](API.md) for details.

### Authentication

Over HTTP, `/api/mcp` acts as a user, so each request needs a credential that carries one: an MCP OAuth access token (from the `/oauth/*` flow), a signed-in session, or a personal API token. The shared `API_TOKEN` bearer carries no user, so `/api/mcp` refuses it while auth is enabled; it is only useful with auth disabled for local development. The stdio server needs no credential.

An MCP OAuth access token reaches only `/api/mcp`; any other authenticated route refuses it with 403 `MCP access tokens can only access the MCP endpoint`, except `/api/metrics`, which refuses every bearer other than the API token with 401.

#### Personal API tokens

For another app's backend (for example a game's scene editor), create a token in **Settings → API tokens** and send `Authorization: Bearer annie_pat_…` to `POST /api/mcp`. The server then registers only the scene tools the token's scope allows:

| Scope | Tools |
|-------|-------|
| `read` | `list_projects`, `get_project`, `get_outline`, `read_scene_content`, `get_scene_versions` |
| `write` | the `read` tools plus `write_scene_content`, `update_paragraph`, `insert_beat`, `delete_beat`, `restore_scene_version` |

A `snapshots` or `mark-sent` token cannot reach `/api/mcp` at all; it only posts location snapshots, or marks snapshot annotations sent, over REST.

Other tools are absent from `tools/list`, and calling one fails as an unknown tool. No prompts are registered for a personal token. See [API.md](API.md#personal-api-tokens) for the token endpoints and REST limits.

To enable destructive tools (delete tools), set `MCP_ALLOW_DESTRUCTIVE=true`.

---

## Stale-Write Protection

Read-modify-write tools require a `contentHash` from the corresponding read call. This prevents accidental overwrites when two agents or sessions edit the same data concurrently. Always:

1. Read the resource (`get_project`, `read_scene_content`, `get_story_object`, etc.)
2. Use the returned `contentHash` in your write call
3. If you get a hash mismatch error, re-read and try again

---

## Tools

### Projects

#### `list_projects`
List all writing projects with word counts and metadata.

| Param | Type | Description |
|-------|------|-------------|
| `limit` | number? | Max projects to return (default 20) |
| `offset` | number? | Pagination offset |

---

#### `get_project`
Get a single project's details by ID.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The project ID |

Returns project object including `contentHash` for stale-write protection.

---

#### `create_project`
Create a new writing project.

| Param | Type | Description |
|-------|------|-------------|
| `title` | string | Project title |
| `author` | string? | Author name |
| `synopsis` | string? | Project synopsis |
| `genre` | string? | Genre |
| `projectType` | string? | `FICTION` (default), `ARTICLE_COLLECTION`, `GENERAL` or `GAME` |

---

#### `update_project`
Update a project's metadata.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The project ID |
| `contentHash` | string | Hash from `get_project` |
| `title` | string? | New title |
| `author` | string? | New author name |
| `synopsis` | string? | New synopsis |
| `genre` | string? | New genre |

---

#### `get_project_summary`
Get a structured overview: metadata, node counts by type/status, story object counts, total word count.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The project ID |

---

#### `link_project_to_universe`
Link a project to a universe.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The project ID |
| `universeId` | string | The universe ID |

---

#### `unlink_project_from_universe`
Remove a project's universe link.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The project ID |

---

#### `transfer_story_object_to_universe`
Transfer a project story object into a universe as a world object. Refuses a location that has images or a map — remove them first — or that has game snapshots.

| Param | Type | Description |
|-------|------|-------------|
| `storyObjectId` | string | The story object ID |
| `universeId` | string | The target universe ID |

---

### Structure & Outline

#### `get_outline`
Get the full hierarchical manuscript outline (parts → chapters → scenes) with word counts and statuses.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The project ID |

---

#### `create_node`
Create a new structure node (PART, CHAPTER, or SCENE).

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The project ID |
| `type` | enum | `PART`, `CHAPTER`, or `SCENE` |
| `title` | string | Node title |
| `parentId` | string? | Parent node ID |
| `synopsis` | string? | Brief synopsis |
| `status` | enum? | `OUTLINE`, `DRAFT`, `REVISED`, `FINAL` (default: OUTLINE) |
| `insertAfterIndex` | number? | Insert after this order index |

---

#### `update_node`
Update a structure node's title, synopsis, status, order, or parent.

| Param | Type | Description |
|-------|------|-------------|
| `nodeId` | string | The node ID |
| `contentHash` | string | Hash from `get_outline` |
| `title` | string? | New title |
| `synopsis` | string? | New synopsis |
| `status` | enum? | New status |
| `orderIndex` | number? | New order index |
| `parentId` | string\|null? | New parent (null = top-level) |

---

#### `delete_node`
Delete a structure node and all children, content, and relationships. Requires `MCP_ALLOW_DESTRUCTIVE=true`.

| Param | Type | Description |
|-------|------|-------------|
| `nodeId` | string | The node ID to delete |

---

#### `batch_create_nodes`
Create multiple nodes in one operation (max 50). Nodes are created sequentially so earlier entries can be parents for later ones.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The project ID |
| `nodes` | array | Array of `{ type, title, parentId?, synopsis?, status? }` |

---

#### `batch_update_nodes`
Update multiple nodes in one operation (max 50).

| Param | Type | Description |
|-------|------|-------------|
| `updates` | array | Array of `{ nodeId, title?, synopsis?, status?, orderIndex?, parentId? }` |

---

#### `batch_delete_nodes`
Delete multiple nodes in one operation (max 50). Requires `MCP_ALLOW_DESTRUCTIVE=true`.

| Param | Type | Description |
|-------|------|-------------|
| `nodeIds` | string[] | Array of node IDs to delete |

---

### Scene Content

#### `read_scene_content`
Read the latest content of a scene (HTML), word count, annotations, and `contentHash`.

| Param | Type | Description |
|-------|------|-------------|
| `nodeId` | string | The scene node ID |

---

#### `write_scene_content`
Write new content to a scene. Provide `content` (HTML) or `blocks` (structured beat array). Annie should ONLY use `blocks` with type `BEAT`.

| Param | Type | Description |
|-------|------|-------------|
| `nodeId` | string | The scene node ID |
| `contentHash` | string | Hash from `read_scene_content` |
| `content` | string? | HTML content |
| `blocks` | array? | `[{ type: "CONTENT"\|"BEAT", content: string }]` |

---

#### `update_paragraph`
Patch a single paragraph or beat within a scene by its index. Requires `paragraphContentHash`
to prevent stale overwrites. Use `intent: "editorial"` when correcting the author's existing
words (typos, punctuation, wording fixes) rather than replacing them with AI-generated prose.

| Param | Type | Description |
|-------|------|-------------|
| `nodeId` | string | The scene node ID |
| `index` | number | The paragraph index from the paragraphs array |
| `content` | string | New content for this paragraph (must match existing type: CONTENT or BEAT). When the paragraph is a `<p>` element, text outside `<p>…</p>` is refused |
| `paragraphContentHash` | string | The `contentHash` from `paragraphs[index]` in `read_scene_content` |
| `sceneContentHash` | string? | Optional scene-level `contentHash` from `read_scene_content`. The whole scene is always re-checked against what the tool read before writing; this hash only adds an earlier check against the version you read |
| `intent` | `"editorial"` \| `"creative"` | Optional. `"editorial"` signals the author's words are being corrected — prose-writing guard does not apply. Omit or use `"creative"` for standard behavior. |

---

#### `insert_beat`
Insert a new beat block at a specific position in a scene. Because the payload contains
only beat text (no CONTENT blocks), Annie's prose-writing guard never fires — prefer this
tool over `write_scene_content` when adding structural waypoints without touching prose.

| Param | Type | Description |
|-------|------|-------------|
| `nodeId` | string | The scene node ID |
| `afterParagraphIndex` | number | Scene-level paragraph index (from `read_scene_content` paragraphs array). Each `<p>` element and each BEAT block counts as one paragraph. Use `-1` to insert before all paragraphs. When the target falls inside a CONTENT block, the block is split automatically. |
| `beatContent` | string | The beat text to insert (structural waypoint — not prose) |
| `sceneContentHash` | string? | Optional scene-level `contentHash` from `read_scene_content`. The whole scene is always re-checked against what the tool read before writing; this hash only adds an earlier check against the version you read |

---

#### `delete_beat`
Delete one beat block from a scene by its paragraph index. Prose paragraphs are refused. Creates a
new scene version, so `restore_scene_version` can undo it.

| Param | Type | Description |
|-------|------|-------------|
| `nodeId` | string | The scene node ID |
| `index` | number | The beat's paragraph index from the paragraphs array |
| `paragraphContentHash` | string | The `contentHash` from `paragraphs[index]` in `read_scene_content` |
| `sceneContentHash` | string? | Optional scene-level `contentHash` from `read_scene_content`. The whole scene is always re-checked against what the tool read before writing; this hash only adds an earlier check against the version you read |

---

#### `get_scene_versions`
List version history of a scene (timestamps and word counts).

| Param | Type | Description |
|-------|------|-------------|
| `nodeId` | string | The scene node ID |
| `limit` | number? | Max versions (default 20) |

---

#### `restore_scene_version`
Restore a previous scene version (creates a new version from old content).

| Param | Type | Description |
|-------|------|-------------|
| `nodeId` | string | The scene node ID |
| `versionId` | string | The version ID to restore |

---

### Annotations

#### `add_annotation`
Add an annotation to a node.

| Param | Type | Description |
|-------|------|-------------|
| `nodeId` | string | The node ID |
| `content` | string | Annotation text |
| `range` | string? | Text range (JSON) |
| `selectedText` | string? | The selected text |

---

#### `update_annotation`
Update an existing annotation.

| Param | Type | Description |
|-------|------|-------------|
| `annotationId` | string | The annotation ID |
| `content` | string? | New text |
| `resolved` | boolean? | Mark resolved/unresolved |

---

#### `delete_annotation`
Delete an annotation. Requires `MCP_ALLOW_DESTRUCTIVE=true`.

| Param | Type | Description |
|-------|------|-------------|
| `annotationId` | string | The annotation ID |

---

#### `resolve_annotation`
Resolve or unresolve an annotation.

| Param | Type | Description |
|-------|------|-------------|
| `annotationId` | string | The annotation ID |
| `resolved` | boolean | New resolved state |

---

#### `get_open_annotations`
Get all unresolved annotations, optionally filtered by project.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string? | Filter to a specific project |

---

### Story Objects

#### `list_story_objects`
List story objects with optional filtering. Each project object carries `coverImageId` (its cover location image, or null).

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The project ID |
| `type` | enum? | `CHARACTER`, `LOCATION`, `PLOTLINE`, `WORLD_ELEMENT`, `NOTE` |
| `search` | string? | Search by name (case-insensitive contains) |
| `limit` | number? | Max objects (default 50) |
| `offset` | number? | Pagination offset |

---

#### `get_story_object`
Get a single story object with all details and relationships.

| Param | Type | Description |
|-------|------|-------------|
| `objectId` | string | The story object ID |

---

#### `create_story_object`
Create a new story object.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The project ID |
| `type` | enum | `CHARACTER`, `LOCATION`, `PLOTLINE`, `WORLD_ELEMENT`, `NOTE` |
| `name` | string | Object name |
| `description` | string? | Description |
| `notes` | string? | Additional notes |
| `role` | string? | Role (for characters: protagonist, antagonist, supporting, minor) |
| `tags` | string? | Comma-separated tags |

---

#### `update_story_object`
Update a story object's fields.

| Param | Type | Description |
|-------|------|-------------|
| `objectId` | string | The story object ID |
| `contentHash` | string | Hash from `get_story_object` |
| `name` | string? | New name |
| `description` | string? | New description |
| `notes` | string? | New notes |
| `role` | string\|null? | New role (null to clear) |
| `tags` | string? | New comma-separated tags |

---

#### `delete_story_object`
Delete a story object and all relationships. Requires `MCP_ALLOW_DESTRUCTIVE=true`.

| Param | Type | Description |
|-------|------|-------------|
| `objectId` | string | The story object ID |

---

#### `batch_create_story_objects`
Create multiple story objects in one operation (max 50).

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The project ID |
| `objects` | array | Array of `{ type, name, description?, notes?, role?, tags? }` |

---

#### `batch_update_story_objects`
Update multiple story objects in one operation (max 50).

| Param | Type | Description |
|-------|------|-------------|
| `updates` | array | Array of `{ objectId, name?, description?, notes?, role?, tags? }` |

---

#### `batch_delete_story_objects`
Delete multiple story objects in one operation (max 50). Requires `MCP_ALLOW_DESTRUCTIVE=true`.

| Param | Type | Description |
|-------|------|-------------|
| `objectIds` | string[] | Array of story object IDs |

---

### Location Images

Images attach only to `LOCATION` story objects and are visible only to the project owner. Files live in a private bucket; signed URLs expire after an hour. Storage paths are never returned.

#### `list_location_images`
List a location's images in display order: `id`, `kind`, `caption`, `orderIndex`, `isCover`, `width`, `height`, `bytes`, `sha256` (changes only when the file does), and signed `url` / `thumbUrl`.

| Param | Type | Description |
|-------|------|-------------|
| `storyObjectId` | string | The LOCATION story object ID |

---

#### `add_location_image`
Attach an image from an https URL or base64 data (exactly one). JPEG, PNG, WebP or GIF, at most 20 MB and 25 megapixels; re-encoded to WebP (longest side 2048 px, plus a 400 px thumbnail) with metadata stripped. The first image becomes the cover. URLs must resolve to public addresses. Fails with a retry message if another edit to the same location's images is in progress.

| Param | Type | Description |
|-------|------|-------------|
| `storyObjectId` | string | The LOCATION story object ID |
| `url` | string? | Public https URL of the image |
| `base64` | string? | Image bytes as base64; a `data:image/...;base64,` prefix is allowed |
| `kind` | enum? | `reference` (default), `mood`, `sketch` |
| `caption` | string? | Caption (max 500 characters) |

---

#### `update_location_image`
Change a caption or kind, move an image, or make it the cover. Fails with a retry message if another edit to the same location's images is in progress.

| Param | Type | Description |
|-------|------|-------------|
| `imageId` | string | The location image ID |
| `caption` | string? | New caption |
| `kind` | enum? | `reference`, `mood`, `sketch` |
| `orderIndex` | number? | New position, 0-based; the others shift to make room |
| `isCover` | boolean? | `true` makes this the cover (replacing the previous one); `false` clears it |

---

#### `delete_location_image`
Delete an image and its stored files. Deleting the cover makes the new first image the cover. Fails with a retry message if another edit to the same location's images is in progress. Requires `MCP_ALLOW_DESTRUCTIVE=true`.

| Param | Type | Description |
|-------|------|-------------|
| `imageId` | string | The location image ID |

---

### Location Maps

A location may have one top-down map, visible only to the project owner. Coordinates are metres from the map's top-left corner, y down. An item is `{ id, kind, label, description, x, y, w, h, rotation, points?, storyObjectId?, targetLocationId? }`: `x, y` is its centre, `w, h` its size, `rotation` degrees clockwise about the centre.

| Kind | Shape | Link |
|------|-------|------|
| `object` | rectangle | `storyObjectId` → a WORLD_ELEMENT |
| `character` | circle | `storyObjectId` → a CHARACTER |
| `exit` | door | `targetLocationId` → a LOCATION |
| `area` | polygon: `points`, at least three `[x, y]` pairs relative to the centre, within `±w/2, ±h/2` | — |
| `note` | pin | — |

Links must point into the same project. Reads add `linkName` (the linked object's current name) and `unlinked` (its target was deleted); writes ignore both. An invalid map or item is refused with the first problem and where it is. Writes fail with a retry message if another edit to the same map is in progress.

#### `get_location_map`
Read a location's map with a `contentHash`, or `null` when it has none.

| Param | Type | Description |
|-------|------|-------------|
| `storyObjectId` | string | The LOCATION story object ID |

---

#### `set_location_map`
Create or replace the whole map. Replacing an existing map requires the `contentHash` from `get_location_map`.

| Param | Type | Description |
|-------|------|-------------|
| `storyObjectId` | string | The LOCATION story object ID |
| `map` | object | `{ widthM, heightM, backgroundImageId?, items }` — sizes 1–200 m, at most 500 items, `backgroundImageId` one of the location's images |
| `contentHash` | string? | From `get_location_map`; required once a map exists |

---

#### `upsert_location_map_item`
Add one item, or replace the item with the same `id` in place. Without an `id` the item is appended with a new one. The map must exist.

| Param | Type | Description |
|-------|------|-------------|
| `storyObjectId` | string | The LOCATION story object ID |
| `item` | object | The item; omit `id` to add a new one |

---

#### `delete_location_map_item`
Remove one item from a location's map. Requires `MCP_ALLOW_DESTRUCTIVE=true`.

| Param | Type | Description |
|-------|------|-------------|
| `storyObjectId` | string | The LOCATION story object ID |
| `itemId` | string | The map item ID |

---

### Location Snapshots

A game's screenshots of a `LOCATION`, posted by its build job (see [API.md](API.md#location-snapshots)), with the clickable things on them and the author's annotations. Owner only. Coordinates are pixels of the uploaded screenshot (`width` × `height`). Ten snapshots are kept per location; annotations on deleted ones stay, with `snapshotId: null`.

#### `list_location_snapshots`
A location's snapshots, newest first (`id`, `build`, `takenAt`, `createdAt`, `width`, `height`, `thingCount`), plus `notesFromDeletedSnapshots`.

| Param | Type | Description |
|-------|------|-------------|
| `storyObjectId` | string | The LOCATION story object ID |

---

#### `get_location_snapshot`
A snapshot with its `things` (`{ key, name, description, kind, box: { x, y, w, h } }`), a signed `imageUrl` that expires after an hour, and `annotations`: the notes on this snapshot plus every name/description request on the location. Pass exactly one parameter.

| Param | Type | Description |
|-------|------|-------------|
| `snapshotId` | string? | The snapshot ID |
| `storyObjectId` | string? | A LOCATION ID, for its latest snapshot |

---

#### `add_snapshot_annotation`
A note on a region, or a request to change a thing's name or description. A request stays `open` until a later snapshot carries its text, then becomes `done`; a new request replaces the thing's open one for that field.

| Param | Type | Description |
|-------|------|-------------|
| `snapshotId` | string | The snapshot ID |
| `kind` | enum | `note`, `description`, `name` |
| `text` | string | The note (1–5000 characters), or the requested description (≤ 5000) or name (1–200) |
| `thingKey` | string? | The thing's key; required for `description` and `name` |
| `region` | object? | Notes only: `{ type: "point", x, y }`, `{ type: "rect", x, y, w, h }` or `{ type: "path", points: [[x, y], …] }` |
| `storyObjectId` | string? | Notes only: a story object of the same project |

---

#### `update_snapshot_annotation`
Change an annotation's text or status, or a note's region or linked story object.

| Param | Type | Description |
|-------|------|-------------|
| `annotationId` | string | The annotation ID |
| `text` | string? | New text |
| `status` | enum? | `open`, `sent` (exported by the story sync), `done` (resolved) |
| `region` | object? | Notes only: new region |
| `storyObjectId` | string \| null? | Notes only: story object to link, or `null` to unlink |

---

#### `apply_snapshot_annotation`
In a `GAME` project, apply a `name` request to the hotspot of the location's room whose id is the request's `thingKey`, validated as `save_game_object` validates the room. An `open` request becomes `sent`, and `done` once a later snapshot carries the name. A hotspot has no description, so a `description` request is refused. A hotspot on a character or an object takes that entity's name, so a `name` request for it is refused too: rename the entity instead. Returns the annotation.

| Param | Type | Description |
|-------|------|-------------|
| `annotationId` | string | The name request's annotation ID |

---

### Game Objects

A `GAME` project's world model: the objects an adventure game for the Punland engine is made of, in the engine's shapes plus an `id`. Owner only. Ids are unique per kind, so a world and a room may share one.

| Kind | Shape |
|------|-------|
| `game` | `{ id: "game", name, start: { room, items }, protagonist: { name, model }, says?: [{ when?, text }] }`; `says` (schema 1.44) are game-wide facts told to every character in dialogue while `when` holds (describe stats in words, never digits) |
| `item` | `{ id, name, noUse, model?, uses?: [{ item, when?, effects }], onUse?: [{ when?, effects }] }`; `model` is the object model the bag shows it by (left out, `object/<id>` if there is one, else its icon; schema 1.33) |
| `flag` | `{ id, description? }` |
| `stat` | `{ id, name, start, hidden? }`, or `{ id, name, sumOf: [stat ids], hidden? }` for a stat that is the sum of others |
| `act` | `{ id, name, goals: [{ id, name, hidden?, goals?, ask?, hints?: [{ after: { steps?, asks? }, text }] }], next?: [{ act, when? }], startWith?, start?, onStart? }`; `onStart` is the effects that play when the act begins: after those that reached the previous act's last goal, and first in a game started in the act (no `pickUp`, `talk` or `compose`; schema 1.35); goals reached in an earlier act still count (`goal` and `shown` hold for them); `start` is `{ room, at? }`, where a game started in the act begins (the room's own start when `at` is left out; schema 1.34); `startWith` is the conditions a game started in the act begins with, as if earlier acts were played (`has`, `pickedUp`, `gathered`, `flag`, `stat`, `highest`, `visited`, `known`, under `not` too; schema 1.30); a goal's `ask` is how the player asks characters about it while it is open (their words, or `false` for never; left out, by its name; schema 1.31); a goal's `hints` (schema 1.55) is a hint ladder (`[{ after: { steps?, asks? }, text }]`) unlocked after story steps since shown or asks to hint-givers (only the last step may name a solution item, never digits, non-decreasing `after`); a goal's `goals` are its child goals, to any depth, and a `hidden` goal shows only once an `addGoal` or `reachGoal` names it or a goal below it |
| `world` | `{ id, name, start, locked?, unlockWhen? }` |
| `puzzle` | `{ id, name, requires, solvedWhen, grants }` |
| `character` | `{ id, name, model, persona?, personality?, situation?, goals?, knows?, doesNotKnow?, playerObjective?, briefs?, triggers?, deals?, givesHints?, stays?, onQuit?, plays? }`; `personality` may be a string (improv voice, sheet-only) or a schema 1.49 week-director object `{ caresAbout?, dislikes?, happyWhen?, grumbles? }` (exported to `content/characters.json`, with `persona` for the improv voice); `situation` (schema 1.53) is `[{ when?, text }]`; each trigger may have `notYet?: [{ when?, text }]` (schema 1.46: gate-awareness lines told while the trigger's `when` fails so the character refuses in character, in words without digits); `deals` (schema 1.47: `[{ id, reaches?, asks, reveal?, requires?, notYet?, judge, show?, say?, gives: { effects, line }, done?, when?, choose?: { from: "plays" }, repeat?, hints?: [{ after: { steps?, asks? }, text }] }]`) are written once in `content/characters.json` and never repeated on the sheet; `givesHints?: true` (schema 1.55) marks a character who shares unlocked hint-ladder steps from open goals and deals; `stays` and `onQuit` are a band member's terms (once `stays` stops holding they leave and `onQuit` runs), `plays: [{ instrument, skill: 1-5, raises?: [{ stat, by }] }]` what they can play in the band |
| `question` | `{ id, text, opensWhen?, closesWhen? }`: something the player asks around about |
| `knowledge` | `{ id, answers?, fact, line?, common?, acts?, effects?, useItems?, memory?, aspect? }`: what a character can tell the player, closing the questions it answers (`answers` may name goals too, schema 1.31); `acts` (only with `common: true`, schema 1.53) limits common knowledge to those acts; with `memory: { name?, model, reminisce, line, tags }` (schema 1.48), it is a dream memory woven into songs (`answers` and `line` optional; `model` is a character or object model); a memory may also have `topic`, `feeling` and `listener` (schema 1.109, all three or none), and `aspect` names the one of these the dream shows once the item is known |
| `ranking` | `{ id, name, entries: [{ id, name, player?, character?, score: [{ when?, value, name? }] }] }`: a chart ordered by score, highest first; an entry scores its first row whose `when` holds (optional row `name` overrides the entry's display name while that row is in force, with `{protagonist}`/`{band}` substitution; schema 1.54), and while none holds it is off the chart (not listed or placed) |
| `watch` | `{ id, when, effects, repeat? }`: runs its effects by itself the moment `when` comes to hold, once unless `repeat` |
| `instrument` | `{ id, name, clip? }`: something a band member plays |
| `routine` | `{ id: "<character id>", slots: [{ id?, from: "HH:MM", to: "HH:MM", room, door?, errand?, when?, jitter? }] }`: a character's day across rooms, exported as `content/routines.json` (schema 1.61); `door` is a door hotspot of the room, `errand` a hotspot of the room with a patrol the character walks there |
| `preset` | `{ id, name, about, act, room?, after?: [act ids], when: conditions, opening?: true }`: a playtest preset the dev site's title screen offers, exported in creation order as `content/presets.json` (schema 1.99): it starts in `act` as a Play from that act does, in `room` or the act's start room, then meets each `after` act's startWith and last `when`; `opening` plays the act's onStart first |
| `weeks` | `{ id: "weeks", actions, unit?: "steps" \| "days", show: { room, hotspot }, from, until?, nudge?, onClose?, day?: { endLine?, sleep?: { room, at? }, morningLine?, fadeMs?, onEnd?, onMorning?, startWith? }, director? }`: single game-level weekly cycle, day-end/sleep sequence (schema 1.51) and week director config exported as `content/weeks.json` (schema 1.49) |
| `object` | `{ id, name, model }` |
| `model` | `{ id, kind: scene \| character \| object, file, height?, artSpec: { prompt, notes, referenceImages }, status }` |
| `room` | `{ id, world, model, label, place, hint, hints?, start, walkable, hotspots, seatGroups?, props?, onStart?, chatter?, follows? }`; `follows` (schema 1.112) is `[{ by, when? }]`, a hotspot's character walking along with the player a few steps behind while `when` holds; `chatter` (schema 1.104) is `[{ id, between: [character ids], when?, lines: [{ by, say }], once?, everyMs? }]`, what characters of the room say to each other for the player to overhear; `hints` (schema 1.50) are `[{ when?, text }]` conditional hints overriding `hint`; a hotspot's `interactions` are `{ verb, item?, when?, effects, clip? }` (verb `write`, schema 1.48, may cross into the `dream` world); `props` (schema 1.45; `presentWhen` schema 1.56) are `[{ object, at, state?, becomes?, afterMs?, presentWhen? }]` standing on the scene's `place_<at>` nodes on entry; `seatGroups` (schema 1.60) are `[[seat ids]]` groups of adjacent seats claimed by `visit.with` groups |
| `conversation` | `{ id, character, title?, entry, nodes }` (line, choice, action, branch and improv nodes); `title` (schema 1.111) heads its panel instead of the speakers' names, for a talk with several characters, such as "The Three Crows" |

Rules use only the engine's vocabulary, each condition or effect an object keyed by its name:

- **Conditions**: `has`, `wearing` (the player wears the item; schema 1.36), `pickedUp`, `gathered`, `flag` (with optional `is`), `stat` (with `atLeast`), `act`, `goal`, `shown` (a goal shows: it is not hidden, or was added or reached), `visited`, `world`, `known` (a knowledge item), `talked` (a character the player has talked with; schema 1.43), `highest` (with `among`, optional `tie?: "first" | "recent"` — schema 1.54: `"recent"` picks the stat raised most recently on a tie, falling back to first listed), `rank` (a ranking's `entry` placed `atMost` or better), `inBand` (a character), `bandHas` (an instrument, optional `skill`), `bandSize` (`atLeast` and/or `atMost`), `bandNamed` (`{ bandNamed: true }`, use `{ not: { bandNamed: true } }` for unnamed; schema 1.50), `songs` (`{ songs: { atLeast?, atMost? } }`, songs actually written; schema 1.50), `ago` (`{ ago: { flag | talked | shown }, steps, of?: stat | "week" | "day" }`; schema 1.49 / 1.51), `week` (`{ week: { atLeast?, atMost? } }`; schema 1.49), `day` (`{ day: { atLeast?, atMost? } }`; schema 1.51), `showNight` (`{ showNight: true }`, true while the weekly show is due; schema 1.51), `dayOver` (`{ dayOver: true }`, true while a day end is pending; schema 1.51), `ran` (a room: the player has just run at least 3 m across it; only in a watch, and only for a room in metres; schema 1.105), `any` (a nested list of conditions, OR; schema 1.43), `not`. A `stat` condition's `atLeast` can be `{ stat, plus? }` to compare with another stat.
- **Effects**: `say` (optional `by`), `goTo` (optional `at` floor point), `goBack`, `wait`, `pickUp`, `give`, `take` (a worn item comes off first), `wear` and `takeOff` (`{ wear: "<item>" }` puts on a carried item, drawing the player model's `worn_<item>` nodes, and does nothing if it is not carried; `{ takeOff: "<item>" }` takes it off; schema 1.36), `gather`, `set` (with `to`), `talk`, `changeStat` (with `by`: a number, or `{ stat, times?, plus?, max? }` computing `stat * (times ?? 1) + (plus ?? 0)` capped at `max`, allowing a `sumOf` stat as the source; schema 1.54), `reachGoal`, `addGoal` (shows a hidden goal and the hidden goals above it), `move`, `hide`, `show`, `zoom`, `zoomOut`, `dollyZoom`, `expression`, `chat`, `hold`, `putAway`, `compose` (`{ compose: 4, essentials: [ids], spots: [{ x, z, pose? }], onWritten? }` or memories mode `{ compose: 3, memories: true, quality?, needMore?, spots, onWritten? }`, schema 1.48; `onWritten`, schema 1.50, runs only when a song is actually written before trailing effects and forbids nested `compose` or `pickUp`), `sing`, `announce`, `converse`, `ask`, `learn`, `fade`, `showRanking`, `join` (with `as`, an instrument the character plays, or `"$choice"` in a `choose: { from: "plays" }` deal's `gives.effects`), `leave`, `face` (`{ face: { x, z } | "player" | "camera", by: "<character>" }` turns a character, schema 1.32), `closeWeek` (`{ closeWeek: true }`, schema 1.49), `nameBand` (`{ nameBand: true }` opens the band-name prompt and runs trailing effects after; schema 1.50), `recruitCard` (`{ recruitCard: "<character>" }` opens a musician's card with a Recruit button; schema 1.110), `startDay` (`{ startDay: true }` begins day 1 with `weeks.day.startWith` and sleep without counting toward the week; schema 1.51), `endDay` (`{ endDay: true }` ends the day, advances the week when `weeks.unit` is `"days"`, and plays `weeks.day`; schema 1.51), `caption` (`{ caption: "Three months later.", ms? }`: a title card in the middle of the view for `ms`, 2500 unless given, the effects after it waiting for it; schema 1.62), `snap` (`{ snap: "{band}", ms? }`: a photo of everyone in the room as they stand, its instant print developing over the room with that text under it for `ms`, 3000 unless given, the effects after it waiting for it; not kept in the bag; schema 1.106) and `enterWorld` (`{ enterWorld: "<world>" }`: into a world as the world switcher's button takes the player, where they left it or its start, its room's cutscene after the rest; goes where `goTo` may; schema 1.62). Authored lines, hints, notices and news may include `{band}` (schema 1.50), substituted with the band's name or `"the band"` while unnamed. A room hotspot can also show a ranking when looked at: `board` (a ranking) and `size` (places shown, 10 unless given). A character's rounds (`target.patrol.path`) are floor points, or stops `{ at, clip?, hold?, putAway? }`: a stop plays its own `clip` (`use` or `pickup`) and picks up a prop (`hold`, an object id) or puts down what it holds (`putAway: true`), never both (schema 1.29). A character's placement may say where it looks while idle, `target.faces`: a floor point of the room or `"camera"` (the default); it turns to the player to talk and back afterwards. A prop can't face a point (schema 1.32). Motion (schemas 1.37 to 1.42): `gesture` (`{ gesture: "nod" | "headshake" | "shrug" | "point" | "wave" | "clap" | "look" | "bored" | "curious" | "smug" | "panicked" | "give" | "take", by? }` plays once with the upper body), `perform` (`{ perform: "strum" | "sing" | "drum" | "keys" | "trumpet" | "bass" | "tambourine" | "bongos" | null, by? }` loops until null), `sit` (`{ sit: "<seat>" }`, the `<id>` of the scene's `seat_<id>` node) and `stand` (`{ stand: true }`) for the protagonist, `enter` and `exit` (`{ enter: "<hotspot>", via: "<door>", to? }`, `{ exit: "<hotspot>", via: "<door>" }`: a character placed in the room walks in or out by a door hotspot of the room), and a `say`'s `gesture` and `mood` (`neutral`, `bored`, `curious`, `smug`, `panicked`, `surprised`), which a conversation's line node takes too. A node hotspot may be a door, `door: true` (its scene needs `leaf_<node>` and `spawn_<node>`); `goTo`'s `via` names a door of the room arrived in. A character's placement may have `seat` (with `pose` `sit` or none), `via` (a door of the room it comes and goes by) and `visit.via` (in place of `from`); `pose` is `sit`, `play`, `lean` or a stage loop; a rounds `clip` or a stop's `clip` is `use`, `pickup`, `lean` or a gesture, and a stop may have `faces` (a floor point or `"camera"`) and `seat` (not with a `clip`). An interaction may have `clip` (`knock`, `open_door`, `give`, `take`, `reach_high`, `reach_mid`, `pickup`, `use`, `point`, `look`), and an instrument a `clip` (a stage loop). Props on places and prop states (schema 1.45, 1.56): a room's `props` list (`[{ object, at, state?, becomes?, afterMs?, presentWhen? }]`) sets props standing on the scene's `place_<at>` nodes on entry (at most one unconditional prop per place, first matching conditional prop wins; `becomes` and `afterMs > 0` go together and transition via `state_half` halfway if present), seated placements and stops support `eat`/`drink`/`chat`/`laugh` clips (via `pose` or `clip`), and `hold` effects (`{ hold, by?, state? }`) and patrol stops (`hold: { object, state }` or `hold` + `state`) accept a `state_<name>` variant. Table and bar service (schema 1.59): customers take `orders`, `place` and `consumeMs` on placements or patrol stops, and servers take `serves: { from, tables, back?, tray?, capacity? }` in place of `patrol`. Errands, queues and groups (schema 1.60): `Patrol.once: true`, seeded `{ pick, from, heldStates? }` stop pools, stop `heldState` (`<state>` or `"next"`), `pauseMs`, `queue` (`true` or `{ id?, spacing?, max?, behind?, cashier?, cashierClip? }`), `counterpart: { character, clip }`, free-seat pools (`seats`, `Room.seatGroups`), and group visits (`visit.with`). Lint warns on accidental `place_`/`seat_`/`state_`/`leaf_`/`spawn_`/`hit_` prefixes, unserved customer orders, and cashiers/counterparts not placed in the room, and verifies scene/object nodes whenever `models/index.json` ships node metadata.

A save is refused, with the field and the problem, when an object has an unknown or misspelt field, a condition or effect outside the vocabulary, or a rule naming an item, flag, stat, act, goal, room, world or character the game does not have. Also refused: an interaction whose verb is not `look`, `use`, `talk`, `pickup`, `go` or `sit`; a seat with a pose other than `sit`, a stop with both a `seat` and a `clip`, and a visit with neither `from` nor `via`; an item on any verb but `use`, or none on `use`; a goal id another act already has, or one listed twice in the act, nested goals included; an act saved without a goal that a rule still names; an act whose last `next` entry has a condition (it could get stuck); `unlockWhen` on a world that is not `locked`; any object in a project that is not a `GAME`. In a conversation: two nodes with the same id, an improv node without a `turnLimit`, an improv outcome with the id `fallback` (a preview step uses it to take the node's fallback), and two outcomes of one improv node with the same id. A path names a hotspot or a dialogue node by its id, e.g. `nodes[pitch].turnLimit`.

Rooms, exits and models are refused too: a `walkable` floor that is not a convex polygon (naming the corner that breaks it), a `start` off the floor, two hotspots with the same id in one room, a `goTo` whose `at` is off the floor of the room it goes to, a room's floor that would leave such an arrival off it, a room, character, object or protagonist naming a model the registry does not have or one of the wrong kind (a room needs a `scene` model, a character or the protagonist a `character` one, an object an `object` one), and a model saved as another kind while objects use it as its old one. A world's start room and a hotspot's entity are not checked on save.

Reads add fields Annie derives; writes ignore them: an act's `final` (it has no `next` entries — an ending), a puzzle's `dependsOn` and `unlocks` (puzzle ids, through the flags one's `grants` set and another's `requires` read), a model's `placeholder` (its `status` is not `final`), and a room's `storyObjectId`: the `LOCATION` that holds the room, named with its id, which a save of the room makes when the project has none. Its map is the room's overview, and the game's snapshots of the room arrive at it, their things keyed by hotspot id. An entity hotspot's `name` (one placing a character or object) is derived too: it is that entity's name, and a name sent on one is accepted and dropped, not refused.

#### `list_game_objects`
List a project's objects of one kind, in the order they were added (objects added in the same millisecond by id).

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The GAME project ID |
| `kind` | string | One of the kinds above |

Returns `{ objects }`.

---

#### `get_game_object`
Read one object.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The GAME project ID |
| `kind` | string | The object's kind |
| `id` | string | The object's id |

---

#### `save_game_object`
Create an object, or replace the one with the same kind and id whole. Returns the saved object.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The GAME project ID |
| `kind` | string | The object's kind |
| `object` | object | The object, with its `id` |

---

#### `patch_game_object`
Partially update an existing object without resending its full JSON. Applies top-level `patch` fields (`null` deletes an optional key), `upsert` for id-keyed arrays (merging specified keys into matching items by `id` while preserving untouched fields like `interactions`, or appending new items; `null` deletes a key on the item), and `remove` for deleting items by `id` from id-keyed arrays. Validates and saves identically to `save_game_object`. Returns the saved object.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The GAME project ID |
| `kind` | string | The object's kind |
| `id` | string | The existing object's id |
| `patch` | object? | Top-level fields to set (`null` deletes an optional field) |
| `upsert` | object? | Map of array field name (e.g. `hotspots`, `nodes`) to items with `id` to merge or append |
| `remove` | object? | Map of array field name to list of item ids to remove |

---

#### `delete_game_object`
Delete an object. When other objects name it (in a rule, or as a world's start room, a room's model, a conversation's character…), nothing is deleted unless `confirm` is true; the result lists where it is used, as `{ deleted, usedBy: [{ kind, id, field }] }` (e.g. `field: "hotspots[door].interactions[0].when[0].flag"`). Requires `MCP_ALLOW_DESTRUCTIVE=true`.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The GAME project ID |
| `kind` | string | The object's kind |
| `id` | string | The object's id |
| `confirm` | boolean? | Delete even though other objects use it |

---

#### `rename_game_object`
Change the id of an object, or of a goal (kind `goal`), and every place the game names it, in one transaction: conditions and effects in rooms, items, characters, cutscenes, conversations, acts, worlds, watches and puzzles; exits (`goTo`) and the game's and worlds' start rooms; a character's `knows`, a knowledge item's `answers`, a ranking entry's `character`, a hotspot's entity (only where it resolves to that kind: a character wins over a prop with the same id), models, and act tags. The object keeps its place in the game's order and its act tags; a room's `LOCATION` and a model's renders follow it to the new id. Room hotspot ids are local to their room and are renamed in the room editor. Not destructive: renaming back undoes it.

Refused, changing nothing: the game's settings (always `game`), an object or goal the game lacks, an invalid id, an id its kind already has (for a goal, one any act has; for a character or prop, one either kind has, or `player`, which names the protagonist).

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The GAME project ID |
| `kind` | string | The object's kind (not `game`), or `goal` |
| `id` | string | The current id |
| `newId` | string | The id it is to have |

Returns `{ kind, id, object, changed: [{ kind, id }] }`: the renamed object (for a goal, its act) and every object changed.

---

#### `rename_conversation_nodes`
Rename nodes of one or more conversations in one transaction, without resending them: the nodes' ids, the conversation's entry, every link between nodes, and every `converse` effect of the game that starts at a renamed node (its `at`). Nodes left out keep their ids, and two nodes may swap theirs. Links go by id, so a link that named no node joins one renamed to that id. Refused, changing nothing, for a conversation or node the game lacks, a conversation given twice, an invalid id, or one that two nodes of a conversation would have.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The GAME project ID |
| `conversations` | array | `{ id, nodes }`: the conversation, and its new node ids by current ones, e.g. `{ "line-1": "greeting" }` |

Returns `{ changed: [{ kind, id }] }`: every object changed.

---

#### `preview_conversation`
Play a conversation from its entry node without the AI, as the editor's preview does. Each step picks at the next choice or improv node it reaches: `{ choose: <option index> }`, or `{ outcome: <outcome id> }` (`fallback` takes the node's fallback). Returns `{ transcript: [{ speaker, text }], awaiting, effects, ended }`: the lines said (with the protagonist's name for `{protagonist}`), the node the steps ran out at with what it offers (`{ nodeId, kind: "choice", options: [{ index, text }] }` or `{ nodeId, kind: "improv", outcomes }`, else `null`), the effects applied in order, and whether the conversation ended. An option whose conditions do not hold is not offered: a `has` condition holds for the items in `state`, and conditions on other game state do not. Refused when a step is not one the node offers, steps are left when the conversation ends, a node leads to one the conversation does not have, or lines, actions and branches loop without waiting for the player.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The GAME project ID |
| `conversationId` | string | The conversation's id |
| `steps` | array | The picks to make, in order |
| `state` | object? | `{ items?: string[] }`: the items the player carries |

---

#### `export_game`
Export the game as a Punland bundle, the files the engine loads a game from (Punland's `docs/ARCHITECTURE.md`, "Bundles"; published in its `frontend/public/bundles/<game>/`): the same bundle the game objects page downloads (`GET /api/projects/[id]/game/export`, or `?format=zip` for the files as a zip). Returns `{ files: [{ path, encoding, content }], warnings }`, the files sorted by path: `manifest.json` (`{ game, name, schemaVersion: "1.0", start, files }`: `game` is the game's id, its name in lowercase words joined by dashes, and `files` lists every other file), `content/` (`worlds.json`, `items.json`, `characters.json` with the protagonist's name and model, `objects.json`, `stats.json`, `acts.json` and `rooms/<room>.json`), `assets/models.json` (the registry, naming each model's file by its path; the bundle holds no model file) and `characters/<character>.json`, the AI sheet of each character with an improvised conversation. `warnings` are the linter's. The same game exports to the same bytes: objects keep the order they were added in, and nothing carries a timestamp.

`GET /api/projects/[id]/game/version` (no MCP tool) answers `{ version, objects, updatedAt }`: a sha256 of every stored game object (kind, id and data), their count and when the last one changed. It costs no export or lint, and any token that reaches the project may read it, a snapshots token included, so Punland's story-sync watcher polls it and starts the sync only when the version changed.

Refused, listing every reason, while the linter reports errors or the game uses what schema version 1 cannot express: a conversation with a node that is not an improv node, or more than one; an improv node with more than one outcome, or effects on its outcomes or fallback (the engine runs the character's `onGoal` when its goal is reached); a character with two improvised conversations. Among the linter's errors are ids the engine could not find a file by: a game name with no letters or digits, or one whose id is longer than 40; a room id with `/`, `\`, `#`, `?`, `%`, a tab or a line break in it, or `.` or `..`; a character with an improvised conversation whose id is not lowercase letters, digits and dashes, or is longer than 40 with the game's id and a `/` before it.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The GAME project ID |

---

#### `list_playtest_sessions`
List recent dev playtest sessions recorded by the Punland backend (`GET ${PUNLAND_API_URL}/dev/sessions`). Read-only; requires `PUNLAND_DEV_LOG_TOKEN` to be configured on Annie.

`projectId` verifies that the caller owns a `GAME` project (another user's project or a non-game project is refused), but does not narrow the returned sessions. By design (owner's decision, 2026-12-29), people invited to Annie who own a `GAME` project may list and read each other's dev-site test-play records (whichever game they played, unless `game` is supplied).

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The GAME project ID |
| `limit` | number? | Maximum number of sessions to return (`1`–`100`, default `20`) |
| `game` | string? | Optional game id to filter sessions by |

---

#### `get_playtest_log`
Fetch the event log for a Punland dev playtest session (`GET ${PUNLAND_API_URL}/dev/sessions/{session}`), defaulting to `"latest"`. Read-only; requires `PUNLAND_DEV_LOG_TOKEN` to be configured on Annie.

`projectId` verifies that the caller owns a `GAME` project (another user's project or a non-game project is refused), but does not restrict which session can be read. By design (owner's decision, 2026-12-29), people invited to Annie who own a `GAME` project may read each other's dev-site test-play records, which can include text testers typed.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The GAME project ID |
| `session` | string? | Playtest session id matching `/^[A-Za-z0-9_.-]{1,64}$/` (not `.` or `..`), or `"latest"` (default `"latest"`) |
| `format` | enum? | `"markdown"` (default) or `"json"` |
| `game` | string? | Optional game id filter when resolving `"latest"` |

---

#### `get_puzzle_report`
Fetch the Punland puzzle-quality report with per-goal friction scores across recent playtest sessions on the dev or production site (`GET ${PUNLAND_API_URL}/dev/report`). Read-only; requires `PUNLAND_DEV_LOG_TOKEN` to be configured on Annie.

`projectId` verifies that the caller owns a `GAME` project (another user's project or a non-game project is refused), but does not narrow the report. By design (owner's decision, 2026-12-29), people invited to Annie who own a `GAME` project may read the dev and production reports about play.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The GAME project ID |
| `site` | enum? | `"dev"` (default) or `"prod"` |
| `days` | number? | Lookback window in days (`1`–`180`, default `30`) |
| `format` | enum? | `"markdown"` (default) or `"json"` |

---

### Relationships

#### `list_relationships`
List all relationships in a project.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The project ID |

---

#### `create_relationship`
Create a typed relationship between two entities. Provide exactly one from-field and one to-field.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The project ID (for validation) |
| `type` | enum | `APPEARS_IN`, `LOCATED_AT`, `PART_OF_PLOTLINE`, `RELATED_TO`, `INTERACTS_WITH`, `CONTAINS`, `PRECEDES`, `FOLLOWS` |
| `fromNodeId` | string? | Source structure node ID |
| `fromObjectId` | string? | Source story object ID |
| `toNodeId` | string? | Target structure node ID |
| `toObjectId` | string? | Target story object ID |
| `label` | string? | Optional label/description |

---

#### `delete_relationship`
Delete a relationship. Requires `MCP_ALLOW_DESTRUCTIVE=true`.

| Param | Type | Description |
|-------|------|-------------|
| `relationshipId` | string | The relationship ID |

---

### Export

#### `export_manuscript`
Export the full manuscript as Markdown (front matter + parts/chapters/scenes).

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The project ID |

---

#### `export_story_bible`
Export the story bible as Markdown (all characters, locations, plotlines, world elements, relationships).

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The project ID |

---

#### `export_hashnode`
Export a specific node or the entire project in Hashnode-ready Markdown with front matter.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The project ID |
| `nodeId` | string? | Specific node ID to export (omit to export all) |

---

### Universes

#### `list_universes`
List all universes.

No parameters.

---

#### `get_universe`
Get a universe by ID with world objects and linked projects.

| Param | Type | Description |
|-------|------|-------------|
| `universeId` | string | The universe ID |

---

#### `create_universe`
Create a new universe.

| Param | Type | Description |
|-------|------|-------------|
| `title` | string | Universe title |
| `description` | string? | Universe description |

---

#### `update_universe`
Update a universe's metadata.

| Param | Type | Description |
|-------|------|-------------|
| `universeId` | string | The universe ID |
| `contentHash` | string | Hash from `get_universe` |
| `title` | string? | New title |
| `description` | string? | New description |

---

#### `delete_universe`
Delete a universe and all world objects. Requires `MCP_ALLOW_DESTRUCTIVE=true`.

| Param | Type | Description |
|-------|------|-------------|
| `universeId` | string | The universe ID |

---

#### `list_world_objects`
List world objects in a universe.

| Param | Type | Description |
|-------|------|-------------|
| `universeId` | string | The universe ID |
| `type` | string? | Filter by `CHARACTER`, `LOCATION`, or `WORLD_ELEMENT` |

---

#### `get_world_object`
Get a world object by ID with its full timeline.

| Param | Type | Description |
|-------|------|-------------|
| `objectId` | string | The world object ID |

---

#### `create_world_object`
Create a new world object in a universe.

| Param | Type | Description |
|-------|------|-------------|
| `universeId` | string | The universe ID |
| `type` | enum | `CHARACTER`, `LOCATION`, or `WORLD_ELEMENT` |
| `name` | string | Object name |
| `description` | string? | Description |
| `notes` | string? | Additional notes |
| `tags` | string? | Comma-separated tags |

---

#### `update_world_object`
Update a world object's fields.

| Param | Type | Description |
|-------|------|-------------|
| `objectId` | string | The world object ID |
| `contentHash` | string | Hash from `get_world_object` |
| `name` | string? | New name |
| `description` | string? | New description |
| `notes` | string? | New notes |
| `tags` | string? | New tags |
| `type` | string? | New type |

---

#### `delete_world_object`
Delete a world object and its timeline. Requires `MCP_ALLOW_DESTRUCTIVE=true`.

| Param | Type | Description |
|-------|------|-------------|
| `objectId` | string | The world object ID |

---

#### `add_timeline_entry`
Add a state-history entry to a world object's timeline (e.g. "Year 12 — apprenticed to blacksmith").

| Param | Type | Description |
|-------|------|-------------|
| `worldObjectId` | string | The world object ID |
| `label` | string | Period or event label (e.g. "Year 12", "Post-War") |
| `description` | string? | What is true about this object at this point |
| `attributes` | string? | JSON blob for structured data |
| `projectId` | string? | Optional project this entry relates to |
| `orderIndex` | number? | Order index (appends to end if omitted) |

---

#### `update_timeline_entry`
Update a world object's timeline entry.

| Param | Type | Description |
|-------|------|-------------|
| `entryId` | string | The entry ID |
| `contentHash` | string | Hash for this entry from `get_world_object` |
| `label` | string? | New period or event label |
| `description` | string? | Updated description |
| `attributes` | string? | New JSON blob |
| `orderIndex` | number? | New order index |

---

#### `delete_timeline_entry`
Delete a timeline entry. Requires `MCP_ALLOW_DESTRUCTIVE=true`.

| Param | Type | Description |
|-------|------|-------------|
| `entryId` | string | The entry ID |

---

#### `reorder_timeline_entries`
Reorder all timeline entries for a world object.

| Param | Type | Description |
|-------|------|-------------|
| `worldObjectId` | string | The world object ID |
| `orderedIds` | string[] | All entry IDs in the desired order |

---

### Google Auth & Docs Export

#### `google_auth_status`
Check if Google credentials are configured and valid.

No parameters.

---

#### `google_auth_connect`
Initiate OAuth flow; returns auth URL for the user to visit.

No parameters.

---

#### `google_auth_callback`
Complete OAuth flow with the authorization code.

| Param | Type | Description |
|-------|------|-------------|
| `code` | string | Authorization code from the redirect URL |

---

#### `google_auth_disconnect`
Revoke and delete stored Google credentials. Requires `MCP_ALLOW_DESTRUCTIVE=true`.

No parameters.

---

#### `export_to_google_docs`
Export/sync a project or universe to Google Docs. Creates or updates a document.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string? | Project ID (for STORY_READER/STORY_INTERNAL modes) |
| `universeId` | string? | Universe ID (for UNIVERSE mode) |
| `exportMode` | enum | `UNIVERSE`, `STORY_INTERNAL`, or `STORY_READER` |

---

### Session Setup

#### `get_initial_instructions`
Returns static guidelines for how Claude should collaborate with Annie. Call this at the
start of a session to establish the correct collaboration model.

No parameters.

Returns a markdown string covering:
- Claude's role as a structural collaborator (not co-author)
- When to default to beats, annotations, and editorial flags over prose
- When to write prose (author's explicit request)
- Calling `get_task_dashboard` at session start, alongside live outline data
- Offering to log follow-up work surfaced during coaching via `create_writing_task`, linked to the scene by `sceneId`
- Tasks are the author's to do — Claude captures them, never writes prose or poetry to complete them
- Correct tool usage for beats and editorial corrections
- Stale-write protection reminder

---

### Coaching & Analysis

#### `get_plot_thread_status`
Track plotline engagement across scenes. Shows which threads are advancing, newly mentioned, or dormant.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The project ID |

---

#### `get_scene_focus`
Get complete context for coaching a single scene: metadata, status, word count, adjacent scenes, linked elements, and open annotations.

| Param | Type | Description |
|-------|------|-------------|
| `sceneId` | string | The scene node ID |

---

#### `get_manuscript_context`
Get full manuscript context for analysis: outline with scene previews, character profiles, plotline summaries, and relationships.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The project ID |

---

#### `get_consistency_context`
Gather character profiles and scene text for consistency analysis. Optionally focus on one scene.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The project ID |
| `sceneId` | string? | Focus on a specific scene (otherwise checks a limited number of scenes) |

---

#### `cross_reference_story_bible`
Cross-reference prose content against story object definitions to find attribute mismatches, behavioural inconsistencies, and timeline contradictions.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The project ID |
| `sceneId` | string? | Focus on a specific scene (otherwise checks a limited number of scenes) |

---

#### `get_voice_context`
Gather character profiles and scene dialogue for voice consistency analysis.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The project ID |
| `sceneId` | string | The scene to analyze |

---

### Writing Tasks

Tasks either belong to a project or are **practice tasks** with no project. Project tasks are authorized through their project; practice tasks are owned by the user who created them. `update_writing_task` and `complete_writing_task` enforce the same ownership.

A returned `WritingTask` carries `projectId` (`null` for a practice task), `sceneId`, `name`, `whatIsNeeded`, `importance`, `size`, `energy`, `kind`, `capacity`, `dueDate` (ISO 8601 or `null`), `completed`, `createdAt`, `updatedAt` and `scene`.

#### `list_writing_tasks`
List writing tasks for a project, or — when `projectId` is omitted — the current user's practice tasks, with optional filtering.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string? | The project to list tasks for. Omit to list practice tasks that belong to no project |
| `completed` | boolean? | Filter by completion status |
| `energy` | `"Introspective" \| "Dramatic" \| "Technical"`? | Filter by energy type — key dimension for mood-matched task selection |
| `importance` | `"Critical" \| "High" \| "Medium"`? | Filter by importance |
| `size` | `"Large" \| "Medium" \| "Small"`? | Filter by size |
| `kind` | `"Draft" \| "Revise" \| "Read" \| "Gather" \| "Admin"`? | Filter by kind of work |
| `capacity` | `"Low" \| "Medium" \| "Full"`? | Filter by the writer's state the task suits |
| `dueBefore` | string? | ISO 8601 date or date-time — only tasks due on or before it (undated tasks are excluded) |

Returns `{ tasks: WritingTask[], total: number }`.

---

#### `get_task_dashboard`
The writer's tasks across every project in one call — open project and practice tasks, upcoming deadlines, a short "suggested now" list, and what was finished this week.

| Param | Type | Description |
|-------|------|-------------|
| `capacity` | `"Low" \| "Medium" \| "Full"`? | Keep only tasks suited to this capacity or less (`Low` → Low; `Medium` → Low and Medium; `Full` → all). Also the capacity "suggested now" is picked for (default `Full`) |
| `kind` | `"Draft" \| "Revise" \| "Read" \| "Gather" \| "Admin"`? | Keep only tasks of this kind |
| `projectId` | string? | Keep only this project's tasks, and only opportunities it is a candidate for |

Returns:

- `suggestedNow` — up to 5 open tasks, ranked by importance, then soonest due date, then smallest size
- `upcomingDeadlines` — up to 10 entries, soonest first: `{ type: "task", id, title, date, project }` for open tasks with a due date (overdue included) and `{ type: "opportunity", id, title, date, status }` for opportunities that are not `closed` and close today or later. `kind` and `capacity` apply to tasks only
- `openTasks` — up to 50 open tasks in the same ranking; `openTaskTotal` counts them all
- `completedThisWeek` — tasks completed in the last 7 days, most recent first: `{ id, name, kind, project, completedAt }`

Each dashboard task carries `id`, `name`, `whatIsNeeded`, `kind`, `capacity`, `importance`, `size`, `energy`, `dueDate`, `project` (`{ id, title }` or `null` for a practice task) and `scene` (`{ id, title }` or `null`).

---

#### `create_writing_task`
Create a new writing task for a project (optionally linked to a scene), or a practice task that belongs to no project.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string? | The project to attach the task to. Omit for a practice task |
| `name` | string | Task name (required, non-empty) |
| `whatIsNeeded` | string? | Two sentences max — enough context to remember the idea |
| `importance` | `"Critical" \| "High" \| "Medium"`? | Priority level (default `"Medium"`) |
| `size` | `"Large" \| "Medium" \| "Small"`? | Effort size (default `"Medium"`) |
| `energy` | `"Introspective" \| "Dramatic" \| "Technical"`? | Energy type required (default `"Technical"`) |
| `kind` | `"Draft" \| "Revise" \| "Read" \| "Gather" \| "Admin"`? | Kind of work (default `"Draft"`) |
| `capacity` | `"Low" \| "Medium" \| "Full"`? | The writer's state the task suits — distinct from `energy` (default `"Full"`) |
| `dueDate` | string? | ISO 8601 date (`2026-10-01`, stored as UTC midnight) or date-time |
| `sceneId` | string? | Optional scene (StructureNode) to associate the task with. Requires `projectId` |

Returns the created `WritingTask` object.

---

#### `complete_writing_task`
Mark a writing task as completed.

| Param | Type | Description |
|-------|------|-------------|
| `taskId` | string | The task ID to mark complete |

Returns the updated `WritingTask` with `completed: true`.

---

#### `update_writing_task`
Update fields on an existing writing task. All fields except `taskId` are optional — only provided fields are changed.

| Param | Type | Description |
|-------|------|-------------|
| `taskId` | string | The writing task ID to update |
| `name` | string? | New one-line task description |
| `whatIsNeeded` | string? | Updated context — two sentences max |
| `importance` | `"Critical" \| "High" \| "Medium"`? | Updated priority level |
| `size` | `"Small" \| "Medium" \| "Large"`? | Updated effort size |
| `energy` | `"Introspective" \| "Dramatic" \| "Technical"`? | Updated energy type |
| `kind` | `"Draft" \| "Revise" \| "Read" \| "Gather" \| "Admin"`? | Updated kind of work |
| `capacity` | `"Low" \| "Medium" \| "Full"`? | Updated writer state the task suits |
| `dueDate` | string \| null? | New ISO 8601 due date or date-time, or `null` to clear it |
| `completed` | boolean? | Mark task complete (`true`) or incomplete (`false`) |

Returns the updated `WritingTask` object.

---

### Submissions

Track story submissions to literary contests and publication venues. Providers (contest/publication organizers) are scoped to the **current user**, not to a project — ownership is enforced by matching `userId`. Contest and publication submissions are scoped to a **project** — ownership is enforced the same way as other project-scoped tools (a declared `project` access, checked by `src/lib/access/resource-access.ts`).

#### `list_providers`
List all submission providers (publications and contest-running organizations) for the current user.

Returns `{ providers: Provider[], total: number }`.

---

#### `create_provider`
Create a new submission provider — a publication or contest-running organization you submit stories to.

| Param | Type | Description |
|-------|------|-------------|
| `name` | string | Provider name |
| `website` | string? | Provider website URL |
| `notes` | string? | Additional notes about this provider |

Returns the created `Provider` object.

---

#### `update_provider`
Update fields on an existing provider. Only providers owned by the current user can be updated. All fields except `providerId` are optional — only provided fields are changed.

| Param | Type | Description |
|-------|------|-------------|
| `providerId` | string | The provider ID to update |
| `name` | string? | New provider name |
| `website` | string? | New website URL |
| `notes` | string? | New notes |

Returns the updated `Provider` object.

---

#### `delete_provider`
Delete a submission provider. Only providers owned by the current user can be deleted. Providers with existing contest submissions or tracked opportunities cannot be deleted. Requires `MCP_ALLOW_DESTRUCTIVE=true`.

| Param | Type | Description |
|-------|------|-------------|
| `providerId` | string | The provider ID to delete |

---

#### `list_contest_submissions`
List contest submissions for a project, newest first.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The project ID |

Returns `{ submissions: ContestSubmission[], total: number }`. Each submission includes its linked `provider` (`{ id, name }`).

---

#### `create_contest_submission`
Record a new contest submission for a project.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The project ID |
| `providerId` | string | The provider (contest organizer) ID |
| `contestName` | string | Name of the contest |
| `submissionDate` | string | ISO 8601 date/time the story was submitted |
| `reviewDate` | string? | ISO 8601 date/time the submission was/will be reviewed |
| `submissionUrl` | string? | URL of the submission or contest listing |
| `status` | `"submitted" \| "accepted" \| "rejected" \| "withdrawn"`? | Submission status (default `"submitted"`) |

Returns the created `ContestSubmission` object.

---

#### `update_contest_submission`
Update fields on an existing contest submission. All fields except `submissionId` are optional — only provided fields are changed.

| Param | Type | Description |
|-------|------|-------------|
| `submissionId` | string | The contest submission ID to update |
| `providerId` | string? | New provider (contest organizer) ID |
| `contestName` | string? | New contest name |
| `submissionDate` | string? | New ISO 8601 submission date/time |
| `reviewDate` | string? | New ISO 8601 review date/time |
| `submissionUrl` | string? | New submission URL |
| `status` | `"submitted" \| "accepted" \| "rejected" \| "withdrawn"`? | New submission status |

Returns the updated `ContestSubmission` object.

---

#### `delete_contest_submission`
Delete a contest submission. Requires `MCP_ALLOW_DESTRUCTIVE=true`.

| Param | Type | Description |
|-------|------|-------------|
| `submissionId` | string | The contest submission ID to delete |

---

#### `list_publication_submissions`
List publication submissions for a project, newest first.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The project ID |

Returns `{ submissions: PublicationSubmission[], total: number }`.

---

#### `create_publication_submission`
Record a new publication submission for a project.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The project ID |
| `venueName` | string | Name of the publication venue |
| `submissionDate` | string | ISO 8601 date/time the story was submitted |
| `status` | `"submitted" \| "accepted" \| "rejected" \| "withdrawn"`? | Submission status (default `"submitted"`) |

Returns the created `PublicationSubmission` object.

---

#### `update_publication_submission`
Update fields on an existing publication submission. All fields except `submissionId` are optional — only provided fields are changed.

| Param | Type | Description |
|-------|------|-------------|
| `submissionId` | string | The publication submission ID to update |
| `venueName` | string? | New publication venue name |
| `submissionDate` | string? | New ISO 8601 submission date/time |
| `status` | `"submitted" \| "accepted" \| "rejected" \| "withdrawn"`? | New submission status |

Returns the updated `PublicationSubmission` object.

---

#### `delete_publication_submission`
Delete a publication submission. Requires `MCP_ALLOW_DESTRUCTIVE=true`.

| Param | Type | Description |
|-------|------|-------------|
| `submissionId` | string | The publication submission ID to delete |

---

### Opportunities

Track contests and calls for submission you are considering, and the projects put forward for each one. Opportunities are scoped to the **current user**, like providers — ownership is enforced by matching `userId`. A candidate links a project to an opportunity; both its opportunity and its project must be owned by the current user.

#### `list_opportunities`
List submission opportunities (contests and calls you are tracking) for the current user, soonest deadline first. Optional filters narrow the list; omit them all to see everything coming up.

| Param | Type | Description |
|-------|------|-------------|
| `status` | `"found" \| "considering" \| "closed"`? | Only opportunities with this status |
| `providerId` | string? | Only opportunities from this provider (contest organizer or publication) |
| `projectId` | string? | Only opportunities this project has been put forward for as a candidate |

Returns `{ opportunities: Opportunity[], total: number }`.

---

#### `get_opportunity`
Get one opportunity with every candidate entry attached to it — the projects put forward, their state and notes — in a single call, instead of following `list_opportunities` with `list_opportunity_candidates`. Only opportunities owned by the current user can be read.

| Param | Type | Description |
|-------|------|-------------|
| `opportunityId` | string | The opportunity ID |

Returns the `Opportunity` object with an added `candidates: OpportunityCandidate[]` field, oldest candidate first.

---

#### `create_opportunity`
Track a new submission opportunity — a contest or call for submissions with a deadline.

| Param | Type | Description |
|-------|------|-------------|
| `providerId` | string | The provider (contest organizer or publication) ID |
| `title` | string | Opportunity title |
| `closeDate` | string | ISO 8601 date/time submissions close |
| `reviewDate` | string? | ISO 8601 date/time results are expected |
| `rulesUrl` | string? | URL of the rules or call for submissions |
| `entryFee` | string? | Entry fee as free text, e.g. `"£10"` or `"free for subscribers"` |
| `wordLimit` | number? | Maximum word count accepted |
| `lineLimit` | number? | Maximum line count accepted |
| `genreRestrictions` | string? | Genre restrictions, e.g. `"speculative fiction only"` |
| `eligibilityNotes` | string? | Eligibility rules — residency, previously-published, multiple-entry rules |
| `status` | `"found" \| "considering" \| "closed"`? | Opportunity status (default `"found"`) |

Returns the created `Opportunity` object.

---

#### `update_opportunity`
Update fields on an existing opportunity. Only opportunities owned by the current user can be updated. All fields except `opportunityId` are optional — only provided fields are changed.

| Param | Type | Description |
|-------|------|-------------|
| `opportunityId` | string | The opportunity ID to update |
| `providerId` | string? | New provider ID |
| `title` | string? | New title |
| `closeDate` | string? | New ISO 8601 close date/time |
| `reviewDate` | string \| null? | New ISO 8601 review date/time, or `null` to clear it |
| `rulesUrl` | string \| null? | New rules URL, or `null` to clear it |
| `entryFee` | string \| null? | New entry fee, or `null` to clear it |
| `wordLimit` | number \| null? | New word limit, or `null` to clear it |
| `lineLimit` | number \| null? | New line limit, or `null` to clear it |
| `genreRestrictions` | string \| null? | New genre restrictions, or `null` to clear it |
| `eligibilityNotes` | string \| null? | New eligibility notes, or `null` to clear it |
| `status` | `"found" \| "considering" \| "closed"`? | New status |

Returns the updated `Opportunity` object.

---

#### `delete_opportunity`
Delete an opportunity and every candidate entry attached to it. Only opportunities owned by the current user can be deleted. Requires `MCP_ALLOW_DESTRUCTIVE=true`.

| Param | Type | Description |
|-------|------|-------------|
| `opportunityId` | string | The opportunity ID to delete |

---

#### `list_opportunity_candidates`
List the projects put forward as candidate entries for an opportunity, oldest first.

| Param | Type | Description |
|-------|------|-------------|
| `opportunityId` | string | The opportunity ID |

Returns `{ candidates: OpportunityCandidate[], total: number }`.

---

#### `create_opportunity_candidate`
Put a project forward as a candidate entry for an opportunity. A project can be a candidate for an opportunity only once.

| Param | Type | Description |
|-------|------|-------------|
| `opportunityId` | string | The opportunity ID |
| `projectId` | string | The project (story) being considered |
| `state` | `"candidate" \| "chosen" \| "dropped"`? | Candidate state (default `"candidate"`) |
| `notes` | string? | Why this piece fits, or why it was dropped |

Returns the created `OpportunityCandidate` object.

---

#### `update_opportunity_candidate`
Update the state or notes of a candidate entry. All fields except `candidateId` are optional — only provided fields are changed.

| Param | Type | Description |
|-------|------|-------------|
| `candidateId` | string | The candidate ID to update |
| `state` | `"candidate" \| "chosen" \| "dropped"`? | New candidate state |
| `notes` | string \| null? | New notes, or `null` to clear them |

Returns the updated `OpportunityCandidate` object.

---

#### `delete_opportunity_candidate`
Remove a candidate entry from an opportunity. The opportunity and the project are both kept. Requires `MCP_ALLOW_DESTRUCTIVE=true`.

| Param | Type | Description |
|-------|------|-------------|
| `candidateId` | string | The candidate ID to delete |

---

#### `promote_opportunity_candidate`
Promote a chosen candidate into a real contest submission, carrying over the opportunity's provider, title, review date and rules URL. The candidate record is kept and gains the new submission ID. Fails unless the candidate is in state `"chosen"` and has not been promoted already.

| Param | Type | Description |
|-------|------|-------------|
| `candidateId` | string | The candidate ID to promote |

Returns `{ candidate: OpportunityCandidate, submission: ContestSubmission }`.

---

### Peer Review

#### `run_peer_review`
Trigger a full peer review of a project. Runs **five** AI reviewer personas in parallel — an acquisitions editor, a fan reader, a peer author, an acting coach, and a TV comedy writer, each using the lens returned by `get_peer_review_prompts` — then synthesises their feedback into a consensus. Results are stored and returned as a `PeerReview` record. Equivalent to clicking **Peer Review** in the web UI.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | ID of the project to review |

Returns the newly created `PeerReview` record with `id`, `projectId`, `createdAt`, `publisher`, `reader`, `writer`, `comedy`, `actor`, and `consensus` fields. If a peer review is already running for the project, the in-progress run is returned instead of starting another (within one server process only, not across replicas; the run uses the AI config of the request that started it). If synthesis fails (e.g. rate-limit), the response also includes a `consensusError` string and `consensus` falls back to a default placeholder.

---

#### `get_peer_reviews`
Return stored peer review results for a project, newest first. Use `run_peer_review` to generate a new one if none exist.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | ID of the project |
| `limit` | integer? | Max reviews to return (1–20, default 5) |

Returns a JSON array of `PeerReview` records ordered newest-first. Each record includes `id`, `projectId`, `createdAt`, `publisher`, `reader`, `writer`, `comedy` (nullable — absent on reviews created before this field was added), `actor` (nullable — absent on reviews created before this field was added), and `consensus` fields.

---

#### `get_peer_review_prompts`
Return the prompt/lens text used by each of the **five** peer review agents. Useful for understanding what perspective each reviewer takes before invoking a review prompt.

No parameters.

Returns a JSON object mapping each persona ID (`review-editor`, `review-fan`, `review-author`, `review-comedy`, `review-actor`) to its `mode` and `lens` fields.

**See also**: [`review-editor`](#review-editor), [`review-fan`](#review-fan), [`review-author`](#review-author), [`review-comedy`](#review-comedy), [`review-actor`](#review-actor) prompts.

---

### Skills

#### `list_skills`
List all available writing skills (structured instruction sets). Use `get_prompt` to invoke a skill.

No parameters.

---

## Prompts

MCP Prompts are invokable via `get_prompt` and return a pre-built message ready for the AI.

### Built-in Prompts

#### `review`
Status-aware scene review — automatically routes to the right skill:
- OUTLINE → `outline-review`
- DRAFT → `developmental-edit`
- REVISED → `line-edit`
- FINAL → `consistency-check`

| Param | Type | Description |
|-------|------|-------------|
| `sceneId` | string | The scene node ID |
| `projectId` | string? | Project ID (auto-detected if omitted) |

---

#### `scene-coaching`
Status-adaptive coaching for a scene. Adapts review approach based on scene status.

| Param | Type | Description |
|-------|------|-------------|
| `sceneId` | string | The scene node ID |
| `projectId` | string? | Project ID for broader context |

---

#### `inline-edit`
Inline text editing operations on selected text.

| Param | Type | Description |
|-------|------|-------------|
| `action` | enum | `rewrite-tighter`, `rewrite-vivid`, `rewrite-simpler`, `continue`, `expand`, `voice-check`, `ask` |
| `selectedText` | string | The text to edit or analyze |
| `sceneContext` | string? | Surrounding text for context |
| `askPrompt` | string? | Custom prompt (required for `ask` action) |

---

#### `manuscript-analysis`
Deep manuscript-level analysis.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The project ID |
| `analysisType` | enum | `plot-threads`, `character-arcs`, `consistency-check` |

---

#### `plan_beats`
Map a scene as structured BEAT blocks — structural waypoints for what happens, what
shifts, and what the reader feels. Annie provides the blueprint; the writer fills in
the prose.

| Param | Type | Description |
|-------|------|-------------|
| `sceneId` | string | The scene node ID to plan beats for |
| `projectId` | string? | Project ID (auto-detected from scene if omitted) |

---

#### `review-editor`
Review manuscript as a seasoned acquisitions editor — commercial viability, hook strength, pacing, character arc payoff.

Uses `export_manuscript` to load the full manuscript, then applies an acquisitions-editor lens: narrative structure, pacing, opening hook, character arc payoff, thematic clarity, and publication readiness.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The project ID to review |

---

#### `review-fan`
Review manuscript as an avid genre reader — visceral reader response, emotional reactions, genre expectations.

Uses `export_manuscript` to load the full manuscript, then reacts as a genre reader: hook, hold, ending satisfaction, genre promise delivery, and specific moment reactions.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The project ID to review |

---

#### `review-author`
Review manuscript as a published peer author — craft-level feedback on prose, POV, dialogue, scene construction.

Uses `export_manuscript` to load the full manuscript, then applies craft-level peer review: prose rhythm, POV discipline, dialogue quality, scene construction, show-don't-tell, inciting incident timing.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The project ID to review |

---

#### `review-comedy`
Review manuscript as a TV comedy writer — comedy craft feedback on setup, payoff, timing, and character-specific humour.

Uses `export_manuscript` to load the full manuscript, then applies a comedy-craft lens: does the setup plant exactly what the punchline needs, is the punchline inevitable-in-retrospect, is the humour character-specific or generic, does comic relief earn its place.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The project ID to review |

---

#### `review-actor`
Review manuscript as an acting coach — emotional truth, earned feeling, subtext, and whether emotional peaks have enough runway.

Uses `export_manuscript` to load the full manuscript, then applies an acting-coach lens: is each emotion justified by its setup or merely declared, is the character's internal state legible without being stated, do subtext and text work together, do emotional peaks have enough runway, and is humour rooted in who the character is.

| Param | Type | Description |
|-------|------|-------------|
| `projectId` | string | The project ID to review |

---

### Skill Prompts

All skills from `.skills/` are also registered as MCP Prompts. Each accepts:

| Param | Type | Description |
|-------|------|-------------|
| `nodeId` | string? | Structure node ID to focus on (scene or chapter) |
| `projectId` | string? | Project ID for context |

Available skills:
- `developmental-edit` — Structural and story-level feedback
- `line-edit` — Sentence-level clarity, voice, word choice
- `consistency-check` — Cross-reference world elements for contradictions
- `plot-structure-analysis` — Analyze against narrative frameworks
- `character-arc-review` — Map arcs, identify flat characters
- `scene-drafting-assistant` — Draft scenes from outline context
- `outline-review` — Review scene outlines before drafting
- `story-development-chat` — Open-ended story development conversation
