"use client";

import { use } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Puzzle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { GameNav } from "@/components/game-editor/game-nav";
import { EditorLinkProvider } from "@/components/game-editor/editor-link";
import { ActPicker, useActFilter } from "@/components/game-editor/act-filter";
import { PuzzleEditor } from "@/components/puzzle-editor/puzzle-editor";

export default function PuzzlesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = use(params);
  const router = useRouter();
  // The address (editorHref): ?id=<puzzle> focuses that puzzle.
  const puzzleId = useSearchParams().get("id");
  const actFilter = useActFilter(projectId);
  return (
    <div className="flex flex-col h-dvh overflow-hidden">
      <header className="flex items-center gap-3 px-4 py-2.5 border-b border-border bg-surface-raised flex-shrink-0">
        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => router.push(`/project/${projectId}`)} aria-label="Back to project">
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div className="flex items-center gap-2">
          <Puzzle className="h-4 w-4 text-text-muted" />
          <h1 className="text-sm font-medium">Puzzle chart</h1>
        </div>
        <ActPicker filter={actFilter} className="ml-auto" />
      </header>
      <GameNav projectId={projectId} current="puzzles" />
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        <EditorLinkProvider projectId={projectId}>
          <PuzzleEditor projectId={projectId} puzzleId={puzzleId} actFilter={actFilter} />
        </EditorLinkProvider>
      </div>
    </div>
  );
}
