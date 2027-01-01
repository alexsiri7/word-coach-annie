# game-scenes-and-hotspots

## Purpose

Where a game happens: the rooms the player walks around, the things to look at and use, and the exits between rooms. In the engine a room is a 3D scene model seen through one fixed camera, so Annie holds the room's data and the registry that says which model each room, character and object uses, together with the art spec and status an artist works from. The model files themselves stay in the engine's repository: Annie names each one by its path and never holds the file.

## Requirements

### Requirement: Rooms
A room SHALL have a label, a place (a verb and a name), a hint, a world, a scene model from the registry, a start point and a walkable floor given as a polygon of floor points whose edges don't cross; it MAY have dents, which the player walks round. It MAY have an onStart cutscene. A floor point is a position in the room's 1280 by 640 scene pixels, as seen through the room's camera. Annie MUST refuse a floor whose edges cross and a start point outside the floor.

#### Scenario: Creating a room
- WHEN the author creates a room in a world with a scene model, a floor and a start point
- THEN the room is listed in that world and can be the target of exits

#### Scenario: A floor whose edges cross
- WHEN the author saves a floor polygon whose edges cross
- THEN Annie refuses it and says which corner breaks it

#### Scenario: A floor with a dent
- WHEN the author saves a floor polygon with a dent, round an obstacle the player walks behind
- THEN Annie keeps it

### Requirement: A room's lighting
A room MAY name the mood its scene is lit in: street, pub, bright-interior, noir, dream, screen or party; left out, the engine picks one. Annie SHALL refuse any other.

#### Scenario: A room lit as noir (schema 1.83)
- WHEN the author gives a room the lighting noir
- THEN the room's file holds it, and the manifest names schema 1.83

### Requirement: Hotspots
A hotspot SHALL have an id that is unique in its room, a default verb, a target, a walk-to point on the floor, its interactions and, optionally, conditions for when it is present. The target is a character or object placed at a floor point, or a named node of the scene model. A hotspot on a node SHALL have a name; one placing a character or object SHALL be called by its own name if it has one, else that entity's name. A hotspot MUST NOT carry a screen shape: its model places it.

#### Scenario: Placing a character
- WHEN the author adds a hotspot targeting a character at a floor point
- THEN the character stands there and the hotspot's interactions apply to them

#### Scenario: A part of the scene
- WHEN the author adds a hotspot targeting a node of the scene model, such as a door
- THEN the hotspot is the part of the scene with that node name

#### Scenario: A duplicate id
- WHEN the author gives a hotspot an id another hotspot in the same room already has
- THEN Annie refuses it

#### Scenario: Renaming a placed character
- WHEN a room's hotspot places a character and has no name of its own, and the author renames the character
- THEN the hotspot is called by the character's new name

#### Scenario: A hotspot's own name
- WHEN the author gives a hotspot that places a character or object a name of its own, such as each of four map pins its place, or a snapshot's name request gives it one
- THEN it is called by that name, whatever the character or object is called; a name that only repeats theirs is not kept as its own

### Requirement: Hotspots renamed as the player learns more
A hotspot MAY list names with conditions. The first whose conditions hold is what the player sees, else the name the hotspot goes by. Annie SHALL export them as authored.

#### Scenario: Whose door it is (schema 1.67)
- WHEN a hotspot named "Door" has the name "The Song Master's door" for when a flag is set
- THEN the room's file holds both, and the manifest names schema 1.67

### Requirement: Exits
An exit SHALL be a hotspot with a goTo effect to another room, arriving at a floor point on that room's floor. Annie MUST refuse an exit to a room that does not exist and an arrival point that is off the floor.

#### Scenario: Linking two rooms
- WHEN the author adds an exit from one room to another with an arrival point
- THEN using the exit takes the player to the other room at that point

#### Scenario: An arrival off the floor
- WHEN the arrival point of an exit is not on the target room's floor
- THEN Annie refuses it

### Requirement: Model registry
The registry SHALL list every model by id and kind (scene, character or object), with the path of its model file in the engine, whether it is still a placeholder and, for a character, its height. For each entry Annie SHALL also keep the art spec the artist works from (a prompt, notes and reference images) and a status (placeholder, in progress or final). Annie MUST refuse a room, character or object that names a model that is not in the registry or is of the wrong kind.

