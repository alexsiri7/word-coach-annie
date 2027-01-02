import { z } from "zod";
import { floorProblem, isOnFloor, pointLabel, roomUnits, unitsProblem } from "@/lib/game/floor";
import { goalTree } from "@/lib/game/goal-tree";

/**
 * The objects of a GAME project's world model (#1502), in the shapes of the Punland engine
 * (alexsiri7/punland frontend/src/domain/content.ts) plus an `id`. Conditions and effects
 * are limited to the engine's vocabulary, listed here in the engine's order.
 */

export const CONDITION_NAMES = ["has", "wearing", "pickedUp", "gathered", "flag", "stat", "highest", "act", "goal", "shown", "visited", "world", "known", "talked", "named", "rank", "inBand", "bandHas", "bandSize", "bandNamed", "songs", "ago", "week", "day", "showNight", "dayOver", "ran", "any", "not"] as const;
export const EFFECT_NAMES = [
  "say", "goTo", "goBack", "enter", "exit", "wait", "pickUp", "give", "take", "wear", "takeOff", "gather", "set", "talk", "changeStat", "reachGoal", "addGoal", "move", "hide", "show", "zoom", "zoomOut", "closeChat", "chat", "hold", "putAway", "compose", "sing", "dollyZoom", "pullBack", "expression", "announce", "converse", "ask", "learn", "fade", "smoke", "showRanking", "showArticle", "arrangeComplaints", "lookout", "sound", "music", "join", "leave", "face", "gesture", "perform", "sit", "stand", "lie", "propState", "closeWeek", "nameBand", "recruitCard", "startDay", "endDay", "sleep", "caption", "snap", "enterWorld", "connect", "prompt",
] as const;
export const VERBS = ["look", "use", "talk", "pickup", "go", "sit", "write"] as const;

/** Who decides whether a character's deal is fulfilled (Punland schema 1.47). */
export const DEAL_JUDGES = ["engine", "model"] as const;
export type DealJudge = (typeof DEAL_JUDGES)[number];

/** Placeholder instrument token in a `choose: { from: "plays" }` deal's `join` effect (Punland schema 1.47). */
export const CHOICE_TOKEN = "$choice" as const;

/** How many memories make a memories-based song (Punland schema 1.48). */
export const MEMORIES_PER_SONG = 3;

/** Default qualitative score-band thresholds for the week director (Punland schema 1.49). */
export const DEFAULT_SCORE_BANDS = { rising: 200, strong: 500, huge: 900 } as const;

/** What a week counts toward its show: story `steps` (default) or `days` ended by `endDay` (Punland schema 1.51). */
export const WEEK_UNITS = ["steps", "days"] as const;
export type WeekUnit = (typeof WEEK_UNITS)[number];

/**
 * The gestures a `gesture` effect plays once with the upper body (Punland's GESTURES, schema
 * 1.38): clips of the asset contract a model may have. A line's or a `say`'s `gesture` is one too (1.42).
 */
export const GESTURES = ["nod", "headshake", "shrug", "point", "wave", "clap", "look", "bored", "curious", "smug", "panicked", "give", "take"] as const;
export type Gesture = (typeof GESTURES)[number];

/** The dances any biped does, as a placement's `pose` or a `perform` (Punland schema 1.100). */
export const DANCES = ["dance", "disco", "twist"] as const;

/** The loops a `perform` effect plays (Punland's PERFORMANCES): the stage loops (schema 1.38), which an instrument's `clip` (1.37) names too, and the dances. */
export const PERFORMANCES = ["strum", "sing", "drum", "keys", "trumpet", "bass", "tambourine", "bongos", ...DANCES] as const;
export type Performance = (typeof PERFORMANCES)[number];

/**
 * Seated upper-body loops a character may play while seated on a placement or patrol stop
 * (Punland's SEATED_CLIPS, schema 1.56, #598): `eat`, `drink`, `chat`, `laugh`.
 */
export const SEATED_CLIPS = ["eat", "drink", "chat", "laugh"] as const;
export type SeatedClip = (typeof SEATED_CLIPS)[number];

/** Whether `clip` is one of the seated upper-body loops (`eat`, `drink`, `chat`, `laugh`). */
export function isSeatedClip(clip: string | undefined): clip is SeatedClip {
  return clip !== undefined && (SEATED_CLIPS as readonly string[]).includes(clip);
}

/**
 * How a character may rest instead of standing idle (Punland's POSES, scenes spec "Sitting and
 * poses", schema 1.12): `sit`; `play` (1.37), the clip of the instrument it plays in the band;
 * `lean` on a counter, a seated loop (1.56), or a stage loop (1.38).
 */
export const POSES = ["sit", "play", "lean", ...SEATED_CLIPS, ...PERFORMANCES] as const;
export type Pose = (typeof POSES)[number];

/** Whether `pose` is a seated resting pose (`sit` or one of `SEATED_CLIPS`). */
export function isSeatedPose(pose: string | undefined): boolean {
  return pose === "sit" || isSeatedClip(pose);
}

/**
 * How a character feels as it says a line (Punland's MOODS, schema 1.42): bored, curious, smug
 * and panicked play their clip once as the line starts, surprised shows on its face, neutral shows nothing.
 */
export const MOODS = ["neutral", "bored", "curious", "smug", "panicked", "surprised"] as const;
export type Mood = (typeof MOODS)[number];

/**
 * The clip an interaction has the player play once as it runs (Punland's INTERACT_CLIPS, schema
 * 1.41), in place of the one the engine picks: a knock on a door, a hand-over, a point.
 */
export const INTERACT_CLIPS = ["knock", "open_door", "give", "take", "reach_high", "reach_mid", "pickup", "use", "point", "look"] as const;
export type InteractClip = (typeof INTERACT_CLIPS)[number];

const Id = z
  .string()
  .min(1, "An id is required")
  .refine((id) => id.trim() === id, "An id cannot start or end with a space");
/**
 * A sound of the engine's sound registry (Punland's frontend/src/assets/sounds.json), by its id:
 * `<kind>/<lowercase-kebab-case>`. Annie checks the form; the engine's build checks the sound is
 * there (docs/ARCHITECTURE.md, section 9).
 */
export const SOUND_KINDS = ["music", "ambience", "sfx"] as const;
const SoundId = (kind: (typeof SOUND_KINDS)[number]) =>
  z.string().regex(new RegExp(`^${kind}/[a-z0-9]+(-[a-z0-9]+)*$`), `A ${kind} sound is "${kind}/<name>", e.g. "${kind === "sfx" ? "sfx/crowd-cheer" : kind === "music" ? "music/pub-jukebox" : "ambience/coach-station"}"`);

const Name = z.string().min(1, "A name is required");

export const TurnLimit = z.number().int("A turn limit is a whole number").positive("A turn limit is at least 1");

/** Why `id` cannot be a game object's id, or null when it can. */
export function idProblem(id: string): string | null {
  const parsed = Id.safeParse(id);
  return parsed.success ? null : parsed.error.issues[0].message;
}
/**
 * A point on a room's floor (Punland #233): `{x, z}` in metres on the scene's ground plane, or
 * `{x, y}` in the scene pixels of the room's fixed camera, the older form read while content moves
 * to metres. Every point of a room is written as its floor is.
 */
const FloorPoint = z.union([z.strictObject({ x: z.number(), y: z.number() }), z.strictObject({ x: z.number(), z: z.number() })]);
const FlagValue = z.union([z.boolean(), z.number(), z.string()]);

export type FloorPoint = z.infer<typeof FloorPoint>;
export type ComposeSpot = FloorPoint & { pose?: Pose };
export type FlagValue = z.infer<typeof FlagValue>;

/** How a `highest` condition breaks ties among equal top stats (Punland schema 1.54). */
export const HIGHEST_TIES = ["first", "recent"] as const;
export type HighestTie = (typeof HIGHEST_TIES)[number];

/** Another stat's value plus an offset: { stat: "dog", plus: 1 } is one more than the dog's score. */
export type StatOffset = { stat: string; plus?: number };

/**
 * A computed `changeStat.by` amount (Punland schema 1.54): `stat × (times ?? 1) + (plus ?? 0)`,
 * capped at `max` when given. A `sumOf` stat may be the source.
 */
export type ComputedStatAmount = { stat: string; times?: number; plus?: number; max?: number };

/** What an `ago` condition measures time since (Punland schema 1.49). */
export type AgoTarget = { flag: string } | { talked: string } | { shown: string };

export type Condition =
  | { has: string }
  /** The player wears the item: a `wear` effect put it on, and nothing has taken it off (Punland schema 1.36). */
  | { wearing: string }
  | { pickedUp: string }
  | { gathered: string }
  | { flag: string; is?: FlagValue }
  /** True when the stat is at least a number, or at least another stat plus an offset (Punland schema 1.21). */
  | { stat: string; atLeast: number | StatOffset }
  /**
   * The stat is at least every other stat of `among` (Punland schema 1.22). On a tie, with
   * `tie: "first"` (default) the one listed first in `among` counts as highest; with
   * `tie: "recent"` (Punland schema 1.54) the one raised most recently wins (falling back to the
   * one listed first).
   */
  | { highest: string; among: string[]; tie?: HighestTie }
  | { act: string }
  | { goal: string }
  /** True once the goal shows: it is not hidden, or an effect has added or reached it. */
  | { shown: string }
  | { visited: string }
  | { world: string }
  /** The knowledge item is known: a character gave it (Punland schema 1.16). */
  | { known: string }
  /** The player has talked with the character (Punland schema 1.43). */
  | { talked: string }
  /** The player knows the character's name: it has no stranger description, or a line he heard said it (Punland schema 1.70). */
  | { named: string }
  /** The ranking's entry is placed `atMost` or better: 1 is first (Punland rankings). */
  | { rank: string; entry: string; atMost: number }
  /** The character is in the band (Punland band roster). */
  | { inBand: string }
  /** Someone in the band plays the instrument, at `skill` or better if given (1 to 5). */
  | { bandHas: string; skill?: number }
  /** How many are in the band, the protagonist not counted: at least and at most, either or both. */
  | { bandSize: { atLeast?: number; atMost?: number } }
  /** The player has named the band (Punland schema 1.50). */
  | { bandNamed: true }
  /** At least `atLeast` and/or at most `atMost` songs have been written (Punland schema 1.50). */
  | { songs: { atLeast?: number; atMost?: number } }
  /**
   * That event (`flag` set, `talked` to character, or `shown` goal) happened at least `steps` ago,
   * counted in story steps (actions), or on `of` (a counter stat, `"week"`, or `"day"`, Punland schema 1.49 / 1.51).
   */
  | { ago: AgoTarget; steps: number; of?: string }
  /** The current week is at least `atLeast` and/or at most `atMost` (Punland schema 1.49). */
  | { week: { atLeast?: number; atMost?: number } }
  /** The cumulative day counter is at least `atLeast` and/or at most `atMost` (Punland schema 1.51). */
  | { day: { atLeast?: number; atMost?: number } }
  /** True when the week's actions/days are used up and the show is due, until the show closes the week (Punland schema 1.51). */
  | { showNight: true }
  /** True while a day end is pending (the day's action has been taken; Punland schema 1.51). */
  | { dayOver: true }
  /** The player has just run across this room (Punland schema 1.105). Only a watch may wait for it. */
  | { ran: string }
  /** At least one of the conditions holds (OR, Punland schema 1.43). */
  | { any: Condition[] }
  | { not: Condition };

export type Effect =
  /**
   * A line, by the protagonist or the character `by`, played with a `gesture` and a `mood` (schema 1.42).
   * `to` (schema 1.89): the character the protagonist says it to; a talk with them that starts right
   * after begins with it, and they answer it.
   */
  | { say: string; by?: string; to?: string; gesture?: Gesture; mood?: Mood }
  /**
   * Into another room, at `at` or its start. `via` (schema 1.40): a door hotspot of the room arrived
   * in, which the player comes in through, to `at` (the door's walkTo when no `at`).
   */
  | { goTo: string; at?: FloorPoint; via?: string }
  | { goBack: true }
  /** A character placed in the room (its hotspot) walks in through the door hotspot `via`, to `to` or where it is placed (schema 1.40). */
  | { enter: string; via: string; to?: FloorPoint }
  /** A character placed in the room walks out through the door hotspot `via` and is away for the rest of the visit (schema 1.40). */
  | { exit: string; via: string }
  | { wait: number }
  | { pickUp: string }
  | { give: string }
  | { take: string }
  /**
   * The player puts on a carried item (Punland schema 1.36): the player model's `worn_<item>`
   * nodes are drawn, and `wearing` holds, until a `takeOff` or the item leaves the inventory (a
   * `take` takes it off first). Nothing happens if the player does not carry it or already wears it.
   */
  | { wear: string }
  /** The player takes off an item they wear; nothing happens if they don't wear it. */
  | { takeOff: string }
  | { gather: string }
  | { set: string; to: FlagValue }
  | { talk: string }
  /** Changes a stat by a fixed number, or a computed amount `{ stat, times?, plus?, max? }` (Punland schema 1.54). */
  | { changeStat: string; by: number | ComputedStatAmount }
  | { reachGoal: string }
  /** Shows a hidden goal, with any hidden goals above it; reaching a hidden goal shows it too. */
  | { addGoal: string }
  /**
   * An entity hotspot of the current room (a character or an object such as a coach), or
   * "player", moves to `to`, first put at `from` when given. Points are scene points and may be
   * off-screen, except the player's, which stay on the floor.
   */
  | { move: string; to: FloorPoint; from?: FloorPoint; run?: true }
  /**
   * The player leaves the scene (`hide`) or comes back into it (`show`), at a floor point `at`
   * when given: for a cutscene, such as the cat stepping off a coach. Every hide needs a show
   * after it in the same effects.
   */
  | { hide: "player" }
  | { show: "player"; at?: FloorPoint }
  /**
   * The camera moves in on a hotspot of the room or on the protagonist ("player") (`zoom`), looking
   * the way the room's camera does, or back to the room's view (`zoomOut`). A zoom on a character
   * (a singer on a stage) moves in slowly and swings a little round them. Every zoom needs a
   * zoomOut after it in the same effects.
   */
  | { zoom: string }
  | { zoomOut: true }
  /**
   * The chat closes (schema 1.91): the conversation the player is in ends and its drawer goes, so
   * what follows in the cutscene (moves, zooms) is seen in the room, its lines over the speakers.
   * Nothing when no chat is up.
   */
  | { closeChat: true }
  /** A one-shot from the engine's sound registry (Punland's assets/sounds.json), such as "sfx/crowd-cheer" (schema 1.28). */
  | { sound: string }
  /**
   * The music until the room changes, cross-faded over `ms` (1000 unless given), in place of the
   * room's own; null stops it.
   */
  | { music: string | null; ms?: number }
  /**
   * The screen fades out to a colour (black unless "white") or back in from it, over `ms` (600
   * unless given); the effects after a fade wait for it. Every fade out needs a fade in after it
   * in the same effects.
   */
  | { fade: "out" | "in"; ms?: number; colour?: "black" | "white" }
  /**
   * A cloud of smoke billows up over these hotspots of the room and hides them within `ms` (2000
   * unless given); the effects after it run once they are hidden, and then it clears by itself, so
   * what is there changes unseen (Punland schema 1.107).
   */
  | { smoke: string[]; ms?: number }
  /** Opens a ranking's chart, as a ranking board does, from a cutscene or an online room. */
  | { showRanking: string }
  /**
   * A character turns to look at a floor point of the room, at the protagonist ("player"), or at
   * the camera, as in a cutscene where a crowd turns to the stage (schema 1.32).
   */
  | { face: FloorPoint | "player" | "camera"; by: string }
  /** A cutscene's lines from here on go between the protagonist and the character, in the conversation bar, close up, until the cutscene ends. */
  | { chat: string }
  /**
   * The protagonist, or the character `by`, holds an object in front of them, ready to play, until
   * a `putAway` (by the same one) or the room changes; the one on the protagonist's back is hidden meanwhile.
   * Optional `state` picks the object's `state_<name>` variant (Punland schema 1.56).
   */
  | { hold: string; by?: string; state?: string }
  | { putAway: true; by?: string }
  /**
   * The protagonist writes a song (Punland worlds spec, "A song from the dream"):
   * - Legacy (met-based): the characters and objects they came across stand at `spots`, strongest
   *   encounters first, and they pick `compose` of them, `essentials` filling up when fewer were met
   *   (a spot may have a `pose`, such as `sit`, schema 1.34).
   * - Memories (`memories: true`, schema 1.48): known memory knowledge items stand at `spots` and
   *   the player weaves exactly 3 memories into a scored song, raising `quality` and saying
   *   `needMore` if fewer than 3 memories are known.
   * Only in a room's interactions or cutscenes.
   */
  | { compose: number; essentials?: string[]; spots: ComposeSpot[]; memories?: true; quality?: string; needMore?: string; onWritten?: Effect[] }
  /**
   * The protagonist sings the composed song, two lines at a time; `sing` is said instead when no song was composed.
   * With `with` (Punland schema 1.82) it is a duet: the protagonist and that character take a line each, the protagonist first.
   * With `along` (Punland schema 1.92) that character sings along from the first line and keeps on until a
   * `perform` of null for it (a part of the scene named after it, the stadium's crowd, sways); with `chorus`
   * only the song's last verse is sung, as the along character's lines.
   */
  | { sing: string; with?: string; along?: string; chorus?: true }
  /**
   * A dolly zoom (the "Vertigo" shot) on the face of the protagonist ("player") or of what a
   * hotspot of the room places: the camera backs away over `ms` (3000 when left out) while the
   * lens narrows, so the face stays the same size and the room behind it stretches. Held until a
   * zoomOut, which it needs after it in the same effects, as a zoom does.
   */
  | { dollyZoom: string; ms?: number }
  /**
   * The camera pulls back from where it is to one of the room's scene cameras, `cam_<pullBack>`
   * (e.g. "wide"), easing over `ms` (8000 when left out), and is held there until a zoomOut,
   * which it needs after it in the same effects, as a zoom does (schema 1.77). The effects after
   * it run at once: a wait holds the cutscene on the shot.
   */
  | { pullBack: string; ms?: number }
  /** The protagonist's face, or the character `by`'s, shows an expression until another one or the room changes. */
  | { expression: Expression; by?: string }
  /**
   * A short call-out on a button, which flashes: something new the player can do now, such as
   * "Now you can dream!" on the Dream world's button. `at` is "bag" (the inventory), "goals" (the
   * goals panel's header) or a world's id (its button in the world switcher).
   */
  | { announce: string; at: string }
  /**
   * A title card, such as "Three months later.", in large letters in the middle of the view, for
   * `ms` (2500 unless given); the effects after it wait for it (Punland schema 1.62).
   */
  | { caption: string; ms?: number }
  /**
   * A photo of everyone in the room as they stand then: the view flashes and an instant print of
   * them develops over the room with `snap` written under it, for `ms` (3000 unless given); the
   * effects after it wait for it, and it isn't kept (Punland schema 1.106).
   */
  | { snap: string; ms?: number }
  /**
   * The player goes into a world as its button in the world switcher takes them: where they left
   * it, or its start. Its room plays its cutscene after the rest (Punland schema 1.62). Goes where
   * a goTo may.
   */
  | { enterWorld: string }
  /** A conversation plays in the panel with its character, from its entry or the node `at` (Punland schema 1.15). */
  | { converse: string; at?: string; play?: PlayMode; stay?: true }
  /** Opens the player's question until it is answered or closed (Punland schema 1.16). */
  | { ask: string }
  /** The knowledge item is known: its questions close, and its effects run. */
  | { learn: string }
  /** The character joins the band playing an instrument they play (Punland band roster). */
  | { join: string; as: string }
  /** The character leaves the band, taking back what they raised. */
  | { leave: string }
  /** The protagonist, or the character `by`, plays a gesture once with the upper body (schema 1.38); the effects after it don't wait. */
  | { gesture: Gesture; by?: string }
  /** The protagonist, or the character `by`, performs a stage loop until a `perform` of null, a `move` of it, or the room changes (schema 1.38). */
  | { perform: Performance | null; by?: string }
  /**
   * The protagonist sits on a seat of the room's scene: the `<id>` of its `seat_<id>` node (schema 1.39);
   * with `by`, that character placed in the room sits there instead (schema 1.76).
   */
  | { sit: string; by?: string }
  /** The protagonist stands up from the seat they sit on (schema 1.39); with `by`, that character does (schema 1.76). */
  | { stand: true; by?: string }
  /**
   * The protagonist lies on a seat of the room's scene, at once (Punland schema 1.63): while they
   * lie, a click that would move them says `stay`, and the `allow` hotspots run where they lie.
   */
  | { lie: string; stay?: string; allow?: string[] }
  /** Sets the state of the prop standing on the room scene's `place_<at>` node (schema 1.45): shows its `state_<propState>` variant. */
  | { propState: string; at: string }
  /** Closes the current week right away: runs `onClose` reactions and the week director, saves and shows news, and advances the week (schema 1.49). */
  | { closeWeek: true }
  /** Opens the band-name prompt; effects after it wait until the player saves a valid band name or cancels (schema 1.50). */
  | { nameBand: true }
  /**
   * Opens the musician's card: what they play, what they want before they join, and a Recruit
   * button once their join deal can be met (Punland schema 1.110).
   */
  | { recruitCard: string }
  /** Opens Billy Gruff's chewed magazine clipping checklist; effects after it wait until it closes. */
  | { showArticle: true }
  /** Opens the Gutter Lane complaints corkboard lyric-arranger; effects after it wait until it closes or is solved. */
  | { arrangeComplaints: true }
  /** Opens Baa-nksy's 3D map-view lookout minigame; effects after it run when it resolves (schema 1.113). */
  | { lookout: true }
  /** Begins day 1 after the current reaction or conversation finishes (while weeks are active and day is 0), playing `weeks.day` without counting toward the week (schema 1.51). */
  | { startDay: true }
  /** Ends the current day after the current reaction or conversation finishes (while weeks are active), incrementing `day` and playing `weeks.day` (schema 1.51). */
  | { endDay: true }
  /** On the eve before show night (`weeks.day.eve`), lets the day end after the current reaction or conversation: `onEnd`, sleep and morning (Punland schema 1.72); elsewhere it does nothing. */
  | { sleep: true }
  /**
   * A string board (Punland schema 1.66): photo pins the player ties red string between; a pair
   * `links` names stays, any other snaps. Once all are tied, `onSolved` runs, then what follows.
   * With `check: "end"` (schema 1.69) nothing snaps as it is tied: once as many strings are tied as
   * there are links, the board is judged at once, and a wrong board snaps every string.
   * With `cards` (schema 1.74) it is a deduction board: strings run from photos to conclusion
   * cards, every photo needs one, and once all are strung the `story` is told from them (by the
   * AI, else its `right` or `wrong` lines); told right it is solved, told wrong every string comes off.
   * A `middle` photo hangs in the middle of a deduction board and takes no string.
   * With `look: "cables"` (schema 1.78) the board is a patch bay: pins with a `socket` shape are
   * sockets on amps, the others leads hanging from a rail, and no pin needs a picture. `shuffle`
   * shuffles the sockets' shapes and places each game; `{socket:<pin id>}` in a line reads as the
   * shape it shows. `onWrong` / `onRight` are the player's lines as a string snaps or a right one ties.
   * On a patch bay (schema 1.79) `check: "end"` waits for every lead to be in before judging; a lead
   * may take a `cable` colour, and `chart: true` pins a paper beside the amps showing each link as
   * its lead's colour in its socket's shape.
   */
  | { connect: StringPin[]; links: [string, string][]; onSolved?: Effect[]; check?: "end"; cards?: StringCard[]; story?: BoardStory; middle?: BoardMiddle; look?: "cables"; shuffle?: true; onWrong?: string; onRight?: string; chart?: true }
  /**
   * A question put to the player (Punland schema 1.73), such as "Should we do a photo shoot?": a
   * card with a button per option whose `when` holds. The option picked runs its effects, then the
   * effects after the prompt run. Escape picks the last option, so put "Not now" last.
   */
  | { prompt: string; options: PromptOption[] };

