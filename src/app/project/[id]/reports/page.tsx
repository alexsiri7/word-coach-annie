"use client";

import { use } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Bug } from "lucide-react";
import { Button } from "@/components/ui/button";
import { GameNav } from "@/components/game-editor/game-nav";
import { GameReports } from "@/components/game-editor/game-reports";

export default function ReportsPage({ params }: { params: Promise<{ id: string }> }) {
    const { id: projectId } = use(params);
    const router = useRouter();
    return (
        <div className="flex flex-col h-dvh overflow-hidden">
            <header className="flex items-center gap-3 px-4 py-2.5 border-b border-border bg-surface-raised flex-shrink-0">
                <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => router.push(`/project/${projectId}`)} aria-label="Back to project">
                    <ArrowLeft className="h-4 w-4" />
                </Button>
                <div className="flex items-center gap-2">
                    <Bug className="h-4 w-4 text-text-muted" />
                    <h1 className="text-sm font-medium">Reports</h1>
                </div>
            </header>
            <GameNav projectId={projectId} current="reports" />
            <div className="flex-1 min-h-0 overflow-y-auto">
                <GameReports projectId={projectId} />
            </div>
        </div>
    );
}