#### Scenario: Adding a model
- WHEN the author adds a character model with a height and an art spec
- THEN characters can use it, and it shows as a placeholder until its file is final

#### Scenario: Replacing a placeholder
- WHEN the artist's final file is in the engine and the author marks the model final
- THEN the entry is no longer a placeholder and the rooms that use it need no change

#### Scenario: A model of the wrong kind
- WHEN a room names a character model as its scene model
- THEN Annie refuses it

### Requirement: Map and snapshots
Annie's top-down location map SHALL stay available for the rooms of a game as the author's overview of the layout. Game snapshots SHALL stay the review loop: the things in a snapshot are the room's hotspots, and a requested change to a thing's name SHALL apply to that hotspot when it has a name of its own. Hotspots have no description of their own (the engine's hotspot has none), so a requested description change applies to the room's location, not to a hotspot.

#### Scenario: A requested rename
- WHEN a snapshot annotation asks for a hotspot to be renamed
- THEN the hotspot's name changes once the request is applied, and the request closes when a later snapshot carries the new name

### Requirement: Room editor
Annie SHALL let the author edit a room visually: its floor, start point and each hotspot's points drawn in the room's scene space over the latest snapshot of the location it depicts, with the room's and the selected hotspot's fields, conditions and interactions edited beside it without JSON. A hotspot placing an entity SHALL show its name read-only, linked to the entity. The editor SHALL not save a room whose floor's edges cross or whose start point is off the floor.

#### Scenario: The backdrop
- WHEN the room's location has a snapshot of the whole game canvas
- THEN it is placed from its top at the scene's width, so the scene's pixels line up and the UI bar below falls outside the scene
- AND a room whose location has no snapshot is drawn over a grid

#### Scenario: Moving points
- WHEN the author drags a point with a pointer or nudges it with the keyboard
- THEN the point moves in scene space

#### Scenario: A start point off the floor
- WHEN the start point is outside the floor
- THEN the editor says so and does not save until it is fixed

#### Scenario: Dragging a floor corner
- WHEN the author drags a corner of the floor to a new point
- THEN the room's floor has that corner there once it saves

#### Scenario: Crossing edges
- WHEN a drag leaves the floor with edges that cross
- THEN the editor marks the corner, says why, and does not save until it is fixed

### Requirement: Cutscenes
Annie SHALL list every cutscene of a game in one place: each room's opening (its onStart reactions, played the first time the room is shown) and each character's goal reaction (its onGoal reactions). The author SHALL edit a cutscene's scenes as conditions and effects picked from the game's objects, and SHALL be able to play a scene back as a screenplay of its lines, spoken by name, and stage directions, without running the game.

#### Scenario: Writing a room's opening
- WHEN the author adds a scene to a room's opening with a line said by a character
- THEN the room's onStart holds that scene, and the preview shows the character's name and the line

#### Scenario: Removing the last scene
- WHEN the author removes a room's only opening scene
- THEN the room is saved with no onStart

### Requirement: Duplicating hotspots and scenes
The room editor SHALL duplicate the selected hotspot: the copy SHALL go right after it under an id no other hotspot of the room has (`<id>-copy`…) and be selected. The cutscenes page SHALL duplicate a scene: its copy SHALL go right after it, and the preview SHALL show the copy.

#### Scenario: Duplicating a hotspot
- WHEN the author duplicates the hotspot "door"
- THEN the room holds a hotspot "door-copy" like it right after it, selected, and saves

#### Scenario: Duplicating a scene
- WHEN the author duplicates a room's first opening scene
- THEN the room's onStart holds the scene twice, and the preview shows the copy

### Requirement: Moves in cutscenes
A cutscene SHALL be able to move a character or an object placed in a room, or the player, to a scene point, optionally starting it at another point. The points of a character or an object MAY be off-screen, so it can enter or leave the frame. The player's points MUST be on the room's floor. The cutscene editor SHALL author a move as a row: who moves, an optional starting point, and where to.

#### Scenario: A coach drives in and out
- WHEN the author adds a move of the coach from an off-screen point to the stop, and later a move to a point past the frame's other edge
- THEN both are saved, and the screenplay reads that the coach comes in from off-screen and later moves off-screen

#### Scenario: The player off the floor
- WHEN a room's cutscene moves the player to a point outside that room's floor
- THEN the linter reports an error naming the point and the room

#### Scenario: Moving what is not placed
- WHEN a move names something that is neither "player" nor a character or object placed in a room
- THEN the linter reports an error naming it

#### Scenario: The engine version it needs
- WHEN a game that uses a move is exported
- THEN its manifest names schema version 1.1, and a game without one names 1.0

#### Scenario: A placed entity off the walkable floor
- WHEN a hotspot that places a character or object stands it at a point outside its room's walkable floor, such as a shopkeeper behind a counter
- THEN the linter warns, naming the point, that this is fine on the room's 3D floor, and says to start it off-screen with its first move's starting point instead; the game still exports

### Requirement: Hiding the player in cutscenes
A cutscene SHALL be able to take the player out of the scene ("hide protagonist") and bring them back ("show protagonist"), optionally at a point on the room's floor, for moments such as the cat stepping off a coach. Every hide MUST be followed by a show in the same effects. A game that uses them SHALL be exported as schema version 1.2.

#### Scenario: Stepping off the coach
- WHEN the author hides the protagonist, moves the coach in, and shows the protagonist at a point behind it
- THEN all are saved, and the screenplay reads that the protagonist is out of sight and then appears at that point

#### Scenario: Never left out of the scene
- WHEN a cutscene hides the player with no show after it, or shows the player at a point off the room's floor
- THEN the linter reports an error

#### Scenario: The engine version it needs
- WHEN a game that hides or shows the player is exported
- THEN its manifest names schema version 1.2

### Requirement: Playing in the game
The cutscene editor (for a room's scene), the room editor, the conversation editor and the act editor SHALL each offer a Play button that saves the pending edit, exports the game and opens Punland on a link carrying the draft and where to start, with no GitHub, sync or deploy step.

#### Scenario: Playing a scene
- WHEN the author presses Play on a room's scene
- THEN the game opens in a new tab in that room, playing that scene, with the author's latest edit

#### Scenario: Playing a room
- WHEN the author presses Play in the room editor
- THEN the game opens in a new tab with a new game in that room, with the author's latest edit

#### Scenario: Playing a conversation
- WHEN the author presses Play in the conversation editor
- THEN the game opens in the room where the conversation's character stands, with the conversation open

#### Scenario: Playing from an act
- WHEN the author presses Play from this act in the act editor
- THEN the game opens in a new tab with a new game in the room and at the point the act starts in (the game's start room unless the act names one), in that act rather than the first, with the act's starting conditions holding

#### Scenario: A game that can't be exported
- WHEN the author presses Play and the export is refused
- THEN the editor shows the reasons and opens no game

### Requirement: Agent access
Rooms, hotspots, exits and the registry SHALL be readable and writable through Annie's MCP tools, with the same validation as in the app.

#### Scenario: An agent adds a hotspot
- WHEN an agent adds a hotspot to a room through the MCP tools
- THEN it appears in the app, and an invalid one is refused with the same message the app gives

### Requirement: Stops on a character's rounds
A point of a character's rounds MAY be a stop: its floor point, a clip of its own played there in place of the rounds' clip, where it faces, a seat it sits on, and a prop the character picks up there (an object of the game) or puts down there. Annie MUST refuse a stop that both picks up and puts down, and SHALL check that the prop picked up is an object of the game.

#### Scenario: A waitress fetches a plate
- WHEN the author makes one stop pick up the plate with the pickup clip and a later stop put it down with the use clip
- THEN the room saves, and the export writes both stops as the author gave them

#### Scenario: A stop that picks up and puts down
- WHEN the author saves a stop that both picks up a prop and puts one down
- THEN Annie refuses it, saying a stop puts away what the character holds

#### Scenario: A prop that is not in the game
- WHEN a stop picks up a prop that is not an object of the game
- THEN the linter names the stop's prop as a missing object

### Requirement: Where a character faces
A character placed in a room MAY face a floor point of the room, or the camera as it does when nothing is said, and a cutscene MAY turn a character to a floor point, to the protagonist or to the camera with a face effect. Annie SHALL check a facing point as it checks the character's own point, and the linter MUST flag a prop given a point to face.

#### Scenario: The crowd watches the stage
- WHEN the author has every character in the crowd face the spot the performer stands on
- THEN the room saves, and the export writes each placement's facing point and names schema 1.32

#### Scenario: A prop that faces
- WHEN a prop's placement is given a point to face
- THEN the linter flags it as an error: only a character turns to look

#### Scenario: A face effect turns a character
- WHEN a cutscene turns the bartender to the protagonist
- THEN the cutscene saves, the face effect names a character of the game, and the export writes it as authored

### Requirement: What a placed character has on
A character placed in a room MAY wear items, each optionally under conditions, drawn only while those hold. Annie SHALL refuse an empty list, and the linter SHALL report a worn item the game does not have.

#### Scenario: A key round the dog's neck (schema 1.97)
- WHEN a placed character wears a key while the player does not have it
- THEN the room's file holds it with its condition, and the manifest names schema 1.97

### Requirement: Clips from content
A character's placement MAY rest in a pose: sit, play (its band instrument's clip), lean on a counter, or a stage loop. Its rounds, and each stop of them, MAY play use, pickup, lean or a gesture, and a stop MAY say where the character faces there. An instrument MAY name the stage loop it is played with. Annie SHALL refuse a pose or clip the engine does not have.

#### Scenario: A stop that waves at the camera (schema 1.38)
- WHEN the author has the waiter stop at the hatch, wave and face the camera
- THEN the room saves, the export writes the stop's clip and faces as authored, and names schema 1.38
- AND a pose of lean or a stage loop, a gesture or perform effect, or a rounds clip other than use and pickup also names 1.38; the pose play or an instrument's clip names 1.37

#### Scenario: Everyone dancing
- WHEN a room places a character with the pose dance, disco or twist, a perform effect names one, or a room's lighting is party
- THEN the export writes it as authored, and the manifest names schema 1.100, the first the engine reads it in

#### Scenario: A voice calling from a part of the room
- WHEN a room's `calls` has a character call its lines every so many seconds from one of the room's hotspots while conditions hold
- THEN the export writes it as authored, and the manifest names schema 1.102
- AND a call from something that is no hotspot of the room is a lint error

#### Scenario: Characters talking to each other in a room
- WHEN a room's `chatter` has two characters or more say written lines to each other while conditions hold
- THEN the export writes it as authored, and the manifest names schema 1.104
- AND one with a line by someone who is not in it, or an id another chatter of the room has, is refused

#### Scenario: A character creeping up during a chat
- WHEN a room's `creeps` has the character of one hotspot creep up on that of another while conditions hold
- THEN the export writes it as authored, and the manifest names schema 1.108
- AND one that names no hotspot of the room, no character, or a creeper on its rounds, seated or in a pose is a lint error

#### Scenario: A character walking along with the player
- WHEN a room's `follows` has the character of one of its hotspots follow the player while conditions hold
- THEN the export writes it as authored, and the manifest names schema 1.112
- AND one that names no hotspot of the room, no character, or one on its rounds, seated or in a pose is a lint error

#### Scenario: Picking clips in the room editor
- WHEN the author edits a stop of a character's rounds
- THEN its clip picker lists use, pickup, lean and every gesture, beside a picker for where it faces (the back of the room, the camera or a point)

### Requirement: Seats
A character's placement MAY sit on a seat of the room's scene, the <id> of its seat_<id> node, with the pose sit or none, and a stop of its rounds MAY sit on one in place of a clip. The protagonist sits with a sit effect, or the verb sit, and gets up with stand. Annie MUST refuse a seat with another pose.

#### Scenario: A regular on a bar stool (schema 1.39)
- WHEN the author seats the regular on the stool
- THEN the room saves with seat "stool", and the export names schema 1.39
- AND Annie refuses a seat with a pose other than sit, and a stop with both a seat and a clip
- AND the linter flags a prop on a seat as an error, and warns when two placements can sit on one seat at once (their present-when conditions can both hold)

#### Scenario: Seat nodes are not checked
- WHEN a seat names a node the scene model may not have
- THEN Annie does not check it: it knows which model files the game has, not the nodes inside them; the engine's asset checks do

### Requirement: Doors
A hotspot of a part of the scene MAY be a door that opens. A goTo MAY arrive through a door of the room it goes to, and a character placed in a room MAY come and go by one of its doors (its placement's via, or its visit's via in place of from), or walk in and out with enter and exit. The linter SHALL check that each names a door of its room.

#### Scenario: The rival leaves the music shop (schema 1.40)
- WHEN a cutscene has the rival exit by the shop's door
- THEN the room saves, and the export writes the exit and the door as authored and names schema 1.40
- AND the linter flags a via that is not a door hotspot (door true) of its room, or of the room a goTo arrives in, and an enter or exit naming no hotspot that places a character in the room

#### Scenario: Doors in the room editor
- WHEN the author marks a node hotspot as a door
- THEN the room editor offers it wherever a door of the room is picked: a placement's and a visit's way in, and an enter's or exit's door

#### Scenario: Door nodes are not checked
- WHEN a door's node may lack the leaf_<node> and spawn_<node> its scene needs
- THEN Annie does not check it, as for seats: the engine's asset checks do

### Requirement: Props on places and prop states
A room MAY list initial props on scene `place_<id>` nodes with optional `state`, `becomes`, `afterMs` (> 0) and `presentWhen` (schema 1.56; at most one unconditional prop per place). A patrol stop MAY `putDown` (without `presentWhen`), `pickUp`, `hold` with a `state`, step `heldState`, or set `propState`; effects MAY also set `propState` or `hold` with `state`. Annie MUST refuse duplicate unconditional places, unpaired `becomes`/`afterMs`, or conflicting carry actions.

#### Scenario: Serving, emptying and clearing a prop (schema 1.45 and 1.56)
- WHEN a room has an initial prop at a hatch (optionally gated by presentWhen), a patrol stop picks it up or holds an object with a state, a later stop puts it down on a table with becomes and afterMs, and another stop or effect sets propState at that table
- THEN Annie saves the room, checks every prop object and condition reference, and exports it as schema 1.45 (or 1.56 when presentWhen, seated clips or held prop state are used)

### Requirement: Table service, errands, queues and group visits (schemas 1.56 to 1.60)
A placement MAY specify seated clips (`eat`, `drink`, `chat`, `laugh`), free-seat pools (`seats`), customer `orders`/`place`/`consumeMs`, server `serves` (mutually exclusive with `patrol`), and group visits (`visit.with`), and a room MAY define `seatGroups`. A patrol MAY set `once: true`, `{ pick, from, heldStates? }` stop pools, and per-stop `pauseMs`, `seats`, `heldState`, `queue`, `counterpart`, and `orders`. Annie SHALL edit, track references for, and export these at schema 1.59 or 1.60.

#### Scenario: Pub table service and Co-op errand queue
- WHEN a waitress serves tables from a hatch with a tray while seated patrons order pints, or a shopper runs a one-shot errand with a `{ pick, from, heldStates }` shelf pool and a till queue with a cashier, or a group visits together with `visit.with` and `Room.seatGroups`
- THEN Annie validates all fields and references, allows editing them in the room editor, and exports a bundle Punland's validator accepts at schema 1.59 or 1.60

### Requirement: Conditional room hints
A room MAY list conditional `hints` (`[{ when?, text }]`), where the first entry whose conditions hold overrides `hint`. Annie SHALL validate every condition reference in `hints` and report empty hint text as a lint error.

#### Scenario: Changing a room's hint after naming the band
- WHEN a room has a conditional hint gated by `{ "bandNamed": true }` containing `{band}`
- THEN Annie saves, edits and exports the room's `hints` as authored and names schema 1.50
