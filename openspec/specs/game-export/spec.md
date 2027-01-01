# game-export

## Purpose

The engine plays a bundle, not an Annie project. Export turns a game in Annie into a versioned bundle that the engine loads, the same way every time, so the game in Annie and the game the player plays cannot drift apart.

## Requirements

### Requirement: The bundle
Annie SHALL export a game as one bundle: a manifest that names the game, its schema version and its start; the content files for worlds, rooms, items, characters, objects, stats and acts; the model registry, which names each model's file by its path; and the AI sheet of each character that has an improvised conversation. The files SHALL be laid out as the engine loads them. The bundle MUST NOT hold the model files: they stay in the engine's repository.

#### Scenario: Exporting a game
- WHEN the author exports a game that passes the linter
- THEN the bundle holds the manifest, the content files, the registry and the character sheets, and no model file

### Requirement: Conversations the engine plays
The bundle SHALL hold the file of each conversation the engine plays from its own nodes (Punland schema 1.15): one with lines, choices, actions or branches, or one a converse effect names. A conversation that is a lone improv node SHALL stay its character's AI sheet only.

#### Scenario: A scripted conversation
- WHEN a game has a conversation with a line, a choice, an action and a branch
- THEN the bundle holds it as content/conversations/<id>.json and names schema 1.15

### Requirement: Knowledge and the NPC model
A game with questions or knowledge items SHALL be exported with content/knowledge.json and name schema 1.16. Each character's sheet SHALL carry its personality (in place of its conversation's persona), its goals, the knowledge items it can give (its own, marked so, and the common ones it is no stranger to) and every question's words; content/characters.json keeps only what the engine's rules read (knows, doesNotKnow).

#### Scenario: A character's sheet
- GIVEN a character with a personality, a goal and an item it knows, and a common item
- THEN its sheet has the personality, the goal and both items, and content/characters.json has neither the personality nor the goal

### Requirement: Rooms as authored
Each room's content file SHALL carry its hotspots and exits exactly as the author saved them in Annie: targets, floor points, interactions and arrival points unchanged. A hotspot that places a character or object SHALL carry its own name if it has one, else that entity's name as it is at the export.

#### Scenario: Exporting rooms with a character and an exit
- WHEN a room has a hotspot that places a character at a floor point, and another room has an exit with an arrival point
- THEN each room's file in the bundle holds that hotspot and that exit unchanged

#### Scenario: Renaming a placed character
- WHEN the author renames a character a room's hotspot without its own name places, and exports the game
- THEN the hotspot in the room's file carries the character's new name

### Requirement: Acts in play order
The acts file SHALL list acts in the order they are played: first the act no act leads to, then each act's next acts in the order its next entries name them; acts that nothing leads to from the first come last. The engine starts a new game on the first act in the file.

#### Scenario: Acts added out of order
- WHEN acts 4, 3, 2 and 1 were added in that order, and each leads to the next
- THEN the bundle lists them 1, 2, 3, 4

### Requirement: Deterministic output
Exporting the same game twice SHALL give byte-identical bundles: stable ordering, no timestamps and no random ids, so that a bundle kept in git shows only real changes.

#### Scenario: Exporting twice
- WHEN a game is exported twice with no edits in between
- THEN the two bundles are identical

### Requirement: Lint gate
Annie MUST refuse to export a game that has linter errors, and list them.

#### Scenario: Exporting a broken game
- WHEN the author exports a game with an unreachable ending
- THEN no bundle is made and the linter's errors are shown

### Requirement: The engine's validator
Annie MUST refuse an export that the game engine's content validator refuses, listing each problem in the validator's words, by file and field, so a bundle Annie gives is never refused by the game. Annie SHALL run Punland's own validator, never a hand-written or committed copy: it is fetched from Punland at the commit Annie pins ("Fetching the engine's validator").

#### Scenario: A rule only the engine has
- WHEN a world starts in a room of another world, which only the engine's validator checks
- THEN the export is refused with the validator's message for the world's start field

#### Scenario: A model file the game refuses
- WHEN a model points at a file other than the one its id gives it, such as another model's, or its kind's stand-in once final
- THEN the linter reports an error on the model's file in the engine's words, and the export is refused

