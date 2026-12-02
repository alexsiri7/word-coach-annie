import type { FloorPoint } from './geometry';

/**
 * Ids of things that are in the content. Only the content validators (src/content/validate.ts)
 * make them, so an id in a `Content` names something that exists. Lookups by id take any
 * string: commands and saves hand ids in unchecked.
 */
export type RoomId = string & { readonly __brand: 'RoomId' };
export type ItemId = string & { readonly __brand: 'ItemId' };
export type WorldId = string & { readonly __brand: 'WorldId' };
export type HotspotId = string & { readonly __brand: 'HotspotId' };
/** A character's id is also the id of its sheet in the backend (backend/src/punland_api/content/characters). */
export type CharacterId = string & { readonly __brand: 'CharacterId' };
export type ObjectId = string & { readonly __brand: 'ObjectId' };
export type ActId = string & { readonly __brand: 'ActId' };
/** Unique across all acts, nested goals included. */
export type GoalId = string & { readonly __brand: 'GoalId' };
export type StatId = string & { readonly __brand: 'StatId' };
/**
 * A model's id in the model registry (src/assets/models.json), e.g. `character/bartender`: how a
 * room, character or object looks. Unbranded: the content can't see the registry, so the asset
 * validators (src/assets/validate.ts) check that each one is there.
 */
export type ModelId = string;

/**
 * The game's content as the rules read it (progress spec, "Story as content"): the shapes of
 * the data files in src/content/, which checks and loads them (loadContent()).
 */
export interface Content {
  /** In the world switcher's order. */
  worlds: readonly World[];
  /** By room id. */
  rooms: Readonly<Record<string, Room>>;
  /** By item id. */
  items: Readonly<Record<string, Item>>;
  /** By character id. */
  characters: Readonly<Record<string, Character>>;
  /** By object id. */
  objects: Readonly<Record<string, Prop>>;
  /** The protagonist's display data; the name is characters.json's, or else content/protagonist.ts's. */
  protagonist: Entity;
  /** Where a new game starts, and what it carries. */
  start: { room: RoomId; items: readonly ItemId[] };
  /** The career stats, in display order. */
  stats: readonly Stat[];
  /** The first is where a new game starts. */
  acts: readonly Act[];
}

/** A career stat (progress spec, "Career stats"), e.g. followers. */
export interface Stat {
  id: StatId;
  name: string;
  /** Its value in a new game. */
  start: number;
}

/** A part of the story (progress spec, "Acts"): it ends when all its top-level goals are reached. */
export interface Act {
  id: ActId;
  /** Shown over its goals. */
  name: string;
  /** Its goal tree, in the order the panel lists it. */
  goals: Goal[];
  /**
   * The act that starts when this one ends: the first whose conditions all hold. The last
   * entry has none, so one always does. A final act leaves it out.
   */
  next?: { act: ActId; when?: Condition[] }[];
}

/**
 * An objective (progress spec, "Goals as a tree"). A goal with `goals` is reached the moment
 * its last child is, hidden children included, or by a `reachGoal` of its own.
 */
export interface Goal {
  id: GoalId;
  /** Shown in the act's goal list. */
  name: string;
  /** Its children, at any depth; the panel is laid out for 3 levels. */
  goals?: Goal[];
  /** Not shown, nor its children, until an `addGoal` or `reachGoal` adds it. */
  hidden?: boolean;
}

/** A goal in its act's tree, with the goals above it, top first. */
export interface PlacedGoal {
  goal: Goal;
  above: readonly Goal[];
}

/** The act's goals and all their children, depth first, in data order. */
export function goalTree(act: Act): PlacedGoal[] {
  const walk = (goals: readonly Goal[], above: readonly Goal[]): PlacedGoal[] =>
    goals.flatMap((goal) => [{ goal, above }, ...walk(goal.goals ?? [], [...above, goal])]);
  return walk(act.goals, []);
}

/** Effects that run when something happens, if every condition in `when` holds. */
export interface Reaction {
  when?: Condition[];
  effects: Effect[];
}

