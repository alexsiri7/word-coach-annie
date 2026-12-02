import {
  type Act,
  type ActId,
  type Character,
  type CharacterId,
  type Condition,
  type Content,
  type Effect,
  type Entity,
  type FlagValue,
  type FloorPoint,
  type Goal,
  type GoalId,
  type Hotspot,
  type HotspotId,
  type HotspotTarget,
  type Interaction,
  type Item,
  type ItemId,
  insidePolygon,
  isSimplePolygon,
  type ObjectId,
  type Reaction,
  type Room,
  type RoomId,
  type Stat,
  type StatId,
  VERBS,
  type World,
  type WorldId,
} from '../domain';
import { PROTAGONIST } from './protagonist';

/**
 * Content checked as it loads (architecture spec, "Validated content"): the shapes of
 * worlds.json, items.json, characters.json, objects.json, stats.json, acts.json and
 * rooms/<room>.json, and that they hold together. `{protagonist}` in a line or a hint reads as
 * the protagonist's name.
 */

/** A problem in a content file: the file by its path under src/, and the field's JSON path in it. */
export interface ContentIssue {
  file: string;
  /** E.g. `hotspots[2].interactions[0].effects[0].goTo`; empty for the file as a whole. */
  field: string;
  message: string;
}

/** Content files by their path under src/, e.g. `content/rooms/opening.json`, parsed. Others are ignored. */
export type ContentFiles = Readonly<Record<string, unknown>>;

export type ContentResult = { content: Content; issues: [] } | { content: null; issues: ContentIssue[] };

const WORLDS_FILE = 'content/worlds.json';
const ITEMS_FILE = 'content/items.json';
const CHARACTERS_FILE = 'content/characters.json';
const OBJECTS_FILE = 'content/objects.json';
const STATS_FILE = 'content/stats.json';
const ACTS_FILE = 'content/acts.json';
/** A room's id is its file name. */
const ROOM_FILE = /^content\/rooms\/([^/]+)\.json$/;

export function validateContent(files: ContentFiles): ContentIssue[] {
  return readContent(files).issues;
}

/** The content, when the files hold together; otherwise every problem in them. */
export function readContent(files: ContentFiles): ContentResult {
  const issues: ContentIssue[] = [];
  const file = (path: string) => {
    const field = new Field(issues, path, '', files[path]);
    if (!field.present) field.problem('is missing');
    return field;
  };
  const roomFiles = Object.keys(files).flatMap((path) => {
    const id = ROOM_FILE.exec(path)?.[1];
    return id === undefined ? [] : [{ id: id as RoomId, field: file(path) }];
  });
  const worldsFile = file(WORLDS_FILE);
  const itemsFile = file(ITEMS_FILE);
  const charactersFile = file(CHARACTERS_FILE);
  const objectsFile = file(OBJECTS_FILE);
  const statsFile = file(STATS_FILE);
  const actsFile = file(ACTS_FILE);
  const itemsById = itemsFile.get('items').value;
  const ids = (list: Field) => new Set(list.elements.map((entry) => entry.get('id').value).filter(isString));
  const protagonistFile = charactersFile.get('protagonist');
  const known: Known = {
    protagonist: protagonistFile.get('name').optional((field) => field.text()) ?? PROTAGONIST.name,
    room: new Set(roomFiles.map((room) => room.id)),
    item: new Set(isObject(itemsById) ? Object.keys(itemsById) : []),
    world: ids(worldsFile.get('worlds')),
    character: ids(charactersFile.get('characters')),
    object: ids(objectsFile.get('objects')),
    stat: ids(statsFile.get('stats')),
    act: ids(actsFile.get('acts')),
    goal: new Set(actsFile.get('acts').elements.flatMap((act) => goalTreeIds(act.get('goals')))),
    mover: new Set(['player', ...roomFiles.flatMap(({ field }) => placing(field))]),
  };

  const worlds = readWorlds(worldsFile, known);
  const { items, start } = readItems(itemsFile, known);
  const characters: Record<string, Character> = readEntities(charactersFile.get('characters'), 'character', (entry) => {
    const onGoal = entry.get('onGoal').optional((field) => field.list((reaction) => readReaction(reaction, known)));
    return onGoal !== undefined ? { onGoal } : {};
  });
  const protagonist = { name: known.protagonist, model: protagonistFile.get('model').text() };
  const objects = readEntities(objectsFile.get('objects'), 'object', () => ({}));
  const stats = readStats(statsFile);
  const acts = readActs(actsFile, known);
  const read = roomFiles.map(({ id, field }) => ({ id, field, room: readRoom(field, known) }));
  const rooms: Record<string, Room> = Object.fromEntries(read.map(({ id, room }) => [id, room]));
  for (const { field, room } of read) checkExits(field, room, rooms, known);
  for (const [i, world] of worlds.entries()) {
    const room = Object.hasOwn(rooms, world.start) ? rooms[world.start] : undefined;
    if (room && known.world.has(room.world) && room.world !== world.id) {
      worldsFile.get('worlds').get(i).get('start').problem('is a room in another world');
    }
  }
  // A new game starts where the first world does.
  const startRoom = worlds[0]?.start;
  if (startRoom === undefined && worldsFile.present) worldsFile.get('worlds').problem('must list at least one world');

  if (issues.length > 0 || startRoom === undefined || acts.length === 0) return { content: null, issues };
  return {
    content: {
      worlds,
      rooms,
      items,
      characters,
      objects,
      protagonist,
      start: { room: startRoom, items: start },
      stats,
      acts,
    },
    issues: [],
  };
}