### Requirement: Fetching the engine's validator
Every build, test run, typecheck and dev server of Annie SHALL use Punland's validator at the commit pinned in `scripts/punland-validator.lock`, matching its sha256. It SHALL fail, naming what could not be reached, when GitHub is unreachable (only a developer's machine MAY keep an existing copy with a warning). Pin bumps SHALL happen in feature PRs via `npm run punland:bump`, and a nightly job SHALL export the live GAME project, run Punland main's validator, and alert on drift.

#### Scenario: Prompt preview files pinned by their own digest
- WHEN `--with-prompt` is passed
- THEN Annie fetches Punland's prompt TypeScript closure and Python backend modules at the pinned commit, verified against `promptSha256` in the lock without altering the validator's `sha256`
- AND Annie copies the Pyodide runtime from `node_modules/pyodide` and downloads the required `pydantic` wheels from `cdn.jsdelivr.net` (including when `PUNLAND_SRC` is used), verified against the sha256 digests in `pyodide-lock.json`
- AND when `cdn.jsdelivr.net` is unreachable for a wheel not already present in `public/punland-prompt/` (or in CI), the fetch fails naming the wheel URL; when a wheel's sha256 does not match `pyodide-lock.json`, it fails without writing public files

#### Scenario: Nightly drift against Punland main
- WHEN Punland's main branch changes its validator so it refuses the live GAME project export
- THEN the nightly check detects the drift and opens a validator-drift alert issue until a feature pull request bumps the pin and resolves the drift

#### Scenario: Files that don't match the pin
- WHEN the validator files fetched at the pinned commit don't match the sha256 in the lock
- THEN the build fails, and no validator file is written

#### Scenario: Building without GitHub
- WHEN Annie is built in CI or Docker and GitHub can't be reached
- THEN the build fails, naming the validator file it could not fetch

### Requirement: Isolating the unreviewed validator
Punland main's validator is code no one has reviewed for Annie, so the nightly job SHALL run it without access to any secret, write credential or the network.

#### Scenario: Punland main's validator tries to reach the job's secrets
- WHEN Punland main's validator tries to read the nightly job's tokens, reach the network or change files the job uses later
- THEN it can't, and the check still reports the validator's result

### Requirement: Engine compatibility
The manifest SHALL name the schema version the bundle follows. A game that uses something the schema version cannot express MUST NOT export, and Annie SHALL say what it is. The minor version SHALL be the oldest that plays everything the game uses.

#### Scenario: The minor versions
- WHEN a game uses move (1), hide and show (2), nested or hidden goals, addGoal and shown (3), zoom and zoomOut (4), chat (5), metres (6), hold and putAway (7), characters' improv objectives, briefs and triggers (8), compose and sing (9), dollyZoom and expression (10), announce (14), a conversation played from its own file (15), questions and knowledge (16), a conversation played in the room or as a cutscene (17), a character who comes and goes (18), a hidden stat (19), a stat that is the sum of others (20), a stat compared with another stat (21), which stat is highest (22), a fade (23), a ranking (24), a watch or a character's terms for staying in a band (25), a ranking board (26), a band roster (27), a room's music or ambience, a sound or a music effect (28), a stop of a character's rounds with its own clip or a prop picked up or put down (29), an act's starting conditions (30), a goal's ask or knowledge answering a goal (31), a character facing a point or turned by a face effect (32), an item's model (33), an act's start room or a compose spot's pose (34), what plays when an act begins, or a goal or shown condition naming a goal of an act that leads on (35, from which the goals of finished acts still count), wearing an item: a wear or takeOff effect or a wearing condition (36), the pose play or an instrument's clip (37), a gesture or perform effect, the pose lean or a stage loop, a rounds clip other than use and pickup, or a stop's faces (38), a seat, sit or stand, or the verb sit (39), a door, a via, or an enter or exit effect (40), an interaction's clip (41), a line's or a say's gesture or mood (42), talked or any conditions (43), game-wide says lines (44), props on places, patrol putDown, pickUp or propState, or a propState effect (45), notYet on a character trigger (46), character deals (47), memory knowledge items, memories-mode compose or the write verb (48), ago/week conditions, closeWeek, content/weeks.json or character personality objects (49), bandNamed/songs conditions, nameBand, compose.onWritten, room hints or `{band}` substitution (50), weeks.unit, weeks.day, startDay/endDay effects, day/showNight/dayOver conditions or ago with of: "day" (51), act-aware sheet parts (situation, conditional or multi-part knows/mustNotReveal) or act-limited common knowledge (53), computed changeStat.by amounts, highest.tie, or ranking score-row names (54), hint ladders (`Goal.hints`, `Deal.hints`, or `Character.givesHints: true`, 55), living places round 2 (`Room.props` `presentWhen`, seated `eat`/`drink`/`chat`/`laugh` clips, or `hold` `state`, 56), knowledge spread around town (`Knowledge.spread`, 58), table and bar service (`serves`, `orders`, `place`, `consumeMs`, 59), or errands, queues and groups (`Patrol.once`, `{ pick, from }` stop pools, `heldState`, `pauseMs`, `queue`, `counterpart`, `seats`, `Room.seatGroups`, or `visit.with`, 60), daily routines (`content/routines.json`, 61), a caption or enterWorld effect (62), or playtest presets (`content/presets.json`, 99)
- THEN the manifest names the highest of those minors that the game uses

