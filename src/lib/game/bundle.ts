import { entityNames, withName } from "@/lib/game/hotspot-names";
import { DANCES, isDirectorPersonality, isPatrolPool, isPatrolStop, isSeatedClip, patrolPointsOf, type Conversation, type GameObjectEntry, type GameSettings, type Model, type Room } from "@/schemas/game-objects";
import { roomUnits } from "@/lib/game/floor";
import { goalTree } from "@/lib/game/goal-tree";

/**
 * The files of a game's Punland bundle (openspec/specs/game-export), the files the engine loads a
 * game from (alexsiri7/punland docs/ARCHITECTURE.md, "Bundles"): manifest.json, content/*.json and
 * content/rooms/<room>.json, assets/models.json and the character sheets the export adds. Built
 * whatever the linter says, so the linter can run the engine's own validator over them.
 */

/** The schema version the bundle follows. Version 1 gives a character one improvised conversation with one outcome. */
export const SCHEMA_VERSION = 1;

/** Whether any object uses an effect or a condition keyed `key`. */
function usesRule(entries: GameObjectEntry[], key: string): boolean {
    const has = (value: unknown): boolean =>
        Array.isArray(value) ? value.some(has) : typeof value === "object" && value !== null && Object.entries(value).some(([k, v]) => k === key || has(v));
    return entries.some((e) => has(e.object));
}

/** Whether a rule has the `sleep` effect (`{ sleep: true }`, Punland schema 1.72); `weeks.day.sleep` is a place, not this. */
function usesSleepEffect(entries: GameObjectEntry[]): boolean {
    const has = (value: unknown): boolean =>
        Array.isArray(value) ? value.some(has) : typeof value === "object" && value !== null && ((value as { sleep?: unknown }).sleep === true || Object.values(value).some(has));
    return entries.some((e) => has(e.object));
}

/** Whether a rule sits or stands a character (`{ sit, by }` or `{ stand: true, by }`, Punland schema 1.76). */
function usesCharacterSitting(entries: GameObjectEntry[]): boolean {
    const has = (value: unknown): boolean =>
        Array.isArray(value)
            ? value.some(has)
            : typeof value === "object" &&
              value !== null &&
              ((("sit" in value && typeof (value as { sit?: unknown }).sit === "string") || (value as { stand?: unknown }).stand === true) &&
              typeof (value as { by?: unknown }).by === "string"
                  ? true
                  : Object.values(value).some(has));
    return entries.some((e) => has(e.object));
}

/** Whether a rule puts a question to the player (`{ prompt, options }`, Punland schema 1.73). */
function usesPrompt(entries: GameObjectEntry[]): boolean {
    const has = (value: unknown): boolean =>
        Array.isArray(value)
            ? value.some(has)
            : typeof value === "object" &&
              value !== null &&
              ((typeof (value as { prompt?: unknown }).prompt === "string" && Array.isArray((value as { options?: unknown }).options)) || Object.values(value).some(has));
    return entries.some((e) => has(e.object));
}

/** Whether a `connect` string board is judged once all its strings are tied (`check: "end"`, Punland schema 1.69). */
function usesBoardCheckedAtEnd(entries: GameObjectEntry[]): boolean {
    const has = (value: unknown): boolean =>
        Array.isArray(value)
            ? value.some(has)
            : typeof value === "object" && value !== null && (("connect" in value && "check" in value) || Object.values(value).some(has));
    return entries.some((e) => has(e.object));
}

/** Whether a patch bay has a hook-up chart or coloured leads (Punland schema 1.79). */
function usesCableChart(entries: GameObjectEntry[]): boolean {
    const has = (value: unknown): boolean =>
        Array.isArray(value)
            ? value.some(has)
            : typeof value === "object" &&
              value !== null &&
              (("connect" in value && ("chart" in value || (Array.isArray(value.connect) && value.connect.some((p: unknown) => typeof p === "object" && p !== null && "cable" in p)))) ||
                  Object.values(value).some(has));
    return entries.some((e) => has(e.object));
}

/** Whether a `connect` board is a patch bay of leads and sockets, or says the player's lines (Punland schema 1.78). */
function usesPatchBay(entries: GameObjectEntry[]): boolean {
    const has = (value: unknown): boolean =>
        Array.isArray(value)
            ? value.some(has)
            : typeof value === "object" &&
              value !== null &&
              (("connect" in value && ("look" in value || "onWrong" in value || "onRight" in value)) || Object.values(value).some(has));
    return entries.some((e) => has(e.object));
}

/** Whether a deduction board's pin may be missing (Punland schema 1.95): `when`, `missing` or `hunt`. */
function usesMissingPhotos(entries: GameObjectEntry[]): boolean {
    const has = (value: unknown): boolean =>
        Array.isArray(value)
            ? value.some(has)
            : typeof value === "object" &&
              value !== null &&
              (("connect" in value &&
                  Array.isArray(value.connect) &&
                  value.connect.some((pin: unknown) => typeof pin === "object" && pin !== null && ("when" in pin || "missing" in pin || "hunt" in pin))) ||
                  Object.values(value).some(has));
    return entries.some((e) => has(e.object));
}

/** Whether a `connect` board's pin says a line as it is picked up (Punland schema 1.80). */
function usesPinSays(entries: GameObjectEntry[]): boolean {
    const has = (value: unknown): boolean =>
        Array.isArray(value)
            ? value.some(has)
            : typeof value === "object" &&
              value !== null &&
              (("connect" in value && Array.isArray(value.connect) && value.connect.some((pin: unknown) => typeof pin === "object" && pin !== null && "says" in pin)) ||
                  Object.values(value).some(has));
    return entries.some((e) => has(e.object));
}

/** Whether a `sing` is sung along by a character, or is a chorus (Punland schema 1.92). */
function usesSingAlong(entries: GameObjectEntry[]): boolean {
    const has = (value: unknown): boolean =>
        Array.isArray(value)
            ? value.some(has)
            : typeof value === "object" && value !== null && (("sing" in value && ("along" in value || "chorus" in value)) || Object.values(value).some(has));
    return entries.some((e) => has(e.object));
}

/** Whether anyone dances, as a pose or a `perform`, or a room is lit for a party (Punland schema 1.100). */
function usesDancing(entries: GameObjectEntry[]): boolean {
    const dance = (value: unknown) => (DANCES as readonly unknown[]).includes(value);
    const has = (value: unknown): boolean =>
        Array.isArray(value)
            ? value.some(has)
            : typeof value === "object" && value !== null && (("pose" in value && dance(value.pose)) || ("perform" in value && dance(value.perform)) || Object.values(value).some(has));
    return entries.some((e) => has(e.object) || (e.kind === "room" && e.object.lighting === "party"));
}

/** Whether a `sing` is a duet with a character (Punland schema 1.82). */
function usesDuet(entries: GameObjectEntry[]): boolean {
    const has = (value: unknown): boolean =>
        Array.isArray(value)
            ? value.some(has)
            : typeof value === "object" && value !== null && (("sing" in value && "with" in value) || Object.values(value).some(has));
    return entries.some((e) => has(e.object));
}

/** Whether a `converse` lets only the character end the conversation (Punland schema 1.84). */
function usesConverseStay(entries: GameObjectEntry[]): boolean {
    const has = (value: unknown): boolean =>
        Array.isArray(value)
            ? value.some(has)
            : typeof value === "object" && value !== null && (("converse" in value && "stay" in value) || Object.values(value).some(has));
    return entries.some((e) => has(e.object));
}

