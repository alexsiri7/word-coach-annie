import type { Condition, Effect } from "@/schemas/game-objects";

/**
 * A cutscene, as the engine plays it: a list of reactions, of which the first whose conditions
 * hold runs its effects in order. The engine has two: a room's `onStart`, once the room is first
 * shown in a play, and a character's `onGoal`, once a conversation with them reaches its goal.
 */
export interface CutsceneReaction {
    when?: Condition[];
    effects: Effect[];
}

export type CutsceneOwner = { kind: "room"; id: string } | { kind: "character"; id: string };

/** A wait, given in milliseconds as the engine plays it, as a reader would say it. */
export function formatPause(ms: number): string {
    return ms < 1000 ? `${ms} ms` : `${Number((ms / 1000).toFixed(1))} s`;
}

/** One beat of a cutscene read as a screenplay: a spoken line, or a stage direction. */
export type ScreenplayStep =
    | { type: "line"; speaker: string; text: string }
    | { type: "direction"; text: string };

export interface ScreenplayNames {
    protagonist: string;
    character: (id: string) => string;
    room: (id: string) => string;
    item: (id: string) => string;
    stat: (id: string) => string;
    goal: (id: string) => string;
    /** The name of the hotspot a `move` names (a character or an object in a room). */
    mover: (id: string) => string;
}

/** The scene's size in the engine's coordinates: a point outside it is off-screen. */
export const SCENE_SIZE = { width: 1280, height: 720 } as const;

export function offScreen(p: { x: number; y: number }): boolean {
    return p.x < 0 || p.x > SCENE_SIZE.width || p.y < 0 || p.y > SCENE_SIZE.height;
}

/** The effects of a cutscene as a screenplay, in order. */
export function screenplay(effects: Effect[], names: ScreenplayNames): ScreenplayStep[] {
    return effects.map((effect): ScreenplayStep => {
        const direction = (text: string): ScreenplayStep => ({ type: "direction", text });
        if ("say" in effect) {
            const speaker = effect.by ? names.character(effect.by) : names.protagonist;
            return { type: "line", speaker, text: effect.say.replaceAll("{protagonist}", names.protagonist) };
        }
        if ("goTo" in effect) return direction(`Goes to ${names.room(effect.goTo)}${effect.at ? ` (at ${effect.at.x}, ${effect.at.y})` : ""}.`);
        if ("goBack" in effect) return direction("Goes back to the previous room.");
        if ("wait" in effect) return direction(`A pause of ${formatPause(effect.wait)}.`);
        if ("pickUp" in effect) return direction(`Picks up ${names.item(effect.pickUp)}.`);
        if ("give" in effect) return direction(`Gets ${names.item(effect.give)}.`);
        if ("take" in effect) return direction(`Loses ${names.item(effect.take)}.`);
        if ("gather" in effect) return direction(`Gathers ${effect.gather}.`);
        if ("set" in effect) return direction(`(Flag ${effect.set} is now ${String(effect.to)}.)`);
        if ("talk" in effect) return direction(`Starts talking to ${names.character(effect.talk)}.`);
        if ("chat" in effect) return direction(`Chats with ${names.character(effect.chat)}: the lines go in the conversation bar, close up.`);
        if ("changeStat" in effect) {
            const by = effect.by >= 0 ? `+${effect.by}` : String(effect.by);
            return direction(`${names.stat(effect.changeStat)} ${by}.`);
        }
        if ("hide" in effect) return direction(`${names.protagonist} is out of sight.`);
        if ("zoom" in effect) return direction(`The camera moves in on ${effect.zoom}.`);
        if ("zoomOut" in effect) return direction("The camera goes back to the room.");
        if ("show" in effect) {
            return direction(effect.at ? `${names.protagonist} appears at (${effect.at.x}, ${effect.at.y}).` : `${names.protagonist} appears.`);
        }
        if ("move" in effect) {
            const who = effect.move === "player" ? names.protagonist : names.mover(effect.move);
            const pt = (p: { x: number; y: number }) => `(${p.x}, ${p.y})`;
            const from = effect.from ? (offScreen(effect.from) ? `comes in from off-screen ${pt(effect.from)} and ` : `starts at ${pt(effect.from)} and `) : "";
            const to = offScreen(effect.to) ? `moves off-screen to ${pt(effect.to)}` : `moves to ${pt(effect.to)}`;
            return direction(`${who} ${from}${to}.`);
        }
        if ("addGoal" in effect) return direction(`New objective: ${names.goal(effect.addGoal)}.`);
        return direction(`Goal reached: ${names.goal(effect.reachGoal)}.`);
    });
}

/** A one-line summary of a reaction's conditions, for a cutscene list. */
export function whenSummary(when: Condition[] | undefined, goalName: (id: string) => string = (id) => id): string {
    if (!when?.length) return "always";
    const one = (c: Condition): string => {
        const [name, value] = Object.entries(c)[0] as [string, unknown];
        if (name === "not") return `not ${one(value as Condition)}`;
        if (name === "stat") return `${String(value)} ≥ ${(c as { atLeast: number }).atLeast}`;
        if (name === "flag" && "is" in c) return `${String(value)} = ${String((c as { is: unknown }).is)}`;
        if (name === "shown") return `${goalName(String(value))} is shown`;
        return `${name} ${String(value)}`;
    };
    return when.map(one).join(", ");
}
