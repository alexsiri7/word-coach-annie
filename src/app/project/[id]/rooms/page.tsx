"use client";

import { use, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, DoorOpen, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { GameNav } from "@/components/game-editor/game-nav";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { defaultFloor, exitsOf } from "@/components/room-editor/geometry";
import { ActPicker, ActTagsEditor, useActFilter } from "@/components/game-editor/act-filter";
import { editorHref } from "@/lib/game/editor-href";
import { errorMessage } from "@/lib/response-error";
import { apiPath } from "@/lib/api-path";
import { idProblem, type Model, type Room, type World } from "@/schemas/game-objects";

type Loaded = { rooms: Room[]; worlds: World[]; models: Model[] };

const selectClass = "h-9 w-full rounded-md border border-border bg-surface-raised px-2 text-sm text-text-primary";

export default function RoomsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = use(params);
  const router = useRouter();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const actFilter = useActFilter(projectId);

  useEffect(() => {
    let cancelled = false;
    const list = async <T,>(kind: string): Promise<T[]> => {
      const res = await fetch(apiPath`/api/projects/${projectId}/game/objects?kind=${kind}`);
      if (!res.ok) throw new Error(await errorMessage(res, "Could not load the rooms"));
      return ((await res.json()) as { objects: T[] }).objects;
    };
    Promise.all([list<Room>("room"), list<World>("world"), list<Model>("model")]).then(
      ([rooms, worlds, models]) => {
        if (!cancelled) setLoaded({ rooms, worlds, models });
      },
      (error: Error) => {
        if (!cancelled) setLoadError(error.message);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const shown = loaded?.rooms.filter((r) => actFilter.shows("room", r.id)) ?? [];
  const groups = loaded
    ? [
        ...loaded.worlds.map((w) => ({ id: w.id, name: w.name, start: w.start, rooms: shown.filter((r) => r.world === w.id) })).filter((g) => g.rooms.length > 0),
        ...(() => {
          const orphans = shown.filter((r) => !loaded.worlds.some((w) => w.id === r.world));
          return orphans.length ? [{ id: "", name: "No world", start: "", rooms: orphans }] : [];
        })(),
      ]
    : [];

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <header className="flex items-center gap-3 px-4 py-2.5 border-b border-border bg-surface-raised flex-shrink-0">
        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => router.push(`/project/${projectId}`)} aria-label="Back to project">
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div className="flex items-center gap-2">
          <DoorOpen className="h-4 w-4 text-text-muted" />
          <h1 className="text-sm font-medium">Rooms</h1>
        </div>
        <ActPicker filter={actFilter} className="ml-auto" />
        <Button size="sm" className={actFilter.acts.length ? "gap-1" : "ml-auto gap-1"} onClick={() => setCreating(true)} disabled={!loaded}>
          <Plus className="h-4 w-4" />
          New room
        </Button>
      </header>
      <GameNav projectId={projectId} current="rooms" />
      <div className="flex-1 overflow-y-auto p-4">
        {loadError ? (
          <p className="text-sm text-danger">{loadError}</p>
        ) : !loaded ? (
          <div className="flex justify-center text-text-muted">
            <div className="h-6 w-6 border-2 border-accent border-t-transparent rounded-full animate-spin" />
          </div>
        ) : loaded.rooms.length === 0 ? (
          <p className="text-sm text-text-muted">This game has no rooms yet.</p>
        ) : groups.length === 0 ? (
          <p className="text-sm text-text-muted">No rooms belong to this act.</p>
        ) : (
          <div className="max-w-2xl space-y-6">
            {groups.map((group) => (
              <section key={group.id || "none"}>
                <h2 className="text-xs font-semibold uppercase tracking-wide text-text-muted mb-1">{group.name}</h2>
                <ul className="divide-y divide-border">
                  {group.rooms.map((room) => {
                    const exits = exitsOf(room);
                    return (
                      <li key={room.id} className="flex items-center gap-2">
                        <Link href={editorHref(projectId, { kind: "room", id: room.id })} className="flex flex-1 min-w-0 items-center gap-3 py-2.5 px-2 rounded-md hover:bg-surface-raised">
                          <span className="flex-1 min-w-0">
                            <span className="block text-sm text-text-primary truncate">
                              {room.place.verb} {room.place.name}
                              {group.start === room.id && <span className="ml-2 text-[10px] uppercase tracking-wide text-accent">start</span>}
                            </span>
                            <span className="block text-xs text-text-muted truncate">
                              {room.id} · {room.hotspots.length} hotspots{exits.length > 0 && ` · exits to ${exits.map((e) => e.to).join(", ")}`}
                            </span>
                          </span>
                        </Link>
                        <ActTagsEditor filter={actFilter} kind="room" id={room.id} className="flex-shrink-0 max-w-[40%]" />
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>
      {loaded && (
        <NewRoomDialog
          open={creating}
          onOpenChange={setCreating}
          projectId={projectId}
          taken={loaded.rooms.map((r) => r.id)}
          worlds={loaded.worlds}
          sceneModels={loaded.models.filter((m) => m.kind === "scene").map((m) => m.id)}
          onCreated={(id) => router.push(editorHref(projectId, { kind: "room", id }))}
        />
      )}
    </div>
  );
}

function NewRoomDialog({ open, onOpenChange, projectId, taken, worlds, sceneModels, onCreated }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  taken: string[];
  worlds: World[];
  sceneModels: string[];
  onCreated: (id: string) => void;
}) {
  const [id, setId] = useState("");
  const [world, setWorld] = useState(worlds[0]?.id ?? "");
  const [model, setModel] = useState(sceneModels[0] ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const problem = idProblem(id) ?? (taken.includes(id) ? `There is already a room "${id}"` : null);
    if (problem) return setError(problem);
    setBusy(true);
    const room: Room = { id, world, model, label: id.toUpperCase(), place: { verb: "In", name: id }, hint: "", ...defaultFloor(), hotspots: [] };
    const res = await fetch(apiPath`/api/projects/${projectId}/game/objects/room/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(room),
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) return setError(res ? await errorMessage(res, "Could not create the room") : "Could not reach the server");
    onCreated(id);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New room</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3">
          <label className="block text-sm">
            <span className="block text-xs text-text-muted mb-1">Id</span>
            <Input value={id} onChange={(e) => setId(e.target.value)} placeholder="music-shop" autoFocus />
          </label>
          <label className="block text-sm">
            <span className="block text-xs text-text-muted mb-1">World</span>
            <select className={selectClass} value={world} onChange={(e) => setWorld(e.target.value)}>
              {worlds.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </label>
          <label className="block text-sm">
            <span className="block text-xs text-text-muted mb-1">Scene model</span>
            <select className={selectClass} value={model} onChange={(e) => setModel(e.target.value)}>
              {sceneModels.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </label>
          {error && <p className="text-xs text-danger">{error}</p>}
          <DialogFooter>
            <Button type="submit" disabled={busy || !id || !world || !model}>Create</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