/** One answer to a `prompt` (schema 1.73): its button's text, when it is offered, and what it does. */
export type PromptOption = { text: string; when?: Condition[]; effects: Effect[] };

/**
 * A pin on a `connect` string board: its id, the name under its photo, and the photo's path. On a
 * `look: "cables"` board (schema 1.78) no picture is needed, and a socket has its `socket` shape.
 */
export type StringPin = {
  id: string;
  name: string;
  picture?: string;
  socket?: SocketShape;
  cable?: CableColour;
  says?: string;
  /** On a deduction board (Punland schema 1.95): up only while these hold as the board opens, else an empty slot. */
  when?: Condition[];
  /** What is pencilled in the empty slot while the photo is missing (schema 1.95). */
  missing?: string;
  /** The goal the board adds while the photo is missing: the hunt for it (schema 1.95). */
  hunt?: string;
};

/** The colours a patch bay's lead may be (Punland schema 1.79). */
export const CABLE_COLOURS = ["red", "yellow", "green", "violet", "amber", "grey"] as const;
export type CableColour = (typeof CABLE_COLOURS)[number];

/** The shapes a patch bay's socket may be marked with (Punland schema 1.78). */
/** The moods a room's scene can be lit in (Punland schema 1.83 `lighting`; `party`, dim with coloured lights going round, 1.100); left out, the engine picks one for the room. */
export const ROOM_LIGHTINGS = ["street", "pub", "bright-interior", "noir", "dream", "screen", "party"] as const;
export type RoomLighting = (typeof ROOM_LIGHTINGS)[number];

export const SOCKET_SHAPES = ["triangle", "square", "circle", "star", "diamond", "hexagon"] as const;
export type SocketShape = (typeof SOCKET_SHAPES)[number];

/** A conclusion card on a deduction board (schema 1.74): its id and its words. */
/** A deduction board's conclusion card; `says` (schema 1.81) is the teller's line as a right pair is tied. */
export type StringCard = { id: string; text: string; says?: string };

/** A deduction board's photo in the middle (schema 1.74), such as the suspect's: no string runs to it. */
export type BoardMiddle = { name: string; picture: string };

/** Who tells a deduction board's story (schema 1.74), and their lines without the AI. */
export type BoardStory = { by: string; right: string[]; wrong: string[] };

/**
 * How a conversation plays (Punland's PLAY_MODES, docs/CONVERSATIONS.md "Play modes", schema 1.17):
 * in the panel (`chat`, the default), in the room, or as a cutscene; a choice always opens the panel.
 */
export const PLAY_MODES = ["chat", "room", "cutscene"] as const;
export type PlayMode = (typeof PLAY_MODES)[number];
const Play = z.enum(PLAY_MODES).optional();

/** The buttons an `announce` can call out besides the worlds' (Punland's ANNOUNCE_BUTTONS). */
export const ANNOUNCE_BUTTONS = ["bag", "goals"] as const;
export const isAnnounceButton = (at: string): at is (typeof ANNOUNCE_BUTTONS)[number] => (ANNOUNCE_BUTTONS as readonly string[]).includes(at);

/** The faces an `expression` can put on (Punland's EXPRESSIONS): neutral is the model's own. */
export const EXPRESSIONS = ["neutral", "surprised"] as const;
export type Expression = (typeof EXPRESSIONS)[number];

/**
 * A condition or effect is an object keyed by its name. The name is found first, so an
 * unknown one is refused with the whole vocabulary rather than a union's generic message.
 */
function named<T, N extends string>(noun: "condition" | "effect", names: readonly N[], shapes: Record<N, z.ZodType<T>>) {
  const isName = (key: string): key is N => (names as readonly string[]).includes(key);
  const list = names.join(", ");
  const one = noun === "effect" ? "an effect" : "a condition";
  return z.unknown().transform((value, ctx): T => {
    if (typeof value !== "object" || value === null || Array.isArray(value) || Object.keys(value).length === 0) {
      ctx.addIssue({ code: "custom", message: `${one} needs one of the names ${list}` });
      return z.NEVER;
    }
    const keys = Object.keys(value);
    // A say's own gesture (Punland schema 1.42) is a part of the line, not another effect.
    const found = keys.filter(isName).filter((key) => !(noun === "effect" && key === "gesture" && keys.includes("say")));
    if (found.length === 0) {
      ctx.addIssue({ code: "custom", message: `unknown ${noun} "${keys[0]}"; the ${noun}s are ${list}` });
      return z.NEVER;
    }
    if (found.length > 1) {
      ctx.addIssue({ code: "custom", message: `${one} has one name; this one has ${found.join(" and ")}` });
      return z.NEVER;
    }
    return parseAs(shapes[found[0]], value, ctx);
  });
}

/** `value` parsed with `schema` inside a transform, its issues reported where they are. */
function parseAs<T>(schema: z.ZodType<T>, value: unknown, ctx: z.RefinementCtx): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) ctx.addIssue({ code: "custom", message: issue.message, path: issue.path });
    return z.NEVER;
  }
  return parsed.data;
}

/** One of `names`, refused in the engine's words: must be one of "a", "b". */
const oneOf = <T extends string>(names: readonly [T, ...T[]]) =>
  z.enum(names, { error: () => `must be one of ${names.map((n) => `"${n}"`).join(", ")}` });
const GestureName = oneOf(GESTURES);
const MoodName = oneOf(MOODS);
/**
 * A spot where a song candidate turns up during a `compose` (Punland's ComposeSpot): a floor point,
 * optionally resting in a pose there, such as `sit` (schema 1.34; `play` 1.37, `lean` and the stage loops 1.38).
 */
const ComposeSpot = z
  .strictObject({ x: z.number(), y: z.number().optional(), z: z.number().optional(), pose: oneOf(POSES).optional() })
  .superRefine((spot, ctx) => {
    // One object, not a union of the two point forms, so a bad pose is refused in the engine's words.
    if ((spot.y === undefined) === (spot.z === undefined)) ctx.addIssue({ code: "custom", message: "a spot is { x, z } in metres or { x, y } in scene pixels" });
  }) as unknown as z.ZodType<ComposeSpot>;

/** A seat of the room's scene: the `<id>` of its `seat_<id>` node (Punland schema 1.39). */
const SeatId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/, "must be the id of a seat of the scene: the <id> of its seat_<id> node");

/** A place of the room's scene where a prop can stand: the `<id>` of its `place_<id>` node (Punland schema 1.45). */
const PlaceId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/, "must be the id of a place of the scene: the <id> of its place_<id> node");

/** A state variant of an object model: the `<name>` of its `state_<name>` child node (Punland schema 1.45). */
const PropState = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/, "must be the name of a prop state: the <name> of its state_<name> node");

/** A non-empty list of unique seat ids (Punland schema 1.60). */
const SeatList = z
  .array(SeatId)
  .min(1, "must list at least one seat")
  .superRefine((seats, ctx) => {
    const seen = new Set<string>();
    seats.forEach((id, i) => {
      if (seen.has(id)) ctx.addIssue({ code: "custom", message: `lists seat "${id}" twice`, path: [i] });
      seen.add(id);
    });
  });

/** Where a placed character or patrol/service stop looks: a floor point or `"camera"`. */
const Facing = z.union([FloorPoint, z.literal("camera")]);
export type Facing = z.infer<typeof Facing>;

/** A held object at a patrol stop, optionally with a `state_<name>` variant (Punland schema 1.56). */
const HeldProp = z.strictObject({ object: Id, state: PropState.optional() });
export type HeldProp = z.infer<typeof HeldProp>;

/** A patrol stop's state change on a prop standing at `place_<at>` (Punland schema 1.45). */
const PropStateChange = z.strictObject({ state: PropState, at: PlaceId });
export type PropStateChange = z.infer<typeof PropStateChange>;

/** How well a musician plays an instrument: 1 can just about keep up, 5 is brilliant. */
const Skill = z.number().int().min(1, "A skill is 1 to 5").max(5, "A skill is 1 to 5");

/** Non-empty text (trimmed), preserving the author's exact string. */
const NonEmptyText = z.string().refine((s) => s.trim().length > 0, "cannot be empty");

/** Effects that only belong in a hotspot's interactions (Punland's HOTSPOT_ONLY). */
const HOTSPOT_ONLY_EFFECTS = ["goTo", "goBack", "enterWorld", "pickUp", "talk", "compose", "converse"] as const;

const AGO_TARGETS = ["flag", "talked", "shown"] as const;
const AgoTargetSchema: z.ZodType<AgoTarget> = z.unknown().transform((value, ctx): AgoTarget => {
  if (typeof value !== "object" || value === null || Array.isArray(value) || Object.keys(value).length === 0) {
    ctx.addIssue({ code: "custom", message: `an ago target needs one of ${AGO_TARGETS.join(", ")}` });
    return z.NEVER;
  }
  const keys = Object.keys(value);
  const found = keys.filter((key): key is (typeof AGO_TARGETS)[number] => (AGO_TARGETS as readonly string[]).includes(key));
  if (found.length === 0) {
    ctx.addIssue({ code: "custom", message: `unknown ago target "${keys[0]}"; the targets are ${AGO_TARGETS.join(", ")}` });
    return z.NEVER;
  }
  if (found.length > 1) {
    ctx.addIssue({ code: "custom", message: `an ago target has one name; this one has ${found.join(" and ")}` });
    return z.NEVER;
  }
  const targetSchemas: Record<(typeof AGO_TARGETS)[number], z.ZodType<AgoTarget>> = {
    flag: z.strictObject({ flag: Id }),
    talked: z.strictObject({ talked: Id }),
    shown: z.strictObject({ shown: Id }),
  };
  return parseAs(targetSchemas[found[0]], value, ctx);
});

