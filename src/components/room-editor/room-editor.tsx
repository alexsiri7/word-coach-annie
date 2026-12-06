"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PlayInGameButton, type PreparePlay } from "@/components/game-editor/play-in-game";
import { useGameRefs } from "@/components/game-editor/use-game-refs";
import { useFieldFocus } from "@/components/game-editor/field-focus";
import { duplicateHotspot } from "@/lib/game/duplicate";
import { fieldListId } from "@/lib/game/field-path";
import { errorMessage } from "@/lib/response-error";
import { floorProblem, isOnFloor, pointLabel, roomUnits } from "@/lib/game/floor";
import { entityRefs, hotspotName } from "@/lib/game/hotspot-names";
import { locationSlugs } from "@/lib/location-snapshots/slug";
import { isEntityHotspot, parseGameObject, type Character, type FloorPoint, type Hotspot, type Model, type Prop, type Room } from "@/schemas/game-objects";
import { RoomOverview } from "./room-overview";
import { RoomCanvas, type Background, type Handle } from "./room-canvas";
import { EntitiesStatus, HotspotFields, RoomFields, type Entities } from "./room-panel";
import { exitsOf, insertCorner, locationGuesses, newHotspot, removeCorner, replaceAt } from "./geometry";
import { objectVersion, savedObject } from "@/lib/game/object-version";

const AUTOSAVE_MS = 800;
const RATE_LIMIT_RETRIES = 3;

type SaveState = "saved" | "unsaved" | "saving" | "invalid";
const SAVE_LABELS: Record<SaveState, string> = { saved: "Saved", unsaved: "Unsaved changes", saving: "Saving…", invalid: "Not saved: fix the problem" };

type Load = { state: "loading" } | { state: "failed"; message: string } | { state: "missing" } | { state: "loaded" };

interface Location {
    id: string;
    name: string;
}

const backgroundKey = (projectId: string, roomId: string) => `annie.roomBackground.${projectId}.${roomId}`;

function readStored(key: string): string | null {
    try {
        return window.localStorage.getItem(key);
    } catch {
        return null;
    }
}

function writeStored(key: string, value: string) {
    try {
        window.localStorage.setItem(key, value);
    } catch {
        // A per-viewer convenience only.
    }
}

/** A game's objects of one kind, or an error naming them as the editor does (`what`). */
async function listObjects<T>(projectId: string, kind: string, what: string): Promise<T[]> {
    const res = await fetch(`/api/projects/${projectId}/game/objects?kind=${kind}`);
    if (!res.ok) throw new Error(await errorMessage(res, `Could not load the game's ${what}`));
    return ((await res.json()) as { objects: T[] }).objects;
}

/** What is wrong with the room as it stands, checked as the app saves it: the floor's corner first, then the schema's. */
export function roomProblem(room: Room): { message: string; corner?: number } | null {
    const floor = floorProblem(room.walkable);
    if (floor) return floor;
    if (!isOnFloor(room.start, room.walkable)) return { message: `the start point ${pointLabel(room.start)} is off the floor` };
    const parsed = parseGameObject("room", room);
    return parsed.success ? null : { message: parsed.error };
}

interface RoomEditorProps {
    projectId: string;
    roomId: string;
    /** A lint finding's field in the room (issue 1822): its hotspot opens and the field shows. */
    field?: string | null;
    onFailedSaveChange?: (failed: boolean) => void;
}

/**
 * A game room drawn over its latest snapshot: drag the floor, the start point and the hotspots'
 * points, and edit the room's and the selected hotspot's fields beside it. Edits save shortly
 * after they are made, once the room is valid; a refusal from the server stays on show.
 */
