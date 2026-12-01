import type { Bundle } from "./export";

/**
 * Playing a draft in the engine (Punland's scenes spec, "Playing a draft"): the export bundle's
 * files the engine reads, and where to start, ride in the link's fragment as
 * `#draft=<base64url of deflate-raw JSON>`. A fragment never reaches a server, so the draft goes
 * from this page to the game with nothing in between, and the game checks it as it checks any bundle.
 */
export const PUNLAND_URL = "https://punland.interstellarai.net/";

/** Where the game starts: a new game in `room`, beginning with its `onStart` reaction number `cutscene`. */
export interface PlayStart {
    room: string;
    cutscene?: number;
}

/** The bundle's files the engine reads from a draft, parsed: its manifest, content and model registry (not the character sheets, which only the backend reads). */
export function draftFiles(bundle: Bundle): Record<string, unknown> {
    const wanted = bundle.files.filter((f) => f.path === "manifest.json" || f.path.startsWith("content/") || f.path === "assets/models.json");
    return Object.fromEntries(wanted.map((f) => [f.path, JSON.parse(f.content)]));
}

/** The link that plays `bundle` in the game from `start`. */
export async function playLink(bundle: Bundle, start: PlayStart, base: string = PUNLAND_URL): Promise<string> {
    const json = JSON.stringify({ files: draftFiles(bundle), start });
    const stream = new Response(json).body!.pipeThrough(new CompressionStream("deflate-raw"));
    const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    const encoded = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    return `${new URL("/", base).href}#draft=${encoded}`;
}