/** Whether the protagonist says a line `to` a character (Punland schema 1.89). */
function usesSayTo(entries: GameObjectEntry[]): boolean {
    const has = (value: unknown): boolean =>
        Array.isArray(value)
            ? value.some(has)
            : typeof value === "object" && value !== null && (("say" in value && "to" in value) || Object.values(value).some(has));
    return entries.some((e) => has(e.object));
}

/** Whether a `move` runs a character, not the player (Punland schema 1.86). */
function usesCharacterRun(entries: GameObjectEntry[]): boolean {
    const has = (value: unknown): boolean =>
        Array.isArray(value)
            ? value.some(has)
            : typeof value === "object" &&
              value !== null &&
              (("move" in value && "run" in value && value.move !== "player") || Object.values(value).some(has));
    return entries.some((e) => has(e.object));
}

/** Whether a deduction board's card says a line as a right pair is tied (Punland schema 1.81). */
function usesCardSays(entries: GameObjectEntry[]): boolean {
    const has = (value: unknown): boolean =>
        Array.isArray(value)
            ? value.some(has)
            : typeof value === "object" &&
              value !== null &&
              (("connect" in value && "cards" in value && Array.isArray(value.cards) && value.cards.some((card: unknown) => typeof card === "object" && card !== null && "says" in card)) ||
                  Object.values(value).some(has));
    return entries.some((e) => has(e.object));
}

/** Whether a `connect` board is a deduction board, photos strung to conclusion cards (Punland schema 1.74). */
function usesDeductionBoard(entries: GameObjectEntry[]): boolean {
    const has = (value: unknown): boolean =>
        Array.isArray(value)
            ? value.some(has)
            : typeof value === "object" && value !== null && (("connect" in value && "cards" in value) || Object.values(value).some(has));
    return entries.some((e) => has(e.object));
}

/** Whether a hotspot shows an object's state (`target.state`, Punland schema 1.70), as a glass left on a table does. */
function usesObjectHotspotState(entries: GameObjectEntry[]): boolean {
    return entries.some((e) => e.kind === "room" && e.object.hotspots.some((h) => "entity" in h.target && h.target.state !== undefined));
}

/** Whether a hotspot stands an object (not a character) on a scene place (Punland schema 1.70). */
function usesObjectOnPlace(entries: GameObjectEntry[]): boolean {
    const objects = new Set(entries.filter((e) => e.kind === "object").map((e) => e.object.id));
    return entries.some((e) => e.kind === "room" && e.object.hotspots.some((h) => "entity" in h.target && h.target.place !== undefined && objects.has(h.target.entity)));
}

/** Whether the game has a band: instruments, what characters play, or a rule that joins, leaves or reads the band. */
const usesBand = (entries: GameObjectEntry[]) =>
    entries.some((e) => e.kind === "instrument" || (e.kind === "character" && e.object.plays !== undefined)) ||
    ["join", "leave", "inBand", "bandHas", "bandSize"].some((key) => usesRule(entries, key));

/** Whether an act's goals are more than a flat list: nested, or marked hidden. */
const usesGoalTree = (entries: GameObjectEntry[]) =>
    entries.some((e) => e.kind === "act" && e.object.goals.some((goal) => goal.goals !== undefined || goal.hidden !== undefined));