/** What a field stands for when it is wrong: never part of a returned `Content`. */
const NOWHERE: FloorPoint = { x: 0, y: 0 };

/** The ids each kind of thing has, and the protagonist's name for `{protagonist}` in content text. */
type Known = Record<keyof Ids, ReadonlySet<string>> & {
  protagonist: string;
  /** What a `move` can move: "player", or a hotspot that places a character or object (of the room, in a room's file). */
  mover: ReadonlySet<string>;
  /** In a room's file, its hotspots, which a `zoom` names. */
  hotspot?: ReadonlySet<string>;
  /** In a room's file, its floor, which the player's `move` points must be on. */
  floor?: readonly FloorPoint[];
};

/** The ids of a list of goals and of all their children. */
function goalTreeIds(goals: Field): string[] {
  return goals.elements.flatMap((goal) => [goal.get('id').value, ...goalTreeIds(goal.get('goals'))]).filter(isString);
}

/** The ids of a room file's hotspots that place a character or object. */
function placing(room: Field): string[] {
  return room
    .get('hotspots')
    .elements.filter((h) => {
      const target = h.get('target').value;
      return isObject(target) && 'entity' in target;
    })
    .map((h) => h.get('id').value)
    .filter(isString);
}

function readWorlds(file: Field, known: Known): World[] {
  const seen = new Set<string>();
  return file.get('worlds').list((world) => {
    const idField = world.get('id');
    const id = idField.text();
    if (seen.has(id)) idField.problem('is used by another world');
    seen.add(id);
    const locked = world.get('locked').optional((field) => field.text());
    const unlockWhen = world.get('unlockWhen').optional((field) => conditions(field, known));
    if (unlockWhen !== undefined && locked === undefined) world.get('unlockWhen').problem('goes only with locked');
    return {
      id: id as WorldId,
      name: world.get('name').text(),
      start: world.get('start').id('room', known.room),
      ...(locked !== undefined && { locked }),
      ...(unlockWhen !== undefined && { unlockWhen }),
    };
  });
}

function readItems(file: Field, known: Known): { items: Record<string, Item>; start: ItemId[] } {
  return {
    items: file.get('items').record((item) => {
      const uses = item.get('uses').optional((field) =>
        field.list((use) => ({ item: use.get('item').id('item', known.item), ...readReaction(use, known) })),
      );
      const onUse = item
        .get('onUse')
        .optional((field) => field.list((reaction) => readReaction(reaction, known, ['goTo', 'goBack'], true)));
      return {
        name: item.get('name').text(),
        noUse: item.get('noUse').text(),
        ...(uses !== undefined && { uses }),
        ...(onUse !== undefined && { onUse }),
      };
    }),
    start: file.get('start').list((item) => item.id('item', known.item)),
  };
}

