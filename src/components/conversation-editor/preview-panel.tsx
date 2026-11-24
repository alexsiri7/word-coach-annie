"use client";

import { useMemo, useState } from "react";
import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { UserFacingError } from "@/lib/controllers/errors";
import { previewConversation, type PreviewResult, type PreviewStep } from "@/lib/game/dialogue";
import { FALLBACK, type Conversation } from "@/schemas/game-objects";

interface PreviewPanelProps {
    conversation: Conversation;
    protagonist?: string;
    characterNames: ReadonlyMap<string, string>;
}

/** Plays the graph being edited without the AI: the author picks each choice and each improv node's outcome. */
export function PreviewPanel({ conversation, protagonist, characterNames }: PreviewPanelProps) {
    const [steps, setSteps] = useState<PreviewStep[]>([]);
    const played = useMemo((): { result: PreviewResult } | { error: string } => {
        try {
            return { result: previewConversation(conversation, steps, { items: [], protagonist }) };
        } catch (error) {
            if (error instanceof UserFacingError) return { error: error.message };
            throw error;
        }
    }, [conversation, steps, protagonist]);
    const take = (step: PreviewStep) => setSteps((s) => [...s, step]);

    return (
        <section aria-label="Preview" className="space-y-3 text-sm" data-testid="conversation-preview">
            <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-text-muted">Preview, without the AI</span>
                <Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs" onClick={() => setSteps([])}>
                    <RotateCcw className="h-3.5 w-3.5" />
                    Restart
                </Button>
            </div>
            {"error" in played ? (
                <p role="alert" className="text-xs text-danger">{played.error}</p>
            ) : (
                <>
                    <ol className="space-y-2">
                        {played.result.transcript.map((line, i) => (
                            <li key={i}>
                                <span className="block text-[11px] font-medium text-text-muted">{characterNames.get(line.speaker) ?? line.speaker}</span>
                                {line.text}
                            </li>
                        ))}
                    </ol>
                    {played.result.effects.length > 0 && (
                        <ul className="space-y-0.5 font-mono text-[11px] text-text-muted" aria-label="Effects applied">
                            {played.result.effects.map((effect, i) => <li key={i}>{JSON.stringify(effect)}</li>)}
                        </ul>
                    )}
                    {played.result.awaiting?.kind === "choice" && (
                        <div className="flex flex-col gap-1.5">
                            {played.result.awaiting.options.map((option) => (
                                <Button key={option.index} variant="outline" size="sm" className="justify-start" onClick={() => take({ choose: option.index })}>
                                    {option.text || `Option ${option.index + 1}`}
                                </Button>
                            ))}
                        </div>
                    )}
                    {played.result.awaiting?.kind === "improv" && (
                        <div className="space-y-1.5">
                            <span className="block text-xs text-text-muted">Improv node {played.result.awaiting.nodeId}: pick how it ends</span>
                            <div className="flex flex-wrap gap-1.5">
                                {played.result.awaiting.outcomes.map((outcome) => (
                                    <Button key={outcome} variant="outline" size="sm" onClick={() => take({ outcome })}>
                                        {outcome === FALLBACK ? "Fallback" : outcome}
                                    </Button>
                                ))}
                            </div>
                        </div>
                    )}
                    {played.result.ended && <p className="text-xs text-text-muted">The conversation ends.</p>}
                </>
            )}
        </section>
    );
}
