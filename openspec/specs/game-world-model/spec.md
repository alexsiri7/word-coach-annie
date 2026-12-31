# game-world-model

## Purpose

An author building an adventure game in Annie describes how the game works as data: what the player can carry, what is true about the world, which stats, acts and endings there are, and what each interaction does. The engine (Punland) plays that data, so everything here is limited to what the engine can run. The same data is what the linter checks and the export writes.

## Requirements

### Requirement: Game objects
Annie SHALL let the author create, edit and delete the objects a game is made of: items, flags, stats, acts with their goals, worlds, puzzles, rankings, watches, instruments and the optional single weeks configuration (`kind: "weeks"`, `id: "weeks"`). They live in the story bible of a game project, next to its characters and locations.

#### Scenario: Adding an item
- WHEN the author adds an item with a name and the line said when it is used on something it does not fit
- THEN the item is listed in the project's game objects and can be named by rules and interactions

#### Scenario: A score the player never sees
- WHEN the author marks a stat hidden from the player
- THEN rules change and test it like any other stat, and the game never shows its number

#### Scenario: A total of other scores
- WHEN the author makes a stat the sum of other stats
- THEN it has no start of its own, it is always the sum of their values, and Annie refuses a sum that names an unknown stat or the stat itself

#### Scenario: A ranking
- WHEN the author makes a ranking of the protagonist, a character and named entries, each scoring a number or a stat plus an offset under conditions, with an optional row `name` overriding the entry's display name while that row is in force (`{protagonist}`/`{band}` substitution applies; schema 1.54)
- THEN its entries are ordered by score, highest first, a tie going to the entry listed first, and Annie refuses two entries with one id, two that are the protagonist, or a blank row name

#### Scenario: An entry off the chart
- WHEN the author gives a ranking entry only score rows with conditions, such as a musician who scores while not in the band
- THEN while none of them holds the entry is off the chart, not listed or placed, and Annie saves and exports it as it is

#### Scenario: A ranking board
- WHEN the author makes a hotspot show a ranking, with how many places
- THEN looking at it opens the chart of places and names, the player's line highlighted, and Annie refuses a board naming a ranking the game does not have, while the linter asks only a rank condition, not a board or a showRanking, for an entry of the ranking

#### Scenario: Something that happens by itself
- WHEN the author makes a watch with conditions and effects
- THEN the game runs its effects the moment its conditions come to hold, once unless it repeats, and Annie refuses a watch with no condition

#### Scenario: A band member's terms
- WHEN the author gives a character conditions to stay and effects for quitting
- THEN while the character is in the band, the moment those conditions stop holding the character leaves and the quitting effects run

#### Scenario: Deleting an object that is in use
- WHEN the author deletes an item or flag that a rule or interaction names
- THEN Annie lists where it is used and does not delete it until the author confirms

### Requirement: Conditions
Rules SHALL be written only from the engine's vocabulary: has, wearing, pickedUp, gathered, flag (optional is), stat (against a number or another stat plus offset), highest (among, optional tie: "first" | "recent"), act, goal, shown, visited, world, known, talked, rank, inBand, bandHas, bandSize, bandNamed, songs, ago, week, day, showNight, dayOver, ran (watches only), any (non-empty OR list) and not. Annie MUST refuse a condition outside that vocabulary or naming an object that does not exist.

#### Scenario: Building a rule
- WHEN the author gives an interaction the condition 'has the map' and the effect 'say a line'
- THEN the rule is saved and shows in the interaction

#### Scenario: Wearing an item
- WHEN the author gives a rule the condition 'wears the cap and glasses'
- THEN it holds while the player wears that item: a wear effect put it on, and no takeOff or take has taken it off

#### Scenario: One score ahead of another
- WHEN a condition says stat paws is at least stat dog plus 1
- THEN it holds while Paws's score is ahead of the dog's, and Annie refuses it when either stat does not exist

#### Scenario: The highest of four scores
- WHEN an act's next entry needs looks to be the highest of music, looks, online and lyrics (optionally with `tie: "first"` or `"recent"`, schema 1.54)
- THEN it holds while no other of them is above looks, a tie going to the one listed first (or the one raised most recently when `tie` is `"recent"`), and Annie refuses it when looks is not among them, among names fewer than two stats, or tie is neither `"first"` nor `"recent"`

### Requirement: The band
Annie SHALL let a character play instruments, each with a skill from 1 to 5 and the stats it raises while they are in the band. The effects join (a character, as an instrument) and leave, and the conditions inBand (a character), bandHas (an instrument, at a skill or better) and bandSize (at least, at most, or both) SHALL be part of the rule vocabulary. Annie MUST refuse an instrument the game does not have.

#### Scenario: Recruiting a musician
- WHEN the author makes a rule join a character to the band as an instrument they play
- THEN while they are in the band what they play raises its stats, a leave takes it back, and inBand, bandHas and bandSize read the band

#### Scenario: A musician on an unknown instrument
- WHEN the author saves a character who plays an instrument the game does not have
- THEN Annie refuses it and names the instrument

