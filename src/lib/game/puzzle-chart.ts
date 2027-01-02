import type { Condition, Effect, Puzzle } from "@/schemas/game-objects";
import { rankText } from "@/lib/game/rank-text";
import { bandHasText, bandSizeText, songsText } from "@/lib/game/band-text";
import { highestText } from "@/lib/game/highest-text";
import { changeStatAmountText, statConditionText } from "@/lib/game/stat-condition";
import { puzzleDependencies } from "@/lib/game/references";
import { fadeText } from "@/lib/game/fade-text";
import { pointLabel } from "@/lib/game/floor";

export const PUZZLE_W = 220;
export const PUZZLE_H = 84;
export const GOAL_W = 180;
export const GOAL_H = 48;
const GAP_X = 80;
const GAP_Y = 24;
const STEP_X = PUZZLE_W + GAP_X;

export interface Position {
    x: number;
    y: number;
}

/** An act's goal, as the chart shows it: a goal node at the right that puzzles' grants reach. */
export interface ChartGoal {
    id: string;
    name: string;
    act: string;
    /** How deep it is nested: 0 for one of the act's own goals. */
    depth: number;
    /** Whether it holds goals, so it is reached once they all are. */
    parent: boolean;
}

export interface PuzzleChart {
    puzzles: Map<string, Position>;
    goals: Map<string, Position>;
    /** dependsOn edges: from the puzzle that sets a flag to the puzzle that reads it. */
    edges: { from: string; to: string }[];
    /** reachGoal edges: from a puzzle to the goal its grants reach. */
    goalEdges: { from: string; goal: string }[];
    width: number;
    height: number;
}

/** The goals a puzzle's grants reach, in the order they are granted. */
export function goalsGranted(puzzle: Pick<Puzzle, "grants">): string[] {
    return puzzle.grants.flatMap((e) => ("reachGoal" in e ? [e.reachGoal] : []));
}

/**
 * Lays the puzzles out left to right by dependency depth: a puzzle with no dependencies is in
 * column 0, others one column right of the deepest puzzle they depend on (a cycle is broken where
 * it is found, so every puzzle is placed once). Goals go in a last column, grouped by act.
 */
export function layoutPuzzleChart(puzzles: Puzzle[], goals: ChartGoal[]): PuzzleChart {
    const deps = puzzleDependencies(puzzles);
    const depth = new Map<string, number>();
    const visiting = new Set<string>();
    const depthOf = (id: string): number => {
        const known = depth.get(id);
        if (known !== undefined) return known;
        if (visiting.has(id)) return 0;
        visiting.add(id);
        const parents = deps.get(id)?.dependsOn ?? [];
        const d = parents.length === 0 ? 0 : 1 + Math.max(...parents.map(depthOf));
        visiting.delete(id);
        depth.set(id, d);
        return d;
    };
    puzzles.forEach((p) => depthOf(p.id));

    const columns: string[][] = [];
    for (const p of puzzles) (columns[depth.get(p.id)!] ??= []).push(p.id);
    const positions = new Map<string, Position>();
    columns.forEach((col, c) => col?.forEach((id, r) => positions.set(id, { x: c * STEP_X, y: r * (PUZZLE_H + GAP_Y) })));

    const goalX = Math.max(1, columns.length) * STEP_X;
    const goalPositions = new Map<string, Position>();
    let y = 0;
    let lastAct: string | null = null;
    for (const goal of goals) {
        if (lastAct !== null && goal.act !== lastAct) y += GAP_Y;
        goalPositions.set(goal.id, { x: goalX, y });
        y += GOAL_H + GAP_Y;
        lastAct = goal.act;
    }

    const edges = puzzles.flatMap((p) => (deps.get(p.id)?.dependsOn ?? []).map((from) => ({ from, to: p.id })));
    const goalIds = new Set(goals.map((g) => g.id));
    const goalEdges = puzzles.flatMap((p) => goalsGranted(p).filter((g) => goalIds.has(g)).map((goal) => ({ from: p.id, goal })));

    const all = [...positions.values()];
    const width = Math.max(goalX + (goals.length ? GOAL_W : 0), ...all.map((p) => p.x + PUZZLE_W));
    const height = Math.max(PUZZLE_H, y - GAP_Y, ...all.map((p) => p.y + PUZZLE_H));
    return { puzzles: positions, goals: goalPositions, edges, goalEdges, width, height };
}

