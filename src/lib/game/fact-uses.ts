import { goalTree } from "@/lib/game/goal-tree";
import type { Condition, Effect, GameObjectEntry, Path } from "@/schemas/game-objects";

/**
 * Facts given away too early (Punland schema 1.68). A knowledge item's `mentions` are the words that
 * give it away; a text that says one, where the player may not know the fact yet, is reported.
 *
 * A text is safe when its own conditions make sure the fact is known: `{ known: <fact> }`, or a
 * condition that only ever comes to hold once it is, worked out from where the game sets it: a flag
 * set, a goal reached, an item given or picked up only where the fact is known (or learned in the
 * same place), an act after one with a goal that needs it. A text in the same place as a `learn` of
 * the fact is safe too: that is where the player finds it out. A character's chat sheet may say what
 * the character itself knows (`knows` the fact): it is how the player hears it.
 */

/** A place where effects run, as lint/triggers.ts finds them, with each effect's path. */
export interface EffectPlace {
    entry: GameObjectEntry;
    /** The room it is in, if any: a fact learned on entering the room is known there. */
    room?: string;
    when: Condition[];
    effects: Effect[];
    label: string;
    /** Where it is in its object: a goal's `onReach` runs only once that goal is reached. */
    path?: Path;
    said: { effect: Effect; path: Path }[];
}

export interface EarlyFactUse {
    entry: GameObjectEntry;
    path: Path;
    message: string;
}

interface Fact {
    id: string;
    words: string[];
}