export const ConditionSchema: z.ZodType<Condition> = z.lazy(() =>
  named<Condition, (typeof CONDITION_NAMES)[number]>("condition", CONDITION_NAMES, {
    has: z.strictObject({ has: Id }),
    wearing: z.strictObject({ wearing: Id }),
    pickedUp: z.strictObject({ pickedUp: Id }),
    gathered: z.strictObject({ gathered: Name }),
    flag: z.strictObject({ flag: Id, is: FlagValue.optional() }),
    stat: z.strictObject({ stat: Id, atLeast: z.union([z.number(), z.strictObject({ stat: Id, plus: z.number().optional() })]) }),
    highest: z
      .strictObject({
        highest: Id,
        among: z.array(Id).min(2, "among needs at least two stats to compare"),
        tie: z.enum(HIGHEST_TIES, { error: () => 'must be "first" or "recent"' }).optional(),
      })
      .superRefine(({ highest, among }, ctx) => {
        if (!among.includes(highest)) ctx.addIssue({ code: "custom", message: `stat "${highest}" must be one of the stats in among`, path: ["among"] });
        among.forEach((id, i) => {
          if (among.indexOf(id) !== i) ctx.addIssue({ code: "custom", message: `stat "${id}" is listed twice`, path: ["among", i] });
        });
      }),
    act: z.strictObject({ act: Id }),
    goal: z.strictObject({ goal: Id }),
    shown: z.strictObject({ shown: Id }),
    visited: z.strictObject({ visited: Id }),
    world: z.strictObject({ world: Id }),
    known: z.strictObject({ known: Id }),
    talked: z.strictObject({ talked: Id }),
    named: z.strictObject({ named: Id }),
    rank: z.strictObject({ rank: Id, entry: Id, atMost: z.number().int().min(1, "A place is 1 or more") }),
    inBand: z.strictObject({ inBand: Id }),
    bandHas: z.strictObject({ bandHas: Id, skill: Skill.optional() }),
    bandSize: z.strictObject({
      bandSize: z
        .strictObject({ atLeast: z.number().int().min(0).optional(), atMost: z.number().int().min(0).optional() })
        .refine((b) => b.atLeast !== undefined || b.atMost !== undefined, "say at least, at most, or both")
        .refine((b) => b.atLeast === undefined || b.atMost === undefined || b.atLeast <= b.atMost, "at least is more than at most, so it never holds"),
    }),
    bandNamed: z.strictObject({
      bandNamed: z.literal(true, { error: () => 'must be true: use { "not": { "bandNamed": true } } for unnamed' }),
    }),
    songs: z.strictObject({
      songs: z
        .strictObject({ atLeast: z.number().int().min(0).optional(), atMost: z.number().int().min(0).optional() })
        .refine((s) => s.atLeast !== undefined || s.atMost !== undefined, "must give atLeast, atMost or both")
        .refine((s) => s.atLeast === undefined || s.atMost === undefined || s.atLeast <= s.atMost, "atLeast is more than atMost, so it never holds"),
    }),
    ago: z.strictObject({
      ago: AgoTargetSchema,
      steps: z.number().int("must be a whole number, 0 or more").min(0, "must be a whole number, 0 or more"),
      of: Id.optional(),
    }),
    week: z.strictObject({
      week: z
        .strictObject({ atLeast: z.number().int().min(0).optional(), atMost: z.number().int().min(0).optional() })
        .refine((w) => w.atLeast !== undefined || w.atMost !== undefined, "must give atLeast, atMost or both")
        .refine((w) => w.atLeast === undefined || w.atMost === undefined || w.atLeast <= w.atMost, "atLeast is more than atMost, so it never holds"),
    }),
    day: z.strictObject({
      day: z
        .strictObject({ atLeast: z.number().int().min(0).optional(), atMost: z.number().int().min(0).optional() })
        .refine((d) => d.atLeast !== undefined || d.atMost !== undefined, "must give atLeast, atMost or both")
        .refine((d) => d.atLeast === undefined || d.atMost === undefined || d.atLeast <= d.atMost, "atLeast is more than atMost, so it never holds"),
    }),
    showNight: z.strictObject({
      showNight: z.literal(true, { error: () => "must be true" }),
    }),
    dayOver: z.strictObject({
      dayOver: z.literal(true, { error: () => "must be true" }),
    }),
    ran: z.strictObject({ ran: Id }),
    any: z.strictObject({ any: z.array(ConditionSchema).min(1, "must list at least one condition") }),
    not: z.strictObject({ not: ConditionSchema }),
  }),
);

export const EffectSchema: z.ZodType<Effect> = z.lazy(() =>
  named<Effect, (typeof EFFECT_NAMES)[number]>("effect", EFFECT_NAMES, {
    say: z
      .strictObject({ say: z.string(), by: Id.optional(), to: Id.optional(), gesture: GestureName.optional(), mood: MoodName.optional() })
      .refine((e) => e.to === undefined || e.by === undefined, { message: "to is for the protagonist's own lines: leave out by", path: ["to"] }),
    goTo: z.strictObject({ goTo: Id, at: FloorPoint.optional(), via: Id.optional() }),
    goBack: z.strictObject({ goBack: z.literal(true) }),
    enter: z.strictObject({ enter: Id, via: Id, to: FloorPoint.optional() }),
    exit: z.strictObject({ exit: Id, via: Id }),
    wait: z.strictObject({ wait: z.number().min(0) }),
    pickUp: z.strictObject({ pickUp: Id }),
    give: z.strictObject({ give: Id }),
    take: z.strictObject({ take: Id }),
    wear: z.strictObject({ wear: Id }),
    takeOff: z.strictObject({ takeOff: Id }),
    gather: z.strictObject({ gather: Name }),
    set: z.strictObject({ set: Id, to: FlagValue }),
    talk: z.strictObject({ talk: Id }),
    changeStat: z.strictObject({
      changeStat: Id,
      by: z.union([
        z.number(),
        z.strictObject({ stat: Id, times: z.number().optional(), plus: z.number().optional(), max: z.number().optional() }),
      ]),
    }),
    reachGoal: z.strictObject({ reachGoal: Id }),
    addGoal: z.strictObject({ addGoal: Id }),
    move: z.strictObject({ move: Id, to: FloorPoint, from: FloorPoint.optional(), run: z.literal(true, { error: () => "must be true" }).optional() }),
    hide: z.strictObject({ hide: z.literal("player") }),
    show: z.strictObject({ show: z.literal("player"), at: FloorPoint.optional() }),
    zoom: z.strictObject({ zoom: Id }),
    zoomOut: z.strictObject({ zoomOut: z.literal(true) }),
    closeChat: z.strictObject({ closeChat: z.literal(true) }),
    sound: z.strictObject({ sound: SoundId("sfx") }),
    music: z.strictObject({ music: SoundId("music").nullable(), ms: z.number().min(0, "A cross-fade takes 0 ms or more").optional() }),
    showRanking: z.strictObject({ showRanking: Id }),
    fade: z.strictObject({ fade: z.enum(["out", "in"]), ms: z.number().positive("A fade takes more than 0 ms").optional(), colour: z.enum(["black", "white"]).optional() }),
    smoke: z.strictObject({ smoke: z.array(Id).min(1, "Smoke covers at least one hotspot"), ms: z.number().positive("Smoke takes more than 0 ms").optional() }),
    chat: z.strictObject({ chat: Id }),
    face: z.strictObject({ face: z.union([FloorPoint, z.literal("player"), z.literal("camera")]), by: Id }),
    hold: z.strictObject({ hold: Id, by: Id.optional(), state: PropState.optional() }),
    putAway: z.strictObject({ putAway: z.literal(true), by: Id.optional() }),
    compose: z
      .strictObject({
        compose: z.number().int().min(1),
        essentials: z.array(Id).optional(),
        spots: z.array(ComposeSpot),
        memories: z.literal(true, { error: () => "must be true: leave memories out for a met-based compose" }).optional(),
        quality: Id.optional(),
        needMore: NonEmptyText.optional(),
        onWritten: z.array(EffectSchema).optional(),
      })
      .superRefine((c, ctx) => {
        if (c.memories) {
          if (c.compose !== MEMORIES_PER_SONG) {
            ctx.addIssue({ code: "custom", message: `must be ${MEMORIES_PER_SONG} when memories is true`, path: ["compose"] });
          }
          if (c.essentials && c.essentials.length > 0) {
            ctx.addIssue({ code: "custom", message: "is not used when memories is true", path: ["essentials"] });
          }
        } else {
          if (c.essentials === undefined) {
            ctx.addIssue({ code: "custom", message: `name at least ${c.compose} essentials, one for each pick`, path: ["essentials"] });
          } else {
            if (new Set(c.essentials).size !== c.essentials.length) {
              ctx.addIssue({ code: "custom", message: "names a character or object twice", path: ["essentials"] });
            }
            if (c.essentials.length < c.compose) {
              ctx.addIssue({ code: "custom", message: `name at least ${c.compose} essentials, one for each pick`, path: ["essentials"] });
            }
          }
          if (c.quality !== undefined) {
            ctx.addIssue({ code: "custom", message: "goes only with memories: true", path: ["quality"] });
          }
          if (c.needMore !== undefined) {
            ctx.addIssue({ code: "custom", message: "goes only with memories: true", path: ["needMore"] });
          }
        }
        if (c.spots.length < c.compose) ctx.addIssue({ code: "custom", message: `give at least ${c.compose} spots, one for each pick`, path: ["spots"] });
        c.onWritten?.forEach((eff, i) => {
          if ("compose" in eff) {
            ctx.addIssue({ code: "custom", message: "cannot nest a compose inside onWritten", path: ["onWritten", i] });
          }
          if ("pickUp" in eff) {
            ctx.addIssue({ code: "custom", message: "goes only in a hotspot's interactions", path: ["onWritten", i] });
          }
        });
      }),
    sing: z.strictObject({ sing: z.string(), with: Id.optional(), along: Id.optional(), chorus: z.literal(true).optional() }),
    dollyZoom: z.strictObject({ dollyZoom: Id, ms: z.number().positive("A dolly zoom takes more than 0 ms").optional() }),
    pullBack: z.strictObject({
      pullBack: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "A pull back names a scene camera cam_<name>: lowercase letters, digits and dashes"),
      ms: z.number().positive("A pull back takes more than 0 ms").optional(),
    }),
    expression: z.strictObject({ expression: z.enum(EXPRESSIONS), by: Id.optional() }),
    announce: z.strictObject({ announce: z.string().trim().min(1, "A call-out says something"), at: Id }),
    caption: z.strictObject({ caption: z.string().trim().min(1, "A title card says something"), ms: z.number().positive("A title card stays up more than 0 ms").optional() }),
    snap: z.strictObject({ snap: z.string().trim().min(1, "A print has something written under it"), ms: z.number().positive("A print stays up more than 0 ms").optional() }),
    enterWorld: z.strictObject({ enterWorld: Id }),
    // stay (Punland schema 1.84): the character ends the improvised conversation, not the player: no Leave until it sets off a trigger.
    converse: z.strictObject({ converse: Id, at: Id.optional(), play: Play, stay: z.literal(true).optional() }),
    ask: z.strictObject({ ask: Id }),
    learn: z.strictObject({ learn: Id }),
    join: z.strictObject({ join: Id, as: Id }),
    leave: z.strictObject({ leave: Id }),
    gesture: z.strictObject({ gesture: GestureName, by: Id.optional() }),
    perform: z.strictObject({ perform: oneOf(PERFORMANCES).nullable(), by: Id.optional() }),
    sit: z.strictObject({ sit: SeatId, by: Id.optional() }),
    stand: z.strictObject({ stand: z.literal(true), by: Id.optional() }),
    lie: z.strictObject({ lie: SeatId, stay: z.string().trim().min(1, "A stay line says something").optional(), allow: z.array(Id).optional() }),
    propState: z.strictObject({ propState: PropState, at: PlaceId }),
    closeWeek: z.strictObject({ closeWeek: z.literal(true) }),
    nameBand: z.strictObject({ nameBand: z.literal(true, { error: () => "must be true" }) }),
    recruitCard: z.strictObject({ recruitCard: Id }),
    showArticle: z.strictObject({ showArticle: z.literal(true, { error: () => "must be true" }) }),
    arrangeComplaints: z.strictObject({ arrangeComplaints: z.literal(true, { error: () => "must be true" }) }),
    lookout: z.strictObject({ lookout: z.literal(true, { error: () => "must be true" }) }),
    startDay: z.strictObject({ startDay: z.literal(true, { error: () => "must be true" }) }),
    endDay: z.strictObject({ endDay: z.literal(true, { error: () => "must be true" }) }),
    sleep: z.strictObject({ sleep: z.literal(true, { error: () => "must be true" }) }),
    connect: z
      .strictObject({
        connect: z
          .array(
            z.strictObject({
              id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "must be lowercase-kebab-case"),
              name: NonEmptyText,
              picture: z.string().regex(/^pictures\/[a-z0-9-]+\/[a-z0-9-]+\.webp$/, "must be the path of a .webp under pictures/, e.g. pictures/detectives-office/fridge.webp").optional(),
              socket: z.enum(SOCKET_SHAPES, { error: () => `must be one of ${SOCKET_SHAPES.join(", ")}` }).optional(),
              cable: z.enum(CABLE_COLOURS, { error: () => `must be one of ${CABLE_COLOURS.join(", ")}` }).optional(),
              // What the board's teller says about the photo as the player picks it up (Punland schema 1.80).
              says: NonEmptyText.max(140, "must be at most 140 characters").optional(),
              // A photo not found yet (Punland schema 1.95): up only while `when` holds, else an empty
              // slot with `missing` pencilled in, and the board adds the `hunt` goal.
              when: z.array(ConditionSchema).optional(),
              missing: NonEmptyText.max(140, "must be at most 140 characters").optional(),
              hunt: Id.optional(),
            }),
          )
          .min(2, "must list at least two pins"),
        look: z.literal("cables", { error: () => 'must be "cables" (leads and sockets), or left out' }).optional(),
        shuffle: z.literal(true, { error: () => "must be true, or left out" }).optional(),
        onWrong: NonEmptyText.optional(),
        onRight: NonEmptyText.optional(),
        chart: z.literal(true, { error: () => "must be true, or left out" }).optional(),
        links: z.array(z.tuple([z.string(), z.string()])).min(1, "must list at least one link"),
        onSolved: z.array(EffectSchema).optional(),
        check: z.literal("end", { error: () => 'must be "end" (judge the strings once all are tied), or left out' }).optional(),
        cards: z
          .array(
            z.strictObject({
              id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "must be lowercase-kebab-case"),
              text: NonEmptyText.max(120, "must be at most 120 characters"),
              // What the board's teller says as two photos that prove the card are tied (Punland schema 1.81).
              says: NonEmptyText.max(140, "must be at most 140 characters").optional(),
            }),
          )
          .min(1, "must list at least one card")
          .optional(),
        story: z
          .strictObject({
            by: Id,
            right: z.array(NonEmptyText).min(1, "must list at least one line"),
            wrong: z.array(NonEmptyText).min(1, "must list at least one line"),
          })
          .optional(),
        middle: z
          .strictObject({
            name: NonEmptyText,
            picture: z.string().regex(/^pictures\/[a-z0-9-]+\/[a-z0-9-]+\.webp$/, "must be the path of a .webp under pictures/, e.g. pictures/detectives-office/fridge.webp"),
          })
          .optional(),
      })
      .superRefine((c, ctx) => {
        const photos = c.connect.map((p) => p.id);
        const cables = c.look === "cables";
        c.connect.forEach((p, i) => {
          if (!cables && p.picture === undefined) ctx.addIssue({ code: "custom", message: "is needed: every pin on a board of photos has one", path: ["connect", i, "picture"] });
          if (!cables && p.socket !== undefined) ctx.addIssue({ code: "custom", message: 'needs look "cables": only a patch bay has sockets', path: ["connect", i, "socket"] });
          for (const key of ["when", "missing", "hunt"] as const) {
            if (p[key] === undefined) continue;
            if (c.cards === undefined) ctx.addIssue({ code: "custom", message: "needs cards: only a deduction board has missing photos", path: ["connect", i, key] });
            else if (key !== "when" && p.when === undefined) ctx.addIssue({ code: "custom", message: 'needs "when": the conditions the photo is up under', path: ["connect", i, key] });
          }
          if (p.cable !== undefined && (!cables || p.socket !== undefined))
            ctx.addIssue({ code: "custom", message: 'is only for a lead (a pin with no socket) on a look "cables" board', path: ["connect", i, "cable"] });
        });
        if (cables && (c.connect.every((p) => p.socket) || c.connect.every((p) => !p.socket)))
          ctx.addIssue({ code: "custom", message: "must have both leads and sockets (a pin with a socket shape) on a cables board", path: ["connect"] });
        if (cables && c.cards !== undefined) ctx.addIssue({ code: "custom", message: "is not for a board with cards", path: ["look"] });
        if (!cables && c.chart) ctx.addIssue({ code: "custom", message: 'needs look "cables": only a patch bay has a hook-up chart', path: ["chart"] });
        if (!cables && c.shuffle) ctx.addIssue({ code: "custom", message: 'needs look "cables": only a patch bay\'s sockets shuffle', path: ["shuffle"] });
        if (c.cards !== undefined) {
          if (c.onWrong !== undefined) ctx.addIssue({ code: "custom", message: "needs a board judged as strings are tied, not one with cards", path: ["onWrong"] });
          if (c.onRight !== undefined) ctx.addIssue({ code: "custom", message: "needs a board judged as strings are tied, not one with cards", path: ["onRight"] });
        }
        const cardIds = (c.cards ?? []).map((card) => card.id);
        const ids = [...photos, ...cardIds];
        ids.forEach((id, i) => {
          if (ids.indexOf(id) !== i) {
            const path = i < photos.length ? ["connect", i, "id"] : ["cards", i - photos.length, "id"];
            ctx.addIssue({ code: "custom", message: `"${id}" is another pin's or card's id too`, path });
          }
        });
        if (c.cards !== undefined) {
          if (c.story === undefined) ctx.addIssue({ code: "custom", message: "is needed with cards: who tells the story the strings make", path: ["story"] });
          if (c.check !== undefined) ctx.addIssue({ code: "custom", message: "is not needed with cards: a board with cards is judged when its story is told", path: ["check"] });
          photos.forEach((id, i) => {
            if (!c.links.some((l) => l.includes(id))) ctx.addIssue({ code: "custom", message: `"${id}" belongs with no card: give it a link`, path: ["connect", i] });
          });
          cardIds.forEach((id, i) => {
            if (!c.links.some((l) => l.includes(id))) ctx.addIssue({ code: "custom", message: `"${id}" has no photo: give it a link`, path: ["cards", i] });
          });
        } else {
          if (c.story !== undefined) ctx.addIssue({ code: "custom", message: "needs cards: only a board of photos and cards tells a story", path: ["story"] });
          if (c.middle !== undefined) ctx.addIssue({ code: "custom", message: "needs cards: only a board of photos and cards has a middle photo", path: ["middle"] });
        }
        const seen = new Set<string>();
        c.links.forEach(([a, b], i) => {
          [a, b].forEach((end, j) => {
            if (!ids.includes(end)) ctx.addIssue({ code: "custom", message: `"${end}" is not one of the board's pins`, path: ["links", i, j] });
          });
          if (a === b) ctx.addIssue({ code: "custom", message: "must be two different pins", path: ["links", i] });
          else if (c.cards !== undefined && ids.includes(a) && ids.includes(b) && cardIds.includes(a) === cardIds.includes(b)) {
            ctx.addIssue({ code: "custom", message: "must be a photo and a card", path: ["links", i] });
          }
          const key = [a, b].sort().join(" ");
          if (seen.has(key)) ctx.addIssue({ code: "custom", message: "ties the same two pins as another link", path: ["links", i] });
          seen.add(key);
        });
        c.onSolved?.forEach((eff, i) => {
          if ("connect" in eff) ctx.addIssue({ code: "custom", message: "cannot open another string board inside onSolved", path: ["onSolved", i] });
        });
      }),
    prompt: z
      .strictObject({
        prompt: NonEmptyText,
        options: z
          .array(z.strictObject({ text: NonEmptyText, when: z.array(ConditionSchema).optional(), effects: z.array(EffectSchema) }))
          .min(1, "must list at least one option"),
      })
      .superRefine((p, ctx) => {
        p.options.forEach((option, o) =>
          option.effects.forEach((eff, i) => {
            if ("prompt" in eff) ctx.addIssue({ code: "custom", message: "cannot open another prompt inside a prompt", path: ["options", o, "effects", i] });
          }),
        );
      }),
  }),
);