const byId = (id: string) => id;

/** One condition in a few words, for a puzzle card. */
export function conditionText(c: Condition, goalName: (id: string) => string = byId): string {
    if ("not" in c) return `not ${conditionText(c.not, goalName)}`;
    if ("any" in c) return `(${c.any.map((sub) => conditionText(sub, goalName)).join(" or ")})`;
    if ("has" in c) return `has ${c.has}`;
    if ("wearing" in c) return `wears ${c.wearing}`;
    if ("pickedUp" in c) return `picked up ${c.pickedUp}`;
    if ("gathered" in c) return `gathered ${c.gathered}`;
    if ("flag" in c) return c.is === undefined || c.is === true ? c.flag : `${c.flag} = ${String(c.is)}`;
    if ("stat" in c) return statConditionText(c.stat, c.atLeast);
    if ("highest" in c) return highestText(c);
    if ("act" in c) return `act ${c.act}`;
    if ("goal" in c) return `goal ${c.goal}`;
    if ("shown" in c) return `${goalName(c.shown)} is shown`;
    if ("visited" in c) return `visited ${c.visited}`;
    if ("known" in c) return `knows ${c.known}`;
    if ("talked" in c) return `talked to ${c.talked}`;
    if ("named" in c) return `knows ${c.named}'s name`;
    if ("rank" in c) return rankText(c);
    if ("inBand" in c) return `${c.inBand} in the band`;
    if ("bandHas" in c) return bandHasText(c);
    if ("bandSize" in c) return bandSizeText(c.bandSize);
    if ("bandNamed" in c) return "band is named";
    if ("songs" in c) return songsText(c.songs);
    if ("ago" in c) {
        const target = "flag" in c.ago ? c.ago.flag : "talked" in c.ago ? `talked ${c.ago.talked}` : `${goalName(c.ago.shown)} shown`;
        const unit = c.of === "week" ? "weeks" : c.of === "day" ? "days" : c.of ?? "steps";
        return `${target} ${c.steps} ${unit} ago`;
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
    if ("ran" in c) return `ran across ${c.ran}`;
    return `in ${c.world}`;
}

/** One effect in a few words, for a puzzle card; `moverName` names what a move moves. */
export function effectText(e: Effect, goalName: (id: string) => string = byId, moverName: (id: string) => string = byId): string {
    if ("say" in e) return "a line";
    if ("goTo" in e) return `go to ${e.goTo}`;
    if ("goBack" in e) return "go back";
    if ("wait" in e) return `wait ${e.wait} ms`;
    if ("pickUp" in e) return `pick up ${e.pickUp}`;
    if ("give" in e) return `give ${e.give}`;
    if ("take" in e) return `take ${e.take}`;
    if ("wear" in e) return `wear ${e.wear}`;
    if ("takeOff" in e) return `take off ${e.takeOff}`;
    if ("gather" in e) return `gather ${e.gather}`;
    if ("set" in e) return e.to === true ? `set ${e.set}` : `${e.set} = ${String(e.to)}`;
    if ("talk" in e) return `talk to ${e.talk}`;
    if ("chat" in e) return `chat with ${e.chat}`;
    if ("hold" in e) return `${e.by ?? "protagonist"} holds ${e.hold}`;
    if ("compose" in e) return e.memories ? `weave ${e.compose} memories into a song` : `pick ${e.compose} for a song`;
    if ("sing" in e) return "sing the song";
    if ("putAway" in e) return `${e.by ?? "protagonist"} puts it away`;
    if ("changeStat" in e) return `${e.changeStat} ${changeStatAmountText(e.by)}`;
    if ("move" in e) return `move ${moverName(e.move)}`;
    if ("hide" in e) return "hide player";
    if ("zoom" in e) return `zoom on ${e.zoom}`;
    if ("zoomOut" in e) return "zoom out";
    if ("closeChat" in e) return "close the chat";
    if ("sound" in e) return `sound ${e.sound}`;
    if ("music" in e) return e.music === null ? "music stops" : `music ${e.music}`;
    if ("showRanking" in e) return `show ranking ${e.showRanking}`;
    if ("smoke" in e) return `smoke over ${e.smoke.join(" and ")}`;
    if ("fade" in e) return fadeText(e).toLowerCase();
    if ("dollyZoom" in e) return `dolly zoom on ${e.dollyZoom}`;
    if ("pullBack" in e) return `pull back to ${e.pullBack}`;
    if ("face" in e) return `${e.by} turns to ${typeof e.face === "string" ? e.face : pointLabel(e.face)}`;
    if ("expression" in e) return `${e.by ?? "protagonist"} looks ${e.expression}`;
    if ("snap" in e) return `photo "${e.snap}"`;
    if ("caption" in e) return `title card "${e.caption}"`;
    if ("enterWorld" in e) return `go into world ${e.enterWorld}`;
    if ("announce" in e) return `call out "${e.announce}" on ${e.at}`;
    if ("show" in e) return "show player";
    if ("addGoal" in e) return `New objective: ${goalName(e.addGoal)}`;
    if ("converse" in e) return `conversation ${e.converse}`;
    if ("ask" in e) return `asks ${e.ask}`;
    if ("learn" in e) return `learns ${e.learn}`;
    if ("join" in e) return `${e.join} joins on ${e.as}`;
    if ("leave" in e) return `${e.leave} leaves the band`;
    if ("enter" in e) return `${moverName(e.enter)} comes in by ${e.via}`;
    if ("exit" in e) return `${moverName(e.exit)} goes out by ${e.via}`;
    if ("gesture" in e) return `${e.by ?? "protagonist"} gestures: ${e.gesture}`;
    if ("perform" in e) return e.perform === null ? `${e.by ?? "protagonist"} stops performing` : `${e.by ?? "protagonist"} performs: ${e.perform}`;
    if ("sit" in e) return `sit on ${e.sit}`;
    if ("stand" in e) return "stand up";
    if ("lie" in e) return `lie on ${e.lie}`;
    if ("propState" in e) return `prop at ${e.at}: ${e.propState}`;
    if ("closeWeek" in e) return "close week";
    if ("nameBand" in e) return "name the band";
    if ("recruitCard" in e) return `${e.recruitCard}'s musician card`;
    if ("showArticle" in e) return "show article";
    if ("arrangeComplaints" in e) return "arrange complaints";
    if ("lookout" in e) return "map-view lookout";
    if ("connect" in e && e.look === "cables") return `plug ${e.links.length} leads into sockets on the amps`;
    if ("connect" in e && e.cards) return `string ${e.connect.length} photos to ${e.cards.length} conclusions`;
    if ("prompt" in e) return `ask: ${e.prompt}`;
    if ("connect" in e) return `tie ${e.links.length} pairs of ${e.connect.length} photos`;
    if ("startDay" in e) return "start day";
    if ("endDay" in e) return "end day";
    if ("sleep" in e) return "sleep after the eve";
    return `goal ${e.reachGoal}`;
}

/** A list in a few words, cut to `max` characters. */
export function summary(parts: string[], empty: string, max = 34): string {
    const text = parts.length ? parts.join(", ") : empty;
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** A fresh puzzle id that is not taken: puzzle, puzzle-2, … */
export function freshPuzzleId(taken: Iterable<string>): string {
    const ids = new Set(taken);
    if (!ids.has("puzzle")) return "puzzle";
    let n = 2;
    while (ids.has(`puzzle-${n}`)) n++;
    return `puzzle-${n}`;
}
