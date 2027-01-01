"use client";

/**
 * Structured editors for the engine's conditions and effects: one row per condition or effect,
 * with a picker for its name and the fields that name takes, so an author never writes rule JSON.
 * Ids are picked from the game's own objects (`GameRefs`); an id the game lacks still shows,
 * marked missing, so a broken reference is visible rather than silently dropped.
 */

import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowDown, ArrowUp, Copy, GripVertical, ListPlus, Plus, X } from "lucide-react";
import type { ReactNode } from "react";
import { goalTree } from "@/lib/game/goal-tree";
import { skillWord } from "@/lib/game/band-text";
import { planeOf, pointIn, roomUnits, unitsOf, type FloorUnits } from "@/lib/game/floor";
import type { EditorTarget } from "@/lib/game/editor-href";
import { cn } from "@/lib/utils";
import {
    ANNOUNCE_BUTTONS, CHOICE_TOKEN, CONDITION_NAMES, EFFECT_NAMES, EXPRESSIONS, GESTURES, MOODS, PERFORMANCES, PLAY_MODES, POSES,
    type ComposeSpot, type Condition, type Effect, type FlagValue, type FloorPoint, type GameObjectKind, type Gesture, type HighestTie, type Mood, type Performance, type PlayMode, type Pose,
} from "@/schemas/game-objects";
import { OpenLink } from "./editor-link";
import { fieldProps } from "./field-focus";

/** The ids a rule can name, by what they are. */
export interface GameRefs {
    items: string[];
    flags: string[];
    stats: string[];
    acts: string[];
    /** Every act's goals, each before its children. */
    goals: string[];
    /** How deep each goal is nested: 0 for an act's own goals. */
    goalDepths: Record<string, number>;
    rooms: string[];
    worlds: string[];
    characters: string[];
    /** The game's objects (props): what a `hold` holds. */
    objects: string[];
    /** The game's conversations: what a `converse` plays. */
    conversations: string[];
    /** The player's questions (an `ask` opens one) and the knowledge that answers them (a `learn` gives one, `known` checks it). */
    questions: string[];
    knowledge: string[];
    /** The game's rankings (a `rank` names one), and each one's entries. */
    rankings: string[];
    rankingEntries?: Record<string, string[]>;
    /** The game's instruments (a `bandHas` names one), and what each character plays: what a `join` can join as. */
    instruments: string[];
    characterInstruments?: Record<string, string[]>;
    /** Hotspots that place an entity (a character or an object) in a room: what a `move` can move. */
    movers: string[];
    /** Every room's hotspots: what a `zoom` or `dollyZoom` can move the camera in on, besides the protagonist. */
    hotspots?: string[];
    /** Each room's door hotspots (`door: true`, Punland schema 1.40): what a `goTo` can arrive through. */
    roomDoors?: Record<string, string[]>;
    /** Each room's hotspots that walk a patrol: the errands a routine slot there can take (Punland schema 1.61). */
    roomErrands?: Record<string, string[]>;
    /** In a room's editor, its own door hotspots: what an `enter` or `exit` goes by (every room's elsewhere). */
    doors?: string[];
    /** The act each goal is in: a goal's editor is its act's. */
    goalActs?: Record<string, string>;
    /** What each room's floor points are in (Punland #233): an exit's arrival is written as the room it leads to. */
    roomUnits?: Record<string, FloorUnits>;
    /** In a room's editor, what its floor points are in: a `move` or `show` there is written that way. */
    units?: FloorUnits;
    /**
     * What each named object is called, by kind and id (issue 1820): a picker shows the name with
     * the id beside it. Kinds without names (flags, knowledge, conversations, models) are left out.
     */
    names?: RefNames;
    /** Each ranking's entries' names, by ranking and entry id. */
    rankingEntryNames?: Record<string, Record<string, string>>;
}

/** The kinds of refs that have names: what a picker of each shows beside the id. */
export type NamedRefKind = "items" | "stats" | "acts" | "goals" | "rooms" | "worlds" | "characters" | "objects" | "questions" | "rankings" | "instruments" | "movers" | "hotspots";

/** Names by kind, then id. */
export type RefNames = Partial<Record<NamedRefKind, Record<string, string>>>;

/** What a picker of a kind shows beside each id: its name, when the kind has names. */
export function namesOf(refs: GameRefs, kind: string): Record<string, string> | undefined {
    return refs.names?.[kind as NamedRefKind];
}

/** An id as a reader knows it: its name when it has one, else the id itself. */
export function refName(refs: GameRefs, kind: string, id: string): string {
    return namesOf(refs, kind)?.[id] || id;
}

export const EMPTY_REFS: GameRefs = { items: [], flags: [], stats: [], acts: [], goals: [], goalDepths: {}, rooms: [], worlds: [], characters: [], objects: [], conversations: [], questions: [], knowledge: [], rankings: [], instruments: [], movers: [] };

/** The kinds whose ids rules name (goals come from acts). */
export const REF_KINDS = ["item", "flag", "stat", "act", "room", "world", "character", "object", "conversation", "question", "knowledge", "ranking", "instrument"] as const;

/** A goal as the game objects API returns it, as far as a rule names it. */
export interface GoalRef {
    id: string;
    name?: string;
    goals?: GoalRef[];
}

/** One object as the game objects API returns it, as far as the refs need it. */
export interface RefSource {
    id: string;
    name?: string;
    /** A room's place (what the game calls it) and label; a question's words. */
    place?: { name?: string };
    label?: string;
    text?: string;
    goals?: GoalRef[];
    entries?: { id: string; name?: string }[];
    plays?: { instrument: string }[];
    hotspots?: { id: string; name?: string; target?: object; door?: boolean }[];
    walkable?: FloorPoint[];
    start?: FloorPoint;
}

/** The refs of a game's objects, given each kind's list as the game objects API returns it. */
export function refsFrom(
    byKind: Partial<Record<(typeof REF_KINDS)[number], RefSource[]>>,
): GameRefs {
    const ids = (kind: (typeof REF_KINDS)[number]) => (byKind[kind] ?? []).map((o) => o.id);
    // A room is called by its place's name or its label, a question by its words, the rest by their name.
    const called = (o: RefSource) => o.name || o.place?.name || o.label || o.text || "";
    // The first of an id wins; a name that is just the id adds nothing.
    const namesBy = (list: readonly { id: string; name: string }[]) =>
        Object.fromEntries(list.filter((o) => o.name && o.name !== o.id).reverse().map((o) => [o.id, o.name]));
    const named = (kind: (typeof REF_KINDS)[number]) => namesBy((byKind[kind] ?? []).map((o) => ({ id: o.id, name: called(o) })));
    const roomHotspots = (byKind.room ?? []).flatMap((r) => r.hotspots ?? []);
    const goals = (byKind.act ?? []).flatMap((a) => goalTree(a.goals ?? []).map((p) => ({ ...p, act: a.id })));
    return {
        items: ids("item"), flags: ids("flag"), stats: ids("stat"), acts: ids("act"),
        goals: goals.map((p) => p.goal.id),
        goalDepths: Object.fromEntries(goals.map((p) => [p.goal.id, p.parents.length])),
        goalActs: Object.fromEntries(goals.map((p) => [p.goal.id, p.act])),
        rooms: ids("room"), worlds: ids("world"), characters: ids("character"), objects: ids("object"), conversations: ids("conversation"),
        questions: ids("question"), knowledge: ids("knowledge"),
        rankings: ids("ranking"),
        rankingEntries: Object.fromEntries((byKind.ranking ?? []).map((r) => [r.id, (r.entries ?? []).map((e) => e.id)])),
        instruments: ids("instrument"),
        characterInstruments: Object.fromEntries((byKind.character ?? []).map((c) => [c.id, (c.plays ?? []).map((p) => p.instrument)])),
        movers: [...new Set((byKind.room ?? []).flatMap((r) => (r.hotspots ?? []).filter((h) => h.target && "entity" in h.target).map((h) => h.id)))],
        hotspots: [...new Set((byKind.room ?? []).flatMap((r) => (r.hotspots ?? []).map((h) => h.id)))],
        roomDoors: Object.fromEntries((byKind.room ?? []).map((r) => [r.id, (r.hotspots ?? []).filter((h) => h.door === true).map((h) => h.id)])),
        roomErrands: Object.fromEntries(
            (byKind.room ?? []).map((r) => [r.id, (r.hotspots ?? []).filter((h) => h.target && "patrol" in h.target).map((h) => h.id)]),
        ),
        roomUnits: Object.fromEntries(
            (byKind.room ?? []).flatMap((r) => (r.start ? [[r.id, roomUnits({ walkable: r.walkable ?? [], start: r.start })]] : [])),
        ),
        names: {
            items: named("item"), stats: named("stat"), acts: named("act"), rooms: named("room"), worlds: named("world"), characters: named("character"),
            objects: named("object"), questions: named("question"), rankings: named("ranking"), instruments: named("instrument"),
            goals: namesBy(goals.map((p) => ({ id: p.goal.id, name: p.goal.name ?? "" }))),
            hotspots: namesBy(roomHotspots.map((h) => ({ id: h.id, name: h.name ?? "" }))),
            movers: namesBy(roomHotspots.filter((h) => h.target && "entity" in h.target).map((h) => ({ id: h.id, name: h.name ?? "" }))),
        },
        rankingEntryNames: Object.fromEntries((byKind.ranking ?? []).map((r) => [r.id, namesBy((r.entries ?? []).map((e) => ({ id: e.id, name: e.name ?? "" })))])),
    };
}