#### Scenario: A ranking board
- WHEN a hotspot shows a ranking, or an effect opens one
- THEN the bundle writes the hotspot's board and size and the effect as authored, and the manifest names schema 1.26, the first the engine shows a board in

#### Scenario: An objectives tree
- WHEN an act has a hidden goal with three hidden goals under it
- THEN the bundle's acts file holds them nested and hidden as authored, and the manifest names schema 1.3, the first the engine plays them in

#### Scenario: A hidden score
- WHEN a game has a stat marked hidden
- THEN the bundle's stats file holds it with hidden set, and the manifest names schema 1.19, the first the engine keeps it from the player in

#### Scenario: A total score
- WHEN a game has a stat that is the sum of other stats
- THEN the bundle's stats file holds it with its sumOf and no start, and the manifest names schema 1.20, the first the engine adds it up in

#### Scenario: A score compared with another
- WHEN a condition compares a stat with another stat
- THEN the bundle holds the condition as authored, and the manifest names schema 1.21, the first the engine compares two stats in

#### Scenario: The highest score
- WHEN a condition asks which stat is highest
- THEN the bundle holds it as authored, and the manifest names schema 1.22, the first the engine plays it in

#### Scenario: A fade
- WHEN a game has a fade effect
- THEN the bundle writes it as authored and the manifest names schema 1.23, the first the engine plays it in

#### Scenario: A chart
- WHEN a game has a ranking
- THEN the bundle writes content/rankings.json with its entries and score rows as authored, and the manifest names schema 1.24, the first the engine plays rankings in

#### Scenario: Watches
- WHEN a game has a watch, or a character with stays or onQuit
- THEN the bundle writes content/watches.json with the watches as authored, the character's terms in its characters file, and the manifest names schema 1.25, the first the engine runs them in

#### Scenario: A song from the dream
- WHEN a game has a compose or a sing effect
- THEN the manifest names schema 1.9, the first the engine plays them in

#### Scenario: Seated song candidates
- WHEN a compose effect's spot has the pose sit
- THEN the bundle writes the spot with its pose as authored, and the manifest names schema 1.34, the first the engine reads it in (play names 1.37, lean or a stage loop 1.38)

#### Scenario: Several outcomes in an improv node
- WHEN a game has an improv node with two outcomes
- THEN the bundle holds the node's conversation with both, naming schema 1.15, while the character's sheet triggers stay aligned with content/characters.json

#### Scenario: Talked and any conditions, says lines, and act-aware sheets (schema 1.43, 1.44 and 1.53)
- WHEN a game uses a talked or any condition
- THEN the bundle writes the condition as authored and the manifest names schema 1.43
- WHEN the game settings have says lines
- THEN the bundle writes content/says.json, lists it in manifest.json files, and names schema 1.44
- WHEN a character or improv node has situation entries, conditional or multi-part knows or mustNotReveal, or a common knowledge item has acts
- THEN the character sheet emits the structured parts (situation, knowsText, mustNotReveal) and common knowledge carries acts, and the manifest names schema 1.53
- AND exported conversations and character sheets contain no legacy goal field