const Conditions = z.array(ConditionSchema);
const Effects = z.array(EffectSchema);
const Reaction = z.strictObject({ when: Conditions.optional(), effects: Effects });

const Interaction = z
  .strictObject({
    verb: z.enum(VERBS),
    item: Id.optional(),
    when: Conditions.optional(),
    effects: Effects,
    /** The clip the player plays once as it runs, in place of the one the engine picks (schema 1.41). */
    clip: oneOf(INTERACT_CLIPS).optional(),
  })
  .superRefine((interaction, ctx) => {
    if (interaction.verb === "use" && interaction.item === undefined) {
      ctx.addIssue({ code: "custom", message: "a use interaction needs the item it uses", path: ["item"] });
    }
    if (interaction.verb !== "use" && interaction.item !== undefined) {
      ctx.addIssue({ code: "custom", message: "only a use interaction has an item", path: ["item"] });
    }
  });

/** Shared becomes/afterMs check for a prop placed on a scene `place_<at>` node. */
function checkBecomesAfterMs(prop: { becomes?: string; afterMs?: number }, ctx: z.RefinementCtx) {
  if (prop.becomes !== undefined && prop.afterMs === undefined) {
    ctx.addIssue({ code: "custom", message: "is required with becomes", path: ["afterMs"] });
  } else if (prop.afterMs !== undefined && prop.becomes === undefined) {
    ctx.addIssue({ code: "custom", message: "goes only with becomes", path: ["afterMs"] });
  }
}

/** A prop left on a `place_<at>` node by a patrol stop (`PatrolStop.putDown`, Punland schema 1.45). */
const PutDownProp = z
  .strictObject({
    object: Id,
    at: PlaceId,
    state: PropState.optional(),
    becomes: PropState.optional(),
    afterMs: z.number().positive("must be more than 0").optional(),
  })
  .superRefine(checkBecomesAfterMs);
export type PutDownProp = z.infer<typeof PutDownProp>;

/**
 * A prop placed on a `place_<at>` node of a room's scene when entered (`Room.props`, Punland
 * schema 1.45; `presentWhen` schema 1.56).
 */
const RoomProp = z
  .strictObject({
    object: Id,
    at: PlaceId,
    state: PropState.optional(),
    becomes: PropState.optional(),
    afterMs: z.number().positive("must be more than 0").optional(),
    presentWhen: Conditions.optional(),
  })
  .superRefine(checkBecomesAfterMs);
export type RoomProp = z.infer<typeof RoomProp>;

/**
 * What a character on its rounds may busy itself with at each point (Punland's PATROL_CLIPS):
 * `use` and `pickup` once now and then, from schema 1.38 a gesture now and then, `lean` (a loop
 * while standing), or (schema 1.56) a seated clip (`eat`, `drink`, `chat`, `laugh`).
 */
export const PATROL_CLIPS = ["use", "pickup", "lean", ...SEATED_CLIPS, ...GESTURES] as const;
export type PatrolClip = (typeof PATROL_CLIPS)[number];

/** Single-occupancy queue configuration on a patrol/errand stop (Punland schema 1.60). */
const QueueConfig = z
  .strictObject({
    id: NonEmptyText.optional(),
    spacing: z.number().positive("must be more than 0").optional(),
    max: z.number().int("must be a whole number of at least 1").min(1, "must be a whole number of at least 1").optional(),
    behind: FloorPoint.refine((pt) => Math.hypot(pt.x, "z" in pt ? pt.z : pt.y) >= 1e-6, "must be a non-zero direction").optional(),
    cashier: Id.optional(),
    cashierClip: z.enum(PATROL_CLIPS).optional(),
  })
  .superRefine((q, ctx) => {
    if (q.cashierClip !== undefined && q.cashier === undefined) {
      ctx.addIssue({ code: "custom", message: "goes only with cashier", path: ["cashierClip"] });
    }
  });
export type QueueConfig = z.infer<typeof QueueConfig>;

/** A responder character who plays a clip when a character arrives at a stop (Punland schema 1.60). */
const StopCounterpart = z.strictObject({
  character: Id,
  clip: z.enum(PATROL_CLIPS),
});
export type StopCounterpart = z.infer<typeof StopCounterpart>;

/**
 * A stop of a character's rounds or errand (Punland #412, schema 1.29; seated clips and held
 * state 1.56; table service `place`/`orders`/`consumeMs` 1.59; `seats`/`pauseMs`/`heldState`/
 * `queue`/`counterpart` 1.60).
 */
const PatrolStop = z
  .strictObject({
    at: FloorPoint,
    clip: z.enum(PATROL_CLIPS).optional(),
    /** Where it turns to there: a floor point of the room, or the camera; the back of the room when left out (schema 1.38). */
    faces: Facing.optional(),
    /** A seat of the scene it sits on while it stops there, `at` being the seat's front (schema 1.39). Only with a seated clip or none. */
    seat: SeatId.optional(),
    /** Candidate seats of the scene: claims an unclaimed seat at this stop (schema 1.60). Not with `seat` or a non-seated clip. */
    seats: SeatList.optional(),
    /** Per-stop pause duration in ms, overriding `patrol.pauseMs` (schema 1.60). */
    pauseMs: z.number().min(0, "must not be less than 0").optional(),
    /** Table or bar place paired with this stop's seat or leaning spot (schema 1.59). */
    place: PlaceId.optional(),
    /** Objects this customer orders on arriving at this stop (schema 1.59). */
    orders: z.array(Id).min(1, "must have at least one object id").optional(),
    /** Time in ms for each ordered prop to go full -> half -> empty (schema 1.59). */
    consumeMs: z.number().positive("must be more than 0").optional(),
    /** Object held on arrival: an object id, or `{ object, state? }` (schema 1.56). */
    hold: z.union([Id, HeldProp]).optional(),
    /** Optional `state_<name>` variant for a string `hold` (schema 1.56); use either this or `hold.state`. */
    state: PropState.optional(),
    /** Updates the `state_<name>` variant of the currently held object, or `"next"` to step (schema 1.60). */
    heldState: z.union([z.literal("next"), PropState]).optional(),
    /** Single-occupancy queue at this stop (schema 1.60). */
    queue: z.union([z.literal(true), QueueConfig]).optional(),
    /** Responder character who plays a clip when this stop is reached (schema 1.60). */
    counterpart: StopCounterpart.optional(),
    putAway: z.literal(true).optional(),
    /** Leaves the held prop standing on the room scene's `place_<at>` node (schema 1.45). */
    putDown: PutDownProp.optional(),
    /** Picks up whatever prop stands on `place_<id>` into its hands (schema 1.45). */
    pickUp: PlaceId.optional(),
    /** Sets the state of the prop standing on `place_<at>` (schema 1.45). */
    propState: PropStateChange.optional(),
  })
  .superRefine((stop, ctx) => {
    if (stop.state !== undefined) {
      if (stop.hold === undefined) {
        ctx.addIssue({ code: "custom", message: "goes only with hold", path: ["state"] });
      } else if (typeof stop.hold === "object" && stop.hold.state !== undefined) {
        ctx.addIssue({ code: "custom", message: "use either hold.state or state, not both", path: ["state"] });
      }
    }
    if (stop.seat !== undefined && stop.clip !== undefined && !isSeatedClip(stop.clip)) {
      ctx.addIssue({ code: "custom", message: "a stop where the character sits has no clip of its own", path: ["seat"] });
    }
    if (stop.seats !== undefined) {
      if (stop.seat !== undefined) {
        ctx.addIssue({ code: "custom", message: "use either seat or seats, not both", path: ["seats"] });
      } else if (stop.clip !== undefined && !isSeatedClip(stop.clip)) {
        ctx.addIssue({ code: "custom", message: "a stop where the character sits has no clip of its own", path: ["seats"] });
      }
    }
    if (stop.orders !== undefined && stop.seat === undefined && stop.seats === undefined && stop.place === undefined) {
      ctx.addIssue({ code: "custom", message: "requires seat or place so the server knows which place to serve", path: ["orders"] });
    }
    if (stop.consumeMs !== undefined && stop.orders === undefined) {
      ctx.addIssue({ code: "custom", message: "goes only with orders", path: ["consumeMs"] });
    }
    if (stop.hold !== undefined && stop.putAway) {
      ctx.addIssue({ code: "custom", message: "a stop puts away what the character holds, so it can't also hold something", path: ["putAway"] });
    }
    if (stop.putDown !== undefined && (stop.hold !== undefined || stop.putAway || stop.pickUp !== undefined)) {
      ctx.addIssue({ code: "custom", message: "puts down what it holds, so not at a stop that also holds, picks up or puts away", path: ["putDown"] });
    }
    if (stop.pickUp !== undefined && (stop.hold !== undefined || stop.putAway)) {
      ctx.addIssue({ code: "custom", message: "picks up a prop, so not at a stop that also holds or puts away", path: ["pickUp"] });
    }
    if (stop.heldState !== undefined && (stop.putAway || stop.putDown !== undefined)) {
      ctx.addIssue({ code: "custom", message: "changes the held object state, so not at a stop that puts it away or down", path: ["heldState"] });
    }
    if (stop.queue !== undefined && (stop.seat !== undefined || stop.seats !== undefined)) {
      ctx.addIssue({ code: "custom", message: "cannot be combined with seat or seats", path: ["queue"] });
    }
  });
export type PatrolStop = z.infer<typeof PatrolStop>;
/** A point of a character's rounds: a bare point on the floor, or a stop with more to it. */
export type PatrolPoint = FloorPoint | PatrolStop;

/** Normalizes a patrol stop's `hold` (object id or `{ object, state? }`, plus optional sibling `state`). */
export function heldOf(stop: Pick<PatrolStop, "hold" | "state">): HeldProp | undefined {
  if (stop.hold === undefined) return undefined;
  if (typeof stop.hold === "string") {
    return stop.state !== undefined ? { object: stop.hold, state: stop.state } : { object: stop.hold };
  }
  const state = stop.hold.state ?? stop.state;
  return state !== undefined ? { object: stop.hold.object, state } : { object: stop.hold.object };
}

const PatrolPointSchema: z.ZodType<PatrolPoint> = z.unknown().transform((value, ctx): PatrolPoint =>
  typeof value === "object" && value !== null && "at" in value ? parseAs(PatrolStop, value, ctx) : parseAs(FloorPoint, value, ctx),
);

/** A seeded `{ pick, from, heldStates? }` stop pool inside a patrol or errand (Punland schema 1.60). */
const PatrolPool = z
  .strictObject({
    pick: z.number().int("must be a whole number of at least 1").min(1, "must be a whole number of at least 1"),
    from: z.array(PatrolPointSchema).min(1, "must have at least one stop to pick from"),
    heldStates: z.array(PropState).min(1, "must list at least one prop state").optional(),
  })
  .superRefine((pool, ctx) => {
    if (pool.pick > pool.from.length) {
      ctx.addIssue({
        code: "custom",
        message: `cannot pick ${pool.pick} from only ${pool.from.length} stop${pool.from.length === 1 ? "" : "s"}`,
        path: ["pick"],
      });
    }
  });
export type PatrolPool = z.infer<typeof PatrolPool>;

/** One entry in `Patrol.path`: a bare point, a stop, or a seeded stop pool (schema 1.60). */
export type PatrolEntry = PatrolPoint | PatrolPool;

/** Whether a `PatrolEntry` is a seeded `{ pick, from }` stop pool (schema 1.60). */
export function isPatrolPool(entry: PatrolEntry): entry is PatrolPool {
  return "pick" in entry && "from" in entry;
}

/** Whether a `PatrolEntry` is a stop (has `at`) rather than a bare point or pool. */
export function isPatrolStop(point: PatrolEntry): point is PatrolStop {
  return "at" in point;
}

/** Where on the floor a point of a character's rounds is. */
export function patrolPointAt(point: PatrolPoint): FloorPoint {
  return isPatrolStop(point) ? point.at : point;
}

/** Iterates every point/stop in a patrol path, including stops nested inside `{ pick, from }` pools. */
export function patrolPointsOf(patrol: Patrol | undefined): { point: PatrolPoint; path: Path }[] {
  if (!patrol) return [];
  const out: { point: PatrolPoint; path: Path }[] = [];
  patrol.path.forEach((entry, i) => {
    if (isPatrolPool(entry)) {
      entry.from.forEach((point, j) => out.push({ point, path: ["path", i, "from", j] }));
    } else {
      out.push({ point: entry, path: ["path", i] });
    }
  });
  return out;
}

const PatrolEntrySchema: z.ZodType<PatrolEntry> = z.unknown().transform((value, ctx): PatrolEntry => {
  if (typeof value === "object" && value !== null && ("pick" in value || "from" in value)) {
    return parseAs(PatrolPool, value, ctx);
  }
  return parseAs(PatrolPointSchema, value, ctx);
});

const Patrol = z.strictObject({
  path: z.array(PatrolEntrySchema).min(1, "a patrol needs at least one point to walk to"),
  /** One-shot errand mode: walk the stops once per visit instead of looping (schema 1.60). */
  once: z.literal(true, { error: () => "must be true" }).optional(),
  pauseMs: z.number().min(0).optional(),
  clip: z.enum(PATROL_CLIPS).optional(),
});
export type Patrol = z.infer<typeof Patrol>;

/** A service station (`from` or `back`) in a server's `serves` config (Punland schema 1.59). */
const ServiceStop = z.strictObject({
  at: FloorPoint,
  place: PlaceId.optional(),
  faces: Facing.optional(),
});
export type ServiceStop = z.infer<typeof ServiceStop>;
const ServicePoint = z.union([PlaceId, ServiceStop]);
export type ServicePoint = z.infer<typeof ServicePoint>;

/** One table or bar place a server looks after (Punland schema 1.59). */
const TableStop = z.strictObject({
  place: PlaceId,
  at: FloorPoint,
  faces: Facing.optional(),
});
export type TableStop = z.infer<typeof TableStop>;
const ServiceTable = z.union([PlaceId, TableStop]);
export type ServiceTable = z.infer<typeof ServiceTable>;

/** The `PlaceId` named by a `ServicePoint`, if any. */
export function servicePointPlace(point: ServicePoint): string | undefined {
  return typeof point === "string" ? point : point.place;
}

/** The `PlaceId` of a `ServiceTable` entry. */
export function serviceTablePlace(table: ServiceTable): string {
  return typeof table === "string" ? table : table.place;
}

/** Table or bar service config on a server character (Punland schema 1.59). */
const Serves = z
  .strictObject({
    from: ServicePoint,
    tables: z.array(ServiceTable).min(1, "must have at least one table place"),
    back: ServicePoint.optional(),
    tray: Id.optional(),
    capacity: z.number().int("must be a whole number of at least 1").min(1, "must be a whole number of at least 1").optional(),
  })
  .superRefine((serves, ctx) => {
    const seen = new Set<string>();
    serves.tables.forEach((entry, i) => {
      const place = serviceTablePlace(entry);
      if (seen.has(place)) {
        ctx.addIssue({ code: "custom", message: `place "${place}" is listed more than once`, path: ["tables", i] });
      }
      seen.add(place);
    });
  });
export type Serves = z.infer<typeof Serves>;

/**
 * A character that comes and goes (Punland scenes spec, "Townsfolk come and go", schema 1.18): it
 * walks in from `from` (a door, on the room's 3D floor) to where it stands, stays about `stayMs`
 * (45000 when left out), walks back out to `from` and is away about `awayMs` (30000), and again.
 * Optional `with` names companion characters who visit together as a group (schema 1.60).
 */
const Visit = z
  .strictObject({
    from: FloorPoint.optional(),
    /** The door hotspot of the room it comes in and goes out by, in place of `from` (schema 1.40). */
    via: Id.optional(),
    stayMs: z.number().min(0).optional(),
    awayMs: z.number().min(0).optional(),
    /** Companion characters who arrive and leave together with this character (schema 1.60). */
    with: z.array(Id).min(1, "must list at least one character").optional(),
  })
  .superRefine((visit, ctx) => {
    if (visit.from === undefined && visit.via === undefined) ctx.addIssue({ code: "custom", message: "say where it comes in: a floor point (from) or a door (via)", path: ["from"] });
    const seen = new Set<string>();
    visit.with?.forEach((charId, i) => {
      if (seen.has(charId)) ctx.addIssue({ code: "custom", message: `lists "${charId}" twice`, path: ["with", i] });
      seen.add(charId);
    });
  });
export type Visit = z.infer<typeof Visit>;