/** The giveaway words of `facts` that `text` says, as whole words, case ignored. */
export function wordsIn(text: string, facts: readonly Fact[]): { fact: string; word: string }[] {
    const found: { fact: string; word: string }[] = [];
    for (const fact of facts) {
        const word = fact.words.find((w) => new RegExp(`(^|[^\\p{L}\\p{N}])${escape(w)}($|[^\\p{L}\\p{N}])`, "iu").test(text));
        if (word !== undefined) found.push({ fact: fact.id, word });
    }
    return found;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

type Atom = string;
const atomOf = (c: Condition): Atom | undefined => {
    if ("flag" in c && (c.is === undefined || c.is === true)) return `flag:${c.flag}`;
    if ("goal" in c) return `goal:${c.goal}`;
    if ("shown" in c) return `shown:${c.shown}`;
    if ("has" in c) return `item:${c.has}`;
    if ("pickedUp" in c) return `item:${c.pickedUp}`;
    if ("act" in c) return `act:${c.act}`;
    return undefined;
};

/** Whether `effects` learn the fact, nested ones included. */
function learns(effects: readonly Effect[], fact: string): boolean {
    return effects.some(
        (e) =>
            ("learn" in e && e.learn === fact) ||
            ("compose" in e && e.onWritten !== undefined && learns(e.onWritten, fact)) ||
            ("connect" in e && e.onSolved !== undefined && learns(e.onSolved, fact)) ||
            ("prompt" in e && e.options.some((o) => learns(o.effects, fact))),
    );
}

/** What reaching a goal does runs with that goal reached: its place's conditions, with that goal's. */
function whenOf(place: EffectPlace): readonly Condition[] {
    if (place.entry.kind !== "act" || place.path === undefined) return place.when;
    const at = place.path.lastIndexOf("onReach");
    if (at < 0) return place.when;
    const goalPath = JSON.stringify(place.path.slice(0, at));
    const goal = goalTree(place.entry.object.goals).find(({ path }) => JSON.stringify(path) === goalPath)?.goal.id;
    return goal === undefined ? place.when : [{ goal } as Condition, ...place.when];
}

/**
 * For one fact, whether a list of conditions makes sure it is known: a greatest fixed point over
 * the conditions the game sets, each implying the fact while every place that sets it does.
 */
/** How the game gives one fact: the effects that give it, and the condition that it is known. */
interface Knowing {
    learns: (effects: readonly Effect[]) => boolean;
    known: (c: Condition) => boolean;
}

const factKnowing = (fact: string): Knowing => ({ learns: (effects) => learns(effects, fact), known: (c) => "known" in c && c.known === fact });

function knowsFact(entries: GameObjectEntry[], places: readonly EffectPlace[], knowing: Knowing): (when: readonly Condition[], effects?: readonly Effect[], room?: string) => boolean {
    const setters = new Map<Atom, EffectPlace[]>();
    const add = (atom: Atom, place: EffectPlace) => setters.set(atom, [...(setters.get(atom) ?? []), place]);
    const acts = entries.flatMap((e) => (e.kind === "act" ? [e.object] : []));
    const tree = acts.flatMap((a) => goalTree(a.goals));
    const children = new Map(tree.map(({ goal }) => [goal.id, (goal.goals ?? []).map((g) => g.id)] as const));
    // A goal shows once it or a goal below it is added or reached, or a goal that opens it is reached.
    const ancestors = new Map<string, string[]>();
    for (const [id, kids] of children) for (const kid of kids) ancestors.set(kid, [...(ancestors.get(kid) ?? []), id]);
    const shownBy = (id: string): string[] => [id, ...(ancestors.get(id) ?? []).flatMap(shownBy)];
    const openers = new Map<string, string[]>();
    for (const { goal } of tree) for (const opened of goal.opens ?? []) openers.set(opened, [...(openers.get(opened) ?? []), goal.id]);
    const hidden = new Set(tree.flatMap(({ goal }) => (goal.hidden === true ? [goal.id] : [])));

    for (const place of places) {
        for (const { effect } of place.said) {
            if ("set" in effect && (effect.to === undefined || effect.to === true)) add(`flag:${effect.set}`, place);
            if ("reachGoal" in effect) add(`goal:${effect.reachGoal}`, place);
            if ("give" in effect) add(`item:${effect.give}`, place);
            if ("pickUp" in effect) add(`item:${effect.pickUp}`, place);
            const named = "addGoal" in effect ? effect.addGoal : "reachGoal" in effect ? effect.reachGoal : undefined;
            if (named !== undefined) for (const id of shownBy(named)) add(`shown:${id}`, place);
        }
    }
    const startItems = new Set(entries.flatMap((e) => (e.kind === "game" ? e.object.start.items : [])));

    const implies = new Map<Atom, boolean>();
    for (const atom of setters.keys()) {
        // A goal that is not hidden shows from the start of its act, known or not.
        const startsHeld = (atom.startsWith("item:") && startItems.has(atom.slice(5))) || (atom.startsWith("shown:") && !hidden.has(atom.slice(6)));
        implies.set(atom, !startsHeld);
    }
    for (const id of children.keys()) if (!implies.has(`goal:${id}`)) implies.set(`goal:${id}`, true);
    for (const id of hidden) if (!implies.has(`shown:${id}`) && (openers.get(id) ?? []).length > 0) implies.set(`shown:${id}`, true);

    // Rooms whose entering always learns it: anything there happens with the fact known.
    const learnedIn = new Set(
        entries.flatMap((e) => (e.kind === "room" && (e.object.onStart ?? []).some((r) => (r.when ?? []).length === 0 && knowing.learns(r.effects)) ? [e.object.id] : [])),
    );
    const holds = (when: readonly Condition[], effects: readonly Effect[] = [], room?: string): boolean =>
        (room !== undefined && learnedIn.has(room)) || knowing.learns(effects) || when.some((c) => knowing.known(c) || atomHolds(atomOf(c)));
    const atomHolds = (atom: Atom | undefined): boolean => {
        if (atom === undefined) return false;
        if (atom.startsWith("act:")) {
            // An act is played once every top goal of the acts before it is reached.
            const at = acts.findIndex((a) => a.id === atom.slice(4));
            return at > 0 && acts.slice(0, at).some((a) => a.goals.some((g) => implies.get(`goal:${g.id}`) === true));
        }
        return implies.get(atom) === true;
    };

    for (let changed = true; changed; ) {
        changed = false;
        for (const [atom, now] of implies) {
            if (!now) continue;
            const kids = atom.startsWith("goal:") ? (children.get(atom.slice(5)) ?? []) : [];
            const byKids = kids.some((k) => implies.get(`goal:${k}`) === true);
            const opens = atom.startsWith("shown:") ? (openers.get(atom.slice(6)) ?? []) : [];
            const set = setters.get(atom) ?? [];
            const bySetters = set.every((p) => holds(whenOf(p), p.effects, p.room));
            // Each way the game can make it hold must know the fact: all its sub-goals, or what sets it.
            const ways = [...(kids.length > 0 ? [byKids] : []), ...(set.length > 0 ? [bySetters] : []), ...opens.map((g) => implies.get(`goal:${g}`) === true)];
            const next = ways.length > 0 && ways.every(Boolean);
            if (!next) {
                implies.set(atom, false);
                changed = true;
            }
        }
    }
    return holds;
}

/** Every text that says a fact's giveaway word where the player may not know the fact yet. */
export function earlyFactUses(entries: GameObjectEntry[], places: readonly EffectPlace[]): EarlyFactUse[] {
    const facts: Fact[] = entries.flatMap((e) => (e.kind === "knowledge" && (e.object.mentions ?? []).length > 0 ? [{ id: e.object.id, words: e.object.mentions ?? [] }] : []));
    if (facts.length === 0) return [];
    const knows = new Map(facts.map((f) => [f.id, knowsFact(entries, places, factKnowing(f.id))]));
    const uses: EarlyFactUse[] = [];
    const check = (entry: GameObjectEntry, path: Path, text: string, when: readonly Condition[], effects: readonly Effect[] = [], holder?: readonly string[], room?: string) => {
        for (const { fact, word } of wordsIn(text, facts)) {
            if (holder?.includes(fact)) continue;
            if (knows.get(fact)?.(when, effects, room)) continue;
            const quote = text.length > 60 ? `${text.slice(0, 57)}...` : text;
            uses.push({
                entry,
                path,
                message: `"${quote}" says "${word}", which gives away fact "${fact}", but can show before the player knows it: add { known: "${fact}" } to its conditions, or learn it there`,
            });
        }
    };

    for (const place of places) {
        for (const { effect, path } of place.said) {
            if ("say" in effect) check(place.entry, [...path, "say"], effect.say, whenOf(place), place.effects, undefined, place.room);
            if ("caption" in effect) check(place.entry, [...path, "caption"], effect.caption, whenOf(place), place.effects, undefined, place.room);
            if ("snap" in effect) check(place.entry, [...path, "snap"], effect.snap, whenOf(place), place.effects, undefined, place.room);
        }
    }
    const knowsOf = new Map(entries.flatMap((e) => (e.kind === "character" ? [[e.object.id, e.object.knows ?? []] as const] : [])));
    for (const entry of entries) {
        if (entry.kind === "room") {
            entry.object.hotspots.forEach((h, i) => {
                const present = h.presentWhen ?? [];
                if (h.name !== undefined) check(entry, ["hotspots", i, "name"], h.name, present, [], undefined, entry.object.id);
                h.names?.forEach((n, j) => check(entry, ["hotspots", i, "names", j, "name"], n.name, [...present, ...n.when], [], undefined, entry.object.id));
            });
        } else if (entry.kind === "item") {
            const has: Condition[] = [{ has: entry.object.id }];
            check(entry, ["name"], entry.object.name, has);
            check(entry, ["noUse"], entry.object.noUse, has);
        } else if (entry.kind === "character") {
            const own = entry.object.knows ?? [];
            (entry.object.briefs ?? []).forEach((b, i) => check(entry, ["briefs", i, "text"], b.text, b.when ?? [], [], own));
            (entry.object.situation ?? []).forEach((s, i) => check(entry, ["situation", i, "text"], s.text, s.when ?? [], [], own));
        } else if (entry.kind === "conversation") {
            const own = knowsOf.get(entry.object.character) ?? [];
            const learnsHere = entry.object.nodes.flatMap((n) => (n.type === "action" ? n.effects : n.type === "improv" ? n.outcomes.flatMap((o) => o.effects) : []));
            entry.object.nodes.forEach((node, n) => {
                const at: Path = ["nodes", n];
                if (node.type === "line") check(entry, [...at, "text"], node.text, [], learnsHere);
                else if (node.type === "choice") node.options.forEach((o, i) => check(entry, [...at, "options", i, "text"], o.text, o.when ?? [], learnsHere));
                else if (node.type === "improv") {
                    check(entry, [...at, "persona"], node.persona, [], [], own);
                    check(entry, [...at, "canned"], node.canned, [], [], own);
                    node.situation.forEach((p, i) => check(entry, [...at, "situation", i, "text"], p.text, p.when ?? [], [], own));
                    node.knows.forEach((p, i) => check(entry, [...at, "knows", i, "text"], p.text, p.when ?? [], [], own));
                    node.brief.forEach((p, i) => check(entry, [...at, "brief", i, "text"], p.text, p.when ?? [], [], own));
                    node.mustSay.forEach((p, i) => check(entry, [...at, "mustSay", i, "text"], p.text, p.when ?? [], [], own));
                }
            });
        } else if (entry.kind === "game") {
            (entry.object.says ?? []).forEach((line, i) => check(entry, ["says", i, "text"], line.text, line.when ?? []));
        }
    }
    return uses;
}

/** Words before a name that don't make it on their own: "Mr" isn't Mr P. Ano (as Punland's domain/names.ts). */
const TITLES: ReadonlySet<string> = new Set(["the", "mr", "mrs", "ms", "miss", "dr", "sir", "lady", "lord", "colonel", "captain"]);

const wholeIn = (words: string, text: string, caseSensitive: boolean): boolean =>
    new RegExp(`(?<![\\p{L}\\p{N}'’-])${escape(words)}(?![\\p{L}\\p{N}-])`, caseSensitive ? "u" : "iu").test(text);

/**
 * The form of a name a text says, as Punland hears it (domain/names.ts `saysName`): the whole name
 * in any case, with its hyphens as spaces or dropped, or its first word capitalised as in the name,
 * unless that word is a title or shorter than three letters.
 */
export function nameSaid(name: string, text: string): string | undefined {
    const full = name.trim();
    if (full === "") return undefined;
    const form = [full, full.replace(/-/g, " "), full.replace(/-/g, "")].find((f) => wholeIn(f, text, false));
    if (form !== undefined) return form;
    const first = full.split(/\s+/)[0]!;
    if (first === full || first.length < 3 || TITLES.has(first.toLowerCase().replace(/\.$/, ""))) return undefined;
    return wholeIn(first, text, true) ? first : undefined;
}

/** Whether `effects` let the player hear the name: someone else says it, or a caption or call-out shows it. */
function hearsName(effects: readonly Effect[], name: string): boolean {
    return effects.some(
        (e) =>
            ("say" in e && e.by !== undefined && e.by !== "player" && nameSaid(name, e.say) !== undefined) ||
            ("caption" in e && nameSaid(name, e.caption) !== undefined) ||
            ("snap" in e && nameSaid(name, e.snap) !== undefined) ||
            ("announce" in e && nameSaid(name, e.announce) !== undefined) ||
            ("compose" in e && e.onWritten !== undefined && hearsName(e.onWritten, name)) ||
            ("connect" in e && e.onSolved !== undefined && hearsName(e.onSolved, name)),
    );
}

/** The line a character says as a place's effects run: its trigger's, deal's or knowledge item's. */
function spokenLine(place: EffectPlace): string | undefined {
    const { entry, path } = place;
    if (entry.kind === "knowledge") return entry.object.line;
    if (entry.kind !== "character" || path === undefined) return undefined;
    if (path[0] === "triggers" && typeof path[1] === "number") return entry.object.triggers?.[path[1]]?.line;
    if (path[0] === "deals" && typeof path[1] === "number") {
        const deal = entry.object.deals?.[path[1]];
        return path[2] === "gives" ? deal?.gives.line : path[2] === "reveal" ? deal?.reveal?.line : undefined;
    }
    return undefined;
}

/**
 * Names used before the player has heard them (Punland schema 1.65 `stranger`, 1.70 `named`). A
 * character with a `stranger` description is a stranger until a line he hears says its name: the
 * name is a fact he obtains. What the player says or reads as his own (his lines, hotspot buttons,
 * item text, his choices and deal buttons, goal names) may use the name only where it is sure to be
 * heard: `{ named: <character> }`, a condition that only holds once it is, or the same place letting
 * him hear it. Other characters may say it: that is how he hears it.
 */
export function earlyNameUses(entries: GameObjectEntry[], places: readonly EffectPlace[]): EarlyFactUse[] {
    const strangers = entries.flatMap((e) => (e.kind === "character" && e.object.stranger !== undefined ? [{ id: e.object.id, name: e.object.name }] : []));
    if (strangers.length === 0) return [];
    // A character's line for a trigger, a deal or a knowledge item it gives is heard as it runs.
    const heard = places.map((place) => {
        const line = spokenLine(place);
        return line === undefined ? place : { ...place, effects: [{ say: line, by: "someone" } as Effect, ...place.effects] };
    });
    const knows = new Map(
        strangers.map((c) => [c.id, knowsFact(entries, heard, {
                // The band shows its members by name, so joining names a stranger (Punland #815).
                learns: (effects) => hearsName(effects, c.name) || effects.some((e) => "join" in e && e.join === c.id),
                known: (k) => ("named" in k && k.named === c.id) || ("inBand" in k && k.inBand === c.id),
            })]),
    );
    const uses: EarlyFactUse[] = [];
    const check = (entry: GameObjectEntry, path: Path, text: string, when: readonly Condition[], effects: readonly Effect[] = [], room?: string, except?: string) => {
        for (const c of strangers) {
            if (c.id === except) continue;
            const said = nameSaid(c.name, text);
            if (said === undefined || knows.get(c.id)?.(when, effects, room)) continue;
            const quote = text.length > 60 ? `${text.slice(0, 57)}...` : text;
            uses.push({
                entry,
                path,
                message: `"${quote}" says "${said}", the name of "${c.id}", which the player may not have heard yet: add { named: "${c.id}" } to its conditions, or let him hear it there first`,
            });
        }
    };

    for (const place of places) {
        for (const { effect, path } of place.said) {
            if ("say" in effect && (effect.by === undefined || effect.by === "player")) check(place.entry, [...path, "say"], effect.say, whenOf(place), place.effects, place.room);
        }
    }
    for (const entry of entries) {
        if (entry.kind === "room") {
            entry.object.hotspots.forEach((h, i) => {
                const present = h.presentWhen ?? [];
                // The game calls a stranger's own hotspot by its description wherever its name stands.
                const own = "entity" in h.target ? h.target.entity : undefined;
                if (h.name !== undefined) check(entry, ["hotspots", i, "name"], h.name, present, [], entry.object.id, own);
                h.names?.forEach((n, j) => check(entry, ["hotspots", i, "names", j, "name"], n.name, [...present, ...n.when], [], entry.object.id, own));
            });
        } else if (entry.kind === "item") {
            const has: Condition[] = [{ has: entry.object.id }];
            check(entry, ["name"], entry.object.name, has);
            check(entry, ["noUse"], entry.object.noUse, has);
        } else if (entry.kind === "character") {
            (entry.object.deals ?? []).forEach((d, i) => {
                if (d.say !== undefined) check(entry, ["deals", i, "say"], d.say, d.when ?? []);
            });
        } else if (entry.kind === "conversation") {
            const heardHere = entry.object.nodes.flatMap((n) => (n.type === "action" ? n.effects : n.type === "improv" ? n.outcomes.flatMap((o) => o.effects) : []));
            entry.object.nodes.forEach((node, n) => {
                if (node.type === "choice") node.options.forEach((o, i) => check(entry, ["nodes", n, "options", i, "text"], o.text, o.when ?? [], heardHere));
            });
        } else if (entry.kind === "act") {
            for (const { goal, path } of goalTree(entry.object.goals)) check(entry, [...path, "name"], goal.name, [{ shown: goal.id } as Condition]);
        }
    }
    return uses;
}
