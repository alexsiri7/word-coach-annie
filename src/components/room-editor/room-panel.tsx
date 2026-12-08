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
import { formatPath, GESTURES, idProblem, INTERACT_CLIPS, isEntityHotspot, isPatrolStop, PATROL_CLIPS, patrolPointAt, POSES, VERBS, type EntityHotspot, type FloorPoint, type Hotspot, type Interaction, type PatrolPoint, type PatrolStop, type PropStateChange, type Room, type RoomProp } from "@/schemas/game-objects";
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
    strum: "performing: strum", sing: "performing: sing", drum: "performing: drum", keys: "performing: keys",
    trumpet: "performing: trumpet", bass: "performing: bass", tambourine: "performing: tambourine", bongos: "performing: bongos",
};

/** What a character does with a prop at a stop of its rounds. */
type Carry = "" | "hold" | "putAway" | "putDown" | "pickUp";

/** What a clip of a character's rounds is called in a picker: use, pickup, lean, then the gestures (Punland schema 1.38). */
const PATROL_CLIP_LABELS: Record<(typeof PATROL_CLIPS)[number], string> = {
    use: "use (tidying, arranging)",
    pickup: "pickup (picking things up)",
    lean: "lean on a counter (the whole time)",
    ...(Object.fromEntries(GESTURES.map((g) => [g, `gesture: ${g}`])) as Record<(typeof GESTURES)[number], string>),
};

/** Where the character turns at a stop: the back of the room, the camera, or a point (Punland schema 1.38). */
type StopFacing = "" | "camera" | "point";

/**
 * A point of a character's rounds, kept a bare point until it has more to it: then a stop
 * (Punland #412) with its own clip or a seat (schema 1.39), where it faces (1.38), a prop held
 * (`hold`), put away (`putAway`), placed on a scene place (`putDown`, schema 1.45), picked up from
 * a place (`pickUp`, 1.45), or a state change on a standing prop (`propState`, 1.45).
 */
function withStop(
    point: PatrolPoint,
    stop: {
        clip?: (typeof PATROL_CLIPS)[number];
        carry: Carry;
        hold?: string;
        putDown?: RoomProp;
        pickUp?: string;
        propState?: PropStateChange;
        faces?: PatrolStop["faces"];
        seat?: string;
    },
): PatrolPoint {
    const at = patrolPointAt(point);
    const extra = {
        ...(stop.clip !== undefined && { clip: stop.clip }),
        ...(stop.faces !== undefined && { faces: stop.faces }),
        ...(stop.seat !== undefined && { seat: stop.seat }),
        ...(stop.carry === "hold" && { hold: stop.hold ?? "" }),
        ...(stop.carry === "putAway" && { putAway: true as const }),
        ...(stop.carry === "putDown" && stop.putDown !== undefined && { putDown: stop.putDown }),
        ...(stop.carry === "pickUp" && { pickUp: stop.pickUp ?? "" }),
        ...(stop.propState !== undefined && { propState: stop.propState }),
    };
    return Object.keys(extra).length ? { at, ...extra } : at;
}

/** Updates a RoomProp's optional becomes/afterMs pair together so neither is left orphaned. */
function withBecomes(prop: RoomProp, becomes: string, afterMs = prop.afterMs ?? 30000): RoomProp {
    const { becomes: _b, afterMs: _a, ...rest } = prop;
    return becomes ? { ...rest, becomes, afterMs } : rest;
}