const EntityHotspot = z.strictObject({
  id: Id,
  /** Its own name, which overrides its character's or object's; left out, it is called by theirs. */
  name: Name.optional(),
  verb: z.string(),
  target: z
    .strictObject({
      entity: Id,
      at: FloorPoint,
      /**
       * Where a character looks while idle: a floor point of the room, or the camera (as when left
       * out). It turns to the player to talk, then back (schema 1.32). Not for an object.
       */
      faces: Facing.optional(),
      patrol: Patrol.optional(),
      /** Table or bar service config on a server character (schema 1.59). Replaces `patrol`. */
      serves: Serves.optional(),
      pose: z.enum(POSES).optional(),
      /** The seat of the scene it sits on (schema 1.39), with a seated pose or none: the `<id>` of its `seat_<id>` node. */
      seat: SeatId.optional(),
      /** Candidate seats of the scene: claims an unclaimed seat on arrival (schema 1.60). Not with `seat`. */
      seats: SeatList.optional(),
      /** Seated upper-body loop played over `sit` while resting on a seat or with `pose: "sit"` (schema 1.56). */
      clip: oneOf(SEATED_CLIPS).optional(),
      visit: Visit.optional(),
      /** A door hotspot of the room it walks in through when its presentWhen comes to hold, and out by (schema 1.40). */
      via: Id.optional(),
      /**
       * Table or bar place paired with this character's seat or leaning spot (schema 1.59). On an
       * object, the place it stands on: the scene's `place_<id>`, e.g. a glass on a table, while
       * `at` stays the floor point the rules use (schema 1.71).
       */
      place: PlaceId.optional(),
      /** The `state_<name>` an object shows (schema 1.71), e.g. an empty pint. Only on an object. */
      state: PropState.optional(),
      /** Objects this customer orders once seated or leaning at the bar (schema 1.59). */
      orders: z.array(Id).min(1, "must have at least one object id").optional(),
      /** Time in ms for each ordered prop to go full -> half -> empty (schema 1.59). */
      consumeMs: z.number().positive("must be more than 0").optional(),
      /**
       * What a character has on (Punland schema 1.97): its model's `worn_<item>` nodes, each drawn
       * only while its `when` holds, e.g. a key round a dog's neck until the player has it. Only on a character.
       */
      wears: z.array(z.strictObject({ item: Id, when: Conditions.optional() })).min(1, "must name at least one item").optional(),
    })
    .superRefine((target, ctx) => {
      if (target.seat !== undefined && target.pose !== undefined && !isSeatedPose(target.pose)) {
        ctx.addIssue({ code: "custom", message: `is sat on, so not with the pose ${target.pose}`, path: ["seat"] });
      }
      if (target.seats !== undefined) {
        if (target.seat !== undefined) {
          ctx.addIssue({ code: "custom", message: "use either seat or seats, not both", path: ["seats"] });
        } else if (target.pose !== undefined && !isSeatedPose(target.pose)) {
          ctx.addIssue({ code: "custom", message: `is sat on, so not with the pose ${target.pose}`, path: ["seats"] });
        }
      }
      if (target.clip !== undefined) {
        if (target.seat === undefined && target.seats === undefined && target.pose !== "sit") {
          ctx.addIssue({ code: "custom", message: 'goes only on a seated placement (with seat, seats, or pose "sit")', path: ["clip"] });
        } else if (target.pose !== undefined && target.pose !== "sit") {
          ctx.addIssue({ code: "custom", message: `cannot be combined with pose "${target.pose}"`, path: ["clip"] });
        }
      }
      if (target.serves !== undefined && target.patrol !== undefined) {
        ctx.addIssue({ code: "custom", message: "replaces fixed rounds, so not with patrol", path: ["serves"] });
      }
      if (target.orders !== undefined && target.seat === undefined && target.seats === undefined && target.place === undefined) {
        ctx.addIssue({ code: "custom", message: "requires seat or place so the server knows which place to serve", path: ["orders"] });
      }
      if (target.consumeMs !== undefined && target.orders === undefined) {
        ctx.addIssue({ code: "custom", message: "goes only with orders", path: ["consumeMs"] });
      }
      target.visit?.with?.forEach((charId, i) => {
        if (charId === target.entity) {
          ctx.addIssue({ code: "custom", message: "cannot include the visiting character itself", path: ["visit", "with", i] });
        }
      });
    }),
  walkTo: FloorPoint,
  interactions: z.array(Interaction),
  presentWhen: Conditions.optional(),
  /**
   * Names it goes by as the player learns more (Punland schema 1.67): the first whose conditions
   * hold is what the player sees, else its name, e.g. "Door" until the flyer names whose it is.
   */
  names: z.array(z.strictObject({ when: Conditions, name: Name })).optional(),
  /** Looking at it opens a ranking's chart: places and names, the player's line highlighted (Punland ranking boards). */
  board: Id.optional(),
  /** How many places the board shows: 10 when left out. */
  size: z.number().int().min(1, "A board shows at least one place").optional(),
});

const NodeHotspot = z.strictObject({
  id: Id,
  name: Name,
  verb: z.string(),
  target: z.strictObject({ node: Id }),
  walkTo: FloorPoint,
  interactions: z.array(Interaction),
  presentWhen: Conditions.optional(),
  /**
   * A door (schema 1.40): the scene node swings open (its model's leaf_<node>, with spawn_<node>
   * behind it) for whoever goes through it, and a goTo in its own interactions walks the player through.
   */
  door: z.literal(true).optional(),
  /**
   * Names it goes by as the player learns more (Punland schema 1.67): the first whose conditions
   * hold is what the player sees, else its name, e.g. "Door" until the flyer names whose it is.
   */
  names: z.array(z.strictObject({ when: Conditions, name: Name })).optional(),
  /** Looking at it opens a ranking's chart: places and names, the player's line highlighted (Punland ranking boards). */
  board: Id.optional(),
  /** How many places the board shows: 10 when left out. */
  size: z.number().int().min(1, "A board shows at least one place").optional(),
});

/** Whether `value`, a hotspot as stored or sent, targets a character or an object. */
export const isEntityTarget = (value: unknown) => {
  const target: unknown = typeof value === "object" && value !== null ? Reflect.get(value, "target") : undefined;
  return typeof target === "object" && target !== null && "entity" in target;
};

/**
 * A hotspot on a character or an object (an entity hotspot) is called by that entity's name unless
 * it has a name of its own, which overrides it (four map pins, one entity, four places). A save
 * keeps an entity hotspot's name only when it differs from its entity's (lib/game/save-rules.ts),
 * so renaming the entity renames the hotspots that use its name. A hotspot on a part of the scene
 * (a node hotspot) needs its name.
 */
const Hotspot = z.unknown().transform((value, ctx): EntityHotspot | NodeHotspot =>
  isEntityTarget(value) ? parseAs(EntityHotspot, value, ctx) : parseAs(NodeHotspot, value, ctx),
);

/** `value`, a hotspot as stored or sent, without an entity hotspot's name (for a version that ignores what a read adds). */
export function withoutEntityName(value: unknown): unknown {
  if (!isEntityTarget(value)) return value;
  const { name: _name, ...rest } = value as Record<string, unknown>;
  return rest;
}

/** A piece of text gated by optional conditions: a game-wide `says` line (1.44), a trigger's `notYet` (1.46) or a character sheet part (1.53). */
const ConditionalText = z.strictObject({ when: Conditions.optional(), text: z.string() });
export type ConditionalText = z.infer<typeof ConditionalText>;

/**
 * Accepts either the structured list (`[{ when?, text }]`, Punland schema 1.53) or a legacy plain
 * string, normalizing a non-empty string into one unconditional entry and an empty string into `[]`.
 */
const SheetParts = z.preprocess(
  (value) => (typeof value === "string" ? (value.trim() ? [{ text: value }] : []) : value),
  z.array(ConditionalText),
);

/** The project's one `game` object: what manifest.json, the protagonist and game-wide `says` lines are made from. */
const GameSettings = z.strictObject({
  id: z.literal("game"),
  name: Name,
  start: z.strictObject({ room: Id, items: z.array(Id) }),
  protagonist: z.strictObject({ name: Name, model: Id }),
  /** Game-wide facts told to every character in dialogue while `when` holds (Punland schema 1.44). */
  says: z.array(ConditionalText).optional(),
});

const Item = z.strictObject({
  id: Id,
  name: Name,
  noUse: Name,
  /** The object model the bag shows it by (Punland #456, schema 1.33): left out, object/<its id> if there is one, else its icon. */
  model: Id.optional(),
  /**
   * The item is an instant photo of this picture (Punland schema 1.98): shown over the room as a
   * print, developing, as it goes into the bag, and by its picture in the bag.
   */
  photo: z.string().regex(/^pictures\/[a-z0-9-]+\/[a-z0-9-]+\.webp$/, "must be the path of a .webp under pictures/, e.g. pictures/detectives-office/paw-print.webp").optional(),
  uses: z.array(z.strictObject({ item: Id, when: Conditions.optional(), effects: Effects })).optional(),
  onUse: z.array(Reaction).optional(),
});

const Flag = z.strictObject({ id: Id, description: z.string().optional() });

/**
 * A score the rules change and test; a hidden one works the same but the player never sees it
 * (Punland schema 1.19). A computed one (sumOf, Punland schema 1.20) is always the sum
 * of other stats: it has no start, and nothing changes it but they.
 */
/**
 * How the townsfolk notice the player by a stat, his fame (Punland schema 1.85): below `from` no
 * one turns to look at him as he walks by, at `full` everyone does, a growing share between, and
 * no one while `when` fails (a disguise, an act where nobody knows him).
 */
const StatNotice = z.strictObject({ from: z.number(), full: z.number(), when: z.array(z.lazy(() => ConditionSchema)).optional() });

const Stat = z
  .strictObject({
    id: Id,
    name: Name,
    start: z.number().optional(),
    sumOf: z.array(Id).min(1).optional(),
    hidden: z.boolean().optional(),
    notice: StatNotice.optional(),
    /** Per carried item, what it adds to the stat while the player carries it, e.g. its weight (Punland schema 1.93). */
    plusCarried: z.record(Id, z.number()).optional(),
  })
  .superRefine((stat, ctx) => {
    if (stat.plusCarried !== undefined && stat.sumOf !== undefined) ctx.addIssue({ code: "custom", message: "a stat that is the sum of other stats can't add what is carried: give plusCarried to one of its parts", path: ["plusCarried"] });
    if (stat.notice && !(stat.notice.full > stat.notice.from)) ctx.addIssue({ code: "custom", message: `notice.full must be more than notice.from (${stat.notice.from})`, path: ["notice", "full"] });
    if (stat.sumOf === undefined && stat.start === undefined) ctx.addIssue({ code: "custom", message: "a stat needs a start, unless it is the sum of other stats", path: ["start"] });
    if (stat.sumOf !== undefined && stat.start !== undefined) ctx.addIssue({ code: "custom", message: "a stat that is the sum of other stats has no start of its own", path: ["start"] });
    stat.sumOf?.forEach((id, i) => {
      if (id === stat.id) ctx.addIssue({ code: "custom", message: `stat "${id}" can't be part of its own sum`, path: ["sumOf", i] });
      if (stat.sumOf!.indexOf(id) !== i) ctx.addIssue({ code: "custom", message: `stat "${id}" is listed twice`, path: ["sumOf", i] });
    });
  });

/** Non-negative integer (0, 1, 2…). */
const NonNegInt = z.number().int("must be a whole number, 0 or more").min(0, "must be a whole number, 0 or more");

/** When a hint step unlocks: story steps since shown and/or asks to any hint-giver (Punland schema 1.55, #553). */
const HintAfter = z
  .strictObject({
    steps: NonNegInt.optional(),
    asks: NonNegInt.optional(),
  })
  .superRefine((after, ctx) => {
    if (after.steps === undefined && after.asks === undefined) {
      ctx.addIssue({ code: "custom", message: "must give steps, asks or both" });
    }
  });
export type HintAfter = z.infer<typeof HintAfter>;

/** One step in a goal's or deal's hint ladder (Punland schema 1.55, #553). */
const HintStep = z.strictObject({
  after: HintAfter,
  text: NonEmptyText,
});
export type HintStep = z.infer<typeof HintStep>;

/**
 * An objective. A parent is reached once all its children are, or by a reachGoal aimed at it. A
 * hidden goal does not show until an effect adds or reaches it, and still counts toward its act's end.
 */
/** Visual icon categories for objectives in the goals panel (Punland #1224). */
export const GOAL_ICONS = [
  "flag",
  "star",
  "music",
  "guitar",
  "stage",
  "band",
  "map",
  "chat",
  "ask",
  "gear",
  "key",
  "clue",
  "online",
  "ticket",
  "heart",
] as const;
export type GoalIcon = (typeof GOAL_ICONS)[number];

export interface Goal {
  id: string;
  name: string;
  /** Optional short handwritten-style sub-note from Paws shown underneath the goal title in the objectives panel. */
  note?: string;
  /** Optional visual icon category shown beside the goal in the objectives panel. */
  icon?: GoalIcon;
  /**
   * What the goal is about, in a sentence or two (Punland schema 1.88): shown when the player points
   * at it in the goals panel, or clicks or taps it. Never the solution: that is for its hints.
   */
  description?: string;
  hidden?: boolean;
  goals?: Goal[];
  /** Goals of the same act this one opens once reached: each is added, as an addGoal would. */
  opens?: string[];
  /**
   * What reaching it does, written once (Punland's goal `onReach`, schema 1.13): however the goal
   * is reached, the first reaction whose conditions hold runs. It may go to another room.
   */
  onReach?: Reaction[];
  /** How the player asks about it while open (Punland schema 1.31): their words, or false for never. */
  ask?: string | false;
  /**
   * Hint ladder for this goal (Punland schema 1.55, #553): steps unlocked after story steps
   * since the goal appeared or repeated asks to hint-givers.
   */
  hints?: HintStep[];
}

const GoalSchema: z.ZodType<Goal> = z.lazy(() =>
  z.strictObject({
    id: Id,
    name: Name,
    /** Optional short handwritten-style sub-note from Paws shown underneath the goal title in the objectives panel. */
    note: z.string().min(1, "a note can't be empty: leave it out").optional(),
    /** Optional visual icon category shown beside the goal in the objectives panel. */
    icon: z.enum(GOAL_ICONS).optional(),
    /** What the goal is about, shown in the goals panel on hover or a click (Punland schema 1.88). */
    description: z.string().min(1, "a description can't be empty: leave it out").optional(),
    hidden: z.boolean().optional(),
    goals: z.array(GoalSchema).optional(),
    opens: z.array(Id).optional(),
    onReach: z.array(Reaction).optional(),
    /**
     * How the player asks characters about the goal while it is open (Punland schema 1.31): their
     * words, or false to keep it out of chats. Left out, the player asks about it by its name.
     */
    ask: z.union([z.string().min(1, "the words to ask with can't be empty: leave ask out to ask by the goal's name"), z.literal(false)]).optional(),
    /** Hint ladder for this goal (Punland schema 1.55, #553). */
    hints: z.array(HintStep).optional(),
  }),
);

/**
 * What an act's starting conditions may say (Punland schema 1.30): the state earlier acts leave,
 * which a game started in the act is given. Goals, acts and where the player is are not state to give.
 */
export const START_WITH_CONDITIONS = ["has", "pickedUp", "gathered", "flag", "stat", "highest", "visited", "known", "talked", "named"] as const;

/** The first of a starting condition's names that it may not use, through any `not` or `any`. */
function startWithProblem(condition: Condition): string | undefined {
  if ("not" in condition) return startWithProblem(condition.not);
  if ("any" in condition) {
    for (const sub of condition.any) {
      const bad = startWithProblem(sub);
      if (bad) return bad;
    }
    return undefined;
  }
  const name = Object.keys(condition)[0];
  return (START_WITH_CONDITIONS as readonly string[]).includes(name) ? undefined : name;
}

const Act = z
  .strictObject({
    id: Id,
    name: Name,
    goals: z.array(GoalSchema),
    next: z.array(z.strictObject({ act: Id, when: Conditions.optional() })).optional(),
    /**
     * What a game started in this act begins with, as if the earlier acts were played (Punland
     * schema 1.30): the engine makes each condition hold. Ignored when the act is reached in play.
     */
    startWith: Conditions.optional(),
    /**
     * Where a game started in this act begins: a room, and a floor point in it (the room's own
     * start when left out). Ignored when the act is reached in play (Punland #474).
     */
    start: z.strictObject({ room: Id, at: FloorPoint.optional() }).optional(),
    /**
     * What plays when the act begins (Punland #481, schema 1.35): after the effects that reached the
     * previous act's last goal, and first in a game started in this act. Like a goal's onReach, it
     * may goTo but not pickUp, talk or compose.
     */
    onStart: Effects.optional(),
    /** A look over the whole view while the act plays (Punland schema 1.64): glitter or sepia. */
    filter: z.enum(["glitter", "sepia"]).optional(),
  })
  .superRefine((act, ctx) => {
    act.startWith?.forEach((condition, i) => {
      const name = startWithProblem(condition);
      if (name) {
        ctx.addIssue({
          code: "custom",
          message: `a starting condition can't be "${name}": only ${START_WITH_CONDITIONS.join(", ")} (and not) are state a game can start with`,
          path: ["startWith", i],
        });
      }
    });
    const seen = new Set<string>();
    for (const { goal, path } of goalTree(act.goals)) {
      if (seen.has(goal.id)) ctx.addIssue({ code: "custom", message: `goal "${goal.id}" is listed twice`, path: [...path, "id"] });
      seen.add(goal.id);
    }
    for (const { goal, path } of goalTree(act.goals)) {
      (goal.opens ?? []).forEach((id, i) => {
        if (!seen.has(id)) ctx.addIssue({ code: "custom", message: `goal "${goal.id}" opens "${id}", which is not a goal of this act`, path: [...path, "opens", i] });
      });
    }
    const last = act.next?.length ? act.next.length - 1 : -1;
    if (last >= 0 && act.next?.[last].when?.length) {
      ctx.addIssue({
        code: "custom",
        message: `Act "${act.id}" can get stuck: it is not final, so the last of its next entries must have no condition`,
        path: ["next", last, "when"],
      });
    }
  });