type RefKind = Exclude<keyof GameRefs, "goalDepths" | "hotspots" | "roomDoors" | "roomErrands" | "doors" | "goalActs" | "roomUnits" | "units" | "rankingEntries" | "characterInstruments" | "names" | "rankingEntryNames">;

const REF_OBJECT_KIND: Partial<Record<RefKind, GameObjectKind>> = {
    items: "item", flags: "flag", stats: "stat", acts: "act", rooms: "room", worlds: "world", characters: "character", objects: "object", conversations: "conversation",
    questions: "question", knowledge: "knowledge", rankings: "ranking", instruments: "instrument",
};

/** Where a picked id of a kind is edited: its own editor, or for a goal its act's. */
export function refTarget(kind: RefKind, refs: GameRefs): (id: string) => EditorTarget | null {
    if (kind === "goals") return (id) => (refs.goalActs?.[id] ? { kind: "act", id: refs.goalActs[id] } : null);
    const objectKind = REF_OBJECT_KIND[kind];
    return (id) => (objectKind ? { kind: objectKind, id } : null);
}

export const CONDITION_LABELS: Record<(typeof CONDITION_NAMES)[number], string> = {
    has: "carries item", wearing: "wears item", pickedUp: "has picked up", gathered: "has gathered", flag: "flag is set",
    stat: "stat at least", highest: "stat is the highest", act: "in act", goal: "goal reached", shown: "goal is shown", visited: "has visited room", world: "is in world", known: "knows", talked: "has talked to", named: "knows the name of", rank: "placed in the top",
    inBand: "is in the band", bandHas: "band has a player of", bandSize: "band size", bandNamed: "band is named", songs: "songs written", ran: "has just run across", ago: "time since", week: "week", day: "day", showNight: "show night", dayOver: "day is over", any: "any of", not: "NOT",
};

export const EFFECT_LABELS: Record<(typeof EFFECT_NAMES)[number], string> = {
    say: "say", goTo: "go to room", goBack: "go back", wait: "wait", pickUp: "pick up", give: "give item",
    take: "take item", wear: "wear item", takeOff: "take off item", gather: "gather", set: "set flag", talk: "talk to", changeStat: "change stat", reachGoal: "reach goal",
    addGoal: "add objective", move: "move", hide: "hide protagonist", show: "show protagonist",
    zoom: "zoom in on", zoomOut: "zoom out", closeChat: "close the chat", chat: "chat with", hold: "hold", putAway: "put away",
    compose: "write a song", sing: "sing the song",
    dollyZoom: "dolly zoom on", pullBack: "pull back to camera", expression: "face", announce: "call out", converse: "play conversation",
    ask: "open question", learn: "learn", fade: "fade", smoke: "hide in smoke", sound: "play sound", music: "change music", showRanking: "show ranking", showArticle: "show article", arrangeComplaints: "arrange complaints", lookout: "map-view lookout", join: "join the band", leave: "leave the band",
    face: "turn to look at", enter: "character comes in by a door", exit: "character goes out by a door",
    gesture: "gesture", perform: "perform", sit: "sit on a seat", stand: "stand up", lie: "lie on a seat", propState: "set prop state", closeWeek: "close week", nameBand: "name the band", recruitCard: "show musician card", startDay: "start day 1", endDay: "end the day", sleep: "sleep after the eve",
    caption: "title card", snap: "take photo", prompt: "ask the player", enterWorld: "go into world", connect: "string board",
};

const CONDITION_REF: Partial<Record<(typeof CONDITION_NAMES)[number], RefKind>> = {
    has: "items", wearing: "items", pickedUp: "items", flag: "flags", stat: "stats", highest: "stats", act: "acts", goal: "goals", shown: "goals", visited: "rooms", ran: "rooms", world: "worlds", known: "knowledge", talked: "characters", named: "characters", rank: "rankings", inBand: "characters", bandHas: "instruments",
};

/** What the id a condition names is called: `refName` for the kind the condition names. */
export function conditionRefName(refs: GameRefs, condition: string, id: string): string {
    const kind = CONDITION_REF[condition as (typeof CONDITION_NAMES)[number]];
    return kind ? refName(refs, kind, id) : id;
}

const EFFECT_REF: Partial<Record<(typeof EFFECT_NAMES)[number], RefKind>> = {
    goTo: "rooms", pickUp: "items", give: "items", take: "items", wear: "items", takeOff: "items", set: "flags", talk: "characters", chat: "characters", converse: "conversations", ask: "questions", learn: "knowledge", showRanking: "rankings", join: "characters", leave: "characters", recruitCard: "characters", changeStat: "stats", reachGoal: "goals", addGoal: "goals", hold: "objects", enterWorld: "worlds",
};

const inputClass =
    "h-7 rounded-md border border-border bg-surface-raised px-2 text-xs text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50";

function nameOf<T extends object>(value: T): string {
    return Object.keys(value)[0];
}

export function defaultCondition(name: (typeof CONDITION_NAMES)[number], refs: GameRefs): Condition {
    const first = (kind: RefKind) => refs[kind][0] ?? "";
    switch (name) {
        case "flag": return { flag: first("flags") };
        case "stat": return { stat: first("stats"), atLeast: 1 };
        case "highest": return { highest: first("stats"), among: refs.stats.slice(0, Math.max(2, refs.stats.indexOf(first("stats")) + 1)) };
        case "gathered": return { gathered: "" };
        case "rank": {
            const rank = first("rankings");
            return { rank, entry: refs.rankingEntries?.[rank]?.[0] ?? "", atMost: 1 };
        }
        case "bandSize": return { bandSize: { atLeast: 1 } };
        case "bandNamed": return { bandNamed: true };
        case "songs": return { songs: { atLeast: 1 } };
        case "ago": return { ago: { flag: first("flags") }, steps: 1 };
        case "week": return { week: { atLeast: 1 } };
        case "day": return { day: { atLeast: 1 } };
        case "showNight": return { showNight: true };
        case "dayOver": return { dayOver: true };
        case "any": return { any: [{ has: first("items") }] };
        case "not": return { not: { has: first("items") } };
        default: return { [name]: first(CONDITION_REF[name]!) } as Condition;
    }
}

export function defaultEffect(name: (typeof EFFECT_NAMES)[number], refs: GameRefs): Effect {
    const first = (kind: RefKind) => refs[kind][0] ?? "";
    switch (name) {
        case "say": return { say: "" };
        case "goBack": return { goBack: true };
        case "wait": return { wait: 1000 };
        case "gather": return { gather: "" };
        case "set": return { set: first("flags"), to: true };
        case "changeStat": return { changeStat: first("stats"), by: 1 };
        case "move": return { move: refs.movers[0] ?? "player", to: { x: 640, y: 600 } };
        case "hide": return { hide: "player" };
        case "zoom": return { zoom: refs.hotspots?.[0] ?? "" };
        case "zoomOut": return { zoomOut: true };
        case "closeChat": return { closeChat: true };
        case "fade": return { fade: "out" };
        case "smoke": return { smoke: [refs.hotspots?.[0] ?? ""] };
        case "sound": return { sound: "sfx/" };
        case "music": return { music: "music/" };
        case "hold": return { hold: first("objects") };
        case "putAway": return { putAway: true };
        case "compose": return { compose: 4, essentials: [], spots: [] };
        case "sing": return { sing: "" };
        case "dollyZoom": return { dollyZoom: "player" };
        case "pullBack": return { pullBack: "wide" };
        case "expression": return { expression: "surprised" };
        case "face": return { face: "player", by: first("characters") };
        case "announce": return { announce: "", at: ANNOUNCE_BUTTONS[0] };
        case "show": return { show: "player" };
        case "enter":
        case "exit": {
            const door = doorsFor(refs)[0] ?? "";
            return name === "enter" ? { enter: refs.movers[0] ?? "", via: door } : { exit: refs.movers[0] ?? "", via: door };
        }
        case "gesture": return { gesture: "nod" };
        case "perform": return { perform: "strum" };
        case "sit": return { sit: "" };
        case "stand": return { stand: true };
        case "lie": return { lie: "" };
        case "propState": return { propState: "empty", at: "" };
        case "closeWeek": return { closeWeek: true };
        case "nameBand": return { nameBand: true };
        case "showArticle": return { showArticle: true };
        case "arrangeComplaints": return { arrangeComplaints: true };
        case "lookout": return { lookout: true };
        case "startDay": return { startDay: true };
        case "endDay": return { endDay: true };
        case "sleep": return { sleep: true };
        case "caption": return { caption: "" };
        case "snap": return { snap: "{band}" };
        case "prompt": return { prompt: "Should we?", options: [{ text: "Yes", effects: [] }, { text: "Not now", effects: [] }] };
        case "connect": return { connect: [{ id: "a", name: "First photo", picture: "pictures/room/a.webp" }, { id: "b", name: "Second photo", picture: "pictures/room/b.webp" }], links: [["a", "b"]] };
        case "join": {
            const join = first("characters");
            return { join, as: refs.characterInstruments?.[join]?.[0] ?? first("instruments") };
        }
        default: return { [name]: first(EFFECT_REF[name]!) } as Effect;
    }
}

