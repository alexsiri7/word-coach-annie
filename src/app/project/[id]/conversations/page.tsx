"use client";

import { use, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, MessagesSquare, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { GameNav } from "@/components/game-editor/game-nav";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ActPicker, ActTagsEditor, useActFilter } from "@/components/game-editor/act-filter";
import { editorHref } from "@/lib/game/editor-href";
import { errorMessage } from "@/lib/response-error";
import { apiPath } from "@/lib/api-path";
import { idProblem, type Character, type Conversation } from "@/schemas/game-objects";

type Loaded = { conversations: Conversation[]; characters: Character[] };

export default function ConversationsPage({ params }: { params: Promise<{ id: string }> }) {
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
      if (!res.ok) throw new Error(await errorMessage(res, "Could not load the conversations"));
      return ((await res.json()) as { objects: T[] }).objects;
    };
    Promise.all([list<Conversation>("conversation"), list<Character>("character")]).then(
      ([conversations, characters]) => {
        if (!cancelled) setLoaded({ conversations, characters });
      },
      (error: Error) => {
        if (!cancelled) setLoadError(error.message);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const shown = loaded?.conversations.filter((c) => actFilter.shows("conversation", c.id)) ?? [];
  const characterName = (id: string) => loaded?.characters.find((c) => c.id === id)?.name ?? id;

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <header className="flex items-center gap-3 px-4 py-2.5 border-b border-border bg-surface-raised flex-shrink-0">
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8"
          onClick={() => router.push(`/project/${projectId}`)}
          aria-label="Back to project"
        >
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div className="flex items-center gap-2">
          <MessagesSquare className="h-4 w-4 text-text-muted" />
          <h1 className="text-sm font-medium">Conversations</h1>
        </div>
        <ActPicker filter={actFilter} className="ml-auto" />
        <Button size="sm" className={actFilter.acts.length ? "gap-1" : "ml-auto gap-1"} onClick={() => setCreating(true)} disabled={!loaded}>
          <Plus className="h-4 w-4" />
          New conversation
        </Button>
      </header>
      <GameNav projectId={projectId} current="conversations" />
      <div className="flex-1 overflow-y-auto p-4">
        {loadError ? (
          <p className="text-sm text-danger">{loadError}</p>
        ) : !loaded ? (
          <div className="flex justify-center text-text-muted">
            <div className="h-6 w-6 border-2 border-accent border-t-transparent rounded-full animate-spin" />
          </div>
        ) : loaded.conversations.length === 0 ? (
          <p className="text-sm text-text-muted">This game has no conversations yet.</p>
        ) : shown.length === 0 ? (
          <p className="text-sm text-text-muted">No conversations belong to this act.</p>
        ) : (
          <ul className="max-w-2xl divide-y divide-border">
            {shown.map((conversation) => (
              <li key={conversation.id} className="flex items-center gap-3">
                <Link
                  href={editorHref(projectId, { kind: "conversation", id: conversation.id })}
                  className="flex flex-1 min-w-0 items-baseline justify-between gap-3 py-3 hover:text-accent"
                >
                  <span className="font-medium">{conversation.id}</span>
                  <span className="text-xs text-text-muted">
                    {characterName(conversation.character)} · {conversation.nodes.length} {conversation.nodes.length === 1 ? "node" : "nodes"}
                  </span>
                </Link>
                <ActTagsEditor filter={actFilter} kind="conversation" id={conversation.id} className="flex-shrink-0 max-w-[40%]" />
              </li>
            ))}
          </ul>
        )}
      </div>
      {loaded && (
        <NewConversationDialog
          open={creating}
          onOpenChange={setCreating}
          projectId={projectId}
          characters={loaded.characters}
          takenIds={loaded.conversations.map((c) => c.id)}
          onCreated={(id) => router.push(editorHref(projectId, { kind: "conversation", id }))}
        />
      )}
    </div>
  );
}

function NewConversationDialog({
  open,
  onOpenChange,
  projectId,
  characters,
  takenIds,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  characters: Character[];
  /** Saving a conversation replaces any with its id, so these are refused. */
  takenIds: string[];
  onCreated: (id: string) => void;
}) {
  const [id, setId] = useState("");
  const [character, setCharacter] = useState(characters[0]?.id ?? "");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const idError = id === "" ? null : (idProblem(id) ?? (takenIds.includes(id) ? `A conversation called "${id}" already exists` : null));
  const idErrorId = "conversation-id-error";

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setFormError(null);
    const conversation: Conversation = {
      id,
      character,
      entry: "start",
      nodes: [{ id: "start", type: "line", speaker: character, text: "", next: null }],
    };
    const res = await fetch(apiPath`/api/projects/${projectId}/game/objects/conversation/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(conversation),
    }).catch(() => null);
    setSaving(false);
    if (res?.ok) onCreated(id);
    else setFormError(res ? await errorMessage(res, "Could not create the conversation") : "Could not create the conversation");
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>New conversation</DialogTitle>
        </DialogHeader>
        {characters.length === 0 ? (
          <p className="text-sm text-text-muted">Add a character to the game first: a conversation belongs to one.</p>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="conversation-id" className="text-sm font-medium text-text-secondary">Id</label>
              <Input
                id="conversation-id"
                value={id}
                onChange={(e) => setId(e.target.value)}
                required
                autoFocus
                aria-invalid={idError !== null || undefined}
                aria-errormessage={idError ? idErrorId : undefined}
              />
              {idError && <p id={idErrorId} className="mt-1 text-sm text-danger">{idError}</p>}
            </div>
            <div>
              <label className="text-sm font-medium text-text-secondary">Character</label>
              <Select value={character} onValueChange={setCharacter}>
                <SelectTrigger aria-label="Character">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {characters.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {formError && <p className="text-sm text-danger">{formError}</p>}
            <DialogFooter>
              <Button type="submit" disabled={saving || id === "" || idError !== null}>
                {saving ? "Creating…" : "Create conversation"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
