import { z } from "zod";
import { CONDITION_NAMES, EFFECT_NAMES, FALLBACK, GAME_OBJECT_KINDS, GESTURES, INTERACT_CLIPS, MOODS, PATROL_CLIPS, PERFORMANCES, POSES } from "@/schemas/game-objects";
import { SCHEMA_VERSION } from "@/lib/game/export";
import { defineTool } from "./types";

const GAME_OBJECT_KIND = z.enum(GAME_OBJECT_KINDS).describe(`The object's kind: ${GAME_OBJECT_KINDS.join(", ")}`);
const GAME_RULES = `Conditions are objects keyed by one name: ${CONDITION_NAMES.join(", ")} (e.g. { has: "map" }, { flag: "door-open", is: true }, { stat: "followers", atLeast: 10 }, { stat: "paws", atLeast: { stat: "dog", plus: 1 } } (paws is ahead of dog: at least dog's value plus 1), { highest: "looks", among: ["music", "looks", "online", "lyrics"] } (looks is at least each of the others; on a tie the stat listed first in among is the highest),  { visited: "shop" }, { wearing: "cap-and-glasses" } (the player wears the item) }). Effects likewise: ${EFFECT_NAMES.join(", ")} (e.g. { say: "Hi", by: "bartender" }, { goTo: "shop", at: { x, z } }, { set: "door-open", to: true }, { changeStat: "followers", by: 1 }, { wear: "cap-and-glasses" } puts on a carried item (nothing happens if it is not carried; the player model draws its worn_<item> nodes, e.g. worn_cap-and-glasses, while it is worn) and { takeOff: "cap-and-glasses" } takes it off, as does a take of it (schema 1.36; lint warns on a wear of an item the player can never get), { move: "coach", from: { x: -9, z: -1.4 }, to: { x: 2, z: -1.4 } }: move names an entity hotspot of the room (a character or an object) or "player"; floor points are metres on the room's floor, { x, z } (x across, z towards the camera, the floor's front at z = 0), or in a room not yet moved to metres scene pixels { x, y } (1280 × 640), every point of a room written as its walkable floor is and an exit's at as the room it leads to; off-screen allowed except for the player, who stays on the floor; { hide: "player" } then later { show: "player", at: { x, z } } keeps the player out of the scene for part of a cutscene, and every hide needs a show after it in the same effects; { addGoal: "crows" } shows a hidden goal, with the hidden goals above it, and { shown: "crows" } holds once a goal shows: it is not hidden, or was added or reached; { converse: "bartender-talk", at?: "node" } plays a conversation in the panel with its character, its lines, choices, actions and branches, and the effects after it wait until it ends; { ask: "where-mayor" } opens a question, { learn: "mayor-office" } gives a knowledge item, and { known: "mayor-office" } holds once it is given; { fade: "out", ms?: 600, colour?: "black" | "white" } fades the screen out and { fade: "in" } back in, the effects after a fade wait for it, and every fade out needs a fade in after it in the same effects; { face: { x, z } | "player" | "camera", by: "bartender" } turns a character to look at a floor point, the protagonist or the camera, and a character's placement may face a point while idle with target.faces: { x, z } ("camera" when left out; never on a prop); { sound: "sfx/crowd-cheer" } plays a one-shot and { music: "music/stolen-song", ms?: 1000 } changes the music until the room changes ({ music: null } stops it): sounds are named by the engine's sound registry, <kind>/<name>, and a room's music and ambience are its own fields, e.g. music: "music/pub-jukebox", ambience: "ambience/coach-station"); { gesture: "shrug", by?: "bartender" } plays a gesture once (${GESTURES.join(", ")}) and { perform: "strum", by? } a stage loop until { perform: null } (${PERFORMANCES.join(", ")}) (schema 1.38); { sit: "stool" } sits the protagonist on the scene's seat_stool node and { stand: true } stands them up (schema 1.39); { enter: "regular", via: "front-door", to?: { x, z } } and { exit: "regular", via: "front-door" } walk a character placed in the room in or out by a door hotspot of the room, and { goTo: "pub", via: "pub-door" } arrives through a door of the room gone to (schema 1.40); a say may have gesture and mood (${MOODS.join(", ")}) (schema 1.42); { compose: 4, essentials: [ids], spots: [{ x, z, pose? }] } has the player pick 4 of the characters and objects met for a song, each standing at a spot, and a spot may rest a character in a pose, e.g. { x: -2.6, z: -2, pose: "sit" } (${POSES.join(", ")}; an object there stands; schema 1.34). A rule may name only objects the game already has.`;