/** A list of characters or objects, by id; `more` reads what else that kind has. */
function readEntities<K extends 'character' | 'object', T>(
  list: Field,
  kind: K,
  more: (entry: Field) => T,
): Record<string, Entity & { id: Ids[K] } & T> {
  const seen = new Set<string>();
  const entries = list.list((entry) => {
    const idField = entry.get('id');
    const id = idField.text();
    if (seen.has(id)) idField.problem(`is used by another ${kind}`);
    seen.add(id);
    const entity = { id: id as Ids[K], name: entry.get('name').text(), model: entry.get('model').text() };
    return [id, { ...entity, ...more(entry) }] as const;
  });
  return Object.fromEntries(entries);
}

/** Effects that move the player, need a hotspot or open a conversation: a reaction can't have them, but for those `allowed`. */
const HOTSPOT_ONLY = ['goTo', 'goBack', 'pickUp', 'talk'] as const;

/** `inWorld`: the reaction's conditions may be `world` ones, as an item's `onUse` may. */
function readReaction(
  reaction: Field,
  known: Known,
  allowed: readonly (typeof HOTSPOT_ONLY)[number][] = [],
  inWorld = false,
): Reaction {
  const when = reaction.get('when').optional((field) => conditions(field, known, inWorld));
  const effects = readEffects(reaction.get('effects'), known, (field, effect) => {
    if (HOTSPOT_ONLY.some((kind) => kind in effect && !allowed.includes(kind))) {
      field.problem("goes only in a hotspot's interactions");
    }
  });
  return { ...(when !== undefined && { when }), effects };
}

function readStats(file: Field): Stat[] {
  const seen = new Set<string>();
  return file.get('stats').list((stat) => {
    const idField = stat.get('id');
    const id = idField.text();
    if (seen.has(id)) idField.problem('is used by another stat');
    seen.add(id);
    return { id: id as StatId, name: stat.get('name').text(), start: stat.get('start').number() };
  });
}

function readActs(file: Field, known: Known): Act[] {
  const actIds = new Set<string>();
  const goalIds = new Set<string>();
  const unique = (field: Field, seen: Set<string>, kind: string): string => {
    const id = field.text();
    if (seen.has(id)) field.problem(`is used by another ${kind}`);
    seen.add(id);
    return id;
  };
  const readGoal = (goal: Field): Goal => {
    const id = unique(goal.get('id'), goalIds, 'goal') as GoalId;
    const name = goal.get('name').text();
    const goals = goal.get('goals').optional((field) => field.list(readGoal));
    const hidden = goal.get('hidden').optional((field) => field.boolean());
    return { id, name, ...(goals !== undefined && { goals }), ...(hidden !== undefined && { hidden }) };
  };
  const list = file.get('acts');
  const acts = list.list((act): Act => {
    const goals = act.get('goals').list(readGoal);
    if (Array.isArray(act.get('goals').value) && goals.length === 0) act.get('goals').problem('must list at least one goal');
    const next = act.get('next').optional((field) => {
      const entries = field.list((entry) => {
        const when = entry.get('when').optional((f) => conditions(f, known));
        return { act: entry.get('act').id('act', known.act), ...(when !== undefined && { when }) };
      });
      if (Array.isArray(field.value) && entries.length === 0) field.problem('must list at least one act');
      const last = entries.length - 1;
      if (entries[last]?.when !== undefined) {
        field.get(last).get('when').problem('must be left out of the last entry, so finishing the act always starts one');
      }
      return entries;
    });
    return {
      id: unique(act.get('id'), actIds, 'act') as ActId,
      name: act.get('name').text(),
      goals,
      ...(next !== undefined && { next }),
    };
  });
  if (Array.isArray(list.value) && acts.length === 0) list.problem('must list at least one act');
  return acts;
}

