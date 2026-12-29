"use client";

import { use, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Gamepad2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/response-error";
import { DEV_SITE_ORIGIN, devSiteLink, devSiteStart } from "@/lib/dev-site";

/**
 * Connects Punland's dev site to this game (openspec/specs/game-export, "The dev site"): on the
 * author's confirmation, a new game-dev token bound to this game only (it can read the game, keep
 * chats, lines and rules changed there, and send reports; opening another game on the dev site
 * means connecting again) goes to the dev site in its address's fragment, and the dev site keeps
 * it. Each connection is its own token, named for the dev site, so connecting another device
 * doesn't disconnect this one, and any of them can be revoked under Settings → API tokens. A POST
 * from this page, never on a GET, so another site can't connect the dev site for the author.
 */
export default function DevSitePage({ params }: { params: Promise<{ id: string }> }) {
    const { id: projectId } = use(params);
    const router = useRouter();
    const [state, setState] = useState<{ state: "idle" | "connecting" } | { state: "failed"; reason: string }>({ state: "idle" });

    const connect = async () => {
        setState({ state: "connecting" });
        const when = new Date().toISOString().slice(0, 16).replace("T", " ");
        const res = await fetch("/api/account/api-tokens", {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-CSRF-Protection": "1" },
            body: JSON.stringify({ name: `Punland dev site (${when})`, scope: "game-dev", projectId }),
        }).catch(() => null);
        if (!res?.ok) {
            setState({ state: "failed", reason: res ? await errorMessage(res, `the server answered ${res.status}`) : "could not reach the server" });
            return;
        }
        const { token } = (await res.json()) as { token: string };
        window.location.assign(devSiteLink(projectId, token, devSiteStart(new URLSearchParams(window.location.search))));
    };

    return (
        <div className="flex flex-col h-full overflow-hidden">
            <header className="flex items-center gap-3 px-4 py-2.5 border-b border-border bg-surface-raised flex-shrink-0">
                <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => router.push(`/project/${projectId}`)} aria-label="Back to project">
                    <ArrowLeft className="h-4 w-4" />
                </Button>
                <div className="flex items-center gap-2">
                    <Gamepad2 className="h-4 w-4 text-text-muted" />
                    <h1 className="text-sm font-medium">Punland dev site</h1>
                </div>
            </header>
            <div className="mx-auto max-w-lg space-y-4 p-6 text-sm">
                <p>
                    The dev site, <span className="font-mono text-xs">{DEV_SITE_ORIGIN.replace("https://", "")}</span>, plays this game
                    straight from Annie: reload it and it has your latest saved edits, conversations included.
                </p>
                <p className="text-text-secondary">
                    Connecting gives that browser a token for this game only: it can read the game, keep chats, lines and rules changed there in dev mode, and send reports. Opening another game on the dev site means connecting again from that game&apos;s Dev site page. You can revoke it any time
                    under Settings → API tokens, where it is listed as &ldquo;Punland dev site&rdquo;.
                </p>
                <Button type="button" onClick={() => void connect()} disabled={state.state === "connecting"}>
                    {state.state === "connecting" ? "Connecting…" : "Connect and open the dev site"}
                </Button>
                {state.state === "failed" && <p role="alert" className="text-danger">Could not connect: {state.reason}</p>}
            </div>
        </div>
    );
}
