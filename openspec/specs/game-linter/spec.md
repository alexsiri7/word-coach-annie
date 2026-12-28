# game-linter

## Purpose

A game that does not hold together should be caught in Annie, not by a player. The linter checks a game's data and reports problems the author can fix, before the game is exported.

## Requirements

### Requirement: Schema and references
The linter SHALL report every object that breaks the game's schema, and every reference to a room, item, flag, stat, act, goal, world, character, object or model that does not exist. Each finding SHALL say where it is: the object and the field.

#### Scenario: A dangling exit
- WHEN an exit leads to a room that has been deleted
- THEN the linter reports an error naming the room and the exit's field

#### Scenario: A comparison with a missing stat
- WHEN a condition compares a stat with a stat that does not exist
- THEN the linter reports an error naming the condition's other stat

#### Scenario: The highest of stats that don't exist
- WHEN a highest condition names a stat that does not exist among the stats it compares
- THEN the linter reports an error naming that stat's place in the list

#### Scenario: A missing item
- WHEN a condition names an item that does not exist
- THEN the linter reports an error naming the interaction and the condition

### Requirement: Computed stats
A stat that is the sum of other stats changes only with them. The linter SHALL report as an error an effect that changes it, and a sum that leads back to itself through other sums. Working out what a condition on it can reach, it SHALL add up the most each part can reach.

#### Scenario: Changing a total
- WHEN an effect changes a stat that is the sum of other stats
- THEN the linter reports an error naming the effect and the stats it is the sum of

#### Scenario: Two totals that add each other up
- WHEN stat a is the sum of b and c, and b is the sum of a
- THEN the linter reports an error on each, naming the stats the sum runs through

### Requirement: Reachability
The linter SHALL reason only about objects the export emits: Annie-only planning objects such as puzzles do not act in the exported game and SHALL NOT count toward reachability, softlocks or whether a flag or item is used. Working from the starting state and following exported exits, interactions, watches, conversations, acts, items, knowledge and unlock conditions, the linter SHALL report rooms the player can never reach, puzzles that can never be solved and endings that can never be reached.

#### Scenario: An unreachable room
- WHEN no exit and no effect leads to a room
- THEN the linter reports an error naming the room

#### Scenario: An ending that cannot be reached
- WHEN the conditions of an ending can never all hold
- THEN the linter reports an error naming the ending and the condition that cannot be met

#### Scenario: An act reachable only through a puzzle
- WHEN an act's goal or transition condition is granted only by a puzzle, which the export does not emit
- THEN the linter does not count the puzzle's grants as reaching the goal or satisfying the condition, and reports the goal or act as unreachable (or the act as not written yet if nothing exported reaches any of its goals)

### Requirement: Acts not written yet
An act for which nothing reaches any of its goals SHALL count as not written yet: the linter SHALL report it, and every act and ending reachable only through it, as a warning, not an error, so an unfinished story can still be exported. An act with some goals reached and some never reached SHALL stay an error.

#### Scenario: Later acts not written yet
- WHEN act 1's goals are reached, act 2 has goals nothing reaches, and act 3 and an ending follow act 2
- THEN the linter warns that act 2 is not written yet and that act 3 and the ending wait for it, and reports no error for them

#### Scenario: A half-written act
- WHEN an act has one goal an interaction reaches and another goal nothing exported reaches, even if a puzzle grants it
- THEN the linter reports an error naming the act and the goal nothing exported reaches

### Requirement: Objectives
The linter SHALL report an act whose goals can never all be reached: a leaf goal that nothing reaches, and a hidden goal that nothing adds or reaches, each at its field in the act's goal tree. An addGoal, reachGoal, goal or shown naming a goal that does not exist is a missing reference. A reachGoal aimed straight at a goal that holds goals SHALL be a warning, in case it was meant for one of them.

#### Scenario: A hidden goal that never appears
- WHEN an act's hidden goal is neither added nor reached by anything, nor any goal below it
- THEN the linter reports an error at that goal's hidden field

#### Scenario: Reaching a parent goal
- WHEN an effect reaches a goal that holds goals
- THEN the linter warns at the effect's reachGoal