function readRoom(room: Field, everywhere: Known): Room {
  const world = room.get('world').id('world', everywhere.world);
  const model = room.get('model').text();
  const label = room.get('label').text();
  const place = room.get('place');
  const verb = place.get('verb').text();
  const name = place.get('name').text();
  const hint = named(room.get('hint').string(), everywhere);
  const floor = room.get('walkable').checked((field) => field.list((point) => point.point()));
  if (floor && !isSimplePolygon(floor)) room.get('walkable').problem('must be a polygon of at least 3 points whose edges do not cross');
  const walkable = floor && isSimplePolygon(floor) ? floor : undefined;
  const onFloor = (field: Field): FloorPoint => {
    const point = field.checked((f) => f.point());
    if (point && walkable && !insidePolygon(point, walkable)) field.problem("is not on the room's floor");
    return point ?? NOWHERE;
  };
  const start = onFloor(room.get('start'));
  const known: Known = {
    ...everywhere,
    mover: new Set(['player', ...placing(room)]),
    hotspot: new Set(room.get('hotspots').elements.map((entry) => entry.get('id').value).filter(isString)),
    ...(walkable && { floor: walkable }),
  };

  const seen = new Set<string>();
  const hotspots = room.get('hotspots').list((hotspot): Hotspot => {
    const idField = hotspot.get('id');
    const id = idField.text();
    if (seen.has(id)) idField.problem('is used by another hotspot in this room');
    seen.add(id);
    const presentWhen = hotspot.get('presentWhen').optional((field) => conditions(field, known));
    return {
      id: id as HotspotId,
      name: hotspot.get('name').text(),
      verb: hotspot.get('verb').text(),
      target: readTarget(hotspot.get('target'), known),
      walkTo: onFloor(hotspot.get('walkTo')),
      interactions: hotspot.get('interactions').list((interaction) => readInteraction(interaction, known)),
      ...(presentWhen !== undefined && { presentWhen }),
    };
  });

  // A cutscene may end by leaving the room, as an item's use may.
  const onStart = room
    .get('onStart')
    .optional((field) => field.list((reaction) => readReaction(reaction, known, ['goTo', 'goBack'])));
  return {
    world,
    model,
    label,
    place: { verb, name },
    hint,
    start,
    walkable: floor ?? [],
    hotspots,
    ...(onStart !== undefined && { onStart }),
  };
}

const TARGETS = kindsOf<HotspotTarget>()(['entity', 'node']);

/**
 * A character or prop stands anywhere on the room's 3D floor (the asset validators check that),
 * walkable or not: a shopkeeper behind a counter, where the player can't go.
 */
function readTarget(target: Field, known: Known): HotspotTarget {
  const kind = kindOf(target, TARGETS);
  if (kind !== 'entity') return { node: kind === 'node' ? target.get('node').text() : '' };
  const entity = target.get('entity');
  const id = entity.text();
  if (isString(entity.value) && !known.character.has(id) && !known.object.has(id)) {
    entity.problem(`"${id}" is not a known character or object`);
  }
  return { entity: id as CharacterId | ObjectId, at: target.get('at').checked((f) => f.point()) ?? NOWHERE };
}

function readInteraction(interaction: Field, known: Known): Interaction {
  const verbField = interaction.get('verb');
  const verb = VERBS.find((v) => v === verbField.value);
  if (!verb) verbField.problem(verbField.present ? `must be ${VERBS.join(', ')}` : 'is missing');
  const item = interaction.get('item').optional((field) => field.id('item', known.item));
  if (item !== undefined && verb !== 'use') interaction.get('item').problem('goes only with the use verb');
  if (item === undefined && verb === 'use') interaction.get('item').problem('is missing');
  const when = interaction.get('when').optional((field) => conditions(field, known));
  return {
    verb: verb ?? 'look',
    ...(item !== undefined && { item }),
    ...(when !== undefined && { when }),
    effects: readEffects(interaction.get('effects'), known),
  };
}

/** Every key of every member of the union `U`. */
type KeyOf<U> = U extends unknown ? keyof U : never;
/** The members of the union `U` with none of the keys `K`. */
type Unnamed<U, K> = U extends unknown ? (Extract<keyof U, K> extends never ? U : never) : never;

/**
 * `kinds`, the keys that tell the members of the union `U` apart in content JSON, checked against
 * it: while a member has none of them, the call fails to compile and names that member.
 */
