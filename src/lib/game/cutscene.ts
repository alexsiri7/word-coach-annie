import { pointLabel } from "@/lib/game/floor";
import { rankText } from "@/lib/game/rank-text";
import { bandHasText, bandSizeText, songsText, withBandName } from "@/lib/game/band-text";
import { highestText } from "@/lib/game/highest-text";
import { changeStatAmountText, statConditionText } from "@/lib/game/stat-condition";
import { isAnnounceButton, type Condition, type Effect, type FloorPoint } from "@/schemas/game-objects";
import { fadeText } from "@/lib/game/fade-text";

/**
 * A cutscene, as the engine plays it: a list of reactions, of which the first whose conditions
 * hold runs its effects in order: a room's `onStart`, once the room is first shown in a play.
 */
export interface CutsceneReaction {
    when?: Condition[];
    effects: Effect[];
}

export type CutsceneOwner = { kind: "room"; id: string };

/** A wait, given in milliseconds as the engine plays it, as a reader would say it. */
export function formatPause(ms: number): string {
    return ms < 1000 ? `${ms} ms` : `${Number((ms / 1000).toFixed(1))} s`;
}

/** An object a screenplay beat names, by its kind and id, and the name it is shown as in the text. */
export interface ScreenplayRef {
    kind: "room" | "character" | "item" | "stat";
    id: string;
    name: string;
}

/**
 * One beat of a cutscene read as a screenplay: a spoken line (`by`: the speaking character's id,
 * none for the protagonist), or a stage direction, with the object it names, if any.
 */
export type ScreenplayStep =
    | { type: "line"; speaker: string; text: string; by?: string }
    | { type: "direction"; text: string; ref?: ScreenplayRef };

export interface ScreenplayNames {
    protagonist: string;
    /** Optional band name for `{band}` substitution; falls back to "the band" when unset. */
    bandName?: string;
    character: (id: string) => string;
    room: (id: string) => string;
    item: (id: string) => string;
    stat: (id: string) => string;
    goal: (id: string) => string;
    /** The name of the hotspot a `move` names (a character or an object in a room). */
    mover: (id: string) => string;
    /** The names of a held prop, a ranking, an instrument, a hotspot the camera moves in on, and a question's words; left out, the id. */
    object?: (id: string) => string;
    ranking?: (id: string) => string;
    instrument?: (id: string) => string;
    hotspot?: (id: string) => string;
    question?: (id: string) => string;
    /** A world's name, for `enterWorld`; left out, the id. */
    world?: (id: string) => string;
}

/** The scene's size in the engine's coordinates: a point outside it is off-screen. */
export const SCENE_SIZE = { width: 1280, height: 720 } as const;

export function offScreen(p: FloorPoint): boolean {
    // A point in metres is on the ground, which a moving camera may or may not show.
    if ("z" in p) return false;
    return p.x < 0 || p.x > SCENE_SIZE.width || p.y < 0 || p.y > SCENE_SIZE.height;
}