export const listGameObjectsSpec = defineTool({
    name: "list_game_objects",
    description: "List a GAME project's objects of one kind, in the order they were added (objects added in the same millisecond by id). Acts also carry read-only final (no next entries: an ending); puzzles carry read-only dependsOn and unlocks (puzzle ids, through the flags one's grants set and another's requires read).",
    destructive: false,
    parameters: z.object({
        projectId: z.string().describe("The GAME project ID"),
        kind: GAME_OBJECT_KIND,
    }),
});

export const getGameObjectSpec = defineTool({
    name: "get_game_object",
    description: "Read one object of a GAME project by kind and id.",
    destructive: false,
    parameters: z.object({
        projectId: z.string().describe("The GAME project ID"),
        kind: GAME_OBJECT_KIND,
        id: z.string().describe("The object's id"),
    }),
});

export const saveGameObjectSpec = defineTool({
    name: "save_game_object",
    description: `Create or replace an object of a GAME project: the one with the same kind and id is replaced whole. Objects keep the Punland engine's shapes plus an id: item { id, name, noUse, model?, uses?, onUse? } (model: the object model the bag shows it by, e.g. "object/flyer"; left out, object/<item id> if there is one, else its icon), flag { id, description? }, stat { id, name, start, hidden? } or { id, name, sumOf: [stat ids], hidden? } (a hidden stat works like any other in rules and saves, but the player never sees it; a computed stat is always the sum of those stats, with no start, never changed by changeStat), act { id, name, goals: [{ id, name, hidden?, goals?, opens?, onReach?, ask? }], next?: [{ act, when? }], startWith?, start?: { room, at? }, onStart?: effects } (startWith: conditions a game started in the act begins with; start: the room, and a floor point in it, where such a game begins; both ignored when the act is reached in play; onStart: what plays when the act begins, after the effects that reached the previous act's last goal and first in a game started in the act, with no pickUp, talk or compose; goals reached in earlier acts still count, so goal and shown conditions keep holding for them) (an act that is not final needs a last next entry without a condition; a goal's ask is how the player asks characters about it while it is open: a string is the player's words, false keeps it out of chats, left out the player asks by its name (lint warns when a goal asked in the author's words has no knowledge item answering it); a goal's goals are its child goals, to any depth, and it is reached once they all are; a goal's opens lists goals of the same act it adds once it is reached; a goal's onReach is a list of reactions { when?, effects } of which the first that holds runs whenever and however the goal is reached (an interaction, an item, a trigger, a cutscene, or its last child), so a moment that completes a goal is written once there and not in every rule that can reach it, and its effects may goTo or goBack but not pickUp, talk or compose; a hidden goal does not show until an addGoal or reachGoal names it or a goal below it; goal ids are unique across the whole game, nested ones included), world { id, name, start, locked?, unlockWhen? }, puzzle { id, name, requires, solvedWhen, grants }; a character may have the NPC model: personality? (how it talks, always in its improv, in place of its conversation's persona), goals?: [{ text, when? }] (what it wants for itself), knows?: [knowledge ids] and doesNotKnow?: [common knowledge ids], and a band member's terms: stays?: conditions (while in the band, the moment they stop holding the character leaves) and onQuit?: effects (what runs as they leave), and plays?: [{ instrument, skill: 1-5, raises?: [{ stat, by }] }] (what it can play in the band, how well, and what each raises while it is in the band, taken back when it leaves); instrument { id, name } is something a band member plays: { join: "kurt", as: "guitar" } puts a character in the band on an instrument it plays (lint: one it does not play is an error) and { leave: "kurt" } takes them out; conditions { inBand: "kurt" }, { bandHas: "drums", skill?: 3 } (someone in the band plays it, that well or better) and { bandSize: { atLeast?: 3, atMost?: 4 } } (members, the protagonist not counted) read the band; watch { id, when: conditions, effects, repeat? } runs its effects by itself the moment its when comes to hold, after any change of state, once a game unless repeat (lint warns when a repeating watch changes a flag or stat its own when reads); question { id, text, opensWhen?, closesWhen? } is something the player asks around about (open while opensWhen holds, or once an ask effect opens it, until answered or closesWhen holds; with no opensWhen only an ask opens it); knowledge { id, answers: [question or goal ids] (a goal's id is an objective it helps with; a question must not share a goal's id), fact (what the AI may say), line (said without the AI), common?, effects?, useItems?: [item ids] } is what a character can tell: a character gives it when it is in its knows, or it is common and not in its doesNotKnow, which closes the questions it answers and runs its effects (lint: a question no character can answer is an error); ranking { id, name, entries: [{ id, name, player?: true, character?, score: [{ when?, value: number | { stat, plus? } }] }] } orders several scores, highest first, a tie going to the entry listed first: an entry scores its first row whose when holds, and while none holds it is off the chart (not listed or placed, and no rank condition holds for it), e.g. a musician who leaves the chart on joining the band: score: [{ when: [{ not: { inBand: "kurt" } }], value: 40 }], and the condition { rank: "charts", entry: "paws", atMost: 3 } holds while that entry is placed 3rd or better, a hotspot with board: "charts" and size?: 10 opens that chart (places and names only, the player's line highlighted) when looked at, and { showRanking: "charts" } opens it from a cutscene; rooms hold hotspots whose interactions are { verb: look|use|talk|pickup|go|sit, item (only with use), when?, effects, clip? } (clip: what the player plays as it runs, one of ${INTERACT_CLIPS.join(", ")}, schema 1.41); a hotspot on a part of the scene may be a door, door: true (the scene needs leaf_<node> and spawn_<node>; schema 1.40); a character's placement target may have pose (${POSES.join(", ")}), seat (the <id> of the scene's seat_<id> node, with pose sit or none; schema 1.39), via (a door hotspot of the room it walks in and out by) and visit.via (in place of from), and its patrol clip and each stop's clip is one of ${PATROL_CLIPS.join(", ")}, a stop also taking faces ({ x, z } or "camera"; schema 1.38) and seat (not with a clip); a conversation's line node may have gesture and mood (schema 1.42); an instrument may have clip, the stage loop it is played with (schema 1.37); Annie does not check that a scene has a seat's or a door's nodes, or a model the clips; and a room in metres may be bigger than one view with camera: { follow: true, bounds?: { minX, maxX, minZ?, maxZ? } } (metres: where the camera may go; the floor's width when left out); a hotspot on a part of the scene (target { node }) has its own name, while one on a character or an object (target { entity, at }) is called by that entity's name unless it is given a name of its own, which overrides it: a read returns the name it is called by, and a save keeps a name only when it differs from the entity's. ${GAME_RULES} Read-only fields a read returns (final, dependsOn, unlocks) are ignored.`,
    destructive: false,
    parameters: z.object({
        projectId: z.string().describe("The GAME project ID"),
        kind: GAME_OBJECT_KIND,
        object: z.record(z.string(), z.unknown()).describe("The object, with its id"),
    }),
});

