"use client";

import { ActPicker, useActFilter } from "@/components/game-editor/act-filter";
import { use } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Gamepad2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { GameNav } from "@/components/game-editor/game-nav";
import { ExportGameButton } from "@/components/game-editor/export-game-button";
import { EditorLinkProvider } from "@/components/game-editor/editor-link";
import { GameObjectsEditor } from "@/components/game-editor/game-objects-editor";
import { playLink } from "@/lib/game/play";
import { isGamePageKind } from "@/lib/game/editor-href";

export default function GameObjectsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = use(params);
  const router = useRouter();
  // The address (editorHref): ?kind=<kind>&id=<id> opens on that object; &field=<path> (a lint finding's) shows that field.
  const searchParams = useSearchParams();
  const kind = searchParams.get("kind");
  const actFilter = useActFilter(projectId);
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
          <Gamepad2 className="h-4 w-4 text-text-muted" />
          <h1 className="text-sm font-medium">Game objects</h1>
        </div>
        <ExportGameButton projectId={projectId} />
        <ActPicker filter={actFilter} />
        <Button variant="outline" size="sm" asChild>
          <a href={playLink(projectId)} target="_blank" rel="noopener noreferrer">
            Dev site
            <span className="sr-only">(opens in a new tab)</span>
          </a>
        </Button>
      </header>
      <GameNav projectId={projectId} current="objects" />
      <div className="flex-1 min-h-0">
        <EditorLinkProvider projectId={projectId}>
          <GameObjectsEditor projectId={projectId} initialKind={isGamePageKind(kind) ? kind : undefined} initialId={searchParams.get("id")} initialField={searchParams.get("field")} actFilter={actFilter} />
        </EditorLinkProvider>
      </div>
    </div>
  );
}