function kindsOf<U>() {
  return <const K extends KeyOf<U>>(
    kinds: readonly K[],
    ..._: [Unnamed<U, K>] extends [never] ? [] : [missing: Unnamed<U, K>]
  ): readonly K[] => kinds;
}

/** The one key from `kinds` that says what a target, condition or effect is. */
function kindOf<K extends string>(field: Field, kinds: readonly K[]): K | undefined {
  const { value } = field;
  if (!field.object() || !isObject(value)) return undefined;
  const found = kinds.filter((kind) => Object.hasOwn(value, kind));
  if (found.length === 1) return found[0];
  field.problem(`must have exactly one of ${kinds.join(', ')}`);
  return undefined;
}

/** `inWorld`: `world` conditions are allowed, as only an item's `onUse` knows the world it is used in. */
function conditions(list: Field, known: Known, inWorld = false): Condition[] {
  return list.list((condition) => readCondition(condition, known, inWorld));
}

const CONDITIONS = kindsOf<Condition>()([
  'has',
  'pickedUp',
  'gathered',
  'flag',
  'stat',
  'act',
  'goal',
  'shown',
  'visited',
  'world',
  'not',
]);

function readCondition(condition: Field, known: Known, inWorld: boolean): Condition {
  switch (kindOf(condition, CONDITIONS)) {
    case 'has':
      return { has: condition.get('has').id('item', known.item) };
    case 'pickedUp':
      return { pickedUp: condition.get('pickedUp').id('item', known.item) };
    case 'gathered':
      return { gathered: condition.get('gathered').text() };
    case 'flag': {
      const is = condition.get('is').optional((field) => field.flagValue());
      return { flag: condition.get('flag').text(), ...(is !== undefined && { is }) };
    }
    case 'stat':
      return { stat: condition.get('stat').id('stat', known.stat), atLeast: condition.get('atLeast').number() };
    case 'act':
      return { act: condition.get('act').id('act', known.act) };
    case 'goal':
      return { goal: condition.get('goal').id('goal', known.goal) };
    case 'shown':
      return { shown: condition.get('shown').id('goal', known.goal) };
    case 'visited':
      return { visited: condition.get('visited').id('room', known.room) };
    case 'world': {
      const world = condition.get('world');
      if (!inWorld) world.problem("goes only in an item's onUse");
      return { world: world.id('world', known.world) };
    }
    case 'not':
      return { not: readCondition(condition.get('not'), known, inWorld) };
    case undefined:
      return { flag: '' };
  }
}

const EFFECTS = kindsOf<Effect>()([
  'say',
  'goTo',
  'goBack',
  'wait',
  'pickUp',
  'give',
  'take',
  'gather',
  'set',
  'talk',
  'chat',
  'changeStat',
  'reachGoal',
  'addGoal',
  'move',
  'hide',
  'show',
  'zoom',
  'zoomOut',
]);

/** A list of effects, each checked by `check` too; one that hides the player shows them again. */
function readEffects(list: Field, known: Known, check?: (field: Field, effect: Effect) => void): Effect[] {
  const effects = list.list((field) => {
    const effect = readEffect(field, known);
    check?.(field, effect);
    return effect;
  });
  const hidden = effects.reduce((out, effect) => ('hide' in effect ? true : 'show' in effect ? false : out), false);
  if (hidden) list.problem('hides the player with no `show` after it: the player would be left out of the scene');
  const zoomed = effects.reduce((out, effect) => ('zoom' in effect ? true : 'zoomOut' in effect ? false : out), false);
  if (zoomed) list.problem('zooms in with no `zoomOut` after it: the camera would stay in');
  return effects;
}

