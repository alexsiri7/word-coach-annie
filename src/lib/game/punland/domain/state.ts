import type { Content, Effect, FlagValue, PlacedGoal } from './content';
import type { FloorPoint } from './geometry';
import type { JourneyState, Place } from './journey';

/** Who says a line: the protagonist, or a character by id. */
export type Speaker = 'player' | string;

/** Where a placed entity stands: where a `move` left it, else where its hotspot puts it. */
export function placedAt(state: Pick<GameState, 'placed'>, room: string, hotspot: string, at: FloorPoint): FloorPoint {
  return state.placed[`${room}/${hotspot}`] ?? at;
}

/**
 * Whether a goal of the current act is shown (progress spec, "Goals as a tree"): it is reached,
 * or it and every goal above it is either not hidden or added.
 */
export function isGoalShown(state: Pick<GameState, 'goals' | 'addedGoals'>, { goal, above }: PlacedGoal): boolean {
  if (state.goals.includes(goal.id)) return true;
  return [...above, goal].every((g) => !g.hidden || state.addedGoals.includes(g.id));
}

/** How long a spoken line stays up, in ms: longer lines for longer. */
export function speechMs(line: string): number {
  return Math.max(3000, 60 * line.length);
}

/**
 * The whole game as plain data (docs/ARCHITECTURE.md, section 3). The rules (src/rules) turn
 * one state into the next. `selected`, `walk`, `saying` and `cue` are transient and never saved.
 */
export interface GameState {
  room: string;
  at: FloorPoint;
  inventory: { carried: string[]; pickedUp: string[] };
  journey: JourneyState;
  flags: Record<string, FlagValue>;
  /** Career stats by stat id. */
  stats: Record<string, number>;
  /** The act being played. */
  act: string;
  /** The reached goals of the current act. */
  goals: string[];
  /** The hidden goals of the current act an `addGoal` or `reachGoal` has shown. */
  addedGoals: string[];
  /** The rooms the player has been in. */
  visited: string[];
  /** Where `move` effects left placed entities, by `<room>/<hotspot>`; the rest stand where their hotspot puts them. */
  placed: Record<string, FloorPoint>;
  /** The player is out of the scene, between a cutscene's `hide` and `show`; not saved. */
  hidden: boolean;
  /** Where a `goBack` effect returns to: where the player last left a room by `goTo` or `goBack`. */
  back: Place | null;
  selected: string | null;
  /**
   * Where the player is walking, and what happens on arrival: `hotspot`'s interaction, or using
   * `item` on it; `run` on a double click, at RUN_SPEED.
   */
  walk: { target: FloorPoint; then: { hotspot: string; item: string | null } | null; run?: true } | null;
  saying: { line: string; by: Speaker } | null;
  /** A `wait` effect counting down: then the rest of its effects run, as an interaction with `hotspot` if it is set. */
  /** A wait under way, and the effects after it; `line` when it holds a line up, which "." may skip. */
  cue: { ms: number; effects: Effect[]; hotspot: string | null; line?: true } | null;
  /** The character a cutscene's `chat` talks with, until the cutscene ends, a `talk` or the room changes. */
  chat?: string;
}

/** A new game: the start room's start point, carrying the start items, in the first act with the start stats. */
export function newGame(content: Content): GameState {
  const room = content.rooms[content.start.room];
  if (!room) throw new Error(`start room "${content.start.room}" is not in the content`);
  const act = content.acts[0];
  if (!act) throw new Error('the content has no act');
  return {
    room: content.start.room,
    at: { ...room.start },
    inventory: { carried: [...content.start.items], pickedUp: [] },
    journey: { left: {}, gathered: [] },
    flags: {},
    stats: Object.fromEntries(content.stats.map((stat) => [stat.id, stat.start])),
    act: act.id,
    goals: [],
    addedGoals: [],
    visited: [content.start.room],
    placed: {},
    hidden: false,
    back: null,
    selected: null,
    walk: null,
    saying: null,
    cue: null,
  };
}
