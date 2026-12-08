import type { Character, Knowledge } from "@/schemas/game-objects";

/**
 * Whether the character can give the knowledge item (Punland docs/CONVERSATIONS.md, "Knowledge and
 * the player's open questions"; the engine's `canGive`): it is in its `knows`, or it is common and
 * not in its `doesNotKnow`.
 */
export function canGive(character: Character | undefined, knowledge: Knowledge): boolean {
    if (!character) return false;
    if (character.knows?.includes(knowledge.id)) return true;
    return knowledge.common === true && !(character.doesNotKnow ?? []).includes(knowledge.id);
}

/**
 * Whether the character is one of a spread knowledge item's townsfolk (Punland schema 1.58): some
 * games make it a holder, others a pointer, so its sheet carries the item marked `spread`.
 */
export function mayKnow(character: Character | undefined, knowledge: Knowledge): boolean {
    return character !== undefined && (knowledge.spread?.among ?? []).includes(character.id);
}