/** The doors an `enter` or `exit` can go by: the room's own in its editor, else every room's. */
function doorsFor(refs: GameRefs): string[] {
    return refs.doors ?? [...new Set(Object.values(refs.roomDoors ?? {}).flat())];
}

/** A pick from a fixed list, or none (`none` names it). */
function EnumSelect<T extends string>({ label, value, options, none, onChange }: { label: string; value: T | undefined; options: readonly T[]; none?: string; onChange: (value: T | undefined) => void }) {
    return (
        <select aria-label={label} value={value ?? ""} onChange={(e) => onChange(options.find((o) => o === e.target.value))} className={inputClass}>
            {none !== undefined && <option value="">{none}</option>}
            {options.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
    );
}

/** `value` with `key` set to `next`, or without it when `next` is undefined. */
function withOptional<T extends object, K extends string>(value: T, key: K, next: unknown): T {
    const { [key]: _old, ...rest } = value as Record<string, unknown>;
    return (next === undefined ? rest : { ...rest, [key]: next }) as T;
}

/**
 * A picker for an id of one kind; an id the game lacks is kept and marked missing. With `open`, an
 * icon beside it opens the picked object's editor (issue 1698).
 */
export function RefSelect({ value, options, onChange, label, allowNone, depths, open, names }: {
    value: string | undefined;
    options: string[];
    onChange: (value: string | undefined) => void;
    label: string;
    allowNone?: string;
    /**
     * What each option is called (issue 1820): an option with a name reads "Name — id", so it is
     * found by typing its name, and the id it stores is still shown. The value stays the id.
     */
    names?: Record<string, string>;
    /** How far to indent each option, for goals listed under their parents. */
    depths?: Record<string, number>;
    /** The editor of a picked id: an object kind, or a function for ids edited elsewhere. */
    open?: GameObjectKind | ((id: string) => EditorTarget | null);
}) {
    const missing = value !== undefined && value !== "" && !options.includes(value);
    const target = open && value && !missing ? (typeof open === "function" ? open(value) : { kind: open, id: value }) : null;
    const picked = value && !missing ? optionText(value, names) : undefined;
    const select = (
        <select
            aria-label={label}
            title={picked}
            value={value ?? ""}
            onChange={(e) => onChange(e.target.value === "" ? undefined : e.target.value)}
            className={cn(inputClass, "min-w-24 max-w-48", missing && "border-danger text-danger")}
        >
            {(allowNone !== undefined || value === undefined || value === "") && <option value="">{allowNone ?? "(pick one)"}</option>}
            {missing && <option value={value}>{`${value} (missing)`}</option>}
            {options.map((id) => <option key={id} value={id}>{"\u00a0\u00a0\u00a0".repeat(depths?.[id] ?? 0) + optionText(id, names)}</option>)}
        </select>
    );
    if (!open) return select;
    // The picker and its link wrap as one, so the link never lands on a line of its own.
    return (
        <span className="inline-flex items-center gap-1">
            {select}
            <OpenLink target={target} label={`Open ${value}`} />
        </span>
    );
}

/** An option as a picker lists it: "Name — id" when the id has a name, else the id. */
export function optionText(id: string, names?: Record<string, string>): string {
    const name = names?.[id];
    return name && name !== id ? `${name} \u2014 ${id}` : id;
}

function NumberInput({ value, onChange, label, min, step }: { value: number; onChange: (n: number) => void; label: string; min?: number; step?: string }) {
    return (
        <input
            type="number"
            aria-label={label}
            value={Number.isFinite(value) ? value : 0}
            min={min}
            step={step}
            onChange={(e) => onChange(e.target.value === "" ? 0 : Number(e.target.value))}
            className={cn(inputClass, "w-20")}
        />
    );
}

/** A line of dialogue: a box that grows with what is written, beside its speaker. */
function LineInput({ value, onChange, label }: { value: string; onChange: (s: string) => void; label: string }) {
    return (
        <textarea
            aria-label={label}
            value={value}
            placeholder="What is said"
            rows={2}
            onChange={(e) => onChange(e.target.value)}
            className={cn(inputClass, "h-auto flex-1 min-w-40 min-h-[3.5rem] resize-y py-1.5 leading-snug [field-sizing:content]")}
        />
    );
}

function TextInput({ value, onChange, label, placeholder, wide }: { value: string; onChange: (s: string) => void; label: string; placeholder?: string; wide?: boolean }) {
    return (
        <input
            type="text"
            aria-label={label}
            value={value}
            placeholder={placeholder}
            onChange={(e) => onChange(e.target.value)}
            className={cn(inputClass, wide ? "flex-1 min-w-40" : "w-32")}
        />
    );
}

/** A flag value: true, false, a number or text, typed as the author writes it. */
export function parseFlagValue(text: string): FlagValue {
    if (text === "true") return true;
    if (text === "false") return false;
    if (text.trim() !== "" && Number.isFinite(Number(text))) return Number(text);
    return text;
}

function FlagValueInput({ value, onChange, label }: { value: FlagValue | undefined; onChange: (v: FlagValue | undefined) => void; label: string }) {
    return (
        <input
            type="text"
            aria-label={label}
            value={value === undefined ? "" : String(value)}
            placeholder="true"
            onChange={(e) => onChange(e.target.value === "" ? undefined : parseFlagValue(e.target.value))}
            className={cn(inputClass, "w-20")}
        />
    );
}

/** A new point in a room in `units`: the middle of the front of the floor, as a room is laid out. */
export const newPoint = (units: FloorUnits = "scene"): FloorPoint => (units === "metres" ? { x: 0, z: -0.5 } : { x: 640, y: 600 });

/** A floor point's numbers, as it is written: x and y in scene pixels, or x and z in metres; a new one in `units`. */
export function PointInputs({ value, onChange, label, checkboxText = "at", units }: { value: FloorPoint | undefined; onChange: (p: FloorPoint | undefined) => void; label: string; checkboxText?: string; units?: FloorUnits }) {
    const written = value ? unitsOf(value) : (units ?? "scene");
    const plane = value ? planeOf(value) : null;
    return (
        <span className="inline-flex items-center gap-1 text-xs text-text-muted">
            <label className="inline-flex items-center gap-1">
                <input type="checkbox" checked={value !== undefined} onChange={(e) => onChange(e.target.checked ? newPoint(written) : undefined)} aria-label={`${label}: choose a point`} />
                {checkboxText}
            </label>
            {plane && (
                <>
                    <NumberInput label={`${label} x`} value={plane.x} onChange={(x) => onChange(pointIn(written, { ...plane, x }))} />
                    <NumberInput label={`${label} ${written === "metres" ? "z" : "y"}`} value={plane.y} onChange={(y) => onChange(pointIn(written, { ...plane, y }))} />
                    {written === "metres" && <span>m</span>}
                </>
            )}
        </span>
    );
}

const rowId = (index: number) => `row-${index}`;

/**
 * Rows that reorder by dragging their grip (pointer, or the keyboard: Space, the arrows, Space),
 * as well as by their up and down buttons. Each list is its own drag area, so a row stays in it.
 */
function SortableRows({ count, onMove, children }: { count: number; onMove: (from: number, to: number) => void; children: ReactNode }) {
    const sensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
        useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
    );
    const ids = Array.from({ length: count }, (_, i) => rowId(i));
    const end = ({ active, over }: DragEndEvent) => {
        if (!over || active.id === over.id) return;
        onMove(ids.indexOf(String(active.id)), ids.indexOf(String(over.id)));
    };
    return (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={end}>
            <SortableContext items={ids} strategy={verticalListSortingStrategy}>{children}</SortableContext>
        </DndContext>
    );
}

function RowShell({ children, index, count, onMove, onRemove, onAddBelow, noun, field }: {
    children: ReactNode;
    /** The row's path in its object, as the linter writes it (issue 1822). */
    field?: string;
    index: number;
    count: number;
    onMove: (to: number) => void;
    onRemove: () => void;
    /** Inserts a new row right after this one. */
    onAddBelow?: () => void;
    noun: string;
}) {
    const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: rowId(index) });
    return (
        <li
            ref={setNodeRef}
            {...fieldProps(field)}
            style={{ transform: CSS.Transform.toString(transform), transition }}
            className={cn("flex flex-wrap items-center gap-1.5 rounded-md border border-border bg-surface px-2 py-1.5", isDragging && "relative z-10 shadow-md")}
        >
            <button
                type="button"
                ref={setActivatorNodeRef}
                aria-label={`Drag ${noun} ${index + 1}`}
                className="-ml-1 cursor-grab touch-none p-0.5 text-text-muted hover:text-text-primary active:cursor-grabbing"
                {...attributes}
                {...listeners}
            >
                <GripVertical className="h-3 w-3" />
            </button>
            {children}
            <span className="ml-auto inline-flex gap-0.5">
                {onAddBelow && (
                    <button type="button" aria-label={`Add ${noun} below ${index + 1}`} title="Add a line below" onClick={onAddBelow} className="p-1 text-text-muted hover:text-accent">
                        <ListPlus className="h-3 w-3" />
                    </button>
                )}
                <button type="button" aria-label={`Move ${noun} ${index + 1} up`} disabled={index === 0} onClick={() => onMove(index - 1)} className="p-1 text-text-muted hover:text-text-primary disabled:opacity-30">
                    <ArrowUp className="h-3 w-3" />
                </button>
                <button type="button" aria-label={`Move ${noun} ${index + 1} down`} disabled={index === count - 1} onClick={() => onMove(index + 1)} className="p-1 text-text-muted hover:text-text-primary disabled:opacity-30">
                    <ArrowDown className="h-3 w-3" />
                </button>
                <button type="button" aria-label={`Remove ${noun} ${index + 1}`} onClick={onRemove} className="p-1 text-text-muted hover:text-danger">
                    <X className="h-3 w-3" />
                </button>
            </span>
        </li>
    );
}