### Requirement: Softlocks
The linter SHALL report states from which the game can no longer be finished, such as an item that is used up before its last use, or a flag that only an interaction the player has already spent can set.

#### Scenario: An item used up too early
- WHEN an item is taken by an interaction that can run before another interaction that needs it (uses it, or has a has or wearing condition on it)
- THEN the linter reports an error naming both interactions

#### Scenario: Wearing an item
- WHEN a wearing condition names an item the player can never get, or one no wear effect puts on
- THEN the linter reports that the condition can never hold, as for has
- WHEN a wear effect names an item the player can never get, or a takeOff one that no wear puts on
- THEN the linter warns at the effect that it does nothing
- AND an item that a wear puts on, or a wearing condition names, counts as used
- AND the linter does not check the player model for a worn_<item> node: Annie knows which model files the game has, not the nodes inside them

### Requirement: A way on without the AI
The linter SHALL report as an error a goal with no goals under it that something reaches, but nothing that works without the AI does. A character trigger that advances the story SHALL itself be an error unless it has an ask, an item that sets it off, or an effect that gives an item; an item any rule takes away, the trigger's own included, counts only if the trigger requires it carried. What improv outcomes reach counts as reachable. A goal nothing reaches is reported only as such.

#### Scenario: A goal only the AI can grant
- WHEN a goal is reached only by a character trigger with no ask, item or give
- THEN the linter reports an error on the trigger and on the goal, and the export is refused

#### Scenario: An offline prompt added
- WHEN that trigger is given an ask
- THEN the linter reports neither error

### Requirement: Unused and incomplete
The linter SHALL warn about flags that are set but never read, items nothing uses, models still marked as placeholders, improv nodes without a fallback outcome, and an improv node's blank brief or must-say line. It SHALL warn when two hotspots in one room are called the same name, which the player could not tell apart, unless their present-when conditions can never both hold.

#### Scenario: A flag nothing reads
- WHEN a flag is set by an effect and no condition names it
- THEN the linter reports a warning naming the flag

### Requirement: Questions nobody can answer
The linter SHALL report as an error a question that no knowledge item answers, or whose answers no character can give (none knows them and none is common to a character not a stranger to it): the player would ask around for good. It SHALL warn about a question that never opens (no opensWhen and no ask effect) and a knowledge item that answers nothing, or has no fact or no line.

#### Scenario: A dead end
- GIVEN a question answered only by a knowledge item no character knows, and that is not common
- THEN the linter reports an error on the question

#### Scenario: A holder nobody can ask
- GIVEN a knowledge item only one character knows, and that character is in no room the player can reach or has no improvised conversation
- THEN the linter warns that it can't be asked for

#### Scenario: A question opened only by an effect
- GIVEN a question with no opensWhen that an ask effect opens
- THEN the linter does not warn that it never opens

### Requirement: Facts and names given away too early
The linter SHALL warn when one of the texts it checks for facts uses a word that gives a fact away where the player may not know the fact yet, and when one it checks for names uses a stranger's name the player may not have heard. It SHALL accept a text that shows only once the fact or name is known, or where it is learned, and a character's sheet that says what that character knows.

#### Scenario: What is checked
- WHEN a giveaway word is in a say effect's line, a caption, a snap, a hotspot's name, an item's name or does-not-fit line, conversation text, a character's situation or brief, or a says line
- THEN the linter checks it
- WHEN a stranger's name is in a say effect's line spoken by the player, a conversation choice, what the player says to make a deal, a hotspot's name, an item's name or does-not-fit line, or a goal's name
- THEN the linter checks it, except on the stranger's own hotspot
- AND no other text is checked: among others, not the line of a trigger, a deal or a knowledge item for facts, nor the player's lines in a conversation for names

#### Scenario: A line that says too much
- WHEN a fact's giveaway word is "cheese" and a say effect says it with no condition
- THEN the linter warns on that line, naming the fact

#### Scenario: Said once it is known
- WHEN the same line is conditional on the fact being known, or on a flag set only where the fact is learned
- THEN the linter does not warn

