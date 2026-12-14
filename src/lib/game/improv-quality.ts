import { goalTree } from "@/lib/game/goal-tree";
import { canGive, mayKnow } from "@/lib/game/knowledge";
import type { Condition, GameObjectEntry, Knowledge, Path } from "@/schemas/game-objects";

/**
 * Non-blocking improv-quality warnings for Punland character sheets, dialogue, deals, goals and
 * knowledge. Every finding here is surfaced by `lintGame` as a warning (never an error), so
 * authoring defects that hurt improv chats are caught before export without refusing a bundle.
 */

export interface ImprovQualityIssue {
    entry: GameObjectEntry;
    path: Path;
    message: string;
}

/** Asterisk-wrapped stage directions such as `*sigh*` or `*slurp, slurp, sluuurp*` (ignoring `**bold**`). */
const STAGE_DIRECTION = /(?<!\*)\*(?!\s)([A-Za-z][^*\n]{0,78}[A-Za-z.!?…])\*(?!\*)/;

/** First-person workplace/role/ownership claims that should not appear on a cast-wide common line. */
const COMMON_CHARACTER_SPEECH =
    /\b(?:my\s+(?:shop|bar|pub|store|stall|office|studio|kitchen|stage|counter|desk|club|venue|place|band|boss|job|stock|shelves|shelf|customers|regulars)|I\s+(?:own|run|tend|work\s+(?:at|in|behind|here)|sell|sold|ran\s+out\s+of|am\s+out\s+of)|I['’]m\s+(?:out\s+of|the\s+(?:bartender|owner|mayor|manager|keeper|boss|shopkeeper|clerk))|we['’]?re\s+out\s+of|we\s+are\s+out\s+of|here\s+at\s+(?:the\s+)?(?:bar|shop|pub|store|counter|office))\b/i;