function readEffect(effect: Field, known: Known): Effect {
  switch (kindOf(effect, EFFECTS)) {
    case 'say': {
      const by = effect.get('by').optional((field) => field.id('character', known.character));
      return { say: named(effect.get('say').text(), known), ...(by !== undefined && { by }) };
    }
    case 'goTo': {
      const at = effect.get('at').optional((field) => field.checked((f) => f.point()));
      return { goTo: effect.get('goTo').id('room', known.room), ...(at !== undefined && { at }) };
    }
    case 'goBack': {
      const goBack = effect.get('goBack');
      if (goBack.value !== true) goBack.problem('must be true');
      return { goBack: true };
    }
    case 'wait': {
      const ms = effect.get('wait');
      const wait = ms.number();
      if (typeof ms.value === 'number' && !(wait > 0)) ms.problem('must be more than 0');
      return { wait };
    }
    case 'pickUp':
      return { pickUp: effect.get('pickUp').id('item', known.item) };
    case 'give':
      return { give: effect.get('give').id('item', known.item) };
    case 'take':
      return { take: effect.get('take').id('item', known.item) };
    case 'gather':
      return { gather: effect.get('gather').text() };
    case 'set':
      return { set: effect.get('set').text(), to: effect.get('to').flagValue() };
    case 'chat':
      return { chat: effect.get('chat').id('character', known.character) };
    case 'talk':
      return { talk: effect.get('talk').id('character', known.character) };
    case 'changeStat':
      return { changeStat: effect.get('changeStat').id('stat', known.stat), by: effect.get('by').number() };
    case 'reachGoal':
      return { reachGoal: effect.get('reachGoal').id('goal', known.goal) };
    case 'addGoal':
      return { addGoal: effect.get('addGoal').id('goal', known.goal) };
    case 'move': {
      const who = effect.get('move');
      const move = who.text();
      if (typeof who.value === 'string' && !known.mover.has(move)) {
        who.problem('must be "player" or a hotspot that places a character or object');
      }
      const point = (field: Field): FloorPoint => {
        const at = field.checked((f) => f.point());
        if (at && move === 'player' && known.floor && !insidePolygon(at, known.floor)) {
          field.problem("is not on the room's floor");
        }
        return at ?? NOWHERE;
      };
      const to = point(effect.get('to'));
      const from = effect.get('from').optional(point);
      return { move, to, ...(from !== undefined && { from }) };
    }
    case 'hide': {
      if (effect.get('hide').value !== 'player') effect.get('hide').problem('must be "player"');
      return { hide: 'player' };
    }
    case 'show': {
      if (effect.get('show').value !== 'player') effect.get('show').problem('must be "player"');
      const at = effect.get('at').optional((field) => {
        const point = field.checked((f) => f.point());
        if (point && known.floor && !insidePolygon(point, known.floor)) field.problem("is not on the room's floor");
        return point ?? NOWHERE;
      });
      return { show: 'player', ...(at !== undefined && { at }) };
    }
    case 'zoom': {
      const zoom = effect.get('zoom');
      const id = zoom.text();
      // Outside a room's file (a character's onGoal), any room's hotspot may be the one.
      if (known.hotspot && id && !known.hotspot.has(id)) zoom.problem(`is not a hotspot of this room`);
      return { zoom: id as HotspotId };
    }
    case 'zoomOut': {
      const zoomOut = effect.get('zoomOut');
      if (zoomOut.value !== true) zoomOut.problem('must be true');
      return { zoomOut: true };
    }
    case undefined:
      return { say: '' };
  }
}

/**
 * Content text with `{protagonist}` for the protagonist's name: the game's own, or with none
 * given, Tune Story's (CLAUDE.md: that name lives only in protagonist.ts).
 */
const named = (text: string, known: Known): string => text.replaceAll('{protagonist}', known.protagonist);

/** A `goTo` leads to a room in the same world (worlds are entered from the switcher), onto its floor. */
function checkExits(field: Field, room: Room, rooms: Readonly<Record<string, Room>>, known: Known): void {
  for (const [i, { interactions }] of room.hotspots.entries()) {
    for (const [j, { effects }] of interactions.entries()) {
      for (const [k, effect] of effects.entries()) {
        if (!('goTo' in effect)) continue;
        const to = Object.hasOwn(rooms, effect.goTo) ? rooms[effect.goTo] : undefined;
        if (!to) continue;
        const at = field.get('hotspots').get(i).get('interactions').get(j).get('effects').get(k);
        if (known.world.has(room.world) && known.world.has(to.world) && to.world !== room.world) {
          at.get('goTo').problem('is a room in another world; worlds are entered from the switcher');
        }
        if (effect.at && isSimplePolygon(to.walkable) && !insidePolygon(effect.at, to.walkable)) {
          at.get('at').problem(`is not on the floor of "${effect.goTo}"`);
        }
      }
    }
  }
}