### Requirement: The NPC model and the player's questions
Annie SHALL let the author give a character a personality, act-aware situation lines, goals, knows and doesNotKnow; write questions and knowledge items (with optional common and act-limiting acts, effects and useItems); and add game-wide says lines to game settings. Legacy empty character onGoal values SHALL be dropped silently.

#### Scenario: Who knows what
- WHEN the author ticks a character against a knowledge item in the who-knows-what table
- THEN the character knows it; for common knowledge, unticking makes the character a stranger to it

#### Scenario: A knowledge item names a question that does not exist
- WHEN a knowledge item answers an id that is neither a question nor a goal of the game
- THEN the linter reports it as an error

### Requirement: Facts the player finds out
A knowledge item that answers no question or goal, and is not a memory, SHALL be a fact the player finds out through a learn effect; it needs no line. The export SHALL keep a fact off every character's sheet and tell every character that the player has found it out, in a game-wide says line that holds only once it is known. An item that answers something MAY have a found text, told the same way. An item MAY list the words that give it away (`mentions`), which the linter checks.

#### Scenario: A clue becomes known (schema 1.68)
- WHEN a game has a fact and an effect that learns it
- THEN the bundle's content/says.json holds a line with that fact under a known condition, after the game's own says lines, and the manifest names schema 1.68

#### Scenario: An answer that is also found
- WHEN a knowledge item answers a question and has a found text
- THEN content/says.json tells every character that text once the item is known, and content/knowledge.json does not hold the found text

### Requirement: Strangers and pronouns
A character MAY have pronouns (he, she or they), which other characters' chats are told, and a stranger description, which the player sees in place of the name until they hear it. Without a description the player knows the name from the start. Annie SHALL refuse any other pronouns and a blank description, and SHALL export both with the character.

#### Scenario: A badger nobody has introduced (schema 1.65)
- WHEN the author gives a character the stranger description "Badger in a flat cap"
- THEN the bundle's content/characters.json holds it, and the manifest names schema 1.65

#### Scenario: Pronouns (schema 1.87)
- WHEN the author gives a character the pronouns she
- THEN content/characters.json holds them, and the manifest names schema 1.87

### Requirement: Playing on without the AI
A character's trigger MAY have an ask, the prompt the player is shown to set it off when the AI is unavailable. Annie SHALL export it with the trigger, and the linter SHALL report a blank one as an error.

#### Scenario: A favour asked offline (schema 1.90)
- WHEN the author gives a trigger the ask "Will you let me pass?"
- THEN content/characters.json holds it on the trigger, and the manifest names schema 1.90

### Requirement: Effects
A rule's effects SHALL come only from the engine's vocabulary, the effects listed below. Annie MUST refuse an effect outside it, or one naming an object that does not exist.

#### Scenario: The vocabulary
- WHEN a rule names one of say, goTo, goBack, enter, exit, wait, pickUp, give, take, wear, takeOff, gather, set, talk, changeStat, reachGoal, addGoal, move, hide, show, zoom, zoomOut, chat, hold (with optional state), putAway, compose, sing, dollyZoom, expression, announce, converse (a conversation, from a node and in a play mode), ask, learn, fade, snap, showRanking, sound, music, join, leave, face, gesture, perform, sit, stand, propState, closeWeek, nameBand, recruitCard, startDay or endDay
- THEN Annie accepts it with the fields the engine gives it

#### Scenario: Deals, memories and songs, and weeks (schemas 1.47 to 1.49)
- WHEN a character has deals (with asks, requires, notYet, judge, show/say, choose from plays with `$choice` in gives.effects, repeat, reveal, gives, done), or a structured personality `{ caresAbout?, dislikes?, happyWhen?, grumbles? }` (with optional `persona` for its improv voice)
- THEN Annie validates every rule, reference and quality constraint, and exports deals and structured personalities in `content/characters.json` without repeating deals on `characters/<id>.json`
- WHEN a knowledge item has `memory: { name?, model, reminisce, line, tags }`, a `compose` effect has `compose: 3`, `memories: true`, optional `quality` and `needMore` and spots, or an interaction uses the verb `write`
- THEN Annie accepts them (requiring `memory.model` to be a character or object model and allowing `answers` and `line` to be omitted on memory knowledge items)
- WHEN the game has a `weeks` config (`id: "weeks"`) with actions, show room/hotspot, `from`/`until` gates, optional `nudge`, `onClose` reactions and `director` bounds, or uses `ago`, `week` or `closeWeek`
- THEN Annie validates all references and bounds and exports `content/weeks.json`

#### Scenario: Editing a character's deals
- WHEN the author opens a character that has deals
- THEN its form lists them in a table with their id, goal, asks, judge, show and say, and what makes each deal exist, stated, ready and done, and a deal's id in the table goes to its form
- AND the author can edit every field of a deal there, including reveal, choose, repeat and an engine-judged deal's optional say