export interface World {
  id: WorldId;
  /** Accessible name, shown on the world switcher. */
  name: string;
  /** The room the player arrives in the first time they enter the world. */
  start: RoomId;
  /** Why the world can't be entered yet; an unlocked world leaves it out. */
  locked?: string;
  /** With `locked`, the world opens once all of these hold; without them a locked world stays locked. */
  unlockWhen?: Condition[];
}

/** A reusable thing a room can place (content/characters.json, content/objects.json). */
export interface Entity {
  /** Accessible name. */
  name: string;
  /** E.g. `character/bartender`. */
  model: ModelId;
}

export interface Character extends Entity {
  id: CharacterId;
  /**
   * When a conversation with the character reaches its goal, the effects of the first reaction
   * whose conditions hold run. No `goTo`, `goBack`, `pickUp` or `talk`: those go only in a hotspot's interactions.
   */
  onGoal?: Reaction[];
}

/** A reusable prop, e.g. the Song Master's flyer. */
export interface Prop extends Entity {
  id: ObjectId;
}

export interface Item {
  /** Accessible name, shown on hover. */
  name: string;
  /** What the cat says on using the item on a hotspot that doesn't accept it. */
  noUse: string;
  /** What using other items on this one does. */
  uses?: ItemUse[];
  /**
   * Using the item on its own (inventory spec, "Using the map"): the effects of the first reaction
   * whose conditions hold run. Only `goTo` and `goBack` of the hotspot-only effects. With none, the
   * item is selected instead.
   */
  onUse?: Reaction[];
}

/**
 * Using `item` on the item that has this use, or that item on `item`: the effects run if every
 * condition in `when` holds. No `goTo`, `goBack`, `pickUp` or `talk`: those go only in a hotspot's interactions.
 */
export interface ItemUse {
  item: ItemId;
  when?: Condition[];
  effects: Effect[];
}

export const VERBS = ['look', 'use', 'talk', 'pickup', 'go'] as const;

/** A verb an interaction answers to; `use` with an `item` is "use X on Y". */
export type Verb = (typeof VERBS)[number];

/** What a hotspot does for one verb: if every condition in `when` holds, its effects run in order. */
export interface Interaction {
  verb: Verb;
  /** The item used on the hotspot; only with the `use` verb. */
  item?: ItemId;
  when?: Condition[];
  effects: Effect[];
}

/** A flag's value in `GameState.flags`. */
export type FlagValue = boolean | number | string;

/** Something about the game that holds or not. */
export type Condition =
  /** The item is in the inventory. */
  | { has: ItemId }
  /** The item was picked up at some point, even if it has gone since. */
  | { pickedUp: ItemId }
  /** The dream has this material (worlds spec, "Things cross worlds"). */
  | { gathered: string }
  /** The flag is `is`, true when left out. */
  | { flag: string; is?: FlagValue }
  /** The stat is at least `atLeast`. */
  | { stat: StatId; atLeast: number }
  /** The act is being played. */
  | { act: ActId }
  /** The goal of the current act is reached. */
  | { goal: GoalId }
  /** The goal of the current act is reached, or it and every goal above it is not hidden or was added. */
  | { shown: GoalId }
  /** The player has been in the room. */
  | { visited: RoomId }
  /** The player is in a room of the world. */
  | { world: WorldId }
  | { not: Condition };