/**
 * The bundle's minor version: the oldest engine schema that plays everything the game uses.
 * Minor 1 adds `move`, minor 2 `hide` and `show`, minor 3 nested and hidden goals, `addGoal` and
 * `shown`, minor 4 `zoom` and `zoomOut`, minor 5 `chat`, minor 6 rooms in metres and a camera that
 * follows the player (Punland #233), minor 7 `hold` and `putAway`, minor 8 characters' objectives,
 * improv briefs and triggers, minor 9 `compose` and `sing`, a song from the dream, minor 10
 * `dollyZoom` and `expression`, minor 11 characters' rounds, minor 12 a character's pose, minor 13
 * a goal's `onReach`, minor 14 `announce` (a call-out on a button), minor 15 conversations played
 * from their own files (`converse`, lines, choices, actions and branches), minor 16 the player's
 * questions and characters' knowledge (content/knowledge.json, `knows`, `ask`, `learn`, `known`),
 * minor 17 conversations played in the room or as a cutscene (`play`), minor 18 townsfolk who come
 * and go (`visit`), minor 19 stats the player never sees (`hidden`), minor 20 a stat that is the sum of others (`sumOf`), minor 21 a stat
 * compared with another (`atLeast: { stat, plus? }`), minor 22 which stat is highest (`highest`, `among`), minor 23
 * fading the screen out and in (`fade`), minor 24 rankings (content/rankings.json and `rank`),
 * minor 25 watches (content/watches.json, a character's `stays` and `onQuit`), minor 26 ranking boards (a hotspot's
 * `board` and `size`, `showRanking`), minor 27 the band roster (content/instruments.json, a character's `plays`,
 * `join`, `leave`, `inBand`, `bandHas`, `bandSize`), minor 28 sound (a room's `music` and
 * `ambience`, `sound` and `music`), minor 29 patrol stops (a point of a character's rounds with
 * its own `clip`, `hold` or `putAway`), minor 30 an act's starting conditions (`startWith`), minor 31
 * askable goals (a goal's `ask`, knowledge answering a goal), minor 32 facing (a placement's `faces`,
 * the `face` effect), minor 33 an item's model (`model`), minor 34 an act's start room (`start`) and a
 * `compose` spot's `pose` (Punland #476, which came with no minor of its own),
 * minor 35 what plays when an act begins (an act's `onStart`), and goals of finished acts that still count
 * (a `goal` or `shown` condition naming a goal of an act that leads on), minor 36 wearing an
 * item (`wear`, `takeOff`, `wearing`), minor 37 the pose `play` and an instrument's `clip`, minor 38
 * clips from content (`gesture` and `perform`, the poses `lean` and the stage loops, a patrol's
 * gestures and `lean`, a stop's `faces`), minor 39 seats (a placement's or stop's `seat`, `sit`,
 * `stand`, the verb `sit`), minor 40 doors (a hotspot's `door`, `via`, `enter`, `exit`), minor 41 an
 * interaction's `clip`, minor 42 a line's or a `say`'s `gesture` and `mood`, minor 43 the `talked`
 * and `any` conditions, minor 44 game-wide `says` lines (content/says.json), minor 45 props on
 * places and prop states (a room's `props`, a patrol stop's `putDown`, `pickUp` and `propState`,
 * and the `propState` effect), minor 46 gate awareness (`notYet` on character triggers), minor 47
 * character deals (`deals` in
 * `content/characters.json`, `choose: { from: "plays" }` with `$choice`, `repeat`), minor 48
 * memories and scored songs (`Knowledge.memory`, `compose` with `memories: true`, `quality`,
 * `needMore`, and the `write` verb), minor 49 the story-step clock, weeks and week director
 * (`ago` and `week` conditions, `closeWeek` effect, `content/weeks.json`, and character
 * `personality` objects), minor 50 band name and songs written (`bandNamed` and `songs`
 * conditions, `nameBand` effect, `compose.onWritten`, conditional room `hints`, and `{band}`
 * text substitution), minor 51 days in a week (`weeks.unit`, `weeks.day`, `startDay` and
 * `endDay` effects, `day`, `showNight` and `dayOver` conditions, and `ago` with `of: "day"`),
 * minor 53 act-aware character sheets (`situation`, conditional/multi-part
 * `knows`/`mustNotReveal`, and act-scoped common knowledge `acts`), minor 54 computed stat
 * amounts (`changeStat.by` as `{ stat, times?, plus?, max? }`), `highest.tie` (`"first"` |
 * `"recent"`), and ranking score-row display names (`ScoreRow.name`), minor 55 hint ladders
 * (`Goal.hints`, `Deal.hints`, and `Character.givesHints: true`), minor 56 living places round 2
 * (`Room.props` `presentWhen`, seated `eat`/`drink`/`chat`/`laugh` clips on placements and patrol
 * stops, and `state` on `hold` effects and patrol stops), minor 58 knowledge spread around town
 * (`Knowledge.spread`), minor 59 table and bar service (`serves`, `orders`, `place`, `consumeMs`),
 * minor 60 errands, queues and groups (`Patrol.once`, `{ pick, from }` stop pools, `heldState`,
 * `pauseMs`, `queue`, `counterpart`, `seats`, `Room.seatGroups`, and `visit.with`), minor 61
 * the town clock and daily routines (`content/routines.json`), and minor 62 the `caption` (a
 * title card) and `enterWorld` effects, and minor 63 the `lie` effect, a `move`'s `run` and a
 * world's `press` reactions, and minor 64 an act's look over the view (`filter`), and minor 65
 * a character's `stranger` description, what the player calls it until they hear its name, and
 * minor 66 the `connect` string board, and minor 67 a hotspot's `names`, what it goes by as the
 * player learns more, and minor 68 facts: knowledge that answers nothing, and `mentions`, and
 * minor 69 a string board judged at the end (`connect` with `check: "end"`), and minor 71 an
 * object hotspot standing on a scene place showing a state (`target.place` and `target.state`), minor 70 being the `named` condition,
 * and minor 72 the eve before show night (`weeks.day.eve`) and the `sleep` effect that ends it,
 * and minor 73 a question put to the player (`prompt`, with its `options`),
 * and minor 74 a deduction board (`connect` with `cards` and `story`),
 * and minor 75 a character that keeps the room's view in chats (`closeUp: false`),
 * and minor 76 a character that sits down on a seat and stands up (`sit`/`stand` with `by`),
 * and minor 77 the camera pulled back to a scene camera (`pullBack`),
 * and minor 78 a patch bay (`connect` with `look: "cables"`, `shuffle`, `{socket:}`) and a board's `onWrong`/`onRight` lines,
 * and minor 79 a patch bay's coloured leads (`cable`) and hook-up chart (`chart`), and one judged once every lead is in.
 * and minor 80 a pin's `says`, said by the board's teller as the player picks the photo up.
 * and minor 81 a deduction card's `says`, said by the board's teller as a right pair is tied.
 * and minor 82 a `sing` with `with`: a duet, the protagonist and a character a line each.
 * and minor 83 a room's `lighting`, the mood its scene is lit in (street, pub, bright-interior, noir, dream, screen).
 * and minor 84 a `converse` effect's `stay`: the character ends the conversation, not the player.
 * and minor 85 a stat's `notice`: the townsfolk turn to look at the player only as that stat (his fame) climbs.
 * and minor 86 a `move`'s `run` for a character too: it runs there, as the player does.
 * and minor 87 a character's `pronouns` (he, she or they), told to the chats that mention them.
 * and minor 88 a goal's `description`: what it is about, shown in the goals panel on hover or a click.
 * and minor 89 a `say`'s `to`: the character the protagonist says it to, so a talk with them begins with it.
 * and minor 90 a character trigger's `ask`: the player's offline offer prompt shown in the dialogue panel when the AI is unavailable.
 * and minor 91 the `closeChat` effect: the chat closes mid-cutscene and the rest plays in the room.
 * and minor 92 a `sing`'s `along` and `chorus`: the crowd sings along, and sings the last verse back.
 * and minor 93 a stat's `plusCarried`: what each carried item adds to it, e.g. the player's weight on a scale.
 * and minor 94 `content/chats.json`: the characters' written chats (Character AI "Offline").
 * and minor 95 a deduction board pin's `when`, `missing` and `hunt`: a photo not found yet is an empty slot that adds its hunt goal.
 * and minor 96 `weeks.day.sleep`'s `lie`: the seat slept on, so each morning starts with the player lying there and getting up.
 * and minor 97 a character hotspot's `wears`: the `worn_<item>` nodes it has on, each while its conditions hold.
 * and minor 98 an item's `photo`: the item is an instant photo of that picture, shown as a print as it goes into the bag.
 * and minor 99 `content/presets.json`: the dev site's playtest presets, ready-made games to start from.
 * and minor 100 the dances (`dance`, `disco`, `twist`) as a pose or a `perform`, and a room's `lighting` of `party`.
 * and minor 101 a written chat topic's `ends`: its reply closes the conversation.
 * and minor 102 a room's `calls`: voices calling now and then from one of its hotspots.
 * and minor 103 a written chat topic's `when`: it is only offered while its conditions hold, and its `gives`: what the player gets with the reply.
 * and minor 104 a room's `chatter`: what its characters say to each other, for the player to overhear.
 * and minor 105 a `ran` condition, for watches: the player has just run across that room.
 * and minor 106 the `snap` effect: a photo of everyone in the room, shown as an instant print.
 * and minor 107 the `smoke` effect: a cloud hides hotspots of the room while they change, then clears.
 * and minor 108 a room's `creeps`: a character creeping up behind the one the player talks to.
 * and minor 109 a memory's `topic`, `feeling` and `listener`, and a knowledge item's `aspect`: knowing it shows that aspect in the dream.
 * and minor 110 the `recruitCard` effect: a musician's card, with what they play and want, and a Recruit button.
 * and minor 111 what a conversation several characters talk in is called (`title`).
 * and minor 112 a room's `follows`: a character walking along with the player, a few steps behind.
 * and minor 113 the `lookout` effect: Baa-nksy's 3D map-view lookout minigame.
 */