function moved<T>(list: T[], from: number, to: number): T[] {
    const next = [...list];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    return next;
}

/** The condition naming another object; a highest condition's stat joins its among, which must hold it. */
function withRef(value: Condition, name: string, id: string): Condition {
    if ("highest" in value) return { ...value, highest: id, among: value.among.includes(id) || id === "" ? value.among : [...value.among, id] };
    return { ...value, [name]: id } as Condition;
}

/** The stats a highest condition compares, in order. */
function AmongList({ label, value, options, names, onChange }: { label: string; value: string[]; options: string[]; names?: Record<string, string>; onChange: (among: string[]) => void }) {
    const free = options.filter((id) => !value.includes(id));
    const swap = (i: number, j: number) => onChange(moved(value, i, j));
    return (
        <span className="inline-flex flex-wrap items-center gap-1 text-xs text-text-muted" aria-label={`${label}: among`}>
            of
            {value.map((id, i) => (
                <span key={`${id}-${i}`} className="inline-flex items-center gap-0.5 rounded-md border border-border px-1">
                    <RefSelect label={`${label}: among ${i + 1}`} value={id} options={[id, ...free]} names={names} onChange={(next) => onChange(value.map((v, j) => (j === i ? next ?? v : v)))} />
                    <button type="button" aria-label={`Move ${id} earlier`} disabled={i === 0} onClick={() => swap(i, i - 1)} className="p-0.5 disabled:opacity-30">
                        <ArrowUp className="h-3 w-3 -rotate-90" />
                    </button>
                    <button type="button" aria-label={`Move ${id} later`} disabled={i === value.length - 1} onClick={() => swap(i, i + 1)} className="p-0.5 disabled:opacity-30">
                        <ArrowDown className="h-3 w-3 -rotate-90" />
                    </button>
                    <button type="button" aria-label={`Remove ${id}`} disabled={value.length <= 2} onClick={() => onChange(value.filter((_, j) => j !== i))} className="p-0.5 disabled:opacity-30">
                        <X className="h-3 w-3" />
                    </button>
                </span>
            ))}
            {free.length > 0 && (
                <button type="button" aria-label={`${label}: add a stat to compare`} onClick={() => onChange([...value, free[0]])} className="p-0.5 hover:text-accent">
                    <Plus className="h-3 w-3" />
                </button>
            )}
        </span>
    );
}

/** How much a `changeStat` effect changes its stat by: a number, or `{ stat, times?, plus?, max? }` (Punland schema 1.54). */
function ChangeStatBy({ value, refs, label, onChange }: { value: Extract<Effect, { changeStat: string }>; refs: GameRefs; label: string; onChange: (e: Effect) => void }) {
    const { changeStat, by } = value;
    const isComputed = typeof by === "object";
    return (
        <span className="inline-flex flex-wrap items-center gap-1 text-xs text-text-muted">
            by
            <select
                aria-label={`${label}: amount mode`}
                value={isComputed ? "computed" : "number"}
                onChange={(e) => onChange({ changeStat, by: e.target.value === "computed" ? { stat: refs.stats[0] ?? "" } : 1 })}
                className={inputClass}
            >
                <option value="number">a number</option>
                <option value="computed">from a stat</option>
            </select>
            {isComputed ? (
                <>
                    <RefSelect
                        label={`${label}: source stat`}
                        value={by.stat}
                        options={refs.stats}
                        names={namesOf(refs, "stats")}
                        open="stat"
                        onChange={(stat) => onChange({ changeStat, by: { ...by, stat: stat ?? "" } })}
                    />
                    ×
                    <NumberInput
                        label={`${label}: times`}
                        step="any"
                        value={by.times ?? 1}
                        onChange={(times) => onChange({ changeStat, by: withOptional(by, "times", times === 1 ? undefined : times) })}
                    />
                    +
                    <NumberInput
                        label={`${label}: plus`}
                        step="any"
                        value={by.plus ?? 0}
                        onChange={(plus) => onChange({ changeStat, by: withOptional(by, "plus", plus === 0 ? undefined : plus) })}
                    />
                    <label className="inline-flex items-center gap-1 text-xs text-text-muted">
                        <input
                            type="checkbox"
                            aria-label={`${label}: max cap on`}
                            checked={by.max !== undefined}
                            onChange={(e) => onChange({ changeStat, by: withOptional(by, "max", e.target.checked ? 100 : undefined) })}
                        />
                        max
                        {by.max !== undefined && (
                            <NumberInput
                                label={`${label}: max`}
                                step="any"
                                value={by.max}
                                onChange={(max) => onChange({ changeStat, by: { ...by, max } })}
                            />
                        )}
                    </label>
                </>
            ) : (
                <NumberInput label={`${label}: by`} value={by} onChange={(next) => onChange({ changeStat, by: next })} />
            )}
        </span>
    );
}

/** What a stat condition's stat must reach: a number, or another stat plus an offset (Punland schema 1.21). */
function StatBar({ value, refs, label, onChange }: { value: Extract<Condition, { atLeast: unknown }>; refs: GameRefs; label: string; onChange: (c: Condition) => void }) {
    const { stat, atLeast } = value;
    const others = refs.stats.filter((id) => id !== stat);
    return (
        <span className="inline-flex flex-wrap items-center gap-1 text-xs text-text-muted">
            at least
            <select
                aria-label={`${label}: compared with`}
                value={typeof atLeast === "number" ? "number" : "stat"}
                onChange={(e) => onChange({ stat, atLeast: e.target.value === "number" ? 1 : { stat: others[0] ?? "" } })}
                className={inputClass}
            >
                <option value="number">a number</option>
                <option value="stat">another stat</option>
            </select>
            {typeof atLeast === "number" ? (
                <NumberInput label={`${label}: at least`} value={atLeast} onChange={(n) => onChange({ stat, atLeast: n })} />
            ) : (
                <>
                    <RefSelect label={`${label}: other stat`} value={atLeast.stat} options={others} names={namesOf(refs, "stats")} open="stat" onChange={(id) => onChange({ stat, atLeast: { ...atLeast, stat: id ?? "" } })} />
                    plus
                    <NumberInput
                        label={`${label}: plus`}
                        value={atLeast.plus ?? 0}
                        onChange={(plus) => onChange({ stat, atLeast: plus === 0 ? { stat: atLeast.stat } : { stat: atLeast.stat, plus } })}
                    />
                </>
            )}
        </span>
    );
}

type BandSize = { atLeast?: number; atMost?: number };

/** A skill from 1 to 5, in words, or none. */
export function SkillSelect({ label, value, none, onChange }: { label: string; value: number | undefined; none?: string; onChange: (skill: number | undefined) => void }) {
    return (
        <select aria-label={label} value={value ?? ""} onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))} className={inputClass}>
            {none !== undefined && <option value="">{none}</option>}
            {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}: {skillWord(n)}{none !== undefined && n > 1 ? " or better" : ""}</option>)}
        </select>
    );
}

/** A non-negative range (band size, songs written, or week): at least and at most, each optional, never both left out. */
function BandSizeFields({ label, value, onChange, unit = "members" }: { label: string; value: BandSize; onChange: (b: BandSize) => void; unit?: string }) {
    const bound = (key: keyof BandSize, other: keyof BandSize) => (
        <label className="inline-flex items-center gap-1 text-xs text-text-muted">
            <input
                type="checkbox"
                aria-label={`${label}: ${key === "atLeast" ? "at least" : "at most"} on`}
                checked={value[key] !== undefined}
                disabled={value[key] !== undefined && value[other] === undefined}
                onChange={(e) => {
                    const { [key]: _, ...rest } = value;
                    onChange(e.target.checked ? { ...rest, [key]: value[other] ?? 1 } : rest);
                }}
            />
            {key === "atLeast" ? "at least" : "at most"}
            {value[key] !== undefined && <NumberInput label={`${label}: ${key === "atLeast" ? "at least" : "at most"}`} min={0} value={value[key]!} onChange={(n) => onChange({ ...value, [key]: n })} />}
        </label>
    );
    return (
        <>
            {bound("atLeast", "atMost")}
            {bound("atMost", "atLeast")}
            {unit && <span className="text-xs text-text-muted">{unit}</span>}
        </>
    );
}

