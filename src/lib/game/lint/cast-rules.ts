import { earlyFactUses, earlyNameUses } from "@/lib/game/fact-uses";
import { goalTree } from "@/lib/game/goal-tree";
import { improvQualityIssues } from "@/lib/game/improv-quality";
import type { GameAnalysis, Rule } from "@/lib/game/lint/analysis";
import type { Report } from "@/lib/game/lint/finding";
import { alwaysHoldsDuringWeek, flatEffects, triggerEffects } from "@/lib/game/lint/triggers";
import { referencesOf } from "@/lib/game/references";
import { isDirectorPersonality, type Effect, type Path } from "@/schemas/game-objects";

/** What a path leads to in an object. */
function valueAt(object: unknown, path: Path): unknown {
    return path.reduce<unknown>((at, key) => (at !== null && typeof at === "object" ? (at as Record<string | number, unknown>)[key] : undefined), object);
}

/**
 * Game-wide says lines (Punland schema 1.44). Empty text is refused by the engine; digits warn so
 * hidden scores are described in words.
 */
function gameSays({ game }: GameAnalysis, { error, warn }: Report) {
    if (!game) return;
    (game.object.says ?? []).forEach((line, i) => {
        const textPath: Path = ["says", i, "text"];
        if (!line.text.trim()) {
            error(game, textPath, "says line is empty");
        } else if (/\d/.test(line.text)) {
            warn(game, textPath, "contains digits; describe stats and scores in words, never as numbers");
        }
    });
}

/**
 * Trigger gate awareness: notYet (Punland schema 1.46) & offline ask (schema 1.90). Empty text is
 * refused by the engine; digits warn so hidden scores are described in words.
 */
function triggerGates({ entries }: GameAnalysis, { error, warn }: Report) {
    for (const entry of entries) {
        if (entry.kind !== "character") continue;
        (entry.object.triggers ?? []).forEach((trigger, tIndex) => {
            if (trigger.ask !== undefined && !trigger.ask.trim()) {
                error(entry, ["triggers", tIndex, "ask"], `trigger "${trigger.id}": ask text is empty`);
            }
            (trigger.notYet ?? []).forEach((ny, nIndex) => {
                const textPath: Path = ["triggers", tIndex, "notYet", nIndex, "text"];
                if (!ny.text.trim()) {
                    error(entry, textPath, `trigger "${trigger.id}": notYet text is empty`);
                } else if (/\d/.test(ny.text)) {
                    warn(entry, textPath, "contains digits; describe what is needed in words, never as numbers");
                }
            });
        });
    }
}

/** Improv nodes with no fallback outcome or a blank line. */
function improvNodes({ entries }: GameAnalysis, { warn }: Report) {
    for (const entry of entries) {
        if (entry.kind !== "conversation") continue;
        entry.object.nodes.forEach((node, n) => {
            if (node.type !== "improv") return;
            if (!node.fallback) warn(entry, ["nodes", n, "fallback"], `improv node "${node.id}" has no fallback outcome`);
            node.situation.forEach((line, i) => {
                if (!line.text.trim()) warn(entry, ["nodes", n, "situation", i, "text"], `improv node "${node.id}" has a blank situation line`);
            });
            node.knows.forEach((line, i) => {
                if (!line.text.trim()) warn(entry, ["nodes", n, "knows", i, "text"], `improv node "${node.id}" has a blank knows line`);
            });
            node.mustNotReveal.forEach((line, i) => {
                if (!line.text.trim()) warn(entry, ["nodes", n, "mustNotReveal", i, "text"], `improv node "${node.id}" has a blank must-not-reveal line`);
            });
            node.brief.forEach((line, i) => {
                if (!line.text.trim()) warn(entry, ["nodes", n, "brief", i, "text"], `improv node "${node.id}" has a blank line in what they know now`);
            });
            node.mustSay.forEach((line, i) => {
                if (!line.text.trim()) warn(entry, ["nodes", n, "mustSay", i, "text"], `improv node "${node.id}" has a blank must-say line`);
            });
        });
    }
}

/**
 * Questions (Punland docs/CONVERSATIONS.md). One nobody can answer is a dead end: the player asks around
 * for good.
 */