#### Scenario: A name nobody has told the player
- WHEN a say effect has the player use the name of a character with a stranger description before anyone has said it
- THEN the linter warns on that line, and not on another character's line that says the name

### Requirement: The engine's own checks
The linter SHALL run the game engine's content validator (game-export, "The engine's validator") over the bundle the game exports to, and report each problem it finds as an error and each warning as a warning at the object and field it is about, in the engine's words, unless it already reports a finding of the same severity at that field. The linter's own checks, such as reachability and softlocks, SHALL stay, so Annie is as strict as the engine or stricter.

#### Scenario: A rule only the engine has
- WHEN a world starts in a room of another world
- THEN the linter reports an error at the world's start field, quoting the engine's problem with that file and field

#### Scenario: Game-wide says lines with digits
- WHEN a game's says line text contains digits
- THEN the linter reports a warning on that says line's text without blocking export
- WHEN a game's says line text is empty or its when condition names a missing object
- THEN the linter reports an error on that field

### Requirement: Model files the game has
The linter SHALL report as an error a model whose file is not in the list of model files the game ships (the engine's `models/index.json` on its dev site), saying where and when the list was read. It SHALL read that list at most every few minutes. When the list cannot be read, it SHALL give one warning that model files were not checked, and no error. An export SHALL run the same check.

#### Scenario: A file the game does not ship yet
- WHEN a placeholder room's scene model points at models/scenes/placeholder.glb and the game's list does not have it
- THEN the linter reports an error on the model's file, saying it is not in the game yet, and the export is refused

#### Scenario: Clips and nodes inside a model
- WHEN a rule, a line, a room prop or a placement names a clip (a gesture, a mood, a pose, a stop's clip) or a node (a seat_<id>, a door's leaf_ and spawn_, a place_<id>, a prop's state_<name>) a model might lack
- THEN the linter does not check it: the list says which model files the game has, not the clips and nodes inside them, so the engine's asset checks do

#### Scenario: Props on places and trigger gate awareness
- WHEN a room prop or patrol putDown names an object the game lacks, or a trigger's notYet entry has empty text or references a missing object in its when conditions
- THEN the linter reports an error on that field
- WHEN a patrol pickUp or propState names a place that nothing in the room places a prop on, or a trigger's notYet text contains digits
- THEN the linter reports a warning on that field

#### Scenario: Deals, memories and songs, and weeks (schemas 1.47 to 1.49)
- WHEN a deal's reaches goal belongs to an act disallowed by when, its asks or notYet contains digits or names an item from show or requires.has, a memories compose quality stat or a weeks director score stat is a sumOf stat, a memory's model is a scene model, a weeks show hotspot is missing from its room, a director rival is not an entry of its ranking, or a recruitable musician does not play the named instrument
- THEN the linter reports an error on that field
- WHEN a choose deal never uses `$choice` in gives.effects, a repeat deal has no gate, a weeks show hotspot has no interaction whose when can always hold during a week, or a week director news template contains digits
- THEN the linter reports a warning on that field

#### Scenario: Deals that give away the answer, hide their goal or repeat a trigger
- WHEN a deal's asks or notYet uses one distinctive word of the name of an item from show or requires.has, such as "mane" for "Mane string", without the whole name, and the word is in no character's name
- THEN the linter reports a warning on that text, and no error
- WHEN a hidden goal is reached only by deals and no other effect, such as the deal's reveal, adds or reaches it, and no goal opens it
- THEN the linter reports a warning on the deal
- WHEN a character's trigger and one of its deals can both run and both reach the same goal, give the same item, join the same character or set the same flag to the same value
- THEN the linter reports a warning on the trigger that names the deal, and the improv instructions whose conditions name what they share

#### Scenario: The list cannot be read
- WHEN the game's list of model files cannot be fetched
- THEN the linter gives one warning that model files were not checked, and reports no error for them

### Requirement: Compose onWritten and room hints
The linter SHALL inspect effects inside `compose.onWritten` and conditions inside room `hints` as part of the game's rules, so flags set or read, items given or taken, goals reached, stats changed and rooms reached there are never missed or falsely flagged.

#### Scenario: Flags and goals inside compose onWritten and room hints
- WHEN `compose.onWritten` sets a flag that a room's conditional hint reads, or reaches a goal
- THEN the linter counts the flag as both set and read, counts the goal as reached, and reports no false unused-flag or unreachable-goal findings

### Requirement: Days in a week
The linter SHALL inspect `weeks.day` reactions (`onEnd`, `onMorning`, `startWith`) as rules and count `weeks.day.sleep.room` as reachable when `startDay` or `endDay` exists. It SHALL warn when `weeks.unit` is `"days"` and nothing has `endDay`, when `startDay` or `endDay` is used without a `weeks` config, or when every always-holding interaction on the show hotspot has `endDay`.

#### Scenario: Weeks in days without endDay
- WHEN `weeks.unit` is `"days"` and no rule or effect in the game has `endDay`
- THEN the linter warns on `weeks.unit` that days will never advance toward the show

#### Scenario: Big day action with endDay and day reactions
- WHEN a hotspot, deal, trigger or `compose.onWritten` runs `endDay` and `weeks.day` reactions set or read flags and wake up in `weeks.day.sleep.room`
- THEN the linter accepts them with no false unused-flag, unreachable-room or missing-endDay findings, and warns if every always-holding show hotspot interaction has `endDay`

### Requirement: Hint ladders (schema 1.55)
The linter SHALL check every goal's and deal's `hints` ladder: it SHALL warn when `after.steps` or `after.asks` decreases relative to an earlier step, when any step's `text` contains digits, or when any step other than the last names an item from the goal's or deal's solution (only the last step may name the solution item).

#### Scenario: Hint step naming a solution item on an earlier step vs the last step
- WHEN a goal or deal has a two-step hint ladder whose solution uses the item "Mane string"
- THEN naming "Mane string" on step 1 produces a warning, while naming "Mane string" on step 2 (the last step) does not; digits in either step warn, and a decreasing `after.steps` or `after.asks` warns

### Requirement: Living places, table service, errands, queues and groups (schemas 1.56 to 1.60)
The linter SHALL warn on `place_`, `seat_` or `state_` prefixes on node ids and `leaf_`/`spawn_`/`hit_` prefixes on door nodes, and report missing `place_<id>`, `seat_<id>`, `state_<name>`, `leaf_<node>` or `spawn_<node>` nodes as errors when `models/index.json` supplies node metadata. It SHALL check `Room.props[].presentWhen`, flag invalid `visit.with` or prop-on-character service/seat/clip uses as errors, and warn on unserved customer orders or missing cashiers/counterparts.

#### Scenario: Prefixed place, seat, state or door ids and model node checks
- WHEN a room prop uses `at: "place_table-1"`, a seat uses `"seat_stool-1"`, a state uses `"state_full"`, or a door targets `"leaf_door"`
- THEN the linter warns that the prefix should be omitted
- WHEN `models/index.json` supplies node lists for the room's scene or an object's model and a referenced `place_<id>`, `seat_<id>`, `state_<name>`, `leaf_<node>` or `spawn_<node>` is missing
- THEN the linter reports an error naming the missing node and model file

#### Scenario: Unserved orders and invalid visit groups
- WHEN a customer orders at a place no server in the room serves, or a stop names a queue cashier or counterpart not placed in the room
- THEN the linter warns on that field
- WHEN `visit.with` names a character not placed in the room, claimed by another group, or having its own `visit.with`
- THEN the linter reports an error on that field

### Requirement: Computed stat amounts
The linter SHALL check `changeStat.by.stat` as a stat reference, reporting an error when the source stat does not exist, while allowing a `sumOf` stat to be the source of a computed `changeStat.by` (and still reporting an error if `changeStat` targets a `sumOf` stat). For stat reachability bounds, a computed `changeStat.by` SHALL NOT trigger false unreachable-stat findings when uncapped, and SHALL use its `max` cap (when given) as its single-application upper bound.

#### Scenario: Computed changeStat reading a sumOf stat
- WHEN a rule has `{ changeStat: "fans", by: { stat: "total", times: 2, plus: 5, max: 50 } }` where `total` is a `sumOf` stat
- THEN the linter reports no error on `by.stat` and still refuses targeting `total` itself

### Requirement: Fades
The linter SHALL warn about a rule's effects that fade the screen out with no fade in after it, since the screen would stay dark.

#### Scenario: A fade out left dark
- WHEN a rule's effects fade out and no fade in follows before they end
- THEN the linter reports a warning on that fade out

#### Scenario: A fade out and back in
- WHEN a rule's effects fade out, then fade in
- THEN the linter reports nothing about the fade

### Requirement: Rankings
The linter SHALL report, as an error, a rank condition naming an entry its ranking does not have. A ranking entry whose score rows all have conditions is off the chart while none holds, which the engine allows (an entry that has left the chart); the linter SHALL warn only when none of its rows can ever hold, so it is never on the chart.

#### Scenario: An entry the ranking lacks
- WHEN a rule's rank condition names an entry its ranking does not have
- THEN the linter reports an error on the condition's entry

#### Scenario: An entry off the chart for a while
- WHEN every score row of a ranking entry has conditions, and one of them can hold
- THEN the linter reports nothing about it

#### Scenario: An entry never on the chart
- WHEN no score row of a ranking entry can ever hold
- THEN the linter warns on the entry's score

### Requirement: Watches
The linter SHALL check a watch's and a character's quitting effects as it checks any rule's, and SHALL warn about a repeating watch whose effects change a flag or a stat its own conditions read, since it may fire again and again.

#### Scenario: A watch that feeds itself
- WHEN a repeating watch waits for a stat to reach a level and its effects change that stat
- THEN the linter reports a warning on that effect

### Requirement: The band
The linter SHALL report as an error a join on an instrument the character does not play, and SHALL warn about an instrument no character plays.

#### Scenario: Joining on an instrument they do not play
- WHEN a rule joins a character to the band as drums and the character plays only guitar
- THEN the linter reports an error on the join's instrument

#### Scenario: An instrument nobody plays
- WHEN the game has an instrument that no character plays
- THEN the linter reports a warning on the instrument

#### Scenario: A band member's personality
- WHEN a deal joins a character to the band and that character's personality has no `caresAbout`, a character's `dislikes` names the character itself, or one of its `grumbles` contains digits
- THEN the linter reports a warning on that field of the character

### Requirement: Improv dialogue quality
The linter SHALL emit non-blocking warnings (never errors) for recurring improv authoring defects: asterisk stage directions in spoken lines, duplicate `asks` across concurrent deals on one character, unconditional `mustNotReveal` overlapping giveable `knowledge`, unscoped or character-specific `common` knowledge, goals omitting `ask` whose names start with talk verbs or cite roles, third-person character `goals`, and `{ not: { act: X } }` gates that still match later acts.

#### Scenario: Improv quality warnings do not block export
- WHEN a game has a stage direction in `canned`, duplicate deal `asks`, a third-person character goal, or a `{ not: { act: "3" } }` brief when act `"4"` exists
- THEN the linter reports each as a warning at its object and field, and reports no error

#### Scenario: Contradictory knowledge and missing goal ask
- WHEN a character has an unconditional `mustNotReveal` overlapping a giveable knowledge item, or a goal named `"Talk to Bob Marrow"` omits `ask`
- THEN the linter reports each as a warning without blocking export

### Requirement: Errors and warnings
Each finding SHALL be an error or a warning. Errors MUST block an export and warnings MUST NOT.

#### Scenario: A board size with no board
- WHEN a hotspot says how many places its board shows but names no ranking
- THEN the linter reports a warning on the size

#### Scenario: Only warnings
- WHEN the linter finds warnings and no errors
- THEN the game can be exported, and the warnings are listed with it

### Requirement: Where it runs
The linter SHALL run in the app, where its findings link to the objects and the fields they name, and through Annie's MCP tools, returning the same findings.

#### Scenario: An agent lints a game
- WHEN an agent runs the linter through the MCP tools
- THEN it receives the same errors and warnings the app shows