/** The fields of one condition (its name picker included). */
export function ConditionFields({ value, refs, onChange, label, exclude }: { value: Condition; refs: GameRefs; onChange: (c: Condition) => void; label: string; exclude?: readonly (typeof CONDITION_NAMES)[number][] }) {
    const name = nameOf(value) as (typeof CONDITION_NAMES)[number];
    const ref = CONDITION_REF[name];
    const v = value as Record<string, unknown>;
    const kinds = exclude?.length ? CONDITION_NAMES.filter((n) => n === name || !exclude.includes(n)) : CONDITION_NAMES;
    return (
        <>
            <select
                aria-label={`${label}: kind`}
                value={name}
                onChange={(e) => onChange(defaultCondition(e.target.value as (typeof CONDITION_NAMES)[number], refs))}
                className={cn(inputClass, "font-medium")}
            >
                {kinds.map((n) => <option key={n} value={n}>{CONDITION_LABELS[n]}</option>)}
            </select>
            {name === "not" ? (
                <ConditionFields value={(value as { not: Condition }).not} refs={refs} label={`${label} (not)`} exclude={exclude} onChange={(inner) => onChange({ not: inner })} />
            ) : name === "any" ? (
                <div className="w-full basis-full border-l-2 border-border pl-2 pt-1">
                    <ConditionList
                        value={(value as { any: Condition[] }).any}
                        refs={refs}
                        joiner="or"
                        label={`${label} option`}
                        emptyText="Add at least one condition"
                        exclude={exclude}
                        onChange={(any) => onChange({ any })}
                    />
                </div>
            ) : name === "gathered" ? (
                <TextInput label={`${label}: what`} value={String(v.gathered ?? "")} onChange={(s) => onChange({ gathered: s })} />
            ) : name === "bandSize" ? (
                <BandSizeFields label={label} value={(value as { bandSize: BandSize }).bandSize} onChange={(bandSize) => onChange({ bandSize })} />
            ) : name === "bandNamed" || name === "showNight" || name === "dayOver" ? (
                null
            ) : name === "songs" ? (
                <BandSizeFields label={label} unit="songs" value={(value as { songs: BandSize }).songs} onChange={(songs) => onChange({ songs })} />
            ) : name === "week" ? (
                <BandSizeFields label={label} unit="" value={(value as { week: BandSize }).week} onChange={(week) => onChange({ week })} />
            ) : name === "day" ? (
                <BandSizeFields label={label} unit="" value={(value as { day: BandSize }).day} onChange={(day) => onChange({ day })} />
            ) : name === "ago" ? (
                (() => {
                    const c = value as Extract<Condition, { ago: unknown }>;
                    const targetKind = "flag" in c.ago ? "flag" : "talked" in c.ago ? "talked" : "shown";
                    const targetRef: RefKind = targetKind === "flag" ? "flags" : targetKind === "talked" ? "characters" : "goals";
                    const targetId = "flag" in c.ago ? c.ago.flag : "talked" in c.ago ? c.ago.talked : c.ago.shown;
                    return (
                        <>
                            <select
                                aria-label={`${label}: ago target`}
                                value={targetKind}
                                onChange={(e) => {
                                    const next = e.target.value;
                                    const ago = next === "flag" ? { flag: refs.flags[0] ?? "" } : next === "talked" ? { talked: refs.characters[0] ?? "" } : { shown: refs.goals[0] ?? "" };
                                    onChange({ ...c, ago });
                                }}
                                className={inputClass}
                            >
                                <option value="flag">flag set</option>
                                <option value="talked">talked to</option>
                                <option value="shown">goal shown</option>
                            </select>
                            <RefSelect
                                label={`${label}: ${targetKind}`}
                                value={targetId}
                                options={refs[targetRef]}
                                names={namesOf(refs, targetRef)}
                                depths={targetRef === "goals" ? refs.goalDepths : undefined}
                                open={refTarget(targetRef, refs)}
                                onChange={(id) => {
                                    const ago = targetKind === "flag" ? { flag: id ?? "" } : targetKind === "talked" ? { talked: id ?? "" } : { shown: id ?? "" };
                                    onChange({ ...c, ago });
                                }}
                            />
                            <span className="inline-flex items-center gap-1 text-xs text-text-muted">
                                at least <NumberInput label={`${label}: steps`} min={0} value={c.steps} onChange={(steps) => onChange({ ...c, steps })} />
                            </span>
                            <select
                                aria-label={`${label}: unit`}
                                value={c.of ?? ""}
                                onChange={(e) => onChange(withOptional(c, "of", e.target.value || undefined))}
                                className={inputClass}
                            >
                                <option value="">steps</option>
                                <option value="week">weeks</option>
                                <option value="day">days</option>
                                {refs.stats.map((s) => <option key={s} value={s}>{optionText(s, namesOf(refs, "stats"))}</option>)}
                            </select>
                        </>
                    );
                })()
            ) : (
                <RefSelect label={`${label}: ${name}`} value={v[name] as string} options={refs[ref!]} names={namesOf(refs, ref!)} depths={ref === "goals" ? refs.goalDepths : undefined} open={refTarget(ref!, refs)} onChange={(id) => onChange(withRef(value, name, id ?? ""))} />
            )}
            {name === "rank" && (() => {
                const c = value as { rank: string; entry: string; atMost: number };
                return (
                    <>
                        <span className="text-xs text-text-muted">entry</span>
                        <RefSelect label={`${label}: entry`} value={c.entry} options={refs.rankingEntries?.[c.rank] ?? []} names={refs.rankingEntryNames?.[c.rank]} onChange={(entry) => onChange({ ...c, entry: entry ?? "" })} />
                        <span className="inline-flex items-center gap-1 text-xs text-text-muted">
                            top <NumberInput label={`${label}: top`} min={1} value={c.atMost} onChange={(atMost) => onChange({ ...c, atMost })} />
                        </span>
                    </>
                );
            })()}
            {name === "bandHas" && (
                <SkillSelect label={`${label}: skill`} value={(value as { skill?: number }).skill} none="any skill" onChange={(skill) => {
                    const { bandHas } = value as { bandHas: string };
                    onChange(skill === undefined ? { bandHas } : { bandHas, skill });
                }} />
            )}
            {name === "flag" && (
                <span className="inline-flex items-center gap-1 text-xs text-text-muted">
                    is <FlagValueInput label={`${label}: value`} value={(value as { is?: FlagValue }).is} onChange={(is) => {
                        const { flag } = value as { flag: string };
                        onChange(is === undefined ? { flag } : { flag, is });
                    }} />
                </span>
            )}
            {name === "highest" && (() => {
                const c = value as Extract<Condition, { highest: string }>;
                return (
                    <>
                        <AmongList
                            label={label}
                            value={c.among}
                            options={refs.stats}
                            names={namesOf(refs, "stats")}
                            onChange={(among) => onChange({ ...c, among })}
                        />
                        <span className="inline-flex items-center gap-1 text-xs text-text-muted">
                            on a tie
                            <select
                                aria-label={`${label}: tie`}
                                value={c.tie ?? "first"}
                                onChange={(e) => {
                                    const tie = e.target.value as HighestTie;
                                    onChange(withOptional(c, "tie", tie === "first" ? undefined : tie));
                                }}
                                className={inputClass}
                            >
                                <option value="first">first listed wins</option>
                                <option value="recent">most recent wins</option>
                            </select>
                        </span>
                    </>
                );
            })()}
            {name === "stat" && <StatBar value={value as Extract<Condition, { atLeast: unknown }>} refs={refs} label={label} onChange={onChange} />}
        </>
    );
}

/** The fields of one effect (its name picker included). */
/** How a conversation plays: the panel, the room, or a cutscene (Punland's play modes); `none` leaves it to the conversation. */
export const PLAY_LABELS: Record<PlayMode, string> = { chat: "in the panel", room: "in the room", cutscene: "as a cutscene" };

export function PlaySelect({ label, value, none, onChange }: { label: string; value: PlayMode | undefined; none: string; onChange: (play: PlayMode | undefined) => void }) {
    return (
        <select aria-label={label} value={value ?? ""} onChange={(e) => onChange((e.target.value || undefined) as PlayMode | undefined)} className={inputClass}>
            <option value="">{none}</option>
            {PLAY_MODES.map((m) => <option key={m} value={m}>{PLAY_LABELS[m]}</option>)}
        </select>
    );
}