function questions({ entries, allEffects, knowledge, givers }: GameAnalysis, { error, warn }: Report) {
    const asked = new Set(allEffects.flatMap((e) => ("ask" in e ? [e.ask] : [])));
    for (const entry of entries) {
        if (entry.kind !== "question") continue;
        const { id, opensWhen } = entry.object;
        const answering = knowledge.filter((k) => (k.object.answers ?? []).includes(id));
        if (answering.length === 0) {
            error(entry, [], `question "${id}" has no answer: no knowledge item answers it, so the player would ask around for good`);
        } else if (answering.every((k) => givers(k.object).length === 0)) {
            const items = answering.map((k) => `"${k.object.id}"`).join(", ");
            error(entry, [], `question "${id}" can't be answered: no character knows ${items}, and ${answering.length === 1 ? "it isn't" : "none is"} common knowledge`);
        }
        if (opensWhen === undefined && !asked.has(id)) {
            warn(entry, [], `question "${id}" never opens: it has no opensWhen, and no ask effect opens it`);
        }
    }
}

/** Goals the player asks about (Punland schema 1.31). */
function askableGoals({ entries, goals, knowledge }: GameAnalysis, { warn }: Report) {
    // An answer naming an id that is both a question and a goal is ambiguous.
    for (const entry of entries) {
        if (entry.kind === "question" && goals.has(entry.object.id)) {
            warn(entry, ["id"], `question "${entry.object.id}" has a goal's id: a knowledge item answering "${entry.object.id}" can't say which it answers, and the game refuses it`);
        }
    }
    // A goal the player is to ask about, in their own words, that nothing answers: everyone shrugs.
    for (const entry of entries) {
        if (entry.kind !== "act") continue;
        for (const { goal, path } of goalTree(entry.object.goals)) {
            if (typeof goal.ask === "string" && !knowledge.some((k) => (k.object.answers ?? []).includes(goal.id))) {
                warn(entry, [...path, "ask"], `goal "${goal.id}" is asked about ("${goal.ask}"), but no knowledge item answers it: every character can only shrug`);
            }
        }
    }
}

/** A unique item is asked of its holders in a conversation: one placed in a room the player can reach. */
function unaskableKnowledge({ rooms, reachedRooms, characters, knowledge, talkers }: GameAnalysis, { warn }: Report) {
    const placedIn = (character: string) =>
        rooms.filter((r) => r.object.hotspots.some((h) => "entity" in h.target && h.target.entity === character)).map((r) => r.object.id);
    for (const entry of knowledge) {
        const holders = characters.filter((c) => c.knows?.includes(entry.object.id));
        if (entry.object.common || holders.length === 0) continue;
        const askable = holders.some((c) => talkers.has(c.id) && placedIn(c.id).some((room) => reachedRooms.has(room)));
        if (!askable) {
            const who = holders.map((c) => `"${c.id}"`).join(", ");
            warn(entry, [], `knowledge item "${entry.object.id}" can't be asked for: ${holders.length === 1 ? `its holder ${who} is not` : `none of its holders ${who} is`} in a room the player can reach with an improvised conversation`);
        }
    }
}

/** Knowledge nothing learns, or with no line or fact to tell. */
function unlearnedKnowledge({ allEffects, knowledge }: GameAnalysis, { warn }: Report) {
    const learned = new Set(allEffects.flatMap((eff) => ("learn" in eff ? [eff.learn] : [])));
    for (const entry of knowledge) {
        if (entry.object.memory === undefined) {
            // One that answers nothing is a fact the player finds out by himself (Punland schema 1.68).
            if ((entry.object.answers ?? []).length === 0) {
                if (!learned.has(entry.object.id)) warn(entry, [], `fact "${entry.object.id}" is never learned: no effect learns it, and it answers no question or goal`);
            } else if (!(entry.object.line ?? "").trim()) warn(entry, ["line"], `knowledge item "${entry.object.id}" has no line to say without the AI`);
        }
        if (!entry.object.fact.trim()) warn(entry, ["fact"], `knowledge item "${entry.object.id}" has no fact for the AI to tell`);
    }
}

/**
 * Facts given away too early (Punland schema 1.68). A text that says a fact's giveaway word must only
 * show once the player knows the fact.
 */
function earlyFacts({ entries, triggers }: GameAnalysis, { warn }: Report) {
    const factPlaces = triggers.map((t) => ({ ...t, said: triggerEffects(t) }));
    for (const use of earlyFactUses(entries, factPlaces)) {
        warn(use.entry, use.path, use.message);
    }
    // A stranger's name is a fact too (Punland schema 1.70): what the player says or reads as his
    // own uses it only once he has heard it.
    for (const use of earlyNameUses(entries, factPlaces)) {
        warn(use.entry, use.path, use.message);
    }
}

