"use client";

import { ActPicker, useActFilter } from "@/components/game-editor/act-filter";
import { use } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Clapperboard } from "lucide-react";
import { Button } from "@/components/ui/button";
import { GameNav } from "@/components/game-editor/game-nav";
import { CutsceneEditor } from "@/components/game-editor/cutscene-editor";
import { EditorLinkProvider } from "@/components/game-editor/editor-link";
import { cutsceneAddress } from "@/lib/game/editor-href";

export default function CutscenesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = use(params);
  const router = useRouter();
  // The address (editorHref): ?owner=room:<id> or character:<id>, and &scene=<n>.
  const searchParams = useSearchParams();
  const { owner, scene } = cutsceneAddress(searchParams.get("owner"), searchParams.get("scene"));
  const actFilter = useActFilter(projectId);
  return (
    <div className="flex flex-col h-full overflow-hidden">
      <header className="flex items-center gap-3 px-4 py-2.5 border-b border-border bg-surface-raised flex-shrink-0">
        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => router.push(`/project/${projectId}`)} aria-label="Back to project">
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div className="flex items-center gap-2">
          <Clapperboard className="h-4 w-4 text-text-muted" />
          <h1 className="text-sm font-medium">Cutscenes</h1>
        </div>
        <ActPicker filter={actFilter} className="ml-auto" />
      </header>
      <GameNav projectId={projectId} current="cutscenes" />
      <div className="flex-1 overflow-hidden">
        <EditorLinkProvider projectId={projectId}>
          <CutsceneEditor projectId={projectId} owner={owner && `${owner.kind}:${owner.id}`} scene={scene} actFilter={actFilter} />
        </EditorLinkProvider>
      </div>
    </div>
  );
}