function schemaMinor(entries: GameObjectEntry[], files: BundleFile[] = []): number {
    if (usesRule(entries, "lookout")) return 113;
    if (entries.some((e) => e.kind === "room" && (e.object.follows?.length ?? 0) > 0)) return 112;
    if (files.some((f) => f.path.startsWith(`${CONVERSATIONS}/`) && JSON.parse(f.content).title !== undefined)) return 111;
    if (usesRule(entries, "recruitCard")) return 110;
    if (entries.some((e) => e.kind === "knowledge" && (e.object.aspect !== undefined || e.object.memory?.topic !== undefined))) return 109;
    if (entries.some((e) => e.kind === "room" && (e.object.creeps?.length ?? 0) > 0)) return 108;
    if (usesRule(entries, "smoke")) return 107;
    if (usesRule(entries, "snap")) return 106;
    if (entries.some((e) => e.kind === "watch") && usesRule(entries, "ran")) return 105;
    if (entries.some((e) => e.kind === "room" && (e.object.chatter?.length ?? 0) > 0)) return 104;
    if (entries.some((e) => e.kind === "character" && e.object.chats?.some((stage) => stage.topics.some((t) => t.when || t.gives)))) return 103;
    if (entries.some((e) => e.kind === "room" && (e.object.calls?.length ?? 0) > 0)) return 102;
    if (entries.some((e) => e.kind === "character" && e.object.chats?.some((stage) => stage.topics.some((t) => t.ends)))) return 101;
    if (usesDancing(entries)) return 100;
    if (entries.some((e) => e.kind === "preset")) return 99;
    if (entries.some((e) => e.kind === "item" && e.object.photo !== undefined)) return 98;
    if (entries.some((e) => e.kind === "room" && e.object.hotspots.some((h) => "entity" in h.target && h.target.wears !== undefined))) return 97;
    if (entries.some((e) => e.kind === "weeks" && e.object.day?.sleep?.lie !== undefined)) return 96;
    if (usesMissingPhotos(entries)) return 95;
    if (entries.some((e) => e.kind === "character" && e.object.chats !== undefined)) return 94;
    if (entries.some((e) => e.kind === "stat" && e.object.plusCarried !== undefined)) return 93;
    if (usesSingAlong(entries)) return 92;
    if (usesRule(entries, "closeChat")) return 91;
    if (usesTriggerAsk(entries)) return 90;
    if (usesSayTo(entries)) return 89;
    if (entries.some((e) => e.kind === "act" && goalTree(e.object.goals).some(({ goal }) => goal.description !== undefined))) return 88;
    if (entries.some((e) => e.kind === "character" && e.object.pronouns !== undefined)) return 87;
    if (usesCharacterRun(entries)) return 86;
    if (entries.some((e) => e.kind === "stat" && e.object.notice !== undefined)) return 85;
    if (usesConverseStay(entries)) return 84;
    if (entries.some((e) => e.kind === "room" && e.object.lighting !== undefined)) return 83;
    if (usesDuet(entries)) return 82;
    if (usesCardSays(entries)) return 81;
    if (usesPinSays(entries)) return 80;
    if (usesCableChart(entries)) return 79;
    if (usesPatchBay(entries)) return 78;
    if (usesRule(entries, "pullBack")) return 77;
    if (usesCharacterSitting(entries)) return 76;
    if (entries.some((e) => e.kind === "character" && e.object.closeUp === false)) return 75;
    if (usesDeductionBoard(entries)) return 74;
    if (usesPrompt(entries)) return 73;
    if (entries.some((e) => e.kind === "weeks" && e.object.day?.eve !== undefined) || usesSleepEffect(entries)) return 72;
    if (usesObjectHotspotState(entries) || usesObjectOnPlace(entries)) return 71;
    if (usesRule(entries, "named")) return 70;
    if (usesBoardCheckedAtEnd(entries)) return 69;
    if (entries.some((e) => e.kind === "knowledge" && (e.object.mentions !== undefined || (e.object.memory === undefined && (e.object.answers ?? []).length === 0)))) return 68;
    if (entries.some((e) => e.kind === "room" && e.object.hotspots.some((h) => h.names !== undefined))) return 67;
    if (usesRule(entries, "connect")) return 66;
    if (entries.some((e) => e.kind === "character" && e.object.stranger !== undefined)) return 65;
    if (entries.some((e) => e.kind === "act" && e.object.filter !== undefined)) return 64;
    if (usesRule(entries, "lie") || usesRule(entries, "run") || entries.some((e) => e.kind === "world" && e.object.press !== undefined)) return 63;
    if (usesRule(entries, "caption") || usesRule(entries, "enterWorld")) return 62;
    if (entries.some((e) => e.kind === "routine")) return 61;
    if (usesErrandsQueuesGroups(entries)) return 60;
    if (usesTableService(entries)) return 59;
    if (usesSpreadKnowledge(entries)) return 58;
    if (usesLivingPlaces2(entries)) return 56;
    if (usesHintLadders(entries)) return 55;
    if (usesComputedStatAmount(entries) || usesHighestTie(entries) || usesRankingRowName(entries)) return 54;
    if (usesStructuredSheet(entries) || usesCommonActs(entries)) return 53;
    if (usesDaysInWeek(entries)) return 51;
    if (usesBandNameAndSongs(entries)) return 50;
    if (usesWeeks(entries)) return 49;
    if (usesMemoriesAndSongs(entries)) return 48;
    if (usesDeals(entries)) return 47;
    if (usesNotYet(entries)) return 46;
    if (usesPropsOnPlaces(entries)) return 45;
    if (usesSays(entries)) return 44;
    if (usesRule(entries, "talked") || usesRule(entries, "any")) return 43;
    if (usesBodyLanguage(entries)) return 42;
    if (entries.some((e) => e.kind === "room" && e.object.hotspots.some((h) => h.interactions.some((i) => i.clip !== undefined)))) return 41;
    if (["door", "via", "enter", "exit"].some((key) => usesRule(entries, key))) return 40;
    if (["seat", "sit", "stand"].some((key) => usesRule(entries, key)) || entries.some((e) => e.kind === "room" && e.object.hotspots.some((h) => h.interactions.some((i) => i.verb === "sit")))) return 39;
    const spotPoses = composeSpotPoses(entries);
    if (usesClipsFromContent(entries) || spotPoses.some((pose) => pose !== "sit" && pose !== "play")) return 38;
    if (spotPoses.includes("play") || entries.some((e) => (e.kind === "instrument" && e.object.clip !== undefined) || (e.kind === "room" && placements(e.object).some((t) => t.pose === "play")))) return 37;
    if (usesRule(entries, "wear") || usesRule(entries, "takeOff") || usesRule(entries, "wearing")) return 36;
    if (entries.some((e) => e.kind === "act" && e.object.onStart !== undefined) || readsPastGoals(entries)) return 35;
    if (spotPoses.length > 0 || entries.some((e) => e.kind === "act" && e.object.start !== undefined)) return 34;
    if (entries.some((e) => e.kind === "item" && e.object.model !== undefined)) return 33;
    if (usesFacing(entries)) return 32;
    if (usesAskableGoals(entries)) return 31;
    if (entries.some((e) => e.kind === "act" && e.object.startWith !== undefined)) return 30;
    if (usesPatrolStops(entries)) return 29;
    if (usesRule(entries, "sound") || usesRule(entries, "music") || entries.some((e) => e.kind === "room" && (e.object.music !== undefined || e.object.ambience !== undefined))) return 28;
    if (usesBand(entries)) return 27;
    if (usesRule(entries, "showRanking") || entries.some((e) => e.kind === "room" && e.object.hotspots.some((h) => h.board !== undefined))) return 26;
    if (entries.some((e) => e.kind === "watch" || (e.kind === "character" && (e.object.stays !== undefined || e.object.onQuit !== undefined)))) return 25;
    if (entries.some((e) => e.kind === "ranking") || usesRule(entries, "rank")) return 24;
    if (usesRule(entries, "fade")) return 23;
    if (usesRule(entries, "highest")) return 22;
    if (usesStatComparison(entries)) return 21;
    if (entries.some((e) => e.kind === "stat" && e.object.sumOf !== undefined)) return 20;
    if (entries.some((e) => e.kind === "stat" && e.object.hidden !== undefined)) return 19;
    if (usesVisit(entries)) return 18;
    if (usesRule(entries, "play")) return 17;
    if (usesKnowledge(entries)) return 16;
    if (files.some((f) => f.path.startsWith(`${CONTENT}/conversations/`)) || usesRule(entries, "converse")) return 15;
    if (usesRule(entries, "announce")) return 14;
    if (usesOnReach(entries)) return 13;
    if (usesPose(entries)) return 12;
    if (usesPatrol(entries)) return 11;
    if (usesRule(entries, "dollyZoom") || usesRule(entries, "expression")) return 10;
    if (usesRule(entries, "compose") || usesRule(entries, "sing")) return 9;
    if (usesCharacterImprov(entries)) return 8;
    if (usesRule(entries, "hold") || usesRule(entries, "putAway")) return 7;
    if (usesMetres(entries)) return 6;
    if (usesRule(entries, "chat")) return 5;
    if (usesRule(entries, "zoom") || usesRule(entries, "zoomOut")) return 4;
    if (usesGoalTree(entries) || usesRule(entries, "addGoal") || usesRule(entries, "shown")) return 3;
    if (usesRule(entries, "hide") || usesRule(entries, "show")) return 2;
    return usesRule(entries, "move") ? 1 : 0;
}