const World = z
  .strictObject({ id: Id, name: Name, start: Id, locked: z.string().optional(), unlockWhen: Conditions.optional(), press: z.array(Reaction).optional() })
  .superRefine((world, ctx) => {
    if (world.unlockWhen !== undefined && world.locked === undefined) {
      ctx.addIssue({ code: "custom", message: "only a locked world has unlock conditions", path: ["unlockWhen"] });
    }
  });

/** `requires` makes it available, `solvedWhen` marks it done, `grants` runs when it is. */
const Puzzle = z.strictObject({ id: Id, name: Name, requires: Conditions, solvedWhen: ConditionSchema, grants: Effects });

/**
 * What a character may set off in a conversation (Punland dialogue spec, "Objectives and triggers"):
 * the model judges `condition` in plain words; the engine checks `when` and runs `onFire`. While
 * `when` doesn't hold, `notYet` (schema 1.46) tells the character why so it refuses in character.
 * `line` is what the character says as it fires; using `useItem` on the character fires it without
 * the AI, and `ask` (schema 1.90) is the player's offline offer prompt shown in the dialogue panel
 * when the AI is unavailable.
 */
const Trigger = z.strictObject({
  id: Id,
  // Left empty while it is being written; the engine's validator refuses an export until it is not.
  condition: z.string(),
  when: Conditions.optional(),
  /** Gate-awareness lines told while `when` does not hold (Punland schema 1.46): first whose `when` holds wins. */
  notYet: z.array(z.strictObject({ when: Conditions.optional(), text: z.string() })).optional(),
  onFire: z.array(Reaction),
  line: z.string().optional(),
  useItem: Id.optional(),
  /** Player's offline offer prompt shown in the dialogue panel when the AI is unavailable (Punland schema 1.90). */
  ask: z.string().optional(),
});

const DEAL_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Stating a deal (e.g. adding hidden goals); omitted when there is no reveal step (Punland schema 1.47). */
const DealReveal = z.strictObject({
  when: Conditions.optional(),
  effects: Effects,
  line: NonEmptyText.optional(),
});
export type DealReveal = z.infer<typeof DealReveal>;

/** What a deal grants when fulfilled, and the authored line (Punland schema 1.47). */
const DealGives = z.strictObject({
  effects: Effects,
  line: NonEmptyText,
});
export type DealGives = z.infer<typeof DealGives>;

/** Lets the player choose an instrument from the character's `plays` (`as: "$choice"` in `gives.effects`; schema 1.47). */
const DealChoose = z.strictObject({
  from: z.literal("plays", { error: () => 'must be "plays"' }),
});
export type DealChoose = z.infer<typeof DealChoose>;

/**
 * One authored NPC deal (Punland dialogue spec, "Deals", schema 1.47): written once in
 * `content/characters.json` (never repeated on the character sheet).
 */
const Deal = z
  .strictObject({
    id: Id.regex(DEAL_ID, "must be letters, digits, - or _ (at most 64)"),
    reaches: Id.optional(),
    asks: NonEmptyText,
    reveal: DealReveal.optional(),
    requires: Conditions.optional(),
    notYet: z.array(z.strictObject({ when: Conditions.optional(), text: NonEmptyText })).optional(),
    judge: oneOf(DEAL_JUDGES),
    show: z.array(Id).min(1, "must list at least one item").optional(),
    say: NonEmptyText.optional(),
    gives: DealGives,
    done: NonEmptyText.optional(),
    when: Conditions.optional(),
    choose: DealChoose.optional(),
    repeat: z.boolean().optional(),
    /** Hint ladder for this deal (Punland schema 1.55, #553). */
    hints: z.array(HintStep).optional(),
  })
  .superRefine((deal, ctx) => {
    if (deal.judge === "model") {
      if (deal.show !== undefined) {
        ctx.addIssue({ code: "custom", message: 'goes only with judge: "engine"', path: ["show"] });
      }
      if (deal.say === undefined) {
        ctx.addIssue({ code: "custom", message: "is required for a model-judged deal", path: ["say"] });
      }
    } else if (deal.judge === "engine") {
      if ((!deal.show || deal.show.length === 0) && (!deal.requires || deal.requires.length === 0)) {
        ctx.addIssue({ code: "custom", message: "an engine-judged deal must have show items or requires conditions", path: ["judge"] });
      }
    }
    if (/\d/.test(deal.asks)) {
      ctx.addIssue({ code: "custom", message: "must not contain digits; describe what is needed in qualities, never numbers", path: ["asks"] });
    }
    (deal.notYet ?? []).forEach((ny, i) => {
      if (/\d/.test(ny.text)) {
        ctx.addIssue({ code: "custom", message: "must not contain digits; describe what is needed in qualities, never numbers", path: ["notYet", i, "text"] });
      }
    });
    const checkDealEffects = (effects: Effect[], base: (string | number)[]) => {
      effects.forEach((eff, i) => {
        if (HOTSPOT_ONLY_EFFECTS.some((k) => k in eff)) {
          ctx.addIssue({ code: "custom", message: "goes only in a hotspot's interactions", path: [...base, i] });
        }
      });
    };
    if (deal.reveal) checkDealEffects(deal.reveal.effects, ["reveal", "effects"]);
    checkDealEffects(deal.gives.effects, ["gives", "effects"]);
  });
export type Deal = z.infer<typeof Deal>;

/** Light personality for a band musician read by the week director (Punland schema 1.49). */
const CharacterPersonality = z.strictObject({
  caresAbout: z.array(NonEmptyText).optional(),
  dislikes: z.array(Id).optional(),
  happyWhen: Conditions.optional(),
  grumbles: z.array(NonEmptyText).optional(),
});
export type CharacterPersonality = z.infer<typeof CharacterPersonality>;

/** Whether a character's `personality` is a Punland 1.49 week-director personality object rather than an improv voice string. */
export function isDirectorPersonality(personality: Character["personality"]): personality is CharacterPersonality {
  return typeof personality === "object" && personality !== null;
}

/** A character's improv voice: `persona`, or a string `personality` when `persona` is blank; "" when it has none. */
export function improvVoiceOf({ persona, personality }: Pick<Character, "persona" | "personality">): string {
  if (persona?.trim()) return persona;
  return typeof personality === "string" && personality.trim() ? personality : "";
}

/** Drops a legacy empty `onGoal` array silently (Punland #533 / Annie #1871). */
function stripEmptyOnGoal(value: unknown): unknown {
  if (typeof value === "object" && value !== null && !Array.isArray(value) && "onGoal" in value) {
    const { onGoal, ...rest } = value as Record<string, unknown>;
    if (onGoal === undefined || (Array.isArray(onGoal) && onGoal.length === 0)) return rest;
  }
  return value;
}

/**
 * One stage of a character's written chat (Punland `content/chats.json`, schema 1.94): what it says
 * without the AI, in Character AI "Offline", while `when` holds (the stage with the most conditions
 * first): a line to open with, and the topics the cat can pick, each a question and the reply.
 * A topic that `ends` (schema 1.101) closes the conversation once its reply is said; one with
 * `when` is only offered while its conditions hold, and what it `gives` the player gets with the
 * reply (both schema 1.103).
 * `note` is the prompt text the stage was written from, for whoever edits it.
 */
const CHAT_GIFTS = ["give", "addGoal", "reachGoal", "learn", "set"] as const;
const ChatStage = z.strictObject({
  id: Id,
  when: Conditions.optional(),
  note: z.string().optional(),
  opening: z.string(),
  topics: z.array(
    z.strictObject({
      ask: z.string().trim().min(1, "is empty"),
      reply: z.string().trim().min(1, "is empty"),
      ends: z.literal(true).optional(),
      when: Conditions.optional(),
      gives: Effects.refine((effects) => effects.every((e) => CHAT_GIFTS.some((kind) => kind in e)), `may only be ${CHAT_GIFTS.join(", ")}`).optional(),
    }),
  ),
});
export type ChatStage = z.infer<typeof ChatStage>;

const Character = z.preprocess(
  stripEmptyOnGoal,
  z
    .strictObject({
      id: Id,
      name: Name,
      model: Id,
      /**
       * How the character talks in its improv sheet when `personality` holds a Punland 1.49 week-director
       * personality object. Exported to `characters/<id>.json` (`sheet`), never to `content/characters.json`.
       */
      persona: z.string().optional(),
      /**
       * Either the legacy improv voice string (exported only to `characters/<id>.json` as `sheet`)
       * or the Punland 1.49 week-director personality `{ caresAbout?, dislikes?, happyWhen?, grumbles? }`
       * (exported to `content/characters.json`).
       */
      personality: z.union([z.string(), CharacterPersonality]).optional(),
      /** Act-aware situation entries for the character's sheet (Punland #532 / #621, schema 1.53). */
      situation: z.array(ConditionalText).optional(),
      goals: z.array(z.strictObject({ text: z.string(), when: Conditions.optional() })).optional(),
      knows: z.array(Id).optional(),
      doesNotKnow: z.array(Id).optional(),
      /** What the player is trying to do, as the character is told it in improv. */
      playerObjective: z.string().optional(),
      /** Improv instructions by situation: each is given to the character while its conditions hold. */
      briefs: z.array(z.strictObject({ when: Conditions.optional(), text: z.string() })).optional(),
      triggers: z.array(Trigger).optional(),
      /** The character's deals (Punland schema 1.47): written once in `content/characters.json`. */
      deals: z.array(Deal).optional(),
      /** Whether this character gives hints from open goals' and deals' hint ladders (Punland schema 1.55, #553). */
      givesHints: z.boolean().optional(),
      /**
       * `false`: talking with this character keeps the room's own view, with no close-up (Punland
       * schema 1.75), for a companion who goes everywhere with the player and talks often.
       */
      closeUp: z.literal(false).optional(),
      /**
       * How the character is referred to (Punland schema 1.87): every other character's chat that
       * mentions them is told it, so nobody guesses their gender.
       */
      pronouns: z.enum(["he", "she", "they"]).optional(),
      /**
       * What the player calls the character until its name is said in a line they hear (Punland
       * schema 1.65), e.g. "Badger in a flat cap". Left out, the player knows the name from the start.
       */
      stranger: z.string().trim().min(1).optional(),
      /**
       * A band member's terms (Punland watches): while in the band, once `stays` stops holding they
       * leave and `onQuit` runs, such as a line and a flag that puts them in a rival band.
       */
      stays: Conditions.optional(),
      onQuit: Effects.optional(),
      /**
       * What the character can play in the band (Punland band roster), each with a skill from 1 to 5,
       * and what each raises while they are in the band playing it, taken back when they leave.
       */
      plays: z
        .array(z.strictObject({ instrument: Id, skill: Skill, raises: z.array(z.strictObject({ stat: Id, by: z.number() })).optional() }))
        .optional(),
      /**
       * The character's written chats (Punland schema 1.94, `content/chats.json`): what it says in
       * Character AI "Offline", by stage. Punland's dev site keeps a chat fixed in dev mode here.
       */
      chats: z.array(ChatStage).optional(),
    })
    .superRefine((character, ctx) => {
      (character.chats ?? []).forEach((stage, i) => {
        if (character.chats!.findIndex((other) => other.id === stage.id) !== i) {
          ctx.addIssue({ code: "custom", message: `"${stage.id}" is used by another stage`, path: ["chats", i, "id"] });
        }
      });
      (character.plays ?? []).forEach((p, i) => {
        if (character.plays!.findIndex((q) => q.instrument === p.instrument) !== i) {
          ctx.addIssue({ code: "custom", message: `instrument "${p.instrument}" is listed twice`, path: ["plays", i, "instrument"] });
        }
      });
      const seenTriggers = new Set<string>();
      for (const [i, trigger] of (character.triggers ?? []).entries()) {
        if (seenTriggers.has(trigger.id)) ctx.addIssue({ code: "custom", message: `another trigger is already called "${trigger.id}"`, path: ["triggers", i, "id"] });
        seenTriggers.add(trigger.id);
      }
      const seenDeals = new Set<string>();
      for (const [i, deal] of (character.deals ?? []).entries()) {
        if (seenDeals.has(deal.id)) {
          ctx.addIssue({ code: "custom", message: "is used by another of the character's deals", path: ["deals", i, "id"] });
        } else if (seenTriggers.has(deal.id)) {
          ctx.addIssue({ code: "custom", message: "is used by one of the character's triggers", path: ["deals", i, "id"] });
        }
        seenDeals.add(deal.id);
        if (deal.choose !== undefined && (character.plays?.length ?? 0) === 0) {
          ctx.addIssue({ code: "custom", message: `character "${character.id}" has no plays to choose from`, path: ["deals", i, "choose"] });
        }
        deal.reveal?.effects.forEach((eff, j) => {
          if ("join" in eff && eff.as === CHOICE_TOKEN) {
            ctx.addIssue({ code: "custom", message: `"${CHOICE_TOKEN}" is not a known instrument`, path: ["deals", i, "reveal", "effects", j, "as"] });
          }
        });
        deal.gives.effects.forEach((eff, j) => {
          if ("join" in eff && eff.as === CHOICE_TOKEN) {
            if (deal.choose === undefined) {
              ctx.addIssue({ code: "custom", message: `"${CHOICE_TOKEN}" is not a known instrument`, path: ["deals", i, "gives", "effects", j, "as"] });
            } else if (eff.join !== character.id) {
              ctx.addIssue({ code: "custom", message: `can use "${CHOICE_TOKEN}" only when joining "${character.id}"`, path: ["deals", i, "gives", "effects", j, "as"] });
            }
          }
        });
      }
    }),
);

const Prop = z.strictObject({ id: Id, name: Name, model: Id });

/** An instrument a band member can play (Punland band roster); `clip`, the stage loop a member plays it with in the pose play (schema 1.37). */
const Instrument = z.strictObject({ id: Id, name: Name, clip: oneOf(PERFORMANCES).optional() });

/** A score: a fixed number, or a stat's value plus an offset. */
const ScoreValue = z.union([z.number(), z.strictObject({ stat: Id, plus: z.number().optional() })]);

/**
 * A chart of several scores (Punland rankings): its entries are ordered by score, highest first, and
 * a tie goes to the entry listed first. An entry's score is its first row whose `when` holds, and
 * while none holds it is off the chart: not listed, not placed, and no rank condition holds for it.
 * An entry is the protagonist (`player`), a character, or just a name.
 */
const Ranking = z
  .strictObject({
    id: Id,
    name: Name,
    entries: z
      .array(
        z.strictObject({
          id: Id,
          name: Name,
          character: Id.optional(),
          player: z.literal(true).optional(),
          score: z
            .array(z.strictObject({ when: Conditions.optional(), value: ScoreValue, name: NonEmptyText.optional() }))
            .min(1, "An entry needs a score"),
        }),
      )
      .min(1, "A ranking needs an entry"),
  })
  .superRefine((ranking, ctx) => {
    const seen = new Set<string>();
    ranking.entries.forEach((entry, i) => {
      if (seen.has(entry.id)) ctx.addIssue({ code: "custom", message: `another entry is already called "${entry.id}"`, path: ["entries", i, "id"] });
      seen.add(entry.id);
      if (entry.player && entry.character !== undefined) ctx.addIssue({ code: "custom", message: "an entry is the protagonist or a character, not both", path: ["entries", i, "character"] });
    });
    const players = ranking.entries.flatMap((e, i) => (e.player ? [i] : []));
    players.slice(1).forEach((i) => ctx.addIssue({ code: "custom", message: "only one entry can be the protagonist", path: ["entries", i, "player"] }));
  });

/**
 * Something that happens by itself (Punland watches): after every change of state settles, a watch
 * whose `when` has just come to hold runs its effects; once a game unless `repeat`.
 */
const Watch = z.strictObject({ id: Id, when: Conditions.min(1, "A watch needs a condition to wait for"), effects: Effects, repeat: z.boolean().optional() });

/**
 * A playtest preset (Punland `content/presets.json`, schema 1.99): a ready-made game the dev site's
 * title screen offers, like a save made at that point. It starts in `act` as a Play from this act
 * does, in `room` or the act's own start room; then the startWith of each act in `after` holds, in
 * order, and last every condition in `when`. With `opening` the act's onStart plays first;
 * otherwise the room's cutscene whose conditions hold, as on arriving.
 */
const Preset = z.strictObject({
  id: Id,
  name: NonEmptyText,
  about: NonEmptyText,
  act: Id,
  room: Id.optional(),
  after: z.array(Id).optional(),
  when: Conditions,
  opening: z.literal(true, { error: () => "is true or left out" }).optional(),
});
export type Preset = z.infer<typeof Preset>;

/**
 * A question the player can have (Punland docs/CONVERSATIONS.md, "Knowledge and the player's open
 * questions", schema 1.16): open while `opensWhen` holds or since an `ask` effect opened it, until a
 * knowledge item that answers it is known or `closesWhen` holds. Without `opensWhen`, only an `ask`
 * opens it.
 */
const Question = z.strictObject({ id: Id, text: z.string().min(1, "A question needs its words"), opensWhen: Conditions.optional(), closesWhen: Conditions.optional() });

/**
 * A dream memory attached to a knowledge item (Punland schema 1.48): stands in the dream during a
 * `memories: true` compose, reminisces on click, and supplies `line` and `tags` for offline songs.
 */
const Memory = z.strictObject({
  name: NonEmptyText.optional(),
  model: Id,
  reminisce: NonEmptyText,
  line: NonEmptyText,
  tags: z.array(NonEmptyText),
  /**
   * What a song weighs (Punland schema 1.109), all three or none: what the memory is about, how it
   * felt and who it is for. The best song has one topic, three different feelings and one listener.
   */
  topic: NonEmptyText.optional(),
  feeling: z.enum(["hopeful", "touched", "nervous", "angry", "cheeky", "proud", "afraid", "sad"]).optional(),
  listener: z.enum(["crowd", "someone", "me"]).optional(),
}).superRefine((m, ctx) => {
  const given = [m.topic, m.feeling, m.listener].filter((v) => v !== undefined).length;
  if (given > 0 && given < 3) ctx.addIssue({ code: "custom", message: "A memory needs a topic, a feeling and a listener, or none of them" });
});
export type Memory = z.infer<typeof Memory>;