export const deleteGameObjectSpec = defineTool({
    name: "delete_game_object",
    description: "Delete an object of a GAME project. If other objects name it (in a rule, or as a world's start room, a room's model, a conversation's character…), nothing is deleted: the result is { deleted: false, usedBy: [{ kind, id, field }] }; show the author where it is used and call again with confirm: true once they agree. Cannot be undone.",
    destructive: true,
    parameters: z.object({
        projectId: z.string().describe("The GAME project ID"),
        kind: GAME_OBJECT_KIND,
        id: z.string().describe("The object's id"),
        confirm: z.boolean().optional().describe("Delete even though other objects use it"),
    }),
});

export const renameGameObjectSpec = defineTool({
    name: "rename_game_object",
    description: "Change the id of an object of a GAME project, or of a goal (kind \"goal\"), and every place the game names it, in one change: rules and conditions in rooms, items, characters, cutscenes, conversations, acts and the rest, exits and the game's and worlds' start rooms, a character's knows, a knowledge item's answers, a ranking's characters, hotspots' entities, models, and act tags. The object keeps its place and its act tags; a room's location and a model's renders follow it. Refused, changing nothing, for the game's settings, an object or goal the game lacks, an invalid id, or one its kind already has (a goal id another act has; for a character or object, one either kind has, or \"player\"). Returns { kind, id, object, changed: [{ kind, id }] }: the renamed object (for a goal, its act) and every object changed.",
    destructive: false,
    parameters: z.object({
        projectId: z.string().describe("The GAME project ID"),
        kind: z.enum([...GAME_OBJECT_KINDS.filter((k) => k !== "game"), "goal"]).describe("The object's kind, or goal"),
        id: z.string().describe("The current id"),
        newId: z.string().describe("The id it is to have"),
    }),
});