/** Whether the game has questions or knowledge, or names them (Punland schema 1.16). */
const usesKnowledge = (entries: GameObjectEntry[]) =>
    entries.some(
        (e) => e.kind === "question" || e.kind === "knowledge" || (e.kind === "character" && (e.object.knows !== undefined || e.object.doesNotKnow !== undefined)),
    ) ||
    usesRule(entries, "ask") ||
    usesRule(entries, "learn") ||
    usesRule(entries, "known");

/** Whether a condition compares a stat with another stat (Punland schema 1.21). */
const usesStatComparison = (entries: GameObjectEntry[]) => {
    const has = (value: unknown): boolean =>
        Array.isArray(value)
            ? value.some(has)
            : typeof value === "object" && value !== null && (("stat" in value && typeof (value as { atLeast?: unknown }).atLeast === "object") || Object.values(value).some(has));
    return entries.some((e) => has(e.object));
};

/**
 * Whether a goal or shown condition names a goal of an act that leads on, so it may be read once
 * that act is over: only from schema 1.35 do the goals of finished acts still count (Punland #479).
 */
function readsPastGoals(entries: GameObjectEntry[]): boolean {
    const past = new Set(entries.flatMap((e) => (e.kind === "act" && (e.object.next ?? []).length > 0 ? goalTree(e.object.goals).map(({ goal }) => goal.id) : [])));
    if (past.size === 0) return false;
    const reads = (value: unknown): boolean => {
        if (Array.isArray(value)) return value.some(reads);
        if (typeof value !== "object" || value === null) return false;
        const keys = Object.keys(value);
        const condition = value as { goal?: unknown; shown?: unknown };
        if (keys.length === 1 && (past.has(condition.goal as string) || past.has(condition.shown as string))) return true;
        return Object.values(value).some(reads);
    };
    return entries.some((e) => reads(e.object));
}

/** Whether a goal says what reaching it does (Punland's goal `onReach`, schema 1.13). */
const usesOnReach = (entries: GameObjectEntry[]) =>
    entries.some((e) => e.kind === "act" && goalTree(e.object.goals).some(({ goal }) => goal.onReach !== undefined));

/** Whether a room places a character in a pose, such as sitting (Punland's `pose`, schema 1.12). */
const usesPose = (entries: GameObjectEntry[]) =>
    entries.some((e) => e.kind === "room" && e.object.hotspots.some((h) => "entity" in h.target && h.target.pose !== undefined));

/** Whether a character faces a point when idle, or a cutscene turns one (Punland #452, schema 1.32). */
const usesFacing = (entries: GameObjectEntry[]) =>
    usesRule(entries, "face") || entries.some((e) => e.kind === "room" && e.object.hotspots.some((h) => "entity" in h.target && h.target.faces !== undefined));

/** The poses of every `compose` effect's spots (Punland's ComposeSpot: `sit` from schema 1.34). */
function composeSpotPoses(entries: GameObjectEntry[]): string[] {
    const poses: string[] = [];
    const walk = (value: unknown): void => {
        if (Array.isArray(value)) return value.forEach(walk);
        if (typeof value !== "object" || value === null) return;
        const effect = value as { compose?: unknown; spots?: unknown };
        if (typeof effect.compose === "number" && Array.isArray(effect.spots)) {
            for (const spot of effect.spots as { pose?: unknown }[]) if (typeof spot?.pose === "string") poses.push(spot.pose);
        }
        Object.values(value).forEach(walk);
    };
    entries.forEach((e) => walk(e.object));
    return poses;
}

/** The character and object placements of a room's hotspots. */
const placements = (room: Room) => room.hotspots.flatMap((h) => ("entity" in h.target ? [h.target] : []));

/** Whether any `ago` condition measures time in `"day"` (Punland #605, schema 1.51). */
function usesAgoOfDay(entries: GameObjectEntry[]): boolean {
    const has = (value: unknown): boolean => {
        if (Array.isArray(value)) return value.some(has);
        if (typeof value !== "object" || value === null) return false;
        const cond = value as { ago?: unknown; of?: unknown };
        if (cond.ago !== undefined && cond.of === "day") return true;
        return Object.values(value).some(has);
    };
    return entries.some((e) => has(e.object));
}

/** Whether the game uses days-in-a-week features: `weeks.unit`, `weeks.day`, `startDay`/`endDay`, `day`/`showNight`/`dayOver`, or `ago` with `of: "day"` (Punland #605, schema 1.51). */
function usesDaysInWeek(entries: GameObjectEntry[]): boolean {
    return (
        entries.some((e) => e.kind === "weeks" && (e.object.unit !== undefined || e.object.day !== undefined)) ||
        usesRule(entries, "startDay") ||
        usesRule(entries, "endDay") ||
        usesSleepEffect(entries) ||
        usesRule(entries, "day") ||
        usesRule(entries, "showNight") ||
        usesRule(entries, "dayOver") ||
        usesAgoOfDay(entries)
    );
}

/** Whether any `compose` effect has `onWritten` effects (Punland #603, schema 1.50). */
function usesComposeOnWritten(entries: GameObjectEntry[]): boolean {
    const has = (value: unknown): boolean => {
        if (Array.isArray(value)) return value.some(has);
        if (typeof value !== "object" || value === null) return false;
        const eff = value as { compose?: unknown; onWritten?: unknown };
        if (typeof eff.compose === "number" && eff.onWritten !== undefined) return true;
        return Object.values(value).some(has);
    };
    return entries.some((e) => has(e.object));
}

/** Whether any authored text uses `{band}` substitution (Punland #603, schema 1.50). */
function usesBandPlaceholder(entries: GameObjectEntry[]): boolean {
    const has = (value: unknown): boolean =>
        typeof value === "string"
            ? value.includes("{band}")
            : Array.isArray(value)
              ? value.some(has)
              : typeof value === "object" && value !== null && Object.values(value).some(has);
    return entries.some((e) => has(e.object));
}

/** Whether the game uses band-name, songs-written, compose.onWritten, room hints or `{band}` (Punland #603, schema 1.50). */
function usesBandNameAndSongs(entries: GameObjectEntry[]): boolean {
    return (
        usesRule(entries, "bandNamed") ||
        usesRule(entries, "songs") ||
        usesRule(entries, "nameBand") ||
        usesComposeOnWritten(entries) ||
        entries.some((e) => e.kind === "room" && (e.object.hints?.length ?? 0) > 0) ||
        usesBandPlaceholder(entries)
    );
}

