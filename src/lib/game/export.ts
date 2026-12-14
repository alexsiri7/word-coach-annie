import { bundleFile, bundleFilesOf, conversationFiles, isStructuredParts, objectsOf, SCHEMA_VERSION, type BundleFile } from "@/lib/game/bundle";
import { describeEngineIssue, engineIssues } from "@/lib/game/engine";
import { canGive, mayKnow } from "@/lib/game/knowledge";
import type { Finding, LintResult } from "@/lib/game/lint";
import type { Character, Condition, ConditionalText, Conversation, GameObjectEntry, ImprovNode, Instrument, Knowledge, Question } from "@/schemas/game-objects";
import { skillWord } from "@/lib/game/band-text";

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
    /** How the character is referred to (Punland schema 1.87), for the backend without content/characters.json. */
    pronouns?: "he" | "she" | "they";
    sheet: string;
    canned: string;
    /** Whether this character gives hints from open goals' and deals' hint ladders (Punland #652, schema 1.55). */
    givesHints?: true;
    /** Act-aware sheet parts (Punland #532 / #621, schema 1.53): included while their `when` holds. */
    situation?: { when?: Condition[]; text: string }[];
    knowsText?: { when?: Condition[]; text: string }[];
    mustNotReveal?: { when?: Condition[]; text: string }[];
    brief?: { line: string; when?: Condition[] }[];
    must_say?: { line: string; when?: Condition[]; unless_carrying?: string }[];
    player_objective?: string;
    triggers?: { id: string; condition: string; when?: Condition[]; notYet?: { when?: Condition[]; text: string }[]; line?: string }[];
    /** The NPC model (Punland docs/CONVERSATIONS.md): its own goals, what it can tell, and every question's words. */
    goals?: { line: string; when?: Condition[] }[];
    /** `own`: in the character's `knows`, not only common knowledge it can give; `acts`: act limit for common knowledge; `spread`: townsfolk spread item. */
    knowledge?: { id: string; answers: string[]; fact: string; line: string; own?: true; acts?: string[]; spread?: true }[];
    questions?: { id: string; text: string }[];
}

const where = ({ object }: Finding) => (object.kind === "game" ? "game settings" : object.kind === "weeks" ? "weeks config" : `${object.kind} "${object.id}"`);

/**
 * The improv node a conversation has (its character's sheet), or none for a scripted conversation,
 * or why the engine cannot play it. Lines, choices, actions and branches are played from the
 * conversation's own file (Punland schema 1.15).
 */
function improvOf(conversation: Conversation): { node: ImprovNode | undefined } | { problems: string[] } {
    const improv = conversation.nodes.filter((node): node is ImprovNode => node.type === "improv");
    if (improv.length > 1) {
        return {
            problems: [`conversation "${conversation.id}" has ${improv.length} improv nodes, and schema version ${SCHEMA_VERSION} allows one per conversation`],
        };
    }
    return { node: improv[0] };
}

