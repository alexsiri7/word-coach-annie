import type { GameObjectKind } from "@/schemas/game-objects";

/**
 * Every game editor's address, in one place (issue 1698), so a link to an object never drifts from
 * where its editor reads it. Without an id, an address opens the editor's list.
 */
export type EditorTarget =
    | { kind: GameObjectKind; id?: string }
    /** A room's opening or a character's goal reaction; `scene` counts from 0. */
    | { kind: "cutscene"; owner?: { kind: "room" | "character"; id: string }; scene?: number };

/** The kinds the game objects page edits. */
export const GAME_PAGE_KINDS = ["game", "item", "flag", "stat", "act", "world", "character", "question", "knowledge", "ranking", "watch", "instrument", "weeks", "routine", "preset", "object", "model"] as const;
export type GamePageKind = (typeof GAME_PAGE_KINDS)[number];

export function isGamePageKind(kind: string | null | undefined): kind is GamePageKind {
    return (GAME_PAGE_KINDS as readonly string[]).includes(kind ?? "");
}

export function editorHref(projectId: string, target: EditorTarget): string {
    const base = `/project/${projectId}`;
    const query = (params: Record<string, string | undefined>) => {
        const q = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => e[1] !== undefined)).toString();
        return q ? `?${q}` : "";
    };
    switch (target.kind) {
        case "room":
            return `${base}/rooms${target.id ? `/${encodeURIComponent(target.id)}` : ""}`;
        case "conversation":
            return `${base}/conversations${target.id ? `/${encodeURIComponent(target.id)}` : ""}`;
        case "puzzle":
            return `${base}/puzzles${query({ id: target.id })}`;
        case "cutscene":
            return `${base}/cutscenes${query({
                owner: target.owner && `${target.owner.kind}:${target.owner.id}`,
                scene: target.owner && target.scene !== undefined ? String(target.scene) : undefined,
            })}`;
        case "game":
            return `${base}/game?kind=game`;
        case "weeks":
            return `${base}/game?kind=weeks`;
        default:
            return `${base}/game${query({ kind: target.kind, id: target.id })}`;
    }
}

/**
 * A linter finding's address: its object's editor, with `field` naming the finding's field (issue
 * 1822) for the editors that open a field (a room, and the game objects page).
 */
export function findingHref(projectId: string, finding: { object: { kind: GameObjectKind; id: string }; field: string }): string {
    const href = editorHref(projectId, finding.object);
    if (!finding.field || !(finding.object.kind === "room" || isGamePageKind(finding.object.kind))) return href;
    return `${href}${href.includes("?") ? "&" : "?"}${new URLSearchParams({ field: finding.field })}`;
}

/** The cutscene an address names: `owner=room:<id>` or `owner=character:<id>`, and `scene`. */
export function cutsceneAddress(owner: string | null, scene: string | null): { owner: { kind: "room" | "character"; id: string } | null; scene: number } {
    const at = owner?.indexOf(":") ?? -1;
    const kind = owner?.slice(0, at);
    const n = Number(scene);
    return {
        owner: owner && at > 0 && (kind === "room" || kind === "character") ? { kind, id: owner.slice(at + 1) } : null,
        scene: Number.isInteger(n) && n >= 0 ? n : 0,
    };
}

/**
 * Puts an editor's current address in the browser's bar without a new history entry, so the
 * browser's Back from a linked editor returns to what the author had open.
 */
export function showAddress(href: string): void {
    if (typeof window === "undefined") return;
    if (`${window.location.pathname}${window.location.search}` === href) return;
    window.history.replaceState(null, "", href);
}
