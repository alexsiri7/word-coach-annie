"use client";

import { useRef, useState, type ReactNode } from "react";
import { Copy, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { NameLink } from "@/components/game-editor/editor-link";
import { fieldProps } from "@/components/game-editor/field-focus";
import { ConditionList, EffectList, ReactionList, RefSelect, namesOf, type GameRefs } from "@/components/game-editor/rule-editor";
import { planeOf, pointIn, roomUnits } from "@/lib/game/floor";
import {
    formatPath,
    GESTURES,
    heldOf,
    idProblem,
    INTERACT_CLIPS,
    isEntityHotspot,
    isPatrolPool,
    isPatrolStop,
    isSeatedClip,
    isSeatedPose,
    PATROL_CLIPS,
    patrolPointAt,
    patrolPointsOf,
    POSES,
    ROOM_LIGHTINGS,
    SEATED_CLIPS,
    servicePointPlace,
    serviceTablePlace,
    VERBS,
    type EntityHotspot,
    type FloorPoint,
    type HeldProp,
    type Hotspot,
    type Interaction,
    type PatrolClip,
    type PatrolEntry,
    type PatrolPoint,
    type PatrolPool,
    type PatrolStop,
    type PropStateChange,
    type PutDownProp,
    type QueueConfig,
    type Room,
    type RoomProp,
    type SeatedClip,
    type Serves,
    type StopCounterpart,
} from "@/schemas/game-objects";
import type { EntityRef } from "@/lib/game/hotspot-names";
import { centroid, exitOf, replaceAt } from "./geometry";

const inputClass =
    "h-8 w-full rounded-md border border-border bg-surface-raised px-2 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50";

/** `field`, on a field or a point, is the path the linter writes for what it edits (issue 1822). */
function Field({ label, children, field }: { label: string; children: ReactNode; field?: string }) {
    return (
        <label className="block" {...fieldProps(field)}>
            <span className="block text-xs font-medium text-text-muted mb-1">{label}</span>
            {children}
        </label>
    );
}

function Section({ title, children }: { title: ReactNode; children: ReactNode }) {
    return (
        <section className="space-y-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">{title}</h3>
            {children}
        </section>
    );
}

/** A floor point's numbers: x and y in scene pixels, or x and z in metres (to the centimetre), as the point is written. */
function PointFields({ label, value, onChange, field }: { label: string; value: FloorPoint; onChange: (p: FloorPoint) => void; field?: string }) {
    const metres = "z" in value;
    const across = metres ? "x (m)" : "x";
    const deep = metres ? "z (m)" : "y";
    const step = metres ? 0.05 : 1;
    const plane = planeOf(value);
    const set = (x: number, y: number) => onChange(pointIn(metres ? "metres" : "scene", { x, y }));
    return (
        <div className="flex items-end gap-2" {...fieldProps(field)}>
            <span className="text-xs text-text-muted pb-2 w-24">{label}</span>
            <Field label={across}><Input type="number" step={step} className="h-8 w-20" aria-label={`${label} x`} value={plane.x} onChange={(e) => set(Number(e.target.value), plane.y)} /></Field>
            <Field label={deep}><Input type="number" step={step} className="h-8 w-20" aria-label={`${label} ${metres ? "z" : "y"}`} value={plane.y} onChange={(e) => set(plane.x, Number(e.target.value))} /></Field>
        </div>
    );
}

/** How a character rests, in the picker (Punland's POSES). */
const POSE_LABELS: Record<(typeof POSES)[number], string> = {
    sit: "sitting (stands at the seat's front edge)",
    play: "playing its band instrument (on stage)",
    lean: "leaning on a counter",
    eat: "seated: eating",
    drink: "seated: drinking",
    chat: "seated: chatting",
    laugh: "seated: laughing",
    strum: "performing: strum", sing: "performing: sing", drum: "performing: drum", keys: "performing: keys",
    trumpet: "performing: trumpet", bass: "performing: bass", tambourine: "performing: tambourine", bongos: "performing: bongos",
    dance: "dancing: side to side", disco: "dancing: disco, pointing up", twist: "dancing: the twist",
};

/** What a character does with a prop at a stop of its rounds. */
type Carry = "" | "hold" | "putAway" | "putDown" | "pickUp";

/** What a clip of a character's rounds is called in a picker: use, pickup, lean, seated clips, then gestures (Punland schema 1.38 / 1.56). */
const PATROL_CLIP_LABELS: Record<(typeof PATROL_CLIPS)[number], string> = {
    use: "use (tidying, arranging)",
    pickup: "pickup (picking things up)",
    lean: "lean on a counter (the whole time)",
    eat: "seated: eating",
    drink: "seated: drinking",
    chat: "seated: chatting",
    laugh: "seated: laughing",
    ...(Object.fromEntries(GESTURES.map((g) => [g, `gesture: ${g}`])) as Record<(typeof GESTURES)[number], string>),
};

/** Distinct non-empty place ids referenced anywhere in a room (for the place dropdown suggestions). */
export function knownPlacesOf(room: Room): string[] {
    const places = new Set<string>();
    const add = (p: string | undefined) => {
        if (p && p.trim()) places.add(p.trim());
    };
    room.props?.forEach((p) => add(p.at));
    room.hotspots.forEach((h) => {
        if (!isEntityHotspot(h)) return;
        add(h.target.place);
        add(h.target.seat);
        h.target.seats?.forEach(add);
        if (h.target.serves) {
            add(servicePointPlace(h.target.serves.from));
            if (h.target.serves.back) add(servicePointPlace(h.target.serves.back));
            h.target.serves.tables.forEach((t) => add(serviceTablePlace(t)));
        }
        for (const { point } of patrolPointsOf(h.target.patrol)) {
            if (!isPatrolStop(point)) continue;
            add(point.place);
            add(point.seat);
            point.seats?.forEach(add);
            add(point.putDown?.at);
            add(point.pickUp);
            add(point.propState?.at);
        }
    });
    return [...places].sort();
}

/** Distinct non-empty seat ids referenced anywhere in a room (for seat dropdown suggestions). */
export function knownSeatsOf(room: Room): string[] {
    const seats = new Set<string>();
    const add = (s: string | undefined) => {
        if (s && s.trim()) seats.add(s.trim());
    };
    room.seatGroups?.forEach((g) => g.forEach(add));
    room.hotspots.forEach((h) => {
        if (!isEntityHotspot(h)) return;
        add(h.target.seat);
        h.target.seats?.forEach(add);
        for (const { point } of patrolPointsOf(h.target.patrol)) {
            if (!isPatrolStop(point)) continue;
            add(point.seat);
            point.seats?.forEach(add);
        }
    });
    return [...seats].sort();
}

/** Splits a comma-separated list of ids into trimmed non-empty strings. */
const splitIds = (text: string): string[] =>
    text
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

/** Where the character turns at a stop: the back of the room, the camera, or a point (Punland schema 1.38). */
type StopFacing = "" | "camera" | "point";

/**
 * A point of a character's rounds or errand, kept a bare point until it has more to it: then a stop
 * (schemas 1.29, 1.38, 1.39, 1.45, 1.56, 1.59, 1.60).
 */
function withStop(
    point: PatrolPoint,
    stop: {
        clip?: PatrolClip;
        carry: Carry;
        hold?: string | HeldProp;
        putDown?: PutDownProp;
        pickUp?: string;
        propState?: PropStateChange;
        faces?: PatrolStop["faces"];
        seat?: string;
        seats?: string[];
        pauseMs?: number;
        heldState?: string;
        queue?: true | QueueConfig;
        counterpart?: StopCounterpart;
        place?: string;
        orders?: string[];
        consumeMs?: number;
    },
): PatrolPoint {
    const at = patrolPointAt(point);
    const holdValue =
        stop.carry === "hold"
            ? typeof stop.hold === "object"
                ? stop.hold.state
                    ? { object: stop.hold.object, state: stop.hold.state }
                    : stop.hold.object
                : (stop.hold ?? "")
            : undefined;
    const extra = {
        ...(stop.clip !== undefined && { clip: stop.clip }),
        ...(stop.faces !== undefined && { faces: stop.faces }),
        ...(stop.seat !== undefined && { seat: stop.seat }),
        ...(stop.seats !== undefined && { seats: stop.seats }),
        ...(stop.pauseMs !== undefined && { pauseMs: stop.pauseMs }),
        ...(stop.place !== undefined && { place: stop.place }),
        ...(stop.orders !== undefined && stop.orders.length > 0 && { orders: stop.orders }),
        ...(stop.consumeMs !== undefined && stop.orders !== undefined && stop.orders.length > 0 && { consumeMs: stop.consumeMs }),
        ...(stop.carry === "hold" && { hold: holdValue }),
        ...(stop.carry === "putAway" && { putAway: true as const }),
        ...(stop.carry === "putDown" && stop.putDown !== undefined && { putDown: stop.putDown }),
        ...(stop.carry === "pickUp" && { pickUp: stop.pickUp ?? "" }),
        ...(stop.heldState !== undefined && stop.carry !== "putAway" && stop.carry !== "putDown" && { heldState: stop.heldState }),
        ...(stop.queue !== undefined && stop.seat === undefined && stop.seats === undefined && { queue: stop.queue }),
        ...(stop.counterpart !== undefined && { counterpart: stop.counterpart }),
        ...(stop.propState !== undefined && { propState: stop.propState }),
    };
    return Object.keys(extra).length ? { at, ...extra } : at;
}

/** Updates a RoomProp's optional becomes/afterMs pair together so neither is left orphaned. */
function withBecomes<T extends PutDownProp>(prop: T, becomes: string, afterMs = prop.afterMs ?? 30000): T {
    const { becomes: _b, afterMs: _a, ...rest } = prop;
    return (becomes ? { ...rest, becomes, afterMs } : rest) as T;
}

function RoomPropInputs<T extends PutDownProp>({
    prefix,
    value,
    objects,
    objectNames,
    placesListId,
    onChange,
}: {
    prefix: string;
    value: T;
    objects: string[];
    objectNames?: Record<string, string>;
    placesListId?: string;
    onChange: (next: T) => void;
}) {
    return (
        <div className="flex flex-wrap items-center gap-1">
            <RefSelect
                label={`${prefix}: prop`}
                value={value.object}
                options={objects}
                names={objectNames}
                open="object"
                onChange={(object) => onChange({ ...value, object: object ?? "" })}
            />
            <Input
                className="h-8 w-28 font-mono"
                list={placesListId}
                aria-label={`${prefix}: place`}
                placeholder="place id"
                title="The <id> of the scene's place_<id> node"
                value={value.at}
                onChange={(e) => onChange({ ...value, at: e.target.value })}
            />
            <Input
                className="h-8 w-24 font-mono"
                aria-label={`${prefix}: state`}
                placeholder="state"
                title="Optional state_<name> variant shown at first"
                value={value.state ?? ""}
                onChange={(e) => {
                    const { state: _s, ...rest } = value;
                    onChange((e.target.value ? { ...rest, state: e.target.value } : rest) as T);
                }}
            />
            <Input
                className="h-8 w-24 font-mono"
                aria-label={`${prefix}: becomes`}
                placeholder="becomes"
                title="Optional state_<name> variant transitioned to after afterMs"
                value={value.becomes ?? ""}
                onChange={(e) => onChange(withBecomes(value, e.target.value))}
            />
            {value.becomes !== undefined && (
                <Input
                    type="number"
                    min={1}
                    step={1000}
                    className="h-8 w-24"
                    aria-label={`${prefix}: after ms`}
                    placeholder="30000"
                    title="Milliseconds until the prop becomes the target state"
                    value={value.afterMs ?? 30000}
                    onChange={(e) => onChange({ ...value, afterMs: Math.max(1, Number(e.target.value) || 1) })}
                />
            )}
        </div>
    );
}

function StopFields({
    prefix,
    point,
    objects,
    objectNames,
    characters,
    characterNames,
    placesListId,
    seatsListId,
    onChange,
}: {
    prefix: string;
    point: PatrolPoint;
    objects: string[];
    objectNames?: Record<string, string>;
    characters: string[];
    characterNames?: Record<string, string>;
    placesListId?: string;
    seatsListId?: string;
    onChange: (p: PatrolPoint) => void;
}) {
    const stop = isPatrolStop(point) ? point : undefined;
    const held = stop ? heldOf(stop) : undefined;
    const carry: Carry =
        stop?.hold !== undefined
            ? "hold"
            : stop?.putAway
              ? "putAway"
              : stop?.putDown !== undefined
                ? "putDown"
                : stop?.pickUp !== undefined
                  ? "pickUp"
                  : "";
    const current = {
        clip: stop?.clip,
        carry,
        hold: held ? (held.state ? held : held.object) : undefined,
        putDown: stop?.putDown,
        pickUp: stop?.pickUp,
        propState: stop?.propState,
        faces: stop?.faces,
        seat: stop?.seat,
        seats: stop?.seats,
        pauseMs: stop?.pauseMs,
        heldState: stop?.heldState,
        queue: stop?.queue,
        counterpart: stop?.counterpart,
        place: stop?.place,
        orders: stop?.orders,
        consumeMs: stop?.consumeMs,
    };
    const facing: StopFacing = stop?.faces === undefined ? "" : stop.faces === "camera" ? "camera" : "point";
    const sits = stop?.seat !== undefined;
    const usesSeatPool = stop?.seats !== undefined;
    const isSeated = sits || usesSeatPool;
    const busyValue = sits ? "sit" : usesSeatPool ? "seats" : (stop?.clip ?? "");
    const queueCfg: QueueConfig | undefined = typeof stop?.queue === "object" ? stop.queue : undefined;
    const setQueueCfg = (patch: Partial<QueueConfig>) => {
        const next: QueueConfig = { ...(queueCfg ?? {}), ...patch };
        const cleaned: QueueConfig = {
            ...(next.id && { id: next.id }),
            ...(next.spacing !== undefined && { spacing: next.spacing }),
            ...(next.max !== undefined && { max: next.max }),
            ...(next.behind !== undefined && { behind: next.behind }),
            ...(next.cashier && { cashier: next.cashier }),
            ...(next.cashier && next.cashierClip && { cashierClip: next.cashierClip }),
        };
        onChange(withStop(point, { ...current, queue: Object.keys(cleaned).length > 0 ? cleaned : true }));
    };
    return (
        <div className="space-y-1 pl-2">
            <div className="flex flex-wrap items-end gap-1">
                <select
                    aria-label={`${prefix}: busy with`}
                    className={inputClass + " w-auto"}
                    value={busyValue}
                    onChange={(e) => {
                        const v = e.target.value;
                        if (v === "sit") {
                            const keptClip = isSeatedClip(stop?.clip) ? stop.clip : undefined;
                            onChange(withStop(point, { ...current, clip: keptClip, seats: undefined, queue: undefined, seat: stop?.seat ?? "" }));
                        } else if (v === "seats") {
                            const keptClip = isSeatedClip(stop?.clip) ? stop.clip : undefined;
                            onChange(withStop(point, { ...current, clip: keptClip, seat: undefined, queue: undefined, seats: stop?.seats ?? [] }));
                        } else {
                            onChange(withStop(point, { ...current, seat: undefined, seats: undefined, clip: PATROL_CLIPS.find((c) => c === v) }));
                        }
                    }}
                >
                    <option value="">as at every point</option>
                    {PATROL_CLIPS.map((c) => <option key={c} value={c}>{PATROL_CLIP_LABELS[c]}</option>)}
                    <option value="sit">sits on a seat</option>
                    <option value="seats">sits on a seat pool</option>
                </select>
                {sits && (
                    <Input
                        className="h-8 w-32 font-mono"
                        list={seatsListId}
                        aria-label={`${prefix}: seat`}
                        placeholder="seat id"
                        title="The <id> of the scene's seat_<id> node; the point is the seat's front"
                        value={stop?.seat ?? ""}
                        onChange={(e) => onChange(withStop(point, { ...current, seat: e.target.value }))}
                    />
                )}
                {usesSeatPool && (
                    <Input
                        className="h-8 w-44 font-mono"
                        aria-label={`${prefix}: seats`}
                        placeholder="seat-1, seat-2"
                        title="Candidate seat ids (comma-separated) for a free-seat pool"
                        value={(stop?.seats ?? []).join(", ")}
                        onChange={(e) => onChange(withStop(point, { ...current, seats: splitIds(e.target.value) }))}
                    />
                )}
                {isSeated && (
                    <select
                        aria-label={`${prefix}: seated clip`}
                        className={inputClass + " w-auto"}
                        value={isSeatedClip(stop?.clip) ? stop.clip : ""}
                        onChange={(e) => onChange(withStop(point, { ...current, clip: SEATED_CLIPS.find((c) => c === e.target.value) }))}
                    >
                        <option value="">seated: sit idle</option>
                        {SEATED_CLIPS.map((c) => <option key={c} value={c}>{PATROL_CLIP_LABELS[c]}</option>)}
                    </select>
                )}
                <select
                    aria-label={`${prefix}: faces`}
                    className={inputClass + " w-auto"}
                    value={facing}
                    onChange={(e) => {
                        const faces = e.target.value === "camera" ? "camera" : e.target.value === "point" ? patrolPointAt(point) : undefined;
                        onChange(withStop(point, { ...current, faces }));
                    }}
                >
                    <option value="">faces the back of the room</option>
                    <option value="camera">faces the camera</option>
                    <option value="point">faces a point</option>
                </select>
                <select
                    aria-label={`${prefix}: carries`}
                    className={inputClass + " w-auto"}
                    value={carry}
                    onChange={(e) => {
                        const v = e.target.value;
                        const next: Carry = v === "hold" || v === "putAway" || v === "putDown" || v === "pickUp" ? v : "";
                        onChange(
                            withStop(point, {
                                ...current,
                                carry: next,
                                hold: next === "hold" ? (held ? (held.state ? held : held.object) : (objects[0] ?? "")) : undefined,
                                putDown: next === "putDown" ? (stop?.putDown ?? { object: objects[0] ?? "", at: "" }) : undefined,
                                pickUp: next === "pickUp" ? (stop?.pickUp ?? "") : undefined,
                            }),
                        );
                    }}
                >
                    <option value="">carries nothing new</option>
                    <option value="hold">picks up a prop</option>
                    <option value="putAway">puts down what it holds</option>
                    <option value="putDown">puts prop down on a place</option>
                    <option value="pickUp">picks up prop from a place</option>
                </select>
                {carry === "hold" && (
                    <>
                        <RefSelect
                            label={`${prefix}: prop`}
                            value={held?.object}
                            options={objects}
                            names={objectNames}
                            open="object"
                            onChange={(object) =>
                                onChange(
                                    withStop(point, {
                                        ...current,
                                        hold: held?.state ? { object: object ?? "", state: held.state } : (object ?? ""),
                                    }),
                                )
                            }
                        />
                        <Input
                            className="h-8 w-24 font-mono"
                            aria-label={`${prefix}: hold state`}
                            placeholder="state"
                            title="Optional state_<name> variant of the held prop"
                            value={held?.state ?? ""}
                            onChange={(e) => {
                                const obj = held?.object ?? objects[0] ?? "";
                                onChange(withStop(point, { ...current, hold: e.target.value ? { object: obj, state: e.target.value } : obj }));
                            }}
                        />
                    </>
                )}
                {carry === "pickUp" && (
                    <Input
                        className="h-8 w-28 font-mono"
                        list={placesListId}
                        aria-label={`${prefix}: pickUp place`}
                        placeholder="place id"
                        title="The <id> of the scene's place_<id> node"
                        value={stop?.pickUp ?? ""}
                        onChange={(e) => onChange(withStop(point, { ...current, pickUp: e.target.value }))}
                    />
                )}
            </div>
            {carry === "putDown" && stop?.putDown && (
                <RoomPropInputs
                    prefix={`${prefix} putDown`}
                    value={stop.putDown}
                    objects={objects}
                    objectNames={objectNames}
                    placesListId={placesListId}
                    onChange={(putDown) => onChange(withStop(point, { ...current, putDown }))}
                />
            )}
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-text-muted">
                {carry !== "putAway" && carry !== "putDown" && (
                    <Input
                        className="h-7 w-28 font-mono"
                        aria-label={`${prefix}: heldState`}
                        placeholder="heldState / next"
                        title="Update held prop state (state name or 'next')"
                        value={stop?.heldState ?? ""}
                        onChange={(e) => onChange(withStop(point, { ...current, heldState: e.target.value || undefined }))}
                    />
                )}
                <Input
                    type="number"
                    min={0}
                    step={100}
                    className="h-7 w-24"
                    aria-label={`${prefix}: pause ms`}
                    placeholder="pause ms"
                    title="Per-stop pause duration in ms (overrides patrol pauseMs)"
                    value={stop?.pauseMs ?? ""}
                    onChange={(e) => onChange(withStop(point, { ...current, pauseMs: e.target.value === "" ? undefined : Math.max(0, Number(e.target.value)) }))}
                />
                {!isSeated && (
                    <label className="inline-flex items-center gap-1">
                        <input
                            type="checkbox"
                            aria-label={`${prefix}: queue`}
                            checked={stop?.queue !== undefined}
                            onChange={(e) => onChange(withStop(point, { ...current, queue: e.target.checked ? true : undefined }))}
                        />
                        queue
                    </label>
                )}
                <label className="inline-flex items-center gap-1">
                    <input
                        type="checkbox"
                        aria-label={`${prefix}: changes prop state`}
                        checked={stop?.propState !== undefined}
                        onChange={(e) => onChange(withStop(point, { ...current, propState: e.target.checked ? { state: "empty", at: "" } : undefined }))}
                    />
                    sets prop state
                </label>
                {stop?.propState && (
                    <>
                        <Input
                            className="h-7 w-24 font-mono"
                            aria-label={`${prefix}: propState state`}
                            placeholder="state"
                            value={stop.propState.state}
                            onChange={(e) => onChange(withStop(point, { ...current, propState: { ...stop.propState!, state: e.target.value } }))}
                        />
                        <span>at</span>
                        <Input
                            className="h-7 w-28 font-mono"
                            list={placesListId}
                            aria-label={`${prefix}: propState place`}
                            placeholder="place id"
                            value={stop.propState.at}
                            onChange={(e) => onChange(withStop(point, { ...current, propState: { ...stop.propState!, at: e.target.value } }))}
                        />
                    </>
                )}
            </div>
            {stop?.queue !== undefined && (
                <div className="flex flex-wrap items-center gap-1 rounded border border-border/70 p-1 text-xs text-text-muted">
                    <span>Queue:</span>
                    <Input
                        className="h-7 w-24 font-mono"
                        aria-label={`${prefix}: queue id`}
                        placeholder="id"
                        value={queueCfg?.id ?? ""}
                        onChange={(e) => setQueueCfg({ id: e.target.value || undefined })}
                    />
                    <Input
                        type="number"
                        min={0.1}
                        step={0.1}
                        className="h-7 w-20"
                        aria-label={`${prefix}: queue spacing`}
                        placeholder="spacing m"
                        value={queueCfg?.spacing ?? ""}
                        onChange={(e) => setQueueCfg({ spacing: e.target.value === "" ? undefined : Math.max(0.1, Number(e.target.value)) })}
                    />
                    <Input
                        type="number"
                        min={1}
                        className="h-7 w-16"
                        aria-label={`${prefix}: queue max`}
                        placeholder="max"
                        value={queueCfg?.max ?? ""}
                        onChange={(e) => setQueueCfg({ max: e.target.value === "" ? undefined : Math.max(1, Math.floor(Number(e.target.value))) })}
                    />
                    <RefSelect
                        label={`${prefix}: queue cashier`}
                        value={queueCfg?.cashier}
                        options={characters}
                        names={characterNames}
                        allowNone="(no cashier)"
                        open="character"
                        onChange={(cashier) => setQueueCfg({ cashier, ...(cashier === undefined && { cashierClip: undefined }) })}
                    />
                    {queueCfg?.cashier && (
                        <select
                            aria-label={`${prefix}: cashier clip`}
                            className={inputClass + " h-7 w-auto text-xs"}
                            value={queueCfg.cashierClip ?? ""}
                            onChange={(e) => setQueueCfg({ cashierClip: PATROL_CLIPS.find((c) => c === e.target.value) })}
                        >
                            <option value="">take (default)</option>
                            {PATROL_CLIPS.map((c) => <option key={c} value={c}>{c}</option>)}
                        </select>
                    )}
                </div>
            )}
            <div className="flex flex-wrap items-center gap-1 text-xs text-text-muted">
                <span>Responder:</span>
                <RefSelect
                    label={`${prefix}: counterpart character`}
                    value={stop?.counterpart?.character}
                    options={characters}
                    names={characterNames}
                    allowNone="(none)"
                    open="character"
                    onChange={(character) =>
                        onChange(withStop(point, { ...current, counterpart: character ? { character, clip: stop?.counterpart?.clip ?? "take" } : undefined }))
                    }
                />
                {stop?.counterpart && (
                    <select
                        aria-label={`${prefix}: counterpart clip`}
                        className={inputClass + " h-7 w-auto text-xs"}
                        value={stop.counterpart.clip}
                        onChange={(e) => {
                            const clip = PATROL_CLIPS.find((c) => c === e.target.value) ?? "take";
                            onChange(withStop(point, { ...current, counterpart: { ...stop.counterpart!, clip } }));
                        }}
                    >
                        {PATROL_CLIPS.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                )}
            </div>
            {(isSeated || stop?.place !== undefined || (stop?.orders?.length ?? 0) > 0) && (
                <div className="flex flex-wrap items-center gap-1 text-xs text-text-muted">
                    <span>Orders:</span>
                    <Input
                        className="h-7 w-24 font-mono"
                        list={placesListId}
                        aria-label={`${prefix}: place`}
                        placeholder="place"
                        title="Table or bar place id (defaults to seat when seated)"
                        value={stop?.place ?? ""}
                        onChange={(e) => onChange(withStop(point, { ...current, place: e.target.value || undefined }))}
                    />
                    <Input
                        className="h-7 w-36 font-mono"
                        aria-label={`${prefix}: orders`}
                        placeholder="pint, plate-of-chips"
                        title="Comma-separated object ids ordered at this stop"
                        value={(stop?.orders ?? []).join(", ")}
                        onChange={(e) => {
                            const nextOrders = splitIds(e.target.value);
                            onChange(withStop(point, { ...current, orders: nextOrders.length ? nextOrders : undefined }));
                        }}
                    />
                    {(stop?.orders?.length ?? 0) > 0 && (
                        <Input
                            type="number"
                            min={1}
                            step={1000}
                            className="h-7 w-24"
                            aria-label={`${prefix}: consume ms`}
                            placeholder="20000"
                            title="Consume duration in ms"
                            value={stop?.consumeMs ?? ""}
                            onChange={(e) => onChange(withStop(point, { ...current, consumeMs: e.target.value === "" ? undefined : Math.max(1, Number(e.target.value)) }))}
                        />
                    )}
                </div>
            )}
        </div>
    );
}

/**
 * A character's rounds or one-shot errand (`patrol`, schemas 1.11, 1.29, 1.45, 1.56, 1.59, 1.60).
 * Supports bare points, stops, and seeded `{ pick, from, heldStates? }` stop pools.
 */
function PatrolFields({
    hotspot,
    objects,
    objectNames,
    characters,
    characterNames,
    placesListId,
    seatsListId,
    onChange,
}: {
    hotspot: EntityHotspot;
    objects: string[];
    objectNames?: Record<string, string>;
    characters: string[];
    characterNames?: Record<string, string>;
    placesListId?: string;
    seatsListId?: string;
    onChange: (h: EntityHotspot) => void;
}) {
    const patrol = hotspot.target.patrol;
    const set = (next: EntityHotspot["target"]["patrol"]) => {
        const { patrol: _p, ...target } = hotspot.target;
        onChange({ ...hotspot, target: next && next.path.length ? { ...target, patrol: next } : target });
    };
    const path: PatrolEntry[] = patrol?.path ?? [];
    const lastPoint = (): FloorPoint => {
        const tail = path.at(-1);
        if (!tail) return hotspot.target.at;
        if (isPatrolPool(tail)) return tail.from.length ? patrolPointAt(tail.from.at(-1)!) : hotspot.target.at;
        return patrolPointAt(tail);
    };
    return (
        <div className="space-y-2 rounded-md border border-border p-2" role="group" aria-label="Rounds">
            <p className="text-xs text-text-muted">
                {path.length
                    ? "Walks from where it stands through these points and back, round the furniture, and stops for the player."
                    : "Stands still. Add a point to have it walk rounds of the room."}
            </p>
            {path.map((entry, i) =>
                isPatrolPool(entry) ? (
                    <div key={i} className="space-y-1.5 rounded border border-border/80 bg-surface-raised/30 p-2">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                            <span className="font-medium text-text-secondary">Pool {i + 1}: pick</span>
                            <Input
                                type="number"
                                min={1}
                                max={Math.max(1, entry.from.length)}
                                className="h-7 w-16"
                                aria-label={`Pool ${i + 1}: pick`}
                                value={entry.pick}
                                onChange={(e) => {
                                    const pick = Math.max(1, Math.min(entry.from.length || 1, Math.floor(Number(e.target.value) || 1)));
                                    set({ ...patrol!, path: replaceAt(path, i, { ...entry, pick }) });
                                }}
                            />
                            <span className="text-text-muted">of {entry.from.length}</span>
                            <Input
                                className="h-7 w-32 font-mono"
                                aria-label={`Pool ${i + 1}: heldStates`}
                                placeholder="heldStates: some, full"
                                title="Optional held-prop state progression applied to picked stops"
                                value={(entry.heldStates ?? []).join(", ")}
                                onChange={(e) => {
                                    const heldStates = splitIds(e.target.value);
                                    const { heldStates: _h, ...rest } = entry;
                                    const updated: PatrolPool = heldStates.length ? { ...rest, heldStates } : rest;
                                    set({ ...patrol!, path: replaceAt(path, i, updated) });
                                }}
                            />
                            <Button
                                variant="ghost"
                                size="sm"
                                className="ml-auto h-7 text-danger"
                                aria-label={`Remove pool ${i + 1}`}
                                onClick={() => set({ ...patrol!, path: path.filter((_, j) => j !== i) })}
                            >
                                <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                        </div>
                        {entry.from.map((pt, j) => (
                            <div key={j} className="space-y-1 pl-2 border-l border-border">
                                <div className="flex items-end gap-1">
                                    <PointFields
                                        label={`Pool ${i + 1} stop ${j + 1}`}
                                        value={patrolPointAt(pt)}
                                        onChange={(p) => {
                                            const nextFrom = replaceAt(entry.from, j, isPatrolStop(pt) ? { ...pt, at: p } : p);
                                            set({ ...patrol!, path: replaceAt(path, i, { ...entry, from: nextFrom }) });
                                        }}
                                    />
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        className="h-8 text-danger"
                                        aria-label={`Remove pool ${i + 1} stop ${j + 1}`}
                                        onClick={() => {
                                            const nextFrom = entry.from.filter((_, k) => k !== j);
                                            if (nextFrom.length === 0) {
                                                set({ ...patrol!, path: path.filter((_, k) => k !== i) });
                                            } else {
                                                set({ ...patrol!, path: replaceAt(path, i, { ...entry, pick: Math.min(entry.pick, nextFrom.length), from: nextFrom }) });
                                            }
                                        }}
                                    >
                                        <Trash2 className="h-3.5 w-3.5" />
                                    </Button>
                                </div>
                                <StopFields
                                    prefix={`Pool ${i + 1} stop ${j + 1}`}
                                    point={pt}
                                    objects={objects}
                                    objectNames={objectNames}
                                    characters={characters}
                                    characterNames={characterNames}
                                    placesListId={placesListId}
                                    seatsListId={seatsListId}
                                    onChange={(updatedPt) => {
                                        const nextFrom = replaceAt(entry.from, j, updatedPt);
                                        set({ ...patrol!, path: replaceAt(path, i, { ...entry, from: nextFrom }) });
                                    }}
                                />
                            </div>
                        ))}
                        <Button
                            variant="outline"
                            size="sm"
                            className="h-6 text-xs"
                            onClick={() => {
                                const fallback = entry.from.length ? patrolPointAt(entry.from.at(-1)!) : hotspot.target.at;
                                set({ ...patrol!, path: replaceAt(path, i, { ...entry, from: [...entry.from, fallback] }) });
                            }}
                        >
                            <Plus className="h-3 w-3 mr-1" /> Add pool stop
                        </Button>
                    </div>
                ) : (
                    <div key={i} className="space-y-1">
                        <div className="flex items-end gap-1">
                            <PointFields
                                label={`Point ${i + 1}`}
                                value={patrolPointAt(entry)}
                                onChange={(p) => set({ ...patrol!, path: replaceAt(path, i, isPatrolStop(entry) ? { ...entry, at: p } : p) })}
                            />
                            <Button variant="ghost" size="sm" className="h-8 text-danger" aria-label={`Remove point ${i + 1}`} onClick={() => set({ ...patrol!, path: path.filter((_, j) => j !== i) })}>
                                <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                        </div>
                        <StopFields
                            prefix={`Point ${i + 1}`}
                            point={entry}
                            objects={objects}
                            objectNames={objectNames}
                            characters={characters}
                            characterNames={characterNames}
                            placesListId={placesListId}
                            seatsListId={seatsListId}
                            onChange={(p) => set({ ...patrol!, path: replaceAt(path, i, p) })}
                        />
                        {isPatrolStop(entry) && typeof entry.faces === "object" && (
                            <PointFields
                                label={`Point ${i + 1} looks at`}
                                value={entry.faces}
                                onChange={(faces) => set({ ...patrol!, path: replaceAt(path, i, { ...entry, faces }) })}
                            />
                        )}
                    </div>
                ),
            )}
            <div className="flex flex-wrap gap-1.5">
                <Button
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs"
                    onClick={() => set({ ...(patrol ?? {}), path: [...path, lastPoint()] })}
                >
                    <Plus className="h-3.5 w-3.5 mr-1" /> Add a point to its rounds
                </Button>
                <Button
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs"
                    onClick={() => set({ ...(patrol ?? {}), path: [...path, { pick: 1, from: [lastPoint()] }] })}
                >
                    <Plus className="h-3.5 w-3.5 mr-1" /> Add stop pool
                </Button>
            </div>
            {path.length > 0 && (
                <div className="space-y-2">
                    <label className="flex items-center gap-2 text-xs">
                        <input
                            type="checkbox"
                            aria-label="One-shot errand"
                            checked={patrol?.once === true}
                            onChange={(e) => {
                                const { once: _o, ...rest } = patrol!;
                                set(e.target.checked ? { ...rest, once: true } : rest);
                            }}
                        />
                        One-shot errand (walks stops once per visit, then leaves or rests)
                    </label>
                    <div className="flex items-end gap-2">
                        <Field label="Stands at each (ms)">
                            <Input
                                type="number"
                                min={0}
                                step={100}
                                className="h-8 w-24"
                                aria-label="Stands at each point (ms)"
                                placeholder="2500"
                                value={patrol?.pauseMs ?? ""}
                                onChange={(e) => {
                                    const { pauseMs: _m, ...rest } = patrol!;
                                    set(e.target.value === "" ? rest : { ...rest, pauseMs: Math.max(0, Number(e.target.value)) });
                                }}
                            />
                        </Field>
                        <Field label="Busy there with">
                            <select
                                aria-label="Busy at each point with"
                                className={inputClass}
                                value={patrol?.clip ?? ""}
                                onChange={(e) => {
                                    const { clip: _c, ...rest } = patrol!;
                                    const clip = PATROL_CLIPS.find((c) => c === e.target.value);
                                    set(clip ? { ...rest, clip } : rest);
                                }}
                            >
                                <option value="">nothing: stands idle</option>
                                {PATROL_CLIPS.map((c) => <option key={c} value={c}>{PATROL_CLIP_LABELS[c]}</option>)}
                            </select>
                        </Field>
                    </div>
                </div>
            )}
        </div>
    );
}

/** Table or bar service configuration editor (`serves`, Punland schema 1.59). */
function ServesFields({
    serves,
    objects,
    objectNames,
    placesListId,
    onChange,
}: {
    serves: Serves;
    objects: string[];
    objectNames?: Record<string, string>;
    placesListId?: string;
    onChange: (next: Serves) => void;
}) {
    const fromPlace = servicePointPlace(serves.from) ?? "";
    const backPlace = serves.back ? (servicePointPlace(serves.back) ?? "") : "";
    return (
        <div className="space-y-2 rounded-md border border-border p-2" role="group" aria-label="Table service">
            <div className="flex flex-wrap gap-2">
                <Field label="Pickup station (from)">
                    <Input
                        className="h-8 w-32 font-mono"
                        list={placesListId}
                        aria-label="Serves from place"
                        placeholder="hatch"
                        value={fromPlace}
                        onChange={(e) => {
                            const nextFrom = typeof serves.from === "object" ? { ...serves.from, ...(e.target.value ? { place: e.target.value } : {}) } : e.target.value;
                            onChange({ ...serves, from: nextFrom });
                        }}
                    />
                </Field>
                <Field label="Return empties (back)">
                    <Input
                        className="h-8 w-32 font-mono"
                        list={placesListId}
                        aria-label="Serves back place"
                        placeholder="same as from"
                        value={backPlace}
                        onChange={(e) => {
                            const { back: _b, ...rest } = serves;
                            if (!e.target.value) return onChange(rest);
                            const nextBack = typeof serves.back === "object" ? { ...serves.back, place: e.target.value } : e.target.value;
                            onChange({ ...rest, back: nextBack });
                        }}
                    />
                </Field>
            </div>
            <div className="space-y-1">
                <span className="block text-xs font-medium text-text-muted">Tables / places served</span>
                {serves.tables.map((entry, tIndex) => (
                    <div key={tIndex} className="flex items-center gap-1">
                        <Input
                            className="h-8 w-36 font-mono"
                            list={placesListId}
                            aria-label={`Serves table ${tIndex + 1}`}
                            placeholder="table-1"
                            value={serviceTablePlace(entry)}
                            onChange={(e) => {
                                const updated = typeof entry === "object" ? { ...entry, place: e.target.value } : e.target.value;
                                onChange({ ...serves, tables: replaceAt(serves.tables, tIndex, updated) });
                            }}
                        />
                        {serves.tables.length > 1 && (
                            <Button
                                variant="ghost"
                                size="sm"
                                className="h-8 text-danger"
                                aria-label={`Remove served table ${tIndex + 1}`}
                                onClick={() => onChange({ ...serves, tables: serves.tables.filter((_, j) => j !== tIndex) })}
                            >
                                <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                        )}
                    </div>
                ))}
                <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => onChange({ ...serves, tables: [...serves.tables, ""] })}>
                    <Plus className="h-3.5 w-3.5 mr-1" /> Add table place
                </Button>
            </div>
            <div className="flex flex-wrap items-end gap-2">
                <Field label="Tray prop (optional)">
                    <RefSelect
                        label="Serves tray"
                        value={serves.tray}
                        options={objects}
                        names={objectNames}
                        allowNone="(no tray)"
                        open="object"
                        onChange={(tray) => {
                            const { tray: _t, ...rest } = serves;
                            onChange(tray ? { ...rest, tray } : rest);
                        }}
                    />
                </Field>
                <Field label="Capacity">
                    <Input
                        type="number"
                        min={1}
                        className="h-8 w-20"
                        aria-label="Serves capacity"
                        placeholder={serves.tray ? "2" : "1"}
                        value={serves.capacity ?? ""}
                        onChange={(e) => {
                            const { capacity: _c, ...rest } = serves;
                            onChange(e.target.value === "" ? rest : { ...rest, capacity: Math.max(1, Math.floor(Number(e.target.value))) });
                        }}
                    />
                </Field>
            </div>
        </div>
    );
}

/**
 * A room in metres can be bigger than one view (Punland #233): the camera follows the player,
 * within bounds in metres (where the camera may go across, and in depth if both are given).
 */
function CameraFields({ room, onChange }: { room: Room; onChange: (room: Room) => void }) {
    const camera = room.camera;
    const bounds = camera?.bounds;
    const xs = room.walkable.map((p) => p.x);
    const number = (label: string, value: number | undefined, set: (n: number | undefined) => void) => (
        <Field label={label}>
            <Input
                type="number"
                step={0.5}
                className="h-8 w-20"
                aria-label={`Camera ${label}`}
                value={value ?? ""}
                onChange={(e) => set(e.target.value === "" ? undefined : Number(e.target.value))}
            />
        </Field>
    );
    const setBounds = (next: Partial<NonNullable<typeof bounds>>) => {
        const merged = { minX: bounds?.minX ?? Math.min(...xs), maxX: bounds?.maxX ?? Math.max(...xs), ...bounds, ...next };
        const { minZ, maxZ, ...across } = merged;
        onChange({ ...room, camera: { follow: true, bounds: { ...across, ...(minZ !== undefined && { minZ }), ...(maxZ !== undefined && { maxZ }) } } });
    };
    return (
        <div className="space-y-2 rounded-md border border-border p-2">
            <label className="flex items-center gap-2 text-xs">
                <input
                    type="checkbox"
                    checked={camera !== undefined}
                    aria-label="The camera follows the player"
                    onChange={(e) => {
                        const { camera: _old, ...rest } = room;
                        onChange(e.target.checked ? { ...rest, camera: { follow: true } } : rest);
                    }}
                />
                The camera follows the player (a room bigger than one view)
            </label>
            {camera && (
                <>
                    <p className="text-[11px] text-text-muted">
                        Where the camera may go, in metres: across from minX to maxX (the floor&apos;s width when left empty), and in depth only when both minZ and maxZ are given.
                    </p>
                    <div className="flex flex-wrap gap-2">
                        {number("minX", bounds?.minX, (minX) => setBounds({ minX: minX ?? Math.min(...xs) }))}
                        {number("maxX", bounds?.maxX, (maxX) => setBounds({ maxX: maxX ?? Math.max(...xs) }))}
                        {number("minZ", bounds?.minZ, (minZ) => setBounds({ minZ }))}
                        {number("maxZ", bounds?.maxZ, (maxZ) => setBounds({ maxZ }))}
                    </div>
                </>
            )}
        </div>
    );
}

interface RoomFieldsProps {
    room: Room;
    refs: GameRefs;
    sceneModels: string[];
    onChange: (room: Room) => void;
}

/** The room's own fields: what the HUD shows, its world and model, and its cutscene on entering. */
/** The ids of a room's door hotspots (Punland schema 1.40). */
export const doorsOf = (room: Room) => room.hotspots.filter((h) => !isEntityHotspot(h) && h.door === true).map((h) => h.id);

export function RoomFields({ room, refs: gameRefs, sceneModels, onChange }: RoomFieldsProps) {
    // The room's own effects (a cutscene's moves) are written in its units; an enter or exit goes by its doors.
    const refs = { ...gameRefs, units: roomUnits(room), doors: doorsOf(room) };
    const knownPlaces = knownPlacesOf(room);
    const placesListId = `room-places-${room.id}`;
    return (
        <div className="space-y-4">
            <datalist id={placesListId}>
                {knownPlaces.map((p) => <option key={p} value={p} />)}
            </datalist>
            <Section title="Room">
                <Field label="Label (top of the screen)" field="label">
                    <Input className="h-8" value={room.label} onChange={(e) => onChange({ ...room, label: e.target.value })} />
                </Field>
                <div className="flex gap-2">
                    <div className="w-28"><Field label="Place verb" field="place.verb"><Input className="h-8" value={room.place.verb} onChange={(e) => onChange({ ...room, place: { ...room.place, verb: e.target.value } })} /></Field></div>
                    <div className="flex-1"><Field label="Place name" field="place.name"><Input className="h-8" value={room.place.name} onChange={(e) => onChange({ ...room, place: { ...room.place, name: e.target.value } })} /></Field></div>
                </div>
                <Field label="Hint" field="hint">
                    <Textarea rows={2} value={room.hint} onChange={(e) => onChange({ ...room, hint: e.target.value })} />
                </Field>
                <div className="flex flex-wrap gap-2">
                    <Field label="World" field="world">
                        <RefSelect label="World" value={room.world} options={refs.worlds} names={namesOf(refs, "worlds")} open="world" onChange={(world) => onChange({ ...room, world: world ?? "" })} />
                    </Field>
                    <Field label="Scene model" field="model">
                        <RefSelect label="Scene model" value={room.model} options={sceneModels} open="model" onChange={(model) => onChange({ ...room, model: model ?? "" })} />
                    </Field>
                </div>
                <div className="flex flex-wrap gap-2">
                    {(["music", "ambience"] as const).map((kind) => (
                        <Field key={kind} label={kind === "music" ? "Music" : "Ambience"} field={kind}>
                            <Input
                                className="h-8"
                                placeholder={kind === "music" ? "music/pub-jukebox" : "ambience/coach-station"}
                                value={room[kind] ?? ""}
                                onChange={(e) => {
                                    const { [kind]: _old, ...rest } = room;
                                    onChange(e.target.value ? { ...rest, [kind]: e.target.value } : rest);
                                }}
                            />
                        </Field>
                    ))}
                    <Field label="Lighting" field="lighting">
                        <select
                            aria-label="Lighting"
                            className={inputClass + " w-auto"}
                            value={room.lighting ?? ""}
                            onChange={(e) => {
                                const { lighting: _old, ...rest } = room;
                                const lighting = ROOM_LIGHTINGS.find((l) => l === e.target.value);
                                onChange(lighting ? { ...rest, lighting } : rest);
                            }}
                        >
                            <option value="">engine's pick</option>
                            {ROOM_LIGHTINGS.map((l) => <option key={l} value={l}>{l}</option>)}
                        </select>
                    </Field>
                </div>
                <PointFields label="Start point" field="start" value={room.start} onChange={(start) => onChange({ ...room, start })} />
                <p className="text-xs text-text-muted">
                    Floor: {room.walkable.length} corners. Drag them on the picture; the + between two corners adds one.
                </p>
                {refs.units === "metres" && <CameraFields room={room} onChange={onChange} />}
            </Section>
            <Section title="Props on places">
                <div className="space-y-2" {...fieldProps("props")}>
                    {(room.props ?? []).length === 0 && (
                        <p className="text-xs italic text-text-muted">No initial props standing on scene places.</p>
                    )}
                    {(room.props ?? []).map((prop, i) => (
                        <div key={i} className="space-y-1.5 rounded-md border border-border p-2" {...fieldProps(`props[${i}]`)}>
                            <div className="flex items-start gap-1">
                                <RoomPropInputs
                                    prefix={`Room prop ${i + 1}`}
                                    value={prop}
                                    objects={refs.objects}
                                    objectNames={namesOf(refs, "objects")}
                                    placesListId={placesListId}
                                    onChange={(next) => onChange({ ...room, props: replaceAt(room.props ?? [], i, next) })}
                                />
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    className="h-8 text-danger ml-auto shrink-0"
                                    aria-label={`Remove room prop ${i + 1}`}
                                    onClick={() => {
                                        const next = (room.props ?? []).filter((_, j) => j !== i);
                                        const { props: _old, ...rest } = room;
                                        onChange(next.length ? { ...rest, props: next } : rest);
                                    }}
                                >
                                    <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                            </div>
                            <ConditionList
                                value={prop.presentWhen ?? []}
                                refs={refs}
                                field={`props[${i}].presentWhen`}
                                emptyText="Always there"
                                onChange={(presentWhen) => {
                                    const { presentWhen: _pw, ...rest } = prop;
                                    const updated: RoomProp = presentWhen.length ? { ...rest, presentWhen } : rest;
                                    onChange({ ...room, props: replaceAt(room.props ?? [], i, updated) });
                                }}
                            />
                        </div>
                    ))}
                    <Button
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs gap-1"
                        onClick={() => onChange({ ...room, props: [...(room.props ?? []), { object: refs.objects[0] ?? "", at: "" }] })}
                    >
                        <Plus className="h-3.5 w-3.5" /> Add prop on place
                    </Button>
                </div>
            </Section>
            <Section title="Seat groups">
                <div className="space-y-2" {...fieldProps("seatGroups")}>
                    {(room.seatGroups ?? []).length === 0 && (
                        <p className="text-xs italic text-text-muted">No adjacent seat groups for visiting groups.</p>
                    )}
                    {(room.seatGroups ?? []).map((group, gIndex) => (
                        <div key={gIndex} className="flex items-center gap-1" {...fieldProps(`seatGroups[${gIndex}]`)}>
                            <Input
                                className="h-8 font-mono"
                                aria-label={`Seat group ${gIndex + 1}`}
                                placeholder="table-1-a, table-1-b, table-1-c"
                                title="Comma-separated adjacent seat_<id> names for group visits"
                                value={group.join(", ")}
                                onChange={(e) => {
                                    const next = replaceAt(room.seatGroups ?? [], gIndex, splitIds(e.target.value));
                                    onChange({ ...room, seatGroups: next });
                                }}
                            />
                            <Button
                                variant="ghost"
                                size="sm"
                                className="h-8 text-danger shrink-0"
                                aria-label={`Remove seat group ${gIndex + 1}`}
                                onClick={() => {
                                    const next = (room.seatGroups ?? []).filter((_, j) => j !== gIndex);
                                    const { seatGroups: _old, ...rest } = room;
                                    onChange(next.length ? { ...rest, seatGroups: next } : rest);
                                }}
                            >
                                <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                        </div>
                    ))}
                    <Button
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs gap-1"
                        onClick={() => onChange({ ...room, seatGroups: [...(room.seatGroups ?? []), []] })}
                    >
                        <Plus className="h-3.5 w-3.5" /> Add seat group
                    </Button>
                </div>
            </Section>
            <Section title="Conditional hints">
                <div className="space-y-2" {...fieldProps("hints")}>
                    {(room.hints ?? []).length === 0 && (
                        <p className="text-xs italic text-text-muted">No conditional hints; the room shows its default hint.</p>
                    )}
                    {(room.hints ?? []).map((entry, i) => (
                        <div key={i} className="space-y-1.5 rounded-md border border-border p-2" {...fieldProps(`hints[${i}]`)}>
                            <div className="flex items-start gap-1">
                                <Textarea
                                    aria-label={`Conditional hint ${i + 1}`}
                                    rows={2}
                                    value={entry.text}
                                    placeholder="Overrides the room hint when its conditions hold ({band} and {protagonist} supported)"
                                    onChange={(e) => onChange({ ...room, hints: replaceAt(room.hints ?? [], i, { ...entry, text: e.target.value }) })}
                                />
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    className="h-8 text-danger shrink-0"
                                    aria-label={`Remove conditional hint ${i + 1}`}
                                    onClick={() => {
                                        const next = (room.hints ?? []).filter((_, j) => j !== i);
                                        const { hints: _old, ...rest } = room;
                                        onChange(next.length ? { ...rest, hints: next } : rest);
                                    }}
                                >
                                    <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                            </div>
                            <ConditionList
                                value={entry.when ?? []}
                                refs={refs}
                                field={`hints[${i}].when`}
                                emptyText="Always"
                                onChange={(when) => {
                                    const updated = when.length ? { ...entry, when } : { text: entry.text };
                                    onChange({ ...room, hints: replaceAt(room.hints ?? [], i, updated) });
                                }}
                            />
                        </div>
                    ))}
                    <Button
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs gap-1"
                        onClick={() => onChange({ ...room, hints: [...(room.hints ?? []), { text: "" }] })}
                    >
                        <Plus className="h-3.5 w-3.5" /> Add conditional hint
                    </Button>
                </div>
            </Section>
            <Section title="Voices calling">
                <div className="space-y-2" {...fieldProps("calls")}>
                    {(room.calls ?? []).length === 0 && (
                        <p className="text-xs italic text-text-muted">No one out of sight calls from a part of the room.</p>
                    )}
                    {(room.calls ?? []).map((call, i) => {
                        const change = (next: typeof call) => onChange({ ...room, calls: replaceAt(room.calls ?? [], i, next) });
                        return (
                            <div key={i} className="space-y-1.5 rounded-md border border-border p-2" {...fieldProps(`calls[${i}]`)}>
                                <div className="flex flex-wrap items-center gap-1 text-xs">
                                    <select aria-label={`Call ${i + 1} by`} className={inputClass + " w-auto"} value={call.by} onChange={(e) => change({ ...call, by: e.target.value })}>
                                        {[...new Set([call.by, ...refs.characters])].map((id) => <option key={id} value={id}>{namesOf(refs, "characters")?.[id] ?? id}</option>)}
                                    </select>
                                    <span>from</span>
                                    <select aria-label={`Call ${i + 1} from`} className={inputClass + " w-auto"} value={call.from} onChange={(e) => change({ ...call, from: e.target.value })}>
                                        {[...new Set([call.from, ...room.hotspots.map((h) => h.id)])].map((id) => <option key={id} value={id}>{id}</option>)}
                                    </select>
                                    <span>every</span>
                                    <Input
                                        type="number"
                                        min={1}
                                        className="h-8 w-20"
                                        aria-label={`Call ${i + 1} seconds`}
                                        value={call.every}
                                        onChange={(e) => change({ ...call, every: Math.max(1, Number(e.target.value) || 1) })}
                                    />
                                    <span>seconds</span>
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        className="h-8 text-danger ml-auto shrink-0"
                                        aria-label={`Remove call ${i + 1}`}
                                        onClick={() => {
                                            const next = (room.calls ?? []).filter((_, j) => j !== i);
                                            const { calls: _old, ...rest } = room;
                                            onChange(next.length ? { ...rest, calls: next } : rest);
                                        }}
                                    >
                                        <Trash2 className="h-3.5 w-3.5" />
                                    </Button>
                                </div>
                                <Textarea
                                    aria-label={`Call ${i + 1} lines`}
                                    rows={3}
                                    value={call.say.join("\n")}
                                    placeholder="One line each, taken in turn"
                                    onChange={(e) => change({ ...call, say: e.target.value.split("\n") })}
                                />
                                <ConditionList
                                    value={call.when ?? []}
                                    refs={refs}
                                    field={`calls[${i}].when`}
                                    emptyText="Always"
                                    onChange={(when) => {
                                        const { when: _old, ...rest } = call;
                                        change(when.length ? { ...rest, when } : rest);
                                    }}
                                />
                            </div>
                        );
                    })}
                    <Button
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs gap-1"
                        onClick={() => onChange({ ...room, calls: [...(room.calls ?? []), { by: refs.characters[0] ?? "", from: room.hotspots[0]?.id ?? "", say: [""], every: 12 }] })}
                    >
                        <Plus className="h-3.5 w-3.5" /> Add voice
                    </Button>
                </div>
            </Section>
            <Section title="Creeping up during a chat">
                <div className="space-y-2" {...fieldProps("creeps")}>
                    {(room.creeps ?? []).length === 0 && (
                        <p className="text-xs italic text-text-muted">No one creeps up behind the character the player talks to.</p>
                    )}
                    {(room.creeps ?? []).map((creep, i) => {
                        const change = (next: typeof creep) => onChange({ ...room, creeps: replaceAt(room.creeps ?? [], i, next) });
                        const placed = room.hotspots.filter((h) => "entity" in h.target).map((h) => h.id);
                        const pick = (key: "by" | "upOn", label: string) => (
                            <select aria-label={`Creep ${i + 1} ${label}`} className={inputClass + " w-auto"} value={creep[key]} onChange={(e) => change({ ...creep, [key]: e.target.value })}>
                                {[...new Set([creep[key], ...placed])].map((id) => <option key={id} value={id}>{id}</option>)}
                            </select>
                        );
                        return (
                            <div key={i} className="space-y-1.5 rounded-md border border-border p-2" {...fieldProps(`creeps[${i}]`)}>
                                <div className="flex flex-wrap items-center gap-1 text-xs">
                                    {pick("by", "by")}
                                    <span>creeps up on</span>
                                    {pick("upOn", "on")}
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        className="h-8 text-danger ml-auto shrink-0"
                                        aria-label={`Remove creep ${i + 1}`}
                                        onClick={() => {
                                            const next = (room.creeps ?? []).filter((_, j) => j !== i);
                                            const { creeps: _old, ...rest } = room;
                                            onChange(next.length ? { ...rest, creeps: next } : rest);
                                        }}
                                    >
                                        <Trash2 className="h-3.5 w-3.5" />
                                    </Button>
                                </div>
                                <ConditionList
                                    value={creep.when ?? []}
                                    refs={refs}
                                    field={`creeps[${i}].when`}
                                    emptyText="Always"
                                    onChange={(when) => {
                                        const { when: _old, ...rest } = creep;
                                        change(when.length ? { ...rest, when } : rest);
                                    }}
                                />
                            </div>
                        );
                    })}
                    <Button
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs gap-1"
                        onClick={() => {
                            const [by = "", upOn = ""] = room.hotspots.filter((h) => "entity" in h.target).map((h) => h.id);
                            onChange({ ...room, creeps: [...(room.creeps ?? []), { by, upOn }] });
                        }}
                    >
                        <Plus className="h-3.5 w-3.5" /> Add creep
                    </Button>
                </div>
            </Section>
            <Section title="Walking along with the player">
                <div className="space-y-2" {...fieldProps("follows")}>
                    {(room.follows ?? []).length === 0 && (
                        <p className="text-xs italic text-text-muted">No one walks along with the player in this room.</p>
                    )}
                    {(room.follows ?? []).map((follow, i) => {
                        const change = (next: typeof follow) => onChange({ ...room, follows: replaceAt(room.follows ?? [], i, next) });
                        const placed = room.hotspots.filter((h) => "entity" in h.target).map((h) => h.id);
                        return (
                            <div key={i} className="space-y-1.5 rounded-md border border-border p-2" {...fieldProps(`follows[${i}]`)}>
                                <div className="flex flex-wrap items-center gap-1 text-xs">
                                    <select aria-label={`Follow ${i + 1} by`} className={inputClass + " w-auto"} value={follow.by} onChange={(e) => change({ ...follow, by: e.target.value })}>
                                        {[...new Set([follow.by, ...placed])].map((id) => <option key={id} value={id}>{id}</option>)}
                                    </select>
                                    <span>follows the player while</span>
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        className="h-8 text-danger ml-auto shrink-0"
                                        aria-label={`Remove follow ${i + 1}`}
                                        onClick={() => {
                                            const next = (room.follows ?? []).filter((_, j) => j !== i);
                                            const { follows: _old, ...rest } = room;
                                            onChange(next.length ? { ...rest, follows: next } : rest);
                                        }}
                                    >
                                        <Trash2 className="h-3.5 w-3.5" />
                                    </Button>
                                </div>
                                <ConditionList
                                    value={follow.when ?? []}
                                    refs={refs}
                                    field={`follows[${i}].when`}
                                    emptyText="Always"
                                    onChange={(when) => {
                                        const { when: _old, ...rest } = follow;
                                        change(when.length ? { ...rest, when } : rest);
                                    }}
                                />
                            </div>
                        );
                    })}
                    <Button
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs gap-1"
                        onClick={() => {
                            const by = room.hotspots.find((h) => "entity" in h.target)?.id ?? "";
                            onChange({ ...room, follows: [...(room.follows ?? []), { by }] });
                        }}
                    >
                        <Plus className="h-3.5 w-3.5" /> Add follow
                    </Button>
                </div>
            </Section>
            <Section title="On entering (cutscene)">
                <ReactionList
                    label="Cutscene"
                    field="onStart"
                    value={room.onStart ?? []}
                    refs={refs}
                    onChange={(onStart) => {
                        const { onStart: _old, ...rest } = room;
                        onChange(onStart.length ? { ...rest, onStart } : rest);
                    }}
                />
            </Section>
        </div>
    );
}

function HotspotIdField({ id, taken, onRename, field }: { id: string; taken: string[]; onRename: (id: string) => void; field: string }) {
    const [text, setText] = useState(id);
    const [last, setLast] = useState(id);
    if (id !== last) {
        setLast(id);
        setText(id);
    }
    const problem = text === id ? null : idProblem(text) ?? (taken.includes(text) ? `another hotspot in this room has the id "${text}"` : null);
    return (
        <Field label="Id" field={field}>
            <Input
                className="h-8 font-mono"
                value={text}
                aria-invalid={problem !== null || undefined}
                onChange={(e) => setText(e.target.value)}
                onBlur={() => {
                    if (text !== id && !problem) onRename(text);
                    else setText(id);
                }}
            />
            {problem && <span className="block mt-1 text-xs text-danger">{problem}</span>}
        </Field>
    );
}

function InteractionFields({ value, refs, index, field, onChange, onRemove }: { value: Interaction; refs: GameRefs; index: number; field: string; onChange: (i: Interaction) => void; onRemove: () => void }) {
    return (
        <fieldset className="space-y-2 rounded-md border border-border p-2" aria-label={`Interaction ${index + 1}`} {...fieldProps(field)}>
            <div className="flex flex-wrap items-center gap-2">
                <select
                    aria-label={`Interaction ${index + 1}: verb`}
                    value={value.verb}
                    onChange={(e) => {
                        const verb = e.target.value as Interaction["verb"];
                        const { item: _item, ...rest } = value;
                        onChange(verb === "use" ? { ...rest, verb, item: value.item ?? refs.items[0] ?? "" } : { ...rest, verb });
                    }}
                    className={`${inputClass} w-24`}
                >
                    {VERBS.map((v) => <option key={v} value={v}>{v}</option>)}
                </select>
                {value.verb === "use" && (
                    <RefSelect label={`Interaction ${index + 1}: item`} value={value.item} options={refs.items} names={namesOf(refs, "items")} open="item" onChange={(item) => onChange({ ...value, item: item ?? "" })} />
                )}
                <select
                    aria-label={`Interaction ${index + 1}: clip`}
                    title="The clip the player plays as it runs, in place of the one the engine picks"
                    value={value.clip ?? ""}
                    onChange={(e) => {
                        const { clip: _clip, ...rest } = value;
                        const clip = INTERACT_CLIPS.find((c) => c === e.target.value);
                        onChange(clip ? { ...rest, clip } : rest);
                    }}
                    className={`${inputClass} w-auto`}
                >
                    <option value="">the engine&apos;s clip</option>
                    {INTERACT_CLIPS.map((c) => <option key={c} value={c}>plays {c.replace("_", " ")}</option>)}
                </select>
                <Button variant="ghost" size="sm" className="ml-auto h-7 text-xs text-danger" onClick={onRemove} aria-label={`Remove interaction ${index + 1}`}>
                    <Trash2 className="h-3.5 w-3.5" />
                </Button>
            </div>
            <div className="text-[11px] uppercase tracking-wide text-text-muted">When</div>
            <ConditionList
                value={value.when ?? []}
                refs={refs}
                field={`${field}.when`}
                onChange={(when) => {
                    const { when: _when, ...rest } = value;
                    onChange(when.length ? { ...rest, when } : rest);
                }}
            />
            <div className="text-[11px] uppercase tracking-wide text-text-muted">Then</div>
            <EffectList value={value.effects} refs={refs} field={`${field}.effects`} onChange={(effects) => onChange({ ...value, effects })} />
        </fieldset>
    );
}

/** The game's characters and props, by id, as the room editor loads them apart from the room. */
export type Entities =
    | { state: "loading" }
    | { state: "failed"; message: string; retry: () => void }
    | { state: "loaded"; byId: ReadonlyMap<string, EntityRef> };

/** Whether the characters and props have loaded, said once for every entity hotspot name the room shows. */
export function EntitiesStatus({ entities }: { entities: Entities }) {
    if (entities.state === "loaded") return null;
    return entities.state === "failed" ? (
        <p className="flex items-center gap-2 text-xs text-danger" role="alert" data-testid="entities-status">
            {entities.message}
            <span className="text-text-muted">Characters and props show by id until they load.</span>
            <Button variant="outline" size="sm" className="h-6 text-xs" onClick={entities.retry}>
                Retry
            </Button>
        </p>
    ) : (
        <p className="text-xs text-text-muted" data-testid="entities-status">
            Loading the characters and props; they show by id until then.
        </p>
    );
}

/**
 * An entity hotspot's name: what it is called (its own name, else its character's or prop's,
 * linked to where that is edited), and its own name, which overrides theirs; left empty, the
 * hotspot follows a rename of them.
 */
function EntityName({ hotspot, entities, onChange }: { hotspot: EntityHotspot; entities: Entities; onChange: (hotspot: EntityHotspot) => void }) {
    const id = hotspot.target.entity;
    const entity = entities.state === "loaded" ? entities.byId.get(id) : undefined;
    // A read names a hotspot without its own name after its entity: that is no name of its own.
    const own = hotspot.name !== undefined && hotspot.name !== entity?.name ? hotspot.name : "";
    return (
        <div className="space-y-2">
            <div>
                <span className="block text-xs font-medium text-text-muted mb-1">Name</span>
                <p className="text-sm text-text-primary" data-testid="hotspot-entity-name">
                    {own || (entity ? <NameLink target={{ kind: entity.kind, id }} className="text-accent">{entity.name}</NameLink> : id)}
                </p>
                <span className="block mt-1 text-xs text-text-muted">
                    {entities.state === "loading"
                        ? "Loading the character's or prop's name…"
                        : entities.state === "failed"
                          ? "Its name could not be loaded."
                          : !entity
                            ? `This game has no character or prop "${id}".`
                            : own
                              ? `Its own name, instead of the ${entity.kind === "character" ? "character" : "prop"}'s.`
                              : `The ${entity.kind === "character" ? "character" : "prop"}'s name; rename it there, or give the hotspot its own.`}
                </span>
            </div>
            <Field label="Its own name (overrides the character's or prop's)">
                <Input
                    className="h-8"
                    value={own}
                    placeholder={entity?.name ?? id}
                    data-testid="hotspot-own-name"
                    onChange={(e) => {
                        const { name: _old, ...rest } = hotspot;
                        onChange(e.target.value.trim() === "" ? rest : { ...rest, name: e.target.value });
                    }}
                />
            </Field>
        </div>
    );
}

interface HotspotFieldsProps {
    hotspot: Hotspot;
    room: Room;
    refs: GameRefs;
    /** The characters and props a hotspot can place. */
    entities: Entities;
    onChange: (hotspot: Hotspot) => void;
    onRename: (id: string) => void;
    onDelete: () => void;
    /** Adds a copy of the hotspot under a fresh id (issue 1822). */
    onDuplicate?: () => void;
}

/** One hotspot: what it is called, what it targets, when it is there, and what each verb on it does. */
export function HotspotFields({ hotspot, room, refs: gameRefs, entities, onChange, onRename, onDelete, onDuplicate }: HotspotFieldsProps) {
    const doors = doorsOf(room);
    const refs = { ...gameRefs, units: roomUnits(room), doors };
    const knownPlaces = knownPlacesOf(room);
    const knownSeats = knownSeatsOf(room);
    const placesListId = `hotspot-places-${room.id}`;
    const seatsListId = `hotspot-seats-${room.id}`;
    // The hotspot's path in the room, as the linter writes it.
    const at = formatPath(["hotspots", room.hotspots.indexOf(hotspot)], room);
    const exit = exitOf(hotspot);
    const byId = entities.state === "loaded" ? entities.byId : new Map<string, EntityRef>();
    const roomCompanionCharacters = [
        ...new Set(
            room.hotspots
                .filter((h): h is EntityHotspot => isEntityHotspot(h) && h.id !== hotspot.id && byId.get(h.target.entity)?.kind !== "object")
                .map((h) => h.target.entity),
        ),
    ];
    const placeable = [...new Set([...refs.characters, ...byId.keys()])];
    const placeableNames = { ...namesOf(refs, "characters"), ...Object.fromEntries([...byId].map(([id, e]) => [id, e.name])) };
    // Until the props load, the hotspot's own pick is not "(missing)": EntitiesStatus says why it is unconfirmed.
    if (entities.state !== "loaded" && isEntityHotspot(hotspot) && !placeable.includes(hotspot.target.entity)) placeable.push(hotspot.target.entity);
    /** The name a node hotspot had before it was switched to an entity, by its id, so switching back restores it. */
    const nodeNames = useRef(new Map<string, string>());
    const rename = (id: string) => {
        const name = nodeNames.current.get(hotspot.id);
        if (name !== undefined) {
            nodeNames.current.delete(hotspot.id);
            nodeNames.current.set(id, name);
        }
        onRename(id);
    };
    return (
        <div className="space-y-4">
            <datalist id={placesListId}>
                {knownPlaces.map((p) => <option key={p} value={p} />)}
            </datalist>
            <datalist id={seatsListId}>
                {knownSeats.map((s) => <option key={s} value={s} />)}
            </datalist>
            <Section title={exit ? <>Exit to <NameLink target={exit.to ? { kind: "room", id: exit.to } : null}>{exit.to}</NameLink></> : "Hotspot"}>
                <HotspotIdField id={hotspot.id} field={`${at}.id`} taken={room.hotspots.filter((h) => h.id !== hotspot.id).map((h) => h.id)} onRename={rename} />
                {isEntityHotspot(hotspot) ? (
                    <EntityName hotspot={hotspot} entities={entities} onChange={onChange} />
                ) : (
                    <Field label="Name" field={`${at}.name`}>
                        <Input className="h-8" value={hotspot.name} onChange={(e) => onChange({ ...hotspot, name: e.target.value })} />
                    </Field>
                )}
                <Field label="Verb shown (e.g. Talk to, Go out)" field={`${at}.verb`}>
                    <Input className="h-8" value={hotspot.verb} onChange={(e) => onChange({ ...hotspot, verb: e.target.value })} />
                </Field>
                <Field label="Targets" field={`${at}.target`}>
                    <select
                        aria-label="Target kind"
                        className={inputClass}
                        value={isEntityHotspot(hotspot) ? "entity" : "node"}
                        onChange={(e) => {
                            if (e.target.value === "entity" && !isEntityHotspot(hotspot)) {
                                const { name, ...rest } = hotspot;
                                nodeNames.current.set(hotspot.id, name);
                                onChange({ ...rest, target: { entity: placeable[0] ?? "", at: centroid(room.walkable) } });
                            } else if (e.target.value === "node" && isEntityHotspot(hotspot)) {
                                const name = nodeNames.current.get(hotspot.id) || byId.get(hotspot.target.entity)?.name || hotspot.id;
                                onChange({ ...hotspot, name, target: { node: hotspot.id } });
                            }
                        }}
                    >
                        <option value="node">a part of the scene (a node of its model)</option>
                        <option value="entity">a character or prop, standing on the floor</option>
                    </select>
                </Field>
                {isEntityHotspot(hotspot) ? (
                    <>
                        <Field label="Character or prop" field={`${at}.target.entity`}>
                            <RefSelect
                                label="Character or prop"
                                value={hotspot.target.entity}
                                options={placeable}
                                names={placeableNames}
                                open={(id) => ({ kind: byId.get(id)?.kind ?? "character", id })}
                                onChange={(c) => onChange({ ...hotspot, target: { ...hotspot.target, entity: c ?? "" } })}
                            />
                        </Field>
                        <PointFields label="Stands at" field={`${at}.target.at`} value={hotspot.target.at} onChange={(at) => onChange({ ...hotspot, target: { ...hotspot.target, at } })} />
                        {byId.get(hotspot.target.entity)?.kind !== "object" && (
                            <>
                                <Field label="Rests" field={`${at}.target.pose`}>
                                    <select
                                        aria-label="Rests"
                                        className={inputClass}
                                        value={hotspot.target.pose ?? ""}
                                        onChange={(e) => {
                                            const { pose: _p, ...kept } = hotspot.target;
                                            const pose = POSES.find((p) => p === e.target.value);
                                            // A seat/seats goes only with sitting (schema 1.39/1.56/1.60); seated clip cannot combine with non-"sit" pose.
                                            const { seat: _s, seats: _ss, clip: _c, ...unseated } = kept;
                                            const { clip: _c2, ...withoutClip } = kept;
                                            const target =
                                                pose === undefined || pose === "sit"
                                                    ? kept
                                                    : isSeatedClip(pose)
                                                      ? withoutClip
                                                      : unseated;
                                            onChange({ ...hotspot, target: pose ? { ...target, pose } : target });
                                        }}
                                    >
                                        <option value="">standing</option>
                                        {POSES.map((p) => <option key={p} value={p}>{POSE_LABELS[p]}</option>)}
                                    </select>
                                </Field>
                                {(hotspot.target.pose === undefined || isSeatedPose(hotspot.target.pose)) && (
                                    <div className="space-y-2">
                                        {hotspot.target.seats === undefined ? (
                                            <Field label="Sits on the seat (the <id> of the scene's seat_<id> node)" field={`${at}.target.seat`}>
                                                <div className="flex items-center gap-1">
                                                    <Input
                                                        className="h-8 font-mono"
                                                        list={seatsListId}
                                                        aria-label="Seat"
                                                        placeholder="none"
                                                        value={hotspot.target.seat ?? ""}
                                                        onChange={(e) => {
                                                            const { seat: _s, clip: _c, ...target } = hotspot.target;
                                                            const keepClip = e.target.value || hotspot.target.pose === "sit" ? hotspot.target.clip : undefined;
                                                            onChange({
                                                                ...hotspot,
                                                                target: e.target.value
                                                                    ? { ...target, seat: e.target.value, ...(keepClip && { clip: keepClip }) }
                                                                    : { ...target, ...(keepClip && { clip: keepClip }) },
                                                            });
                                                        }}
                                                    />
                                                    <Button
                                                        variant="outline"
                                                        size="sm"
                                                        className="h-8 text-xs shrink-0"
                                                        onClick={() => {
                                                            const { seat, ...rest } = hotspot.target;
                                                            onChange({ ...hotspot, target: { ...rest, seats: seat ? [seat] : [] } });
                                                        }}
                                                    >
                                                        Use pool
                                                    </Button>
                                                </div>
                                            </Field>
                                        ) : (
                                            <Field label="Seat pool (comma-separated seat_<id> names)" field={`${at}.target.seats`}>
                                                <div className="flex items-center gap-1">
                                                    <Input
                                                        className="h-8 font-mono"
                                                        aria-label="Seats"
                                                        placeholder="seat-1, seat-2"
                                                        value={hotspot.target.seats.join(", ")}
                                                        onChange={(e) => onChange({ ...hotspot, target: { ...hotspot.target, seats: splitIds(e.target.value) } })}
                                                    />
                                                    <Button
                                                        variant="outline"
                                                        size="sm"
                                                        className="h-8 text-xs shrink-0"
                                                        onClick={() => {
                                                            const { seats, ...rest } = hotspot.target;
                                                            onChange({ ...hotspot, target: seats?.[0] ? { ...rest, seat: seats[0] } : rest });
                                                        }}
                                                    >
                                                        Single seat
                                                    </Button>
                                                </div>
                                            </Field>
                                        )}
                                        {(hotspot.target.seat !== undefined || hotspot.target.seats !== undefined || hotspot.target.pose === "sit") &&
                                            (hotspot.target.pose === undefined || hotspot.target.pose === "sit") && (
                                                <Field label="Seated clip" field={`${at}.target.clip`}>
                                                    <select
                                                        aria-label="Seated clip"
                                                        className={inputClass}
                                                        value={hotspot.target.clip ?? ""}
                                                        onChange={(e) => {
                                                            const { clip: _c, ...rest } = hotspot.target;
                                                            const clip = SEATED_CLIPS.find((c) => c === e.target.value) as SeatedClip | undefined;
                                                            onChange({ ...hotspot, target: clip ? { ...rest, clip } : rest });
                                                        }}
                                                    >
                                                        <option value="">sit idle</option>
                                                        {SEATED_CLIPS.map((c) => <option key={c} value={c}>{PATROL_CLIP_LABELS[c]}</option>)}
                                                    </select>
                                                </Field>
                                            )}
                                    </div>
                                )}
                                <Field label="Comes and goes by the door (while its present-when changes)" field={`${at}.target.via`}>
                                    <RefSelect label="Comes in by" value={hotspot.target.via} options={doors} names={namesOf(refs, "hotspots")} allowNone="(no door)" onChange={(via) => {
                                        const { via: _v, ...target } = hotspot.target;
                                        onChange({ ...hotspot, target: via ? { ...target, via } : target });
                                    }} />
                                </Field>
                                <div className="space-y-1.5" {...fieldProps(`${at}.target.visit`)}>
                                    <label className="flex items-center gap-2 text-xs">
                                        <input
                                            type="checkbox"
                                            aria-label="Comes and goes (visit)"
                                            checked={hotspot.target.visit !== undefined}
                                            onChange={(e) => {
                                                const { visit: _v, ...rest } = hotspot.target;
                                                const initial = doors[0] ? { via: doors[0] } : { from: hotspot.walkTo };
                                                onChange({ ...hotspot, target: e.target.checked ? { ...rest, visit: initial } : rest });
                                            }}
                                        />
                                        Comes and goes (visitor / group visit)
                                    </label>
                                    {hotspot.target.visit && (
                                        <div className="space-y-2 rounded-md border border-border p-2">
                                            <Field label="Visits: comes in and goes out by" field={`${at}.target.visit.via`}>
                                                <RefSelect label="Visits by" value={hotspot.target.visit.via} options={doors} names={namesOf(refs, "hotspots")} allowNone="(its from point)" onChange={(via) => {
                                                    const { via: _v, ...visit } = hotspot.target.visit!;
                                                    const next = via ? { ...visit, via } : visit.from ? visit : { ...visit, from: hotspot.walkTo };
                                                    onChange({ ...hotspot, target: { ...hotspot.target, visit: next } });
                                                }} />
                                            </Field>
                                            <div className="flex flex-wrap gap-2">
                                                <Field label="Stays (ms)">
                                                    <Input
                                                        type="number"
                                                        min={0}
                                                        step={1000}
                                                        className="h-8 w-24"
                                                        aria-label="Visit stayMs"
                                                        placeholder="45000"
                                                        value={hotspot.target.visit.stayMs ?? ""}
                                                        onChange={(e) => {
                                                            const { stayMs: _s, ...visit } = hotspot.target.visit!;
                                                            onChange({ ...hotspot, target: { ...hotspot.target, visit: e.target.value === "" ? visit : { ...visit, stayMs: Math.max(0, Number(e.target.value)) } } });
                                                        }}
                                                    />
                                                </Field>
                                                <Field label="Away (ms)">
                                                    <Input
                                                        type="number"
                                                        min={0}
                                                        step={1000}
                                                        className="h-8 w-24"
                                                        aria-label="Visit awayMs"
                                                        placeholder="30000"
                                                        value={hotspot.target.visit.awayMs ?? ""}
                                                        onChange={(e) => {
                                                            const { awayMs: _a, ...visit } = hotspot.target.visit!;
                                                            onChange({ ...hotspot, target: { ...hotspot.target, visit: e.target.value === "" ? visit : { ...visit, awayMs: Math.max(0, Number(e.target.value)) } } });
                                                        }}
                                                    />
                                                </Field>
                                            </div>
                                            <div className="space-y-1" {...fieldProps(`${at}.target.visit.with`)}>
                                                <span className="block text-xs font-medium text-text-muted">Visits with (group companions)</span>
                                                {(hotspot.target.visit.with ?? []).map((charId, wi) => (
                                                    <div key={wi} className="flex items-center gap-1">
                                                        <RefSelect
                                                            label={`Visit companion ${wi + 1}`}
                                                            value={charId}
                                                            options={[...new Set([...roomCompanionCharacters, ...refs.characters.filter((c) => c !== hotspot.target.entity)])]}
                                                            names={namesOf(refs, "characters")}
                                                            open="character"
                                                            onChange={(nextChar) => {
                                                                const list = replaceAt(hotspot.target.visit!.with ?? [], wi, nextChar ?? "");
                                                                onChange({ ...hotspot, target: { ...hotspot.target, visit: { ...hotspot.target.visit!, with: list } } });
                                                            }}
                                                        />
                                                        <Button
                                                            variant="ghost"
                                                            size="sm"
                                                            className="h-8 text-danger"
                                                            aria-label={`Remove visit companion ${wi + 1}`}
                                                            onClick={() => {
                                                                const list = (hotspot.target.visit!.with ?? []).filter((_, j) => j !== wi);
                                                                const { with: _w, ...visit } = hotspot.target.visit!;
                                                                onChange({ ...hotspot, target: { ...hotspot.target, visit: list.length ? { ...visit, with: list } : visit } });
                                                            }}
                                                        >
                                                            <Trash2 className="h-3.5 w-3.5" />
                                                        </Button>
                                                    </div>
                                                ))}
                                                <Button
                                                    variant="outline"
                                                    size="sm"
                                                    className="h-7 text-xs"
                                                    onClick={() => {
                                                        const existing = new Set(hotspot.target.visit!.with ?? []);
                                                        const candidate =
                                                            roomCompanionCharacters.find((c) => !existing.has(c)) ??
                                                            refs.characters.find((c) => c !== hotspot.target.entity && !existing.has(c)) ??
                                                            "";
                                                        onChange({
                                                            ...hotspot,
                                                            target: { ...hotspot.target, visit: { ...hotspot.target.visit!, with: [...(hotspot.target.visit!.with ?? []), candidate] } },
                                                        });
                                                    }}
                                                >
                                                    <Plus className="h-3.5 w-3.5 mr-1" /> Add companion
                                                </Button>
                                            </div>
                                        </div>
                                    )}
                                </div>
                                <Field label="Faces" field={`${at}.target.faces`}>
                                    <select
                                        aria-label="Faces"
                                        className={inputClass}
                                        value={typeof hotspot.target.faces === "object" ? "point" : "camera"}
                                        onChange={(e) => {
                                            const { faces: _f, ...target } = hotspot.target;
                                            onChange({ ...hotspot, target: e.target.value === "point" ? { ...target, faces: centroid(room.walkable) } : target });
                                        }}
                                    >
                                        <option value="camera">the camera</option>
                                        <option value="point">a point (turns to the player to talk, then back)</option>
                                    </select>
                                </Field>
                                {typeof hotspot.target.faces === "object" && (
                                    <PointFields label="Looks at" field={`${at}.target.faces`} value={hotspot.target.faces} onChange={(faces) => onChange({ ...hotspot, target: { ...hotspot.target, faces } })} />
                                )}
                                {(hotspot.target.seat !== undefined || hotspot.target.seats !== undefined || hotspot.target.pose === "lean" || hotspot.target.place !== undefined || hotspot.target.orders !== undefined) && (
                                    <div className="space-y-1.5 rounded-md border border-border p-2" role="group" aria-label="Customer orders" {...fieldProps(`${at}.target.orders`)}>
                                        <span className="block text-xs font-medium text-text-muted">Customer orders (table / bar service)</span>
                                        <div className="flex flex-wrap gap-2">
                                            <Field label="Place (optional; defaults to seat)" field={`${at}.target.place`}>
                                                <Input
                                                    className="h-8 w-32 font-mono"
                                                    list={placesListId}
                                                    aria-label="Customer place"
                                                    placeholder={hotspot.target.seat ?? "table-1"}
                                                    value={hotspot.target.place ?? ""}
                                                    onChange={(e) => {
                                                        const { place: _p, ...rest } = hotspot.target;
                                                        onChange({ ...hotspot, target: e.target.value ? { ...rest, place: e.target.value } : rest });
                                                    }}
                                                />
                                            </Field>
                                            <Field label="Orders (object ids, comma-separated)">
                                                <Input
                                                    className="h-8 w-44 font-mono"
                                                    aria-label="Customer orders"
                                                    placeholder="pint, plate-of-chips"
                                                    value={(hotspot.target.orders ?? []).join(", ")}
                                                    onChange={(e) => {
                                                        const orders = splitIds(e.target.value);
                                                        const { orders: _o, consumeMs: _c, ...rest } = hotspot.target;
                                                        onChange({
                                                            ...hotspot,
                                                            target: orders.length
                                                                ? { ...rest, orders, ...(hotspot.target.consumeMs !== undefined && { consumeMs: hotspot.target.consumeMs }) }
                                                                : rest,
                                                        });
                                                    }}
                                                />
                                            </Field>
                                            {(hotspot.target.orders?.length ?? 0) > 0 && (
                                                <Field label="Consume (ms)" field={`${at}.target.consumeMs`}>
                                                    <Input
                                                        type="number"
                                                        min={1}
                                                        step={1000}
                                                        className="h-8 w-24"
                                                        aria-label="Customer consumeMs"
                                                        placeholder="20000"
                                                        value={hotspot.target.consumeMs ?? ""}
                                                        onChange={(e) => {
                                                            const { consumeMs: _c, ...rest } = hotspot.target;
                                                            onChange({
                                                                ...hotspot,
                                                                target: e.target.value === "" ? rest : { ...rest, consumeMs: Math.max(1, Number(e.target.value)) },
                                                            });
                                                        }}
                                                    />
                                                </Field>
                                            )}
                                        </div>
                                    </div>
                                )}
                                {hotspot.target.patrol === undefined && (
                                    <div className="space-y-1.5" {...fieldProps(`${at}.target.serves`)}>
                                        <label className="flex items-center gap-2 text-xs">
                                            <input
                                                type="checkbox"
                                                aria-label="Serves tables or bar"
                                                checked={hotspot.target.serves !== undefined}
                                                onChange={(e) => {
                                                    const { serves: _s, ...rest } = hotspot.target;
                                                    onChange({
                                                        ...hotspot,
                                                        target: e.target.checked ? { ...rest, serves: { from: knownPlaces[0] ?? "hatch", tables: [knownPlaces[1] ?? "table-1"] } } : rest,
                                                    });
                                                }}
                                            />
                                            Serves tables / bar (replaces rounds)
                                        </label>
                                        {hotspot.target.serves && (
                                            <ServesFields
                                                serves={hotspot.target.serves}
                                                objects={refs.objects}
                                                objectNames={namesOf(refs, "objects")}
                                                placesListId={placesListId}
                                                onChange={(serves) => onChange({ ...hotspot, target: { ...hotspot.target, serves } })}
                                            />
                                        )}
                                    </div>
                                )}
                                {hotspot.target.serves === undefined && (
                                    <div {...fieldProps(`${at}.target.patrol`)}>
                                        <PatrolFields
                                            hotspot={hotspot}
                                            objects={refs.objects}
                                            objectNames={namesOf(refs, "objects")}
                                            characters={refs.characters}
                                            characterNames={namesOf(refs, "characters")}
                                            placesListId={placesListId}
                                            seatsListId={seatsListId}
                                            onChange={onChange}
                                        />
                                    </div>
                                )}
                            </>
                        )}
                    </>
                ) : (
                    <>
                        <Field label="Scene node" field={`${at}.target.node`}>
                            <Input className="h-8 font-mono" value={hotspot.target.node} onChange={(e) => onChange({ ...hotspot, target: { node: e.target.value } })} />
                        </Field>
                        <label className="flex items-center gap-2 text-xs" {...fieldProps(`${at}.door`)}>
                            <input
                                type="checkbox"
                                checked={hotspot.door === true}
                                aria-label="A door that opens"
                                onChange={(e) => {
                                    const { door: _d, ...rest } = hotspot;
                                    onChange(e.target.checked ? { ...rest, door: true } : rest);
                                }}
                            />
                            A door that opens (the scene needs leaf_{hotspot.target.node} and spawn_{hotspot.target.node})
                        </label>
                    </>
                )}
                <PointFields label="Walk to" field={`${at}.walkTo`} value={hotspot.walkTo} onChange={(walkTo) => onChange({ ...hotspot, walkTo })} />
            </Section>
            <Section title="Present when">
                <ConditionList
                    value={hotspot.presentWhen ?? []}
                    refs={refs}
                    field={`${at}.presentWhen`}
                    emptyText="Always there"
                    onChange={(presentWhen) => {
                        const { presentWhen: _p, ...rest } = hotspot;
                        onChange(presentWhen.length ? { ...rest, presentWhen } : rest);
                    }}
                />
            </Section>
            <Section title="Ranking board">
                <span className="flex flex-wrap items-center gap-2 text-xs text-text-muted" {...fieldProps(`${at}.board`)}>
                    Looking at it shows
                    <RefSelect label="Board" value={hotspot.board} options={refs.rankings} names={namesOf(refs, "rankings")} allowNone="(no ranking)" open="ranking" onChange={(board) => {
                        const { board: _b, size: _s, ...rest } = hotspot;
                        onChange(board === undefined ? rest : { ...rest, board, ...(hotspot.size !== undefined && { size: hotspot.size }) });
                    }} />
                    {hotspot.board !== undefined && (
                        <>
                            top
                            <Input aria-label="Places shown" type="number" min={1} className="h-7 w-16" value={hotspot.size ?? 10} onChange={(e) => {
                                const { size: _s, ...rest } = hotspot;
                                const size = Number(e.target.value);
                                onChange(e.target.value === "" || size === 10 ? rest : { ...rest, size });
                            }} />
                            places
                        </>
                    )}
                </span>
            </Section>
            <Section title="Interactions">
                <p className="text-xs text-text-muted">For each verb, the first interaction whose conditions hold runs.</p>
                {hotspot.interactions.map((interaction, i) => (
                    <InteractionFields
                        key={i}
                        index={i}
                        field={`${at}.interactions[${i}]`}
                        value={interaction}
                        refs={refs}
                        onChange={(next) => onChange({ ...hotspot, interactions: replaceAt(hotspot.interactions, i, next) })}
                        onRemove={() => onChange({ ...hotspot, interactions: hotspot.interactions.filter((_, j) => j !== i) })}
                    />
                ))}
                <div className="flex flex-wrap gap-2">
                    <Button variant="outline" size="sm" className="h-7 text-xs gap-1" onClick={() => onChange({ ...hotspot, interactions: [...hotspot.interactions, { verb: "look", effects: [{ say: "" }] }] })}>
                        <Plus className="h-3.5 w-3.5" /> Interaction
                    </Button>
                    {!exit && (
                        <Button
                            variant="outline"
                            size="sm"
                            className="h-7 text-xs gap-1"
                            onClick={() => onChange({ ...hotspot, interactions: [...hotspot.interactions, { verb: "go", effects: [{ goTo: refs.rooms.find((r) => r !== room.id) ?? "" }] }] })}
                        >
                            <Plus className="h-3.5 w-3.5" /> Make it an exit
                        </Button>
                    )}
                </div>
            </Section>
            <div className="flex gap-2">
                {onDuplicate && (
                    <Button variant="ghost" size="sm" className="flex-1" onClick={onDuplicate}>
                        <Copy className="h-4 w-4 mr-1.5" /> Duplicate hotspot
                    </Button>
                )}
                <Button variant="ghost" size="sm" className="flex-1 text-danger hover:text-danger-hover hover:bg-danger/10" onClick={onDelete}>
                    <Trash2 className="h-4 w-4 mr-1.5" /> Delete hotspot
                </Button>
            </div>
        </div>
    );
}