function RoomPropInputs({
    prefix,
    value,
    objects,
    objectNames,
    onChange,
}: {
    prefix: string;
    value: RoomProp;
    objects: string[];
    objectNames?: Record<string, string>;
    onChange: (next: RoomProp) => void;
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
                    onChange(e.target.value ? { ...rest, state: e.target.value } : rest);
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

function StopFields({ index, point, objects, objectNames, onChange }: { index: number; point: PatrolPoint; objects: string[]; objectNames?: Record<string, string>; onChange: (p: PatrolPoint) => void }) {
    const stop = isPatrolStop(point) ? point : undefined;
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
        hold: stop?.hold,
        putDown: stop?.putDown,
        pickUp: stop?.pickUp,
        propState: stop?.propState,
        faces: stop?.faces,
        seat: stop?.seat,
    };
    const facing: StopFacing = stop?.faces === undefined ? "" : stop.faces === "camera" ? "camera" : "point";
    const sits = stop?.seat !== undefined;
    return (
        <div className="space-y-1 pl-2">
            <div className="flex flex-wrap items-end gap-1">
                <select
                    aria-label={`Point ${index + 1}: busy with`}
                    className={inputClass + " w-auto"}
                    value={sits ? "sit" : (stop?.clip ?? "")}
                    onChange={(e) => {
                        // A seat and a clip of its own don't go together (Punland schema 1.39).
                        if (e.target.value === "sit") onChange(withStop(point, { ...current, clip: undefined, seat: stop?.seat ?? "" }));
                        else onChange(withStop(point, { ...current, seat: undefined, clip: PATROL_CLIPS.find((c) => c === e.target.value) }));
                    }}
                >
                    <option value="">as at every point</option>
                    {PATROL_CLIPS.map((c) => <option key={c} value={c}>{PATROL_CLIP_LABELS[c]}</option>)}
                    <option value="sit">sits on a seat</option>
                </select>
                {sits && (
                    <Input
                        className="h-8 w-32 font-mono"
                        aria-label={`Point ${index + 1}: seat`}
                        placeholder="seat id"
                        title="The <id> of the scene's seat_<id> node; the point is the seat's front"
                        value={stop?.seat ?? ""}
                        onChange={(e) => onChange(withStop(point, { ...current, seat: e.target.value }))}
                    />
                )}
                <select
                    aria-label={`Point ${index + 1}: faces`}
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
                    aria-label={`Point ${index + 1}: carries`}
                    className={inputClass + " w-auto"}
                    value={carry}
                    onChange={(e) => {
                        const v = e.target.value;
                        const next: Carry = v === "hold" || v === "putAway" || v === "putDown" || v === "pickUp" ? v : "";
                        onChange(
                            withStop(point, {
                                ...current,
                                carry: next,
                                hold: next === "hold" ? (stop?.hold ?? objects[0] ?? "") : undefined,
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
                    <RefSelect label={`Point ${index + 1}: prop`} value={stop?.hold} options={objects} names={objectNames} open="object" onChange={(hold) => onChange(withStop(point, { ...current, hold: hold ?? "" }))} />
                )}
                {carry === "pickUp" && (
                    <Input
                        className="h-8 w-28 font-mono"
                        aria-label={`Point ${index + 1}: pickUp place`}
                        placeholder="place id"
                        title="The <id> of the scene's place_<id> node"
                        value={stop?.pickUp ?? ""}
                        onChange={(e) => onChange(withStop(point, { ...current, pickUp: e.target.value }))}
                    />
                )}
            </div>
            {carry === "putDown" && stop?.putDown && (
                <RoomPropInputs
                    prefix={`Point ${index + 1} putDown`}
                    value={stop.putDown}
                    objects={objects}
                    objectNames={objectNames}
                    onChange={(putDown) => onChange(withStop(point, { ...current, putDown }))}
                />
            )}
            <div className="flex flex-wrap items-center gap-1 text-xs text-text-muted">
                <label className="inline-flex items-center gap-1">
                    <input
                        type="checkbox"
                        aria-label={`Point ${index + 1}: changes prop state`}
                        checked={stop?.propState !== undefined}
                        onChange={(e) => onChange(withStop(point, { ...current, propState: e.target.checked ? { state: "empty", at: "" } : undefined }))}
                    />
                    sets prop state
                </label>
                {stop?.propState && (
                    <>
                        <Input
                            className="h-7 w-24 font-mono"
                            aria-label={`Point ${index + 1}: propState state`}
                            placeholder="state"
                            value={stop.propState.state}
                            onChange={(e) => onChange(withStop(point, { ...current, propState: { ...stop.propState!, state: e.target.value } }))}
                        />
                        <span>at</span>
                        <Input
                            className="h-7 w-28 font-mono"
                            aria-label={`Point ${index + 1}: propState place`}
                            placeholder="place id"
                            value={stop.propState.at}
                            onChange={(e) => onChange(withStop(point, { ...current, propState: { ...stop.propState!, at: e.target.value } }))}
                        />
                    </>
                )}
            </div>
        </div>
    );
}

/**
 * A character's rounds of the room (Punland's `patrol`, "Characters walk their rounds"): the
 * points it walks through from where it stands and back, how long it stands at each, and what it
 * busies itself with there. Left with no points, the character stands still. Each point can be a
 * stop with its own clip and a prop picked up or put down there (Punland #412).
 */
function PatrolFields({ hotspot, objects, objectNames, onChange }: { hotspot: EntityHotspot; objects: string[]; objectNames?: Record<string, string>; onChange: (h: EntityHotspot) => void }) {
    const patrol = hotspot.target.patrol;
    const set = (next: EntityHotspot["target"]["patrol"]) => {
        const { patrol: _p, ...target } = hotspot.target;
        onChange({ ...hotspot, target: next && next.path.length ? { ...target, patrol: next } : target });
    };
    const path = patrol?.path ?? [];
    return (
        <div className="space-y-2 rounded-md border border-border p-2" role="group" aria-label="Rounds">
            <p className="text-xs text-text-muted">
                {path.length
                    ? "Walks from where it stands through these points and back, round the furniture, and stops for the player."
                    : "Stands still. Add a point to have it walk rounds of the room."}
            </p>
            {path.map((point, i) => (
                <div key={i} className="space-y-1">
                    <div className="flex items-end gap-1">
                        <PointFields
                            label={`Point ${i + 1}`}
                            value={patrolPointAt(point)}
                            onChange={(p) => set({ ...patrol!, path: replaceAt(path, i, isPatrolStop(point) ? { ...point, at: p } : p) })}
                        />
                        <Button variant="ghost" size="sm" className="h-8 text-danger" aria-label={`Remove point ${i + 1}`} onClick={() => set({ ...patrol!, path: path.filter((_, j) => j !== i) })}>
                            <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                    </div>
                    <StopFields index={i} point={point} objects={objects} objectNames={objectNames} onChange={(p) => set({ ...patrol!, path: replaceAt(path, i, p) })} />
                    {isPatrolStop(point) && typeof point.faces === "object" && (
                        <PointFields
                            label={`Point ${i + 1} looks at`}
                            value={point.faces}
                            onChange={(faces) => set({ ...patrol!, path: replaceAt(path, i, { ...point, faces }) })}
                        />
                    )}
                </div>
            ))}
            <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                onClick={() => set({ ...(patrol ?? {}), path: [...path, path.length ? patrolPointAt(path.at(-1)!) : hotspot.target.at] })}
            >
                <Plus className="h-3.5 w-3.5 mr-1" /> Add a point to its rounds
            </Button>
            {path.length > 0 && (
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
            )}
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
    return (
        <div className="space-y-4">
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
                        <div key={i} className="flex items-start gap-1 rounded-md border border-border p-2" {...fieldProps(`props[${i}]`)}>
                            <RoomPropInputs
                                prefix={`Room prop ${i + 1}`}
                                value={prop}
                                objects={refs.objects}
                                objectNames={namesOf(refs, "objects")}
                                onChange={(next) => onChange({ ...room, props: replaceAt(room.props ?? [], i, next) })}
                            />
                            <Button
                                variant="ghost"
                                size="sm"
                                className="h-8 text-danger ml-auto"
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
    // The hotspot's path in the room, as the linter writes it.
    const at = formatPath(["hotspots", room.hotspots.indexOf(hotspot)], room);
    const exit = exitOf(hotspot);
    const byId = entities.state === "loaded" ? entities.byId : new Map<string, EntityRef>();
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
                                            // A seat goes only with sitting (Punland schema 1.39).
                                            const { seat: _s, ...unseated } = kept;
                                            const target = pose === undefined || pose === "sit" ? kept : unseated;
                                            onChange({ ...hotspot, target: pose ? { ...target, pose } : target });
                                        }}
                                    >
                                        <option value="">standing</option>
                                        {POSES.map((p) => <option key={p} value={p}>{POSE_LABELS[p]}</option>)}
                                    </select>
                                </Field>
                                {(hotspot.target.pose === undefined || hotspot.target.pose === "sit") && (
                                    <Field label="Sits on the seat (the <id> of the scene's seat_<id> node)" field={`${at}.target.seat`}>
                                        <Input
                                            className="h-8 font-mono"
                                            aria-label="Seat"
                                            placeholder="none"
                                            value={hotspot.target.seat ?? ""}
                                            onChange={(e) => {
                                                const { seat: _s, ...target } = hotspot.target;
                                                onChange({ ...hotspot, target: e.target.value ? { ...target, seat: e.target.value } : target });
                                            }}
                                        />
                                    </Field>
                                )}
                                <Field label="Comes and goes by the door (while its present-when changes)" field={`${at}.target.via`}>
                                    <RefSelect label="Comes in by" value={hotspot.target.via} options={doors} names={namesOf(refs, "hotspots")} allowNone="(no door)" onChange={(via) => {
                                        const { via: _v, ...target } = hotspot.target;
                                        onChange({ ...hotspot, target: via ? { ...target, via } : target });
                                    }} />
                                </Field>
                                {hotspot.target.visit && (
                                    <Field label="Visits: comes in and goes out by" field={`${at}.target.visit.via`}>
                                        <RefSelect label="Visits by" value={hotspot.target.visit.via} options={doors} names={namesOf(refs, "hotspots")} allowNone="(its from point)" onChange={(via) => {
                                            const { via: _v, ...visit } = hotspot.target.visit!;
                                            const next = via ? { ...visit, via } : visit.from ? visit : { ...visit, from: hotspot.walkTo };
                                            onChange({ ...hotspot, target: { ...hotspot.target, visit: next } });
                                        }} />
                                    </Field>
                                )}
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
                                <div {...fieldProps(`${at}.target.patrol`)}><PatrolFields hotspot={hotspot} objects={refs.objects} objectNames={namesOf(refs, "objects")} onChange={onChange} /></div>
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
