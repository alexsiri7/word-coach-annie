"use client";

/**
 * The game objects page: every simple kind of a GAME project's objects (the game's settings, items,
 * flags, stats, acts, worlds, characters, props and models) as forms, never JSON. Edits save shortly
 * after they are made; a refusal stays on show with the server's reason until a later save succeeds.
 * Rules name objects by id, so an id is not edited in the form: "Rename id" renames it with every
 * rule and link that names it, on the server, and reloads the game.
 */

import { ActTagsEditor, type ActFilter } from "@/components/game-editor/act-filter";
import { isTaggableKind } from "@/lib/game/act-tags";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Copy, CornerDownRight, IndentDecrease, IndentIncrease, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { errorMessage } from "@/lib/response-error";
import {
    addChildGoal, freshGoalId, goalTree, indentGoal, moveGoal, outdentGoal, removeGoal, replaceGoal, type GoalIndex, type PlacedGoal,
} from "@/lib/game/goal-tree";
import { objectVersion, savedObject } from "@/lib/game/object-version";
import { watchText } from "@/lib/game/watch-text";
import { CHOICE_TOKEN, DEAL_JUDGES, formatPath, idProblem, improvVoiceOf, isDirectorPersonality, PERFORMANCES, type GameObjectEntry, type Act, type Deal, type DealJudge, type Goal, type HintAfter, type HintStep, type Character, type Flag, type GameSettings, type Item, type Knowledge, type Model, type Prop, type Question, type Ranking, type ScoreValue, type Stat, type Watch, type CharacterPersonality, type DirectorNewsTemplates, type WeekDirectorConfig, type WeekGate, type Weeks, type World, type Instrument, type Preset, type Routine, townMinutes } from "@/schemas/game-objects";
import { LocationSnapshots } from "@/components/location-snapshots/location-snapshots";
import { editorHref, showAddress } from "@/lib/game/editor-href";
import { CharacterOverview } from "./character-overview";
import { CharacterPages } from "./character-pages";
import { DealsTable } from "./deals-table";
import { fieldProps, useFieldFocus } from "./field-focus";
import { duplicateObject } from "@/lib/game/duplicate";
import { UsedBy, gameEntriesOf } from "./used-by";
import { ConditionList, EffectList, PointInputs, ReactionList, RefSelect, SkillSelect, namesOf, refsFrom, type GameRefs } from "./rule-editor";
import { PlayInGameButton, type PreparePlay } from "./play-in-game";
import { RenameId } from "./rename-id";

const AUTOSAVE_MS = 800;

export const KINDS = ["game", "item", "flag", "stat", "act", "world", "character", "question", "knowledge", "ranking", "watch", "instrument", "weeks", "routine", "preset", "object", "model"] as const;
export type EditableKind = (typeof KINDS)[number];
const isEditableKind = (kind: string): kind is EditableKind => (KINDS as readonly string[]).includes(kind);
const isSingletonKind = (kind: EditableKind) => kind === "game" || kind === "weeks";

export const KIND_LABELS: Record<EditableKind, string> = {
    game: "Game", item: "Items", flag: "Flags", stat: "Stats", act: "Acts", world: "Worlds",
    character: "Characters", question: "Questions", knowledge: "Knowledge", ranking: "Rankings", watch: "Watches", instrument: "Instruments", weeks: "Weeks", routine: "Routines", preset: "Presets", object: "Props", model: "Models",
};

const KIND_HINTS: Record<EditableKind, string> = {
    game: "The game's name, where it starts and who the player is.",
    item: "What the player can carry, and what using it does.",
    flag: "Facts about the world that rules set and check.",
    stat: "Numbers that grow as the player plays, such as followers.",
    act: "The acts, their goals, and which act comes next.",
    world: "The worlds rooms belong to, and when a locked one opens.",
    character: "Who the player meets: how they talk, their situation, what they want, what they know, and their triggers.",
    question: "What the player asks around about, and when each question opens and closes.",
    knowledge: "What characters can tell the player: the questions and goals it answers, and who knows it.",
    ranking: "Charts that order several scores, such as the bands in the charts, and say where each stands.",
    watch: "What happens by itself the moment its conditions come to hold, such as a band member walking out.",
    instrument: "What band members play: each character says which they play, and how well.",
    weeks: "The weekly cycle, show hotspot, close reactions and week director.",
    routine: "A character's day: which room they are in when, the door they use, and the errand they walk there.",
    preset: "Ready-made games the dev site's title screen offers for playtesting, like a save made at that point.",
    object: "Things placed in rooms that are not characters.",
    model: "The 3D model files the engine draws, by their path.",
};

type AnyObject = { id: string } & Record<string, unknown>;
/** The kinds the page loads but edits elsewhere: rules in them name the objects it edits. */
const READ_ONLY_KINDS = ["room", "conversation", "puzzle"] as const;
type Objects = Record<EditableKind | (typeof READ_ONLY_KINDS)[number], AnyObject[]>;

const EMPTY_OBJECTS: Objects = { game: [], item: [], flag: [], stat: [], act: [], world: [], character: [], question: [], knowledge: [], ranking: [], watch: [], instrument: [], weeks: [], routine: [], preset: [], object: [], model: [], room: [], conversation: [], puzzle: [] };

/** Fields a read adds that a write ignores; kept out of the editor's copy so saves send only the object. */
const DERIVED: Partial<Record<EditableKind, string[]>> = { act: ["final"], model: ["placeholder", "storyObjectId"] };

function withoutDerived(kind: EditableKind, object: AnyObject): AnyObject {
    const drop = DERIVED[kind];
    if (!drop) return object;
    return Object.fromEntries(Object.entries(object).filter(([key]) => !drop.includes(key))) as AnyObject;
}

/** A new object of a kind, valid as far as the editor can tell, named after its id. */
export function newObject(kind: EditableKind, id: string, objects: Objects): AnyObject {
    const firstModel = (k: Model["kind"]) => objects.model.find((m) => m.kind === k)?.id ?? "";
    const firstRoom = objects.room[0]?.id ?? "start";
    switch (kind) {
        case "game":
            return { id: "game", name: "Untitled game", start: { room: firstRoom, items: [] }, protagonist: { name: "The hero", model: firstModel("character") } };
        case "item": return { id, name: id, noUse: "That won't help." };
        case "flag": return { id };
        case "stat": return { id, name: id, start: 0 };
        case "act": return { id, name: id, goals: [] };
        case "world": return { id, name: id, start: firstRoom };
        case "character": return { id, name: id, model: firstModel("character") };
        case "question": return { id, text: `${id}?`, opensWhen: [] };
        case "knowledge": return { id, answers: [], fact: "", line: "" };
        case "ranking": return { id, name: id, entries: [{ id: "player", name: "The hero", player: true, score: [{ value: 0 }] }] };
        case "watch": return { id, when: [{ flag: objects.flag[0]?.id ?? "" }], effects: [] };
        case "instrument": return { id, name: id };
        case "routine": return { id, slots: [{ from: "09:00", to: "17:00", room: firstRoom }] };
        case "preset": return { id, name: id, about: "What is set up, and what to try.", act: objects.act[0]?.id ?? "", when: [] };
        case "weeks": return { id: "weeks", actions: 6, show: { room: firstRoom, hotspot: "stage" }, from: { act: objects.act[0]?.id ?? "1" } };
        case "object": return { id, name: id, model: firstModel("object") };
        case "model": return { id, kind: "object", file: `models/objects/${id}.glb`, artSpec: { prompt: "", notes: "", referenceImages: [] }, status: "placeholder" };
    }
}

function objectLabel(kind: EditableKind, object: AnyObject): string {
    if (kind === "game") return String(object.name ?? "Game");
    if (kind === "weeks") return "Weeks";
    if (kind === "routine") return `${String(object.id)}'s day`;
    if (kind === "question") return String(object.text ?? object.id);
    if (kind === "watch") return watchText(object as unknown as Watch);
    if (kind === "flag" || kind === "model") return object.id;
    return typeof object.name === "string" && object.name !== object.id ? `${object.name}` : object.id;
}

// ─── Fields ──────────────────────────────────────────────────────────────────

/** `field`, on any of these, is the path the linter writes for what it edits (issue 1822). */
function Field({ label, children, hint, field }: { label: string; children: ReactNode; hint?: string; field?: string }) {
    return (
        <label className="block" {...fieldProps(field)}>
            <span className="block text-xs font-medium text-text-muted mb-1">{label}</span>
            {children}
            {hint && <span className="block mt-1 text-[11px] text-text-muted">{hint}</span>}
        </label>
    );
}

function Group({ label, children, field }: { label: string; children: ReactNode; field?: string }) {
    return (
        <fieldset className="min-w-0 space-y-2 rounded-lg border border-border p-3" {...fieldProps(field)}>
            <legend className="px-1 text-xs font-medium text-text-secondary">{label}</legend>
            {children}
        </fieldset>
    );
}

function TextField({ label, value, onChange, hint, field }: { label: string; value: string; onChange: (v: string) => void; hint?: string; field?: string }) {
    return (
        <Field label={label} hint={hint} field={field}>
            <Input className="h-8" value={value} onChange={(e) => onChange(e.target.value)} />
        </Field>
    );
}

function NumberField({ label, value, onChange, field }: { label: string; value: number | undefined; onChange: (v: number | undefined) => void; field?: string }) {
    return (
        <Field label={label} field={field}>
            <Input
                className="h-8 w-32"
                type="number"
                value={value ?? ""}
                onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))}
            />
        </Field>
    );
}