/** Improv dialogue quality: recurring authoring issues on Punland character sheets, deals, goals and knowledge. */
function improvQuality({ entries }: GameAnalysis, { warn }: Report) {
    for (const issue of improvQualityIssues(entries)) {
        warn(issue.entry, issue.path, issue.message);
    }
}

/** Rankings: the entries conditions name, the boards that show them, and entries never on the chart. */
function rankingEntries({ entries, rankings, never }: GameAnalysis, { error, warn }: Report) {
    for (const entry of entries) {
        // A rank condition's entry is one of its ranking's.
        for (const ref of referencesOf(entry)) {
            // A board hotspot or a showRanking effect names a ranking too, but has no entry (#1840).
            if (ref.kind !== "ranking" || ref.path[ref.path.length - 1] !== "rank") continue;
            const ranking = rankings.get(ref.id);
            const condition = valueAt(entry.object, ref.path.slice(0, -1)) as { entry: string } | undefined;
            if (ranking && condition && !ranking.entries.some((e) => e.id === condition.entry)) {
                error(entry, [...ref.path.slice(0, -1), "entry"], `ranking "${ref.id}" has no entry "${condition.entry}"`);
            }
        }
        if (entry.kind === "room") {
            entry.object.hotspots.forEach((h, i) => {
                if (h.size !== undefined && h.board === undefined) warn(entry, ["hotspots", i, "size"], `hotspot ${h.id} says how many places its board shows, but shows no ranking`);
            });
        }
        if (entry.kind !== "ranking") continue;
        // An entry none of whose rows holds is off the chart (#1844): fine while it lasts, such as a
        // musician who has joined the band, but one that is never on it is likely a mistake.
        entry.object.entries.forEach((e, i) => {
            const blocked = e.score.map((row) => (row.when ?? []).map(never).find((r) => r !== null));
            if (blocked.every((r) => r !== undefined)) {
                warn(entry, ["entries", i, "score"], `entry "${e.id}" of ranking "${entry.object.id}" is never on the chart: no score row of it can hold (${blocked[0]})`);
            }
        });
    }
}

/** The band: who joins on what, and instruments nobody plays. */
function band({ entries, plays }: GameAnalysis, { error, warn }: Report) {
    const played = new Set([...plays.values()].flat());
    for (const entry of entries) {
        // A character joins the band on an instrument they play.
        for (const ref of referencesOf(entry)) {
            if (ref.kind !== "instrument" || ref.path.at(-1) !== "as") continue;
            const effect = valueAt(entry.object, ref.path.slice(0, -1)) as { join: string } | undefined;
            const theirs = effect && plays.get(effect.join);
            if (theirs && !theirs.includes(ref.id)) {
                error(entry, ref.path, `character "${effect.join}" joins the band as "${ref.id}", which they do not play`);
            }
        }
        if (entry.kind === "instrument" && !played.has(entry.object.id)) {
            warn(entry, [], `instrument "${entry.object.id}": no character plays it`);
        }
    }
}

/** The week director judges a member's mood by their personality (Punland schema 1.49). */
function personalities({ entries, triggers }: GameAnalysis, { warn }: Report) {
    const recruited = new Set(
        triggers
            .filter((t) => t.entry.kind === "character" && t.path[0] === "deals")
            .flatMap((t) => flatEffects(t.effects))
            .flatMap((eff) => ("join" in eff ? [eff.join] : [])),
    );
    for (const entry of entries) {
        if (entry.kind !== "character") continue;
        const { id, personality } = entry.object;
        const { caresAbout = [], dislikes = [], grumbles = [] } = isDirectorPersonality(personality) ? personality : {};
        if (recruited.has(id) && caresAbout.length === 0) {
            warn(entry, ["personality", "caresAbout"], `character "${id}" can be recruited by a deal, but nothing says what they care about`);
        }
        dislikes.forEach((other, i) => {
            if (other === id) warn(entry, ["personality", "dislikes", i], `character "${id}" dislikes themselves`);
        });
        grumbles.forEach((text, i) => {
            if (/\d/.test(text)) warn(entry, ["personality", "grumbles", i], "contains digits; write warning lines in words, never as numbers");
        });
    }
}

