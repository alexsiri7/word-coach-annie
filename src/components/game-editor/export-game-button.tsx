"use client";

import { useState } from "react";
import { Download, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/response-error";

/** Why the game could not be exported or played, until dismissed. */
export function Refusal({ reason, onDismiss }: { reason: string; onDismiss: () => void }) {
    return (
        <div role="alert" className="mt-1 flex max-w-md items-start gap-1 text-xs text-danger">
            <p className="whitespace-pre-line">{reason}</p>
            <Button variant="ghost" size="icon" className="h-5 w-5 flex-shrink-0" onClick={onDismiss} aria-label="Dismiss">
                <X className="h-3 w-3" />
            </Button>
        </div>
    );
}

/** Downloads the game's bundle for the engine; a refused export shows why, as the linter and the export give it. */
export function ExportGameButton({ projectId }: { projectId: string }) {
    const [exporting, setExporting] = useState(false);
    const [refusal, setRefusal] = useState<string | null>(null);

    const download = async () => {
        setExporting(true);
        setRefusal(null);
        try {
            const res = await fetch(`/api/projects/${projectId}/game/export?format=zip`).catch(() => null);
            if (!res?.ok) return setRefusal(res ? await errorMessage(res, "Could not export the game") : "Could not reach the server");
            const url = URL.createObjectURL(await res.blob());
            const a = document.createElement("a");
            a.href = url;
            a.download = "bundle.zip";
            a.click();
            URL.revokeObjectURL(url);
        } finally {
            setExporting(false);
        }
    };

    return (
        <div className="ml-auto flex flex-col items-end">
            <Button variant="outline" size="sm" className="h-8" onClick={download} disabled={exporting}>
                <Download className="h-4 w-4 mr-1.5" />
                {exporting ? "Exporting…" : "Export"}
            </Button>
            {refusal && <Refusal reason={refusal} onDismiss={() => setRefusal(null)} />}
        </div>
    );
}