function SelectField<T extends string>({ label, value, options, onChange, field }: { label: string; value: T; options: readonly T[]; onChange: (v: T) => void; field?: string }) {
    return (
        <Field label={label} field={field}>
            <select
                value={value}
                onChange={(e) => onChange(e.target.value as T)}
                className="h-8 rounded-md border border-border bg-surface-raised px-2 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
            >
                {options.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
        </Field>
    );
}

const nonBlankLines = (text: string) => text.split("\n").filter((line) => line.trim() !== "");

/** A list of short texts, one per line. Blank lines stay on show while typing, but are never in the value: the schema refuses an empty text. */
function LinesField({ label, value, onChange, hint, field, rows = 2 }: { label: string; value: string[]; onChange: (v: string[]) => void; hint?: string; field?: string; rows?: number }) {
    const [typed, setTyped] = useState("");
    const saved = value.join("\n");
    const shown = nonBlankLines(typed).join("\n") === saved ? typed : saved;
    return (
        <Field label={label} hint={hint} field={field}>
            <Textarea
                rows={rows}
                value={shown}
                onChange={(e) => {
                    setTyped(e.target.value);
                    onChange(nonBlankLines(e.target.value));
                }}
            />
        </Field>
    );
}

function RefField({ label, value, options, names, open, onChange, field }: { label: string; value: string; options: string[]; names?: Record<string, string>; open?: "room" | "model"; onChange: (v: string) => void; field?: string }) {
    return (
        <Field label={label} field={field}>
            <RefSelect label={label} value={value} options={options} names={names} open={open} onChange={(v) => onChange(v ?? "")} />
        </Field>
    );
}

function AddRow({ label, onClick }: { label: string; onClick: () => void }) {
    return (
        <button type="button" onClick={onClick} className="inline-flex items-center gap-1 text-xs text-accent hover:underline">
            <Plus className="h-3 w-3" /> {label}
        </button>
    );
}

function RemoveRow({ label, onClick }: { label: string; onClick: () => void }) {
    return (
        <button type="button" aria-label={label} onClick={onClick} className="p-1 text-text-muted hover:text-danger">
            <X className="h-3.5 w-3.5" />
        </button>
    );
}

const replaceAt = <T,>(list: T[], i: number, v: T) => list.map((x, j) => (j === i ? v : x));
const removeAt = <T,>(list: T[], i: number) => list.filter((_, j) => j !== i);

/** `object` without `key` when `value` is empty, else with it. */
function optional<O extends object, K extends string, V>(object: O, key: K, value: V | undefined, empty: (v: V) => boolean = () => false): O {
    const { [key]: _old, ...rest } = object as Record<string, unknown>;
    return (value === undefined || empty(value) ? rest : { ...rest, [key]: value }) as O;
}

// ─── Forms by kind ───────────────────────────────────────────────────────────

interface FormProps<T> {
    value: T;
    refs: GameRefs;
    models: Model[];
    onChange: (value: T) => void;
}

const modelIds = (models: Model[], kind: Model["kind"]) => models.filter((m) => m.kind === kind).map((m) => m.id);

function GameForm({ value, refs, models, onChange }: FormProps<GameSettings>) {
    return (
        <>
            <TextField label="Name" field="name" value={value.name} onChange={(name) => onChange({ ...value, name })} />
            <Group label="Start">
                <RefField label="Start room" field="start.room" value={value.start.room} options={refs.rooms} names={namesOf(refs, "rooms")} open="room" onChange={(room) => onChange({ ...value, start: { ...value.start, room } })} />
                <Field label="Start items" field="start.items">
                    <div className="space-y-1">
                        {value.start.items.length === 0 && <p className="text-xs italic text-text-muted">The player starts empty-handed</p>}
                        {value.start.items.map((item, i) => (
                            <div key={i} className="flex items-center gap-1" {...fieldProps(`start.items[${i}]`)}>
                                <RefSelect label={`Start item ${i + 1}`} value={item} options={refs.items} names={namesOf(refs, "items")} open="item" onChange={(v) => onChange({ ...value, start: { ...value.start, items: replaceAt(value.start.items, i, v ?? "") } })} />
                                <RemoveRow label={`Remove start item ${i + 1}`} onClick={() => onChange({ ...value, start: { ...value.start, items: removeAt(value.start.items, i) } })} />
                            </div>
                        ))}
                        <AddRow label="Add start item" onClick={() => onChange({ ...value, start: { ...value.start, items: [...value.start.items, refs.items[0] ?? ""] } })} />
                    </div>
                </Field>
            </Group>
            <Group label="Protagonist">
                <TextField label="Protagonist name" field="protagonist.name" value={value.protagonist.name} onChange={(name) => onChange({ ...value, protagonist: { ...value.protagonist, name } })} />
                <RefField label="Protagonist model" field="protagonist.model" value={value.protagonist.model} options={modelIds(models, "character")} onChange={(model) => onChange({ ...value, protagonist: { ...value.protagonist, model } })} />
            </Group>
            <Group label="Says" field="says">
                <p className="text-[11px] text-text-muted">
                    Game-wide facts told to every character in dialogue while their conditions hold. Describe stats and scores in words, never as numbers.
                </p>
                <BriefList
                    value={value.says ?? []}
                    refs={refs}
                    field="says"
                    noun="says line"
                    textLabel="What characters are told (words, no numbers)"
                    emptyText="No game-wide says lines."
                    onChange={(says) => onChange(optional(value, "says", says, (l) => l.length === 0))}
                />
            </Group>
        </>
    );
}

function ItemForm({ value, refs, models, onChange }: FormProps<Item>) {
    const uses = value.uses ?? [];
    return (
        <>
            <TextField label="Name" field="name" value={value.name} onChange={(name) => onChange({ ...value, name })} />
            <Field label="Model" field="model">
                <RefSelect
                    label="Model"
                    value={value.model}
                    options={modelIds(models, "object")}
                    allowNone={`object/${value.id}, if there is one, else its icon`}
                    open="model"
                    onChange={(model) => onChange(optional(value, "model", model))}
                />
            </Field>
            <TextField label="Said when it doesn't fit" field="noUse" value={value.noUse} onChange={(noUse) => onChange({ ...value, noUse })} hint="The line when the player uses it on something it has no use for." />
            <Group label="Used with another item" field="uses">
                {uses.length === 0 && <p className="text-xs italic text-text-muted">No combinations</p>}
                {uses.map((use, i) => {
                    const set = (u: typeof use) => onChange(optional(value, "uses", replaceAt(uses, i, u)));
                    return (
                        <section key={i} aria-label={`Use ${i + 1}`} className="space-y-2 rounded-md border border-border p-2" {...fieldProps(`uses[${i}]`)}>
                            <div className="flex items-center gap-2 text-xs">
                                <span className="text-text-muted">With</span>
                                <RefSelect label={`Use ${i + 1}: item`} value={use.item} options={refs.items} names={namesOf(refs, "items")} open="item" onChange={(item) => set({ ...use, item: item ?? "" })} />
                                <span className="ml-auto"><RemoveRow label={`Remove use ${i + 1}`} onClick={() => onChange(optional(value, "uses", removeAt(uses, i), (l) => l.length === 0))} /></span>
                            </div>
                            <div className="text-[11px] uppercase tracking-wide text-text-muted">When</div>
                            <ConditionList value={use.when ?? []} refs={refs} field={`uses[${i}].when`} onChange={(when) => set(optional(use, "when", when, (l) => l.length === 0))} />
                            <div className="text-[11px] uppercase tracking-wide text-text-muted">Then</div>
                            <EffectList value={use.effects} refs={refs} field={`uses[${i}].effects`} onChange={(effects) => set({ ...use, effects })} />
                        </section>
                    );
                })}
                <AddRow label="Add combination" onClick={() => onChange({ ...value, uses: [...uses, { item: refs.items.find((id) => id !== value.id) ?? "", effects: [] }] })} />
            </Group>
            <Group label="Used on its own">
                <ReactionList value={value.onUse ?? []} refs={refs} label="Use" field="onUse" onChange={(onUse) => onChange(optional(value, "onUse", onUse, (l) => l.length === 0))} />
            </Group>
        </>
    );
}

function FlagForm({ value, onChange }: FormProps<Flag>) {
    return (
        <Field label="Description" field="description" hint="What it means when this flag is set. Only authors see it.">
            <Textarea rows={3} value={value.description ?? ""} onChange={(e) => onChange(optional(value, "description", e.target.value, (s) => s === ""))} />
        </Field>
    );
}

function StatForm({ value, refs, onChange }: FormProps<Stat>) {
    const computed = value.sumOf !== undefined;
    // A computed stat is always the sum of its parts, so it has no start of its own.
    const setComputed = (on: boolean) => {
        const { start: _start, sumOf: _sumOf, ...rest } = value;
        onChange(on ? { ...rest, sumOf: [] } : { ...rest, start: 0 });
    };
    return (
        <>
            <TextField label="Name" field="name" value={value.name} onChange={(name) => onChange({ ...value, name })} />
            <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={computed} onChange={(e) => setComputed(e.target.checked)} />
                The sum of other stats
            </label>
            {computed ? (
                <IdList
                    field="sumOf"
                    label="Adds up"
                    noun="stat"
                    value={value.sumOf ?? []}
                    options={refs.stats.filter((id) => id !== value.id)}
                    names={namesOf(refs, "stats")}
                    onChange={(sumOf) => onChange({ ...value, sumOf })}
                />
            ) : (
                <NumberField label="Starts at" field="start" value={value.start ?? 0} onChange={(start) => onChange({ ...value, start: start ?? 0 })} />
            )}
            <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={value.hidden === true} onChange={(e) => onChange(optional(value, "hidden", e.target.checked || undefined))} />
                Hidden from the player: the rules use it, the player never sees the number
            </label>
        </>
    );
}

function ActForm({ value, refs, onChange }: FormProps<Act>) {
    const next = value.next ?? [];
    const fresh = () => newGoal(value.goals, refs.goals);
    const tree = useRef<HTMLUListElement>(null);
    const refocus = useRef<{ id: string; action: TreeAction } | null>(null);
    // Rows are keyed by their place in the tree, so focus would stay on the place a moved goal left: it follows the goal instead.
    useEffect(() => {
        const want = refocus.current;
        refocus.current = null;
        const at = want && goalTree(value.goals).find((p) => p.goal.id === want.id);
        if (!want || !at) return;
        const row = tree.current?.querySelector(`li[aria-label="${goalLabel(at.index)}"]`);
        // At the end of its range the action's button is disabled; any other tree button would move the goal back.
        const again = row?.querySelector<HTMLButtonElement>(`button[data-action="${want.action}"]:not(:disabled)`);
        (again ?? row?.querySelector<HTMLInputElement>("[data-goal-name] input"))?.focus();
    }, [value.goals]);
    const rearrange = (goals: Goal[], id: string, action: TreeAction) => {
        refocus.current = { id, action };
        onChange({ ...value, goals });
    };
    return (
        <>
            <TextField label="Name" field="name" value={value.name} onChange={(name) => onChange({ ...value, name })} />
            <Group label="Goals" field="goals">
                {value.goals.length === 0 ? (
                    <p className="text-xs italic text-text-muted">No goals</p>
                ) : (
                    <p className="text-[11px] text-text-muted">The act ends once all its goals are reached; a goal with goals under it is reached once they all are.</p>
                )}
                <ul ref={tree} className="space-y-2">
                    {goalTree(value.goals).map((placed) => (
                        <GoalRow key={placed.index.join(".")} placed={placed} goals={value.goals} refs={refs} fresh={fresh} onChange={(goals) => onChange({ ...value, goals })} onRearrange={rearrange} />
                    ))}
                </ul>
                <AddRow label="Add goal" onClick={() => onChange({ ...value, goals: addChildGoal(value.goals, [], fresh()) })} />
            </Group>
            <Group label="Starts in" field="start">
                <p className="text-[11px] text-text-muted">
                    Where a game started in this act begins. Left as the game's start room, that room's opening may play: pick a room this act happens in.
                </p>
                <Field label="Starts in room" field="start.room">
                    <RefSelect
                        label="Starts in room"
                        value={value.start?.room}
                        options={refs.rooms}
                        names={namesOf(refs, "rooms")}
                        allowNone="the game's start room"
                        open="room"
                        onChange={(room) => onChange(optional(value, "start", room === undefined ? undefined : { room }))}
                    />
                </Field>
                {value.start && (
                    <PointInputs
                        label="Starts at"
                        value={value.start.at}
                        checkboxText="at a point (the room's start when left out)"
                        units={refs.roomUnits?.[value.start.room]}
                        onChange={(at) => onChange({ ...value, start: at === undefined ? { room: value.start!.room } : { room: value.start!.room, at } })}
                    />
                )}
            </Group>
            <Group label="When it starts" field="onStart">
                <p className="text-[11px] text-text-muted">
                    What plays when the act begins: after what reached the last act&apos;s last goal, and first in a game started in this act. It may go to a room, but not pick up, talk or compose.
                </p>
                <EffectList value={value.onStart ?? []} refs={refs} label="Start effect" field="onStart" onChange={(onStart) => onChange(optional(value, "onStart", onStart, (l) => l.length === 0))} />
            </Group>
            <Group label="Starting conditions" field="startWith">
                <p className="text-[11px] text-text-muted">
                    What a game started in this act begins with, as if the earlier acts had been played: flags set, items carried, stats, rooms visited.
                    Only used when you play from this act; reaching it in play keeps what the player did.
                </p>
                <ConditionList
                    field="startWith"
                    value={value.startWith ?? []}
                    refs={refs}
                    label="Starting condition"
                    emptyText="Nothing: a new game's state"
                    onChange={(startWith) => onChange(optional(value, "startWith", startWith, (l) => l.length === 0))}
                />
            </Group>
            <Group label="Next act" field="next">
                {next.length === 0 ? (
                    <p className="text-xs text-text-muted"><span className="tag-pill text-accent mr-1">Final</span>This act is an ending.</p>
                ) : (
                    <p className="text-[11px] text-text-muted">The first entry whose conditions hold is next; the last one must have none.</p>
                )}
                {next.map((entry, i) => (
                    <section key={i} aria-label={`Next ${i + 1}`} className="space-y-2 rounded-md border border-border p-2" {...fieldProps(`next[${i}]`)}>
                        <div className="flex items-center gap-2 text-xs">
                            <span className="text-text-muted">Go to</span>
                            <RefSelect label={`Next ${i + 1}: act`} value={entry.act} options={refs.acts.filter((a) => a !== value.id)} names={namesOf(refs, "acts")} open="act" onChange={(act) => onChange({ ...value, next: replaceAt(next, i, { ...entry, act: act ?? "" }) })} />
                            <span className="ml-auto"><RemoveRow label={`Remove next ${i + 1}`} onClick={() => onChange(optional(value, "next", removeAt(next, i), (l) => l.length === 0))} /></span>
                        </div>
                        <ConditionList value={entry.when ?? []} refs={refs} emptyText="Otherwise" field={`next[${i}].when`} onChange={(when) => onChange({ ...value, next: replaceAt(next, i, optional(entry, "when", when, (l) => l.length === 0)) })} />
                    </section>
                ))}
                <AddRow label="Add next act" onClick={() => onChange({ ...value, next: [...next, { act: refs.acts.find((a) => a !== value.id) ?? "" }] })} />
            </Group>
        </>
    );
}

/** A new goal whose id neither this act nor any other uses yet. */
const newGoal = (goals: Goal[], taken: readonly string[]): Goal => ({ id: freshGoalId(goals, taken), name: "A new goal" });

const goalLabel = (index: GoalIndex) => `Goal ${index.map((i) => i + 1).join(".")}`;

type TreeAction = "up" | "down" | "indent" | "outdent";

function TreeButton({ label, icon: Icon, text, action, disabled, onClick }: { label: string; icon: typeof ArrowUp; text?: string; action?: TreeAction; disabled?: boolean; onClick: () => void }) {
    return (
        <button
            type="button"
            aria-label={label}
            title={label}
            data-action={action}
            disabled={disabled}
            onClick={onClick}
            className="inline-flex h-8 min-w-8 items-center justify-center gap-1 rounded px-1.5 text-text-muted hover:text-text-primary disabled:opacity-30"
        >
            <Icon className="h-3.5 w-3.5" />
            {text}
        </button>
    );
}

/** One goal of an act's tree, indented under its parent, with what moves it around the tree. */
function GoalRow({ placed, goals, refs, fresh, onChange, onRearrange }: {
    placed: PlacedGoal;
    goals: Goal[];
    refs: GameRefs;
    fresh: () => Goal;
    onChange: (goals: Goal[]) => void;
    onRearrange: (goals: Goal[], id: string, action: TreeAction) => void;
}) {
    const { goal, index, parents } = placed;
    const label = goalLabel(index);
    const at = formatPath(placed.path, { goals });
    const noun = label.toLowerCase();
    const first = index[index.length - 1] === 0;
    const siblings = parents.length ? parents[parents.length - 1].goals ?? [] : goals;
    const lastSibling = index[index.length - 1] === siblings.length - 1;
    const set = (next: Goal) => onChange(replaceGoal(goals, index, next));
    const rearrange = (action: TreeAction, change: (goals: Goal[], at: GoalIndex) => Goal[]) => () => onRearrange(change(goals, index), goal.id, action);
    const below = goalTree(goal.goals ?? []).length;
    /** What it opens once reached, and the act's other goals it could open. */
    const opens = goal.opens ?? [];
    const others = goalTree(goals).map((g) => g.goal.id).filter((id) => id !== goal.id);
    const goalNames = Object.fromEntries(goalTree(goals).map((g) => [g.goal.id, g.goal.name]));
    const remove = () => {
        if (below && !window.confirm(`Remove "${goal.name}" and the ${below} ${below === 1 ? "goal" : "goals"} under it?`)) return;
        onChange(removeGoal(goals, index));
    };
    return (
        <li className="space-y-1" style={{ paddingLeft: `${parents.length * 1.5}rem` }} aria-label={label} {...fieldProps(at)}>
            <div className="flex items-end gap-2">
                <div className="w-36"><TextField label={`${label} id`} field={`${at}.id`} value={goal.id} onChange={(id) => set({ ...goal, id })} /></div>
                <div className="flex-1" data-goal-name><TextField label={`${label} name`} field={`${at}.name`} value={goal.name} onChange={(name) => set({ ...goal, name })} /></div>
                <RemoveRow label={`Remove ${noun}`} onClick={remove} />
            </div>
            <div className="flex flex-wrap items-center gap-1 text-xs text-text-muted">
                <label className="mr-2 inline-flex items-center gap-1">
                    <input type="checkbox" checked={goal.hidden === true} onChange={(e) => set(optional(goal, "hidden", e.target.checked || undefined))} />
                    Appears during play
                </label>
                <TreeButton label={`Move ${noun} up`} icon={ArrowUp} action="up" disabled={first} onClick={rearrange("up", (g, at) => moveGoal(g, at, -1))} />
                <TreeButton label={`Move ${noun} down`} icon={ArrowDown} action="down" disabled={lastSibling} onClick={rearrange("down", (g, at) => moveGoal(g, at, 1))} />
                <TreeButton label={`Indent ${noun}`} icon={IndentIncrease} action="indent" disabled={first} onClick={rearrange("indent", indentGoal)} />
                <TreeButton label={`Outdent ${noun}`} icon={IndentDecrease} action="outdent" disabled={parents.length === 0} onClick={rearrange("outdent", outdentGoal)} />
                <TreeButton label={`Add a goal under ${noun}`} icon={CornerDownRight} text="Sub-goal" onClick={() => onChange(addChildGoal(goals, index, fresh()))} />
                <TreeButton label={`Add a goal ${noun} opens`} icon={Plus} text="Opens" disabled={others.length === 0} onClick={() => set({ ...goal, opens: [...opens, others.find((id) => !opens.includes(id)) ?? others[0]] })} />
                <TreeButton label={`Add what reaching ${noun} does`} icon={Plus} text="When reached" disabled={goal.onReach !== undefined} onClick={() => set({ ...goal, onReach: [{ effects: [] }] })} />
                <TreeButton label={`Add hints for ${noun}`} icon={Plus} text="Hints" disabled={goal.hints !== undefined} onClick={() => set({ ...goal, hints: [{ after: { steps: 3 }, text: "" }] })} />
                <AskField label={label} goal={goal} onChange={set} />
            </div>
            <TextField
                label={`${label} description`}
                field={`${at}.description`}
                value={goal.description ?? ""}
                onChange={(description) => set(optional(goal, "description", description || undefined))}
            />
            {opens.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-text-muted" aria-label={`Goals ${noun} opens`}>
                    <span>Once reached, opens</span>
                    {opens.map((id, i) => (
                        <span key={i} className="inline-flex items-center gap-1">
                            <RefSelect label={`${label} opens ${i + 1}`} value={id} options={others} names={goalNames} onChange={(next) => set({ ...goal, opens: replaceAt(opens, i, next ?? "") })} />
                            <RemoveRow label={`Remove ${label} opens ${i + 1}`} onClick={() => set(optional(goal, "opens", removeAt(opens, i), (l) => l.length === 0))} />
                        </span>
                    ))}
                </div>
            )}
            {goal.onReach !== undefined && (
                <div className="space-y-1 text-xs text-text-muted" aria-label={`What reaching ${noun} does`}>
                    <span>Once reached, however it is reached (an interaction, an item, a trigger, a cutscene or its last sub-goal), the first that applies runs:</span>
                    <ReactionList value={goal.onReach} refs={refs} label={`${label} when reached`} field={`${at}.onReach`} onChange={(onReach) => set(optional(goal, "onReach", onReach, (l) => l.length === 0))} />
                </div>
            )}
            {goal.hints !== undefined && (
                <div className="space-y-1 text-xs text-text-muted" aria-label={`Hints for ${noun}`}>
                    <span className="font-medium text-text-secondary">Hints</span>
                    <HintLadder
                        value={goal.hints}
                        label={label}
                        field={`${at}.hints`}
                        onChange={(hints) => set(optional(goal, "hints", hints, (l) => l.length === 0))}
                    />
                </div>
            )}
        </li>
    );
}