/** Whether the game uses clock/weeks/week-director features (Punland #593, schema 1.49). */
function usesWeeks(entries: GameObjectEntry[]): boolean {
    return (
        entries.some((e) => e.kind === "weeks" || (e.kind === "character" && isDirectorPersonality(e.object.personality))) ||
        usesRule(entries, "ago") ||
        usesRule(entries, "week") ||
        usesRule(entries, "closeWeek")
    );
}

/** Whether any `compose` effect uses `memories: true` (Punland #595, schema 1.48). */
function usesMemoriesCompose(entries: GameObjectEntry[]): boolean {
    const has = (value: unknown): boolean => {
        if (Array.isArray(value)) return value.some(has);
        if (typeof value !== "object" || value === null) return false;
        const eff = value as { compose?: unknown; memories?: unknown };
        if (typeof eff.compose === "number" && eff.memories === true) return true;
        return Object.values(value).some(has);
    };
    return entries.some((e) => has(e.object));
}

/** Whether the game uses memories, memories-based compose, or the `write` verb (Punland #595, schema 1.48). */
function usesMemoriesAndSongs(entries: GameObjectEntry[]): boolean {
    return (
        entries.some((e) => e.kind === "knowledge" && e.object.memory !== undefined) ||
        usesMemoriesCompose(entries) ||
        entries.some((e) => e.kind === "room" && e.object.hotspots.some((h) => h.interactions.some((i) => i.verb === "write")))
    );
}

/** Whether any character defines `deals` (Punland #594, schema 1.47). */
const usesDeals = (entries: GameObjectEntry[]) =>
    entries.some((e) => e.kind === "character" && (e.object.deals?.length ?? 0) > 0);

/** Whether a sheet part list uses structured/act-aware features (more than a single unconditional line). */
export function isStructuredParts(parts: readonly { when?: unknown[]; text: string }[] | undefined): boolean {
    const nonEmpty = (parts ?? []).filter((p) => p.text.trim() !== "");
    return nonEmpty.length > 1 || nonEmpty.some((p) => (p.when?.length ?? 0) > 0);
}

/** Whether any `changeStat` effect uses a computed amount `{ stat, times?, plus?, max? }` (Punland #619, schema 1.54). */
function usesComputedStatAmount(entries: GameObjectEntry[]): boolean {
    const has = (value: unknown): boolean => {
        if (Array.isArray(value)) return value.some(has);
        if (typeof value !== "object" || value === null) return false;
        const eff = value as { changeStat?: unknown; by?: unknown };
        if (typeof eff.changeStat === "string" && typeof eff.by === "object" && eff.by !== null) return true;
        return Object.values(value).some(has);
    };
    return entries.some((e) => has(e.object));
}

/** Whether any `highest` condition sets `tie` (Punland #619, schema 1.54). */
function usesHighestTie(entries: GameObjectEntry[]): boolean {
    const has = (value: unknown): boolean => {
        if (Array.isArray(value)) return value.some(has);
        if (typeof value !== "object" || value === null) return false;
        const cond = value as { highest?: unknown; tie?: unknown };
        if (typeof cond.highest === "string" && cond.tie !== undefined) return true;
        return Object.values(value).some(has);
    };
    return entries.some((e) => has(e.object));
}

/** Whether any ranking score row sets an overriding `name` (Punland #619, schema 1.54). */
const usesRankingRowName = (entries: GameObjectEntry[]) =>
    entries.some((e) => e.kind === "ranking" && e.object.entries.some((entry) => entry.score.some((row) => row.name !== undefined)));

/** Whether any character or improv node uses act-aware sheet parts (Punland #532 / #621, schema 1.53). */
function usesStructuredSheet(entries: GameObjectEntry[]): boolean {
    return entries.some((e) => {
        if (e.kind === "character") return (e.object.situation ?? []).some((p) => p.text.trim() !== "");
        if (e.kind === "conversation") {
            return e.object.nodes.some(
                (n) =>
                    n.type === "improv" &&
                    (n.situation.some((p) => p.text.trim() !== "") || isStructuredParts(n.knows) || isStructuredParts(n.mustNotReveal)),
            );
        }
        return false;
    });
}

/** Whether any goal or deal defines a hint ladder, or any character has `givesHints: true` (Punland #652, schema 1.55). */
function usesHintLadders(entries: GameObjectEntry[]): boolean {
    return entries.some(
        (e) =>
            (e.kind === "act" && goalTree(e.object.goals).some(({ goal }) => (goal.hints?.length ?? 0) > 0)) ||
            (e.kind === "character" && (e.object.givesHints === true || (e.object.deals ?? []).some((d) => (d.hints?.length ?? 0) > 0))),
    );
}

/** Whether any knowledge item is spread around town at random (Punland schema 1.58). */
const usesSpreadKnowledge = (entries: GameObjectEntry[]) => entries.some((e) => e.kind === "knowledge" && e.object.spread !== undefined);

/** Whether any `hold` effect specifies a `state_<name>` variant (Punland #598, schema 1.56). */
function usesHoldEffectState(entries: GameObjectEntry[]): boolean {
    const has = (value: unknown): boolean => {
        if (Array.isArray(value)) return value.some(has);
        if (typeof value !== "object" || value === null) return false;
        const eff = value as { hold?: unknown; state?: unknown };
        if (typeof eff.hold === "string" && typeof eff.state === "string") return true;
        return Object.values(value).some(has);
    };
    return entries.some((e) => has(e.object));
}

/** Whether the game uses living places round 2 features (Punland #598, schema 1.56). */
function usesLivingPlaces2(entries: GameObjectEntry[]): boolean {
    return (
        usesHoldEffectState(entries) ||
        composeSpotPoses(entries).some((pose) => isSeatedClip(pose)) ||
        entries.some(
            (e) =>
                e.kind === "room" &&
                ((e.object.props ?? []).some((p) => p.presentWhen !== undefined) ||
                    placements(e.object).some(
                        (t) =>
                            t.clip !== undefined ||
                            isSeatedClip(t.pose) ||
                            isSeatedClip(t.patrol?.clip) ||
                            patrolPointsOf(t.patrol).some(
                                ({ point }) =>
                                    isPatrolStop(point) &&
                                    (isSeatedClip(point.clip) || typeof point.hold === "object" || point.state !== undefined),
                            ),
                    )),
        )
    );
}

/** Whether the game uses table and bar service (`serves`, `orders`, `place`, `consumeMs`; Punland #582, schema 1.59). */
function usesTableService(entries: GameObjectEntry[]): boolean {
    return entries.some(
        (e) =>
            e.kind === "room" &&
            placements(e.object).some(
                (t) =>
                    t.serves !== undefined ||
                    t.place !== undefined ||
                    t.orders !== undefined ||
                    t.consumeMs !== undefined ||
                    patrolPointsOf(t.patrol).some(
                        ({ point }) => isPatrolStop(point) && (point.place !== undefined || point.orders !== undefined || point.consumeMs !== undefined),
                    ),
            ),
    );
}

/** Whether the game uses errands, queues, free-seat pools or group visits (Punland #583, schema 1.60). */
function usesErrandsQueuesGroups(entries: GameObjectEntry[]): boolean {
    return entries.some(
        (e) =>
            e.kind === "room" &&
            (e.object.seatGroups !== undefined ||
                placements(e.object).some(
                    (t) =>
                        t.seats !== undefined ||
                        t.visit?.with !== undefined ||
                        t.patrol?.once === true ||
                        (t.patrol?.path ?? []).some(isPatrolPool) ||
                        patrolPointsOf(t.patrol).some(
                            ({ point }) =>
                                isPatrolStop(point) &&
                                (point.seats !== undefined ||
                                    point.pauseMs !== undefined ||
                                    point.heldState !== undefined ||
                                    point.queue !== undefined ||
                                    point.counterpart !== undefined),
                        ),
                )),
    );
}

