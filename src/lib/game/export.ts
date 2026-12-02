import { entityNames, withName } from "@/lib/game/hotspot-names";
import { gameIdOf, type Finding, type LintResult } from "@/lib/game/lint";
import type { Conversation, GameObjectEntry, ImprovNode, Model } from "@/schemas/game-objects";

/**
 * The game export (openspec/specs/game-export): a game's objects as a Punland bundle, the files
 * the engine loads a game from (alexsiri7/punland docs/ARCHITECTURE.md, "Bundles"): manifest.json,
 * content/*.json and content/rooms/<room>.json, assets/models.json and characters/<character>.json.
 * A pure function of the game's objects and its lint, so the app's download and the MCP tool give
 * the same bytes.
 */

/** The schema version the bundle follows. Version 1 gives a character one improvised conversation with one outcome. */
export const SCHEMA_VERSION = 1;

/** Whether any object uses an effect or a condition keyed `key`. */
function usesRule(entries: GameObjectEntry[], key: string): boolean {
    const has = (value: unknown): boolean =>
        Array.isArray(value) ? value.some(has) : typeof value === "object" && value !== null && Object.entries(value).some(([k, v]) => k === key || has(v));
    return entries.some((e) => has(e.object));
}

/** Whether an act's goals are more than a flat list: nested, or marked hidden. */
const usesGoalTree = (entries: GameObjectEntry[]) =>
    entries.some((e) => e.kind === "act" && e.object.goals.some((goal) => goal.goals !== undefined || goal.hidden !== undefined));

/**
 * The bundle's minor version: the oldest engine schema that plays everything the game uses.
 * Minor 1 adds `move`, minor 2 `hide` and `show`, minor 3 nested and hidden goals, `addGoal` and
 * `shown`, minor 4 `zoom` and `zoomOut`.
 */
function schemaMinor(entries: GameObjectEntry[]): number {
    if (usesRule(entries, "zoom") || usesRule(entries, "zoomOut")) return 4;
    if (usesGoalTree(entries) || usesRule(entries, "addGoal") || usesRule(entries, "shown")) return 3;
    if (usesRule(entries, "hide") || usesRule(entries, "show")) return 2;
    return usesRule(entries, "move") ? 1 : 0;
}

const CONTENT = "content";
const MODELS = "assets/models.json";
const SHEETS = "characters";

export interface BundleFile {
    path: string;
    encoding: "utf8";
    content: string;
}

/** The files sorted by path, and the linter's warnings, which do not block an export. */
export interface Bundle {
    files: BundleFile[];
    warnings: Finding[];
}

export type ExportResult = { bundle: Bundle } | { refused: string[] };

/** What the engine's backend reads as a character's sheet (punland_api/characters.py). */
interface CharacterSheet {
    name: string;
    sheet: string;
    canned: string;
    goal?: string;
    must_say?: { line: string; unless_carrying?: string }[];
}

const file = (path: string, value: unknown): BundleFile => ({ path, encoding: "utf8", content: `${JSON.stringify(value, null, 2)}\n` });

const objectOf = <E extends { object: unknown }>(entry: E): E["object"] => entry.object;

const withoutId = <T extends { id: string }>({ id: _id, ...rest }: T): Omit<T, "id"> => rest;

const byPath = (a: BundleFile, b: BundleFile) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

const where = ({ object }: Finding) => (object.kind === "game" ? "game settings" : `${object.kind} "${object.id}"`);

function registryEntry({ id, kind, file, height, status }: Model) {
    return { id, kind, model3d: { file, placeholder: status !== "final", ...(height !== undefined && { height }) } };
}

/** The improv node a conversation is, or why schema version 1 cannot play it. */
function improvOf(conversation: Conversation): { node: ImprovNode } | { problems: string[] } {
    const at = `conversation "${conversation.id}"`;
    const problems = conversation.nodes.flatMap((node): string[] => {
        if (node.type !== "improv") {
            return [`${at}: node "${node.id}" is a ${node.type} node, and schema version ${SCHEMA_VERSION} plays improvised conversations only`];
        }
        const out: string[] = [];
        if (node.outcomes.length > 1) {
            out.push(`${at}: improv node "${node.id}" has ${node.outcomes.length} outcomes, and schema version ${SCHEMA_VERSION} allows one outcome per improv node`);
        }
        const effects = [...node.outcomes.flatMap((o) => o.effects), ...(node.fallback?.effects ?? [])];
        if (effects.length > 0) {
            out.push(`${at}: improv node "${node.id}" has effects on its outcomes or fallback, and schema version ${SCHEMA_VERSION} runs the character's onGoal instead`);
        }
        return out;
    });
    const improv = conversation.nodes.filter((node): node is ImprovNode => node.type === "improv");
    if (problems.length === 0 && improv.length > 1) {
        problems.push(`${at} has ${improv.length} improv nodes, and schema version ${SCHEMA_VERSION} allows one per conversation`);
    }
    return problems.length > 0 ? { problems } : { node: improv[0] };
}