/**
 * A goal's or deal's hint ladder (Punland schema 1.55, #553): steps unlocked after story steps
 * since shown and/or asks to any hint-giver. Earlier steps follow the qualities rule; only the
 * last step may name the solution item; never use digits.
 */
function HintLadder({
    value,
    onChange,
    label,
    field,
}: {
    value: HintStep[];
    onChange: (hints: HintStep[]) => void;
    label: string;
    field?: string;
}) {
    const nextSteps = () => {
        const prev = value.reduce<number | undefined>((max, s) => (s.after.steps !== undefined ? Math.max(max ?? 0, s.after.steps) : max), undefined);
        return (prev ?? 0) + 3;
    };
    const updateAfter = (i: number, key: "steps" | "asks", raw: string) => {
        const step = value[i];
        const parsed = raw === "" ? undefined : Number(raw);
        const after: HintAfter = { ...step.after };
        if (parsed === undefined || Number.isNaN(parsed)) delete after[key];
        else after[key] = parsed;
        onChange(replaceAt(value, i, { ...step, after }));
    };
    return (
        <div className="space-y-2" aria-label={`${label} hints`} {...fieldProps(field)}>
            <p className="text-[11px] text-text-muted">
                Unlocks after story steps since shown or asks to a hint-giver (non-decreasing). Earlier steps describe qualities; only the last step may name the item. Never use digits.
            </p>
            {value.length === 0 && <p className="text-xs italic text-text-muted">No hints.</p>}
            {value.map((step, i) => {
                const stepLabel = `${label} hint ${i + 1}`;
                return (
                    <section key={i} aria-label={stepLabel} className="space-y-2 rounded-md border border-border p-2" {...fieldProps(field && `${field}[${i}]`)}>
                        <div className="flex flex-wrap items-end gap-2">
                            <label className="block" {...fieldProps(field && `${field}[${i}].after.steps`)}>
                                <span className="mb-1 block text-[11px] text-text-muted">After steps</span>
                                <Input
                                    aria-label={`${stepLabel} after steps`}
                                    type="number"
                                    min={0}
                                    className="h-7 w-20 text-xs"
                                    value={step.after.steps ?? ""}
                                    onChange={(e) => updateAfter(i, "steps", e.target.value)}
                                />
                            </label>
                            <label className="block" {...fieldProps(field && `${field}[${i}].after.asks`)}>
                                <span className="mb-1 block text-[11px] text-text-muted">After asks</span>
                                <Input
                                    aria-label={`${stepLabel} after asks`}
                                    type="number"
                                    min={0}
                                    className="h-7 w-20 text-xs"
                                    value={step.after.asks ?? ""}
                                    onChange={(e) => updateAfter(i, "asks", e.target.value)}
                                />
                            </label>
                            <label className="block flex-1 min-w-44" {...fieldProps(field && `${field}[${i}].text`)}>
                                <span className="mb-1 block text-[11px] text-text-muted">Hint text</span>
                                <Input
                                    aria-label={`${stepLabel} text`}
                                    className="h-7 text-xs"
                                    placeholder={i === value.length - 1 ? "Final nudge (may name the item)" : "Nudge in qualities (no item name or digits)"}
                                    value={step.text}
                                    onChange={(e) => onChange(replaceAt(value, i, { ...step, text: e.target.value }))}
                                />
                            </label>
                            <RemoveRow label={`Remove ${stepLabel.toLowerCase()}`} onClick={() => onChange(removeAt(value, i))} />
                        </div>
                    </section>
                );
            })}
            <AddRow label="Add hint" onClick={() => onChange([...value, { after: { steps: nextSteps() }, text: "" }])} />
        </div>
    );
}

/**
 * How the player asks characters about an open goal (Punland schema 1.31): by its name, in words
 * of the author's, or never.
 */
function AskField({ label, goal, onChange }: { label: string; goal: Goal; onChange: (goal: Goal) => void }) {
    const mode = goal.ask === false ? "never" : typeof goal.ask === "string" ? "words" : "name";
    return (
        <span className="ml-2 inline-flex items-center gap-1">
            <span>Asked about</span>
            <select
                aria-label={`${label} asked about`}
                className="h-6 rounded border border-border bg-surface-raised px-1 text-xs text-text-primary"
                value={mode}
                onChange={(e) => {
                    const { ask: _a, ...rest } = goal;
                    if (e.target.value === "never") onChange({ ...rest, ask: false });
                    else if (e.target.value === "words") onChange({ ...rest, ask: `Ask about ${goal.name.charAt(0).toLowerCase()}${goal.name.slice(1)}` });
                    else onChange(rest);
                }}
            >
                <option value="name">by its name</option>
                <option value="words">in these words</option>
                <option value="never">never</option>
            </select>
            {typeof goal.ask === "string" && (
                <Input aria-label={`${label} asked with`} className="h-6 w-56 text-xs" value={goal.ask} onChange={(e) => onChange({ ...goal, ask: e.target.value })} />
            )}
        </span>
    );
}

function WorldForm({ value, refs, onChange }: FormProps<World>) {
    const locked = value.locked !== undefined;
    return (
        <>
            <TextField label="Name" field="name" value={value.name} onChange={(name) => onChange({ ...value, name })} />
            <RefField label="Start room" field="start" value={value.start} options={refs.rooms} names={namesOf(refs, "rooms")} open="room" onChange={(start) => onChange({ ...value, start })} />
            <label className="flex items-center gap-2 text-sm">
                <input
                    type="checkbox"
                    checked={locked}
                    onChange={(e) => {
                        const { locked: _l, unlockWhen: _u, ...rest } = value;
                        onChange(e.target.checked ? { ...rest, locked: "This world is locked." } : rest);
                    }}
                />
                Locked at the start
            </label>
            {locked && (
                <Group label="Locked" field="locked">
                    <TextField label="Said while locked" value={value.locked ?? ""} onChange={(text) => onChange({ ...value, locked: text })} />
                    <Field label="Opens when" field="unlockWhen">
                        <ConditionList value={value.unlockWhen ?? []} refs={refs} field="unlockWhen" emptyText="Never opens by itself" onChange={(when) => onChange(optional(value, "unlockWhen", when, (l) => l.length === 0))} />
                    </Field>
                </Group>
            )}
        </>
    );
}

function CharacterForm({ value, refs, models, onChange }: FormProps<Character>) {
    const band: CharacterPersonality = isDirectorPersonality(value.personality) ? value.personality : {};
    const voice = improvVoiceOf(value);
    // `personality` holds the voice until the character has a band personality; then the voice is in `persona`.
    const setPersonality = (nextVoice: string, nextBand: CharacterPersonality) => {
        const { persona: _persona, personality: _personality, ...rest } = value;
        const said = nextVoice.trim() === "" ? undefined : nextVoice;
        if (Object.keys(nextBand).length === 0) onChange(optional(rest, "personality", said));
        else onChange({ ...optional(rest, "persona", said), personality: nextBand });
    };
    const setBand = (key: "caresAbout" | "dislikes" | "grumbles", list: string[]) => setPersonality(voice, optional(band, key, list, (l) => l.length === 0));
    const voiceField = value.persona?.trim() || isDirectorPersonality(value.personality) ? "persona" : "personality";
    return (
        <>
            <CharacterPages id={value.id} except="object" />
            <TextField label="Name" field="name" value={value.name} onChange={(name) => onChange({ ...value, name })} />
            <RefField label="Model" field="model" value={value.model} options={modelIds(models, "character")} open="model" onChange={(model) => onChange({ ...value, model })} />
            <Group label="Who they are">
                <Field label="Personality" field={voiceField} hint="How they talk, always in their improv: it takes the place of their conversation's persona.">
                    <Textarea rows={3} value={voice} onChange={(e) => setPersonality(e.target.value, band)} />
                </Field>
                <span className="block text-xs font-medium text-text-muted">Situation (by act or story state)</span>
                <BriefList
                    field="situation"
                    value={value.situation ?? []}
                    refs={refs}
                    noun="situation"
                    textLabel="Where they are and what they are doing"
                    emptyText="No act-aware situation lines."
                    onChange={(situation) => onChange(optional(value, "situation", situation, (l) => l.length === 0))}
                />
                <span className="block text-xs font-medium text-text-muted">What they want for themselves</span>
                <BriefList
                    field="goals"
                    value={value.goals ?? []}
                    refs={refs}
                    noun="goal"
                    textLabel="They want"
                    emptyText="No goals of their own."
                    onChange={(goals) => onChange(optional(value, "goals", goals, (l) => l.length === 0))}
                />
                <IdList
                    field="knows"
                    label="Knows, besides common knowledge"
                    noun="knowledge item"
                    value={value.knows ?? []}
                    options={refs.knowledge}
                    onChange={(knows) => onChange(optional(value, "knows", knows, (l) => l.length === 0))}
                />
                <IdList
                    field="doesNotKnow"
                    label="A stranger to this common knowledge"
                    noun="common knowledge item"
                    value={value.doesNotKnow ?? []}
                    options={refs.knowledge}
                    onChange={(doesNotKnow) => onChange(optional(value, "doesNotKnow", doesNotKnow, (l) => l.length === 0))}
                />
                <label className="flex items-center gap-2 text-sm" {...fieldProps("givesHints")}>
                    <input
                        type="checkbox"
                        checked={value.givesHints === true}
                        onChange={(e) => onChange(optional(value, "givesHints", e.target.checked || undefined))}
                    />
                    Gives hints: shares unlocked hint-ladder steps for open goals and deals
                </label>
                <label className="flex items-center gap-2 text-sm" {...fieldProps("closeUp")}>
                    <input
                        type="checkbox"
                        checked={value.closeUp === false}
                        onChange={(e) => onChange(optional(value, "closeUp", e.target.checked ? (false as const) : undefined))}
                    />
                    No close-up: chats with them keep the room&apos;s view (a companion who goes everywhere with the player)
                </label>
                <label className="flex items-center gap-2 text-sm" {...fieldProps("pronouns")}>
                    Pronouns
                    <select
                        className="h-7 rounded border border-border bg-surface-raised px-1 text-sm text-text-primary"
                        value={value.pronouns ?? ""}
                        onChange={(e) => onChange(optional(value, "pronouns", (e.target.value || undefined) as Character["pronouns"]))}
                    >
                        <option value="">Not set</option>
                        <option value="he">he/him</option>
                        <option value="she">she/her</option>
                        <option value="they">they/them</option>
                    </select>
                </label>
            </Group>
            <Group label="Before the player knows their name">
                <TextField
                    label="Called until they're named"
                    field="stranger"
                    value={value.stranger ?? ""}
                    hint="E.g. “Badger in a flat cap”: shown on hover and over the chat until a line the player hears says the name. Leave empty if the player knows the name from the start."
                    onChange={(stranger) => onChange(optional(value, "stranger", stranger.trim() === "" ? undefined : stranger))}
                />
            </Group>
            <Group label="Improv: what the player wants">
                <TextField
                    label="The player is trying to"
                    field="playerObjective"
                    value={value.playerObjective ?? ""}
                    hint="Told to the character in every conversation, e.g. “get a slot to play on your stage”."
                    onChange={(text) => onChange(optional(value, "playerObjective", text, (t) => t.trim() === ""))}
                />
            </Group>
            <Group label="Improv instructions by situation">
                <BriefList value={value.briefs ?? []} refs={refs} field="briefs" onChange={(briefs) => onChange(optional(value, "briefs", briefs, (l) => l.length === 0))} />
            </Group>
            <Group label="Triggers the character can set off">
                <TriggerList value={value.triggers ?? []} refs={refs} field="triggers" onChange={(triggers) => onChange(optional(value, "triggers", triggers, (l) => l.length === 0))} />
            </Group>
            <Group label="Deals" field="deals">
                <DealsTable deals={value.deals ?? []} refs={refs} />
                <DealList value={value.deals ?? []} characterId={value.id} plays={value.plays ?? []} refs={refs} field="deals" onChange={(deals) => onChange(optional(value, "deals", deals, (l) => l.length === 0))} />
            </Group>
            <Group label="In a band: what they play" field="plays">
                <p className="text-[11px] text-text-muted">They can join the band on any of these. While they are in it, what they play raises these stats; leaving takes it back.</p>
                <PlaysList value={value.plays ?? []} refs={refs} onChange={(plays) => onChange(optional(value, "plays", plays, (l) => l.length === 0))} />
            </Group>
            <Group label="In a band: what they are like" field={voiceField === "persona" ? "personality" : undefined}>
                <p className="text-[11px] text-text-muted">The week director weighs what they care about and who they dislike when it decides what happens in the band.</p>
                <LinesField label="Cares about" field="personality.caresAbout" value={band.caresAbout ?? []} hint="Up to 6 short qualities (160 characters each), one per line, e.g. “being on stage” or “money”." onChange={(list) => setBand("caresAbout", list)} />
                <IdList
                    field="personality.dislikes"
                    label="Dislikes"
                    noun="disliked character"
                    value={band.dislikes ?? []}
                    options={refs.characters.filter((id) => id !== value.id)}
                    names={namesOf(refs, "characters")}
                    onChange={(list) => setBand("dislikes", list)}
                />
                <LinesField label="Warning lines" field="personality.grumbles" value={band.grumbles ?? []} hint="Grumbles for when they are unhappy during the week, one per line, in words and never as numbers. They are exported, but the game does not say them yet." onChange={(list) => setBand("grumbles", list)} />
            </Group>
            <Group label="In a band: their terms">
                <p className="text-[11px] text-text-muted">While they are in the band, the moment these stop holding they leave, and what follows runs.</p>
                <Field label="Stays while" field="stays">
                    <ConditionList value={value.stays ?? []} refs={refs} field="stays" emptyText="Always stays" onChange={(stays) => onChange(optional(value, "stays", stays, (l) => l.length === 0))} />
                </Field>
                <Field label="On quitting" field="onQuit">
                    <EffectList value={value.onQuit ?? []} refs={refs} field="onQuit" onChange={(onQuit) => onChange(optional(value, "onQuit", onQuit, (l) => l.length === 0))} />
                </Field>
            </Group>
        </>
    );
}