/** A character's improv sheet: how it talks, what it plays and knows, its briefs and triggers. Exported for tests. */
export function sheetOf(
    character: Character | undefined,
    name: string,
    node: ImprovNode,
    world: { questions: Question[]; knowledge: Knowledge[]; instruments?: Instrument[] } = { questions: [], knowledge: [] },
): CharacterSheet {
    // The character's improv voice (`persona`, or legacy string `personality`), once it has one, is
    // how it talks wherever it improvises. A structured `personality` object (schema 1.49) is for
    // the week director in content/characters.json, not the sheet's prose.
    const voice = character?.persona?.trim()
        ? character.persona
        : typeof character?.personality === "string" && character.personality.trim()
          ? character.personality
          : "";
    const persona = voice || node.persona;
    // What they play, so they can talk about it: "guitar (good), drums (can keep a beat)".
    const instrumentName = (id: string) => world.instruments?.find((i) => i.id === id)?.name ?? id;
    const plays = (character?.plays ?? []).map((p) => `${instrumentName(p.instrument)} (${skillWord(p.skill)})`).join(", ");
    const partOf = ({ text, when }: ConditionalText) => ({ ...(when && when.length > 0 && { when }), text });
    const situation = [...(character?.situation ?? []), ...node.situation].filter((p) => p.text.trim()).map(partOf);
    const knowsParts = node.knows.filter((p) => p.text.trim());
    const mustNotRevealParts = node.mustNotReveal.filter((p) => p.text.trim());
    const structuredKnows = isStructuredParts(knowsParts);
    const structuredMustNotReveal = isStructuredParts(mustNotRevealParts);
    const plainKnows = !structuredKnows && knowsParts.length === 1 ? knowsParts[0].text : "";
    const plainMustNotReveal = !structuredMustNotReveal && mustNotRevealParts.length === 1 ? mustNotRevealParts[0].text : "";
    const knowsText = structuredKnows ? knowsParts.map(partOf) : [];
    const mustNotReveal = structuredMustNotReveal ? mustNotRevealParts.map(partOf) : [];
    const sheet = [
        persona,
        plays && `What you play: ${plays}`,
        plainKnows && `What you know: ${plainKnows}`,
        plainMustNotReveal && `What you must not reveal: ${plainMustNotReveal}`,
    ]
        .filter(Boolean)
        .join("\n\n");
    const lineOf = ({ text, when }: { text: string; when?: Condition[] }) => ({ line: text, ...(when && when.length > 0 && { when }) });
    // The conversation's own brief, then the character's improv instructions by situation.
    const brief = [...node.brief, ...(character?.briefs ?? [])].map(lineOf);
    // The character's triggers from content/characters.json (Punland's sheets.ts checks sheet triggers against characters.json).
    const triggers = (character?.triggers ?? []).map(({ id, condition, when, notYet, line }) => {
        const mappedNotYet = (notYet ?? []).map(({ text, when: nyWhen }) => ({
            ...(nyWhen && nyWhen.length > 0 && { when: nyWhen }),
            text,
        }));
        return {
            id,
            condition,
            ...(when && when.length > 0 && { when }),
            ...(mappedNotYet.length > 0 && { notYet: mappedNotYet }),
            ...(line !== undefined && { line }),
        };
    });
    // Deals (schema 1.47, Punland #594) are single-source in content/characters.json: the backend
    // reads them directly from content/characters.json, so characters/<id>.json does not repeat them.
    const mustSay = node.mustSay.map((must) => ({ ...lineOf(must), ...(must.unlessHas !== undefined && { unless_carrying: must.unlessHas }) }));
    const goals = (character?.goals ?? []).filter((g) => g.text.trim()).map(lineOf);
    const knowledge = world.knowledge
        // A fact the player finds out by himself (Punland schema 1.68) answers nothing: no character gives it.
        .filter((k) => k.memory !== undefined || (k.answers ?? []).length > 0)
        .filter((k) => canGive(character, k) || mayKnow(character, k))
        .map((k) => {
            const { id, answers, fact, line, memory, acts } = k;
            const own = character?.knows?.includes(id) === true;
            // Spread knowledge (Punland schema 1.58): the game says, per game, whether this character holds it.
            const spread = !canGive(character, k);
            return {
                id,
                answers: answers ?? [],
                fact,
                line: line ?? memory?.reminisce ?? "",
                ...(own ? { own: true as const } : spread ? { spread: true as const } : acts && acts.length > 0 ? { acts } : {}),
            };
        });
    return {
        name,
        ...(character?.pronouns !== undefined && { pronouns: character.pronouns }),
        sheet,
        canned: node.canned,
        ...(character?.givesHints === true && { givesHints: true as const }),
        ...(situation.length > 0 && { situation }),
        ...(knowsText.length > 0 && { knowsText }),
        ...(mustNotReveal.length > 0 && { mustNotReveal }),
        ...(brief.length > 0 && { brief }),
        ...(mustSay.length > 0 && { must_say: mustSay }),
        ...(character?.playerObjective && { player_objective: character.playerObjective }),
        ...(triggers.length > 0 && { triggers }),
        ...(goals.length > 0 && { goals }),
        ...(knowledge.length > 0 && { knowledge }),
        ...(world.questions.length > 0 && { questions: world.questions.map(({ id, text }) => ({ id, text })) }),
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
        if (improv.node === undefined) continue;
        const taken = sheets.get(conversation.character);
        if (taken) {
            refused.push(
                `character "${conversation.character}" has improvised conversations "${taken.conversation}" and "${conversation.id}", and schema version ${SCHEMA_VERSION} gives a character one`,
            );
            continue;
        }
        sheets.set(conversation.character, { conversation: conversation.id, node: improv.node });
    }

    const byId = new Map(characters.map((c) => [c.id, c]));
    const world = { questions: objectsOf(entries, "question"), knowledge: objectsOf(entries, "knowledge"), instruments: objectsOf(entries, "instrument") };
    const files = bundleFilesOf(entries, [
        ...[...sheets].map(([id, { node }]) => bundleFile(`${SHEETS}/${id}.json`, sheetOf(byId.get(id), byId.get(id)?.name ?? id, node, world))),
        ...conversationFiles(entries),
    ]);
    // The bytes the game would read, checked as the game checks them: every problem in the engine's words, unless the lint already quoted it.
    const engine = files ? engineIssues(files).map(describeEngineIssue) : [];
    refused.push(...engine.filter((problem) => !refused.some((line) => line.includes(problem))));
    // A game without settings has a lint error, so it is refused here.
    if (refused.length > 0 || !files) return { refused };
    return { bundle: { files, warnings: lint.warnings } };
}
