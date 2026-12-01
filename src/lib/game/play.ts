import type { BundleFile } from "@/lib/game/export";

/**
 * Playing a draft (#1692): the game's export bundle and where to start, carried whole in a link
 * to Punland's fragment, `#draft=<base64url of deflate-raw JSON>` (alexsiri7/punland#185,
 * frontend/src/app/draft.ts). Nothing is synced or deployed, and the fragment reaches no server.
 */
export const PUNLAND_URL = "https://punland.interstellarai.net/";

/**
 * Where a draft starts: a new game in `room`, beginning with its onStart reaction numbered
 * `cutscene` whatever its conditions, or with the conversation of the character `talk` open.
 */
export type DraftStart = { room: string; cutscene?: number } | { room: string; talk: string };

/** The files the game reads from a draft; the character sheets are for its backend. */
const isGameFile = (path: string) => path === "manifest.json" || path === "assets/models.json" || path.startsWith("content/");

export function draftFiles(files: Pick<BundleFile, "path" | "content">[]): Record<string, unknown> {
    return Object.fromEntries(files.filter((f) => isGameFile(f.path)).map((f) => [f.path, JSON.parse(f.content)]));
}

const ROOM_FILE = /^content\/rooms\/(.+)\.json$/;

/** The first room the character stands in, by the draft's room files. */
export function roomOfCharacter(files: Record<string, unknown>, character: string): string | null {
    for (const path of Object.keys(files).sort()) {
        const id = ROOM_FILE.exec(path)?.[1];
        const { hotspots } = files[path] as { hotspots?: { target: { entity?: string } }[] };
        if (id && hotspots?.some((h) => h.target.entity === character)) return id;
    }
    return null;
}

async function deflateRaw(text: string): Promise<Uint8Array> {
    const stream = new Response(text).body!.pipeThrough(new CompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

function base64Url(bytes: Uint8Array): string {
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function draftLink(files: Record<string, unknown>, start: DraftStart): Promise<string> {
    return `${PUNLAND_URL}#draft=${base64Url(await deflateRaw(JSON.stringify({ files, start })))}`;
}