#### Scenario: Props on places and trigger gate awareness (schema 1.45 and 1.46)
- WHEN a room places props on scene places, a patrol uses putDown, pickUp or propState, or a rule uses propState
- THEN the bundle writes them as authored and the manifest names schema 1.45
- WHEN a character trigger has notYet entries
- THEN both content/characters.json and the character's sheet carry notYet as authored, and the manifest names schema 1.46

#### Scenario: Deals, memories and songs, and weeks (schema 1.47 to 1.49)
- WHEN a character has deals
- THEN content/characters.json carries deals once (never repeated on characters/<id>.json) and the manifest names schema 1.47
- WHEN a game has a memory knowledge item, a memories-mode compose or a write interaction
- THEN content/knowledge.json and rooms carry them as authored and the manifest names schema 1.48
- WHEN a game has a weeks config, character personality objects, ago/week conditions or a closeWeek effect
- THEN the bundle emits content/weeks.json and structured character personalities in content/characters.json, and the manifest names schema 1.49

#### Scenario: Band name and songs written (schema 1.50)
- WHEN a game uses `bandNamed`, `songs`, `nameBand`, `compose.onWritten`, room `hints`, or `{band}` text substitution
- THEN the bundle writes them as authored, passes Punland's validator, and names schema 1.50

#### Scenario: Days in a week (schema 1.51)
- WHEN a game uses `weeks.unit`, `weeks.day`, `startDay`, `endDay`, `day`, `showNight`, `dayOver`, or `ago` with `of: "day"`
- THEN the bundle writes them as authored, passes Punland's validator, and names schema 1.51

#### Scenario: Computed stat amounts, highest tie-break, and score-row names (schema 1.54)
- WHEN a game uses a computed `changeStat.by` amount (`{ stat, times?, plus?, max? }`), `highest.tie` (`"first"` | `"recent"`), or a ranking score row `name`
- THEN the bundle writes them as authored, passes Punland's validator, and names schema 1.54

#### Scenario: Hint ladders (schema 1.55)
- WHEN a game uses `Goal.hints`, `Deal.hints`, or `Character.givesHints: true`
- THEN the bundle writes them as authored (with `givesHints: true` in both `content/characters.json` and the character's sheet), passes Punland's validator, and names schema 1.55

#### Scenario: Living places round 2, table service, and errands, queues and groups (schemas 1.56, 1.59 and 1.60)
- WHEN a game uses `Room.props` `presentWhen`, seated `eat`/`drink`/`chat`/`laugh` clips, or `hold` prop `state`
- THEN the bundle writes them as authored, passes Punland's validator, and names schema 1.56
- WHEN a game uses customer `orders`/`place`/`consumeMs` or server `serves`
- THEN the bundle writes them as authored, passes Punland's validator, and names schema 1.59
- WHEN a game uses `Patrol.once`, `{ pick, from }` stop pools, `heldState`, `pauseMs`, `queue`, `counterpart`, `seats`, `Room.seatGroups`, or `visit.with`
- THEN the bundle writes them as authored, passes Punland's validator, and names schema 1.60

#### Scenario: Title cards and going into a world (schema 1.62)
- WHEN a game's effects use `caption` (a title card, optional `ms`) or `enterWorld` (a world's id)
- THEN the bundle writes them as authored, passes Punland's validator, and names schema 1.62
- WHEN a caption is empty or its `ms` is not more than 0
- THEN the object is refused

#### Scenario: A musician's card (schema 1.110)
- WHEN a game's effects use `recruitCard` with a character of the game
- THEN the bundle writes it as authored, passes Punland's validator, and names schema 1.110
- WHEN it names a character the game does not have
- THEN the linter reports it as an error

#### Scenario: What a talk with several characters is called (schema 1.111)
- WHEN a conversation the engine plays has a `title`
- THEN the bundle writes it as authored, passes Punland's validator, and names schema 1.111
- WHEN the title is blank
- THEN the object is refused