/** Something that happens by itself (Punland watches): the moment its conditions come to hold, its effects run. */
function WatchForm({ value, refs, onChange }: FormProps<Watch>) {
    return (
        <>
            <Field label="The moment all of these hold" field="when">
                <ConditionList value={value.when} refs={refs} field="when" onChange={(when) => onChange({ ...value, when })} />
            </Field>
            <Field label="Then" field="effects">
                <EffectList value={value.effects} refs={refs} field="effects" onChange={(effects) => onChange({ ...value, effects })} />
            </Field>
            <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={value.repeat === true} onChange={(e) => onChange(optional(value, "repeat", e.target.checked || undefined))} />
                Every time they come to hold again, not only the first time
            </label>
        </>
    );
}

type Brief = NonNullable<Character["briefs"]>[number];

/**
 * A character's improv instructions by situation (Punland dialogue spec, "What the character knows
 * now"): "When … → instructions", each given to the character while all its conditions hold.
 */
function BriefList({
    value,
    refs,
    onChange,
    field,
    noun = "improv instruction",
    textLabel = "Improv instructions",
    emptyText = "No instructions that change with the story.",
}: {
    value: Brief[];
    refs: GameRefs;
    onChange: (value: Brief[]) => void;
    field?: string;
    noun?: string;
    textLabel?: string;
    emptyText?: string;
}) {
    const Noun = noun[0].toUpperCase() + noun.slice(1);
    return (
        <div className="space-y-2" {...fieldProps(field)}>
            {value.length === 0 && <p className="text-xs italic text-text-muted">{emptyText}</p>}
            {value.map((brief, i) => {
                const set = (next: Brief) => onChange(replaceAt(value, i, next));
                return (
                    <section key={i} aria-label={`${Noun} ${i + 1}`} className="grid gap-2 rounded-md border border-border p-2 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto] md:items-start" {...fieldProps(field && `${field}[${i}]`)}>
                        <div>
                            <span className="mb-1 block text-[11px] uppercase tracking-wide text-text-muted">When</span>
                            <ConditionList value={brief.when ?? []} refs={refs} emptyText="Always" field={field && `${field}[${i}].when`} onChange={(when) => set(optional(brief, "when", when, (l) => l.length === 0))} />
                        </div>
                        <span aria-hidden className="hidden pt-5 text-text-muted md:block">→</span>
                        <label className="block">
                            <span className="mb-1 block text-[11px] uppercase tracking-wide text-text-muted">{textLabel}</span>
                            <Textarea rows={4} value={brief.text} onChange={(e) => set({ ...brief, text: e.target.value })} />
                        </label>
                        <RemoveRow label={`Remove ${noun} ${i + 1}`} onClick={() => onChange(removeAt(value, i))} />
                    </section>
                );
            })}
            <AddRow label={`Add ${noun}`} onClick={() => onChange([...value, { text: "" }])} />
        </div>
    );
}

type CharacterTrigger = NonNullable<Character["triggers"]>[number];

/**
 * What the character may set off in a conversation (Punland dialogue spec, "Objectives and
 * triggers"): the condition it judges in words, the game's own conditions, what happens, the line
 * it says and an item that sets it off without the AI.
 */
function TriggerList({ value, refs, onChange, field }: { value: CharacterTrigger[]; refs: GameRefs; onChange: (value: CharacterTrigger[]) => void; field?: string }) {
    const freshId = () => {
        for (let n = value.length + 1; ; n++) if (!value.some((t) => t.id === `trigger-${n}`)) return `trigger-${n}`;
    };
    return (
        <div className="space-y-3" {...fieldProps(field)}>
            {value.length === 0 && <p className="text-xs italic text-text-muted">No triggers.</p>}
            {value.map((trigger, i) => {
                const set = (next: CharacterTrigger) => onChange(replaceAt(value, i, next));
                const label = `Trigger ${i + 1}`;
                return (
                    <section key={i} aria-label={label} className="space-y-2 rounded-lg border border-border p-2" {...fieldProps(field && `${field}[${i}]`)}>
                        <header className="flex items-end gap-2">
                            <label className="block flex-1">
                                <span className="mb-1 block text-xs font-medium text-text-muted">{label} id</span>
                                <Input className="h-8" value={trigger.id} onChange={(e) => set({ ...trigger, id: e.target.value })} />
                            </label>
                            <RemoveRow label={`Remove ${label.toLowerCase()}`} onClick={() => onChange(removeAt(value, i))} />
                        </header>
                        <Field label="The character sets it off when (in words, judged in the conversation)">
                            <Textarea rows={2} value={trigger.condition} placeholder="the player has asked to play and shown you the guitar, and it is broken" onChange={(e) => set({ ...trigger, condition: e.target.value })} />
                        </Field>
                        <div>
                            <span className="mb-1 block text-[11px] uppercase tracking-wide text-text-muted">Only while (checked by the game)</span>
                            <ConditionList value={trigger.when ?? []} refs={refs} emptyText="Any time" field={field && `${field}[${i}].when`} onChange={(when) => set(optional(trigger, "when", when, (l) => l.length === 0))} />
                        </div>
                        <div>
                            <span className="mb-1 block text-[11px] uppercase tracking-wide text-text-muted">Not yet (told while the conditions above do not hold)</span>
                            <BriefList
                                value={trigger.notYet ?? []}
                                refs={refs}
                                field={field && `${field}[${i}].notYet`}
                                noun="not-yet line"
                                textLabel="Why not yet (words, no numbers)"
                                emptyText="No gate-awareness lines."
                                onChange={(notYet) => set(optional(trigger, "notYet", notYet, (l) => l.length === 0))}
                            />
                        </div>
                        <Field label="Line said as it fires (optional)">
                            <Input className="h-8" value={trigger.line ?? ""} onChange={(e) => set(optional(trigger, "line", e.target.value, (t) => t === ""))} />
                        </Field>
                        <Field label="Without the AI, the player can ask (optional)" hint="Shown as an option in the dialogue panel when the AI is unavailable.">
                            <Input className="h-8" value={trigger.ask ?? ""} onChange={(e) => set(optional(trigger, "ask", e.target.value, (t) => t === ""))} />
                        </Field>
                        <Field label="Without the AI, using this item on the character sets it off" hint="The character says the line above.">
                            <RefSelect label={`${label} item`} value={trigger.useItem} options={refs.items} names={namesOf(refs, "items")} allowNone="(no item)" onChange={(item) => set(optional(trigger, "useItem", item))} />
                        </Field>
                        <div>
                            <span className="mb-1 block text-[11px] uppercase tracking-wide text-text-muted">Then</span>
                            <ReactionList value={trigger.onFire} refs={refs} label={`${label} reaction`} field={field && `${field}[${i}].onFire`} onChange={(onFire) => set({ ...trigger, onFire })} />
                        </div>
                    </section>
                );
            })}
            <AddRow label="Add trigger" onClick={() => onChange([...value, { id: freshId(), condition: "", onFire: [{ effects: [] }] }])} />
        </div>
    );
}

/**
 * Character deals (Punland schema 1.47, hints schema 1.55): what the character asks for, when it
 * says so, how it is judged, what it gives, and its optional hint ladder.
 */
function DealList({ value, characterId, plays, refs, onChange, field }: { value: Deal[]; characterId: string; plays: Plays; refs: GameRefs; onChange: (value: Deal[]) => void; field?: string }) {
    const freshId = () => {
        for (let n = value.length + 1; ; n++) if (!value.some((d) => d.id === `deal-${n}`)) return `deal-${n}`;
    };
    const choiceRefs: GameRefs = {
        ...refs,
        characterInstruments: { ...refs.characterInstruments, [characterId]: [...plays.map((p) => p.instrument), CHOICE_TOKEN] },
        names: { ...refs.names, instruments: { ...refs.names?.instruments, [CHOICE_TOKEN]: "The player's choice" } },
    };
    return (
        <div className="space-y-3" {...fieldProps(field)}>
            {value.length === 0 && <p className="text-xs italic text-text-muted">No deals.</p>}
            {value.map((deal, i) => {
                const set = (next: Deal) => onChange(replaceAt(value, i, next));
                const label = `Deal ${i + 1}`;
                const base = field ? `${field}[${i}]` : undefined;
                return (
                    <section key={i} aria-label={label} className="space-y-2 rounded-lg border border-border p-2" {...fieldProps(base)}>
                        <header className="flex items-end gap-2">
                            <label className="block flex-1" {...fieldProps(base && `${base}.id`)}>
                                <span className="mb-1 block text-xs font-medium text-text-muted">{label} id</span>
                                <Input className="h-8" value={deal.id} onChange={(e) => set({ ...deal, id: e.target.value })} />
                            </label>
                            <Field label="Judge" field={base && `${base}.judge`}>
                                <select
                                    aria-label={`${label} judge`}
                                    value={deal.judge}
                                    onChange={(e) => {
                                        const judge = e.target.value as DealJudge;
                                        if (judge === "model") {
                                            const { show: _s, ...rest } = deal;
                                            set({ ...rest, judge, say: rest.say ?? "" });
                                        } else {
                                            set(optional({ ...deal, judge }, "say", deal.say, (t) => t.trim() === ""));
                                        }
                                    }}
                                    className="h-8 rounded-md border border-border bg-surface-raised px-2 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
                                >
                                    {DEAL_JUDGES.map((j) => <option key={j} value={j}>{j}</option>)}
                                </select>
                            </Field>
                            <RemoveRow label={`Remove ${label.toLowerCase()}`} onClick={() => onChange(removeAt(value, i))} />
                        </header>
                        <TextField
                            label="Asks for"
                            field={base && `${base}.asks`}
                            value={deal.asks}
                            hint="Describe what is needed (its qualities), never the item or a number."
                            onChange={(asks) => set({ ...deal, asks })}
                        />
                        <Field label="Reaches goal (optional)" field={base && `${base}.reaches`}>
                            <RefSelect
                                label={`${label} reaches`}
                                value={deal.reaches}
                                options={refs.goals}
                                names={namesOf(refs, "goals")}
                                allowNone="(no goal)"
                                onChange={(reaches) => set(optional(deal, "reaches", reaches))}
                            />
                        </Field>
                        {deal.judge === "engine" && (
                            <IdList
                                field={base && `${base}.show`}
                                label="Show items"
                                noun="item"
                                value={deal.show ?? []}
                                options={refs.items}
                                names={namesOf(refs, "items")}
                                onChange={(show) => set(optional(deal, "show", show, (l) => l.length === 0))}
                            />
                        )}
                        <TextField
                            label={deal.judge === "model" ? "Player says (for model-judged deal)" : "Player says without the AI (optional)"}
                            field={base && `${base}.say`}
                            value={deal.say ?? ""}
                            onChange={(say) => set(deal.judge === "model" ? { ...deal, say } : optional(deal, "say", say, (t) => t.trim() === ""))}
                        />
                        <div>
                            <span className="mb-1 block text-[11px] uppercase tracking-wide text-text-muted">Only while</span>
                            <ConditionList value={deal.when ?? []} refs={refs} emptyText="Any time" field={base && `${base}.when`} onChange={(when) => set(optional(deal, "when", when, (l) => l.length === 0))} />
                        </div>
                        <DealRevealFields value={deal.reveal} label={label} refs={refs} field={base && `${base}.reveal`} onChange={(reveal) => set(optional(deal, "reveal", reveal))} />
                        <div>
                            <span className="mb-1 block text-[11px] uppercase tracking-wide text-text-muted">Requires</span>
                            <ConditionList value={deal.requires ?? []} refs={refs} emptyText="No extra requirements" field={base && `${base}.requires`} onChange={(requires) => set(optional(deal, "requires", requires, (l) => l.length === 0))} />
                        </div>
                        <div>
                            <span className="mb-1 block text-[11px] uppercase tracking-wide text-text-muted">Not yet</span>
                            <BriefList
                                value={deal.notYet ?? []}
                                refs={refs}
                                field={base && `${base}.notYet`}
                                noun="not-yet line"
                                textLabel="Why not yet (qualities, no numbers)"
                                emptyText="No not-yet lines."
                                onChange={(notYet) => set(optional(deal, "notYet", notYet, (l) => l.length === 0))}
                            />
                        </div>
                        <TextField
                            label="Line said when fulfilled"
                            field={base && `${base}.gives.line`}
                            value={deal.gives.line}
                            onChange={(line) => set({ ...deal, gives: { ...deal.gives, line } })}
                        />
                        <div>
                            <span className="mb-1 block text-[11px] uppercase tracking-wide text-text-muted">Gives effects</span>
                            <EffectList value={deal.gives.effects} refs={deal.choose ? choiceRefs : refs} label={`${label} effect`} field={base && `${base}.gives.effects`} onChange={(effects) => set({ ...deal, gives: { ...deal.gives, effects } })} />
                        </div>
                        <label className="flex items-center gap-2 text-sm" {...fieldProps(base && `${base}.choose`)}>
                            <input
                                type="checkbox"
                                checked={deal.choose !== undefined}
                                disabled={deal.choose === undefined && plays.length === 0}
                                onChange={(e) => set(optional(deal, "choose", e.target.checked ? { from: "plays" as const } : undefined))}
                            />
                            The player picks what they play
                            {deal.choose === undefined && plays.length === 0 && <span className="text-xs text-text-muted">(first say what they play, under “In a band”)</span>}
                        </label>
                        <label className="flex items-center gap-2 text-sm" {...fieldProps(base && `${base}.repeat`)}>
                            <input type="checkbox" checked={deal.repeat === true} onChange={(e) => set(optional(deal, "repeat", e.target.checked || undefined))} />
                            Can be given again
                        </label>
                        <TextField
                            label="Line once done (optional)"
                            field={base && `${base}.done`}
                            value={deal.done ?? ""}
                            onChange={(done) => set(optional(deal, "done", done, (t) => t.trim() === ""))}
                        />
                        <div className="space-y-1">
                            <span className="block text-[11px] uppercase tracking-wide text-text-muted">Hints</span>
                            <HintLadder
                                value={deal.hints ?? []}
                                label={label}
                                field={base && `${base}.hints`}
                                onChange={(hints) => set(optional(deal, "hints", hints, (l) => l.length === 0))}
                            />
                        </div>
                    </section>
                );
            })}
            <AddRow label="Add deal" onClick={() => onChange([...value, { id: freshId(), asks: "", judge: "model", say: "", gives: { effects: [], line: "" } }])} />
        </div>
    );
}

