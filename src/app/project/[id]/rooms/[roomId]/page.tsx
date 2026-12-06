"use client";

import { use, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, DoorOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { GameNav } from "@/components/game-editor/game-nav";
import { EditorLinkProvider } from "@/components/game-editor/editor-link";
import { RoomEditor } from "@/components/room-editor/room-editor";
import { editorHref } from "@/lib/game/editor-href";

const LEAVE_UNSAVED = "The last save failed, so your recent edits are not saved. Leave and lose them?";

/**
 * Makes the browser's own Back ask first while `unsaved`. A client-side history traversal fires no
 * `beforeunload` and cannot be cancelled, so an extra entry for this page is pushed and a Back off it
 * either restores it or carries on back. Returns whether the current entry is that extra one.
 */
function useConfirmBrowserBack(unsaved: boolean) {
  const unsavedNow = useRef(unsaved);
  // Whether the current history entry is the extra one this page pushed.
  const guarding = useRef(false);

  useEffect(() => {
    unsavedNow.current = unsaved;
    if (unsaved && !guarding.current) {
      window.history.pushState(null, "");
      guarding.current = true;
    }
  }, [unsaved]);

  useEffect(() => {
    const page = window.location.pathname;
    const onPopState = () => {
      if (!guarding.current) return;
      guarding.current = false;
      if (window.location.pathname !== page) return;
      if (unsavedNow.current && !window.confirm(LEAVE_UNSAVED)) {
        window.history.pushState(null, "");
        guarding.current = true;
      } else {
        window.history.back();
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  return guarding;
}

export default function RoomPage({ params }: { params: Promise<{ id: string; roomId: string }> }) {
  const { id: projectId, roomId: rawRoomId } = use(params);
  const roomId = decodeURIComponent(rawRoomId);
  const router = useRouter();
  // ?field=<path>, a lint finding's field: the editor shows it.
  const field = useSearchParams().get("field");
  const [saveFailed, setSaveFailed] = useState(false);
  const guarding = useConfirmBrowserBack(saveFailed);

  const back = () => {
    if (saveFailed && !window.confirm(LEAVE_UNSAVED)) return;
    // Taking the extra entry's place keeps it from turning a later Back into a dead press.
    const list = editorHref(projectId, { kind: "room" });
    if (guarding.current) router.replace(list);
    else router.push(list);
  };

  return (
    <div className="flex flex-col h-dvh overflow-hidden">
      <header className="flex items-center gap-3 px-4 py-2.5 border-b border-border bg-surface-raised flex-shrink-0">
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8"
          onClick={back}
          aria-label="Back to rooms"
        >
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div className="flex items-center gap-2">
          <DoorOpen className="h-4 w-4 text-text-muted" />
          <h1 className="text-sm font-medium">{roomId}</h1>
        </div>
      </header>
      <GameNav projectId={projectId} current="rooms" />
      <div className="flex-1 overflow-hidden">
        <EditorLinkProvider projectId={projectId}>
          <RoomEditor projectId={projectId} roomId={roomId} field={field} onFailedSaveChange={setSaveFailed} />
        </EditorLinkProvider>
      </div>
    </div>
  );
}
