import { bundleFile, bundleFilesOf, objectsOf, SCHEMA_VERSION, type BundleFile } from "@/lib/game/bundle";
import { describeEngineIssue, engineIssues } from "@/lib/game/engine";
import type { Finding, LintResult } from "@/lib/game/lint";
import type { Condition, Conversation, GameObjectEntry, ImprovNode } from "@/schemas/game-objects";

export { SCHEMA_VERSION, type BundleFile } from "@/lib/game/bundle";

/**
 * The game export (openspec/specs/game-export): a game's objects as a Punland bundle, the files
 * the engine loads a game from (alexsiri7/punland docs/ARCHITECTURE.md, "Bundles"): manifest.json,
 * content/*.json and content/rooms/<room>.json, assets/models.json and characters/<character>.json.
 * A pure function of the game's objects and its lint, so the app's download and the MCP tool give
 * the same bytes. The bundle is checked with the engine's own content validator before it is given.
 */

const SHEETS = "characters";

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
    brief?: { line: string; when?: Condition[] }[];
    must_say?: { line: string; when?: Condition[]; unless_carrying?: string }[];
}

const where = ({ object }: Finding) => (object.kind === "game" ? "game settings" : `${object.kind} "${object.id}"`);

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
    const lineOf = ({ text, when }: { text: string; when?: Condition[] }) => ({ line: text, ...(when && when.length > 0 && { when }) });
    const brief = node.brief.map(lineOf);
    const mustSay = node.mustSay.map((must) => ({ ...lineOf(must), ...(must.unlessHas !== undefined && { unless_carrying: must.unlessHas }) }));
    return {
        name,
        sheet,
        canned: node.canned,
        ...(node.goal && { goal: node.goal }),
        ...(brief.length > 0 && { brief }),
        ...(mustSay.length > 0 && { must_say: mustSay }),
    };
}

/**
 * The game as a bundle, or why it cannot be one: the linter's errors, among them ids the engine
 * could not find a file by, then what the schema version cannot express. Objects keep the order they are given in, the order they were added.
 */
export function exportGame(entries: GameObjectEntry[], lint: LintResult): ExportResult {
    const refused = lint.errors.map((e) => `${where(e)}${e.field ? ` at ${e.field}` : ""}: ${e.message}`);
    const characters = objectsOf(entries, "character");
    const sheets = new Map<string, { conversation: string; node: ImprovNode }>();
    for (const conversation of objectsOf(entries, "conversation")) {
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

    const names = new Map(characters.map((c) => [c.id, c.name]));
    const files = bundleFilesOf(
        entries,
        [...sheets].map(([character, { node }]) => bundleFile(`${SHEETS}/${character}.json`, sheetOf(names.get(character) ?? character, node))),
    );
    // The bytes the game would read, checked as the game checks them: every problem in the engine's words, unless the lint already quoted it.
    const engine = files ? engineIssues(files).map(describeEngineIssue) : [];
    refused.push(...engine.filter((problem) => !refused.some((line) => line.includes(problem))));
    // A game without settings has a lint error, so it is refused here.
    if (refused.length > 0 || !files) return { refused };
    return { bundle: { files, warnings: lint.warnings } };
}
