# Decision Log

## DEC-001: Descope from cloud to local-first
- **Date**: 2025-02-13
- **Context**: Original SRS was a 37-page cloud app spec (MongoDB, GCP, Google Auth, Requesty.ai). Way too ambitious.
- **Decision**: Local-first app with SQLite, no auth, no cloud. Docker for isolation.
- **Rationale**: User needs the data management, not the cloud infrastructure. SQLite is portable and simpler. Markdown export covers distribution needs.

## DEC-002: Next.js full-stack over Python FastAPI
- **Date**: 2025-02-13
- **Context**: Original spec called for Python/FastAPI backend. User needs a UI.
- **Decision**: Next.js with App Router for both frontend and API routes.
- **Rationale**: Single codebase, TypeScript throughout, great React ecosystem for editor components (Tiptap). Faster iteration than maintaining separate frontend + backend.

## DEC-003: SQLite + Prisma over MongoDB
- **Date**: 2025-02-13
- **Context**: Original spec used MongoDB with Beanie ODM.
- **Decision**: SQLite via Prisma ORM.
- **Rationale**: The data is actually relational (foreign keys, hierarchies, typed relationships). SQLite is zero-config, single file, portable. Prisma gives type-safe queries and migrations.

## DEC-004: Polymorphic relationships via nullable foreign keys
- **Date**: 2025-02-13
- **Context**: Relationships need to link StructureNodes to StoryObjects (and vice versa).
- **Decision**: Relationship table has `fromNodeId`, `fromObjectId`, `toNodeId`, `toObjectId` — all nullable. Each relationship uses one from-column and one to-column.
- **Rationale**: SQLite doesn't support polymorphic relations natively. This approach keeps referential integrity via Prisma while allowing any-to-any linking. Simpler than a separate junction table per entity type.

## DEC-005: Gemini CLI over API integration (superseded by DEC-008)
- **Date**: 2025-02-13
- **Context**: User has extensive Gemini quota via CLI.
- **Decision**: Shell out to `gemini` CLI from API routes rather than using API keys directly.
- **Rationale**: No API key management needed. User's existing auth/quota just works. Simpler integration.
- **Status**: Superseded — AI chat now uses Requesty gateway (see DEC-008).

## DEC-006: Beat annotations as HTML comments
- **Date**: 2026-02
- **Context**: Scenes need inline "beat" markers (narrative waypoints) that guide writing but don't appear in exports.
- **Decision**: Store beats as `<!-- beat: ... -->` HTML comments inline in scene content. Custom Tiptap extension renders them as styled cards in the editor.
- **Rationale**: No separate database model needed. Portable (survives any markdown processor). Stripped on export via regex. Lightweight and backwards-compatible.

## DEC-007: Focus Mode three-panel layout
- **Date**: 2026-02
- **Context**: Writers need all relevant context visible while writing a scene.
- **Decision**: Three-panel layout — scene info (left), writing surface (center), related elements (right). Both sidebars collapsible.
- **Rationale**: Consolidates all scene context into one view. Collapsible sidebars allow distraction-free writing when desired. Related elements derived from existing relationships (no new data model).

## DEC-008: Requesty gateway for AI chat (replaced Gemini CLI)
- **Date**: 2026-03
- **Context**: Gemini CLI approach (DEC-005) was slow and hard to integrate with streaming. Needed proper streaming chat.
- **Decision**: Use OpenAI SDK pointed at Requesty gateway (`router.requesty.ai/v1`) with Gemini 2.0 Flash as the model. Store chat history in ChatMessage model.
- **Rationale**: OpenAI-compatible API gives streaming SSE, proper error handling, and model flexibility. Requesty routes to Gemini but could route to any model. Trade-off: requires API key, but Requesty aggregates user's existing model access.
- **Note**: Provider is currently hardcoded — planned fix in an-57d.

## DEC-009: Google Docs idempotent sync (not create-on-every-export)
- **Date**: 2026-03
- **Context**: Writers need to share work via Google Docs. Multiple exports shouldn't create duplicate documents.
- **Decision**: Each (entity + exportMode) maps to exactly one Google Doc ID. First export creates; subsequent exports replace the document body. Mapping stored in GoogleDocExport model.
- **Rationale**: Stable shareable URL. Beta readers bookmark once. Re-sync pushes latest content without creating document sprawl.

