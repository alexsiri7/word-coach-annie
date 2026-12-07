import { bundleFilesOf, CONTENT, conversationFiles, inStoryOrder, objectsOf, type BundleFile } from "@/lib/game/bundle";
import type { Finding, ObjectRef } from "@/lib/game/lint";
import { MANIFEST_FILE, readManifest } from "@/lib/game/punland/content/manifest";
import { readContent, type ContentIssue } from "@/lib/game/punland/content/validate";
import { formatPath, type GameObjectEntry, type Path } from "@/schemas/game-objects";

/**
 * The game engine's own check of a bundle (openspec/specs/game-export, "The engine's validator"):
 * Punland's content validator, fetched at the pinned Punland commit into src/lib/game/punland (not in git)
 * by scripts/punland-validator.mjs before anything compiles, run over the files the export gives. What it refuses, the game
 * refuses on load, so the linter reports it and the export refuses it.
 */

export type { ContentIssue } from "@/lib/game/punland/content/validate";

/** A problem as the game lists it when it refuses a bundle: the file, the field in it, and what is wrong. */
export const describeEngineIssue = ({ file, field, message }: ContentIssue) => `${file}${field ? ` ${field}` : ""}: ${message}`;

/** Every problem and warning the engine finds in a bundle's files, read from their bytes as the game reads them. */
export function engineCheck(files: BundleFile[]): { issues: ContentIssue[]; warnings: ContentIssue[] } {
    const parsed: Record<string, unknown> = Object.fromEntries(files.map((f) => [f.path, JSON.parse(f.content)]));
    const { issues } = readManifest(parsed[MANIFEST_FILE]);
    const content = readContent(parsed);
    // The engine refuses content it cannot read, even should its validator name no problem.
    const unread = content.content === null && content.issues.length === 0 ? [{ file: "", field: "", message: "the game cannot read the content" }] : [];
    return { issues: [...issues, ...content.issues, ...unread], warnings: content.warnings };
}

/** Every problem the engine finds in a bundle's files, read from their bytes as the game reads them. */
export function engineIssues(files: BundleFile[]): ContentIssue[] {
    return engineCheck(files).issues;
}

/** An engine field path (`hotspots[0].target.at`, `items.key.uses[0]`) as segments. */
function pathOf(field: string): Path {
    return [...field.matchAll(/\[(\d+)\]|([^.[\]]+)/g)].map(([, index, key]) => (index !== undefined ? Number(index) : key));
}

/** The object and the field in it that an engine problem is about, or null for none. */
function locate(entries: GameObjectEntry[], { file, field }: ContentIssue): { entry: GameObjectEntry; path: Path } | null {
    const game = entries.find((e) => e.kind === "game");
    const settings = (path: Path) => (game ? { entry: game, path } : null);
    const byIndex = (kind: GameObjectEntry["kind"], list: string, ids: string[]) => {
        const at = new RegExp(`^${list}\\[(\\d+)\\]\\.?`).exec(field);
        const id = at ? ids[Number(at[1])] : undefined;
        const entry = entries.find((e) => e.kind === kind && e.object.id === id);
        return at && entry ? { entry, path: pathOf(field.slice(at[0].length)) } : settings([]);
    };
    const ids = (kind: GameObjectEntry["kind"]) => objectsOf(entries, kind).map((o) => o.id);
    const conversation = new RegExp(`^${CONTENT}/conversations/(.+)\\.json$`).exec(file);
    if (conversation) {
        const entry = entries.find((e) => e.kind === "conversation" && e.object.id === conversation[1]);
        return entry ? { entry, path: pathOf(field) } : settings([]);
    }
    const room = new RegExp(`^${CONTENT}/rooms/(.+)\\.json$`).exec(file);
    if (room) {
        const entry = entries.find((e) => e.kind === "room" && e.object.id === room[1]);
        return entry ? { entry, path: pathOf(field) } : settings([]);
    }
    switch (file) {
        case `${CONTENT}/worlds.json`:
            return byIndex("world", "worlds", ids("world"));
        case `${CONTENT}/characters.json`:
            return field.startsWith("protagonist") ? settings(pathOf(field)) : byIndex("character", "characters", ids("character"));
        case `${CONTENT}/objects.json`:
            return byIndex("object", "objects", ids("object"));
        case `${CONTENT}/stats.json`:
            return byIndex("stat", "stats", ids("stat"));
        case `${CONTENT}/acts.json`:
            return byIndex("act", "acts", inStoryOrder(objectsOf(entries, "act")).map((a) => a.id));
        case `${CONTENT}/weeks.json`: {
            const weeks = entries.find((e) => e.kind === "weeks");
            return weeks ? { entry: weeks, path: pathOf(field) } : settings([]);
        }
        case `${CONTENT}/says.json`:
            return settings(pathOf(field));
        case `${CONTENT}/items.json`: {
            if (field.startsWith("start")) return settings(["start", "items", ...pathOf(field).slice(1)]);
            // Items are keyed by id, and an id may hold a dot: the longest id the field starts with.
            const key = (entry: GameObjectEntry) => `items.${entry.object.id}`;
            const item = entries
                .filter((e) => e.kind === "item" && field.startsWith(key(e)) && /^($|[.[])/.test(field.slice(key(e).length)))
                .sort((a, b) => b.object.id.length - a.object.id.length)[0];
            return item ? { entry: item, path: pathOf(field.slice(key(item).length)) } : settings([]);
        }
        default:
            return settings([]);
    }
}

const refOf = (entry: GameObjectEntry): ObjectRef => ({ kind: entry.kind, id: entry.object.id });

/**
 * The engine's problems with the bundle a game's objects export to, as lint errors on the object
 * and field each is about, in the game's own words. None for a game without settings: there is no
 * bundle, and the linter already says why.
 */
export function engineFindings(entries: GameObjectEntry[]): Finding[] {
    // The conversations the engine plays from their own files are part of what it checks.
    const files = bundleFilesOf(entries, conversationFiles(entries));
    if (!files) return [];
    const { issues, warnings } = engineCheck(files);
    const toFinding = (severity: Finding["severity"], prefix: string) => (issue: ContentIssue): Finding => {
        const at = locate(entries, issue);
        return {
            severity,
            message: `${prefix}${describeEngineIssue(issue)}`,
            object: at ? refOf(at.entry) : { kind: "game", id: "game" },
            field: at ? formatPath(at.path, at.entry.object) : "",
        };
    };
    return [
        ...issues.map(toFinding("error", "the game refuses ")),
        ...warnings.map(toFinding("warning", "")),
    ];
}