/** Whether any common knowledge item limits itself to specific acts (Punland #532 / #621, schema 1.53). */
const usesCommonActs = (entries: GameObjectEntry[]) =>
    entries.some((e) => e.kind === "knowledge" && (e.object.acts?.length ?? 0) > 0);

/** Whether the game has game-wide `says` lines (Punland #577, schema 1.44). */
const usesSays = (entries: GameObjectEntry[]) =>
    entries.some((e) => e.kind === "game" && (e.object.says?.length ?? 0) > 0);

/** Whether a character's trigger has `notYet` gate-awareness entries (Punland #591, schema 1.46). */
const usesNotYet = (entries: GameObjectEntry[]) =>
    entries.some((e) => e.kind === "character" && (e.object.triggers ?? []).some((t) => (t.notYet?.length ?? 0) > 0));

/** Whether a character's trigger has `ask` offline offer text (Punland schema 1.90). */
const usesTriggerAsk = (entries: GameObjectEntry[]) =>
    entries.some((e) => e.kind === "character" && (e.object.triggers ?? []).some((t) => t.ask !== undefined));

/** Whether a room places props on scene places, a patrol uses putDown/pickUp/propState, or a rule uses propState (Punland #588, schema 1.45). */
function usesPropsOnPlaces(entries: GameObjectEntry[]): boolean {
    return (
        usesRule(entries, "propState") ||
        entries.some(
            (e) =>
                e.kind === "room" &&
                ((e.object.props?.length ?? 0) > 0 ||
                    placements(e.object).some((t) =>
                        patrolPointsOf(t.patrol).some(
                            ({ point }) => isPatrolStop(point) && (point.putDown !== undefined || point.pickUp !== undefined || point.propState !== undefined),
                        ),
                    )),
        )
    );
}

/** Whether a line or a say has a gesture or a mood (Punland #518, schema 1.42). */
function usesBodyLanguage(entries: GameObjectEntry[]): boolean {
    const has = (value: unknown): boolean => {
        if (Array.isArray(value)) return value.some(has);
        if (typeof value !== "object" || value === null) return false;
        const said = "say" in value || (value as { type?: unknown }).type === "line";
        return (said && ("gesture" in value || "mood" in value)) || Object.values(value).some(has);
    };
    return entries.some((e) => has(e.object));
}

/**
 * Whether the game plays clips from content (Punland #514, schema 1.38): a gesture or perform
 * effect, a pose other than sit and play, a patrol clip other than use and pickup, or a stop's faces.
 */
function usesClipsFromContent(entries: GameObjectEntry[]): boolean {
    const older = (clip: string | undefined) => clip === undefined || clip === "use" || clip === "pickup";
    return (
        usesRule(entries, "gesture") ||
        usesRule(entries, "perform") ||
        entries.some(
            (e) =>
                e.kind === "room" &&
                placements(e.object).some(
                    (t) =>
                        (t.pose !== undefined && t.pose !== "sit" && t.pose !== "play") ||
                        !older(t.patrol?.clip) ||
                        patrolPointsOf(t.patrol).some(({ point }) => isPatrolStop(point) && (!older(point.clip) || point.faces !== undefined)),
                ),
        )
    );
}

/** Whether a room has a character that comes and goes (Punland's `visit`, schema 1.18). */
const usesVisit = (entries: GameObjectEntry[]) =>
    entries.some((e) => e.kind === "room" && e.object.hotspots.some((h) => "entity" in h.target && h.target.visit !== undefined));

/** Whether a goal says how it is asked about, or knowledge answers a goal (Punland #443, schema 1.31). */
function usesAskableGoals(entries: GameObjectEntry[]): boolean {
    const goals = new Set(entries.flatMap((e) => (e.kind === "act" ? goalTree(e.object.goals).map(({ goal }) => goal.id) : [])));
    return entries.some(
        (e) =>
            (e.kind === "act" && goalTree(e.object.goals).some(({ goal }) => goal.ask !== undefined)) ||
            (e.kind === "knowledge" && (e.object.answers ?? []).some((id) => goals.has(id))),
    );
}

/** Whether a character's rounds stop somewhere with more than a point (Punland #412, schema 1.29). */
function usesPatrolStops(entries: GameObjectEntry[]): boolean {
    return entries.some(
        (e) => e.kind === "room" && e.object.hotspots.some((h) => "entity" in h.target && patrolPointsOf(h.target.patrol).some(({ point }) => isPatrolStop(point))),
    );
}

/** Whether a room places a character on its rounds (Punland's `patrol`, schema 1.11). */
const usesPatrol = (entries: GameObjectEntry[]) =>
    entries.some((e) => e.kind === "room" && e.object.hotspots.some((h) => "entity" in h.target && h.target.patrol !== undefined));

/** Whether a character has a player objective, improv briefs or triggers (schema 1.8). */
const usesCharacterImprov = (entries: GameObjectEntry[]) =>
    entries.some((e) => e.kind === "character" && (e.object.playerObjective !== undefined || e.object.briefs !== undefined || e.object.triggers !== undefined));

/** Whether a room is in metres or has a following camera (Punland #233, schema 1.6). */
function usesMetres(entries: GameObjectEntry[]): boolean {
    return entries.some((e) => e.kind === "room" && (e.object.camera !== undefined || roomUnits(e.object) === "metres"));
}

export const CONTENT = "content";
/** Where the engine reads a conversation it plays (Punland's content/conversations/<id>.json). */
export const CONVERSATIONS = `${CONTENT}/conversations`;

/**
 * Whether the engine needs the conversation's own file: it has more than one improv node to play,
 * or a `converse` effect names it, in another conversation too.
 */
function played(conversation: Conversation, entries: GameObjectEntry[]): boolean {
    const scripted = (node: Conversation["nodes"][number]) =>
        node.type !== "improv" || node.outcomes.length > 0 || node.fallback?.line !== undefined || (node.fallback?.effects ?? []).length > 0 || (node.fallback?.next ?? null) !== null;
    if (conversation.nodes.some(scripted)) return true;
    const names = (value: unknown): boolean =>
        Array.isArray(value)
            ? value.some(names)
            : typeof value === "object" && value !== null && ((value as { converse?: unknown }).converse === conversation.id || Object.values(value).some(names));
    return entries.some((e) => !(e.kind === "conversation" && e.object.id === conversation.id) && names(e.object));
}

/** The conversations the engine plays from their own files, as those files. */
export function conversationFiles(entries: GameObjectEntry[]): BundleFile[] {
    return objectsOf(entries, "conversation")
        .filter((c) => c.nodes.length > 0 && played(c, entries))
        .map((c) => bundleFile(`${CONVERSATIONS}/${c.id}.json`, c));
}
const MODELS = "assets/models.json";

export interface BundleFile {
    path: string;
    encoding: "utf8";
    content: string;
}

