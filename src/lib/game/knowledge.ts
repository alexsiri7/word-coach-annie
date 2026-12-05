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