export function RoomEditor({ projectId, roomId, field = null, onFailedSaveChange }: RoomEditorProps) {
    const [load, setLoad] = useState<Load>({ state: "loading" });
    const [room, setRoom] = useState<Room | null>(null);
    const [sceneModels, setSceneModels] = useState<string[]>([]);
    const [rooms, setRooms] = useState<Room[]>([]);
    const [entities, setEntities] = useState<Entities>({ state: "loading" });
    const [entitiesTry, setEntitiesTry] = useState(0);
    const [locations, setLocations] = useState<Location[]>([]);
    const [locationId, setLocationId] = useState<string | null>(null);
    const [background, setBackground] = useState<Background | null>(null);
    const [selected, setSelected] = useState<string | null>(null);
    /** The linked field whose hotspot (or the room's own fields) has been opened. */
    const [openedField, setOpenedField] = useState<string | null>(null);
    const [saveState, setSaveState] = useState<SaveState>("saved");
    const [saveError, setSaveError] = useState<string | null>(null);
    const { refs } = useGameRefs(projectId);

    const latest = useRef<Room | null>(null);
    /** The LOCATION story object Annie links the room to, if any. */
    const linkedLocation = useRef<string | null>(null);
    const [linked, setLinked] = useState(false);
    const autosave = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const queue = useRef<Promise<void>>(Promise.resolve());
    // The version of the room as last loaded or saved: sent with a save, so one made from an older
    // copy than the stored room is refused instead of overwriting it.
    const base = useRef<string | null>(null);
    /** Why the last save failed, for a play to check after the saves queued before it. */
    const lastSaveError = useRef<string | null>(null);

    useEffect(() => {
        onFailedSaveChange?.(saveError !== null);
    }, [saveError, onFailedSaveChange]);

    useEffect(() => {
        let cancelled = false;
        Promise.all([listObjects<Room & { storyObjectId?: string | null }>(projectId, "room", "rooms"), listObjects<Model>(projectId, "model", "models")]).then(
            ([rooms, models]) => {
                if (cancelled) return;
                const read = rooms.find((r) => r.id === roomId);
                setSceneModels(models.filter((m) => m.kind === "scene").map((m) => m.id));
                setRooms(rooms);
                if (!read) return setLoad({ state: "missing" });
                // storyObjectId is derived on read (the location that holds the room); a save ignores it.
                const { storyObjectId, ...found } = read;
                linkedLocation.current = storyObjectId ?? null;
                latest.current = found;
                base.current = objectVersion("room", found as unknown as Record<string, unknown>);
                setRoom(found);
                setLoad({ state: "loaded" });
            },
            (error: Error) => {
                if (!cancelled) setLoad({ state: "failed", message: error.message });
            },
        );
        return () => {
            cancelled = true;
        };
    }, [projectId, roomId]);

    // Only an entity hotspot's name and its pick of character or prop need these, so a failure to
    // load them leaves the rest of the room editable.
    useEffect(() => {
        let cancelled = false;
        setEntities({ state: "loading" });
        Promise.all([listObjects<Character>(projectId, "character", "characters"), listObjects<Prop>(projectId, "object", "props")]).then(
            ([characters, props]) => {
                if (cancelled) return;
                setEntities({ state: "loaded", byId: entityRefs(characters, props) });
            },
            (error: Error) => {
                if (!cancelled) setEntities({ state: "failed", message: error.message, retry: () => setEntitiesTry((n) => n + 1) });
            },
        );
        return () => {
            cancelled = true;
        };
    }, [projectId, entitiesTry]);

    // The location the room depicts: Annie's link when it has one; otherwise the viewer's choice, else a guess from its place.
    useEffect(() => {
        const room = latest.current;
        if (load.state !== "loaded" || !room) return;
        if (linkedLocation.current) {
            setLinked(true);
            setLocationId(linkedLocation.current);
            return;
        }
        let cancelled = false;
        (async () => {
            const res = await fetch(`/api/projects/${projectId}/story-objects?type=LOCATION&limit=200`).catch(() => null);
            if (!res?.ok || cancelled) return;
            const body = (await res.json()) as { data?: Location[] };
            const all = Array.isArray(body?.data) ? body.data : [];
            setLocations(all);
            const stored = readStored(backgroundKey(projectId, roomId));
            if (stored !== null && (stored === "" || all.some((l) => l.id === stored))) return setLocationId(stored || null);
            const slugs = locationSlugs(all);
            const guess = locationGuesses(room).map((slug) => slugs.get(slug)).find(Boolean);
            setLocationId(guess ?? null);
        })();
        return () => {
            cancelled = true;
        };
        // The guess is made once, from the room as loaded.
    }, [projectId, roomId, load.state]);

    useEffect(() => {
        setBackground(null);
        if (!locationId) return;
        let cancelled = false;
        (async () => {
            const res = await fetch(`/api/story-objects/${locationId}/snapshots`).catch(() => null);
            if (!res?.ok || cancelled) return;
            const body = (await res.json()) as { data?: { id: string; width: number; height: number }[] };
            const newest = body?.data?.[0];
            if (!newest || cancelled) return;
            // The outlines are in the snapshot itself; without them the picture still shows.
            const detail = await fetch(`/api/location-snapshots/${newest.id}`).catch(() => null);
            const read = detail?.ok ? ((await detail.json().catch(() => null)) as { things?: Background["things"] } | null) : null;
            if (cancelled) return;
            const things = Array.isArray(read?.things) ? read.things : [];
            setBackground({ url: `/api/location-snapshots/${newest.id}/file`, width: newest.width, height: newest.height, things });
        })();
        return () => {
            cancelled = true;
        };
    }, [locationId]);

    const put = useCallback(
        (doc: Room) =>
            fetch(`/api/projects/${projectId}/game/objects/room/${encodeURIComponent(doc.id)}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json", ...(base.current ? { "If-Match": `"${base.current}"` } : {}) },
                body: JSON.stringify(doc),
                keepalive: true,
            }),
        [projectId],
    );

    // One save at a time, in order; a save sends the whole room, so only the newest queued one goes.
    const save = useCallback(
        (doc: Room) => {
            queue.current = queue.current.then(async () => {
                if (latest.current !== doc) return;
                setSaveState("saving");
                let res = await put(doc).catch(() => null);
                for (let retry = 0; res?.status === 429 && retry < RATE_LIMIT_RETRIES; retry++) {
                    const seconds = Number(res.headers.get("Retry-After") ?? undefined);
                    await new Promise((r) => setTimeout(r, (Number.isFinite(seconds) ? seconds : 1) * 1000));
                    if (latest.current !== doc) return;
                    res = await put(doc).catch(() => null);
                }
                if (res?.status === 409) {
                    // Changed elsewhere since it was loaded: show the stored room, and drop this edit.
                    const body = (await res.json().catch(() => null)) as { error?: string; object?: Room } | null;
                    if (body?.object) {
                        const { storyObjectId: _derived, ...fresh } = body.object as Room & { storyObjectId?: string | null };
                        base.current = objectVersion("room", fresh as unknown as Record<string, unknown>);
                        latest.current = fresh;
                        setRoom(fresh);
                    }
                    lastSaveError.current = `${body?.error ?? "The room was changed elsewhere"}. The latest version is shown now: make your change again.`;
                    setSaveError(lastSaveError.current);
                    setSaveState("saved");
                    return;
                }
                if (res?.ok) {
                    const saved = await savedObject(res);
                    if (saved) base.current = objectVersion("room", saved);
                    lastSaveError.current = null;
                    setSaveError(null);
                    setSaveState(latest.current === doc ? "saved" : "unsaved");
                } else {
                    lastSaveError.current = res ? await errorMessage(res, `the server answered ${res.status}`) : "could not reach the server";
                    setSaveError(lastSaveError.current);
                    setSaveState("unsaved");
                }
            });
        },
        [put],
    );

    useEffect(() => () => clearTimeout(autosave.current), []);

    // A linked field in a hotspot opens that hotspot; any other, the room's own fields.
    useEffect(() => {
        const r = latest.current;
        if (load.state !== "loaded" || !r || !field || openedField === field) return;
        const id = fieldListId(field, "hotspots");
        // The linter names a hotspot without an id by its place.
        const hotspot = id === null ? undefined : r.hotspots.find((h) => h.id === id) ?? (/^\d+$/.test(id) ? r.hotspots[Number(id)] : undefined);
        setSelected(hotspot?.id ?? null);
        setOpenedField(field);
    }, [load.state, field, openedField]);
    useFieldFocus(field, field !== null && openedField === field);

    /** Before a play: the room as it stands saved, then a new game in it. */
    const preparePlay = useCallback<PreparePlay>(async () => {
        clearTimeout(autosave.current);
        const doc = latest.current;
        if (!doc) return { problem: "the room has not loaded" };
        const invalid = roomProblem(doc);
        if (invalid) return { problem: `fix the room first: ${invalid.message}` };
        save(doc);
        await queue.current;
        if (lastSaveError.current) return { problem: `the room is not saved: ${lastSaveError.current}` };
        return { start: { room: doc.id } };
    }, [save]);

    const problem = useMemo(() => (room ? roomProblem(room) : null), [room]);
    const nameOf = useMemo(() => {
        const names = new Map(entities.state === "loaded" ? [...entities.byId].map(([id, entity]) => [id, entity.name]) : []);
        return (h: Hotspot) => hotspotName(h, names);
    }, [entities]);

    const update = useCallback(
        (next: Room) => {
            latest.current = next;
            setRoom(next);
            clearTimeout(autosave.current);
            if (roomProblem(next)) return setSaveState("invalid");
            setSaveState("unsaved");
            autosave.current = setTimeout(() => save(next), AUTOSAVE_MS);
        },
        [save],
    );

    const move = useCallback(
        (handle: Handle, to: FloorPoint) => {
            const r = latest.current;
            if (!r) return;
            const withHotspot = (id: string, change: (h: Hotspot) => Hotspot) =>
                update({ ...r, hotspots: r.hotspots.map((h) => (h.id === id ? change(h) : h)) });
            switch (handle.type) {
                case "corner": return update({ ...r, walkable: replaceAt(r.walkable, handle.index, to) });
                case "start": return update({ ...r, start: to });
                case "walkTo": return withHotspot(handle.hotspot, (h) => ({ ...h, walkTo: to }));
                case "at": return withHotspot(handle.hotspot, (h) => ("entity" in h.target ? { ...h, target: { ...h.target, at: to } } : h));
            }
        },
        [update],
    );

    if (load.state === "loading") {
        return (
            <div className="flex justify-center p-8 text-text-muted">
                <div className="h-6 w-6 border-2 border-accent border-t-transparent rounded-full animate-spin" />
            </div>
        );
    }
    if (load.state === "failed") return <p className="p-4 text-sm text-danger">{load.message}</p>;
    if (load.state === "missing" || !room) return <p className="p-4 text-sm text-text-muted">This game has no room &quot;{roomId}&quot;.</p>;

    const hotspot = room.hotspots.find((h) => h.id === selected) ?? null;
    const exits = exitsOf(room);

    return (
        // The picture stays in view while the panel scrolls: side by side, each column scrolls on
        // its own; stacked (narrow screens), the picture sticks to the top over the panel.
        <div className="flex flex-col lg:flex-row h-full overflow-y-auto lg:overflow-hidden">
            <div className="sticky top-0 z-10 bg-surface lg:static lg:flex-1 min-w-0 lg:overflow-y-auto p-3 space-y-2" data-testid="room-stage">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className={saveState === "saved" ? "text-text-muted" : saveState === "invalid" ? "text-danger" : "text-text-secondary"} data-testid="room-save-state">
                        {SAVE_LABELS[saveState]}
                    </span>
                    <PlayInGameButton projectId={projectId} label="Play this room in the game" prepare={preparePlay} />
                    {!linked && <label className="ml-auto inline-flex items-center gap-1 text-text-muted">
                        Picture from
                        <select
                            aria-label="Background location"
                            value={locationId ?? ""}
                            onChange={(e) => {
                                setLocationId(e.target.value || null);
                                writeStored(backgroundKey(projectId, roomId), e.target.value);
                            }}
                            className="h-7 max-w-48 rounded-md border border-border bg-surface-raised px-2 text-xs text-text-primary"
                        >
                            <option value="">(no picture: grid)</option>
                            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                        </select>
                    </label>}
                    <Button
                        variant="outline"
                        size="sm"
                        className={`h-7 text-xs gap-1 ${linked ? "ml-auto" : ""}`}
                        onClick={() => {
                            const h = newHotspot(room);
                            update({ ...room, hotspots: [...room.hotspots, h] });
                            setSelected(h.id);
                        }}
                    >
                        <Plus className="h-3.5 w-3.5" /> Add hotspot
                    </Button>
                </div>
                {(problem || saveError) && (
                    <p role="alert" className="text-xs text-danger" data-testid="room-problem">
                        {problem ? problem.message : `Not saved: ${saveError}`}
                    </p>
                )}
                {room.hotspots.some(isEntityHotspot) && <EntitiesStatus entities={entities} />}
                <RoomCanvas
                    room={room}
                    background={background}
                    selectedHotspot={selected}
                    nameOf={nameOf}
                    badCorner={problem?.corner}
                    onMove={move}
                    onSelectHotspot={setSelected}
                    onSplitEdge={(i) => update({ ...room, walkable: insertCorner(room.walkable, i) })}
                />
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-text-muted">
                    <span><span className="inline-block h-2 w-2 rounded-full bg-[#34d399] mr-1" />floor</span>
                    <span><span className="inline-block h-2 w-2 rounded-full bg-[#f472b6] mr-1" />start</span>
                    <span><span className="inline-block h-2 w-2 rounded-full bg-[#fbbf24] mr-1" />hotspot (circle: walk to, diamond: character or prop)</span>
                    <span><span className="inline-block h-2 w-2 rounded-full bg-[#60a5fa] mr-1" />exit</span>
                </div>
                {roomUnits(room) === "metres" && background && (
                    <figure className="max-w-sm space-y-1" data-testid="room-eye-level">
                        <img src={background.url} alt={`Room ${room.id} from the camera`} className="block w-full rounded-md border border-border" />
                        <figcaption className="text-[11px] text-text-muted">
                            From the camera, as the game last showed it: for reference. Place points on the floor plan above.
                        </figcaption>
                    </figure>
                )}
                {room.walkable.length > 3 && (
                    <div className="flex flex-wrap items-center gap-1 text-xs text-text-muted">
                        Remove a corner:
                        {room.walkable.map((p, i) => (
                            <button
                                key={i}
                                type="button"
                                className="rounded border border-border px-1.5 py-0.5 hover:border-danger hover:text-danger"
                                aria-label={`Remove floor corner ${i + 1}`}
                                onClick={() => update({ ...room, walkable: removeCorner(room.walkable, i) })}
                            >
                                {i + 1}
                            </button>
                        ))}
                    </div>
                )}
                <ul className="flex flex-wrap gap-1.5" aria-label="Hotspots">
                    {room.hotspots.map((h) => (
                        <li key={h.id}>
                            <button
                                type="button"
                                onClick={() => setSelected(h.id === selected ? null : h.id)}
                                aria-pressed={h.id === selected}
                                className={`rounded-full border px-2.5 py-0.5 text-xs ${h.id === selected ? "border-accent bg-accent/10 text-accent" : "border-border text-text-secondary hover:border-accent"}`}
                            >
                                {nameOf(h)}
                                {exits.find((e) => e.hotspot === h.id) && <span className="text-text-muted"> → {exits.find((e) => e.hotspot === h.id)!.to}</span>}
                            </button>
                        </li>
                    ))}
                </ul>
            </div>
            <aside className="lg:w-[26rem] lg:border-l border-t lg:border-t-0 border-border lg:overflow-y-auto p-3 bg-surface" data-testid="room-panel">
                {hotspot ? (
                    <HotspotFields
                        hotspot={hotspot}
                        room={room}
                        refs={refs}
                        entities={entities}
                        onChange={(h) => update({ ...room, hotspots: room.hotspots.map((old) => (old.id === hotspot.id ? h : old)) })}
                        onRename={(id) => {
                            update({ ...room, hotspots: room.hotspots.map((old) => (old.id === hotspot.id ? { ...old, id } : old)) });
                            setSelected(id);
                        }}
                        onDelete={() => {
                            update({ ...room, hotspots: room.hotspots.filter((old) => old.id !== hotspot.id) });
                            setSelected(null);
                        }}
                        onDuplicate={() => {
                            const copied = duplicateHotspot(room, hotspot.id);
                            if (!copied) return;
                            update(copied.room);
                            setSelected(copied.hotspot.id);
                        }}
                    />
                ) : (
                    <>
                        <RoomOverview room={room} rooms={rooms} />
                        <RoomFields room={room} refs={refs} sceneModels={sceneModels} onChange={update} />
                    </>
                )}
            </aside>
        </div>
    );
}
