"use client";

import { use } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Gamepad2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ExportGameButton } from "@/components/game-editor/export-game-button";
import { GameObjectsEditor, isEditableKind } from "@/components/game-editor/game-objects-editor";

/** `?kind=&id=` open the editor on that object, as the game landing's check summary links it. */
export default function GameObjectsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ kind?: string; id?: string }>;
}) {
  const { id: projectId } = use(params);
  const { kind, id } = use(searchParams);
  const router = useRouter();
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
        <Button variant="outline" size="sm" onClick={() => router.push(`/project/${projectId}/dev-site`)}>
          Dev site
        </Button>
      </header>
      <div className="flex-1 min-h-0">
        <GameObjectsEditor projectId={projectId} initialKind={isEditableKind(kind) ? kind : undefined} initialId={id} />
      </div>
    </div>
  );
}
