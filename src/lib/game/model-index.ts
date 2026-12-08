import { DEV_SITE_ORIGIN } from "@/lib/dev-site";

/**
 * The model files the game ships (Punland's `models/index.json`, punland#417): every `.glb` under its
 * `public/models/`, by its path under `public/`. Annie never holds model files, so this list is how
 * lint knows a model's `file` is one the game has (openspec/specs/game-linter, "Model files the game has").
 */
export type ModelIndex =
    | {
          files: ReadonlySet<string>;
          /** Optional GLB node names per model file, when Punland's `models/index.json` ships them. */
          nodes?: Readonly<Record<string, ReadonlySet<string>>>;
          site: string;
          at: Date;
      }
    | { unavailable: string; site: string };

/** Where the list is read from: the dev site's, unless PUNLAND_MODEL_INDEX_URL says otherwise ("off" skips the check). */
export function modelIndexUrl(): string | null {
    const configured = process.env.PUNLAND_MODEL_INDEX_URL?.trim();
    if (configured === "off") return null;
    return configured || `${DEV_SITE_ORIGIN}/models/index.json`;
}

/** How long a fetched list is used before it is fetched again; a failure is retried sooner. */
export const MODEL_INDEX_TTL_MS = 5 * 60_000;
const FAILURE_TTL_MS = 30_000;
const TIMEOUT_MS = 3_000;

let cached: { url: string; index: ModelIndex; until: number } | null = null;

/** Forgets the cached list (tests). */
export function clearModelIndexCache(): void {
    cached = null;
}

/** The game's list of model files, cached for a few minutes; null when the check is switched off. */
export async function fetchModelIndex(fetcher: typeof fetch = fetch, now: () => number = Date.now): Promise<ModelIndex | null> {
    const url = modelIndexUrl();
    if (url === null) return null;
    if (cached && cached.url === url && now() < cached.until) return cached.index;
    const site = new URL(url).origin;
    let index: ModelIndex;
    try {
        const res = await fetcher(url, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = (await res.json()) as { files?: unknown; nodes?: unknown };
        if (!Array.isArray(body.files) || !body.files.every((f) => typeof f === "string")) throw new Error("no list of files");
        let nodes: Record<string, ReadonlySet<string>> | undefined;
        if (typeof body.nodes === "object" && body.nodes !== null && !Array.isArray(body.nodes)) {
            const parsed: Record<string, ReadonlySet<string>> = {};
            for (const [file, list] of Object.entries(body.nodes as Record<string, unknown>)) {
                if (Array.isArray(list) && list.every((n) => typeof n === "string")) parsed[file] = new Set(list as string[]);
            }
            if (Object.keys(parsed).length > 0) nodes = parsed;
        }
        index = { files: new Set(body.files as string[]), ...(nodes !== undefined && { nodes }), site, at: new Date(now()) };
    } catch (e) {
        index = { unavailable: e instanceof Error ? e.message : String(e), site };
    }
    cached = { url, index, until: now() + ("files" in index ? MODEL_INDEX_TTL_MS : FAILURE_TTL_MS) };
    return index;
}

/** "14:05 UTC": when a list was read, for a lint message. */
export function checkedAt(at: Date): string {
    return `${at.toISOString().slice(11, 16)} UTC`;
}
