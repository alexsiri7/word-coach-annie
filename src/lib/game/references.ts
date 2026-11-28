import type { Condition, Effect, FloorPoint, GameObjectEntry, Model, Path, Puzzle } from "@/schemas/game-objects";

/** What an object can name: an object of one of these kinds, or a goal of any act. */
export type ReferenceKind = "item" | "flag" | "stat" | "act" | "goal" | "room" | "world" | "character" | "object" | "model";

export interface Reference {
    kind: ReferenceKind;
    id: string;
    path: Path;
    /** A goTo's floor point in the room it names. */
    arrival?: { point: FloorPoint; path: Path };
}

/** A model an object uses, with the kind its use needs. */
export interface ModelLink extends Reference {
    kind: "model";
    modelKind: Model["kind"];
}

type Reaction = { when?: Condition[]; effects: Effect[] };

function conditionRefs(condition: Condition, path: Path): Reference[] {
    const ref = (kind: ReferenceKind, id: string, name: string): Reference[] => [{ kind, id, path: [...path, name] }];
    if ("has" in condition) return ref("item", condition.has, "has");
    if ("pickedUp" in condition) return ref("item", condition.pickedUp, "pickedUp");
    if ("flag" in condition) return ref("flag", condition.flag, "flag");
    if ("stat" in condition) return ref("stat", condition.stat, "stat");
    if ("act" in condition) return ref("act", condition.act, "act");
    if ("goal" in condition) return ref("goal", condition.goal, "goal");
    if ("visited" in condition) return ref("room", condition.visited, "visited");
    if ("world" in condition) return ref("world", condition.world, "world");
    if ("not" in condition) return conditionRefs(condition.not, [...path, "not"]);
    // `gathered` names free-text material, not an object.
    return [];
}

function effectRefs(effect: Effect, path: Path): Reference[] {
    const ref = (kind: ReferenceKind, id: string, name: string): Reference[] => [{ kind, id, path: [...path, name] }];
    if ("say" in effect) return effect.by === undefined ? [] : ref("character", effect.by, "by");
    if ("goTo" in effect) {
        const arrival = effect.at && { point: effect.at, path: [...path, "at"] };
        return [{ kind: "room", id: effect.goTo, path: [...path, "goTo"], ...(arrival && { arrival }) }];
    }
    if ("pickUp" in effect) return ref("item", effect.pickUp, "pickUp");
    if ("give" in effect) return ref("item", effect.give, "give");
    if ("take" in effect) return ref("item", effect.take, "take");
    if ("set" in effect) return ref("flag", effect.set, "set");
    if ("talk" in effect) return ref("character", effect.talk, "talk");
    if ("changeStat" in effect) return ref("stat", effect.changeStat, "changeStat");
    if ("reachGoal" in effect) return ref("goal", effect.reachGoal, "reachGoal");
    return [];
}

const conditionsRefs = (conditions: Condition[] | undefined, path: Path) =>
    (conditions ?? []).flatMap((c, i) => conditionRefs(c, [...path, i]));

const effectsRefs = (effects: Effect[], path: Path) => effects.flatMap((e, i) => effectRefs(e, [...path, i]));

/** A piece of an object's rules: a condition, an effect, or a name outside both (a use's item, an act's next act). */
export type RulePart = { condition: Condition; path: Path } | { effect: Effect; path: Path } | { ref: Reference };

const conditionParts = (conditions: Condition[] | undefined, path: Path): RulePart[] =>
    (conditions ?? []).map((condition, i) => ({ condition, path: [...path, i] }));

const effectParts = (effects: Effect[], path: Path): RulePart[] => effects.map((effect, i) => ({ effect, path: [...path, i] }));

const reactionParts = (reaction: Reaction, path: Path) => [
    ...conditionParts(reaction.when, [...path, "when"]),
    ...effectParts(reaction.effects, [...path, "effects"]),
];

const reactionsParts = (reactions: Reaction[] | undefined, path: Path) =>
    (reactions ?? []).flatMap((r, i) => reactionParts(r, [...path, i]));