/** How the character comes to state a deal: when, what it does (such as adding the deal's goal) and the line it says. */
function DealRevealFields({ value, label, refs, onChange, field }: { value: Deal["reveal"]; label: string; refs: GameRefs; onChange: (value: Deal["reveal"]) => void; field?: string }) {
    if (!value) return <AddRow label="Add reveal step" onClick={() => onChange({ effects: [] })} />;
    return (
        <section aria-label={`${label} reveal`} className="space-y-2 rounded-md border border-border p-2" {...fieldProps(field)}>
            <header className="flex items-center justify-between gap-2">
                <span className="text-[11px] uppercase tracking-wide text-text-muted">Reveal: the character says what they ask for</span>
                <RemoveRow label={`Remove ${label.toLowerCase()} reveal`} onClick={() => onChange(undefined)} />
            </header>
            <ConditionList value={value.when ?? []} refs={refs} label="Reveal condition" emptyText="Any time" field={field && `${field}.when`} onChange={(when) => onChange(optional(value, "when", when, (l) => l.length === 0))} />
            <EffectList value={value.effects} refs={refs} label="Reveal effect" field={field && `${field}.effects`} onChange={(effects) => onChange({ ...value, effects })} />
            <TextField label="Line said on reveal (optional)" field={field && `${field}.line`} value={value.line ?? ""} onChange={(line) => onChange(optional(value, "line", line, (t) => t.trim() === ""))} />
        </section>
    );
}

/** A list of ids picked from `options`, each removable; a new one is the first not yet listed. */
function IdList({ label, noun, value, options, names, onChange, field }: { label: string; noun: string; value: string[]; options: string[]; names?: Record<string, string>; onChange: (value: string[]) => void; field?: string }) {
    const free = options.filter((id) => !value.includes(id));
    return (
        <div className="space-y-1" aria-label={label} {...fieldProps(field)}>
            <span className="block text-xs font-medium text-text-muted">{label}</span>
            {value.length === 0 && <p className="text-xs italic text-text-muted">None.</p>}
            <div className="flex flex-wrap items-center gap-2">
                {value.map((id, i) => (
                    <span key={i} className="inline-flex items-center gap-1" {...fieldProps(field && `${field}[${i}]`)}>
                        <RefSelect label={`${label} ${i + 1}`} value={id} options={options} names={names} onChange={(next) => onChange(replaceAt(value, i, next ?? ""))} />
                        <RemoveRow label={`Remove ${noun} ${i + 1}`} onClick={() => onChange(removeAt(value, i))} />
                    </span>
                ))}
            </div>
            {free.length > 0 && <AddRow label={`Add ${noun}`} onClick={() => onChange([...value, free[0]])} />}
        </div>
    );
}

/** A question the player can have (Punland docs/CONVERSATIONS.md): its words, and when it opens and closes. */
function QuestionForm({ value, refs, onChange }: FormProps<Question>) {
    const opensByItself = value.opensWhen !== undefined;
    return (
        <>
            <TextField label="The player asks" field="text" value={value.text} hint="Shown in the goals panel as “Ask around: …”, and offered without the AI as “Ask: …”." onChange={(text) => onChange({ ...value, text })} />
            <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={opensByItself} onChange={(e) => onChange(optional(value, "opensWhen", e.target.checked ? [] : undefined))} />
                Opens by itself from the story (otherwise only an “open question” effect opens it)
            </label>
            {opensByItself && (
                <Field label="Opens while" field="opensWhen">
                    <ConditionList value={value.opensWhen ?? []} refs={refs} field="opensWhen" emptyText="From the start" onChange={(opensWhen) => onChange({ ...value, opensWhen })} />
                </Field>
            )}
            <Field label="Closes, besides being answered, once" field="closesWhen" hint="E.g. the flag its answer sets, so a game saved after it was answered another way doesn't ask again.">
                <ConditionList value={value.closesWhen ?? []} refs={refs} field="closesWhen" emptyText="Only when answered" onChange={(closesWhen) => onChange(optional(value, "closesWhen", closesWhen, (l) => l.length === 0))} />
            </Field>
        </>
    );
}

/** What a character can tell the player: the questions it answers, what the AI may say, the line without it, and what learning it does. */
function KnowledgeForm({ value, refs, onChange }: FormProps<Knowledge>) {
    return (
        <>
            <IdList label="Answers" field="answers" noun="question or goal" value={value.answers ?? []} options={[...refs.questions, ...refs.goals.filter((g) => !refs.questions.includes(g))]} names={{ ...namesOf(refs, "goals"), ...namesOf(refs, "questions") }} onChange={(answers) => onChange({ ...value, answers })} />
            <Field label="What the AI may say (the fact)" field="fact">
                <Textarea rows={2} value={value.fact} placeholder="The Mayor's office is off the High Street." onChange={(e) => onChange({ ...value, fact: e.target.value })} />
            </Field>
            <TextField label="Said without the AI" field="line" value={value.line ?? ""} hint="In the voice of whoever gives it." onChange={(line) => onChange({ ...value, line })} />
            {(value.answers ?? []).length > 0 && (
                <TextField
                    label="Once known, every character is told"
                    field="found"
                    value={value.found ?? ""}
                    hint="Optional. E.g. “The musicians play at The Three Crows.” Every character is told the cat has found this out."
                    onChange={(found) => onChange(optional(value, "found", found.trim() === "" ? undefined : found))}
                />
            )}
            <label className="flex items-center gap-2 text-sm">
                <input
                    type="checkbox"
                    checked={value.common === true}
                    onChange={(e) => {
                        const next = optional(value, "common", e.target.checked || undefined);
                        onChange(e.target.checked ? next : optional(next, "acts", undefined));
                    }}
                />
                Common knowledge: anyone can give it, unless they are a stranger to it
            </label>
            {value.common === true && (
                <IdList
                    field="acts"
                    label="Only in these acts (leave empty for all acts)"
                    noun="act"
                    value={value.acts ?? []}
                    options={refs.acts}
                    names={namesOf(refs, "acts")}
                    onChange={(acts) => onChange(optional(value, "acts", acts, (l) => l.length === 0))}
                />
            )}
            <IdList
                field="useItems"
                label="Without the AI, using one of these items on someone who knows it gives it"
                noun="item"
                value={value.useItems ?? []}
                options={refs.items}
                names={namesOf(refs, "items")}
                onChange={(useItems) => onChange(optional(value, "useItems", useItems, (l) => l.length === 0))}
            />
            <Field label="Once learned" field="effects">
                <EffectList value={value.effects ?? []} refs={refs} field="effects" onChange={(effects) => onChange(optional(value, "effects", effects, (l) => l.length === 0))} />
            </Field>
        </>
    );
}

type RankingEntry = Ranking["entries"][number];

/** A fresh entry id the ranking doesn't use yet. */
function freshEntryId(entries: RankingEntry[]): string {
    for (let n = entries.length + 1; ; n++) if (!entries.some((e) => e.id === `entry-${n}`)) return `entry-${n}`;
}

/** A score: a fixed number, or a stat plus an offset. */
function ScoreValueField({ label, value, refs, onChange }: { label: string; value: ScoreValue; refs: GameRefs; onChange: (value: ScoreValue) => void }) {
    const fromStat = typeof value !== "number";
    const input = "h-7 w-20 rounded-md border border-border bg-surface-raised px-2 text-xs";
    return (
        <span className="inline-flex flex-wrap items-center gap-1 text-xs text-text-muted">
            <select
                aria-label={`${label}: kind`}
                value={fromStat ? "stat" : "number"}
                onChange={(e) => onChange(e.target.value === "stat" ? { stat: refs.stats[0] ?? "" } : 0)}
                className="h-7 rounded-md border border-border bg-surface-raised px-2 text-xs text-text-primary"
            >
                <option value="number">a number</option>
                <option value="stat">a stat</option>
            </select>
            {fromStat ? (
                <>
                    <RefSelect label={`${label}: stat`} value={value.stat} options={refs.stats} names={namesOf(refs, "stats")} open="stat" onChange={(stat) => onChange({ ...value, stat: stat ?? "" })} />
                    plus
                    <input aria-label={`${label}: plus`} type="number" className={input} value={value.plus ?? 0} onChange={(e) => {
                        const plus = Number(e.target.value);
                        onChange(plus === 0 || e.target.value === "" ? { stat: value.stat } : { stat: value.stat, plus });
                    }} />
                </>
            ) : (
                <input aria-label={`${label}: value`} type="number" className={input} value={value} onChange={(e) => onChange(Number(e.target.value))} />
            )}
        </span>
    );
}

/**
 * A ranking (Punland rankings): its entries, each the protagonist, a character or just a name, and
 * each entry's score rows, the first whose conditions hold giving its score.
 */
function RankingForm({ value, refs, onChange }: FormProps<Ranking>) {
    const setEntry = (i: number, entry: RankingEntry) => onChange({ ...value, entries: replaceAt(value.entries, i, entry) });
    const hasPlayer = value.entries.some((e) => e.player);
    return (
        <>
            <TextField label="Name" field="name" value={value.name} onChange={(name) => onChange({ ...value, name })} />
            <Group label="Entries" field="entries">
                <p className="text-[11px] text-text-muted">Ordered by score, highest first; a tie goes to the entry listed first. Each entry scores its first row whose conditions hold (an optional row name overrides the entry&apos;s name while that row is in force; supports {"{protagonist}"} and {"{band}"}); while none holds it is off the chart, not listed or placed, as a musician who has joined the band.</p>
                {value.entries.map((entry, i) => {
                    const who = entry.player ? "player" : entry.character !== undefined ? "character" : "name";
                    return (
                        <section key={i} aria-label={`Entry ${i + 1}`} className="space-y-2 rounded-md border border-border p-2" {...fieldProps(`entries[${i}]`)}>
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                                <Input aria-label={`Entry ${i + 1}: id`} className="h-7 w-28" value={entry.id} onChange={(e) => setEntry(i, { ...entry, id: e.target.value })} />
                                <Input aria-label={`Entry ${i + 1}: name`} className="h-7 w-40" value={entry.name} onChange={(e) => setEntry(i, { ...entry, name: e.target.value })} />
                                <select
                                    aria-label={`Entry ${i + 1}: who`}
                                    value={who}
                                    onChange={(e) => {
                                        const { player: _p, character: _c, ...rest } = entry;
                                        if (e.target.value === "player") setEntry(i, { ...rest, player: true });
                                        else if (e.target.value === "character") setEntry(i, { ...rest, character: refs.characters[0] ?? "" });
                                        else setEntry(i, rest);
                                    }}
                                    className="h-7 rounded-md border border-border bg-surface-raised px-2 text-xs text-text-primary"
                                >
                                    <option value="name">just a name</option>
                                    <option value="player" disabled={hasPlayer && !entry.player}>the protagonist</option>
                                    <option value="character">a character</option>
                                </select>
                                {entry.character !== undefined && (
                                    <RefSelect label={`Entry ${i + 1}: character`} value={entry.character} options={refs.characters} names={namesOf(refs, "characters")} open="character" onChange={(character) => setEntry(i, { ...entry, character: character ?? "" })} />
                                )}
                                <span className="ml-auto inline-flex items-center">
                                    <button type="button" aria-label={`Move entry ${i + 1} up`} disabled={i === 0} className="p-1 text-text-muted disabled:opacity-30" onClick={() => {
                                        const entries = [...value.entries];
                                        [entries[i - 1], entries[i]] = [entries[i], entries[i - 1]];
                                        onChange({ ...value, entries });
                                    }}><ArrowUp className="h-3.5 w-3.5" /></button>
                                    {value.entries.length > 1 && <RemoveRow label={`Remove entry ${i + 1}`} onClick={() => onChange({ ...value, entries: removeAt(value.entries, i) })} />}
                                </span>
                            </div>
                            {entry.score.map((row, j) => (
                                <div key={j} className="space-y-1 border-l-2 border-border pl-2" {...fieldProps(`entries[${i}].score[${j}]`)}>
                                    <div className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
                                        Scores
                                        <ScoreValueField label={`Entry ${i + 1} row ${j + 1}`} value={row.value} refs={refs} onChange={(v) => setEntry(i, { ...entry, score: replaceAt(entry.score, j, { ...row, value: v }) })} />
                                        {entry.score.length > 1 && (
                                            <span className="ml-auto"><RemoveRow label={`Remove entry ${i + 1} row ${j + 1}`} onClick={() => setEntry(i, { ...entry, score: removeAt(entry.score, j) })} /></span>
                                        )}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
                                        Shown as
                                        <Input
                                            aria-label={`Entry ${i + 1} row ${j + 1}: name`}
                                            className="h-7 w-56 text-text-primary"
                                            placeholder={entry.name || "Entry name"}
                                            value={row.name ?? ""}
                                            onChange={(e) => setEntry(i, { ...entry, score: replaceAt(entry.score, j, optional(row, "name", e.target.value, (s) => !s.trim())) })}
                                        />
                                    </div>
                                    <ConditionList
                                        value={row.when ?? []}
                                        refs={refs}
                                        emptyText="Otherwise"
                                        onChange={(when) => setEntry(i, { ...entry, score: replaceAt(entry.score, j, optional(row, "when", when, (l) => l.length === 0)) })}
                                    />
                                </div>
                            ))}
                            {(entry.score.at(-1)!.when ?? []).length > 0 && (
                                <p className="text-[11px] text-text-muted">Otherwise off the chart.</p>
                            )}
                            <AddRow label="Add score row" onClick={() => setEntry(i, { ...entry, score: [{ when: [], value: entry.score[0].value }, ...entry.score] })} />
                        </section>
                    );
                })}
                <AddRow label="Add entry" onClick={() => {
                    const id = freshEntryId(value.entries);
                    onChange({ ...value, entries: [...value.entries, { id, name: id, score: [{ value: 0 }] }] });
                }} />
            </Group>
        </>
    );
}

/**
 * Who knows what (Punland docs/CONVERSATIONS.md, "Knowledge and the player's open questions"):
 * characters by knowledge items. A tick gives a character an item; for common knowledge, every
 * character is ticked unless it is a stranger to it.
 */
