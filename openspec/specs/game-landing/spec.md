# game-landing

## Purpose

A game is not written as a manuscript. Its content lives in the game editors, so a GAME project opens on a page that leads to them and says whether the game holds together, and none of the manuscript tools are offered.

## Requirements

### Requirement: The game landing
A GAME project's page SHALL be its game landing: a tile for each game editor (game objects, conversations, cutscenes, puzzle chart, rooms) with its name, icon, a one-line description and a count of what it holds, the game linter's findings, and the game's export. The story bible's characters, locations, world and notes SHALL stay reachable from it.

#### Scenario: Opening a game
- WHEN the author opens a GAME project with 12 puzzles and 10 rooms
- THEN the landing shows the five editor tiles, the puzzle chart tile counting 12 puzzles and the rooms tile counting 10 rooms, the check summary and the Export action

#### Scenario: Reaching a location
- WHEN the author opens the locations of a GAME project from its landing
- THEN Annie lists the project's locations and opens one in the story object panel

### Requirement: The check summary
The landing SHALL show how many errors and warnings the game linter finds, and list each finding with its message and a link to the editor of the object it names. A game with no findings SHALL say the linter found none.

#### Scenario: A game with findings
- WHEN the linter finds an error in room "pub" and a warning on a flag
- THEN the landing shows 1 error and 1 warning, the error links to the room editor for "pub" and the warning links to the game objects page

#### Scenario: A game with no findings
- WHEN the linter finds nothing
- THEN the landing says the linter found no errors or warnings

### Requirement: No manuscript in a game
A GAME project MUST NOT offer the manuscript: no outline tree, no scene editor, no reader link when sharing, and none of the manuscript-only tools (writing progress, timeline, story graph, preview as reader, submissions, contests, manuscript AI, annotations, word count, manuscript exports and publishing). Its manuscript URLs SHALL lead to its landing. Every other project type SHALL keep its manuscript view.

#### Scenario: A manuscript URL in a game
- WHEN the author opens a focus-mode scene, writing progress, timeline, story graph, annotations, submissions or reader URL of a GAME project
- THEN Annie goes to the project's game landing instead

#### Scenario: A scene link in a game
- WHEN the author follows a link to the project page naming a scene of a GAME project
- THEN Annie shows the game landing and no scene editor

#### Scenario: Exporting from a game's settings
- WHEN the author opens the settings of a GAME project
- THEN Annie offers its story bible and data exports but no manuscript or per-chapter export, export options, Hashnode publishing or Google Docs export

#### Scenario: Sharing a game
- WHEN the author shares a GAME project
- THEN Annie offers adding people but no reader link

#### Scenario: A writing project
- WHEN the author opens a FICTION project
- THEN Annie shows the outline tree, the manuscript tools and the scene editor as before, and no game landing