/** One thing an interaction does. */
export type Effect =
  /** The player says the line, or the character `by`. */
  | { say: string; by?: CharacterId }
  /** Into another room of the same world: at `at`, or that room's `start`. */
  | { goTo: RoomId; at?: FloorPoint }
  /** Back to the room, and the spot, the player last left by a `goTo` or `goBack`. */
  | { goBack: true }
  /**
   * The effects after this one run once `ms` have passed; until then the player has no control
   * (a cutscene's beat, CANON "Systems: Cutscenes").
   */
  | { wait: number }
  /** The item goes into the inventory, and counts as picked up for good. */
  | { pickUp: ItemId }
  /** The item goes into the inventory. */
  | { give: ItemId }
  /** The item goes out of the inventory. */
  | { take: ItemId }
  /** The dream gets this material. */
  | { gather: string }
  | { set: string; to: FlagValue }
  /** A conversation with the character: the dialogue panel takes over. */
  | { talk: CharacterId }
  /** A cutscene's lines from here on go between the player and the character, in the conversation panel, close up. */
  | { chat: CharacterId }
  /** Adds `by` to the stat; `by` may be negative. */
  | { changeStat: StatId; by: number }
  /**
   * The goal is reached, if it is the current act's, and added first if it was hidden. A parent
   * whose children are now all reached is reached too, and so on up. Reaching the act's last
   * top-level goal ends the act and starts the next at once, so effects after this one run in the
   * new act.
   */
  | { reachGoal: GoalId }
  /** The hidden goal of the current act is shown, with the hidden goals above it. */
  | { addGoal: GoalId }
  /**
   * A character or object a hotspot of the current room places, or the player ("player"), moves
   * to `to`, put at `from` first when given. The effects after it run once it gets there.
   * Points are scene points: a placed entity's may be off-screen, to come into or leave the frame;
   * the player's are on the floor. Where an entity ends up is kept, and saved.
   */
  | { move: string; to: FloorPoint; from?: FloorPoint }
  /**
   * The player leaves the scene (`hide`) or comes back into it (`show`), at `at` when given: for a
   * cutscene, such as the cat stepping off a coach. A `hide` is followed by a `show` in the same
   * effects, so the player is never left out of the scene.
   */
  | { hide: 'player' }
  | { show: 'player'; at?: FloorPoint }
  /**
   * The camera moves in on a hotspot of the current room (a part of the scene, or a placed
   * character or object), looking the way the room's camera does, until a `zoomOut` or the room
   * changes: for a cutscene's close look, such as the Wall of Fame.
   */
  | { zoom: HotspotId }
  /** The camera goes back to the room's own view. */
  | { zoomOut: true };

/** What a hotspot is in the scene: a placed character or object, or a part of the scene itself. */
export type HotspotTarget =
  /** `at`: the floor point the entity stands on. */
  | { entity: CharacterId | ObjectId; at: FloorPoint }
  /** A part of the scene, such as a door or a board. */
  | { node: string };

export interface Hotspot {
  /** Unique in its room. */
  id: HotspotId;
  /** Accessible name, shown on hover. */
  name: string;
  /** Shown before the name in the UI bar's action line on hover, e.g. "Go in". */
  verb: string;
  target: HotspotTarget;
  /** Where the player walks to before an interaction runs; inside the walkable area. */
  walkTo: FloorPoint;
  /**
   * Activating the hotspot runs its first interaction without an `item` whose conditions hold;
   * with an item selected, the first `use` interaction for that item whose conditions hold, or
   * else the item's `noUse` line.
   */
  interactions: Interaction[];
  /** The hotspot is in its room only while all of these hold; always, when left out. */
  presentWhen?: Condition[];
}

export interface Room {
  /** The world the room is in. */
  world: WorldId;
  /** Its scene model, e.g. `scene/opening`: the room's art and its hotspots' hit areas. */
  model: ModelId;
  /** UI bar location label, e.g. "PUNLAND · HIGH STREET". */
  label: string;
  /** UI bar action line when nothing is hovered. */
  place: { verb: string; name: string };
  hint: string;
  /** Where the player stands on arriving, unless the exit says otherwise. */
  start: FloorPoint;
  /** The floor, a polygon whose edges don't cross: the player walks in straight lines inside it, round its dents. */
  walkable: FloorPoint[];
  hotspots: Hotspot[];
  /**
   * A cutscene: once the room is shown at the start of a play, and each time the player comes in, the effects of the first reaction
   * whose conditions hold run, each line followed by a `wait` while it is up (`speechMs`). It may end by leaving the
   * room (`goTo`, `goBack`), but has no `pickUp` or `talk`.
   */
  onStart?: Reaction[];
}