/** Every condition and effect of a game object's rules, with the names its rules hold outside them, in the object's order. */
export function rulesOf({ kind, object }: GameObjectEntry): RulePart[] {
    switch (kind) {
        case "item":
            return [
                ...(object.uses ?? []).flatMap((use, i): RulePart[] => [
                    { ref: { kind: "item", id: use.item, path: ["uses", i, "item"] } },
                    ...reactionParts(use, ["uses", i]),
                ]),
                ...reactionsParts(object.onUse, ["onUse"]),
            ];
        case "act":
            return (object.next ?? []).flatMap((next, i): RulePart[] => [
                { ref: { kind: "act", id: next.act, path: ["next", i, "act"] } },
                ...conditionParts(next.when, ["next", i, "when"]),
            ]);
        case "world":
            return conditionParts(object.unlockWhen, ["unlockWhen"]);
        case "puzzle":
            return [
                ...conditionParts(object.requires, ["requires"]),
                { condition: object.solvedWhen, path: ["solvedWhen"] },
                ...effectParts(object.grants, ["grants"]),
            ];
        case "character":
            return reactionsParts(object.onGoal, ["onGoal"]);
        case "room":
            return [
                ...object.hotspots.flatMap((hotspot, h) => [
                    ...hotspot.interactions.flatMap((interaction, i): RulePart[] => {
                        const path = ["hotspots", h, "interactions", i];
                        return [
                            ...(interaction.item === undefined ? [] : [{ ref: { kind: "item" as const, id: interaction.item, path: [...path, "item"] } }]),
                            ...reactionParts(interaction, path),
                        ];
                    }),
                    ...conditionParts(hotspot.presentWhen, ["hotspots", h, "presentWhen"]),
                ]),
                ...reactionsParts(object.onStart, ["onStart"]),
            ];
        case "conversation":
            return object.nodes.flatMap((node, n) => {
                const path = ["nodes", n];
                switch (node.type) {
                    case "choice":
                        return node.options.flatMap((option, i) => conditionParts(option.when, [...path, "options", i, "when"]));
                    case "action":
                        return effectParts(node.effects, [...path, "effects"]);
                    case "branch":
                        return conditionParts(node.if, [...path, "if"]);
                    case "improv":
                        return [
                            ...node.outcomes.flatMap((outcome, i) => effectParts(outcome.effects, [...path, "outcomes", i, "effects"])),
                            ...(node.fallback ? effectParts(node.fallback.effects, [...path, "fallback", "effects"]) : []),
                        ];
                    case "line":
                        return [];
                }
            });
        case "game":
        case "flag":
        case "stat":
        case "object":
        case "model":
            return [];
    }
}

/**
 * Every object a game object's rules name, with where it names it. Its other links (a
 * world's start room, a room's model…) are `linksOf`'s.
 */
export function referencesOf(entry: GameObjectEntry): Reference[] {
    return rulesOf(entry).flatMap((part) => {
        if ("ref" in part) return [part.ref];
        if ("condition" in part) return conditionRefs(part.condition, part.path);
        return effectRefs(part.effect, part.path);
    });
}

/** The models an object uses; a save checks each is in the registry and of the kind its use needs. */
export function modelLinksOf(entry: GameObjectEntry): ModelLink[] {
    const link = (modelKind: Model["kind"], id: string, ...path: Path): ModelLink[] => [{ kind: "model", id, path, modelKind }];
    switch (entry.kind) {
        case "game":
            return link("character", entry.object.protagonist.model, "protagonist", "model");
        case "character":
            return link("character", entry.object.model, "model");
        case "object":
            return link("object", entry.object.model, "model");
        case "room":
            return link("scene", entry.object.model, "model");
        default:
            return [];
    }
}

/**
 * Every object a game object names outside its rules, with where it names it. A save does
 * not check these but its models, since the linter reports a missing one; a delete lists
 * them as uses.
 */
export function linksOf(entry: GameObjectEntry): Reference[] {
    const link = (kind: ReferenceKind, id: string, ...path: Path): Reference => ({ kind, id, path });
    const { kind, object } = entry;
    switch (kind) {
        case "game":
            return [
                link("room", object.start.room, "start", "room"),
                ...object.start.items.map((item, i) => link("item", item, "start", "items", i)),
                ...modelLinksOf(entry),
            ];
        case "world":
            return [link("room", object.start, "start")];
        case "character":
        case "object":
            return modelLinksOf(entry);
        case "room":
            return [
                link("world", object.world, "world"),
                ...modelLinksOf(entry),
                // A hotspot's entity is a character or a prop in the room.
                ...object.hotspots.flatMap((hotspot, h) => {
                    if (!("entity" in hotspot.target)) return [];
                    const path = ["hotspots", h, "target", "entity"];
                    return [link("character", hotspot.target.entity, ...path), link("object", hotspot.target.entity, ...path)];
                }),
            ];
        case "conversation":
            return [
                link("character", object.character, "character"),
                ...object.nodes.flatMap((node, n): Reference[] => {
                    switch (node.type) {
                        case "line":
                            return [link("character", node.speaker, "nodes", n, "speaker")];
                        case "improv":
                            return node.mustSay.flatMap((must, i) =>
                                must.unlessHas === undefined ? [] : [link("item", must.unlessHas, "nodes", n, "mustSay", i, "unlessHas")],
                            );
                        default:
                            return [];
                    }
                }),
            ];
        case "item":
        case "flag":
        case "stat":
        case "act":
        case "puzzle":
        case "model":
            return [];
    }
}

/** Puzzles depend on each other through flags: one's grants set a flag another's requires reads. */
export function puzzleDependencies(puzzles: Puzzle[]): Map<string, { dependsOn: string[]; unlocks: string[] }> {
    const flags = (refs: Reference[]) => new Set(refs.filter((r) => r.kind === "flag").map((r) => r.id));
    const nodes = puzzles.map((p) => ({
        id: p.id,
        sets: flags(effectsRefs(p.grants, [])),
        reads: flags(conditionsRefs(p.requires, [])),
        dependsOn: [] as string[],
        unlocks: [] as string[],
    }));
    for (const puzzle of nodes) {
        for (const other of nodes) {
            if (other === puzzle || ![...other.sets].some((flag) => puzzle.reads.has(flag))) continue;
            puzzle.dependsOn.push(other.id);
            other.unlocks.push(puzzle.id);
        }
    }
    return new Map(nodes.map((p) => [p.id, { dependsOn: p.dependsOn.sort(), unlocks: p.unlocks.sort() }]));
}