export function EffectFields({ value, refs, onChange, label }: { value: Effect; refs: GameRefs; onChange: (e: Effect) => void; label: string }) {
    const name = nameOf(value) as (typeof EFFECT_NAMES)[number];
    const ref = EFFECT_REF[name];
    const v = value as Record<string, unknown>;
    return (
        <>
            <select
                aria-label={`${label}: kind`}
                value={name}
                onChange={(e) => onChange(defaultEffect(e.target.value as (typeof EFFECT_NAMES)[number], refs))}
                className={cn(inputClass, "font-medium")}
            >
                {EFFECT_NAMES.map((n) => <option key={n} value={n}>{EFFECT_LABELS[n]}</option>)}
            </select>
            {name === "say" && (
                <>
                    <RefSelect label={`${label}: speaker`} value={v.by as string | undefined} options={refs.characters} names={namesOf(refs, "characters")} allowNone="(protagonist)" open="character" onChange={(by) => onChange(withOptional(value, "by", by))} />
                    <LineInput label={`${label}: line`} value={String(v.say ?? "")} onChange={(say) => onChange({ ...(value as { say: string; by?: string }), say })} />
                    <EnumSelect<Gesture> label={`${label}: gesture`} value={v.gesture as Gesture | undefined} options={GESTURES} none="(no gesture)" onChange={(gesture) => onChange(withOptional(value, "gesture", gesture))} />
                    <EnumSelect<Mood> label={`${label}: mood`} value={v.mood as Mood | undefined} options={MOODS} none="(no mood)" onChange={(mood) => onChange(withOptional(value, "mood", mood))} />
                </>
            )}
            {(name === "gesture" || name === "perform") && (
                <RefSelect label={`${label}: who`} value={v.by as string | undefined} options={refs.characters} names={namesOf(refs, "characters")} allowNone="(protagonist)" open="character" onChange={(by) => onChange(withOptional(value, "by", by))} />
            )}
            {name === "gesture" && (
                <EnumSelect<Gesture> label={`${label}: gesture`} value={v.gesture as Gesture} options={GESTURES} onChange={(gesture) => onChange({ ...(value as { by?: string }), gesture: gesture ?? "nod" })} />
            )}
            {name === "perform" && (
                <EnumSelect<Performance> label={`${label}: performs`} value={(v.perform ?? undefined) as Performance | undefined} options={PERFORMANCES} none="(stops performing)" onChange={(perform) => onChange({ ...(value as { by?: string }), perform: perform ?? null })} />
            )}
            {name === "sit" && (
                <TextInput label={`${label}: seat`} placeholder="seat id (seat_<id> node)" value={String(v.sit ?? "")} onChange={(sit) => onChange({ sit })} />
            )}
            {name === "propState" && (() => {
                const p = value as { propState: string; at: string };
                return (
                    <>
                        <TextInput label={`${label}: state`} placeholder="state (state_<name>)" value={p.propState} onChange={(propState) => onChange({ ...p, propState })} />
                        <span className="text-xs text-text-muted">at</span>
                        <TextInput label={`${label}: place`} placeholder="place id (place_<id>)" value={p.at} onChange={(at) => onChange({ ...p, at })} />
                    </>
                );
            })()}
            {(name === "enter" || name === "exit") && (() => {
                const d = value as { enter?: string; exit?: string; via: string; to?: FloorPoint };
                const who = d.enter ?? d.exit ?? "";
                return (
                    <>
                        <RefSelect label={`${label}: who`} value={who} options={refs.movers} names={namesOf(refs, "movers")} onChange={(id) => onChange({ ...d, [name]: id ?? "" } as Effect)} />
                        <span className="text-xs text-text-muted">by</span>
                        <RefSelect label={`${label}: door`} value={d.via} options={doorsFor(refs)} names={namesOf(refs, "hotspots")} onChange={(via) => onChange({ ...d, via: via ?? "" } as Effect)} />
                        {name === "enter" && (
                            <PointInputs label={`${label}: to`} value={d.to} checkboxText="to" units={refs.units} onChange={(to) => onChange(withOptional(d, "to", to) as Effect)} />
                        )}
                    </>
                );
            })()}
            {name === "wait" && (
                <span className="inline-flex items-center gap-1 text-xs text-text-muted">
                    <NumberInput label={`${label}: milliseconds`} min={0} value={Number(v.wait)} onChange={(wait) => onChange({ wait })} /> ms
                </span>
            )}
            {name === "gather" && <TextInput label={`${label}: what`} value={String(v.gather ?? "")} onChange={(gather) => onChange({ gather })} />}
            {(name === "hold" || name === "putAway") && (
                <RefSelect label={`${label}: who`} value={v.by as string | undefined} options={refs.characters} names={namesOf(refs, "characters")} allowNone="(protagonist)" open="character" onChange={(by) => {
                    const { by: _, ...rest } = value as { by?: string };
                    onChange((by === undefined ? rest : { ...rest, by }) as Effect);
                }} />
            )}
            {name === "hold" && (
                <TextInput
                    label={`${label}: state`}
                    placeholder="state (optional)"
                    value={String(v.state ?? "")}
                    onChange={(state) => {
                        const { state: _, ...rest } = value as { state?: string };
                        onChange((state ? { ...rest, state } : rest) as Effect);
                    }}
                />
            )}
            {name === "compose" && (() => {
                const c = value as Extract<Effect, { compose: number }>;
                const units = refs.units;
                return (
                    <>
                        <label className="inline-flex items-center gap-1 text-xs text-text-muted">
                            <input
                                type="checkbox"
                                aria-label={`${label}: memories mode`}
                                checked={c.memories === true}
                                onChange={(e) => {
                                    if (e.target.checked) {
                                        const { essentials: _e, ...rest } = c;
                                        onChange({ ...rest, compose: 3, memories: true });
                                    } else {
                                        const { memories: _m, quality: _q, needMore: _n, ...rest } = c;
                                        onChange({ ...rest, essentials: c.essentials ?? [] });
                                    }
                                }}
                            />
                            memories
                        </label>
                        <span className="inline-flex items-center gap-1 text-xs text-text-muted">
                            picks <NumberInput label={`${label}: picks`} min={1} value={c.compose} onChange={(compose) => onChange({ ...c, compose })} />
                        </span>
                        {c.memories ? (
                            <>
                                <span className="text-xs text-text-muted">quality</span>
                                <RefSelect label={`${label}: quality stat`} value={c.quality} options={refs.stats} names={namesOf(refs, "stats")} allowNone="(none)" open="stat" onChange={(quality) => onChange(withOptional(c, "quality", quality))} />
                                <TextInput label={`${label}: needMore`} placeholder="needMore line (optional)" wide value={c.needMore ?? ""} onChange={(needMore) => onChange(withOptional(c, "needMore", needMore.trim() ? needMore : undefined))} />
                            </>
                        ) : (
                            <TextInput
                                label={`${label}: essentials`}
                                placeholder="essentials: ids, comma-separated"
                                wide
                                value={(c.essentials ?? []).join(", ")}
                                onChange={(text) => onChange({ ...c, essentials: text.split(",").map((id) => id.trim()).filter(Boolean) })}
                            />
                        )}
                        {c.spots.map((spot, i) => {
                            const plane = planeOf(spot);
                            const set = (next: ComposeSpot) => onChange({ ...c, spots: c.spots.map((s, j) => (j === i ? next : s)) });
                            // A spot keeps its pose as it moves.
                            const at = (p: { x: number; y: number }) => set(withOptional(pointIn(unitsOf(spot), p), "pose", spot.pose) as ComposeSpot);
                            return (
                                <span key={i} className="inline-flex items-center gap-1 text-xs text-text-muted">
                                    spot {i + 1}
                                    <NumberInput label={`${label}: spot ${i + 1} x`} value={plane.x} onChange={(x) => at({ ...plane, x })} />
                                    <NumberInput label={`${label}: spot ${i + 1} ${unitsOf(spot) === "metres" ? "z" : "y"}`} value={plane.y} onChange={(y) => at({ ...plane, y })} />
                                    <EnumSelect<Pose> label={`${label}: spot ${i + 1} pose`} value={spot.pose} options={POSES} none="(stands)" onChange={(pose) => set(withOptional(spot, "pose", pose))} />
                                    <button type="button" aria-label={`${label}: remove spot ${i + 1}`} onClick={() => onChange({ ...c, spots: c.spots.filter((_, j) => j !== i) })}>×</button>
                                </span>
                            );
                        })}
                        <button type="button" className="text-xs text-text-muted" onClick={() => onChange({ ...c, spots: [...c.spots, newPoint(units)] })}>+ spot</button>
                        <div className="w-full basis-full border-l-2 border-border pl-2 pt-1">
                            <div className="text-[11px] uppercase tracking-wide text-text-muted">When a song is written</div>
                            <EffectList
                                value={c.onWritten ?? []}
                                refs={refs}
                                label={`${label} onWritten`}
                                onChange={(onWritten) => onChange(withOptional(c, "onWritten", onWritten.length > 0 ? onWritten : undefined))}
                            />
                        </div>
                    </>
                );
            })()}
            {name === "snap" && (
                <>
                    <LineInput label={`${label}: written on the print`} value={String(v.snap ?? "")} onChange={(snap) => onChange({ ...(value as { ms?: number }), snap })} />
                    <span className="inline-flex items-center gap-1 text-xs text-text-muted">
                        for <NumberInput label={`${label}: milliseconds`} min={1} value={Number(v.ms ?? 3000)} onChange={(ms) => onChange({ snap: String(v.snap ?? ""), ms })} /> ms
                    </span>
                </>
            )}
            {name === "caption" && (
                <>
                    <LineInput label={`${label}: title card`} value={String(v.caption ?? "")} onChange={(caption) => onChange({ ...(value as { ms?: number }), caption })} />
                    <span className="inline-flex items-center gap-1 text-xs text-text-muted">
                        for <NumberInput label={`${label}: milliseconds`} min={1} value={Number(v.ms ?? 2500)} onChange={(ms) => onChange({ caption: String(v.caption ?? ""), ms })} /> ms
                    </span>
                </>
            )}
            {name === "sing" && (
                <LineInput label={`${label}: line without a song`} value={String(v.sing ?? "")} onChange={(sing) => onChange({ sing })} />
            )}
            {(name === "zoom" || name === "dollyZoom") && (
                <RefSelect label={`${label}: hotspot`} value={v[name] === "player" ? undefined : String(v[name] ?? "")} options={refs.hotspots ?? []} names={namesOf(refs, "hotspots")} allowNone="(protagonist)" onChange={(on) => {
                    const target = on ?? "player";
                    onChange(name === "zoom" ? { zoom: target } : { ...(value as { ms?: number }), dollyZoom: target });
                }} />
            )}
            {name === "dollyZoom" && (
                <span className="inline-flex items-center gap-1 text-xs text-text-muted">
                    over <NumberInput label={`${label}: milliseconds`} min={1} value={Number(v.ms ?? 3000)} onChange={(ms) => onChange({ dollyZoom: String(v.dollyZoom ?? "player"), ms })} /> ms
                </span>
            )}
            {name === "smoke" && (() => {
                const { smoke, ms } = value as { smoke: string[]; ms?: number };
                const timed = ms !== undefined ? { ms } : {};
                return (
                    <>
                        {smoke.map((on, i) => (
                            <RefSelect key={i} label={`${label}: hotspot ${i + 1}`} value={on} options={refs.hotspots ?? []} names={namesOf(refs, "hotspots")} allowNone={smoke.length > 1 ? "(remove)" : undefined} onChange={(id) => {
                                if (id === undefined && smoke.length === 1) return;
                                onChange({ smoke: id === undefined ? smoke.filter((_, j) => j !== i) : smoke.map((was, j) => (j === i ? id : was)), ...timed });
                            }} />
                        ))}
                        <RefSelect label={`${label}: one more hotspot`} value={undefined} options={(refs.hotspots ?? []).filter((id) => !smoke.includes(id))} names={namesOf(refs, "hotspots")} allowNone="(and...)" onChange={(id) => id && onChange({ smoke: [...smoke, id], ...timed })} />
                        <span className="inline-flex items-center gap-1 text-xs text-text-muted">
                            within <NumberInput label={`${label}: milliseconds`} min={1} value={Number(ms ?? 2000)} onChange={(to) => onChange({ smoke, ms: to })} /> ms
                        </span>
                    </>
                );
            })()}
            {name === "pullBack" && (
                <span className="inline-flex items-center gap-1 text-xs text-text-muted">
                    cam_<LineInput label={`${label}: scene camera`} value={String(v.pullBack ?? "")} onChange={(pullBack) => onChange({ ...(value as { ms?: number }), pullBack })} />
                    over <NumberInput label={`${label}: milliseconds`} min={1} value={Number(v.ms ?? 8000)} onChange={(ms) => onChange({ pullBack: String(v.pullBack ?? "wide"), ms })} /> ms
                </span>
            )}
            {name === "fade" && (() => {
                const f = value as { fade: "out" | "in"; ms?: number; colour?: "black" | "white" };
                return (
                    <>
                        <select aria-label={`${label}: direction`} value={f.fade} onChange={(e) => onChange({ ...f, fade: e.target.value as "out" | "in" })} className={inputClass}>
                            <option value="out">out to</option>
                            <option value="in">in from</option>
                        </select>
                        <select aria-label={`${label}: colour`} value={f.colour ?? "black"} onChange={(e) => {
                            const { colour: _, ...rest } = f;
                            onChange(e.target.value === "white" ? { ...rest, colour: "white" } : rest);
                        }} className={inputClass}>
                            <option value="black">black</option>
                            <option value="white">white</option>
                        </select>
                        <span className="inline-flex items-center gap-1 text-xs text-text-muted">
                            over <NumberInput label={`${label}: milliseconds`} min={1} value={Number(f.ms ?? 600)} onChange={(ms) => onChange({ ...f, ms })} /> ms
                        </span>
                    </>
                );
            })()}
            {name === "sound" && (
                <LineInput label={`${label}: sound id`} value={String(v.sound ?? "")} onChange={(sound) => onChange({ sound })} />
            )}
            {name === "music" && (() => {
                const m = value as { music: string | null; ms?: number };
                return (
                    <>
                        <label className="inline-flex items-center gap-1 text-xs text-text-muted">
                            <input type="checkbox" aria-label={`${label}: stop the music`} checked={m.music === null} onChange={(e) => onChange({ ...m, music: e.target.checked ? null : "music/" })} />
                            stop
                        </label>
                        {m.music !== null && <LineInput label={`${label}: music id`} value={m.music} onChange={(music) => onChange({ ...m, music })} />}
                        <span className="inline-flex items-center gap-1 text-xs text-text-muted">
                            over <NumberInput label={`${label}: milliseconds`} min={0} value={Number(m.ms ?? 1000)} onChange={(ms) => onChange({ ...m, ms })} /> ms
                        </span>
                    </>
                );
            })()}
            {name === "announce" && (
                <>
                    <LineInput label={`${label}: call-out`} value={String(v.announce ?? "")} onChange={(announce) => onChange({ announce, at: String(v.at ?? ANNOUNCE_BUTTONS[0]) })} />
                    <span className="text-xs text-text-muted">on</span>
                    <select
                        aria-label={`${label}: button`}
                        value={String(v.at ?? ANNOUNCE_BUTTONS[0])}
                        onChange={(e) => onChange({ announce: String(v.announce ?? ""), at: e.target.value })}
                        className={inputClass}
                    >
                        {ANNOUNCE_BUTTONS.map((b) => <option key={b} value={b}>the {b}</option>)}
                        {refs.worlds.map((w) => <option key={w} value={w}>world: {w}</option>)}
                    </select>
                </>
            )}
            {name === "expression" && (
                <>
                    <RefSelect label={`${label}: who`} value={v.by as string | undefined} options={refs.characters} names={namesOf(refs, "characters")} allowNone="(protagonist)" open="character" onChange={(by) => {
                        const expression = v.expression as (typeof EXPRESSIONS)[number];
                        onChange(by === undefined ? { expression } : { expression, by });
                    }} />
                    <select
                        aria-label={`${label}: expression`}
                        value={String(v.expression ?? "neutral")}
                        onChange={(e) => onChange({ ...(value as { by?: string }), expression: e.target.value as (typeof EXPRESSIONS)[number] })}
                        className={inputClass}
                    >
                        {EXPRESSIONS.map((x) => <option key={x} value={x}>{x}</option>)}
                    </select>
                </>
            )}
            {name === "face" && (() => {
                const f = value as { face: FloorPoint | "player" | "camera"; by: string };
                const towards = typeof f.face === "string" ? f.face : "point";
                return (
                    <>
                        <RefSelect label={`${label}: who`} value={f.by} options={refs.characters} open="character" onChange={(by) => onChange({ ...f, by: by ?? "" })} />
                        <select
                            aria-label={`${label}: looks at`}
                            value={towards}
                            onChange={(e) => onChange({ ...f, face: e.target.value === "point" ? newPoint(refs.units ?? "scene") : (e.target.value as "player" | "camera") })}
                            className={inputClass}
                        >
                            <option value="player">the protagonist</option>
                            <option value="camera">the camera</option>
                            <option value="point">a point</option>
                        </select>
                        {typeof f.face === "object" && (
                            <PointInputs label={`${label}: looks at`} value={f.face} checkboxText="point" units={refs.units} onChange={(face) => onChange({ ...f, face: face ?? "camera" })} />
                        )}
                    </>
                );
            })()}
            {name === "converse" && (
                <PlaySelect label={`${label}: plays`} value={v.play as PlayMode | undefined} none="as it says" onChange={(play) => {
                    const { play: _, ...rest } = value as { converse: string; at?: string; play?: PlayMode };
                    onChange(play === undefined ? rest : { ...rest, play });
                }} />
            )}
            {ref && (
                <RefSelect label={`${label}: ${name}`} value={v[name] as string} options={refs[ref]} names={namesOf(refs, ref)} depths={ref === "goals" ? refs.goalDepths : undefined} open={refTarget(ref, refs)} onChange={(id) => onChange({ ...value, [name]: id ?? "" } as Effect)} />
            )}
            {name === "join" && (() => {
                const j = value as { join: string; as: string };
                const plays = refs.characterInstruments?.[j.join];
                return (
                    <>
                        <span className="text-xs text-text-muted">as</span>
                        <RefSelect label={`${label}: as`} value={j.as} options={plays && plays.length > 0 ? plays : refs.instruments} names={namesOf(refs, "instruments")} open={j.as === CHOICE_TOKEN ? undefined : refTarget("instruments", refs)} onChange={(as) => onChange({ ...j, as: as ?? "" })} />
                    </>
                );
            })()}
            {name === "goTo" && (
                <>
                    <PointInputs label={`${label}: arrival`} value={v.at as FloorPoint | undefined} units={refs.roomUnits?.[String(v.goTo ?? "")]} onChange={(at) => onChange(withOptional(value, "at", at))} />
                    <RefSelect label={`${label}: through door`} value={v.via as string | undefined} options={refs.roomDoors?.[String(v.goTo ?? "")] ?? []} names={namesOf(refs, "hotspots")} allowNone="(no door)" onChange={(via) => onChange(withOptional(value, "via", via))} />
                </>
            )}
            {name === "set" && (
                <span className="inline-flex items-center gap-1 text-xs text-text-muted">
                    to <FlagValueInput label={`${label}: value`} value={v.to as FlagValue} onChange={(to) => onChange({ set: String(v.set ?? ""), to: to ?? true })} />
                </span>
            )}
            {name === "move" && (
                <>
                    <RefSelect label={`${label}: who moves`} value={v.move === "player" ? undefined : (v.move as string)} options={refs.movers} names={namesOf(refs, "movers")} allowNone="(protagonist)" onChange={(id) => {
                        const { to, from } = value as { to: FloorPoint; from?: FloorPoint };
                        onChange({ move: id ?? "player", to, ...(from && { from }) });
                    }} />
                    <span className="inline-flex items-center gap-1 text-xs text-text-muted">
                        <PointInputs label={`${label}: comes in from`} value={v.from as FloorPoint | undefined} checkboxText="from" units={refs.units} onChange={(from) => {
                            const { move, to } = value as { move: string; to: FloorPoint };
                            // A new "from" starts off-screen to the left, level with where it goes.
                            const fresh = from !== undefined && !v.from;
                            const toPlane = to ? planeOf(to) : null;
                            const offLeft = fresh && unitsOf(from) === "metres" ? pointIn("metres", { x: (toPlane?.x ?? 0) - 6, y: toPlane?.y ?? -0.5 }) : { x: -300, y: toPlane?.y ?? 600 };
                            onChange(from === undefined ? { move, to } : { move, to, from: fresh ? offLeft : from });
                        }} />
                    </span>
                    <span className="inline-flex items-center gap-1 text-xs text-text-muted">
                        to
                        {(() => {
                            const to = (v.to as FloorPoint | undefined) ?? newPoint(refs.units);
                            const plane = planeOf(to);
                            const units = unitsOf(to);
                            const set = (p: { x: number; y: number }) => onChange({ ...(value as { move: string; to: FloorPoint }), to: pointIn(units, p) });
                            return (
                                <>
                                    <NumberInput label={`${label}: to x`} value={plane.x} onChange={(x) => set({ ...plane, x })} />
                                    <NumberInput label={`${label}: to ${units === "metres" ? "z" : "y"}`} value={plane.y} onChange={(y) => set({ ...plane, y })} />
                                </>
                            );
                        })()}
                    </span>
                    {refs.units === "metres" ? (
                        <span className="text-[10px] text-text-muted" title="Points are in metres on the room's floor: x across, z towards the camera (the floor's front is z = 0). A point past the edge of what the camera shows is off-screen. The protagonist must stay on the floor.">
                            (metres on the floor: x across, z towards the camera)
                        </span>
                    ) : (
                        <span className="text-[10px] text-text-muted" title="The scene is 1280 × 720. An x below 0 or above 1280 is off-screen: use it to enter or leave the frame. The protagonist must stay on the floor.">
                            (scene 1280 × 720; x &lt; 0 or &gt; 1280 is off-screen)
                        </span>
                    )}
                </>
            )}
            {name === "show" && (
                <PointInputs label={`${label}: appears at`} value={v.at as FloorPoint | undefined} units={refs.units} onChange={(at) => onChange(at === undefined ? { show: "player" } : { show: "player", at })} />
            )}
            {name === "changeStat" && <ChangeStatBy value={value as Extract<Effect, { changeStat: string }>} refs={refs} label={label} onChange={onChange} />}
        </>
    );
}