/**
 * Something a character can tell the player: it answers its questions. A character gives it when
 * it is in its `knows`, or it is `common` and not in its `doesNotKnow`. `fact` is what the model is
 * told it may say; `line` is said without the model; its effects run once it is given.
 * When `memory` is set (Punland schema 1.48), `answers` and `line` may be left out.
 */
const Knowledge = z
  .strictObject({
    id: Id,
    answers: z.array(Id).optional(),
    // Left empty while it is being written; the engine's validator refuses an export until it is not.
    fact: z.string(),
    line: z.string().optional(),
    /**
     * The words that give it away (Punland schema 1.68), e.g. "cheese" for "The Song Master wants
     * cheese": the lint flags a line, name or chat sheet that says one where the player can't know it yet.
     */
    mentions: z.array(z.string().trim().min(1)).optional(),
    /**
     * What every character is told once the player knows it, for an item that answers a question
     * or goal: told and found in one item. The export writes it as a game-wide says line ("The cat
     * has found out: ...") that holds once it is known, as it does for a fact that answers nothing,
     * and leaves it out of content/knowledge.json. Annie's own: the engine never reads it.
     */
    found: z.string().trim().min(1).optional(),
    common: z.boolean().optional(),
    /** When `common` is true, limits common knowledge to these acts (Punland #532 / #621, schema 1.53). */
    acts: z.array(Id).optional(),
    effects: Effects.optional(),
    /** Using one of these items on a character who can give it, while it answers an open question, gives it (the first carried). */
    useItems: z.array(Id).optional(),
    /** When set, this knowledge item is a dream memory that can be woven into a song (Punland schema 1.48). */
    memory: Memory.optional(),
    /** Knowing this, the player sees this aspect of each memory in the dream (Punland schema 1.109). */
    aspect: z.enum(["topic", "feeling", "listener"]).optional(),
    /**
     * Spread around town at random (Punland schema 1.58): each game picks `holders` of `among` who
     * know it and `pointers` of the rest who know who does; `refer` is a pointer's offline line,
     * naming the holder as {name} and where they are as {where}.
     */
    spread: z
      .strictObject({
        among: z.array(Id).min(1),
        holders: z.number().int().min(1),
        pointers: z.number().int().min(0).optional(),
        refer: z.string().optional(),
      })
      .optional(),
  })
  .superRefine((k, ctx) => {
    if (k.spread !== undefined) {
      if (k.common === true) ctx.addIssue({ code: "custom", message: "spread goes only with knowledge that is not common", path: ["spread"] });
      if (k.spread.holders > k.spread.among.length) ctx.addIssue({ code: "custom", message: "spread.holders can't be more than among lists", path: ["spread", "holders"] });
      if ((k.spread.pointers ?? 0) > k.spread.among.length - k.spread.holders) ctx.addIssue({ code: "custom", message: "spread.pointers can't be more than the rest of among", path: ["spread", "pointers"] });
      if (k.spread.refer !== undefined && !k.spread.refer.includes("{name}")) ctx.addIssue({ code: "custom", message: "spread.refer must name the holder as {name}", path: ["spread", "refer"] });
    }
    // One that answers nothing is a fact the player finds out by himself (Punland schema 1.68): a learn effect gives it, with no line.
    if (k.memory === undefined && (k.answers ?? []).length > 0 && k.line === undefined) {
      ctx.addIssue({ code: "custom", message: "line is required for an answer, unless memory is set", path: ["line"] });
    }
    if (k.acts !== undefined && k.acts.length > 0 && k.common !== true) {
      ctx.addIssue({ code: "custom", message: "acts goes only with common knowledge", path: ["acts"] });
    }
  });

const WEEK_GATE_KEYS = ["act", "flag"] as const;
const WeekGate = z.unknown().transform((value, ctx): { act: string } | { flag: string } => {
  if (typeof value !== "object" || value === null || Array.isArray(value) || Object.keys(value).length === 0) {
    ctx.addIssue({ code: "custom", message: `a week gate needs one of ${WEEK_GATE_KEYS.join(", ")}` });
    return z.NEVER;
  }
  const keys = Object.keys(value);
  const found = keys.filter((k): k is (typeof WEEK_GATE_KEYS)[number] => (WEEK_GATE_KEYS as readonly string[]).includes(k));
  if (found.length === 0) {
    ctx.addIssue({ code: "custom", message: `unknown week gate "${keys[0]}"; the gates are ${WEEK_GATE_KEYS.join(", ")}` });
    return z.NEVER;
  }
  if (found.length > 1) {
    ctx.addIssue({ code: "custom", message: `a week gate has one name; this one has ${found.join(" and ")}` });
    return z.NEVER;
  }
  const gateSchemas: Record<(typeof WEEK_GATE_KEYS)[number], z.ZodType<{ act: string } | { flag: string }>> = {
    act: z.strictObject({ act: Id }),
    flag: z.strictObject({ flag: Id }),
  };
  return parseAs(gateSchemas[found[0]], value, ctx);
});
export type WeekGate = z.infer<typeof WeekGate>;

const ScoreBands = z
  .strictObject({
    rising: z.number().optional(),
    strong: z.number().optional(),
    huge: z.number().optional(),
  })
  .superRefine((b, ctx) => {
    const rising = b.rising ?? DEFAULT_SCORE_BANDS.rising;
    const strong = b.strong ?? DEFAULT_SCORE_BANDS.strong;
    const huge = b.huge ?? DEFAULT_SCORE_BANDS.huge;
    if (b.rising !== undefined && rising <= 0) ctx.addIssue({ code: "custom", message: "must be greater than 0", path: ["rising"] });
    if (strong <= rising) ctx.addIssue({ code: "custom", message: "must be greater than rising", path: ["strong"] });
    if (huge <= strong) ctx.addIssue({ code: "custom", message: "must be greater than strong", path: ["huge"] });
  });
export type ScoreBands = z.infer<typeof ScoreBands>;

const RecruitableMusician = z.strictObject({
  character: Id,
  instrument: Id,
  when: Conditions.optional(),
});
export type RecruitableMusician = z.infer<typeof RecruitableMusician>;

const DirectorNewsTemplates = z.strictObject({
  quiet: z.array(NonEmptyText).optional(),
  leave: z.array(NonEmptyText).optional(),
  poach: z.array(NonEmptyText).optional(),
  join: z.array(NonEmptyText).optional(),
  swingUp: z.array(NonEmptyText).optional(),
  swingDown: z.array(NonEmptyText).optional(),
});
export type DirectorNewsTemplates = z.infer<typeof DirectorNewsTemplates>;

const WeekDirectorConfig = z
  .strictObject({
    ranking: Id.optional(),
    rival: Id.optional(),
    scores: z.array(Id).optional(),
    maxSwing: z.number().int().min(1, "must be a whole number from 1 to 50").max(50, "must be a whole number from 1 to 50").optional(),
    maxLeaves: z.number().int().min(0, "must be a whole number, 0 or more").optional(),
    maxJoins: z.number().int().min(0, "must be a whole number, 0 or more").optional(),
    maxMoves: z.number().int().min(1, "must be a whole number, 1 or more").optional(),
    minBand: z.number().int().min(0, "must be a whole number, 0 or more").optional(),
    ignoreSteps: z.number().int().min(1, "must be a whole number, 1 or more").optional(),
    scoreBands: ScoreBands.optional(),
    recruitable: z.array(RecruitableMusician).optional(),
    news: DirectorNewsTemplates.optional(),
  })
  .superRefine((d, ctx) => {
    if (d.rival !== undefined && d.ranking === undefined) {
      ctx.addIssue({ code: "custom", message: "goes only with ranking", path: ["rival"] });
    }
    d.scores?.forEach((id, i) => {
      if (d.scores!.indexOf(id) !== i) {
        ctx.addIssue({ code: "custom", message: `lists "${id}" twice`, path: ["scores", i] });
      }
    });
  });
export type WeekDirectorConfig = z.infer<typeof WeekDirectorConfig>;

/** Where the protagonist wakes up after sleeping at the end of a day (Punland schema 1.51). */
const WeekDaySleep = z.strictObject({
  room: Id,
  at: FloorPoint.optional(),
  /** A seat of the room (its scene's `seat_<lie>`) slept on (Punland schema 1.96): each morning fades in on the player lying there, and they get up. */
  lie: Id.optional(),
});
export type WeekDaySleep = z.infer<typeof WeekDaySleep>;

/**
 * The eve before show night (Punland schema 1.72): the day whose end brings show night ends here, not
 * in sleep. After `endLine` the view fades to `room` (at `at`), `onArrive` runs, and the evening is
 * played (the bar's closing shift) with `dayOver` holding, until a `sleep` effect lets the day end.
 */
const WeekDayEve = z.strictObject({
  room: Id,
  at: FloorPoint.optional(),
  onArrive: z.array(Reaction).optional(),
});
export type WeekDayEve = z.infer<typeof WeekDayEve>;

/** Day-end and first-sleep sequence configuration (content/weeks.json `day`, Punland schema 1.51). */
const WeekDayConfig = z.strictObject({
  endLine: NonEmptyText.optional(),
  sleep: WeekDaySleep.optional(),
  morningLine: NonEmptyText.optional(),
  fadeMs: z.number().min(0, "must be 0 or more").optional(),
  onEnd: z.array(Reaction).optional(),
  onMorning: z.array(Reaction).optional(),
  startWith: z.array(Reaction).optional(),
  eve: WeekDayEve.optional(),
});
export type WeekDayConfig = z.infer<typeof WeekDayConfig>;

/** A town clock time, "HH:MM" (24:00 only as a slot's end). */
const TownTime = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$|^24:00$/, 'must be a time like "09:30"');

/** Minutes since midnight of a "HH:MM" time. */
export function townMinutes(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h! * 60 + m!;
}

/**
 * One window of a character's day (Punland `content/routines.json`, schema 1.61): the room it is in
 * from `from` to `to`, the door it comes and goes by, the errand it walks there (a hotspot of the
 * room with a patrol), only while `when` holds, shifted by up to `jitter` minutes a day.
 */
const RoutineSlot = z
  .strictObject({
    id: Id.optional(),
    from: TownTime,
    to: TownTime,
    room: Id,
    door: Id.optional(),
    errand: Id.optional(),
    when: Conditions.optional(),
    jitter: z.number().int("must be a whole number of minutes").min(0, "must be 0 or more").max(720, "must be 720 or less").optional(),
  })
  .superRefine((slot, ctx) => {
    if (slot.from === "24:00") ctx.addIssue({ code: "custom", message: "a slot can't start at 24:00", path: ["from"] });
    else if (townMinutes(slot.to) <= townMinutes(slot.from)) ctx.addIssue({ code: "custom", message: "must be later than from", path: ["to"] });
  });
export type RoutineSlot = z.infer<typeof RoutineSlot>;

/** A character's daily routine across rooms (Punland schema 1.61): its id is the character's. */
const Routine = z
  .strictObject({
    id: Id,
    slots: z.array(RoutineSlot).min(1, "needs at least one slot"),
  })
  .superRefine((routine, ctx) => {
    const ids = routine.slots.flatMap((s, i) => (s.id !== undefined ? [[s.id, i] as const] : []));
    ids.forEach(([id, i]) => {
      if (ids.findIndex(([other]) => other === id) !== ids.findIndex(([, j]) => j === i)) {
        ctx.addIssue({ code: "custom", message: `"${id}" is used by another slot`, path: ["slots", i, "id"] });
      }
    });
    const open: { from: number; to: number }[] = [];
    routine.slots.forEach((slot, i) => {
      if (slot.when?.length || slot.from === "24:00") return;
      const from = townMinutes(slot.from);
      const to = townMinutes(slot.to);
      if (to <= from) return;
      if (open.some((o) => o.from < to && from < o.to)) {
        ctx.addIssue({ code: "custom", message: "overlaps an earlier slot that has no conditions", path: ["slots", i, "from"] });
      }
      open.push({ from, to });
    });
  });
export type Routine = z.infer<typeof Routine>;

/** `onClose` and `day` reactions allow `goTo`, `goBack`, `enterWorld` and `converse`, forbidding `pickUp`, `talk` and `compose`. */
const WEEKS_ON_CLOSE_FORBIDDEN = ["pickUp", "talk", "compose"] as const;

/** The project's optional single `weeks` object: exported as `content/weeks.json` (Punland schema 1.49, 1.51). */
const Weeks = z
  .strictObject({
    id: z.literal("weeks"),
    actions: z.number().int("must be a whole number, 1 or more").min(1, "must be a whole number, 1 or more"),
    unit: z.enum(WEEK_UNITS, { error: () => 'must be "steps" or "days"' }).optional(),
    show: z.strictObject({ room: Id, hotspot: Id }),
    from: WeekGate,
    until: WeekGate.optional(),
    nudge: NonEmptyText.optional(),
    onClose: z.array(Reaction).optional(),
    day: WeekDayConfig.optional(),
    director: WeekDirectorConfig.optional(),
  })
  .superRefine((weeks, ctx) => {
    weeks.onClose?.forEach((reaction, rIndex) => {
      reaction.effects.forEach((eff, eIndex) => {
        if (WEEKS_ON_CLOSE_FORBIDDEN.some((k) => k in eff)) {
          ctx.addIssue({ code: "custom", message: "goes only in a hotspot's interactions", path: ["onClose", rIndex, "effects", eIndex] });
        }
      });
    });
    const dayReactions = [
      ...(["onEnd", "onMorning", "startWith"] as const).map((key) => [weeks.day?.[key], ["day", key]] as const),
      [weeks.day?.eve?.onArrive, ["day", "eve", "onArrive"]] as const,
    ];
    for (const [list, at] of dayReactions) {
      list?.forEach((reaction, rIndex) => {
        reaction.effects.forEach((eff, eIndex) => {
          if (WEEKS_ON_CLOSE_FORBIDDEN.some((k) => k in eff)) {
            ctx.addIssue({ code: "custom", message: "goes only in a hotspot's interactions", path: [...at, rIndex, "effects", eIndex] });
          }
          if ("endDay" in eff || "startDay" in eff || "sleep" in eff) {
            ctx.addIssue({ code: "custom", message: "cannot be used inside weeks.day reactions", path: [...at, rIndex, "effects", eIndex] });
          }
        });
      });
    }
  });

const Model = z.strictObject({
  id: Id,
  kind: z.enum(["scene", "character", "object"]),
  /** Its path under the engine's frontend/public/; Annie never holds the file. */
  file: z.string().min(1, "A file is required"),
  height: z.number().optional(),
  artSpec: z.strictObject({ prompt: z.string(), notes: z.string(), referenceImages: z.array(z.string()) }),
  status: z.enum(["placeholder", "in progress", "final"]),
});

/** A voice calling over and over from a part of the room: `say`'s lines in turn, every `every` seconds of play (Punland schema 1.102). */
const RoomCall = z.strictObject({
  by: Id,
  /** The hotspot of the room it comes from. */
  from: Id,
  say: z.array(z.string().min(1, "A line is required")).min(1, "A call needs a line"),
  every: z.number().min(1),
  when: Conditions.optional(),
});

/**
 * What characters of the room say to each other, for the player to overhear as they come by (Punland
 * schema 1.104): written lines, each by one of `between`; `once` for one heard a single time, and
 * `everyMs` from its end to its next start.
 */
const RoomChatter = z
  .strictObject({
    id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "must be letters, digits, - or _ (at most 64)"),
    between: z.array(Id).min(2, "A chatter is between two characters or more"),
    when: Conditions.optional(),
    lines: z.array(z.strictObject({ by: Id, say: z.string().trim().min(1, "A line is required") })).min(1, "A chatter needs a line"),
    once: z.boolean().optional(),
    everyMs: z.number().min(1000, "must be at least 1000 ms").optional(),
  })
  .superRefine((chatter, ctx) => {
    if (new Set(chatter.between).size !== chatter.between.length) ctx.addIssue({ code: "custom", path: ["between"], message: "lists a character twice" });
    chatter.lines.forEach((line, i) => {
      if (!chatter.between.includes(line.by)) ctx.addIssue({ code: "custom", path: ["lines", i, "by"], message: `"${line.by}" is not in the chatter's between` });
    });
  });

/** While the player talks with the character of `upOn`, the character of `by` creeps up behind it, over and over (Punland schema 1.108). */
const RoomCreep = z.strictObject({
  by: Id,
  upOn: Id,
  when: Conditions.optional(),
});

/** While `when` holds, the character of `by` walks along with the player, a few steps behind (Punland schema 1.112). */
const RoomFollow = z.strictObject({
  by: Id,
  when: Conditions.optional(),
});