## DEC-010: MCP server for external agents only (no in-app MCP protocol)
- **Date**: 2026-03
- **Context**: MCP server has 48 tools. In-app AI chat needs tool use but MCP protocol (stdio transport) is wrong for server-side use.
- **Decision**: MCP server stays for external agents (Gemini CLI, Claude Desktop). In-app chat calls controllers directly, using the same Zod schemas to generate OpenAI function-calling definitions.
- **Rationale**: Avoids spawning a subprocess for each chat request. Controllers are already importable. Same validation (Zod). Enables dynamic tool loading (not possible with MCP's static tool list).

## DEC-011: Two-tier dynamic tool loading for AI chat
- **Date**: 2026-03-14
- **Context**: 48 tools × ~170 tokens each = ~8000 tokens per chat request. Most conversations use 3-4 tools.
- **Decision**: Two-tier approach: Tier 1 (always loaded, ~8 core tools: summary, outline, read/write scenes, story objects, relationships) + Tier 2 (loaded on demand via `load_toolset` meta-tool for categories: structure, characters, world-building, export, admin, skills).
- **Rationale**: 81% token savings (~1500 vs ~8000 tokens). AI self-serves additional tools when needed. Extra round-trip only for specialized operations. Core tools handle 80% of writing conversations.

## DEC-012: One ownership convention for user-scoped entities — null userId is an unscoped deployment-level caller
- **Date**: 2026-09-08
- **Context**: Opportunities and providers filtered on `where: { userId }` and their routes returned 401 whenever `userId` was null, so in a deployment with no auth configured — the one mode where MCP tools ever see a null userId — the whole opportunities/providers/publishing surface was unreachable from the web UI while `/api/projects` and `/api/universes` served the same caller (issue #1115).
- **Decision**: A null `userId` means the deployment-level caller of a single-user install: routes 401 only when `isGoogleAuthMode() && !userId`, list queries fall back to no filter, and ownership checks compare only when a real userId is present. A real userId is still matched exactly.
- **Rationale**: This is the convention `verifyProjectAccess`/`verifyUniverseAccess`, `ProjectsController.listProjects` and MCP's `verifyProjectOwnership` already use; opportunities and providers were the outliers. It is safe because `/api/mcp` 401s a null caller whenever `isAuthEnabled()`, so a null userId can only reach these controllers when Google auth is off. The alternative — resolving a `'local'` sentinel user in the MCP layer, as `GoogleCredential` does — is blocked by `Opportunity.userId` and `Provider.userId` being foreign keys to `User`, and would not fix the bug anyway since the web side reads `getCurrentUserId`, which still returns null.

## DEC-013: Retry database connection faults at the client, only when the statement never reached Postgres
- **Date**: 2026-09-22
- **Context**: Issue #1143 (filed from Sentry) reported `DriverAdapterError: Failed to connect to database: {:error, :nxdomain}` — Supavisor, the Supabase pooler, briefly could not resolve the upstream database host, so a request-time query failed and the user got a 500. `src/lib/db.ts` had no resilience of any kind; the equivalent fault at container startup was already handled by the retry loop `migrate.mjs` gained in #1122.
- **Decision**: Wrap the shared Prisma client in a `$allOperations` query extension (`src/lib/db.ts`) that retries twice, after 150 ms and 600 ms, via `withConnectionRetry` in `src/lib/db-retry.ts`. Retry **only** errors that prove the statement never reached Postgres: a failure to establish the connection (`DatabaseNotReachable`, `TlsConnectionError`, `PrismaClientInitializationError`, or a Postgres FATAL whose message matches `/failed to connect to database/i`). `ConnectionClosed` and `SocketTimeout` are ambiguous — the statement may already have committed — and must stay out, as must `TooManyConnections`, where retrying would amplify the saturation that caused it. When the attempts are exhausted the original error propagates unchanged, so the route's existing catch still reports it to Sentry and returns a 500.
- **Rationale**: One choke point covers all ~100 importers of `prisma` with no call-site changes, and the connect-phase discriminator is what makes the retry safe for writes as well as reads — a read/write split would have leaked on `$queryRawUnsafe`. Interactive `$transaction` callbacks are deliberately not retried: their connection is already aborted and re-running the callback would repeat its non-database side effects.

## DEC-014: Writing tasks carry their own owner so they can exist without a project
- **Date**: 2026-09-27
- **Context**: Requirement 032 (issue #1148) needs practice-level writing tasks with no project, but `verifyProjectOwnership` — the only authorization for writing tasks — is keyed on a project. With `projectId` nullable, nothing on a project-less row would scope it to a user, so a list call would return every user's practice tasks.
- **Decision**: `WritingTask` gains a nullable `userId` (FK to `User`, cascade on delete). It always holds the owner of the task's scope: the project's owner for project tasks (copied at create time, so an editor creating a task on a shared project does not become its owner; backfilled from `Project.userId` by the migration) and the creator for practice tasks. Project tasks stay authorized through their project; practice tasks are matched on `userId` under the DEC-012 null-caller convention. The MCP `update_writing_task`/`complete_writing_task` tools, which previously had no ownership check, now verify it.
- **Rationale**: Mirrors `Project`, `Provider` and `Opportunity`, which carry their own `userId`. Keeping the invariant for project tasks too means a cross-project query (the #1149 dashboard) can filter by `userId` alone. Rejected: a synthetic per-user "Practice" project (pollutes project lists and exports) and scoping by the MCP session without persisting an owner (nothing to filter on).

## DEC-015: Inline styles under a nonce-only style-src
- **Date**: 2026-10-28
- **Context**: `style-src` still allowed `'unsafe-inline'` (issue #1371, the remaining half of SEC-43 / #1330), so any HTML injection could bring its own `<style>` block or `style=` attribute. The 24 `style={…}` props were not the real obstacle: React applies client-side style props through the CSSOM, which CSP does not govern. The blockers were libraries that inject `<style>` tags — TipTap, react-remove-scroll (Radix Dialog/Popover/Select/DropdownMenu), Radix Select's viewport, and force-graph/float-tooltip on the story graph.
- **Decision**: `style-src 'self' 'nonce-…'` plus three pinned hashes. The rule is no `style=` in server-rendered markup and no un-nonced `<style>`. Client code reads the nonce from the document (`getCspNonce()`, the `.nonce` property of a Next-emitted script) rather than through props, and hands it to TipTap (`injectNonce`), Radix Select (`nonce`) and get-nonce (`setNonce`, read by react-remove-scroll). force-graph and float-tooltip have no nonce hook, so their CSS and the empty string their `styleInject` inserts first are allowed by hash; `proxy.test.ts` recomputes those hashes from `node_modules`. Static inline styles became classes; dynamic client-only style props stay; stored manuscript HTML is rendered with `style` stripped.
- **Rationale**: `style-src-elem 'unsafe-inline'` with `style-src-attr 'none'` would still admit injected `<style>` blocks, the main CSS-exfiltration vector, and hashes alone cannot cover react-remove-scroll's runtime gap widths, so the page's existing nonce is reused. Reading the nonce from the DOM always yields the one the document was served with, where a prop could go stale on a server re-render of the root layout.

## DEC-016: READER shares get the current text of non-outline scenes only
- **Superseded in part by DEC-028**: exports leave OUTLINE scenes out for everyone unless the owner asks for them.
- **Date**: 2026-10-29
- **Context**: Issue #1259 (SEC-18). Every read-gated route treated a READER share like its owner, so a reader could pull full version history, any past version by id, OUTLINE-scene text (content route, node route and the PDF/EPUB/DOCX exports), AI peer reviews and writing tasks. The owner's default on the issue settled the capability matrix: "Least privilege for READER: the current text of non-outline scenes only. No version history or versionId, no outline-only scenes (including in exports), no AI reviews, no writing tasks; the timeline is read-only."
- **Decision**: Each affected GET checks `access.role === "READER"` right after authorization and answers `403 { error: "Forbidden" }` — `?versionId=`, OUTLINE scenes on `/api/nodes/:id` and `/api/nodes/:id/content`, both peer-review GETs and `GET /api/writing-tasks`. The plain content fetch keeps its shape with `history: []`. Exports pass `excludeOutlineScenes` to `buildOutlineTree`; it, the node routes and the manuscript Read view share one predicate, `isHiddenOutlineScene`. OWNER, EDITOR and the null-role API_TOKEN/dev caller are unchanged; the timeline route was already GET-only.
- **Rationale**: A 403 states the policy instead of passing a reader off as an author with no data, and every client already treats non-2xx like an empty result. Filtering in `buildOutlineTree` keeps the rule in one place for all three export formats; owner exports keep their OUTLINE scenes because the default did not ask to change them. Structure metadata of OUTLINE scenes (titles, synopsis) is not scene text and stays visible.

## DEC-017: Location images live in a private Supabase Storage bucket, owner-only
- **Superseded in part by DEC-020**: the bucket is now Cloudflare R2.
- **Date**: 2026-11-13
- **Context**: #1478 attaches reference, mood and sketch images to locations. Annie had no file storage, production runs in a 512 MB Railway container with ~389 MB steady RSS, and the Supabase plan's 5.5 GB/month egress has been blown before.
- **Decision**: Files go to a private bucket through a four-endpoint REST client (`src/lib/storage/object-storage.ts`, service-role key, no SDK). Uploads are re-encoded with `sharp` to WebP ≤ 2048 px plus a 400 px thumbnail, metadata stripped, capped at 20 MB and 25 megapixels. Browsers load `/api/location-images/:id/file`, which 302s to an hour-long signed URL and is cached for 50 minutes; MCP gets signed URLs directly. Only the project owner can read or write them, as the issue says; shared readers and editors are refused.
- **Rationale**: The SDK pulls in APIs this needs none of. 25 MP keeps a single decode near 65 MB peak (40 MP measured up to 260 MB). A stable Annie URL plus immutable objects with a one-year cache means a thumbnail costs egress about once per session. Owner-only matches the story bible list, which shared users cannot reach today; widening it later means swapping the access check in three route files.

## DEC-018: Location maps are one JSON row edited on an SVG canvas
- **Date**: 2026-11-14
- **Context**: #1479 adds a top-down map to locations: items of five kinds that the author drags, resizes and rotates with mouse or touch, with undo, and that Claude drafts over MCP. Nothing in Annie did freeform canvas editing before, and the issue fixes the item shape as a validated list.
- **Decision**: One `LocationMap` row per location holds the size, an optional background image (`onDelete: SetNull`) and `items` as JSON, validated by one zod schema on every REST and MCP write. `x, y` is an item's centre and an area's points are relative to it, so move, rotate and resize are the same for every kind. Links are stored as ids and resolved to names on read, within the project, so renames follow and deleted targets show as unlinked. The editor is plain SVG with Pointer Events (one path for mouse, pen and touch, two-finger pinch included), undo is a session-only stack of whole-map snapshots, and the map autosaves 800 ms after a change. REST writes are last-write-wins; MCP's `set_location_map` needs the read's contentHash. Owner-only, like images.
- **Rationale**: A table of items would add ordering and join code for no requirement the JSON fails, and item edits already run Serializable. Resolving links on read avoids rewriting maps when story objects change. Canvas libraries (konva, fabric, interactjs) add a dependency for five interactions, draw to `<canvas>` that tests cannot target, and inject styles that the nonce-only CSP would refuse (DEC-015); SVG attributes are not styles. Labels are drawn in canvas pixels because Chrome garbles text whose font size is a fraction of a unit under a large scale.

## DEC-019: Game snapshots find locations by the export's slug and outlive nothing but their notes
- **Date**: 2026-11-15
- **Context**: #1486 lets a game's build job post screenshots of locations with their clickable things, for the author to annotate. The job knows locations only by the file names the story-sync export writes (`location/<slug>.md`, alexsiri7/interstellarai.net `ops/cron/lib/annie_export.py`), and it posts daily whether or not anything changed.
- **Decision**: The slug is computed at request time by an exact port of the export's `slug()` and `-2`/`-3` dedup loop over the project's LOCATIONs, sorted by code point as Python does (`src/lib/location-snapshots/slug.ts`); no slug column is stored. Dedup hashes the uploaded bytes, before any decoding, together with the things sorted by key. Thing boxes and annotation regions are in the uploaded screenshot's pixels, recorded as the snapshot's width and height even when the stored WebP is downscaled. Ten snapshots per location are kept, by receipt order; pruning sets annotations' `snapshotId` to null so notes survive as text. A new `snapshots` token scope reaches the upload route only.
- **Rationale**: Computing the slug the way the export does keeps the two in step through renames without a migration; an unknown slug fails loudly with the known ones. Hashing the upload lets an unchanged daily post return before sharp runs and survives sharp upgrades that would change a re-encoded hash. The game's clock is not trusted for retention. A separate scope keeps existing read/write tokens' surface unchanged and keeps a build machine's credential away from scenes and MCP.

## DEC-020: Location images and snapshots move from Supabase Storage to Cloudflare R2
- **Date**: 2026-11-15
- **Context**: DEC-017 put the files in a Supabase Storage bucket reached with the service-role key, but that key was never set in production. Annie shares the "Prod" Supabase project with the owner's other apps, so the key would have bypassed every access rule on all of them. Game snapshots (#1486) now post room screenshots after every Punland deploy, and Supabase's free plan allows 5.5 GB of egress a month.
- **Decision**: The files go to a private R2 bucket (`annie-location-images`, `annie-location-images-staging` for staging) through its S3 API, signed with SigV4 by `aws4fetch` (`src/lib/storage/object-storage.ts`, same four functions as before). The credentials are an R2 API token with Object Read & Write on those buckets only. Presigned GET URLs are minted locally, so listing images costs no request. An upload refuses an existing path (`If-None-Match: *`), as DEC-017's `x-upsert: false` did. The CSP's img-src allows the bucket's `<account>.r2.cloudflarestorage.com` origin, derived from `R2_ACCOUNT_ID`. DEC-017's access rules, image processing and caching are unchanged.
- **Rationale**: A bucket-scoped token can reach nothing but these files, and R2 charges no egress. `aws4fetch` is a dependency-free SigV4 signer; the AWS SDK would add megabytes for four calls. Nothing was ever stored in the Supabase bucket, so there is nothing to migrate.

## DEC-021: The story sync marks annotations sent with its own token scope and a bulk open→sent call
- **Date**: 2026-11-15
- **Context**: #1497: after the story sync (alexsiri7/interstellarai.net `ops/cron/story-sync.sh`) exports a location's open and sent snapshot annotations into the game repo, it must mark them `sent` in Annie, using a personal API token rather than the database.
- **Decision**: A new `mark-sent` token scope reaches only `POST /api/projects/:id/snapshot-annotations/sent` with `{ ids }`. Every id must belong to the project or nothing changes (404); only `open` annotations move to `sent`. The `snapshots` scope and `PATCH /api/snapshot-annotations/:id` are unchanged.
- **Rationale**: Widening `snapshots` would silently give every game build job's existing token an annotation write. One call per project fits the per-token limit of 60 writes a minute, carries no field but the ids, so it cannot change anything else, and moving only `open` ones keeps a request a snapshot resolved meanwhile `done`.

## DEC-022: Every AI tool is defined once, in the tool catalog
- **Date**: 2026-11-16
- **Context**: #1518. The in-app chat's 53 tool definitions were hand-copied from the MCP server's and had drifted: 26 descriptions and several parameter descriptions differed, chat's `read_scene_content` omitted the contentHash/paragraphs contract, chat's `write_scene_content` hit a raw `TypeError` when given neither `content` nor `blocks`, and destructive gating was two mechanisms (17 `destructiveGuard()` calls on MCP, `name.startsWith("delete_")` on chat). Validation was already identical on both surfaces.
- **Decision**: `src/lib/ai/tool-catalog/` holds one `ToolSpec` (name, description, Zod parameters, `destructive`, optional chat `category`) per tool, for all 110 MCP tools. MCP registers each through `registerTool` (`src/mcp/register/`), which applies the token scope, the OTEL span and the `destructive` gate; the chat builds its FunctionTools from the specs that have a `category` and gates on the same flag. Where the two texts differed, the MCP text was kept, chat-only parameter descriptions filled MCP gaps, and three clauses that were false on chat were reworded (`read_scene_content` no longer names update_paragraph, `list_skills` no longer names get_prompt, `get_open_annotations.projectId` no longer says "all their projects"). Personal API token scopes stay an explicit name allowlist in `src/mcp/token-scopes.ts`, checked against the catalog by a test.
- **Rationale**: The MCP text was the superset in every differing tool but one and is what external agents and the guardrail tests rely on; per-surface overrides would keep two contracts alive. A security allowlist is easier to review in one file than as a field spread across sixteen. A description must be true on every surface that registers the tool.

## DEC-023: READER shares do not see OUTLINE scenes in focus, timeline or annotations
- **Date**: 2026-11-17
- **Context**: #1575 (SEC-019). DEC-016 left `/api/focus/:sceneId`, `/api/timeline/:projectId`, `/api/annotations` and `GET /api/nodes/:id/annotations` serving OUTLINE scenes to READER shares: focus returned a hidden scene's annotations and related elements, the timeline its relationships, and both annotation lists its notes. The issue also named the submissions routes; contest and publication submissions have no link to scenes, so nothing there to filter.
- **Decision**: Single-scene routes (focus, per-node annotations) answer READER `403 { error: "Forbidden" }` for an OUTLINE scene: per-node annotations through `isHiddenOutlineSceneId`, as `/api/nodes/:id/content` now does too, and focus through `getSceneFocus`'s `excludeOutlineScenes` option, which throws `ForbiddenError` for the requested scene itself. Collection routes drop OUTLINE scenes for READER through an `excludeOutlineScenes` option, as exports do: `TimelineController.getTimelineData` (scenes and the events attached to them; both `/api/timeline/:projectId` and the server-rendered `/project/:id/timeline` page, which now also returns not-found to callers without project read access), `StructureController.getOpenAnnotations`, and `getSceneFocus`'s neighbours and `timelineScenes`. OWNER, EDITOR and the null-role caller are unchanged.
- **Rationale**: Same predicate and the same two shapes DEC-016 set (403 for a named hidden scene, silent omission from a collection), so READER sees one consistent view of the manuscript across routes.

## DEC-024: In Google-auth mode the static API_TOKEN only reads metrics
- **Date**: 2026-11-17
- **Context**: #1561 (SEC-005): a deployment may set both `API_TOKEN` and `GOOGLE_CLIENT_ID`. The proxy let the static token, as a bearer or as the `/api/auth/login` cookie, through with no user, and routes treat a null `userId` as the single-user owner, so the token could read and write every user's projects, universes, nodes and tasks and list them all. DEC-012's safety premise, that a null caller never reaches a route in Google mode, did not hold for it.
- **Decision**: When `GOOGLE_CLIENT_ID` is set, the proxy accepts the `API_TOKEN` bearer only on `/api/metrics` and ignores the legacy login cookie; `POST /api/auth/login` answers 403 and `GET /api/auth/me` reports the cookie unauthenticated. Without `GOOGLE_CLIENT_ID` nothing changes. Per-user access goes through Google sign-in, personal API tokens or MCP OAuth.
- **Rationale**: Enforcing it once at the authentication seam restores DEC-012's premise for every route, including list endpoints and global settings that no ownership helper guards; adding `isGoogleAuthMode() && !userId` to each helper or route would miss those, and per-route guards are how the gap survived.

## DEC-025: Location image decodes run one at a time across the process
- **Date**: 2026-11-17
- **Context**: #1563 (SEC-007). DEC-017's limits keep a single decode near 65 MB, against roughly 120 MB of container headroom, but nothing stopped uploads from other tabs, other users, MCP callers or a game's snapshot job from decoding side by side and running the container out of memory.
- **Decision**: `processLocationImage` (`src/lib/location-images/process.ts`) chains every decode on one in-process promise queue, so at most one runs at a time; the 20 MB size check still refuses oversized files before they wait. A failed decode does not stall the queue. Waiting uploads queue rather than being refused.
- **Rationale**: The bound follows directly from DEC-017's memory figures, and every image and snapshot upload already goes through this one function. Queueing keeps uploads succeeding under contention, as the client's one-file-at-a-time batch upload already assumes; a rejection would need a retry story the callers don't have. `sharp.concurrency(1)` only limits libvips threads within one decode, so it is not a substitute.

## DEC-026: A game's world model is one JSON row per object, checked by one schema and one reference walker
- **Date**: 2026-11-16
- **Context**: #1502 makes Annie the source of truth for adventure games built on the Punland engine: a `GAME` project holds items, flags, stats, acts, worlds, puzzles, rooms with hotspot interactions, characters, models and conversations, edited through MCP and the app with the same validation. The acceptance harness (#1510) fixes every tool and object shape but leaves the storage open, and #1503–#1507 build on whatever this sets.
- **Decision**: One `GameObject` table keyed by `(projectId, kind, key)`, where `key` is the author's id and `data` the rest of the object as JSON, validated on every write by strict zod schemas (`src/schemas/game-objects.ts`) that also limit conditions and effects to the engine's vocabulary. #1502 accepts every kind in the harness's shape and checks structure, vocabulary and that rules name existing objects; the sibling tickets add their own refinements (floors, hotspot ids, dialogue graphs) and derived fields to the same schemas. One walker (`src/lib/game/references.ts`) lists every object a rule names with its field path, and serves the save's existence check, the delete's `usedBy`, and puzzles' `dependsOn`/`unlocks`. A second lists the non-rule links (a world's start room, a room's model…): the delete's `usedBy` includes them, but a save does not check them, since the order objects are authored in leaves such links dangling for a while and reporting them is the linter's (#1506).
- **Rationale**: Game objects are addressed by author ids that rules name and that repeat across kinds, which `StoryObject` has no column for; reusing it would also leak items and flags into the story bible and the story-sync export. Twelve tables would add migrations for shapes nothing queries by column. One walker keeps validation, deletion and dependencies agreeing on what "uses" means.

## DEC-027: A room is held by the LOCATION named with its id, and a save checks the models objects use
- **Date**: 2026-11-24
- **Context**: #1503 asks that a game's rooms keep Annie's location map and snapshot review loop, that a snapshot's rename request apply to the room's hotspot, and that Annie refuse a room, character or object naming a model the registry lacks or of the wrong kind. DEC-026 left every non-rule link to the linter.
- **Decision**: A room's `LOCATION` is the project's location named with the room's id (the oldest, if several); saving a room makes one when there is none, and reads derive `storyObjectId` from it. Model links alone among the non-rule links are checked on save (`modelLinksOf`), and a model cannot change kind while objects use it as its old kind. A world's start room and a hotspot's entity stay the linter's.
- **Rationale**: The game's snapshot job already finds a location by its name's slug, so the name is the link that pipeline uses; a foreign key would also need carrying through project export and import, and would still break the snapshot route if the location were renamed. The spec makes the model check a save-time refusal; seeding a game in dependency order saves models first, so it does not get in the author's way the way a world's start room, saved before its rooms, would.

## DEC-028: Downloads leave OUTLINE scenes out unless the owner asks for them
- **Date**: 2026-12-24
- **Context**: #1215. DEC-016 dropped OUTLINE scenes from PDF/EPUB/DOCX downloads for READER shares only, so an author's own download always carried placeholder text the Read view hides. The owner decided the author chooses each time, off by default, and that only the author sees the choice.
- **Decision**: The three export routes exclude OUTLINE scenes unless the request has `includeOutlineScenes=true` and the role is OWNER, or null (API_TOKEN/dev, which the Read view also treats as the owner). An EDITOR share does not count as the author: its downloads have no OUTLINE scenes and its menu no choice.
- **Rationale**: The decision speaks of the author's "own project", and the Read view's `isOwner` already leaves editors out, so the menu and the server agree. An editor can still read OUTLINE scenes through the node routes (DEC-016); this is about what a download contains, not about hiding them from editors.

## DEC-029: Every rate limit is counted in memory while Redis fails
- **Date**: 2026-12-28
- **Context**: #2123 (SEC-L3). Since #1368 only the auth bucket fell back to the in-memory limiter when a Redis check failed; the other 11 limits let every request through, so a Redis outage switched them off.
- **Decision**: On any Redis error every limit, per IP and per user, is enforced by the in-memory limiter, per process. The per-limit `failOverToMemory` flag is gone. This supersedes #1368's choice to keep the other buckets fail-open.
- **Rationale**: WCA-043 requires the per-user limits without exception, and an opt-in flag is easy to forget: the bad-token limit was added after it, without it. The fallback is the limiter already used without `REDIS_URL`, so nobody within a limit is refused; refusing all requests instead would turn a Redis outage into an Annie outage. Counts start empty and are per process, so limits are looser than normal during an outage.

## DEC-030: Punland's unpinned validator runs in a no-network container
- **Date**: 2026-12-28
- **Context**: #2119. The nightly drift check loaded Punland `main`'s validator into the process holding `ANNIE_EXPORT_TOKEN` and a `GITHUB_TOKEN` with `issues: write`, so anyone able to push to Punland could take both.
- **Decision**: `scripts/punland-validator-drift.ts` keeps the tokens and writes the report; `scripts/punland-validate-bundle.ts` loads the validator in a Docker container with no network, no environment, read-only mounts and an unprivileged user, on the node image the root `Dockerfile` pins. Without Docker the check ends as `error`; `DRIFT_UNSANDBOXED=1` opts out, for tests and trusted refs, and the workflow never sets it.
- **Rationale**: Steps of one job share processes, disk and the `node_modules` cache, so step-level `env` isolates nothing. A separate job without secrets would need the export handed over as an artifact, and artifacts of a public repository are public. The validator can still report a false result; that comes with asking it for one.

## DEC-031: Automated npm ci skips install scripts; /api/health keeps its commit SHA
- **Date**: 2026-12-28
- **Context**: #2133 (SEC-L13) asked to decide whether `/api/health` should keep returning the full commit SHA (after SEC-38 / #1325 removed it from `/version.json`) and to consider disabling install scripts for `npm ci`.
- **Decision**: Pass `--ignore-scripts` at every automated `npm ci` (`Dockerfile`, `Dockerfile.dev`, `scripts/gates.sh`, `.github/workflows/staging-smoke.yml`, alongside the two workflows that already passed it; all `.github/workflows/ci.yml` jobs install through `scripts/gates.sh setup`) and run `npx prisma generate` explicitly where the build or tests need the client, leaving `.npmrc` and `package.json` unchanged. Keep `commit` on `/api/health` with no code change.
- **Rationale**: Setting `ignore-scripts=true` in `.npmrc` also skips `pre*`/`post*` hooks on `npm run`, which would silently disable `prebuild` (Punland validator fetch) and `postbuild` (service-worker and PDF checks); keeping `postinstall` in `package.json` still covers manual local installs. No installed dependency relies on its own install script, and `staging-smoke.yml` needs no Prisma client. SEC-38 (#1325, delivered in #1354) hardened both `/api/health` and `/version.json`, but its SHA removal applied only to `/version.json`; #1870 (#1885) later deliberately added `commit` to `/api/health` so `staging-smoke.yml` can verify production deploys against the expected revision.

## DEC-032: Production app, migration, and re-encryption database connections verify as verify-full
- **Date**: 2026-12-28
- **Context**: #2125 (SEC-L5). `scripts/transport-security.mjs` accepted `no-verify` (which skips certificate verification in `pg-connection-string` unless `uselibpqcompat=true` is also set), as well as `require` and `verify-ca` (which weaken or skip certificate and hostname verification only when paired with `uselibpqcompat=true`), and bare Supabase URLs without `sslrootcert` failed `SELF_SIGNED_CERT_IN_CHAIN` under `verify-full`. Rejecting non-`verify-full` forms at startup was considered and rejected because the live `DATABASE_URL` query string had not been confirmed and refusing an accepted form could block deploys.
- **Decision**: Keep `DB_TLS_MODES` unchanged at the startup gate, and route the app, migration, and re-encryption database callers (`src/lib/db.ts`, `scripts/migrate.mjs`, `scripts/reencrypt.mjs`) through `databaseConnectionString(env)` in `scripts/transport-security.mjs` (the scheduled disk monitor workflow `.github/workflows/supabase-disk-monitor.yml` is separate and not covered here). In `NODE_ENV=production`, any URL with an accepted `sslmode` gets `&sslmode=verify-full` appended (relying on last-value-wins without re-encoding the password), plus `&sslrootcert=certs/supabase-prod-ca-2021.crt` when targeting a `*.supabase.com` / `*.supabase.co` host without an explicit `sslrootcert`. Certificate verification failures fail closed with no unverified fallback.
- **Rationale**: Enforces full chain and hostname verification across app, migrations, and re-encryption without breaking deploys that still carry `sslmode=require&uselibpqcompat=true` or `no-verify`, while preserving operator-supplied `sslrootcert` values and non-Supabase public-CA verification, and leaving development and plain-URL local CI runs unchanged.

## DEC-033: The calendar feed token is stored hashed for lookup and encrypted for display
- **Date**: 2026-12-28
- **Context**: #2120. The calendar feed URL's token is its only credential, and it was stored as issued. The spec requires a URL the author can copy from Settings at any time, so a hash alone cannot serve it.
- **Decision**: `User.calendarFeedTokenHash` (SHA-256) is what the feed looks up; `User.calendarFeedToken` holds the token encrypted through `src/lib/crypto.ts`, for Settings only. A migration hashes existing tokens and `scripts/reencrypt.mjs` encrypts them, so subscriptions keep working. A token no key decrypts is reported as unavailable, never replaced. The owner must pass `ALLOWED_EMAILS` on every fetch.
- **Rationale**: Storing only the hash and showing the URL once, as personal API tokens do, is simpler, but authors would have to regenerate, breaking every subscription, whenever they need the URL again. Storing only ciphertext would mean decrypting every user's token on a public endpoint, since the IV is random.

## DEC-034: Invited Annie users with a game project may read shared Punland playtest records and reports
- **Date**: 2026-12-29
- **Context**: #2118 (SEC-M4). `list_playtest_sessions`, `get_playtest_log`, and `get_puzzle_report` (`src/mcp/register/game-objects.ts`) verify that the caller owns the named `GAME` project, then query Punland with the shared `PUNLAND_DEV_LOG_TOKEN` without narrowing results by user or project. Any invited user who owns a `GAME` project can therefore read other testers' dev-site playtest records (which can include text testers typed) and dev/production puzzle-quality reports.
- **Decision**: Accept the current access and record it as intended in `openspec/specs/game-export/spec.md` and `docs/MCP.md`, with no code or access change. A caller must still name a `GAME` project they own; another user's project or a non-game project is still refused before Punland is called.
- **Rationale**: Owner's decision on 2026-12-29: people invited to Annie may read each other's test-play records and the reports about play, and access is kept read-only and unchanged rather than adding per-user or per-project restrictions in Annie.

## DEC-035: Character prompt preview runs Punland's pinned TypeScript and Python in Pyodide in the browser
- **Date**: 2026-12-31
- **Context**: #1874. `frontend/src/domain/prompt.ts` (`promptPlan()`) returns plan ids only; the rendered prompt text, deal state lines, and tool definitions come from Punland's Python backend (`conversation.py`), while `POST /dialogue/prompt` requires a dev-site session Annie does not hold.
- **Decision**: Run Punland's pinned TypeScript (`promptPlan`, `gameFacts`, `fromSave`, `meeting`) and pinned Python (the modules listed in `PROMPT_BACKEND_MODULES` in `scripts/punland-validator.mjs`, from `backend/src/punland_api/`) together in the author's browser using Pyodide in a Web Worker (`--with-prompt` in `scripts/punland-validator.mjs`), verified by a separate `promptSha256` digest in `scripts/punland-validator.lock` so validator drift checks and older-commit tests stay unaffected.
- **Rationale**: Follows `openspec/specs/game-export/spec.md` ("never a hand-written or committed copy"): avoids maintaining a 3,800-line TypeScript port, needs no Punland credential or Python on Annie's 512 MB server, and works under Annie's existing CSP (`wasm-unsafe-eval`, `worker-src 'self' blob:`, `connect-src 'self'`).
