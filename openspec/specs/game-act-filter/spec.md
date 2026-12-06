# Game Act Filter

## Purpose

A game grows act by act, and its lists fill up with what belongs to every act at once. An author can file each game object under the acts it belongs to, and pick one act to list only what belongs to it. The tags are Annie's alone: the engine never sees them.

## Requirements

### Requirement: Objects can be tagged with acts

An author SHALL be able to tag a game object of any kind but the game's settings and the acts with one or more of the game's acts, and untag it. A tag SHALL name an act the game has; tags SHALL be listed in the game's order of acts, and a tag of an act since deleted SHALL be dropped. A save of the object SHALL keep its tags.

#### Scenario: An author files a room under two acts
- GIVEN a game with acts 1 and 2 and the room street
- WHEN the author tags street with acts 2 and 1
- THEN street is filed under acts 1 and 2

#### Scenario: A tag names an act the game lacks
- GIVEN a game without act 9
- WHEN the author tags a room with act 9
- THEN the tag is refused and the room's tags are unchanged

### Requirement: Act tags are never exported

The game export SHALL be the same whatever the tags, and reading an object SHALL return it without them. A project backup SHALL carry the tags, and its import SHALL restore them.

#### Scenario: A tagged game is exported
- GIVEN a game whose item map is tagged with act 1
- WHEN the game is exported
- THEN the bundle is the one exported before the tag

### Requirement: Act tags are filled from the rules

An author SHALL be able to tag every untagged object from the rules at once. An object whose rules name an act, or reach or test a goal of one, SHALL be tagged with that act; the items, flags, stats, characters, objects, models, conversations, questions and knowledge those rules name SHALL be tagged with it too. Rooms, worlds and objects the rules tie to no act SHALL stay untagged, and an object already tagged SHALL keep its tags.

#### Scenario: The shop's counter reaches act 1's goal
- GIVEN an untagged room shop whose counter reaches a goal of act 1 for a player with the map, by the bartender
- WHEN the author fills the tags from the rules
- THEN shop, the item map and the character bartender are tagged with act 1, and the room street the rules don't tie to an act stays untagged

### Requirement: One act filters every game list

The Game objects editor, Rooms, Conversations, Cutscenes and the Puzzle chart SHALL share one act picker, remembered for the project in this browser and cleared at logout. With an act picked, a list SHALL show the objects tagged with it and the untagged ones, and keep the object open showing; the Puzzle chart SHALL show only that act's goals. With no act picked, they SHALL show everything.

#### Scenario: Picking act 2 filters the rooms
- GIVEN the room shop tagged with act 1, the room stage tagged with act 2 and the untagged room street
- WHEN the author picks act 2
- THEN Rooms lists stage and street, not shop

#### Scenario: The pick carries to the other lists
- GIVEN the author picked act 2 on Rooms
- WHEN they open Conversations
- THEN act 2 is still picked