/** The game's id in the engine, which names its bundle's folder and its saves: its name in lowercase words joined by dashes. */
export const gameIdOf = (name: string) =>
    name
        .normalize("NFKD")
        .replace(/\p{M}/gu, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");

export const bundleFile = (path: string, value: unknown): BundleFile => ({ path, encoding: "utf8", content: `${JSON.stringify(value, null, 2)}\n` });

const objectOf = <E extends { object: unknown }>(entry: E): E["object"] => entry.object;

const withoutId = <T extends { id: string }>({ id: _id, ...rest }: T): Omit<T, "id"> => rest;

const byPath = (a: BundleFile, b: BundleFile) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

/** The objects of a kind, in the order they are given in, the order they were added. */
export const objectsOf = <K extends GameObjectEntry["kind"]>(entries: GameObjectEntry[], kind: K) =>
    entries.filter((e): e is Extract<GameObjectEntry, { kind: K }> => e.kind === kind).map(objectOf);

function registryEntry({ id, kind, file, height, status }: Model) {
    return { id, kind, model3d: { file, placeholder: status !== "final", ...(height !== undefined && { height }) } };
}

/**
 * Acts in the order they are played: the engine starts on the first act in the file. From the acts
 * no act leads to, following each act's next entries in order; acts nothing reaches go last, in
 * creation order.
 */
export function inStoryOrder<A extends { id: string; next?: { act: string }[] }>(acts: A[]): A[] {
    const byId = new Map(acts.map((a) => [a.id, a]));
    const targeted = new Set(acts.flatMap((a) => (a.next ?? []).map((n) => n.act)));
    const queue = acts.filter((a) => !targeted.has(a.id));
    const seen = new Set(queue.map((a) => a.id));
    const ordered: A[] = [];
    while (queue.length) {
        const act = queue.shift()!;
        ordered.push(act);
        for (const { act: id } of act.next ?? []) {
            const next = byId.get(id);
            if (next && !seen.has(id)) {
                seen.add(id);
                queue.push(next);
            }
        }
    }
    return [...ordered, ...acts.filter((a) => !seen.has(a.id))];
}

/**
 * The game-wide `says` lines (Punland schema 1.44): the game's own, then one for each fact the
 * player can find out (schema 1.68: a knowledge item that answers nothing and is no memory), which
 * holds once he knows it, so every character is told what he has found out and nothing more. An
 * item that answers something is told this way too when it has `found`, Annie's own text for it,
 * so one item can be both told and found.
 */
function saysOf(game: GameSettings, entries: GameObjectEntry[]): { when?: unknown[]; text: string }[] {
    const own = (game.says ?? []).map(({ text, when }) => ({ ...(when && when.length > 0 && { when }), text }));
    const facts = objectsOf(entries, "knowledge").flatMap((k) => {
        if (k.found !== undefined) return [{ when: [{ known: k.id }], text: `The cat has found out: ${k.found}` }];
        if (k.memory === undefined && (k.answers ?? []).length === 0) return [{ when: [{ known: k.id }], text: `The cat has found out: ${k.fact}` }];
        return [];
    });
    return [...own, ...facts];
}

/**
 * The bundle's files sorted by path, with `extra` files (the character sheets) beside the content,
 * or null for a game without settings, which has nothing to start from.
 */
export function bundleFilesOf(entries: GameObjectEntry[], extra: BundleFile[] = []): BundleFile[] | null {
    const [game] = objectsOf(entries, "game");
    if (!game) return null;
    const entities = entityNames(entries);
    const [weeks] = objectsOf(entries, "weeks");
    const files = [
        bundleFile(`${CONTENT}/worlds.json`, { worlds: objectsOf(entries, "world") }),
        bundleFile(`${CONTENT}/items.json`, {
            start: game.start.items,
            items: Object.fromEntries(objectsOf(entries, "item").map((item) => [item.id, withoutId(item)])),
        }),
        // A character's improv voice (`persona`, or legacy string `personality`), `situation` and
        // `goals` are its improv sheet's (characters/<id>.json); a structured `personality` object
        // (schema 1.49) and `deals` (schema 1.47) live in content/characters.json.
        bundleFile(`${CONTENT}/characters.json`, {
            protagonist: game.protagonist,
            characters: objectsOf(entries, "character").map(({ persona: _persona, personality, situation: _s, goals: _g, givesHints, chats: _c, ...character }) => ({
                ...character,
                ...(isDirectorPersonality(personality) && { personality }),
                ...(givesHints === true && { givesHints: true }),
            })),
        }),
        ...(objectsOf(entries, "question").length > 0 || objectsOf(entries, "knowledge").length > 0
            ? [bundleFile(`${CONTENT}/knowledge.json`, { questions: objectsOf(entries, "question"), knowledge: objectsOf(entries, "knowledge").map(({ found: _found, ...k }) => k) })]
            : []),
        ...(objectsOf(entries, "ranking").length > 0 ? [bundleFile(`${CONTENT}/rankings.json`, { rankings: objectsOf(entries, "ranking") })] : []),
        ...(objectsOf(entries, "watch").length > 0 ? [bundleFile(`${CONTENT}/watches.json`, { watches: objectsOf(entries, "watch") })] : []),
        ...(saysOf(game, entries).length > 0 ? [bundleFile(`${CONTENT}/says.json`, { says: saysOf(game, entries) })] : []),
        ...(objectsOf(entries, "instrument").length > 0 ? [bundleFile(`${CONTENT}/instruments.json`, { instruments: objectsOf(entries, "instrument") })] : []),
        ...(weeks ? [bundleFile(`${CONTENT}/weeks.json`, withoutId(weeks))] : []),
        // The characters' written chats, by character (Punland schema 1.94).
        ...(objectsOf(entries, "character").some((c) => c.chats !== undefined)
            ? [
                  bundleFile(`${CONTENT}/chats.json`, {
                      chats: Object.fromEntries(objectsOf(entries, "character").flatMap((c) => (c.chats === undefined ? [] : [[c.id, c.chats]]))),
                  }),
              ]
            : []),
        // A routine's id is its character's (Punland schema 1.61).
        ...(objectsOf(entries, "routine").length > 0
            ? [bundleFile(`${CONTENT}/routines.json`, { routines: objectsOf(entries, "routine").map(({ id, slots }) => ({ character: id, slots })) })]
            : []),
        // The dev site's playtest presets, in the game's order (Punland schema 1.99).
        ...(objectsOf(entries, "preset").length > 0 ? [bundleFile(`${CONTENT}/presets.json`, { presets: objectsOf(entries, "preset") })] : []),
        bundleFile(`${CONTENT}/objects.json`, { objects: objectsOf(entries, "object") }),
        bundleFile(`${CONTENT}/stats.json`, { stats: objectsOf(entries, "stat") }),
        bundleFile(`${CONTENT}/acts.json`, { acts: inStoryOrder(objectsOf(entries, "act")) }),
        ...objectsOf(entries, "room").map((room) =>
            bundleFile(`${CONTENT}/rooms/${room.id}.json`, withoutId({ ...room, hotspots: room.hotspots.map((h) => withName(h, entities)) })),
        ),
        bundleFile(MODELS, { models: objectsOf(entries, "model").map(registryEntry) }),
        ...extra,
    ].sort(byPath);
    // The engine reads only the files its manifest lists: a static host can't list a folder.
    const manifest = bundleFile("manifest.json", {
        game: gameIdOf(game.name),
        name: game.name,
        schemaVersion: `${SCHEMA_VERSION}.${schemaMinor(entries, files)}`,
        start: game.start,
        files: files.map((f) => f.path),
    });
    return [manifest, ...files].sort(byPath);
}