function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
    return (
        <button type="button" onClick={onClick} className="inline-flex items-center gap-1 text-xs text-accent hover:underline">
            <Plus className="h-3 w-3" /> {label}
        </button>
    );
}

/** A list of conditions, all of which must hold (or any of which, when `joiner` is `"or"`). */
export function ConditionList({ value, refs, onChange, label = "Condition", emptyText = "Always", field, joiner = "and", exclude }: {
    value: Condition[];
    refs: GameRefs;
    onChange: (value: Condition[]) => void;
    label?: string;
    emptyText?: string;
    /** The list's path in its object, as the linter writes it: its rows are marked `<field>[i]`. */
    field?: string;
    joiner?: "and" | "or";
    /** Condition kinds to omit from the kind picker (e.g. `["ran"]` where a condition cannot hold). */
    exclude?: readonly (typeof CONDITION_NAMES)[number][];
}) {
    return (
        <div className="space-y-1" {...fieldProps(field)}>
            {value.length === 0 && <p className="text-xs text-text-muted italic">{emptyText}</p>}
            <ul className="space-y-1">
                <SortableRows count={value.length} onMove={(from, to) => onChange(moved(value, from, to))}>
                    {value.map((c, i) => (
                        <RowShell key={i} index={i} count={value.length} noun={label.toLowerCase()} field={field && `${field}[${i}]`} onMove={(to) => onChange(moved(value, i, to))} onRemove={() => onChange(value.filter((_, j) => j !== i))}>
                            {i > 0 && <span className="text-[10px] uppercase tracking-wide text-text-muted">{joiner}</span>}
                            <ConditionFields value={c} refs={refs} label={`${label} ${i + 1}`} exclude={exclude} onChange={(next) => onChange(value.map((old, j) => (j === i ? next : old)))} />
                        </RowShell>
                    ))}
                </SortableRows>
            </ul>
            <AddButton label={`Add ${label.toLowerCase()}`} onClick={() => onChange([...value, defaultCondition("has", refs)])} />
        </div>
    );
}