#### Scenario: What a song weighs in a memory (schema 1.109)
- WHEN a memory has a `topic`, a `feeling` and a `listener`, or a knowledge item has an `aspect`
- THEN the bundle writes them as authored, passes Punland's validator, and names schema 1.109
- WHEN a memory has only one or two of the three, or a feeling, listener or aspect the engine does not have
- THEN the object is refused

#### Scenario: A photo taken in a cutscene (schema 1.106)
- WHEN a game's effects use `snap` (what is written on the print, optional `ms`)
- THEN the bundle writes it as authored, passes Punland's validator, and names schema 1.106
- WHEN a snap has no text or its `ms` is not more than 0
- THEN the object is refused

#### Scenario: Daily routines (schema 1.61)
- WHEN a game has a `routine` object for a character, with slots (from, to, room, and optionally door, errand, when, jitter)
- THEN the bundle writes `content/routines.json` with one entry per character, passes Punland's validator, and names schema 1.61
- WHEN a slot ends before it starts, starts at 24:00, overlaps another slot without conditions, or repeats a slot id
- THEN the object is refused
- WHEN a slot's door is not a door hotspot in its room, or its errand names no hotspot in its room
- THEN lint reports an error; an errand hotspot without a patrol is a warning

#### Scenario: Playtest presets (schema 1.99)
- WHEN a game has `preset` objects (id, name, about, act, and optionally room, after, when, opening)
- THEN the bundle writes `content/presets.json` with them in the game's order, passes Punland's validator, and names schema 1.99
- WHEN a preset names an act, room or anything in its conditions that the game hasn't
- THEN lint reports an error

### Requirement: Getting the bundle
The author SHALL be able to download the bundle from the app, an agent SHALL be able to export through Annie's MCP tools, and a job SHALL be able to fetch it with a game-export API token, which reaches nothing else; all three return the same bundle.

#### Scenario: An agent exports a game
- WHEN an agent exports a game through the MCP tools
- THEN it receives the same bundle the app would download

#### Scenario: A sync job fetches the bundle
- WHEN a job calls the export route with a personal API token of the game-export scope
- THEN it receives the same bundle, and the token reaches no other route or method

### Requirement: A game's version

Annie SHALL answer a request for a game project's version with a fingerprint of its stored game objects, how many there are, and when the most recently saved of them was saved, without exporting or linting the game. The fingerprint SHALL change when an object's content changes or an object is added or removed, and SHALL stay the same otherwise, so a job can sync only after a change. A project that is not a game SHALL be refused.

#### Scenario: Nothing changed
- WHEN the version is read twice with no edits in between
- THEN both fingerprints are the same

#### Scenario: An object is deleted
- WHEN a game object is deleted
- THEN the fingerprint changes and the count drops by one

### Requirement: Playtest logs and puzzle reports

An agent acting for the owner of a game project SHALL be able to list Punland's recent dev-site playtest sessions, read one session's log (the latest unless it names one), and read the puzzle-quality report, with friction per goal, for the dev or production site over up to 180 days. Annie SHALL only read from Punland. Sessions are the dev site's, whichever game they played, unless the agent names a game. When the connection to Punland is not configured, Annie SHALL say so and send nothing.

#### Scenario: Reading the latest session
- WHEN an agent asks for a playtest log without naming a session
- THEN it receives the latest session's log as Markdown, or as JSON if it asked for that