interface Ids {
  room: RoomId;
  item: ItemId;
  world: WorldId;
  character: CharacterId;
  object: ObjectId;
  act: ActId;
  goal: GoalId;
  stat: StatId;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isString = (value: unknown): value is string => typeof value === 'string';
const arrayAt = (value: unknown, i: number): unknown => (Array.isArray(value) ? value[i] : undefined);
const propertyOf = (value: unknown, key: string): unknown =>
  isObject(value) && Object.hasOwn(value, key) ? value[key] : undefined;

/**
 * A value in a content file and where it is. Each read reports what is wrong with the value
 * and returns a stand-in for it, so one pass finds every problem; content with any problem is
 * never returned.
 */
class Field {
  constructor(
    private readonly issues: ContentIssue[],
    readonly file: string,
    readonly path: string,
    readonly value: unknown,
  ) {}

  get present(): boolean {
    return this.value !== undefined;
  }

  get(key: string | number): Field {
    const value = typeof key === 'number' ? arrayAt(this.value, key) : propertyOf(this.value, key);
    const path = typeof key === 'number' ? `${this.path}[${key}]` : this.path ? `${this.path}.${key}` : key;
    return new Field(this.issues, this.file, path, value);
  }

  /** The elements, when the value is an array. */
  get elements(): Field[] {
    return Array.isArray(this.value) ? this.value.map((_, i) => this.get(i)) : [];
  }

  problem(message: string): void {
    this.issues.push({ file: this.file, field: this.path, message });
  }

  /** `read`'s result, or undefined when it found a problem. */
  checked<T>(read: (field: Field) => T): T | undefined {
    const before = this.issues.length;
    const value = read(this);
    return this.issues.length === before ? value : undefined;
  }

  /** `read`'s result, or undefined when the field is left out. */
  optional<T>(read: (field: Field) => T): T | undefined {
    return this.present ? read(this) : undefined;
  }

  string(): string {
    if (isString(this.value)) return this.value;
    this.wrong('a string');
    return '';
  }

  /** A string with something in it. */
  text(): string {
    const text = this.string();
    if (isString(this.value) && !/\S/.test(text)) this.problem('is empty');
    return text;
  }

  number(): number {
    if (typeof this.value === 'number' && Number.isFinite(this.value)) return this.value;
    this.wrong('a number');
    return 0;
  }

  point(): FloorPoint {
    if (!this.object()) return NOWHERE;
    return { x: this.get('x').number(), y: this.get('y').number() };
  }

  list<T>(read: (field: Field) => T): T[] {
    if (!Array.isArray(this.value)) {
      this.wrong('a list');
      return [];
    }
    return this.elements.map(read);
  }

  /** An object by id, e.g. items by item id. */
  record<T>(read: (field: Field) => T): Record<string, T> {
    if (!this.object() || !isObject(this.value)) return {};
    return Object.fromEntries(Object.keys(this.value).map((key) => [key, read(this.get(key))]));
  }

  /** The id of a room, item, world, character, object, act, goal or stat that is in the content. */
  id<K extends keyof Ids>(kind: K, known: ReadonlySet<string>): Ids[K] {
    const id = this.string();
    if (isString(this.value) && !known.has(id)) this.problem(`"${id}" is not a known ${kind}`);
    return id as Ids[K];
  }

  boolean(): boolean {
    if (typeof this.value === 'boolean') return this.value;
    this.wrong('true or false');
    return false;
  }

  flagValue(): FlagValue {
    const { value } = this;
    if (typeof value === 'boolean' || typeof value === 'string') return value;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    this.wrong('true, false, a number or a string');
    return false;
  }

  object(): boolean {
    if (isObject(this.value)) return true;
    this.wrong('an object');
    return false;
  }

  private wrong(expected: string): void {
    this.problem(this.present ? `must be ${expected}` : 'is missing');
  }
}