/** What "add a line below" puts in: a short pause, the quickest thing to tweak into another effect. */
const INSERTED_EFFECT: Effect = { wait: 100 };

/** A list of effects, run in order; any row can have a line added below it, and rows drag to reorder. */
export function EffectList({ value, refs, onChange, label = "Effect", field }: {
    value: Effect[];
    refs: GameRefs;
    onChange: (value: Effect[]) => void;
    label?: string;
    /** The list's path in its object, as the linter writes it: its rows are marked `<field>[i]`. */
    field?: string;
}) {
    return (
        <div className="space-y-1" {...fieldProps(field)}>
            {value.length === 0 && <p className="text-xs text-text-muted italic">Nothing happens</p>}
            <ol className="space-y-1">
                <SortableRows count={value.length} onMove={(from, to) => onChange(moved(value, from, to))}>
                    {value.map((e, i) => (
                        <RowShell
                            key={i}
                            index={i}
                            count={value.length}
                            noun={label.toLowerCase()}
                            field={field && `${field}[${i}]`}
                            onMove={(to) => onChange(moved(value, i, to))}
                            onRemove={() => onChange(value.filter((_, j) => j !== i))}
                            onAddBelow={() => onChange([...value.slice(0, i + 1), { ...INSERTED_EFFECT }, ...value.slice(i + 1)])}
                        >
                            <span className="w-5 text-right text-[10px] tabular-nums text-text-muted">{i + 1}.</span>
                            <EffectFields value={e} refs={refs} label={`${label} ${i + 1}`} onChange={(next) => onChange(value.map((old, j) => (j === i ? next : old)))} />
                        </RowShell>
                    ))}
                </SortableRows>
            </ol>
            <AddButton label={`Add ${label.toLowerCase()}`} onClick={() => onChange([...value, defaultEffect("say", refs)])} />
        </div>
    );
}

/** A reaction: conditions, then the effects that run when they all hold. */
export interface Reaction {
    when?: Condition[];
    effects: Effect[];
}

/** A list of reactions; the engine runs the first whose conditions hold. */
export function ReactionList({ value, refs, onChange, label = "Reaction", field, onDuplicate }: {
    value: Reaction[];
    refs: GameRefs;
    onChange: (value: Reaction[]) => void;
    label?: string;
    /** The list's path in its object, as the linter writes it: each reaction is marked `<field>[i]`. */
    field?: string;
    /** Shows a Duplicate button on each reaction, called with its index (issue 1822). */
    onDuplicate?: (index: number) => void;
}) {
    const set = (i: number, r: Reaction) => onChange(value.map((old, j) => (j === i ? r : old)));
    const at = (i: number) => field && `${field}[${i}]`;
    return (
        <div className="space-y-2" {...fieldProps(field)}>
            {value.map((r, i) => (
                <section key={i} className="rounded-lg border border-border p-2 space-y-2" aria-label={`${label} ${i + 1}`} {...fieldProps(at(i))}>
                    <header className="flex items-center gap-2 text-xs font-medium text-text-secondary">
                        {label} {i + 1}{i > 0 && <span className="font-normal text-text-muted">(if no earlier one applies)</span>}
                        <span className="ml-auto inline-flex gap-0.5">
                            {onDuplicate && (
                                <button type="button" aria-label={`Duplicate ${label.toLowerCase()} ${i + 1}`} title="Duplicate" onClick={() => onDuplicate(i)} className="p-1 text-text-muted hover:text-accent"><Copy className="h-3 w-3" /></button>
                            )}
                            <button type="button" aria-label={`Move ${label.toLowerCase()} ${i + 1} up`} disabled={i === 0} onClick={() => onChange(moved(value, i, i - 1))} className="p-1 text-text-muted disabled:opacity-30"><ArrowUp className="h-3 w-3" /></button>
                            <button type="button" aria-label={`Move ${label.toLowerCase()} ${i + 1} down`} disabled={i === value.length - 1} onClick={() => onChange(moved(value, i, i + 1))} className="p-1 text-text-muted disabled:opacity-30"><ArrowDown className="h-3 w-3" /></button>
                            <button type="button" aria-label={`Remove ${label.toLowerCase()} ${i + 1}`} onClick={() => onChange(value.filter((_, j) => j !== i))} className="p-1 text-text-muted hover:text-danger"><X className="h-3 w-3" /></button>
                        </span>
                    </header>
                    <div className="text-[11px] uppercase tracking-wide text-text-muted">When</div>
                    <ConditionList value={r.when ?? []} refs={refs} field={at(i) && `${at(i)}.when`} onChange={(when) => set(i, when.length ? { ...r, when } : { effects: r.effects })} />
                    <div className="text-[11px] uppercase tracking-wide text-text-muted">Then</div>
                    <EffectList value={r.effects} refs={refs} field={at(i) && `${at(i)}.effects`} onChange={(effects) => set(i, { ...r, effects })} />
                </section>
            ))}
            <AddButton label={`Add ${label.toLowerCase()}`} onClick={() => onChange([...value, { effects: [] }])} />
        </div>
    );
}