export const previewConversationSpec = defineTool({
    name: "preview_conversation",
    description: `Play a GAME project's conversation from its entry node without the AI, as the editor's preview does. Each step picks at the next choice or improv node: { choose: <option index> } or { outcome: <outcome id> } ("${FALLBACK}" takes the node's fallback). Returns { transcript: [{ speaker, text }] (lines, with the protagonist's name for {protagonist}), awaiting (null, or the node the steps ran out at with the options or outcomes it offers), effects (those applied, in order), ended }. An option whose conditions do not hold is not offered; a has condition holds for the items in state, and conditions on other game state do not.`,
    destructive: false,
    parameters: z.object({
        projectId: z.string().describe("The GAME project ID"),
        conversationId: z.string().describe("The conversation's id"),
        steps: z
            .array(z.union([z.strictObject({ choose: z.number().int().min(0) }), z.strictObject({ outcome: z.string() })]))
            .describe("The picks to make, in order"),
        state: z.strictObject({ items: z.array(z.string()).optional().describe("The items the player carries") }).optional(),
    }),
});

export const lintGameSpec = defineTool({
    name: "lint_game",
    description: "Check a whole GAME project as the app's linter does. Returns { errors, warnings }: each finding has severity, message, object { kind, id }, field (a path in the object, e.g. hotspots[door].interactions[0].effects[0].goTo) and, for a softlock, related [{ object, field }]. Errors: references to objects the game lacks, rooms no exit leads to, acts or endings that can never be reached, puzzles that can never be solved, items taken before another interaction needs them, ids the engine cannot find a file by (a game name without letters or digits or giving an id over 40 characters, a room id with / \\ # ? %, a tab or a line break, or that is . or .., an improvised character's id that is not lowercase letters, digits and dashes or is over 40 characters with the game's id and a /), a model whose file breaks the game's location rule (models/<kind>s/<id>.glb, or models/<kind>s/placeholder.glb while not final), and a model whose file the game does not ship yet (checked against the game's models/index.json on its dev site, read at most every few minutes). Warnings: model files not checked because that list could not be read, flags set but never read, items with no use, models not final, improv nodes without a fallback, blank brief or must-say lines on an improv node. Errors block an export; warnings do not.",
    destructive: false,
    parameters: z.object({
        projectId: z.string().describe("The GAME project ID"),
    }),
});

export const exportGameSpec = defineTool({
    name: "export_game",
    description: `Export a GAME project as a Punland bundle, the same one the app downloads. Returns { files: [{ path, encoding, content }] (sorted by path, laid out as the engine loads a bundle: manifest.json { game (the game's id), name, schemaVersion, start, files }, content/*.json and content/rooms/<room>.json, assets/models.json, and characters/<character>.json for each character with an improvised conversation), warnings (the linter's) }. Model files are not in it: the registry names them by path. Exporting the same game twice gives the same bundle. Refused, listing why, while the game has lint errors or uses what schema version ${SCHEMA_VERSION} cannot express: a conversation that is not one improv node, an improv node with more than one outcome or with effects on its outcomes or fallback, or a character with two improvised conversations. The lint errors include ids the engine cannot find a file by.`,
    destructive: false,
    parameters: z.object({
        projectId: z.string().describe("The GAME project ID"),
    }),
});
