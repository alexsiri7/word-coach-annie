/** One turn of a conversation, as the backend's POST /dialogue/turn answers it (#6). */
export interface DialogueTurn {
  /** What the character says. */
  line: string;
  /** The suggested replies, in the order they are offered. */
  options: { text: string; reaches_goal: boolean }[];
  goal_reached: boolean;
  /** The conversation is over: no more replies. */
  ended: boolean;
}

/**
 * What a turn tells the backend about the player's game, for a character's lines that hold only
 * under conditions (dialogue spec, "What the character knows now"): the facts the engine's
 * conditions read, in the backend's names.
 */
export interface GameFacts {
  carrying: string[];
  picked_up: string[];
  gathered: string[];
  flags: Record<string, boolean | number | string>;
  stats: Record<string, number>;
  act: string;
  goals: string[];
  visited: string[];
  world: string | null;
}