#### Scenario: Editing weeks and band personalities in the forms
- WHEN the author opens Weeks
- THEN the form edits the act or flag weeks run from and stop at, the director's `maxSwing`, `maxLeaves` and `minBand`, and its news lines, and keeps the director's other fields
- AND it offers an act or flag gate only when the game has an act or a flag
- AND each pool of news lines says which names the game fills in for it, `{band}` among them
- WHEN the author sets what a character cares about, dislikes or grumbles in the character's form
- THEN the character's improv voice and `happyWhen` are kept, and the voice is kept too when those are cleared again

#### Scenario: A warning that the rival is courting a band member
- WHEN the author writes a line at a spot, such as the dog saying a member was seen chatting with him, shown while the member is in the band, the dog tops the chart and the member's `happyWhen` does not hold
- THEN Annie saves and exports it as an ordinary interaction with those conditions; a personality has no field for such lines

#### Scenario: Trigger gate awareness (schema 1.46)
- WHEN the author gives a character trigger notYet entries with optional conditions and text describing what is needed in words
- THEN Annie saves the character, checks every condition reference, warns on digits in the text, and exports notYet in both content/characters.json and the character's sheet as schema 1.46

#### Scenario: Body language and moving about (schema 1.38 to 1.42)
- WHEN a rule makes the protagonist or a character gesture (nod, headshake, shrug, point, wave, clap, look, bored, curious, smug, panicked, give or take) or perform a stage loop (strum, sing, drum, keys, trumpet, bass, tambourine or bongos, or null to stop), sits the protagonist on a seat of the scene or stands them up, walks a character placed in the room in or out by a door hotspot (enter, exit), or gives a say a gesture and a mood (neutral, bored, curious, smug, panicked or surprised)
- THEN Annie saves it, and refuses a gesture, performance or mood the engine does not have, in the engine's words (must be one of …)
- AND a say with a gesture is one say, not a say and a gesture effect

#### Scenario: A song candidate resting in a pose
- WHEN a compose effect's spot has a pose, such as { x: -2.6, z: -2, pose: "sit" }
- THEN Annie saves it, the effect editor picks it per spot (standing when none), and moving the spot keeps it
- AND Annie refuses a pose the engine does not have, in the engine's words (must be one of …)
- AND a character candidate shown at the spot rests in that pose, while an object there stands

#### Scenario: Hint ladders (schema 1.55)
- WHEN a goal or a character deal defines a hint ladder `hints: [{ after: { steps?, asks? }, text }]`, or a character sets `givesHints: true`
- THEN Annie validates that each step's `after` gives non-negative whole numbers for `steps`, `asks` or both and non-empty `text`, lets the author edit them in the goal, deal and character editors, and exports `givesHints: true` on both `content/characters.json` and the character's sheet

#### Scenario: Computed stat amounts (schema 1.54)
- WHEN a `changeStat` effect uses `{ stat, times?, plus?, max? }` as its `by` amount (computing `stat × (times ?? 1) + (plus ?? 0)` capped at `max`)
- THEN Annie accepts it (including when `by.stat` is a `sumOf` stat), tracks and renames `by.stat` as a stat reference, and refuses an unknown `by.stat` or unknown keys

#### Scenario: An unknown effect
- WHEN a rule names an effect the engine does not have
- THEN Annie refuses it and lists the effects it does accept

#### Scenario: Putting on and taking off an item
- WHEN a rule's effects wear an item and later take it off
- THEN the wear puts on the item if the player carries it, drawing the player model's worn_<item> nodes, and the takeOff takes it off; a take of a worn item takes it off first

#### Scenario: A fade
- WHEN a rule fades the screen out or in over 0 ms, or to a colour other than black or white
- THEN Annie refuses it

#### Scenario: A call-out on a button
- WHEN a rule announces something at a button other than the bag, the goals or a world of the game
- THEN Annie refuses it

### Requirement: Band name and songs written
Rules SHALL accept `{ "bandNamed": true }`, `{ "songs": { "atLeast"?: N, "atMost"?: M } }`, and `{ "nameBand": true }`, and `{band}` text substitution SHALL fall back to "the band" while unnamed. Annie MUST refuse non-true `bandNamed` or `nameBand`, a `songs` condition with neither bound, or `atLeast > atMost`.

#### Scenario: Naming the band and checking songs written
- WHEN a rule uses `{ "bandNamed": true }`, `{ "songs": { "atLeast": 1 } }`, `{ "nameBand": true }`, or `{band}` in spoken text
- THEN Annie accepts them in the schema, editors and MCP tools, and previews `{band}` as "the band" while unnamed

### Requirement: Compose onWritten effects
A `compose` effect MAY include `onWritten` effects that run only when a song is actually written, before trailing effects. Annie MUST refuse a nested `compose` or a `pickUp` inside `onWritten`.

#### Scenario: Running effects only when a song is written
- WHEN a `compose` effect includes `onWritten` effects such as setting a flag or reaching a goal
- THEN Annie saves and exports them, and refuses a nested `compose` or `pickUp` inside `onWritten`