function sheetOf(name: string, node: ImprovNode): CharacterSheet {
    const sheet = [node.persona, node.knows && `What you know: ${node.knows}`, node.mustNotReveal && `What you must not reveal: ${node.mustNotReveal}`]
        .filter(Boolean)
        .join("\n\n");
    const mustSay = node.mustSay.map(({ text, unlessHas }) => ({ line: text, ...(unlessHas !== undefined && { unless_carrying: unlessHas }) }));
    return {
        name,
        sheet,
        canned: node.canned,
        ...(node.goal && { goal: node.goal }),
        ...(mustSay.length > 0 && { must_say: mustSay }),
    };
}

/**
 * The game as a bundle, or why it cannot be one: the linter's errors, among them ids the engine
 * could not find a file by, then what the schema version cannot express. Objects keep the order they are given in, the order they were added.
 */
/**
 * Acts in the order they are played: the engine starts on the first act in the file. From the acts
 * no act leads to, following each act's next entries in order; acts nothing reaches go last, in
 * creation order.
 */
function inStoryOrder<A extends { id: string; next?: { act: string }[] }>(acts: A[]): A[] {
    const byId = new Map(acts.map((a) => [a.id, a]));
    const targeted = new Set(acts.flatMap((a) => (a.next ?? []).map((n) => n.act)));
    const queue = acts.filter((a) => !targeted.has(a.id));
    const seen = new Set(queue.map((a) => a.id));
    const ordered: A[] = [];
    while (queue.length) {
        const act = queue.shift()!;
        ordered.push(act);
        for (const { act: id } of act.next ?? []) {
            const next = byId.get(id);
            if (next && !seen.has(id)) {
                seen.add(id);
                queue.push(next);
            }
        }
    }
    return [...ordered, ...acts.filter((a) => !seen.has(a.id))];
}

export function exportGame(entries: GameObjectEntry[], lint: LintResult): ExportResult {
    const refused = lint.errors.map((e) => `${where(e)}${e.field ? ` at ${e.field}` : ""}: ${e.message}`);
    const of = <K extends GameObjectEntry["kind"]>(kind: K) =>
        entries.filter((e): e is Extract<GameObjectEntry, { kind: K }> => e.kind === kind).map(objectOf);

    const characters = of("character");
    const sheets = new Map<string, { conversation: string; node: ImprovNode }>();
    for (const conversation of of("conversation")) {
        if (conversation.nodes.length === 0) continue;
        const improv = improvOf(conversation);
        if ("problems" in improv) {
            refused.push(...improv.problems);
            continue;
        }
        const taken = sheets.get(conversation.character);
        if (taken) {
            refused.push(
                `character "${conversation.character}" has improvised conversations "${taken.conversation}" and "${conversation.id}", and schema version ${SCHEMA_VERSION} gives a character one`,
            );
            continue;
        }
        sheets.set(conversation.character, { conversation: conversation.id, node: improv.node });
    }

    // A game without settings has a lint error, so it is refused here.
    const [game] = of("game");
    const rooms = of("room");
    if (refused.length > 0 || !game) return { refused };

    const names = new Map(characters.map((c) => [c.id, c.name]));
    const entities = entityNames(entries);
    const items = of("item");
    const files = [
        file(`${CONTENT}/worlds.json`, { worlds: of("world") }),
        file(`${CONTENT}/items.json`, { start: game.start.items, items: Object.fromEntries(items.map((item) => [item.id, withoutId(item)])) }),
        file(`${CONTENT}/characters.json`, { protagonist: game.protagonist, characters }),
        file(`${CONTENT}/objects.json`, { objects: of("object") }),
        file(`${CONTENT}/stats.json`, { stats: of("stat") }),
        file(`${CONTENT}/acts.json`, { acts: inStoryOrder(of("act")) }),
        ...rooms.map((room) => file(`${CONTENT}/rooms/${room.id}.json`, withoutId({ ...room, hotspots: room.hotspots.map((h) => withName(h, entities)) }))),
        file(MODELS, { models: of("model").map(registryEntry) }),
        ...[...sheets].map(([character, { node }]) => file(`${SHEETS}/${character}.json`, sheetOf(names.get(character) ?? character, node))),
    ].sort(byPath);
    // The engine reads only the files its manifest lists: a static host can't list a folder.
    const manifest = file("manifest.json", {
        game: gameIdOf(game.name),
        name: game.name,
        schemaVersion: `${SCHEMA_VERSION}.${schemaMinor(entries)}`,
        start: game.start,
        files: files.map((f) => f.path),
    });
    return { bundle: { files: [manifest, ...files].sort(byPath), warnings: lint.warnings } };
}
