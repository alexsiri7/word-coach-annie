import { z } from "zod";
import { CONDITION_NAMES, EFFECT_NAMES, FALLBACK, GAME_OBJECT_KINDS } from "@/schemas/game-objects";
import { defineTool } from "./types";

const GAME_OBJECT_KIND = z.enum(GAME_OBJECT_KINDS).describe(`The object's kind: ${GAME_OBJECT_KINDS.join(", ")}`);
const GAME_RULES = `Conditions are objects keyed by one name: ${CONDITION_NAMES.join(", ")} (e.g. { has: "map" }, { flag: "door-open", is: true }, { stat: "followers", atLeast: 10 }, { not: { visited: "shop" } }). Effects likewise: ${EFFECT_NAMES.join(", ")} (e.g. { say: "Hi", by: "bartender" }, { goTo: "shop", at: { x, y } }, { set: "door-open", to: true }, { changeStat: "followers", by: 1 }). A rule may name only objects the game already has.`;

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
    description: `Create or replace an object of a GAME project: the one with the same kind and id is replaced whole. Objects keep the Punland engine's shapes plus an id: item { id, name, noUse, uses?, onUse? }, flag { id, description? }, stat { id, name, start }, act { id, name, goals: [{ id, name }], next?: [{ act, when? }] } (an act that is not final needs a last next entry without a condition), world { id, name, start, locked?, unlockWhen? }, puzzle { id, name, requires, solvedWhen, grants }; rooms hold hotspots whose interactions are { verb: look|use|talk|pickup|go, item (only with use), when?, effects }. ${GAME_RULES} Read-only fields a read returns (final, dependsOn, unlocks) are ignored.`,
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

export const lintGameSpec = defineTool({
    name: "lint_game",
    description: "Check a GAME project as a whole, as the app's linter does, returning the same findings: { errors, warnings }, each finding { severity, message, object: { kind, id }, field (a path in the object, empty for the whole object), related?: [{ object, field }] }. Errors: objects that break the schema, names of objects the game does not have, rooms, puzzles and endings the player can never reach (playing from the start as the engine does), and softlocks (a move after which the game can no longer be finished, with the moves that still needed what it took). Warnings: flags set but never read, items nothing uses, models not final, improv nodes without a fallback. Errors block an export; warnings do not.",
    destructive: false,
    parameters: z.object({
        projectId: z.string().describe("The GAME project ID"),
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