### Requirement: Days in a week
When `weeks` sets `unit` (`"steps"` or `"days"`) or `day` (`endLine`, `sleep`, `morningLine`, `fadeMs`, `onEnd`, `onMorning`, `startWith`), Annie SHALL validate references, sleep arrival points and forbidden reaction effects (`pickUp`, `talk`, `compose`, `startDay`, `endDay`). Rules SHALL accept `{ "startDay": true }`, `{ "endDay": true }`, `{ "day": { "atLeast"?, "atMost"? } }`, `{ "showNight": true }`, `{ "dayOver": true }`, and `ago` with `of: "day"`.

#### Scenario: Configuring days in a week
- WHEN the author sets `weeks.unit` to `"days"` with `weeks.day` sleep config and uses `startDay`, `endDay`, `day`, `showNight`, `dayOver` and `ago` with `of: "day"`
- THEN Annie accepts them in the schema, editors and MCP tools, and refuses nested `startDay` or `endDay` inside `weeks.day` reactions

### Requirement: Sound
A room MAY name its music and its ambience, a sound effect SHALL play a one-shot, and a music effect SHALL change the music until the room changes, or stop it with null. Each sound SHALL be named by the engine's sound registry as `<kind>/<name>`, of the kind its place needs.

#### Scenario: Sound
- WHEN a room's music or ambience, or a sound or music effect, names a sound not of the form `<kind>/<name>` for its kind (sfx for a one-shot)
- THEN Annie refuses it

### Requirement: Interactions
Each interaction on a hotspot SHALL have a verb (look, use, talk, pickup, go, sit or write), an item when the verb is use, optional conditions that must all hold, an ordered list of effects, and optionally the clip the player plays as it runs.

#### Scenario: An interaction's clip (schema 1.41)
- WHEN the author has a look at a door play knock, or a use play give
- THEN the interaction saves with that clip (knock, open_door, give, take, reach_high, reach_mid, pickup, use, point or look) and the export writes it in place of the clip the engine would pick

#### Scenario: Using an item on a hotspot
- WHEN the author adds a use interaction naming an item, with the effects 'take the item' and 'set a flag'
- THEN, once exported, using that item on that hotspot runs those effects in order

#### Scenario: A condition gates an interaction
- WHEN a hotspot has several interactions with the same verb and the first one's condition does not hold
- THEN the first interaction whose conditions all hold is the one that runs

### Requirement: Objectives the player can ask about
A goal MAY say how the player asks characters about it while it is open: in the author's words, or never; left unsaid, the player asks by its name. A knowledge item MAY answer goals as well as questions. The linter SHALL warn of a goal asked in the author's words that no knowledge item answers, and of a question whose id is a goal's.

#### Scenario: A knowledge item answers an objective
- WHEN the author makes a knowledge item answer the goal "Go to The Three Crows" and a character knows it
- THEN the game saves and exports, and the export names schema 1.31

#### Scenario: Nobody can help
- WHEN a goal is asked about in the author's words and no knowledge item answers it
- THEN the linter warns that every character can only shrug

#### Scenario: A question with a goal's id
- WHEN a question has the same id as a goal
- THEN the linter warns that a knowledge item answering it is ambiguous

### Requirement: Puzzles
A puzzle SHALL have a name and three parts: requires (conditions that make it available), solved_when (the condition that marks it done) and grants (the effects when it is solved). A puzzle MUST NOT hold logic of its own: it only names and orders conditions, flags and effects the game already has. Puzzles depend on each other through the flags they grant.

#### Scenario: Defining a puzzle
- WHEN the author defines the puzzle 'get a working guitar' that requires the broken guitar and is solved when the flag guitar_fixed is set
- THEN the puzzle shows what it needs, what solves it and what it grants

#### Scenario: Seeing what depends on what
- WHEN a puzzle's requires names a flag that another puzzle grants
- THEN both puzzles show the dependency

### Requirement: Puzzle chart
Annie SHALL show a game's puzzles as a chart: a card per puzzle with what it needs, when it is done and what it grants; an arrow to each puzzle it unlocks; and the acts' goals, with an arrow from each puzzle that reaches one. A goal no puzzle reaches SHALL be marked; a goal that holds goals is not marked this way, since it is reached once they all are.

#### Scenario: One puzzle unlocks another
- WHEN one puzzle grants a flag and another needs it
- THEN the chart puts the second puzzle after the first, with an arrow between them

### Requirement: Editing puzzles in the chart
Picking a puzzle in the chart SHALL let the author edit its name, conditions, done-when condition and grants as rows picked from the game's objects, and add and delete puzzles. The chart's arrows SHALL follow the edits as they are made.

#### Scenario: Linking a puzzle to a goal
- WHEN the author gives a puzzle the grant "reach goal" with one of the acts' goals
- THEN the puzzle is saved with that grant and the chart draws an arrow from it to the goal

