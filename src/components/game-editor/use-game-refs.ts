"use client";

import { useCallback, useEffect, useState } from "react";
import { EMPTY_REFS, REF_KINDS, refsFrom, type GameRefs, type RefSource } from "./rule-editor";
import { apiPath } from "@/lib/api-path";

/**
 * The ids a game's rules can name, and what each named one is called (issue 1820), loaded from the
 * game objects API. A kind that fails to load leaves its list empty: the pickers then show any id
 * already in a rule as missing, never drop it.
 */
export function useGameRefs(projectId: string): { refs: GameRefs; reload: () => void } {
    const [refs, setRefs] = useState<GameRefs>(EMPTY_REFS);
    const [tick, setTick] = useState(0);
    useEffect(() => {
        let live = true;
        Promise.all(
            REF_KINDS.map(async (kind) => {
                try {
                    const res = await fetch(apiPath`/api/projects/${projectId}/game/objects?kind=${kind}`);
                    if (!res?.ok) return [kind, []] as const;
                    const body = (await res.json()) as { objects?: RefSource[] };
                    return [kind, Array.isArray(body?.objects) ? body.objects : []] as const;
                } catch {
                    return [kind, []] as const;
                }
            }),
        ).then((lists) => {
            if (live) setRefs(refsFrom(Object.fromEntries(lists)));
        });
        return () => {
            live = false;
        };
    }, [projectId, tick]);
    const reload = useCallback(() => setTick((t) => t + 1), []);
    return { refs, reload };
}