/** Weeks and days in a week (Punland schema 1.49, 1.51). */
function weeks({ weeksEntry, roomsById, triggers, allEffects, knowledge }: GameAnalysis, { error, warn }: Report) {
    const knowledgeById = new Map(knowledge.map((k) => [k.object.id, k.object] as const));
    const hasEndDayEffect = (effects: readonly Effect[]): boolean => {
        const seen = new Set<string>();
        const check = (list: readonly Effect[]): boolean => {
            for (const e of flatEffects(list)) {
                if ("endDay" in e) return true;
                if ("learn" in e && !seen.has(e.learn)) {
                    seen.add(e.learn);
                    const k = knowledgeById.get(e.learn);
                    if (k?.effects && check(k.effects)) return true;
                }
            }
            return false;
        };
        return check(effects);
    };
    if (weeksEntry) {
        const weeks = weeksEntry.object;
        const showRoom = roomsById.get(weeks.show.room);
        if (showRoom) {
            const showSpot = showRoom.hotspots.find((h) => h.id === weeks.show.hotspot);
            if (!showSpot) {
                error(weeksEntry, ["show", "hotspot"], `"${weeks.show.hotspot}" is not a hotspot of room "${weeks.show.room}"`);
            } else {
                const alwaysHolding = showSpot.interactions.filter((i) => i.item === undefined && alwaysHoldsDuringWeek(i.when, weeks.from, weeks.until));
                if (alwaysHolding.length === 0) {
                    warn(
                        weeksEntry,
                        ["show", "hotspot"],
                        'has no interaction whose "when" can always hold during a week; the week could get stuck unable to close',
                    );
                } else if (alwaysHolding.every((i) => hasEndDayEffect(i.effects))) {
                    warn(
                        weeksEntry,
                        ["show", "hotspot"],
                        'every interaction that can always hold during a week has endDay, which is blocked on show night, so the week could get stuck unable to close',
                    );
                }
            }
        }
        if (weeks.unit === "days" && !allEffects.some((eff) => "endDay" in eff)) {
            warn(
                weeksEntry,
                ["unit"],
                'weeks uses unit "days", but nothing in the game has an endDay effect, so days will never advance toward the show',
            );
        }
    } else {
        for (const t of triggers) {
            for (const { effect: eff, path } of triggerEffects(t)) {
                if ("endDay" in eff || "startDay" in eff) {
                    warn(t.entry, path, `${t.label}: ${"endDay" in eff ? "endDay" : "startDay"} does nothing without a weeks config`);
                }
            }
        }
    }
}

/** The week director (Punland schema 1.49). */
function weekDirector({ weeksEntry, has, rankings, sums, plays }: GameAnalysis, { error, warn }: Report) {
    const director = weeksEntry?.object.director;
    if (!weeksEntry || !director) return;
    if (director.rival !== undefined && director.ranking !== undefined) {
        const ranking = rankings.get(director.ranking);
        if (ranking && !ranking.entries.some((e) => e.id === director.rival)) {
            error(weeksEntry, ["director", "rival"], `"${director.rival}" is not an entry of the ranking "${director.ranking}"`);
        }
    }
    (director.scores ?? []).forEach((statId, sIndex) => {
        if (sums.has(statId)) {
            error(weeksEntry, ["director", "scores", sIndex], `"${statId}" is the sum of other stats: swing its parts instead`);
        }
    });
    (director.recruitable ?? []).forEach((rec, rIndex) => {
        const theirs = plays.get(rec.character);
        if (theirs && has("instrument", rec.instrument) && !theirs.includes(rec.instrument)) {
            error(weeksEntry, ["director", "recruitable", rIndex, "instrument"], `is not an instrument "${rec.character}" plays`);
        }
    });
    if (director.news) {
        for (const key of ["quiet", "leave", "poach", "join", "swingUp", "swingDown"] as const) {
            (director.news[key] ?? []).forEach((text, nIndex) => {
                if (/\d/.test(text)) {
                    warn(weeksEntry, ["director", "news", key, nIndex], "contains digits; write week news in words, never as numbers");
                }
            });
        }
    }
}

export const castRules: Rule[] = [gameSays, triggerGates, improvNodes, questions, askableGoals, unaskableKnowledge, unlearnedKnowledge, earlyFacts, improvQuality, rankingEntries, band, personalities, weeks, weekDirector];