const Room = z
  .strictObject({
    id: Id,
    /** What plays while the player is in the room, from the engine's sound registry (schema 1.28). */
    music: SoundId("music").optional(),
    ambience: SoundId("ambience").optional(),
    /** The mood its scene is lit in (Punland schema 1.83); left out, the engine's own pick for the room. */
    lighting: z.enum(ROOM_LIGHTINGS).optional(),
    world: Id,
    model: Id,
    label: z.string(),
    place: z.strictObject({ verb: z.string(), name: z.string() }),
    hint: z.string(),
    /** Conditional hints; the first whose `when` holds overrides `hint` (Punland schema 1.50). */
    hints: z.array(ConditionalText).optional(),
    start: FloorPoint,
    /** The floor: a polygon whose edges don't cross; it may have dents, which the player walks round. */
    walkable: z.array(FloorPoint),
    hotspots: z.array(Hotspot),
    /** Groups of adjacent seats (a table's seats or neighbouring bar stools, schema 1.60) that `visit.with` groups can claim together. */
    seatGroups: z.array(SeatList).optional(),
    /** Props standing on `place_<id>` nodes of the room's scene when entered (Punland schema 1.45; `presentWhen` schema 1.56). */
    props: z.array(RoomProp).optional(),
    onStart: z.array(Reaction).optional(),
    /** Voices calling now and then from a hotspot of the room, by a character not placed there, while `when` holds (Punland schema 1.102). */
    calls: z.array(RoomCall).optional(),
    /** What characters of the room say to each other, for the player to overhear (Punland schema 1.104). */
    chatter: z
      .array(RoomChatter)
      .refine((list) => new Set(list.map((c) => c.id)).size === list.length, "Each chatter of a room needs its own id")
      .optional(),
    /** Characters of the room creeping up behind the one the player talks to, both named by hotspot (Punland schema 1.108). */
    creeps: z.array(RoomCreep).optional(),
    /** Characters of the room walking along with the player, named by hotspot (Punland schema 1.112). */
    follows: z.array(RoomFollow).optional(),
    /** A room bigger than one view (metres only): the camera follows the player within `bounds`, in metres. */
    camera: z
      .strictObject({
        follow: z.literal(true),
        bounds: z
          .strictObject({ minX: z.number(), maxX: z.number(), minZ: z.number().optional(), maxZ: z.number().optional() })
          .optional(),
      })
      .optional(),
  })
  .superRefine((room, ctx) => {
    const units = roomUnits(room);
    const written = (point: FloorPoint | undefined, path: (string | number)[]) => {
      const problem = point && unitsProblem(point, units);
      if (problem) ctx.addIssue({ code: "custom", message: problem, path });
    };
    room.walkable.forEach((p, i) => written(p, ["walkable", i]));
    written(room.start, ["start"]);
    room.hotspots.forEach((hotspot, i) => {
      written(hotspot.walkTo, ["hotspots", i, "walkTo"]);
      if ("entity" in hotspot.target) {
        written(hotspot.target.at, ["hotspots", i, "target", "at"]);
        if (hotspot.target.faces !== "camera") written(hotspot.target.faces, ["hotspots", i, "target", "faces"]);
        for (const { point, path } of patrolPointsOf(hotspot.target.patrol)) {
          const base = ["hotspots", i, "target", "patrol", ...path];
          if (isPatrolStop(point)) {
            written(point.at, [...base, "at"]);
            if (typeof point.faces === "object") written(point.faces, [...base, "faces"]);
            if (typeof point.queue === "object" && point.queue.behind !== undefined) {
              written(point.queue.behind, [...base, "queue", "behind"]);
            }
          } else {
            written(point, base);
          }
        }
        if (hotspot.target.serves) {
          const { from, back, tables } = hotspot.target.serves;
          const checkServicePoint = (sp: ServicePoint | undefined, path: Path) => {
            if (typeof sp !== "object") return;
            written(sp.at, [...path, "at"]);
            if (typeof sp.faces === "object") written(sp.faces, [...path, "faces"]);
          };
          checkServicePoint(from, ["hotspots", i, "target", "serves", "from"]);
          checkServicePoint(back, ["hotspots", i, "target", "serves", "back"]);
          tables.forEach((entry, t) => {
            if (typeof entry !== "object") return;
            written(entry.at, ["hotspots", i, "target", "serves", "tables", t, "at"]);
            if (typeof entry.faces === "object") written(entry.faces, ["hotspots", i, "target", "serves", "tables", t, "faces"]);
          });
        }
        if (hotspot.target.visit) written(hotspot.target.visit.from, ["hotspots", i, "target", "visit", "from"]);
      }
      hotspot.interactions.forEach((interaction, j) => roomPoints(interaction.effects, ["hotspots", i, "interactions", j, "effects"]));
    });
    room.onStart?.forEach((reaction, i) => roomPoints(reaction.effects, ["onStart", i, "effects"]));
    /** The points of the room's own effects (an exit's `at` is in the room it leads to: the linter checks it). */
    function roomPoints(effects: Effect[], path: (string | number)[]) {
      effects.forEach((effect, k) => {
        if ("move" in effect) {
          written(effect.to, [...path, k, "to"]);
          written(effect.from, [...path, k, "from"]);
        } else if ("show" in effect) written(effect.at, [...path, k, "at"]);
        else if ("enter" in effect) written(effect.to, [...path, k, "to"]);
        else if ("face" in effect && typeof effect.face === "object") written(effect.face, [...path, k, "face"]);
        else if ("compose" in effect) {
          effect.spots.forEach((spot, s) => written(spot, [...path, k, "spots", s]));
          if (effect.onWritten) roomPoints(effect.onWritten, [...path, k, "onWritten"]);
        } else if ("connect" in effect && effect.onSolved) roomPoints(effect.onSolved, [...path, k, "onSolved"]);
        else if ("prompt" in effect) effect.options.forEach((o, n) => roomPoints(o.effects, [...path, k, "options", n, "effects"]));
      });
    }
    if (room.camera) {
      if (units !== "metres") ctx.addIssue({ code: "custom", message: "only a room in metres {x, z} can have a camera that follows the player", path: ["camera"] });
      const b = room.camera.bounds;
      if (b && b.minX > b.maxX) ctx.addIssue({ code: "custom", message: "maxX must not be less than minX", path: ["camera", "bounds", "maxX"] });
      if (b && (b.minZ === undefined) !== (b.maxZ === undefined)) ctx.addIssue({ code: "custom", message: "give both minZ and maxZ, or neither", path: ["camera", "bounds"] });
      if (b && b.minZ !== undefined && b.maxZ !== undefined && b.minZ > b.maxZ) ctx.addIssue({ code: "custom", message: "maxZ must not be less than minZ", path: ["camera", "bounds", "maxZ"] });
    }
    const problem = floorProblem(room.walkable);
    if (problem) {
      const path = problem.corner === undefined ? ["walkable"] : ["walkable", problem.corner];
      ctx.addIssue({ code: "custom", message: problem.message, path });
    } else if (!isOnFloor(room.start, room.walkable)) {
      ctx.addIssue({ code: "custom", message: `${pointLabel(room.start)} is off the floor`, path: ["start"] });
    }
    const seen = new Set<string>();
    room.hotspots.forEach((hotspot, i) => {
      if (seen.has(hotspot.id)) {
        ctx.addIssue({ code: "custom", message: `another hotspot in this room has the id "${hotspot.id}"`, path: ["hotspots", i, "id"] });
      }
      seen.add(hotspot.id);
    });
    const unconditionalPlaces = new Set<string>();
    room.props?.forEach((prop, i) => {
      if (unconditionalPlaces.has(prop.at)) {
        ctx.addIssue({ code: "custom", message: `place "${prop.at}" already has a prop`, path: ["props", i, "at"] });
      }
      if (prop.presentWhen === undefined) unconditionalPlaces.add(prop.at);
    });
  });

/** A node id, or null to end the conversation. */
const Next = Id.nullable();

/** What a preview step names to take an improv node's fallback, so no outcome may have it as its id. */
export const FALLBACK = "fallback";

/**
 * The spec's action node is two shapes, so each has its own tag: `action` applies effects,
 * `branch` branches on a condition. An improv node's fallback is not one of its `outcomes`:
 * it is what the node does at the turn limit or without the AI.
 */
/** Drops the removed `goal` field on an improv node silently (Punland #533 / Annie #1871). */
function stripImprovGoal(value: unknown): unknown {
  if (typeof value === "object" && value !== null && !Array.isArray(value) && (value as { type?: unknown }).type === "improv" && "goal" in value) {
    const { goal, ...rest } = value as Record<string, unknown>;
    if (goal === undefined || typeof goal === "string") return rest;
  }
  return value;
}

const DialogueNode = z.preprocess(
  stripImprovGoal,
  z.discriminatedUnion("type", [
    /** A line; `gesture` and `mood` (schema 1.42): what the speaker does as it says it, and how it feels. */
    z.strictObject({ id: Id, type: z.literal("line"), speaker: Id, text: z.string(), next: Next, play: Play, gesture: GestureName.optional(), mood: MoodName.optional() }),
    z.strictObject({
      id: Id,
      type: z.literal("choice"),
      options: z.array(z.strictObject({ text: z.string(), when: Conditions.optional(), once: z.boolean().optional(), next: Next })),
      play: Play,
    }),
    z.strictObject({ id: Id, type: z.literal("action"), effects: Effects, next: Next, play: Play }),
    z.strictObject({ id: Id, type: z.literal("branch"), if: Conditions, then: Next, else: Next, play: Play }),
    z.strictObject({
      id: Id,
      type: z.literal("improv"),
      play: Play,
      persona: z.string(),
      /** Act-aware situation entries for the character's sheet (Punland #532 / #621, schema 1.53). */
      situation: z.array(ConditionalText).default([]),
      /** What the character knows, optionally gated by conditions (Punland #532 / #621, schema 1.53). */
      knows: SheetParts.default([]),
      /** What the character must not reveal, optionally gated by conditions (Punland #532 / #621, schema 1.53). */
      mustNotReveal: SheetParts.default([]),
      /** Lines the character knows only while every condition of the line holds. */
      brief: z.array(z.strictObject({ text: z.string(), when: Conditions.optional() })).default([]),
      mustSay: z.array(z.strictObject({ text: z.string(), when: Conditions.optional(), unlessHas: Id.optional() })),
      escalation: z.array(z.string()),
      outcomes: z.array(
        z.strictObject({
          id: Id,
          when: z.string(),
          /** The engine's own conditions: the outcome is offered, and taken, only while they hold. */
          requires: Conditions.optional(),
          /** What the character says as it is taken without the model's words. */
          line: z.string().optional(),
          /** The item that takes it without the AI. */
          useItem: Id.optional(),
          effects: Effects,
          next: Next,
        }),
      ),
      /** What the node does without the AI (Punland's offline fallback): the character's line, effects, and where the conversation goes on. */
      fallback: z.strictObject({ line: z.string().optional(), effects: Effects, next: Next }).optional(),
      canned: z.string(),
      turnLimit: TurnLimit.optional(),
    }),
  ]),
);

/** `title` (schema 1.111) heads the conversation's panel instead of its speakers' names, when several characters talk in it: "The Three Crows". */
const Conversation = z.strictObject({ id: Id, character: Id, title: z.string().trim().min(1, "must say something, or be left out").optional(), entry: Id, play: Play, nodes: z.array(DialogueNode) });

/** Why a node cannot have `id` beside nodes with the ids `others`, or null when it can. */
export function nodeIdClash(id: string, others: readonly string[]): string | null {
  return others.includes(id) ? `another node in this conversation has the id "${id}"` : null;
}

/** Why an improv node's outcome cannot have `id` beside outcomes with the ids `others`, or null when it can. */
export function outcomeIdClash(id: string, others: readonly string[]): string | null {
  if (id === FALLBACK) return `"${FALLBACK}" names the node's fallback, so no outcome can have it as its id`;
  return others.includes(id) ? `another outcome of this node has the id "${id}"` : null;
}

/**
 * Rules a conversation is saved under that conversations stored before them may break, so a
 * read does not apply them: an improv node has a turn limit, node ids are unique, and an
 * outcome's id is unique within its node and not the fallback's name.
 */
function checkSavedConversation(conversation: Conversation, ctx: z.RefinementCtx) {
  conversation.nodes.forEach((node, i) => {
    const at = ["object", "nodes", i];
    const nodeClash = nodeIdClash(node.id, conversation.nodes.slice(0, i).map((n) => n.id));
    if (nodeClash) ctx.addIssue({ code: "custom", message: nodeClash, path: [...at, "id"] });
    if (node.type !== "improv") return;
    if (node.turnLimit === undefined) ctx.addIssue({ code: "custom", message: "an improv node needs a turn limit", path: [...at, "turnLimit"] });
    node.outcomes.forEach((outcome, j) => {
      const clash = outcomeIdClash(outcome.id, node.outcomes.slice(0, j).map((o) => o.id));
      if (clash) ctx.addIssue({ code: "custom", message: clash, path: [...at, "outcomes", j, "id"] });
    });
  });
}

function entry<K extends string, S extends z.ZodType>(kind: K, object: S) {
  return z.object({ kind: z.literal(kind), object });
}

/** A game object with its kind, so code that reads one narrows on the kind. This union is the list of kinds. */
export const GameObjectEntrySchema = z.discriminatedUnion("kind", [
  entry("game", GameSettings),
  entry("item", Item),
  entry("flag", Flag),
  entry("stat", Stat),
  entry("act", Act),
  entry("world", World),
  entry("puzzle", Puzzle),
  entry("character", Character),
  entry("object", Prop),
  entry("model", Model),
  entry("room", Room),
  entry("conversation", Conversation),
  entry("question", Question),
  entry("knowledge", Knowledge),
  entry("ranking", Ranking),
  entry("watch", Watch),
  entry("instrument", Instrument),
  entry("weeks", Weeks),
  entry("routine", Routine),
  entry("preset", Preset),
]);

export type GameObjectEntry = z.infer<typeof GameObjectEntrySchema>;

const SavedEntrySchema = GameObjectEntrySchema.superRefine((entry, ctx) => {
  if (entry.kind === "conversation") checkSavedConversation(entry.object, ctx);
});
export type GameObjectKind = GameObjectEntry["kind"];

export const GAME_OBJECT_KINDS: readonly GameObjectKind[] = GameObjectEntrySchema.options.map((option) => option.shape.kind.value);

export function isGameObjectKind(kind: string): kind is GameObjectKind {
  return (GAME_OBJECT_KINDS as readonly string[]).includes(kind);
}

export function unknownKindMessage(kind: string): string {
  return `Unknown game object kind "${kind}"; the kinds are ${GAME_OBJECT_KINDS.join(", ")}`;
}
export type GameObject = GameObjectEntry["object"];
export type Reaction = z.infer<typeof Reaction>;
export type Interaction = z.infer<typeof Interaction>;
export type EntityHotspot = z.infer<typeof EntityHotspot>;
export type NodeHotspot = z.infer<typeof NodeHotspot>;
export type Hotspot = EntityHotspot | NodeHotspot;
export type HotspotTarget = Hotspot["target"];

export function isEntityHotspot(hotspot: Hotspot): hotspot is EntityHotspot {
  return isEntityTarget(hotspot);
}
export type GameSettings = z.infer<typeof GameSettings>;
export type Item = z.infer<typeof Item>;
export type Flag = z.infer<typeof Flag>;
export type Stat = z.infer<typeof Stat>;
export type Act = z.infer<typeof Act>;
export type World = z.infer<typeof World>;
export type Puzzle = z.infer<typeof Puzzle>;
export type Character = z.infer<typeof Character>;
export type CharacterTrigger = z.infer<typeof Trigger>;
export type Prop = z.infer<typeof Prop>;
export type Question = z.infer<typeof Question>;
export type Knowledge = z.infer<typeof Knowledge>;
export type Ranking = z.infer<typeof Ranking>;
export type ScoreRow = Ranking["entries"][number]["score"][number];
export type ScoreValue = z.infer<typeof ScoreValue>;
export type Watch = z.infer<typeof Watch>;
export type Instrument = z.infer<typeof Instrument>;
export type Weeks = z.infer<typeof Weeks>;
export type Model = z.infer<typeof Model>;
export type Room = z.infer<typeof Room>;
export type DialogueNode = z.infer<typeof DialogueNode>;
export type ImprovNode = Extract<DialogueNode, { type: "improv" }>;
export type Conversation = z.infer<typeof Conversation>;

export type Path = readonly (string | number)[];

/** The lists whose members a path names by id rather than by index. */
const LISTS_BY_ID = new Set(["hotspots", "nodes"]);

/**
 * A path in an object as `a.b[0].c`, with a hotspot's or a dialogue node's index replaced by
 * its id (`hotspots[door].interactions[0]`, `nodes[pitch].turnLimit`) so the author can find it.
 */
export function formatPath(path: Path, object: unknown): string {
  let at: unknown = object;
  let out = "";
  path.forEach((segment, i) => {
    const next: unknown = typeof at === "object" && at !== null ? Reflect.get(at, segment) : undefined;
    if (typeof segment === "string") out += out ? `.${segment}` : segment;
    else out += `[${LISTS_BY_ID.has(String(path[i - 1])) ? idLabel(next, segment) : segment}]`;
    at = next;
  });
  return out;
}

function idLabel(member: unknown, index: number): string | number {
  const id = typeof member === "object" && member !== null ? Reflect.get(member, "id") : undefined;
  return typeof id === "string" && id ? id : index;
}

export type ParsedGameObject = { success: true; entry: GameObjectEntry } | { success: false; error: string };

/** Validates an object of a kind for a save; a refusal names the first problem as `field: message`. */
export function parseGameObject(kind: GameObjectKind, object: unknown): ParsedGameObject {
  return parseWith(SavedEntrySchema, kind, object);
}

/** Validates an object as one the app may have stored: without the rules a save adds, as an exported game holds it. */
export function parseStoredGameObject(kind: GameObjectKind, object: unknown): ParsedGameObject {
  return parseWith(GameObjectEntrySchema, kind, object);
}

function parseWith(schema: z.ZodType<GameObjectEntry>, kind: GameObjectKind, object: unknown): ParsedGameObject {
  const parsed = schema.safeParse({ kind, object });
  if (parsed.success) return { success: true, entry: parsed.data };
  const issue = parsed.error.issues[0];
  if (!issue) return { success: false, error: "Invalid game object" };
  // The entry's own path starts at `object`.
  const path = issue.path.slice(1).filter((segment) => typeof segment !== "symbol");
  const where = formatPath(path, object);
  return { success: false, error: where ? `${where}: ${issue.message}` : issue.message };
}