#### Scenario: A refused edit
- WHEN a puzzle's edit is refused by the server
- THEN the editor shows the server's reason and the edit is not reported as saved

### Requirement: Acts, goals and endings
An act SHALL list its goals and its next entries in order. Annie MUST require the last next entry of an act that is not final to have no condition, so an act always leads somewhere. A goal reached in an earlier act SHALL still count in later acts: its goal and shown conditions keep holding.

#### Scenario: Branching to an ending
- WHEN the author gives the last act one next entry per ending, each with conditions on flags or stats, and a final one with no condition
- THEN the act can always continue, and the endings are listed

#### Scenario: An act that can get stuck
- WHEN the last next entry of an act that is not final has a condition
- THEN Annie reports the problem

#### Scenario: A goal of an earlier act still counts
- WHEN act 2 has a rule with the condition goal play-crows, a goal of act 1, or not goal clean-bathroom
- THEN the linter does not treat the goal as no longer reached once act 1 is over, and the export names schema 1.35, from which the engine keeps the goals of finished acts (and, in a game started in a later act, counts every goal of the acts before it on its path)

### Requirement: What starting an act does
An act MAY say what plays when it begins, as a list of effects written once on the act (the engine's act `onStart`, punland schema 1.35): after the effects that reached the previous act's last goal, and as the first thing of a game started in that act. Like a goal's onReach, its effects MAY go to another room but MUST NOT pick up, talk or compose, and Annie SHALL report them. The linter SHALL count them as effects of the game, and a bundle that has one SHALL name schema 1.35.

#### Scenario: Act 2's opening written once
- WHEN the author gives act 2 a When it starts list with the milk, a line and a goTo
- THEN Annie saves the act with its onStart, the linter counts the room as reached, and the export writes it and names schema 1.35

#### Scenario: An act's start that talks
- WHEN an act's onStart has a talk effect
- THEN the linter reports that the effect goes only in a hotspot's interactions, and the export is refused

### Requirement: An act's look
An act MAY have a filter, a look over the whole view while it plays: glitter or sepia. Annie SHALL refuse any other and export it as authored. It is not the act picker that filters the game's lists.

#### Scenario: A flashback act (schema 1.64)
- WHEN an act has the filter sepia
- THEN the bundle's acts file holds it, and the manifest names schema 1.64

### Requirement: Starting conditions of an act
An act MAY have starting conditions: what a game started in that act begins with, as if the earlier acts were played. They SHALL be conditions of the game's vocabulary limited to has, pickedUp, gathered, flag, stat, highest, visited and known, each possibly under not, and Annie MUST refuse any other. The engine makes them hold when a game starts in the act, and ignores them when the act is reached in play.

#### Scenario: Act 2 starts with what act 1 leaves
- WHEN the author gives act 2 the starting conditions flag arrived and has guitar, and plays from act 2
- THEN the new game is in act 2 with the arrived flag set and the guitar carried

#### Scenario: Act 2 starts in the pub
- WHEN the author has act 2 start in the pub, and plays from act 2
- THEN the new game begins in the pub at its start point, the act saves its start room, and the export writes it and names schema 1.34

#### Scenario: A start point off the room's floor
- WHEN the author saves an act that starts at a point off its room's floor
- THEN Annie refuses it, naming the point and the room

#### Scenario: A goal as a starting condition
- WHEN the author saves a starting condition naming a goal
- THEN Annie refuses it, naming the conditions a game can start with

### Requirement: An item's model
An item MAY name the object model the bag shows it by. Annie SHALL refuse a save that names a model the game lacks or one that is not an object model, and the linter MUST flag an item whose model is not an object model. Left out, the engine shows the object model with the item's id if there is one, else the item's icon.

#### Scenario: A flyer shown by its prop
- WHEN the author gives the item lesson-flyer the model object/flyer
- THEN the item saves, and the export writes its model and names schema 1.33

#### Scenario: A character model for an item
- WHEN the author saves an item whose model is a character model
- THEN Annie refuses it, saying the model is a character model, not an object model

### Requirement: An item that is a photo
An item MAY be an instant photo of a picture, named by a path of the form pictures/<folder>/<name>.webp in lowercase letters, digits and hyphens: the player is shown the print as it goes into the bag, and the bag shows the picture. Annie SHALL refuse a path of any other form and export it as authored.

#### Scenario: A photographed clue (schema 1.98)
- WHEN an item has the photo pictures/detectives-office/paw-print.webp
- THEN the bundle's items file holds it, and the manifest names schema 1.98

### Requirement: Stats that count what is carried or draw notice
A stat MAY say what each of the game's items adds to it while the player carries it; a stat that is the sum of others MUST NOT. A stat MAY say how the townsfolk notice the player by it: no one below one level, everyone from a higher one, and no one while its conditions fail. Annie SHALL refuse an upper level that is not above the lower, and the linter SHALL report an error on every stat with a notice level after the first.

#### Scenario: Weight on a scale (schema 1.93)
- WHEN a stat says the pumpkin adds 4 while carried
- THEN the bundle's stats file holds it, and the manifest names schema 1.93

#### Scenario: Two kinds of fame (schema 1.85)
- WHEN two stats have a notice level
- THEN the linter reports an error on the second, naming the first
- AND a game with one names schema 1.85

### Requirement: Objectives tree
An act's goals SHALL form a tree of objectives, as the engine plays them (punland issue 188): a goal MAY hold child goals, to any depth, and is reached once all of them are; a goal MAY be hidden, so it does not show until an addGoal effect, or a reachGoal, names it or a goal below it. The shown condition holds once a goal shows. A goal id MUST be unique across the whole game, nested goals included.

#### Scenario: A tree of objectives
- WHEN the author gives a goal a hidden child goal with a hidden child of its own, and a rule adds the deepest one with addGoal when the middle one is not shown
- THEN Annie saves the act with its tree and the rule

#### Scenario: A goal id used twice
- WHEN a goal nested in one act has the id of a goal in another act
- THEN Annie refuses the act, naming the nested goal's field

### Requirement: What a goal shows the player
A goal MAY have a description of what it is about, a short note shown under its name, and an icon from the engine's set (such as key, clue or guitar). Annie SHALL refuse an empty description or note and an icon the engine does not have, and SHALL export each as authored.

#### Scenario: A goal explained (schema 1.88)
- WHEN the author gives a goal a description
- THEN the bundle's acts file holds it, and the manifest names schema 1.88

#### Scenario: A note and an icon
- WHEN a goal has a note and the icon clue
- THEN the bundle's acts file holds both, and neither raises the schema version the manifest names

### Requirement: What reaching a goal does
A goal MAY say what reaching it does, as reactions written once on the goal (the engine's goal `onReach`, punland schema 1.13): the engine runs the first whose conditions hold however the goal is reached. Its effects MAY go to another room. The linter SHALL count them as effects of the game, and a bundle that has one SHALL name schema 1.13.

#### Scenario: One moment, written once
- WHEN the author adds "When reached" to a goal and gives it a line and a goTo
- THEN Annie saves the act with the goal's onReach, the linter counts the room as reached, and the export names schema 1.13

### Requirement: Worlds
A world SHALL have a start room and MAY be locked until all of its unlock conditions hold.

#### Scenario: A locked world
- WHEN the author locks a world and gives it an unlock condition
- THEN the world stays locked until the condition holds

### Requirement: Pressing a world
A world MAY have reactions to its button being pressed: the first whose conditions hold runs instead of the player going in, and with none holding the player goes in. The linter SHALL check them as it checks any rule.

#### Scenario: Not yet (schema 1.63)
- WHEN a world has a press reaction that says a line and sets a flag, while that flag is not set
- THEN the bundle's worlds file holds it, and the manifest names schema 1.63

### Requirement: Agent access
Everything above SHALL be readable and writable through Annie's MCP tools, with the same validation as in the app.

#### Scenario: An agent adds a flag
- WHEN an agent creates a flag through the MCP tools
- THEN it appears in the app's game objects, and an invalid one is refused with the same message the app gives

### Requirement: Model renders and notes
The game SHALL be able to post a render of each of its models to Annie, with the token that posts location snapshots. Annie SHALL keep a model's renders on a story object of its own that the story bible does not list, and the game objects page SHALL show the latest render with the author's notes pinned on it, as a location's snapshots are.

#### Scenario: Noting a change on a character
- WHEN the game has posted a render of the dog's model
- THEN the dog's model in the game objects page shows the render, and a note the author pins on it is kept with it

### Requirement: Game landing
A GAME project SHALL open on a landing with a tile per game editor (game objects, conversations, cutscenes, puzzle chart, rooms) and what each holds, the linter's errors and warnings each linking to the editor that fixes it, Export, and a Story tile and link. A game's story view SHALL show its outline, scene editor and story bible, without the manuscript-only buttons; its scene URLs SHALL open there. A writing project SHALL open on its manuscript as before.

#### Scenario: Opening a game
- WHEN the author opens a GAME project
- THEN the landing shows the five editor tiles with their counts, a Story tile, the check's findings, Export, and the Story link

#### Scenario: A game's story view
- WHEN the author follows the Story tile or link of a GAME project
- THEN the outline of acts, chapters and scenes and the characters, locations, world and notes show, with no peer review, or Writing progress, Timeline, Story graph, Preview as reader, Submissions, Contests, Manuscript AI or Annotations button

#### Scenario: Editing a game's scene
- WHEN the author opens a scene from a GAME project's outline
- THEN the scene's editor opens with its prose

#### Scenario: A game's scene URL
- WHEN the author opens a scene URL of a GAME project
- THEN the scene opens in the game's story view, not the landing

#### Scenario: Opening a novel
- WHEN the author opens a writing project
- THEN the manuscript view opens as before

### Requirement: Editing in the app
Annie SHALL give a GAME project a game objects page where the author edits every kind of game object with forms, never written JSON, and the rules inside them as structured rows. An edit SHALL be saved shortly after it is made. Deleting an object that others use SHALL first list where it is used.

#### Scenario: Every kind has a form
- WHEN the author opens the page
- THEN the game's settings, items, flags, stats, acts, worlds, characters, props and models each have a form
- AND an item's uses, a world's unlock conditions, an act's next acts and a character's goal reactions are edited as structured rows

#### Scenario: A refused save
- WHEN Annie refuses a save
- THEN the page shows Annie's reason until a later save succeeds

#### Scenario: Editing an item
- WHEN the author changes an item's line for when it does not fit
- THEN the item is saved with the new line

### Requirement: Duplicating an object
The author SHALL be able to duplicate an object on the game objects page: the copy SHALL be saved under a fresh id (`<id>-copy`, else `<id>-copy-2` and on) and opened. A copied act's goals SHALL get ids no act uses, since a goal id names one goal in the whole game.

#### Scenario: Duplicating an object
- WHEN the author duplicates the item "guitar"
- THEN an item "guitar-copy" like it is saved and opened, and duplicating "guitar" again saves "guitar-copy-2"

#### Scenario: Duplicating an act
- WHEN the author duplicates an act
- THEN the copy's goals get ids no act uses, and the copy's own rules that named the act's goals name the copies

### Requirement: A finding opens its field
A finding's link on the game landing SHALL carry the field it names, and the room editor and the game objects page SHALL scroll to the input for that field, or the nearest part of the form above it, and highlight it for a moment. A field the editor cannot find SHALL just open the object.

#### Scenario: A finding opens its field
- WHEN the author follows a finding on a room hotspot's interaction, or on an item's use
- THEN the room editor opens with that hotspot selected, or the game objects page with that item, scrolled to the interaction's or the use's row and highlighting it for a moment

#### Scenario: A field the editor does not show
- WHEN the author follows a finding whose field no part of the form is marked for
- THEN the editor opens on the finding's object

### Requirement: Renaming an id
Annie SHALL let the author (in the game objects page) and an agent (through an MCP tool) change the id of a game object or a goal. One rename SHALL change, whole or not at all, the object and every place the game names it: rules, exits, start rooms, knows and answers, rankings, hotspot entities, models and act tags. Annie MUST refuse an id the kind already has (for a goal, any act), an invalid id, a missing object and the game's settings, and then change nothing.

#### Scenario: Renaming a flag
- WHEN the author renames a flag that rooms, items, characters, cutscenes and conversations read and set
- THEN each of those rules names the new id, the flag is listed under it, and the linter finds nothing new

#### Scenario: Renaming a room
- WHEN the author renames a room that an exit leads to and the game starts in
- THEN the exit and the game's start name the new id, and the room keeps its location and act tags

#### Scenario: Renaming a goal
- WHEN the author renames a goal that a hotspot reaches and another goal opens
- THEN the act holds the goal under its new id and the hotspot and the goal that opens it name it

#### Scenario: A taken id
- WHEN the author renames an object to an id another object of its kind has
- THEN the page shows Annie's reason and nothing in the game changes

#### Scenario: Reselecting the renamed object
- WHEN a rename in the game objects page succeeds
- THEN the page shows the game as renamed with the object selected under its new id

### Requirement: Renaming conversation nodes
Annie SHALL let an agent (through an MCP tool) change the ids of nodes of one or more conversations. One rename SHALL change, whole or not at all, the nodes, the links between them, the conversation's entry and every rule of the game that starts the conversation at one of them. Annie MUST refuse a conversation or node the game lacks and an id two nodes of a conversation would share.

#### Scenario: Renaming the nodes of a conversation
- WHEN an agent renames nodes that others lead to and a room's cutscene starts at
- THEN every link and the cutscene name the new ids, and the linter finds nothing new

#### Scenario: A taken node id
- WHEN an agent renames a node to an id another node of its conversation keeps
- THEN Annie says why and nothing in the game changes

### Requirement: Pickers show names
A picker of another game object SHALL list each object by its name with its id beside it, so the author finds it by name, and SHALL store the id. A kind without names (flags, knowledge, conversations, models) SHALL be listed by id. A cutscene's preview and its scene list SHALL write the objects they name by their names.

#### Scenario: A picker shows names
- WHEN the author picks the item a rule names, in a game whose item "mane-string" is called "Mane string"
- THEN the picker lists it as "Mane string — mane-string", goals are listed by name indented under their parents, and picking it stores "mane-string"
- AND an id the game lacks is still listed as missing

#### Scenario: A cutscene names what it uses
- WHEN a scene's conditions name an item and a room
- THEN the preview's scene list reads them by their names

### Requirement: Saves from an older copy
An editor's save SHALL name the version of the object it was made from. When the stored object has changed since, Annie SHALL refuse the save instead of overwriting the change, and the editor SHALL show the stored object and say the edit was not saved. A save that names no version, as an agent's does, SHALL replace the object as before.

#### Scenario: Someone else changed the room
- WHEN the author edits a room that was changed by someone else after the page loaded it
- THEN the edit is not saved, the page shows the changed room, and it says the change has to be made again

#### Scenario: Deleting an object in use
- WHEN the author deletes an item a room's hotspot uses
- THEN the page lists that hotspot and keeps the item until the author deletes it anyway

#### Scenario: A final act
- WHEN an act has no next act
- THEN the page shows it as an ending

#### Scenario: Building an objectives tree
- WHEN the author adds a goal, a goal under it and a goal under that, marks the deepest one as appearing during play, then indents, outdents and reorders goals
- THEN the act is saved with the goals nested as the page shows them, and the rule editor lists them indented under their parents

### Requirement: Links between game editors
Wherever a game editor shows a reference to another game object, the author SHALL be able to open that object's editor with one click, on that object. Every editor address SHALL come from one helper, and each editor SHALL open on the object its address names and keep the address showing what is selected, so the browser's Back returns to it.

#### Scenario: From a cutscene to a character and back
- WHEN a cutscene has a line said by the cop and the author clicks the cop's name in its screenplay
- THEN the game objects page opens with the cop selected, and the browser's Back returns to that cutscene

#### Scenario: A character's pages
- WHEN the author looks at a character in the game objects page or at a character's cutscene
- THEN it links to the character's game object, its conversation and its cutscenes

#### Scenario: References in rules and rooms
- WHEN a rule names an item, flag, stat, act, goal, room, world or character, or a room hotspot names a character or leads to a room
- THEN an open link beside it opens that object's editor; a goal opens its act

#### Scenario: What uses an object
- WHEN the author looks at an object in the game objects page
- THEN a "Used by" section lists every object and field in the game that names it (rules, conditions, hotspots, cutscenes, conversations, knowledge, act goals, models and the other links a delete lists), each with a readable field path and a link to the editor that shows it (a room's opening or a character's goal reaction opens its cutscene); an act's list includes what names its goals, with the goal named; it is worked out from the objects the page has loaded, so it follows unsaved edits
- AND for a flag the section is split into "Set by" (effects that set it) and "Read by" (conditions that read it)
- AND when nothing names the object it says "Nothing uses it yet"

#### Scenario: Opening at an address
- WHEN the game objects page, a room, a conversation, the cutscenes page or the puzzle chart is opened at an address
- THEN it shows the addressed object selected

#### Scenario: No address by hand
- WHEN any page links to a game editor
- THEN its address comes from the shared helper, which a test checks

### Requirement: Moving between game screens
Every game screen (game objects, the rooms list and a room, cutscenes, the puzzle chart, the conversations list and a conversation, and the story) SHALL show one bar of the game's screens, from the same list as the landing's tiles, with the current screen marked.

#### Scenario: The screens' bar
- WHEN the author is on the rooms list or a room
- THEN a bar links Game objects, Rooms, Cutscenes, Puzzle chart, Conversations and Story to the same places as the landing's tiles, with Rooms marked as the current screen

### Requirement: Jumping to anything in a game
Cmd/Ctrl+K, or the Jump button of the screens' bar or the landing, SHALL open a keyboard-driven jump box that searches every game object of every kind, room hotspot, cutscene and act goal by name and id, and opens the chosen one's editor at its address. A room found there SHALL also offer to play the game from that room. On the story, where Cmd/Ctrl+K is the manuscript's search, the box SHALL open from its button only.

#### Scenario: Jumping to a goal
- WHEN the author presses Cmd/Ctrl+K on a game screen, types part of a goal's name and presses Enter
- THEN the game objects page opens on the goal's act

#### Scenario: Jumping to a cutscene
- WHEN the author finds a room's second opening scene in the jump box and chooses it
- THEN the cutscenes page opens on that room's second scene

#### Scenario: Playing from a room
- WHEN the author highlights a room in the jump box and presses Shift+Enter, or its Play button
- THEN the game opens on the dev site in that room, or the box says why it can't play

### Requirement: Everything about a character or a room in one place
A character's editor SHALL show one compact overview of what of it is made elsewhere: its conversations, goal reactions, the rooms and hotspots that place it, the knowledge it can tell and the rules that talk or chat to it. A room's editor SHALL show its opening cutscene and the hotspots of other rooms that lead into it. Each entry SHALL link to where it is edited, and SHALL be found with the same reference walk the linter uses.

#### Scenario: A character's overview
- WHEN the author opens the cop, whom a conversation belongs to, who has a goal reaction, whom a pub hotspot places, who knows the alibi and is a stranger to some common gossip, and whom a puzzle and the pub's opening talk to
- THEN the overview links to the conversation, to the goal reaction in Cutscenes, to the pub, to the alibi and the common knowledge but not the gossip, and to the puzzle and the pub's opening cutscene

#### Scenario: A room's overview
- WHEN the author opens the pub, which has an opening cutscene and which a street door leads into
- THEN the room editor links to each reaction of its opening in Cutscenes and to the street, naming its door