#### Scenario: Reading across invited users
- GIVEN Annie is configured for Punland's playtest logs and an invited user owns a game project
- WHEN an agent acting for that user lists dev-site sessions, reads a session log, or requests a dev or production puzzle-quality report with their own game project
- THEN by design (owner's decision, 2026-12-29), invited users may read each other's test-play records (whichever game they played unless the agent names one; records can include text testers typed) and the reports about play, so Annie returns Punland's records or report without narrowing them to the caller or their project

#### Scenario: Not configured
- GIVEN Annie has no token for Punland's playtest logs
- WHEN an agent asks for them
- THEN the answer names the missing setting

#### Scenario: Another user's game
- WHEN an agent asks with a project its user does not own, or one that is not a game
- THEN it is refused and Punland is not asked

### Requirement: The dev site

The export route SHALL let Punland's dev site (https://punland-dev.pages.dev), and no other origin, read a game's export from the browser, and a Dev site page SHALL connect that site with a new game-dev token on the author's confirmation. A game-dev token SHALL reach only the export route and the route that keeps a fixed chat.

#### Scenario: Connecting the dev site
- WHEN the author confirms on the Dev site page
- THEN a game-dev token named "Punland dev site" is created and the dev site opens with it in the fragment

#### Scenario: Opening the dev site from the dashboard
- WHEN the author has a GAME project and follows its Dev site link on the dashboard, the game's landing or its Game objects page
- THEN the dev site opens on that game in a new tab, with no token in the link

#### Scenario: Only the dev site reads across origins
- WHEN another origin, or the dev site on another route, asks across origins
- THEN Annie gives it no cross-origin access

### Requirement: Fixing a chat on the dev site

A character MAY hold written chats (`chats`: stages of an id, `when`, `note`, opening line and question-and-reply topics), which the export SHALL write to `content/chats.json` by character id (Punland schema 1.94), not to `content/characters.json`. `POST /api/projects/{id}/game/chats/{character}` with `{ stage }` SHALL keep the stage on the character, in place of its stage with that id or after the others, refusing a character the game doesn't have or a stage that isn't one.

#### Scenario: Keeping a chat fixed in dev mode
- WHEN the dev site posts a stage for a character
- THEN the character holds it, in place of the stage with its id, and the export's `content/chats.json` carries it

#### Scenario: Keeping when an option shows and what it gives
- WHEN the dev site posts a stage with a topic whose `when` lists conditions, or whose `gives` lists effects (`give`, `addGoal`, `reachGoal`, `learn`, `set`; any other is refused)
- THEN the character holds them, the export carries them as schema 1.103, and what they name counts as used by the character

### Requirement: Fixing a line on the dev site

`POST /api/projects/{id}/game/lines` with `{ was, text }` SHALL make every line field of the game's objects that says `was` word for word say `text`, answering how many objects changed, or 404 when none does. A game-dev token MAY send it from the dev site.

#### Scenario: Keeping a cutscene's line fixed in dev mode
- WHEN the dev site posts a stored line as it was and as fixed
- THEN every line field that said it says the fix, and nothing else in the objects changes

### Requirement: Changing what the story requires and gives on the dev site

`POST /api/projects/{id}/game/rules` with `{ edits }` SHALL put each edit's `now` in place of a list of conditions or effects of one of the game's objects (`kind`, `id`, `path`), checked as any save is, and SHALL keep all the edits or none. An edit whose list is no longer what it `was` SHALL be refused. A game-dev token MAY send it from the dev site.

#### Scenario: Changing a trigger's requirements in dev mode
- WHEN the dev site posts a character's trigger's `when` as it was and as changed
- THEN the trigger requires what was sent, and nothing else in the character changes

#### Scenario: The story changed meanwhile
- WHEN the list was changed in Annie after the dev site read it
- THEN nothing is saved and the answer says to reload the game

### Requirement: Reports from the dev site

`POST /api/projects/{id}/game/reports` (multipart: `text`, a `context` JSON object, an optional screenshot `file`), which the dev site's game-dev token reaches, SHALL keep a report on a GAME project, refusing one with neither words nor a screenshot. The Reports screen and the MCP tools `list_game_reports`, `get_game_report` (the screenshot as an image) and `update_game_report` SHALL list them newest first and mark each done or open with a note.

#### Scenario: Reporting from the dev site
- WHEN the dev site posts a report with a screenshot and where the player was
- THEN it is listed open with that place, `get_game_report` gives its context and screenshot, and `update_game_report` marks it done with a note

#### Scenario: A report starts the report task at once
- GIVEN `REPORT_TASK_FIRE_URL` and `REPORT_TASK_FIRE_TOKEN` name a Claude Code scheduled task's API trigger
- WHEN a report is saved
- THEN Annie POSTs the report's id to that trigger after answering, and a failure there is logged without failing the report