/** The effects of a cutscene as a screenplay, in order. */
export function screenplay(effects: Effect[], names: ScreenplayNames): ScreenplayStep[] {
    return effects.map((effect): ScreenplayStep => {
        const direction = (text: string, ref?: ScreenplayRef): ScreenplayStep => (ref ? { type: "direction", text, ref } : { type: "direction", text });
        const named = (kind: ScreenplayRef["kind"], id: string): ScreenplayRef => ({ kind, id, name: names[kind](id) });
        const called = (lookup: ((id: string) => string) | undefined, id: string) => lookup?.(id) ?? id;
        if ("say" in effect) {
            const speaker = effect.by ? names.character(effect.by) : names.protagonist;
            const text = withBandName(effect.say.replaceAll("{protagonist}", names.protagonist), names.bandName);
            return effect.by ? { type: "line", speaker, text, by: effect.by } : { type: "line", speaker, text };
        }
        if ("goTo" in effect) {
            const room = named("room", effect.goTo);
            const via = effect.via ? `, through ${called(names.hotspot, effect.via)}` : "";
            return direction(`Goes to ${room.name}${via}${effect.at ? ` (at ${pointLabel(effect.at).slice(1, -1)})` : ""}.`, room);
        }
        if ("goBack" in effect) return direction("Goes back to the previous room.");
        if ("wait" in effect) return direction(`A pause of ${formatPause(effect.wait)}.`);
        if ("pickUp" in effect) return direction(`Picks up ${names.item(effect.pickUp)}.`, named("item", effect.pickUp));
        if ("give" in effect) return direction(`Gets ${names.item(effect.give)}.`, named("item", effect.give));
        if ("take" in effect) return direction(`Loses ${names.item(effect.take)}.`, named("item", effect.take));
        if ("wear" in effect) return direction(`${names.protagonist} puts on ${names.item(effect.wear)}.`, named("item", effect.wear));
        if ("takeOff" in effect) return direction(`${names.protagonist} takes off ${names.item(effect.takeOff)}.`, named("item", effect.takeOff));
        if ("gather" in effect) return direction(`Gathers ${effect.gather}.`);
        if ("set" in effect) return direction(`(Flag ${effect.set} is now ${String(effect.to)}.)`);
        if ("talk" in effect) return direction(`Starts talking to ${names.character(effect.talk)}.`, named("character", effect.talk));
        if ("chat" in effect) return direction(`Chats with ${names.character(effect.chat)}: the lines go in the conversation bar, close up.`, named("character", effect.chat));
        if ("changeStat" in effect) {
            return direction(`${names.stat(effect.changeStat)} ${changeStatAmountText(effect.by, names.stat)}.`, named("stat", effect.changeStat));
        }
        if ("hide" in effect) return direction(`${names.protagonist} is out of sight.`);
        if ("zoom" in effect) return direction(`The camera moves in on ${effect.zoom === "player" ? names.protagonist : called(names.hotspot, effect.zoom)}.`);
        if ("dollyZoom" in effect) {
            const who = effect.dollyZoom === "player" ? names.protagonist : called(names.hotspot, effect.dollyZoom);
            return direction(`Dolly zoom on ${who}'s face: the camera backs away as the lens narrows${effect.ms ? `, over ${formatPause(effect.ms)}` : ""}.`);
        }
        if ("pullBack" in effect) {
            return direction(`The camera pulls back to the scene's ${effect.pullBack} shot${effect.ms ? `, over ${formatPause(effect.ms)}` : ""}.`);
        }
        if ("expression" in effect) {
            const who = effect.by ? names.character(effect.by) : names.protagonist;
            return direction(effect.expression === "neutral" ? `${who}'s face goes back to normal.` : `${who} looks ${effect.expression}.`, ...(effect.by ? [named("character", effect.by)] : []));
        }
        if ("face" in effect) {
            const towards = effect.face === "player" ? names.protagonist : effect.face === "camera" ? "the camera" : pointLabel(effect.face);
            return direction(`${names.character(effect.by)} turns to look at ${towards}.`, named("character", effect.by));
        }
        if ("zoomOut" in effect) return direction("The camera goes back to the room.");
        if ("closeChat" in effect) return direction("The chat closes: the rest plays in the room.");
        if ("sound" in effect) return direction(`Sound: ${effect.sound}.`);
        if ("music" in effect) return direction(effect.music === null ? "The music stops." : `The music changes to ${effect.music}.`);
        if ("showRanking" in effect) return direction(`The chart opens: ${called(names.ranking, effect.showRanking)}.`);
        if ("smoke" in effect) return direction(`A cloud of smoke hides ${effect.smoke.map((id) => called(names.hotspot, id)).join(" and ")}, then clears.`);
        if ("fade" in effect) return direction(`${fadeText(effect)}.`);
        if ("snap" in effect) return direction(`Flash! An instant print of everyone here: "${effect.snap}"`);
        if ("caption" in effect) return direction(`Title card: "${effect.caption}"`);
        if ("enterWorld" in effect) return direction(`Goes into the ${called(names.world, effect.enterWorld)} world.`);
        if ("announce" in effect) return direction(`Called out on the ${isAnnounceButton(effect.at) ? effect.at : `${effect.at} world's`} button: "${effect.announce}"`);
        if ("hold" in effect) {
            const who = effect.by ? names.character(effect.by) : names.protagonist;
            const state = effect.state ? ` (${effect.state})` : "";
            return direction(`${who} holds ${called(names.object, effect.hold)}${state}, ready to play.`, ...(effect.by ? [named("character", effect.by)] : []));
        }
        if ("compose" in effect) {
            return direction(
                effect.memories
                    ? `${names.protagonist} weaves ${effect.compose} memories into a song.`
                    : `${names.protagonist} picks ${effect.compose} of the people and things met so far, and a song is written from them.`,
            );
        }
        if ("sing" in effect) {
            const part = effect.chorus ? "the last verse" : "the song";
            if (effect.along === undefined) return direction(`${names.protagonist} sings ${part}.`);
            const along = names.character(effect.along);
            return direction(effect.chorus ? `${along} sings ${part} back to ${names.protagonist}.` : `${names.protagonist} sings ${part}, ${along} singing along.`, named("character", effect.along));
        }
        if ("putAway" in effect) return direction(`${effect.by ? names.character(effect.by) : names.protagonist} puts it away.`);
        if ("show" in effect) {
            return direction(effect.at ? `${names.protagonist} appears at ${pointLabel(effect.at)}.` : `${names.protagonist} appears.`);
        }
        if ("move" in effect) {
            const who = effect.move === "player" ? names.protagonist : names.mover(effect.move);
            const pt = pointLabel;
            const from = effect.from ? (offScreen(effect.from) ? `comes in from off-screen ${pt(effect.from)} and ` : `starts at ${pt(effect.from)} and `) : "";
            const to = offScreen(effect.to) ? `moves off-screen to ${pt(effect.to)}` : `moves to ${pt(effect.to)}`;
            return direction(`${who} ${from}${to}.`);
        }
        if ("addGoal" in effect) return direction(`New objective: ${names.goal(effect.addGoal)}.`);
        if ("converse" in effect) return direction(`Conversation: ${effect.converse}${effect.at ? `, from ${effect.at}` : ""}.`);
        if ("ask" in effect) {
            // A question is called by its words, which may end a sentence themselves.
            const words = called(names.question, effect.ask);
            return direction(`Question opens: ${words}${/[.?!]$/.test(words) ? "" : "."}`);
        }
        if ("learn" in effect) return direction(`Learned: ${effect.learn}.`);
        if ("join" in effect) return direction(`${names.character(effect.join)} joins the band on ${called(names.instrument, effect.as)}.`, named("character", effect.join));
        if ("leave" in effect) return direction(`${names.character(effect.leave)} leaves the band.`, named("character", effect.leave));
        if ("enter" in effect) return direction(`${names.mover(effect.enter)} comes in through ${called(names.hotspot, effect.via)}${effect.to ? ` to ${pointLabel(effect.to)}` : ""}.`);
        if ("exit" in effect) return direction(`${names.mover(effect.exit)} goes out through ${called(names.hotspot, effect.via)}.`);
        if ("gesture" in effect) {
            const who = effect.by ? names.character(effect.by) : names.protagonist;
            return direction(`${who}: ${effect.gesture}.`, ...(effect.by ? [named("character", effect.by)] : []));
        }
        if ("perform" in effect) {
            const who = effect.by ? names.character(effect.by) : names.protagonist;
            return direction(effect.perform === null ? `${who} stops performing.` : `${who} performs: ${effect.perform}.`, ...(effect.by ? [named("character", effect.by)] : []));
        }
        if ("sit" in effect) return direction(`${names.protagonist} sits down (seat ${effect.sit}).`);
        if ("stand" in effect) return direction(`${names.protagonist} stands up.`);
        if ("lie" in effect) return direction(`${names.protagonist} lies down (seat ${effect.lie}).`);
        if ("propState" in effect) return direction(`Prop at ${effect.at} changes to ${effect.propState}.`);
        if ("closeWeek" in effect) return direction("Closes the week and plays the week's results.");
        if ("nameBand" in effect) return direction("Prompts the player to name the band.");
        if ("recruitCard" in effect) return direction(`Opens ${names.character(effect.recruitCard)}'s musician card.`, named("character", effect.recruitCard));
        if ("showArticle" in effect) return direction("Opens the magazine article checklist.");
        if ("arrangeComplaints" in effect) return direction("Opens the Gutter Lane complaints corkboard.");
        if ("lookout" in effect) return direction("Opens Baa-nksy's 3D map-view lookout minigame.");
        if ("connect" in effect && effect.look === "cables") return direction(`The patch bay: ${effect.connect.filter((p) => !p.socket).length} leads for the player to plug into the amps' sockets.`);
        if ("connect" in effect && effect.cards) return direction(`The case board: ${effect.connect.length} photos for the player to string to ${effect.cards.length} conclusions, then the story they make.`);
        if ("prompt" in effect) return direction(`Asks the player: "${effect.prompt}" (${effect.options.map((o) => o.text).join(" / ")}).`);
        if ("connect" in effect) return direction(`The string board: ${effect.connect.length} photos for the player to tie together.`);
        if ("startDay" in effect) return direction("Starts day 1 and plays the first sleep sequence.");
        if ("endDay" in effect) return direction("Ends the day and plays the sleep sequence.");
        if ("sleep" in effect) return direction("Ends the eve before show night: home to sleep.");
        return direction(`Goal reached: ${names.goal(effect.reachGoal)}.`);
    });
}

/** A one-line summary of a reaction's conditions, for a cutscene list. */
/**
 * `refName`, given a condition's name and the id it names, gives what that id is called (issue
 * 1820): a summary then reads "has Mane string" rather than "has mane-string".
 */
export function whenSummary(
    when: Condition[] | undefined,
    goalName: (id: string) => string = (id) => id,
    refName: (condition: string, id: string) => string = (_condition, id) => id,
): string {
    if (!when?.length) return "always";
    const one = (c: Condition): string => {
        const [name, value] = Object.entries(c)[0] as [string, unknown];
        if (name === "not") return `not ${one(value as Condition)}`;
        if (name === "any") return `any of (${(value as Condition[]).map(one).join(" or ")})`;
        if ("stat" in c) return statConditionText(c.stat, c.atLeast);
        if (name === "flag" && "is" in c) return `${String(value)} = ${String((c as { is: unknown }).is)}`;
        if (name === "shown") return `${goalName(String(value))} is shown`;
        if ("talked" in c) return `talked to ${refName("talked", c.talked)}`;
        if ("named" in c) return `knows ${refName("talked", c.named)}'s name`;
        if (name === "rank") return rankText(c as Extract<Condition, { rank: string }>);
        if ("highest" in c) return highestText(c);
        if ("inBand" in c) return `${refName("inBand", c.inBand)} is in the band`;
        if ("bandHas" in c) return bandHasText(c);
        if ("bandSize" in c) return bandSizeText(c.bandSize);
        if ("bandNamed" in c) return "band is named";
        if ("songs" in c) return songsText(c.songs);
        if ("ago" in c) {
            const target = "flag" in c.ago ? c.ago.flag : "talked" in c.ago ? `talked to ${refName("inBand", c.ago.talked)}` : `${goalName(c.ago.shown)} shown`;
            const unit = c.of === "week" ? "weeks" : c.of === "day" ? "days" : c.of ? c.of : "steps";
            return `${target} at least ${c.steps} ${unit} ago`;
        }
        if ("week" in c) {
            const { atLeast, atMost } = c.week;
            if (atLeast !== undefined && atMost !== undefined) return `week ${atLeast}–${atMost}`;
            return atLeast !== undefined ? `week ${atLeast}+` : `week ≤ ${atMost}`;
        }
        if ("day" in c) {
            const { atLeast, atMost } = c.day;
            if (atLeast !== undefined && atMost !== undefined) return `day ${atLeast}–${atMost}`;
            return atLeast !== undefined ? `day ${atLeast}+` : `day ≤ ${atMost}`;
        }
        if ("showNight" in c) return "show night";
        if ("dayOver" in c) return "day is over";
        return `${name} ${typeof value === "string" ? refName(name, value) : String(value)}`;
    };
    return when.map(one).join(", ");
}