export function KnowledgeMatrix({ characters, knowledge, onChange }: { characters: Character[]; knowledge: Knowledge[]; onChange: (character: Character) => void }) {
    if (characters.length === 0 || knowledge.length === 0) return null;
    const knows = (c: Character, k: Knowledge) => (c.knows ?? []).includes(k.id) || (k.common === true && !(c.doesNotKnow ?? []).includes(k.id));
    const toggle = (c: Character, k: Knowledge, on: boolean) => {
        const without = (list: string[] | undefined) => (list ?? []).filter((id) => id !== k.id);
        if (k.common) {
            const doesNotKnow = on ? without(c.doesNotKnow) : [...without(c.doesNotKnow), k.id];
            return onChange(optional(c, "doesNotKnow", doesNotKnow, (l) => l.length === 0));
        }
        const list = on ? [...without(c.knows), k.id] : without(c.knows);
        onChange(optional(c, "knows", list, (l) => l.length === 0));
    };
    return (
        <Group label="Who knows what">
            <div className="overflow-x-auto">
                <table className="text-xs" aria-label="Who knows what">
                    <thead>
                        <tr>
                            <th className="p-1 text-left font-medium text-text-muted">Character</th>
                            {knowledge.map((k) => (
                                <th key={k.id} scope="col" className="p-1 text-left font-medium">
                                    {k.id}
                                    {k.common && <span className="block font-normal text-text-muted">common</span>}
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {characters.map((c) => (
                            <tr key={c.id}>
                                <th scope="row" className="p-1 text-left font-medium">{c.name}</th>
                                {knowledge.map((k) => (
                                    <td key={k.id} className="p-1 text-center">
                                        <input
                                            type="checkbox"
                                            aria-label={`${c.name} knows ${k.id}`}
                                            checked={knows(c, k)}
                                            onChange={(e) => toggle(c, k, e.target.checked)}
                                        />
                                    </td>
                                ))}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </Group>
    );
}

/** An instrument a band member can play (Punland band roster). */
/** An instrument: its name, and the stage loop a band member plays it with in the pose play (Punland schema 1.37). */
function InstrumentForm({ value, onChange }: FormProps<Instrument>) {
    return (
        <>
            <TextField label="Name" field="name" value={value.name} onChange={(name) => onChange({ ...value, name })} />
            <Field label="Played on stage with" field="clip" hint="The loop a band member in the pose play plays it with; none: they stand idle.">
                <select
                    aria-label="Stage clip"
                    className="h-8 rounded-md border border-border bg-surface-raised px-2 text-sm text-text-primary"
                    value={value.clip ?? ""}
                    onChange={(e) => {
                        const { clip: _c, ...rest } = value;
                        const clip = PERFORMANCES.find((c) => c === e.target.value);
                        onChange(clip ? { ...rest, clip } : rest);
                    }}
                >
                    <option value="">(none: stands idle)</option>
                    {PERFORMANCES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
            </Field>
        </>
    );
}

type RoutineSlot = Routine["slots"][number];

/** A time input, "HH:MM", for a routine slot. */
function TimeField({ label, value, onChange, field }: { label: string; value: string; onChange: (v: string) => void; field?: string }) {
    return (
        <Field label={label} field={field}>
            <Input aria-label={label} className="h-8 w-28" type="time" value={value === "24:00" ? "23:59" : value} onChange={(e) => onChange(e.target.value)} />
        </Field>
    );
}

/**
 * A character's day (Punland `content/routines.json`, schema 1.61): its slots in order, each the
 * room the character is in from one time to another, the door it comes and goes by, the errand it
 * walks there (a hotspot of the room with a patrol), and when the slot counts.
 */
/**
 * A playtest preset (Punland schema 1.99): the dev site's title screen offers it as a ready-made
 * game, started like a Play from its act, then the later acts' starts and its own conditions made to hold.
 */
function PresetForm({ value, refs, onChange }: FormProps<Preset>) {
    return (
        <>
            <TextField label="Name" field="name" value={value.name} hint="On the Presets button's list, e.g. “Act 1: the amps puzzle”." onChange={(name) => onChange({ ...value, name })} />
            <TextField label="About" field="about" value={value.about} hint="One line on what is set up and what to try." onChange={(about) => onChange({ ...value, about })} />
            <RefField label="Starts in act" field="act" value={value.act} options={refs.acts} names={namesOf(refs, "acts")} onChange={(act) => onChange({ ...value, act })} />
            <RefSelect label="In room" value={value.room} options={refs.rooms} names={namesOf(refs, "rooms")} open="room" allowNone="(the act's own start room)" onChange={(room) => onChange(optional(value, "room", room || undefined))} />
            <IdList
                field="after"
                label="Then as if these acts had started too (their “a game started here begins with”), in order"
                noun="act"
                value={value.after ?? []}
                options={refs.acts}
                names={namesOf(refs, "acts")}
                onChange={(after) => onChange(optional(value, "after", after, (l) => l.length === 0))}
            />
            <Field label="And last, all of these made to hold" field="when">
                <ConditionList value={value.when} refs={refs} field="when" emptyText="Nothing more" onChange={(when) => onChange({ ...value, when })} />
            </Field>
            <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={value.opening === true} onChange={(e) => onChange(optional(value, "opening", e.target.checked ? true : undefined))} />
                Play the act&apos;s opening first (otherwise the room&apos;s cutscene that holds, as on arriving)
            </label>
        </>
    );
}

function RoutineForm({ value, refs, onChange }: FormProps<Routine>) {
    const slots = value.slots;
    const setSlot = (i: number, slot: RoutineSlot) => onChange({ ...value, slots: replaceAt(slots, i, slot) });
    const optionalKey = <K extends keyof RoutineSlot>(slot: RoutineSlot, key: K, v: RoutineSlot[K] | undefined): RoutineSlot => {
        const { [key]: _drop, ...rest } = slot;
        return (v === undefined || v === "" ? rest : { ...rest, [key]: v }) as RoutineSlot;
    };
    return (
        <>
            <p className="text-xs text-text-muted">
                The routine&apos;s id is the character&apos;s. Between slots the character is at home, in no room. A slot with conditions counts
                only while they hold; the first slot that holds and covers the time wins.
            </p>
            {slots.map((slot, i) => {
                const field = `slots[${i}]`;
                return (
                    <Group key={i} label={`${slot.from}–${slot.to}: ${namesOf(refs, "rooms")?.[slot.room] ?? slot.room}`} field={field}>
                        <div className="flex flex-wrap items-end gap-3">
                            <TimeField label="From" field={`${field}.from`} value={slot.from} onChange={(from) => setSlot(i, { ...slot, from })} />
                            <TimeField label="To" field={`${field}.to`} value={slot.to} onChange={(to) => setSlot(i, { ...slot, to })} />
                            <NumberField label="Up to so many minutes earlier or later each day" field={`${field}.jitter`} value={slot.jitter} onChange={(jitter) => setSlot(i, optionalKey(slot, "jitter", jitter))} />
                        </div>
                        <RefField label="Room" field={`${field}.room`} value={slot.room} options={refs.rooms} names={namesOf(refs, "rooms")} open="room" onChange={(room) => setSlot(i, { ...optionalKey(optionalKey(slot, "door", undefined), "errand", undefined), room })} />
                        <Field label="Comes and goes by" field={`${field}.door`} hint="A door of the room; none: the room's first door.">
                            <RefSelect label="Door" value={slot.door} options={refs.roomDoors?.[slot.room] ?? []} allowNone="(the room's first door)" onChange={(door) => setSlot(i, optionalKey(slot, "door", door))} />
                        </Field>
                        <Field label="Errand" field={`${field}.errand`} hint="A hotspot of the room with a patrol: the character walks its rounds there.">
                            <RefSelect label="Errand" value={slot.errand} options={refs.roomErrands?.[slot.room] ?? []} names={namesOf(refs, "hotspots")} allowNone="(stands by the door)" onChange={(errand) => setSlot(i, optionalKey(slot, "errand", errand))} />
                        </Field>
                        <Field label="Only while all of these hold" field={`${field}.when`}>
                            <ConditionList value={slot.when ?? []} refs={refs} field={`${field}.when`} onChange={(when) => setSlot(i, optionalKey(slot, "when", when.length > 0 ? when : undefined))} />
                        </Field>
                        <RemoveRow label={`Remove slot ${i + 1}`} onClick={() => onChange({ ...value, slots: removeAt(slots, i) })} />
                    </Group>
                );
            })}
            <AddRow
                label="Add a slot"
                onClick={() => {
                    const last = slots[slots.length - 1];
                    const from = last && last.to !== "24:00" ? last.to : "09:00";
                    const end = Math.min(24 * 60, townMinutes(from) + 60);
                    const to = `${String(Math.floor(end / 60)).padStart(2, "0")}:${String(end % 60).padStart(2, "0")}`;
                    onChange({ ...value, slots: [...slots, { from, to, room: last?.room ?? refs.rooms[0] ?? "" }] });
                }}
            />
        </>
    );
}

type Plays = NonNullable<Character["plays"]>;

/** What a character plays in the band, how well, and what each raises while they play it. */
function PlaysList({ value, refs, onChange }: { value: Plays; refs: GameRefs; onChange: (plays: Plays) => void }) {
    const input = "h-7 w-16 rounded-md border border-border bg-surface-raised px-2 text-xs text-text-primary";
    const free = refs.instruments.filter((id) => !value.some((p) => p.instrument === id));
    return (
        <div className="flex flex-col gap-2">
            {value.map((play, i) => {
                const label = `Plays ${i + 1}`;
                const set = (p: Plays[number]) => onChange(replaceAt(value, i, p));
                const raises = play.raises ?? [];
                const setRaises = (r: typeof raises) => set(optional(play, "raises", r, (l) => l.length === 0));
                return (
                    <div key={i} className="flex flex-col gap-1 rounded-md border border-border p-2">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
                            <RefSelect label={`${label}: instrument`} value={play.instrument} options={refs.instruments} names={namesOf(refs, "instruments")} open="instrument" onChange={(instrument) => set({ ...play, instrument: instrument ?? "" })} />
                            <SkillSelect label={`${label}: skill`} value={play.skill} onChange={(skill) => set({ ...play, skill: skill ?? 1 })} />
                            <span className="ml-auto"><RemoveRow label={`Remove ${label.toLowerCase()}`} onClick={() => onChange(removeAt(value, i))} /></span>
                        </div>
                        {raises.map((raise, j) => (
                            <div key={j} className="flex flex-wrap items-center gap-2 pl-4 text-xs text-text-muted">
                                raises
                                <RefSelect label={`${label}: raises ${j + 1} stat`} value={raise.stat} options={refs.stats} names={namesOf(refs, "stats")} open="stat" onChange={(stat) => setRaises(replaceAt(raises, j, { ...raise, stat: stat ?? "" }))} />
                                by
                                <input aria-label={`${label}: raises ${j + 1} by`} type="number" className={input} value={raise.by} onChange={(e) => setRaises(replaceAt(raises, j, { ...raise, by: Number(e.target.value) }))} />
                                <RemoveRow label={`Remove ${label.toLowerCase()} raise ${j + 1}`} onClick={() => setRaises(removeAt(raises, j))} />
                            </div>
                        ))}
                        <span className="pl-4"><AddRow label="Add a stat it raises" onClick={() => setRaises([...raises, { stat: refs.stats[0] ?? "", by: 1 }])} /></span>
                    </div>
                );
            })}
            <AddRow label="Add an instrument" onClick={() => onChange([...value, { instrument: free[0] ?? refs.instruments[0] ?? "", skill: 3 }])} />
        </div>
    );
}

function PropForm({ value, models, onChange }: FormProps<Prop>) {
    return (
        <>
            <TextField label="Name" field="name" value={value.name} onChange={(name) => onChange({ ...value, name })} />
            <RefField label="Model" field="model" value={value.model} options={modelIds(models, "object")} open="model" onChange={(model) => onChange({ ...value, model })} />
        </>
    );
}

function ModelForm({ value, onChange }: FormProps<Model>) {
    const images = value.artSpec.referenceImages;
    return (
        <>
            <div className="flex flex-wrap gap-3">
                <SelectField label="Kind" value={value.kind} options={["scene", "character", "object"] as const} onChange={(kind) => onChange({ ...value, kind })} />
                <SelectField label="Status" value={value.status} options={["placeholder", "in progress", "final"] as const} onChange={(status) => onChange({ ...value, status })} />
                <NumberField label="Height (m)" value={value.height} onChange={(height) => onChange(optional(value, "height", height))} />
            </div>
            <TextField label="File" field="file" value={value.file} onChange={(file) => onChange({ ...value, file })} hint="Its path under the engine's frontend/public/. Annie never holds the file." />
            <Group label="Art spec">
                <Field label="Prompt"><Textarea rows={3} value={value.artSpec.prompt} onChange={(e) => onChange({ ...value, artSpec: { ...value.artSpec, prompt: e.target.value } })} /></Field>
                <Field label="Notes"><Textarea rows={2} value={value.artSpec.notes} onChange={(e) => onChange({ ...value, artSpec: { ...value.artSpec, notes: e.target.value } })} /></Field>
                <Field label="Reference images" hint="One per line.">
                    <Textarea
                        rows={2}
                        value={images.join("\n")}
                        onChange={(e) => onChange({ ...value, artSpec: { ...value.artSpec, referenceImages: e.target.value.split("\n").filter((l, i, all) => l !== "" || i === all.length - 1) } })}
                    />
                </Field>
            </Group>
        </>
    );
}

/** A model's renders from the game, with notes pinned on them (the snapshot panel rooms use too). */
function ModelRenders({ projectId, storyObjectId }: { projectId: string; storyObjectId: string | null }) {
    return (
        <Group label="Renders and notes">
            {storyObjectId ? (
                <LocationSnapshots storyObjectId={storyObjectId} projectId={projectId} />
            ) : (
                <p className="text-sm text-text-muted">No renders yet: the game posts one of each model after it deploys.</p>
            )}
        </Group>
    );
}

/** When weeks start or stop: in an act, or while a flag holds. */
function WeekGateFields({ label, field, value, refs, none, onChange }: { label: string; field: string; value: WeekGate | undefined; refs: GameRefs; none?: string; onChange: (value: WeekGate | undefined) => void }) {
    const gate = value === undefined ? "" : "act" in value ? "act" : "flag";
    const [firstAct] = refs.acts;
    const [firstFlag] = refs.flags;
    const pick = (kind: string) => {
        if (kind === "act" && firstAct) onChange({ act: firstAct });
        else if (kind === "flag" && firstFlag) onChange({ flag: firstFlag });
        else if (kind === "") onChange(undefined);
    };
    return (
        <Group label={label} field={field}>
            <div className="flex flex-wrap items-center gap-2">
                <select
                    aria-label={`${label}: act or flag`}
                    className="h-8 rounded-md border border-border bg-surface-raised px-2 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
                    value={gate}
                    onChange={(e) => pick(e.target.value)}
                >
                    {none !== undefined && <option value="">{none}</option>}
                    <option value="act" disabled={!firstAct}>{firstAct ? "in act" : "in act (no acts yet)"}</option>
                    <option value="flag" disabled={!firstFlag}>{firstFlag ? "while flag is set" : "while flag is set (no flags yet)"}</option>
                </select>
                {value !== undefined && ("act" in value ? (
                    <RefSelect label={`${label}: act`} value={value.act} options={refs.acts} names={namesOf(refs, "acts")} onChange={(act) => act && onChange({ act })} />
                ) : (
                    <RefSelect label={`${label}: flag`} value={value.flag} options={refs.flags} onChange={(flag) => flag && onChange({ flag })} />
                ))}
            </div>
        </Group>
    );
}

/** Each pool of news lines, and the names filled in for it (Punland `buildCannedNews`; `{band}` as the results are shown). */
const NEWS_POOLS: Record<keyof DirectorNewsTemplates, { label: string; hint: string }> = {
    quiet: { label: "Nothing happened", hint: "{band} is filled in." },
    leave: { label: "A member leaves", hint: "{character} and {band} are filled in." },
    poach: { label: "The rival takes a member", hint: "{character} and {band} are filled in." },
    join: { label: "A musician joins", hint: "{character}, {instrument} and {band} are filled in." },
    swingUp: { label: "A score goes up", hint: "{score} and {band} are filled in." },
    swingDown: { label: "A score goes down", hint: "{score} and {band} are filled in." },
};
const NEWS_KINDS = Object.keys(NEWS_POOLS) as (keyof DirectorNewsTemplates)[];

/** What the week director may do as a week closes, and what it says without the AI. */
function DirectorFields({ value, onChange }: { value: WeekDirectorConfig; onChange: (value: WeekDirectorConfig) => void }) {
    const news = value.news ?? {};
    return (
        <Group label="Week director" field="director">
            <p className="text-[11px] text-text-muted">What may happen in the band and the charts as a week closes. Left empty, a score swings by at most 15, one member may leave, and the band keeps at least 1.</p>
            <div className="flex flex-wrap gap-3">
                <NumberField label="Max score swing per week" field="director.maxSwing" value={value.maxSwing} onChange={(n) => onChange(optional(value, "maxSwing", n))} />
                <NumberField label="Max departures per week" field="director.maxLeaves" value={value.maxLeaves} onChange={(n) => onChange(optional(value, "maxLeaves", n))} />
                <NumberField label="Minimum band" field="director.minBand" value={value.minBand} onChange={(n) => onChange(optional(value, "minBand", n))} />
            </div>
            <Group label="News without the AI" field="director.news">
                <p className="text-[11px] text-text-muted">One line of news per line, in words and never as numbers. {"{band}"} is the band’s name, or “the band” while it has none.</p>
                {NEWS_KINDS.map((kind) => (
                    <LinesField
                        key={kind}
                        label={NEWS_POOLS[kind].label}
                        hint={NEWS_POOLS[kind].hint}
                        field={`director.news.${kind}`}
                        value={news[kind] ?? []}
                        onChange={(lines) => onChange(optional(value, "news", optional(news, kind, lines, (l) => l.length === 0), (n) => Object.keys(n).length === 0))}
                    />
                ))}
            </Group>
        </Group>
    );
}

function WeeksForm({ value, refs, onChange }: FormProps<Weeks>) {
    const day = value.day;
    const setDay = (next: Weeks["day"]) => {
        const cleaned = next && Object.keys(next).length > 0 ? next : undefined;
        onChange(optional(value, "day", cleaned));
    };
    const updateDay = <K extends keyof NonNullable<Weeks["day"]>>(key: K, v: NonNullable<Weeks["day"]>[K] | undefined) => {
        const current = { ...(day ?? {}) };
        if (v === undefined) delete current[key];
        else current[key] = v;
        setDay(current);
    };
    return (
        <>
            <NumberField label={value.unit === "days" ? "Days per week" : "Actions per week"} field="actions" value={value.actions} onChange={(actions) => onChange({ ...value, actions: actions ?? 1 })} />
            <Field label="Week unit" field="unit" hint='Count a week in story steps (default) or in days ended by endDay effects (schema 1.51).'>
                <select
                    aria-label="Week unit"
                    className="h-8 rounded-md border border-border bg-surface-raised px-2 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
                    value={value.unit ?? ""}
                    onChange={(e) => onChange(optional(value, "unit", (e.target.value || undefined) as Weeks["unit"]))}
                >
                    <option value="">steps (default)</option>
                    <option value="steps">steps</option>
                    <option value="days">days</option>
                </select>
            </Field>
            <WeekGateFields label="Weeks run from" field="from" value={value.from} refs={refs} onChange={(from) => from && onChange({ ...value, from })} />
            <WeekGateFields label="Weeks stop" field="until" value={value.until} refs={refs} none="never" onChange={(until) => onChange(optional(value, "until", until))} />
            <Group label="Show hotspot" field="show">
                <RefField label="Room" field="show.room" value={value.show.room} options={refs.rooms} names={namesOf(refs, "rooms")} open="room" onChange={(room) => onChange({ ...value, show: { ...value.show, room } })} />
                <TextField label="Hotspot id" field="show.hotspot" value={value.show.hotspot} onChange={(hotspot) => onChange({ ...value, show: { ...value.show, hotspot } })} />
            </Group>
            <TextField label="Show due nudge" field="nudge" value={value.nudge ?? ""} onChange={(nudge) => onChange(optional(value, "nudge", nudge, (t) => t.trim() === ""))} />
            <Group label="On week close" field="onClose">
                <ReactionList value={value.onClose ?? []} refs={refs} label="Reaction" field="onClose" onChange={(onClose) => onChange(optional(value, "onClose", onClose, (l) => l.length === 0))} />
            </Group>
            <DirectorFields value={value.director ?? {}} onChange={(director) => onChange(optional(value, "director", director, (d) => Object.keys(d).length === 0))} />
            <Group label="Day-end & sleep" field="day">
                <TextField label="End of day line" field="day.endLine" value={day?.endLine ?? ""} onChange={(endLine) => updateDay("endLine", endLine.trim() === "" ? undefined : endLine)} />
                <Field label="Sleep room" field="day.sleep.room" hint="Where the protagonist wakes up after sleeping; left out, stays in the current room.">
                    <RefSelect
                        label="Sleep room"
                        value={day?.sleep?.room}
                        options={refs.rooms}
                        names={namesOf(refs, "rooms")}
                        allowNone="(stay in room)"
                        open="room"
                        onChange={(room) => updateDay("sleep", room === undefined ? undefined : { room })}
                    />
                </Field>
                {day?.sleep && (
                    <PointInputs
                        label="Wake up at"
                        value={day.sleep.at}
                        checkboxText="at a point (the room's start when left out)"
                        units={refs.roomUnits?.[day.sleep.room]}
                        onChange={(at) => updateDay("sleep", at === undefined ? { room: day.sleep!.room } : { room: day.sleep!.room, at })}
                    />
                )}
                <TextField label="Morning line" field="day.morningLine" value={day?.morningLine ?? ""} onChange={(morningLine) => updateDay("morningLine", morningLine.trim() === "" ? undefined : morningLine)} />
                <NumberField label="Sleep fade (ms)" field="day.fadeMs" value={day?.fadeMs} onChange={(fadeMs) => updateDay("fadeMs", fadeMs)} />
                <Group label="On day end" field="day.onEnd">
                    <ReactionList value={day?.onEnd ?? []} refs={refs} label="End reaction" field="day.onEnd" onChange={(onEnd) => updateDay("onEnd", onEnd.length === 0 ? undefined : onEnd)} />
                </Group>
                <Group label="On morning" field="day.onMorning">
                    <ReactionList value={day?.onMorning ?? []} refs={refs} label="Morning reaction" field="day.onMorning" onChange={(onMorning) => updateDay("onMorning", onMorning.length === 0 ? undefined : onMorning)} />
                </Group>
                <Group label="First sleep (startDay)" field="day.startWith">
                    <ReactionList value={day?.startWith ?? []} refs={refs} label="Start reaction" field="day.startWith" onChange={(startWith) => updateDay("startWith", startWith.length === 0 ? undefined : startWith)} />
                </Group>
            </Group>
        </>
    );
}

function KindForm({ kind, ...props }: { kind: EditableKind } & FormProps<AnyObject>) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- each form narrows the object to its kind
    const p = props as unknown as FormProps<any>;
    switch (kind) {
        case "game": return <GameForm {...p} />;
        case "item": return <ItemForm {...p} />;
        case "flag": return <FlagForm {...p} />;
        case "stat": return <StatForm {...p} />;
        case "act": return <ActForm {...p} />;
        case "world": return <WorldForm {...p} />;
        case "character": return <CharacterForm {...p} />;
        case "question": return <QuestionForm {...p} />;
        case "knowledge": return <KnowledgeForm {...p} />;
        case "ranking": return <RankingForm {...p} />;
        case "watch": return <WatchForm {...p} />;
        case "instrument": return <InstrumentForm {...p} />;
        case "weeks": return <WeeksForm {...p} />;
        case "routine": return <RoutineForm {...p} />;
        case "preset": return <PresetForm {...p} />;
        case "object": return <PropForm {...p} />;
        case "model": return <ModelForm {...p} />;
    }
}

// ─── The editor ──────────────────────────────────────────────────────────────

/**
 * Plays a new game in an act, in a room the author picks: the game's start room is where a new
 * game begins, so its opening cutscene would play there, as at the start of the game. The pick is
 * remembered per act in this browser.
 */
function ActPlay({ projectId, act, prepare }: { projectId: string; act: Act; prepare: (act: string, room: string | undefined) => ReturnType<PreparePlay> }) {
    return (
        <PlayInGameButton
            projectId={projectId}
            label="Play from this act"
            prepare={() => prepare(act.id, act.start?.room)}
            hint="Opens a new game in this act, where it starts, as saved, with its starting conditions."
        />
    );
}

type SaveState = { state: "saved" } | { state: "unsaved" } | { state: "saving" } | { state: "failed"; reason: string };

interface DeleteUse { kind: string; id: string; field: string }

const keyOf = (kind: EditableKind, id: string) => `${kind}/${id}`;
const objectUrl = (projectId: string, kind: string, id: string) => `/api/projects/${projectId}/game/objects/${kind}/${encodeURIComponent(id)}`;

/**
 * `initialKind` and `initialId` are the page's address (`editorHref`): the editor opens on that
 * object, follows the address when it changes, and keeps it showing what is selected.
 */
export function GameObjectsEditor({ projectId, initialKind = "item", initialId = null, initialField = null, actFilter }: {
    projectId: string;
    initialKind?: EditableKind;
    initialId?: string | null;
    /** A lint finding's field in the object opened (issue 1822): shown once the object is. */
    initialField?: string | null;
    actFilter?: ActFilter;
}) {
    const [objects, setObjects] = useState<Objects | null>(null);
    // Model id → the story object the game's renders of it, and the notes on them, are kept on.
    const [modelObjects, setModelObjects] = useState<Map<string, string>>(new Map());
    const [loadError, setLoadError] = useState<string | null>(null);
    const [kind, setKind] = useState<EditableKind>(initialKind);
    const [selectedId, setSelectedId] = useState<string | null>(initialId);
    const [address, setAddress] = useState({ kind: initialKind, id: initialId });
    if (address.kind !== initialKind || address.id !== initialId) {
        setAddress({ kind: initialKind, id: initialId });
        setKind(initialKind);
        setSelectedId(initialId);
    }
    const [save, setSave] = useState<SaveState>({ state: "saved" });
    const [newId, setNewId] = useState("");
    const [createError, setCreateError] = useState<string | null>(null);
    const [blocked, setBlocked] = useState<{ kind: EditableKind; id: string; usedBy: DeleteUse[] } | null>(null);
    const [deleteError, setDeleteError] = useState<string | null>(null);
    const [duplicateError, setDuplicateError] = useState<string | null>(null);
    // Kept: the page's address drops the field once the editor shows its own.
    const [linkedField, setLinkedField] = useState(initialField);
    if (initialField && initialField !== linkedField) setLinkedField(initialField);
    // Objects edited since their last save, by kind/id; a timer flushes them.
    const pending = useRef(new Map<string, { kind: EditableKind; object: AnyObject }>());
    // The version of each object as last loaded or saved, by kind/id: sent with a save, so one made
    // from an older copy than the stored one is refused instead of overwriting it.
    const bases = useRef(new Map<string, string>());
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    // Bumped to load the game again, after a rename changed objects across it.
    const [loads, setLoads] = useState(0);

    useEffect(() => {
        let live = true;
        Promise.all(
            [...KINDS, ...READ_ONLY_KINDS].map(async (k) => {
                const res = await fetch(`/api/projects/${projectId}/game/objects?kind=${k}`);
                if (!res.ok) throw new Error(await errorMessage(res, "Could not load the game's objects"));
                const list = ((await res.json()) as { objects: AnyObject[] }).objects;
                if (k === "model") {
                    const linked = list.flatMap((o) => (typeof o.storyObjectId === "string" ? [[o.id, o.storyObjectId] as const] : []));
                    setModelObjects(new Map(linked));
                }
                return [k, isEditableKind(k) ? list.map((o) => withoutDerived(k, o)) : list] as const;
            }),
        ).then(
            (lists) => {
                if (!live) return;
                for (const [k, list] of lists) for (const o of list) bases.current.set(`${k}/${o.id}`, objectVersion(k, o));
                setObjects({ ...EMPTY_OBJECTS, ...Object.fromEntries(lists) });
            },
            (error: Error) => {
                if (live) setLoadError(error.message);
            },
        );
        return () => {
            live = false;
        };
    }, [projectId, loads]);

    const flush = useCallback(async () => {
        timer.current = null;
        const batch = [...pending.current.values()];
        pending.current.clear();
        if (batch.length === 0) return;
        setSave({ state: "saving" });
        for (const { kind: k, object } of batch) {
            const key = keyOf(k, object.id);
            const base = bases.current.get(key);
            const res = await fetch(objectUrl(projectId, k, object.id), {
                method: "PUT",
                headers: { "Content-Type": "application/json", ...(base ? { "If-Match": `"${base}"` } : {}) },
                body: JSON.stringify(object),
                keepalive: JSON.stringify(object).length < 60_000,
            }).catch(() => null);
            if (res?.status === 409) {
                // Changed elsewhere since it was loaded: show the stored one, and drop this edit.
                const body = (await res.json().catch(() => null)) as { error?: string; object?: AnyObject } | null;
                const latest = body?.object;
                if (latest) {
                    const shown = withoutDerived(k, latest);
                    bases.current.set(key, objectVersion(k, shown));
                    pending.current.delete(key);
                    setObjects((all) => (all ? { ...all, [k]: all[k].map((o) => (o.id === shown.id ? shown : o)) } : all));
                }
                setSave({ state: "failed", reason: `${body?.error ?? "It was changed elsewhere"}. The latest version is shown now: make your change again.` });
                return;
            }
            if (res?.ok) {
                const saved = (await savedObject(res)) as AnyObject | undefined;
                if (saved) bases.current.set(key, objectVersion(k, saved));
            }
            if (!res?.ok) {
                const reason = res ? await errorMessage(res, `the server answered ${res.status}`) : "could not reach the server";
                // Kept, so the next edit or flush sends it again.
                if (!pending.current.has(keyOf(k, object.id))) pending.current.set(keyOf(k, object.id), { kind: k, object });
                setSave({ state: "failed", reason: `${KIND_LABELS[k].replace(/s$/, "")} "${object.id}" was not saved: ${reason}` });
                return;
            }
        }
        setSave(pending.current.size ? { state: "unsaved" } : { state: "saved" });
    }, [projectId]);

    useEffect(() => () => {
        if (timer.current) clearTimeout(timer.current);
        void flush();
    }, [flush]);

    /** A new game in act `act`, in `room` or the game's start room, once every pending edit is saved. */
    const playFromAct = async (act: string, room: string | undefined): ReturnType<PreparePlay> => {
        if (timer.current) clearTimeout(timer.current);
        await flush();
        if (pending.current.size) return { problem: "the game is not saved yet" };
        // The engine starts the act where the act says (Punland #478), else in the game's start room.
        if (!room && !(objects?.game[0] as GameSettings | undefined)?.start.room) return { problem: "the game has no start room" };
        return { start: { act } };
    };

    const edit = (k: EditableKind, object: AnyObject) => {
        setObjects((all) => (all ? { ...all, [k]: all[k].map((o) => (o.id === object.id ? object : o)) } : all));
        pending.current.set(keyOf(k, object.id), { kind: k, object });
        setSave((s) => (s.state === "failed" ? s : { state: "unsaved" }));
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => void flush(), AUTOSAVE_MS);
    };

    useEffect(() => {
        showAddress(editorHref(projectId, isSingletonKind(kind) ? { kind } : { kind, id: selectedId ?? undefined }));
    }, [projectId, kind, selectedId]);

    const refs = useMemo(() => (objects ? refsFrom(objects as never) : refsFrom({})), [objects]);
    const models = (objects?.model ?? []) as unknown as Model[];
    // What names the selected object is worked out from the game as loaded and edited here.
    const game = useMemo(() => gameEntriesOf(objects ?? {}), [objects]);
    // The act picked lists what is filed under it, and keeps the object open (game-act-filter).
    const shown = (k: EditableKind, o: AnyObject) => !actFilter || !isTaggableKind(k) || o.id === selectedId || actFilter.shows(k, o.id);
    const listOf = (k: EditableKind) => (objects?.[k] ?? []).filter((o) => shown(k, o));
    const list = listOf(kind);
    const selected = isSingletonKind(kind) ? list[0] : list.find((o) => o.id === selectedId) ?? null;
    useFieldFocus(linkedField, selected !== null && selected !== undefined && kind === initialKind && (isSingletonKind(kind) || selected.id === initialId));
    const usedByTarget = useMemo(() => (selected && !isSingletonKind(kind) ? ({ kind, object: selected } as unknown as GameObjectEntry) : null), [kind, selected]);

    const chooseKind = (k: EditableKind) => {
        setKind(k);
        setSelectedId(null);
        setNewId("");
        setCreateError(null);
        setBlocked(null);
        setDeleteError(null);
        setDuplicateError(null);
    };

    /** Saves a copy of an object under a fresh id (`<id>-copy`…), and opens it. */
    const duplicate = async (k: EditableKind, original: AnyObject) => {
        if (!objects) return;
        setDuplicateError(null);
        const copy = duplicateObject(k, original, objects[k], objects.act as unknown as Act[]);
        const res = await fetch(objectUrl(projectId, k, copy.id), {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(copy),
        }).catch(() => null);
        if (!res?.ok) return setDuplicateError(res ? await errorMessage(res, "Could not duplicate it") : "Could not reach the server");
        const saved = (await savedObject(res)) as AnyObject | undefined;
        bases.current.set(keyOf(k, copy.id), saved ? objectVersion(k, saved) : objectVersion(k, copy));
        setObjects((all) => (all ? { ...all, [k]: [...all[k], copy] } : all));
        // Filed under the original's acts, as the rest of it is copied.
        const tags = actFilter && isTaggableKind(k) ? actFilter.tagsOf(k, original.id) : [];
        if (tags.length) void actFilter?.setTags(k, copy.id, tags);
        setSelectedId(copy.id);
        setBlocked(null);
        setDeleteError(null);
    };

    const create = async (id: string) => {
        if (!objects) return;
        const problem = isSingletonKind(kind) ? null : idProblem(id) ?? (list.some((o) => o.id === id) ? `There is already a ${kind} "${id}"` : null);
        if (problem) return setCreateError(problem);
        const object = newObject(kind, id, objects);
        const res = await fetch(objectUrl(projectId, kind, object.id), {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(object),
        }).catch(() => null);
        if (!res?.ok) return setCreateError(res ? await errorMessage(res, "Could not create it") : "Could not reach the server");
        bases.current.set(keyOf(kind, object.id), objectVersion(kind, object));
        setObjects((all) => (all ? { ...all, [kind]: [...all[kind], object] } : all));
        setSelectedId(object.id);
        setNewId("");
        setCreateError(null);
    };

    /** Renames an object's id across the game, once every edit is saved; answers why not, or null. */
    const rename = async (k: EditableKind, id: string, newId: string): Promise<string | null> => {
        if (timer.current) clearTimeout(timer.current);
        await flush();
        if (pending.current.size) return "Save the edits first: they are not saved yet";
        const base = bases.current.get(keyOf(k, id));
        const res = await fetch(`${objectUrl(projectId, k, id)}/rename`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-csrf-protection": "1", ...(base ? { "If-Match": `"${base}"` } : {}) },
            body: JSON.stringify({ id: newId }),
        }).catch(() => null);
        if (!res?.ok) return res ? await errorMessage(res, "Could not rename it") : "Could not reach the server";
        setSelectedId(newId);
        setLoads((n) => n + 1);
        actFilter?.reload?.();
        return null;
    };

    const remove = async (k: EditableKind, id: string, confirm: boolean) => {
        setDeleteError(null);
        const res = await fetch(`${objectUrl(projectId, k, id)}${confirm ? "?confirm=true" : ""}`, { method: "DELETE" }).catch(() => null);
        if (!res?.ok) return setDeleteError(res ? await errorMessage(res, "Could not delete it") : "Could not reach the server");
        const body = (await res.json()) as { deleted: boolean; usedBy: DeleteUse[] };
        if (!body.deleted) return setBlocked({ kind: k, id, usedBy: body.usedBy });
        pending.current.delete(keyOf(k, id));
        bases.current.delete(keyOf(k, id));
        setBlocked(null);
        setObjects((all) => (all ? { ...all, [k]: all[k].filter((o) => o.id !== id) } : all));
        setSelectedId(null);
    };

    if (loadError) return <p className="p-4 text-sm text-danger">{loadError}</p>;
    if (!objects) {
        return (
            <div className="flex justify-center p-6 text-text-muted">
                <div className="h-6 w-6 border-2 border-accent border-t-transparent rounded-full animate-spin" />
            </div>
        );
    }

    return (
        <div className="flex flex-col md:flex-row h-full min-h-0" data-testid="game-objects-editor">
            <nav aria-label="Game object kinds" className="md:w-60 flex-shrink-0 border-b md:border-b-0 md:border-r border-border bg-surface-raised md:overflow-y-auto">
                <div className="md:hidden p-3">
                    <label className="block text-xs font-medium text-text-muted mb-1" htmlFor="game-kind">Kind</label>
                    <select
                        id="game-kind"
                        value={kind}
                        onChange={(e) => chooseKind(e.target.value as EditableKind)}
                        className="h-9 w-full rounded-md border border-border bg-surface px-2 text-sm"
                    >
                        {KINDS.map((k) => <option key={k} value={k}>{`${KIND_LABELS[k]} (${isSingletonKind(k) ? (objects[k].length ? "set" : "not set") : listOf(k).length})`}</option>)}
                    </select>
                </div>
                <ul className="hidden md:block p-2 space-y-0.5">
                    {KINDS.map((k) => (
                        <li key={k}>
                            <button
                                type="button"
                                onClick={() => chooseKind(k)}
                                aria-current={k === kind ? "page" : undefined}
                                className={cn(
                                    "flex w-full items-center justify-between rounded-md px-3 py-1.5 text-sm",
                                    k === kind ? "bg-accent/10 text-accent font-medium" : "text-text-secondary hover:bg-surface-sunken",
                                )}
                            >
                                {KIND_LABELS[k]}
                                <span className="text-xs tabular-nums text-text-muted">{isSingletonKind(k) ? (objects[k].length ? "" : "not set") : listOf(k).length}</span>
                            </button>
                        </li>
                    ))}
                </ul>
            </nav>

            <div className="flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden">
                <div className="max-w-4xl p-4 space-y-4">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div>
                            <h2 className="text-base font-medium">{KIND_LABELS[kind]}</h2>
                            <p className="text-xs text-text-muted">{KIND_HINTS[kind]}</p>
                        </div>
                        <SaveIndicator save={save} />
                    </div>
                    {save.state === "failed" && <p role="alert" className="rounded-md border border-danger/40 bg-danger/5 px-3 py-2 text-sm text-danger">{save.reason}</p>}
                    {kind === "knowledge" && (
                        <KnowledgeMatrix
                            characters={objects.character as unknown as Character[]}
                            knowledge={objects.knowledge as unknown as Knowledge[]}
                            onChange={(c) => edit("character", c as unknown as AnyObject)}
                        />
                    )}

                    {!isSingletonKind(kind) && (
                        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[14rem_minmax(0,1fr)]">
                            <div className="min-w-0 space-y-2">
                                {list.length === 0 && <p className="text-sm text-text-muted">{objects[kind].length === 0 ? "None yet." : "None in this act."}</p>}
                                <ul aria-label={KIND_LABELS[kind]} className="flex gap-1 overflow-x-auto lg:block lg:space-y-0.5 lg:overflow-visible pb-1">
                                    {list.map((o) => (
                                        <li key={o.id} className="flex-shrink-0">
                                            <button
                                                type="button"
                                                onClick={() => { setSelectedId(o.id); setBlocked(null); setDeleteError(null); setDuplicateError(null); }}
                                                aria-current={o.id === selectedId ? "true" : undefined}
                                                className={cn(
                                                    "w-full rounded-md border px-3 py-1.5 text-left text-sm whitespace-nowrap lg:whitespace-normal",
                                                    o.id === selectedId ? "border-accent bg-accent/10 text-accent" : "border-transparent hover:bg-surface-sunken",
                                                )}
                                            >
                                                <span className="block font-medium">{objectLabel(kind, o)}</span>
                                                {objectLabel(kind, o) !== o.id && <span className="block text-[11px] text-text-muted">{o.id}</span>}
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                                <form
                                    className="flex items-start gap-1"
                                    onSubmit={(e) => { e.preventDefault(); void create(newId.trim()); }}
                                >
                                    <div className="flex-1">
                                        <Input
                                            aria-label={`New ${kind} id`}
                                            placeholder={`New ${KIND_LABELS[kind].toLowerCase().replace(/s$/, "")} id`}
                                            className="h-8"
                                            value={newId}
                                            onChange={(e) => { setNewId(e.target.value); setCreateError(null); }}
                                        />
                                        {createError && <p className="mt-1 text-xs text-danger">{createError}</p>}
                                    </div>
                                    <Button type="submit" size="sm" className="h-8" disabled={newId.trim() === ""} aria-label={`Add ${kind}`}>
                                        <Plus className="h-4 w-4" />
                                    </Button>
                                </form>
                            </div>
                            <div className="min-w-0">
                                {selected ? (
                                    <>
                                    {actFilter && isTaggableKind(kind) && <ActTagsEditor filter={actFilter} kind={kind} id={selected.id} className="mb-2" />}
                                    {kind === "character" && <CharacterOverview character={selected as unknown as Character} objects={objects} />}
                                    <ObjectPanel
                                        kind={kind}
                                        object={selected}
                                        refs={refs}
                                        models={models}
                                        onChange={(o) => edit(kind, o)}
                                        onRename={(newId) => rename(kind, selected.id, newId)}
                                        onDelete={() => void remove(kind, selected.id, false)}
                                        onDuplicate={() => void duplicate(kind, selected)}
                                        duplicateError={duplicateError}
                                        blocked={blocked?.kind === kind && blocked.id === selected.id ? blocked.usedBy : null}
                                        onDeleteAnyway={() => void remove(kind, selected.id, true)}
                                        deleteError={deleteError}
                                        usedBy={usedByTarget && <UsedBy target={usedByTarget} game={game} />}
                                        top={kind === "act" ? <ActPlay key={selected.id} projectId={projectId} act={selected as Act} prepare={playFromAct} /> : undefined}
                                        extra={kind === "model" ? <ModelRenders projectId={projectId} storyObjectId={modelObjects.get(selected.id) ?? null} /> : undefined}
                                    />
                                    </>
                                ) : (
                                    list.length > 0 && <p className="text-sm text-text-muted">Pick one to edit it.</p>
                                )}
                            </div>
                        </div>
                    )}

                    {isSingletonKind(kind) && (
                        selected ? (
                            <div className="space-y-3 max-w-2xl">
                                <KindForm kind={kind} value={selected} refs={refs} models={models} onChange={(o) => edit(kind, o)} />
                            </div>
                        ) : (
                            <div className="space-y-2">
                                <p className="text-sm text-text-muted">{kind === "game" ? "This game has no settings yet." : "This game has no weeks config yet."}</p>
                                <Button size="sm" onClick={() => void create(kind)}>{kind === "game" ? "Set up the game" : "Set up weeks"}</Button>
                                {createError && <p className="text-xs text-danger">{createError}</p>}
                            </div>
                        )
                    )}
                </div>
            </div>
        </div>
    );
}

function SaveIndicator({ save }: { save: SaveState }) {
    const label = { saved: "Saved", unsaved: "Unsaved changes", saving: "Saving…", failed: "Not saved" }[save.state];
    return (
        <span role="status" className={cn("text-xs", save.state === "failed" ? "text-danger" : "text-text-muted")}>
            {label}
        </span>
    );
}

function ObjectPanel({ kind, object, refs, models, onChange, onRename, onDelete, onDuplicate, duplicateError, blocked, onDeleteAnyway, deleteError, usedBy, top, extra }: {
    /** Shown above the form, under the object's id: an act's "Play from this act". */
    top?: ReactNode;
    /** Shown below the form: what names the object. */
    usedBy?: ReactNode;
    /** Shown below the form: a model's renders and the notes on them. */
    extra?: ReactNode;
    kind: EditableKind;
    object: AnyObject;
    refs: GameRefs;
    models: Model[];
    onChange: (o: AnyObject) => void;
    onRename: (newId: string) => Promise<string | null>;
    onDelete: () => void;
    onDuplicate: () => void;
    duplicateError: string | null;
    blocked: DeleteUse[] | null;
    onDeleteAnyway: () => void;
    deleteError: string | null;
}) {
    return (
        <section aria-label={`${kind} ${object.id}`} className="space-y-3" data-testid="game-object-panel">
            <div className="flex flex-wrap items-center gap-2">
                <span className="tag-pill text-accent">{KIND_LABELS[kind].replace(/s$/, "")}</span>
                <RenameId key={object.id} id={object.id} noun={kind} onRename={onRename} />
                {/* Only the icon on a phone, so the id keeps its line. */}
                <Button variant="ghost" size="sm" className="ml-auto h-7" aria-label="Duplicate" title="Duplicate" onClick={onDuplicate}>
                    <Copy className="h-4 w-4 sm:mr-1" /><span className="hidden sm:inline">Duplicate</span>
                </Button>
                <Button variant="ghost" size="sm" className="h-7 text-danger hover:text-danger-hover hover:bg-danger/10" onClick={onDelete}>
                    <Trash2 className="h-4 w-4 mr-1" /> Delete
                </Button>
            </div>
            {deleteError && <p role="alert" className="text-xs text-danger">{deleteError}</p>}
            {duplicateError && <p role="alert" className="text-xs text-danger">{duplicateError}</p>}
            {blocked && (
                <div role="alert" className="space-y-2 rounded-md border border-danger/40 bg-danger/5 p-3 text-sm">
                    <p className="text-danger">{`"${object.id}" is still used here:`}</p>
                    <ul className="list-disc pl-5 text-xs text-text-secondary">
                        {blocked.map((u, i) => <li key={i}>{`${u.kind} "${u.id}": ${u.field}`}</li>)}
                    </ul>
                    <Button size="sm" variant="outline" className="h-7 text-danger" onClick={onDeleteAnyway}>Delete anyway</Button>
                </div>
            )}
            {top}
            <KindForm kind={kind} value={object} refs={refs} models={models} onChange={onChange} />
            {usedBy}
            {extra}
        </section>
    );
}
