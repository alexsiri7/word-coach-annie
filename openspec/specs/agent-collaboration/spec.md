# Agent Collaboration

## Purpose

Annie exposes the whole writing workspace to AI agents through an MCP server, so an assistant like Claude can read, organise and coach on a manuscript from any client. The protocol itself encodes Annie's philosophy: the agent is a structural collaborator, the prose belongs to the author, and nothing an agent does is unrecoverable.

## Requirements

### Requirement: Agents have parity with the web UI

The MCP server SHALL be reachable locally over stdio and remotely over HTTP, and SHALL offer tools covering projects, structure, scene content, annotations, story objects, relationships, universes and world objects, writing tasks, submissions, opportunities, export, Google Docs connection, coaching context and scene version history. A change made through a tool SHALL persist exactly as the same change made in the web UI, and every project-scoped tool SHALL enforce the same access rules.

#### Scenario: Same result either way
- GIVEN an agent creates a character through the MCP server
- WHEN the author opens the project in the web UI
- THEN the character is there as if created in the UI

### Requirement: Agents are told how to collaborate

The server SHALL offer initial instructions that establish the agent as a structural collaborator: beats, annotations and editorial flags by default, prose only when the author explicitly asks, stale-write protection always. These guidelines SHALL live in Annie so every integration receives them without its own prompt. The server SHALL NOT hard-block an agent from writing prose; when the author asks for prose, the agent may write it.

#### Scenario: Instructions on connect
- GIVEN a new agent session
- WHEN the agent requests initial instructions
- THEN it receives the collaboration guidelines

#### Scenario: Author asks for prose
- GIVEN the author explicitly asks the agent to draft a paragraph
- WHEN the agent writes prose content to the scene
- THEN the write is accepted

### Requirement: Beats can be inserted without resubmitting prose

An agent SHALL be able to insert a single beat after a given paragraph, addressed by paragraph index across the whole scene, without sending any prose. When the index falls inside a block of prose, the system SHALL split the block at that paragraph boundary and insert the beat, leaving every word of prose byte-identical.

#### Scenario: Beat mid-block
- GIVEN a scene written as one block of five paragraphs
- WHEN an agent inserts a beat after paragraph 2
- THEN the scene reads paragraphs 1–2, the beat, paragraphs 3–5
- AND the prose text is identical to before

### Requirement: Paragraph edits are targeted and declare intent

An agent SHALL be able to replace a single paragraph or beat by index, supplying the fingerprint of that paragraph so a stale edit is refused. It MAY declare the edit editorial — correcting or rearranging the author's words rather than replacing them — as a signal that the system records but does not enforce.

#### Scenario: Stale paragraph
- GIVEN an agent read paragraph 4 and the author then changed it
- WHEN the agent updates paragraph 4 with the old fingerprint
- THEN the update is refused

### Requirement: Destructive tools are gated

Destructive tools — deletes — SHALL be refused unless destructive operations are explicitly enabled for the server; with no configuration they SHALL be refused. Non-destructive tools SHALL work either way. Scene-history operations that version history can undo (`delete_beat`, `restore_scene_version`) are not destructive and SHALL stay available, because `restore_scene_version` is the agents' recovery path.

#### Scenario: Default server
- GIVEN a server started with no destructive setting
- WHEN an agent calls a delete tool
- THEN the call is refused
- AND read and create tools still work

### Requirement: Agent work is recoverable through scene version history

Per-session database snapshotting is unsupported: the server SHALL NOT offer tools that snapshot, list snapshots of, or restore the whole database, because a whole-database restore would roll back every user's data. Agents SHALL recover their own edits through per-scene version history (`get_scene_versions` / `restore_scene_version`); whole-database recovery is Supabase point-in-time recovery, operated by the owner outside the server.

#### Scenario: Undo an agent's rewrite of a scene
- GIVEN an agent rewrote a scene's content
- WHEN the author lists that scene's versions and restores the version before the rewrite
- THEN the scene's content is as it was before

### Requirement: Coaching context and writing skills

The server SHALL offer read-only coaching context for an agent — the author's voice, a scene's focus, plot-thread status, story-bible cross-references and consistency context — and SHALL publish curated writing skills (such as developmental edit, line edit, consistency check, plot structure analysis, character arc review, outline review and scene drafting) as MCP prompts, with their metadata listable.

#### Scenario: Plan beats for a scene
- GIVEN a Draft scene in chapter 4
- WHEN an agent requests the beat-planning prompt for it
- THEN the prompt includes the scene's status, chapter and word count

### Requirement: Agents can fetch a project summary

An agent SHALL be able to fetch a structural summary of a project in one call: its title, author, synopsis and genre, the number of structure nodes at each level, of scenes in each status and of story objects of each type, the number of relationships, and the total word count.

#### Scenario: Summary counts
- GIVEN a project with one chapter, one Outline scene of three words and one character
- WHEN an agent fetches its summary
- THEN the summary counts one chapter, one Outline scene, one character and three words

### Requirement: Review prompts carry Annie's persona and suit the scene

Review-style MCP prompts SHALL carry Annie's coaching persona and choose the skill appropriate to the scene's status.

#### Scenario: Review prompt for a scene
- GIVEN a scene with a status
- WHEN an agent requests a review-style prompt for it
- THEN the prompt carries Annie's coaching persona
- AND uses the skill appropriate to that scene's status

### Requirement: Remote clients authorise with OAuth

For remote MCP clients the system SHALL act as an OAuth 2.0 authorisation server: publishing authorisation-server metadata, supporting dynamic client registration, the authorise flow with user consent, and the token endpoint. Tokens issued this way SHALL authenticate MCP requests; requests without a valid token SHALL be refused.

#### Scenario: New client connects
- GIVEN an MCP client that has never connected
- WHEN it registers, the user approves, and it exchanges the code
- THEN its token is accepted by the MCP endpoint

### Requirement: Connect Claude Code setup page

The Connect AI item in the user menu SHALL open a Connect Claude Code page that shows the `claude mcp add` command for Annie's MCP endpoint with a copy control, explains that Claude Code then asks the user to approve access through Google sign-in, and lists what a connected client can do. While authentication is configured, the page SHALL require a session.

#### Scenario: Copy the connect command
- GIVEN a signed-in user
- WHEN they choose Connect AI in the user menu and copy the command
- THEN the clipboard holds the `claude mcp add annie --transport http` command for the MCP endpoint

#### Scenario: Visitor without a session
- GIVEN authentication is configured and a visitor is not signed in
- WHEN they open the Connect Claude Code page
- THEN they are sent to sign in first
