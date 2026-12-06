import type { GameObjectEntry, GameObjectKind } from "@/schemas/game-objects";
import { goalTree } from "@/lib/game/goal-tree";
import { linksOf, referencesOf } from "@/lib/game/references";

/**
 * Act tags (openspec/specs/game-act-filter): the acts an author files a game object under, so
 * Annie's game lists can show one act at a time. They are Annie's alone and never exported.
 */

/** The kinds an author can tag: every kind but the game's settings and the acts themselves. */
export const TAGGABLE_KINDS = ["item", "flag", "stat", "world", "puzzle", "character", "object", "model", "room", "conversation", "question", "knowledge", "ranking", "watch", "instrument"] as const;
export type TaggableKind = (typeof TAGGABLE_KINDS)[number];

export function isTaggableKind(kind: string): kind is TaggableKind {
    return (TAGGABLE_KINDS as readonly string[]).includes(kind);
}

/** The key an object's tags are listed under: its kind and its id. */
export function tagKey(kind: GameObjectKind | string, id: string): string {
    return `${kind}:${id}`;
}

/** Whether an object with these tags shows under the act picked; an untagged object shows under every act, as does every object when no act is picked. */
export function showsUnder(tags: readonly string[] | undefined, act: string | null): boolean {
    return act === null || !tags || tags.length === 0 || tags.includes(act);
}

/** Kinds an object's acts pass on to the objects its rules name: not to rooms, worlds or acts, which several acts share. */
const INHERITS: ReadonlySet<string> = new Set(["item", "flag", "stat", "character", "object", "model", "conversation", "question", "knowledge"]);

/**
 * The acts the rules suggest for each taggable object, by tagKey: an object whose rules name an
 * act, or a goal of one, belongs to that act; the objects those rules name (items, flags,
 * characters and the like, not rooms) belong to it too. Objects the rules tie to no act are left
 * out, so they show under every act.
 */
export function suggestActTags(entries: readonly GameObjectEntry[]): Map<string, string[]> {
    const goalAct = new Map<string, string>();
    for (const e of entries) if (e.kind === "act") goalTree(e.object.goals).forEach(({ goal }) => goalAct.set(goal.id, e.object.id));
    const acts = new Set(entries.flatMap((e) => (e.kind === "act" ? [e.object.id] : [])));

    const suggested = new Map<string, Set<string>>();
    const add = (key: string, act: string) => suggested.set(key, (suggested.get(key) ?? new Set()).add(act));

    const direct = entries.flatMap((entry) => {
        if (!isTaggableKind(entry.kind)) return [];
        const named = new Set<string>();
        for (const ref of referencesOf(entry)) {
            const act = ref.kind === "act" ? ref.id : ref.kind === "goal" ? goalAct.get(ref.id) : undefined;
            if (act !== undefined && acts.has(act)) named.add(act);
        }
        named.forEach((act) => add(tagKey(entry.kind, entry.object.id), act));
        return named.size > 0 ? [{ entry, named }] : [];
    });
    const taggable = new Set(entries.filter((e) => isTaggableKind(e.kind)).map((e) => tagKey(e.kind, e.object.id)));
    for (const { entry, named } of direct) {
        for (const ref of [...referencesOf(entry), ...linksOf(entry)]) {
            const key = tagKey(ref.kind, ref.id);
            if (INHERITS.has(ref.kind) && taggable.has(key)) named.forEach((act) => add(key, act));
        }
    }
    const order = [...acts];
    return new Map([...suggested].map(([key, set]) => [key, order.filter((act) => set.has(act))]));
}
