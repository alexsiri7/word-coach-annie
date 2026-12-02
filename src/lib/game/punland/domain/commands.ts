import type { CharacterId } from './content';
import type { FloorPoint } from './geometry';
import type { Speaker } from './state';

/** Everything the player does (docs/ARCHITECTURE.md, section 4). */
export type Command =
  /** A floor click; the rules clamp it to the floor. `run` on a double click. */
  | { type: 'walk'; to: FloorPoint; run?: boolean }
  /** Walks to the hotspot, then runs its interaction, or uses the selected item on it. */
  | { type: 'activate'; hotspot: string; run?: boolean }
  | { type: 'select'; item: string | null }
  /** The selected `item` used on another carried item, `on`; with no use for the two, `on` is selected instead. */
  | { type: 'combine'; item: string; on: string }
  /** A carried item used on its own: its `onUse`, or with none that holds, it is selected. */
  | { type: 'useItem'; item: string }
  | { type: 'enterWorld'; world: string }
  /** Once the room is first shown in a play: the room's `onStart` cutscene, if one holds. */
  /**
   * Runs the room's cutscene: the first onStart reaction whose conditions hold, or the one
   * `reaction` names; or, with `talk`, opens a conversation with that character instead (a Play
   * from Annie).
   */
  | { type: 'begin'; reaction?: number; talk?: CharacterId }
  /** Advances walking and a `wait`: runs what the walk was for on arrival, and what the wait held back once it is over. */
  | { type: 'tick'; dtMs: number }
  /** From the dialogue panel, when a reply reaches the conversation's goal. */
  | { type: 'dialogueResult'; character: string; goalReached: boolean }
  /**
   * Skips the line up ("."): the line's own time in a cutscene is cut short, and every queue
   * showing lines moves on to the next (`skipped`).
   */
  | { type: 'skip' };

/** What changed, for the renderer, the UI and autosave. */
export type GameEvent =
  | { type: 'moved'; at: FloorPoint }
  /** A `move` of a placed entity: it goes from `from` to `to` over `ms`. */
  | { type: 'entityMoved'; hotspot: string; from: FloorPoint; to: FloorPoint; ms: number }
  | { type: 'arrived' }
  | { type: 'said'; line: string; by: Speaker }
  | { type: 'hushed' }
  /** The line up was skipped: show the next one now. */
  | { type: 'skipped' }
  | { type: 'pickedUp'; item: string; hotspot: string }
  /** The selected item was used on the hotspot: one of its `use` interactions took it. */
  | { type: 'used'; item: string; hotspot: string }
  /** Into the inventory without being picked up, e.g. a character gives it. */
  | { type: 'itemAdded'; item: string }
  | { type: 'itemRemoved'; item: string }
  | { type: 'selected'; item: string | null }
  | { type: 'roomChanged'; room: string; at: FloorPoint }
  | { type: 'worldChanged'; world: string }
  /** The world's unlock conditions came to hold: it can be entered now. */
  | { type: 'worldUnlocked'; world: string }
  | { type: 'hotspotShown' | 'hotspotHidden'; hotspot: string }
  /** The player leaves the scene or comes back into it (a `hide` or `show` effect). */
  | { type: 'playerShown' | 'playerHidden' }
  /** The camera moves in on the hotspot (`zoom`), or back to the room's view (null, `zoomOut`). */
  | { type: 'zoomed'; hotspot: string | null }
  | { type: 'gathered'; material: string }
  /** The player talks to a character: the dialogue panel takes over. */
  | { type: 'conversationStarted'; character: string }
  /** A cutscene's lines go to the conversation panel, with the character, until `chatEnded`. */
  | { type: 'chatStarted'; character: string }
  | { type: 'chatEnded' }
  | { type: 'statChanged'; stat: string; value: number }
  /**
   * Reached by a `reachGoal`, or `completedBy` reaching its last child in the same `reachGoal`: a
   * chain of parents is reached child first, upward.
   */
  | { type: 'goalReached'; goal: string; completedBy?: string }
  /** An `addGoal` showed the goal, with any hidden goals above it. */
  | { type: 'goalAdded'; goal: string }
  /** The current act ended and this one started, with none of its goals reached or added. */
  | { type: 'actStarted'; act: string }
  /** State worth persisting changed. */
  | { type: 'saved' };