/** Self-introductions such as `I'm Sal` or `my name is Sal` on a cast-wide common line. */
const COMMON_SELF_INTRO = /\b(?:I['’]m|I\s+am|call\s+me|my\s+name\s+is)\s+[A-Z][a-z]+/;

/** First-person pronouns in a common knowledge `fact` (case-sensitive for `I`, insensitive for `my`/`mine`/`myself`). */
const FIRST_PERSON_FACT = /\b(?:I|I['’](?:m|ve|d|ll))\b|\b(?:my|mine|myself)\b/i;

/** Goal names that turn into awkward auto-generated questions ("How do I talk to you?"). */
const TALK_GOAL_PREFIX = /^(?:talk\s+to|speak\s+(?:to|with)|chat\s+(?:to|with)|interview|ask)\s+/i;

/** Role titles that may refer to a character without matching `character.name`. */
const CHARACTER_ROLE_WORDS =
    /\b(?:bartender|barkeep|mayor|shopkeeper|landlord|bouncer|waitress|waiter|barista|cashier|clerk|manager|owner|detective|sheriff|officer|constable|colonel|captain|judge|doctor|promoter|critic|stagehand|receptionist|innkeeper)\b/i;

/** Descriptive species phrases (e.g. "glamorous crow", "gloomy crow") that won't match a proper name. */
const DESCRIPTIVE_SPECIES =
    /\b(?:glamorous|gloomy|grumpy|old|young|tall|short|loud|quiet|shy|angry|nervous|fancy|posh|scruffy|shady|mysterious)\s+(?:crow|badger|rat|dog|fox|owl|frog|toad|duck|goose|pigeon|seagull|gull|horse|pony|bear|wolf|pig|sheep|goat|deer|rabbit|hare|mouse|squirrel|cat|bird)\b/i;

/** Third-person pronouns in character goals (which Punland injects under "Your own aims right now:"). */
const THIRD_PERSON_GOAL = /\b(?:he|he['’](?:s|d|ll|ve)|she|she['’](?:s|d|ll|ve)|his|her|hers|himself|herself)\b/i;

const STOPWORDS = new Set([
    "about", "after", "again", "against", "already", "also", "always", "among", "and", "another",
    "any", "anyone", "anything", "are", "aren't", "around", "ask", "asked", "away", "back", "because",
    "been", "before", "being", "best", "between", "both", "but", "can", "can't", "cat", "character",
    "come", "could", "couldn't", "did", "didn't", "does", "doesn't", "don't", "down", "during", "each",
    "even", "ever", "every", "everyone", "everything", "find", "first", "for", "from", "get", "gets",
    "give", "gives", "going", "good", "got", "had", "has", "hasn't", "have", "haven't", "her", "here",
    "hers", "herself", "him", "himself", "his", "how", "into", "isn't", "its", "itself", "just",
    "keep", "know", "known", "knows", "last", "let", "like", "little", "long", "look", "make", "many",
    "may", "mention", "might", "more", "most", "much", "must", "need", "needs", "never", "next", "not",
    "nothing", "now", "off", "one", "only", "onto", "other", "our", "out", "over", "own", "place",
    "player", "protagonist", "really", "reveal", "right", "said", "say", "says", "see", "she", "should",
    "shouldn't", "some", "someone", "something", "still", "such", "take", "talk", "tell", "than",
    "that", "the", "their", "them", "then", "there", "these", "they", "thing", "things", "this",
    "those", "through", "time", "told", "too", "town", "try", "under", "until", "very", "want", "wants",
    "was", "wasn't", "way", "well", "were", "weren't", "what", "when", "where", "which", "while", "who",
    "why", "will", "with", "without", "won't", "would", "wouldn't", "yet", "you", "your", "yours",
]);

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function wholePhraseMatch(text: string, phrase: string): boolean {
    const trimmed = phrase.trim();
    if (!trimmed) return false;
    return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(trimmed)}(?![\\p{L}\\p{N}])`, "iu").test(text);
}

const conditionKey = (c: Condition): string =>
    "not" in c ? `not ${conditionKey(c.not)}` : JSON.stringify(Object.entries(c).sort(([a], [b]) => a.localeCompare(b)));

/** Whether two single conditions can never both hold (including requiring two different acts). */
function contradicts(a: Condition, b: Condition): boolean {
    return (
        ("not" in a && conditionKey(a.not) === conditionKey(b)) ||
        ("not" in b && conditionKey(b.not) === conditionKey(a)) ||
        ("act" in a && "act" in b && a.act !== b.act) ||
        ("flag" in a && "flag" in b && a.flag === b.flag && a.is !== undefined && b.is !== undefined && a.is !== b.is)
    );
}

const neverBoth = (a: readonly Condition[], b: readonly Condition[]) => a.some((x) => b.some((y) => contradicts(x, y)));

function conditionAllowsAct(condition: Condition, actId: string): boolean {
    if ("act" in condition) return condition.act === actId;
    if ("not" in condition) return "act" in condition.not ? condition.not.act !== actId : true;
    if ("any" in condition) return condition.any.some((branch) => conditionAllowsAct(branch, actId));
    return true;
}

function whenAllowsAct(when: readonly Condition[] | undefined, actId: string): boolean {
    return (when ?? []).every((c) => conditionAllowsAct(c, actId));
}

function stem(word: string): string {
    const lower = word.toLowerCase().replace(/^['’]+|['’]+$/g, "");
    if (lower.length >= 4 && lower.endsWith("s") && !lower.endsWith("ss")) return lower.slice(0, -1);
    return lower;
}

interface ContentToken {
    raw: string;
    norm: string;
}

function contentTokens(text: string): ContentToken[] {
    const matches = text.match(/[A-Za-z][A-Za-z'’-]{2,}/g) ?? [];
    const tokens: ContentToken[] = [];
    for (const raw of matches) {
        const lower = raw.toLowerCase().replace(/’/g, "'");
        if (STOPWORDS.has(lower)) continue;
        const norm = stem(lower);
        if (norm.length < 3 || STOPWORDS.has(norm)) continue;
        tokens.push({ raw, norm });
    }
    return tokens;
}

/**
 * Returns a human-readable reason if an unconditional `mustNotReveal` text contradicts a knowledge
 * item the same character can give, or null when no overlap is found.
 */
function mustNotRevealConflict(mustNotRevealText: string, k: Knowledge): string | null {
    for (const word of k.mentions ?? []) {
        if (wholePhraseMatch(mustNotRevealText, word)) return `both mention "${word}"`;
    }
    const mnrTokens = contentTokens(mustNotRevealText);
    const kTokens = contentTokens(`${k.fact} ${k.line ?? ""}`);
    if (mnrTokens.length === 0 || kTokens.length === 0) return null;

    const kBigrams = new Set<string>();
    for (let i = 0; i < kTokens.length - 1; i++) {
        kBigrams.add(`${kTokens[i]!.norm} ${kTokens[i + 1]!.norm}`);
    }
    for (let i = 0; i < mnrTokens.length - 1; i++) {
        const key = `${mnrTokens[i]!.norm} ${mnrTokens[i + 1]!.norm}`;
        if (kBigrams.has(key)) return `both mention "${mnrTokens[i]!.raw} ${mnrTokens[i + 1]!.raw}"`;
    }

    const kWords = new Set(kTokens.filter((t) => t.norm.length >= 4).map((t) => t.norm));
    const shared: string[] = [];
    const seen = new Set<string>();
    for (const t of mnrTokens) {
        if (t.norm.length >= 4 && kWords.has(t.norm) && !seen.has(t.norm)) {
            seen.add(t.norm);
            shared.push(t.raw);
        }
    }
    if (shared.length >= 2) {
        return `both mention ${shared.slice(0, 3).map((w) => `"${w}"`).join(" and ")}`;
    }
    return null;
}

/** Core descriptor from a character's `stranger` text (full text plus any leading noun phrase before "in"/"with"/"at"). */
function strangerDescriptors(stranger: string): string[] {
    const trimmed = stranger.trim();
    if (!trimmed) return [];
    const out = [trimmed];
    const head = trimmed.split(/\s+(?:in|with|at|on|by)\s+/i)[0]?.trim();
    if (head && head !== trimmed && head.split(/\s+/).length >= 2) out.push(head);
    return out;
}

const lowerFirst = (text: string) => (text.length > 0 ? text[0]!.toLowerCase() + text.slice(1) : text);

export function improvQualityIssues(entries: GameObjectEntry[]): ImprovQualityIssue[] {
    const issues: ImprovQualityIssue[] = [];
    const warn = (entry: GameObjectEntry, path: Path, message: string) => issues.push({ entry, path, message });

    const checkStageDirection = (entry: GameObjectEntry, path: Path, text: string | undefined) => {
        if (!text) return;
        const match = STAGE_DIRECTION.exec(text);
        if (match) {
            warn(entry, path, `contains stage direction "${match[0]}": write spoken dialogue without *asterisk* actions`);
        }
    };

    const acts = entries.filter((e): e is Extract<GameObjectEntry, { kind: "act" }> => e.kind === "act");
    const characters = entries.flatMap((e) => (e.kind === "character" ? [e.object] : []));
    const charactersById = new Map(characters.map((c) => [c.id, c] as const));
    const knowledgeItems = entries.flatMap((e) => (e.kind === "knowledge" ? [e] : []));

    // Build act reachability graphs for Rule 6 ({ not: { act: X } } leaking into later acts).
    const nextActs = new Map<string, string[]>();
    const prevActs = new Map<string, string[]>();
    for (const act of acts) {
        const targets = (act.object.next ?? []).map((n) => n.act);
        nextActs.set(act.object.id, targets);
        for (const target of targets) {
            prevActs.set(target, [...(prevActs.get(target) ?? []), act.object.id]);
        }
    }
    const reachableFrom = (start: string, edges: ReadonlyMap<string, readonly string[]>): Set<string> => {
        const visited = new Set<string>();
        const queue = [...(edges.get(start) ?? [])];
        while (queue.length > 0) {
            const id = queue.shift()!;
            if (id === start || visited.has(id)) continue;
            visited.add(id);
            for (const next of edges.get(id) ?? []) {
                if (next !== start && !visited.has(next)) queue.push(next);
            }
        }
        return visited;
    };
    const ancestorsCache = new Map<string, Set<string>>();
    const descendantsCache = new Map<string, Set<string>>();
    const ancestorsOf = (id: string) => {
        let set = ancestorsCache.get(id);
        if (!set) {
            set = reachableFrom(id, prevActs);
            ancestorsCache.set(id, set);
        }
        return set;
    };
    const descendantsOf = (id: string) => {
        let set = descendantsCache.get(id);
        if (!set) {
            set = reachableFrom(id, nextActs);
            descendantsCache.set(id, set);
        }
        return set;
    };
    const checkLeakingNotAct = (entry: GameObjectEntry, whenPath: Path, when: readonly Condition[] | undefined) => {
        if (!when || when.length === 0 || acts.length < 3) return;
        when.forEach((cond, cIndex) => {
            if (!("not" in cond) || !("act" in cond.not)) return;
            const excluded = cond.not.act;
            const earlierAllowed = [...ancestorsOf(excluded)].filter((a) => whenAllowsAct(when, a));
            if (earlierAllowed.length === 0) return;
            const laterAllowed = [...descendantsOf(excluded)].filter((b) => whenAllowsAct(when, b)).sort();
            if (laterAllowed.length === 0) return;
            const plural = laterAllowed.length > 1 ? "s" : "";
            const listed = laterAllowed.map((id) => `"${id}"`).join(", ");
            warn(
                entry,
                [...whenPath, cIndex],
                `gating with { not: { act: "${excluded}" } } also matches later act${plural} ${listed}: list the intended acts explicitly or exclude the later act${plural} too`,
            );
        });
    };

    // ── Character checks (Rules 1, 2, 5, 6) ──────────────────────────────────
    for (const entry of entries) {
        if (entry.kind !== "character") continue;
        const c = entry.object;

        // Rule 1: Stage directions in trigger lines, ask, notYet, briefs, and deal lines/notYet.
        (c.triggers ?? []).forEach((t, ti) => {
            checkStageDirection(entry, ["triggers", ti, "line"], t.line);
            checkStageDirection(entry, ["triggers", ti, "ask"], t.ask);
            (t.notYet ?? []).forEach((ny, ni) => checkStageDirection(entry, ["triggers", ti, "notYet", ni, "text"], ny.text));
        });
        (c.briefs ?? []).forEach((b, bi) => {
            checkStageDirection(entry, ["briefs", bi, "text"], b.text);
            checkLeakingNotAct(entry, ["briefs", bi, "when"], b.when);
        });
        (c.situation ?? []).forEach((s, si) => {
            checkLeakingNotAct(entry, ["situation", si, "when"], s.when);
        });

        // Rule 2: Duplicate `asks` strings across concurrent deals on the same character.
        const dealsByAsks = new Map<string, { id: string; when: readonly Condition[] }[]>();
        (c.deals ?? []).forEach((deal, di) => {
            checkStageDirection(entry, ["deals", di, "gives", "line"], deal.gives.line);
            checkStageDirection(entry, ["deals", di, "reveal", "line"], deal.reveal?.line);
            (deal.notYet ?? []).forEach((ny, ni) => checkStageDirection(entry, ["deals", di, "notYet", ni, "text"], ny.text));

            const key = deal.asks.trim().toLowerCase().replace(/\s+/g, " ");
            const earlier = dealsByAsks.get(key) ?? [];
            const overlap = earlier.find((other) => !neverBoth(other.when, deal.when ?? []));
            if (overlap) {
                warn(
                    entry,
                    ["deals", di, "asks"],
                    `deal "${deal.id}" has the same asks ("${deal.asks}") as deal "${overlap.id}" and both can be active at once`,
                );
            }
            dealsByAsks.set(key, [...earlier, { id: deal.id, when: deal.when ?? [] }]);
        });

        // Rule 5 & 6: Third-person pronouns and leaking { not: { act } } in character goals.
        (c.goals ?? []).forEach((g, gi) => {
            const pronoun = THIRD_PERSON_GOAL.exec(g.text);
            if (pronoun) {
                warn(
                    entry,
                    ["goals", gi, "text"],
                    `uses third-person "${pronoun[0]}" in character goal: write goals directly for the character (imperative or second-person), since they appear under "Your own aims right now:"`,
                );
            }
            checkLeakingNotAct(entry, ["goals", gi, "when"], g.when);
        });
    }

    // ── Conversation checks (Rules 1, 3a, 6) ─────────────────────────────────
    for (const entry of entries) {
        if (entry.kind !== "conversation") continue;
        const character = charactersById.get(entry.object.character);
        const giveableKnowledge = character
            ? knowledgeItems
                  .map((k) => k.object)
                  .filter((k) => (k.memory !== undefined || (k.answers ?? []).length > 0) && (canGive(character, k) || mayKnow(character, k)))
            : [];

        entry.object.nodes.forEach((node, nIndex) => {
            if (node.type === "line") {
                checkStageDirection(entry, ["nodes", nIndex, "text"], node.text);
                return;
            }
            if (node.type !== "improv") return;

            checkStageDirection(entry, ["nodes", nIndex, "canned"], node.canned);
            checkStageDirection(entry, ["nodes", nIndex, "fallback", "line"], node.fallback?.line);
            node.brief.forEach((b, bi) => {
                checkStageDirection(entry, ["nodes", nIndex, "brief", bi, "text"], b.text);
                checkLeakingNotAct(entry, ["nodes", nIndex, "brief", bi, "when"], b.when);
            });
            node.mustSay.forEach((m, mi) => {
                checkStageDirection(entry, ["nodes", nIndex, "mustSay", mi, "text"], m.text);
                checkLeakingNotAct(entry, ["nodes", nIndex, "mustSay", mi, "when"], m.when);
            });
            node.outcomes.forEach((o, oi) => {
                checkStageDirection(entry, ["nodes", nIndex, "outcomes", oi, "line"], o.line);
            });
            node.situation.forEach((s, si) => checkLeakingNotAct(entry, ["nodes", nIndex, "situation", si, "when"], s.when));
            node.knows.forEach((k, ki) => checkLeakingNotAct(entry, ["nodes", nIndex, "knows", ki, "when"], k.when));

            // Rule 3a & 6: Unconditional mustNotReveal conflicting with giveable knowledge; leaking { not: { act } }.
            node.mustNotReveal.forEach((m, mi) => {
                checkLeakingNotAct(entry, ["nodes", nIndex, "mustNotReveal", mi, "when"], m.when);
                if (!character || (m.when?.length ?? 0) > 0 || !m.text.trim()) return;
                for (const k of giveableKnowledge) {
                    const reason = mustNotRevealConflict(m.text, k);
                    if (reason) {
                        warn(
                            entry,
                            ["nodes", nIndex, "mustNotReveal", mi, "text"],
                            `unconditional mustNotReveal conflicts with knowledge item "${k.id}" that "${character.id}" can give (${reason}): gate mustNotReveal with when, add "${k.id}" to doesNotKnow, or scope its acts`,
                        );
                    }
                }
            });
        });
    }

    // ── Knowledge checks (Rules 1, 3b, 3c) ───────────────────────────────────
    for (const entry of knowledgeItems) {
        const k = entry.object;
        checkStageDirection(entry, ["line"], k.line);
        checkStageDirection(entry, ["memory", "reminisce"], k.memory?.reminisce);

        if (k.common === true) {
            if (acts.length > 1 && (k.acts?.length ?? 0) === 0) {
                warn(
                    entry,
                    ["common"],
                    `common knowledge item "${k.id}" has no acts scope in a multi-act game: it will be added to every character's sheet in every act; set acts or move it to character knows`,
                );
            }
            if (k.line) {
                const speech = COMMON_CHARACTER_SPEECH.exec(k.line) ?? COMMON_SELF_INTRO.exec(k.line);
                if (speech) {
                    warn(
                        entry,
                        ["line"],
                        `common knowledge item "${k.id}" has character-specific speech ("${speech[0]}") in line, which is shared across the cast: rewrite neutrally or move to a character's knows`,
                    );
                }
            }
            if (k.fact) {
                // Ignore double-quoted speech inside a neutral fact.
                const unquoted = k.fact.replace(/"[^"]*"/g, " ");
                const firstPerson = FIRST_PERSON_FACT.exec(unquoted);
                if (firstPerson) {
                    warn(
                        entry,
                        ["fact"],
                        `common knowledge item "${k.id}" uses first-person wording ("${firstPerson[0]}") in fact, which is shared across the cast: write the fact neutrally or move to a character's knows`,
                    );
                }
            }
        }
    }

    // ── Goal ask checks (Rule 4) ─────────────────────────────────────────────
    for (const act of acts) {
        for (const { goal, path } of goalTree(act.object.goals)) {
            if (goal.ask !== undefined) continue;
            const trimmed = goal.name.trim();
            const talkMatch = TALK_GOAL_PREFIX.exec(trimmed);
            if (talkMatch) {
                warn(
                    act,
                    [...path, "name"],
                    `goal "${goal.id}" starts with "${talkMatch[0].trim()}" and has no ask field: the engine turns it into an awkward question like "How do I ${lowerFirst(trimmed)}?" — set ask: false or write an explicit ask`,
                );
                continue;
            }
            if (characters.length === 0) continue;
            if (characters.some((c) => wholePhraseMatch(trimmed, c.name))) continue;

            let matchedStranger = false;
            for (const c of characters) {
                if (!c.stranger) continue;
                const desc = strangerDescriptors(c.stranger).find((d) => wholePhraseMatch(trimmed, d));
                if (desc) {
                    warn(
                        act,
                        [...path, "name"],
                        `goal "${goal.id}" refers to "${desc}" (stranger description of "${c.id}") without matching "${c.name}" and has no ask field: set ask: false or write an explicit ask`,
                    );
                    matchedStranger = true;
                    break;
                }
            }
            if (matchedStranger) continue;

            const roleMatch = CHARACTER_ROLE_WORDS.exec(trimmed) ?? DESCRIPTIVE_SPECIES.exec(trimmed);
            if (roleMatch) {
                warn(
                    act,
                    [...path, "name"],
                    `goal "${goal.id}" refers to "${roleMatch[0]}" without matching any character's name and has no ask field: the engine may ask that character about themselves — set ask: false or write an explicit ask`,
                );
            }
        }
    }

    return issues;
}
