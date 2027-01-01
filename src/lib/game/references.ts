import { CHOICE_TOKEN, isAnnounceButton, isDirectorPersonality, isPatrolStop, patrolPointsOf, type Condition, type DialogueNode, type Effect, type FloorPoint, type GameObjectEntry, type Model, type Path, type Puzzle, type WeekGate } from "@/schemas/game-objects";
import { goalTree } from "@/lib/game/goal-tree";

/** What an object can name: an object of one of these kinds, or a goal of any act. */
export type ReferenceKind = "item" | "flag" | "stat" | "act" | "goal" | "room" | "world" | "character" | "object" | "model" | "conversation" | "question" | "knowledge" | "ranking" | "watch" | "instrument";

export interface Reference {
    kind: ReferenceKind;
    id: string;
    path: Path;
    /** A goTo's floor point in the room it names. */
    arrival?: { point: FloorPoint; path: Path };
    /** Another kind the id may name instead: a knowledge item answers a question or a goal (Punland schema 1.31). */
    orKind?: ReferenceKind;
}

/** Whether a reference names something `has` finds: of its kind, or of its other kind. */
export function referenceFound(ref: Reference, has: (kind: ReferenceKind, id: string) => boolean): boolean {
    return has(ref.kind, ref.id) || (ref.orKind !== undefined && has(ref.orKind, ref.id));
}

/** What a reference must name, for a message: "question or goal". */
export function referenceKindText(ref: Reference): string {
    return ref.orKind === undefined ? ref.kind : `${ref.kind} or ${ref.orKind}`;
}

/** A model an object uses, with the kind(s) its use needs. */
export interface ModelLink extends Reference {
    kind: "model";
    modelKind: Model["kind"];
    /** Another model kind the id may be instead (a knowledge memory model is a character or object model, Punland schema 1.48). */
    orModelKind?: Model["kind"];
}

/** Whether `kind` satisfies a model link's required kind(s). */
export function modelKindMatches(link: ModelLink, kind: Model["kind"]): boolean {
    return kind === link.modelKind || (link.orModelKind !== undefined && kind === link.orModelKind);
}

/** Human-readable required kind(s) for a model link, e.g. "character or object". */
export function modelKindText(link: ModelLink): string {
    return link.orModelKind === undefined ? link.modelKind : `${link.modelKind} or ${link.orModelKind}`;
}

type Reaction = { when?: Condition[]; effects: Effect[] };

function conditionRefs(condition: Condition, path: Path): Reference[] {
    const ref = (kind: ReferenceKind, id: string, name: string): Reference[] => [{ kind, id, path: [...path, name] }];
    if ("has" in condition) return ref("item", condition.has, "has");
    if ("wearing" in condition) return ref("item", condition.wearing, "wearing");
    if ("pickedUp" in condition) return ref("item", condition.pickedUp, "pickedUp");
    if ("flag" in condition) return ref("flag", condition.flag, "flag");
    if ("stat" in condition) {
        const other = typeof condition.atLeast === "object" ? [{ kind: "stat" as const, id: condition.atLeast.stat, path: [...path, "atLeast", "stat"] }] : [];
        return [...ref("stat", condition.stat, "stat"), ...other];
    }
    if ("highest" in condition) {
        return [...ref("stat", condition.highest, "highest"), ...condition.among.map((id, i) => ({ kind: "stat" as const, id, path: [...path, "among", i] }))];
    }
    if ("act" in condition) return ref("act", condition.act, "act");
    if ("goal" in condition) return ref("goal", condition.goal, "goal");
    if ("shown" in condition) return ref("goal", condition.shown, "shown");
    if ("visited" in condition) return ref("room", condition.visited, "visited");
    if ("ran" in condition) return ref("room", condition.ran, "ran");
    if ("world" in condition) return ref("world", condition.world, "world");
    if ("known" in condition) return ref("knowledge", condition.known, "known");
    if ("talked" in condition) return ref("character", condition.talked, "talked");
    if ("named" in condition) return ref("character", condition.named, "named");
    // The entry is checked against the ranking by the linter.
    if ("rank" in condition) return ref("ranking", condition.rank, "rank");
    if ("inBand" in condition) return ref("character", condition.inBand, "inBand");
    if ("bandHas" in condition) return ref("instrument", condition.bandHas, "bandHas");
    if ("ago" in condition) {
        const target =
            "flag" in condition.ago
                ? [{ kind: "flag" as const, id: condition.ago.flag, path: [...path, "ago", "flag"] }]
                : "talked" in condition.ago
                  ? [{ kind: "character" as const, id: condition.ago.talked, path: [...path, "ago", "talked"] }]
                  : [{ kind: "goal" as const, id: condition.ago.shown, path: [...path, "ago", "shown"] }];
        const ofRef =
            condition.of !== undefined && condition.of !== "week" && condition.of !== "day"
                ? [{ kind: "stat" as const, id: condition.of, path: [...path, "of"] }]
                : [];
        return [...target, ...ofRef];
    }
    if ("any" in condition) return condition.any.flatMap((c, i) => conditionRefs(c, [...path, "any", i]));
    if ("not" in condition) return conditionRefs(condition.not, [...path, "not"]);
    // `gathered`, `bandSize`, `bandNamed`, `songs`, `week`, `day`, `showNight`, and `dayOver` name no objects.
    return [];
}

function effectRefs(effect: Effect, path: Path, allowChoice = false): Reference[] {
    const ref = (kind: ReferenceKind, id: string, name: string): Reference[] => [{ kind, id, path: [...path, name] }];
    if ("say" in effect)
        return [...(effect.by === undefined ? [] : ref("character", effect.by, "by")), ...(effect.to === undefined ? [] : ref("character", effect.to, "to"))];
    if ("goTo" in effect) {
        const arrival = effect.at && { point: effect.at, path: [...path, "at"] };
        return [{ kind: "room", id: effect.goTo, path: [...path, "goTo"], ...(arrival && { arrival }) }];
    }
    if ("pickUp" in effect) return ref("item", effect.pickUp, "pickUp");
    if ("give" in effect) return ref("item", effect.give, "give");
    if ("take" in effect) return ref("item", effect.take, "take");
    if ("wear" in effect) return ref("item", effect.wear, "wear");
    if ("takeOff" in effect) return ref("item", effect.takeOff, "takeOff");
    if ("set" in effect) return ref("flag", effect.set, "set");
    if ("talk" in effect) return ref("character", effect.talk, "talk");
    if ("chat" in effect) return ref("character", effect.chat, "chat");
    if ("converse" in effect) return ref("conversation", effect.converse, "converse");
    if ("ask" in effect) return ref("question", effect.ask, "ask");
    if ("learn" in effect) return ref("knowledge", effect.learn, "learn");
    if ("showRanking" in effect) return ref("ranking", effect.showRanking, "showRanking");
    // Whether the character plays the instrument is checked by the linter; `$choice` is valid inside a `choose` deal's `gives.effects`.
    if ("join" in effect) {
        return [
            ...ref("character", effect.join, "join"),
            ...(allowChoice && effect.as === CHOICE_TOKEN ? [] : ref("instrument", effect.as, "as")),
        ];
    }
    if ("leave" in effect) return ref("character", effect.leave, "leave");
    if ("recruitCard" in effect) return ref("character", effect.recruitCard, "recruitCard");
    if ("hold" in effect) return [...ref("object", effect.hold, "hold"), ...(effect.by === undefined ? [] : ref("character", effect.by, "by"))];
    if ("putAway" in effect) return effect.by === undefined ? [] : ref("character", effect.by, "by");
    if ("sing" in effect)
        return [
            ...(effect.with === undefined ? [] : ref("character", effect.with, "with")),
            ...(effect.along === undefined ? [] : ref("character", effect.along, "along")),
        ];
    if ("compose" in effect) {
        return [
            ...(effect.quality === undefined ? [] : ref("stat", effect.quality, "quality")),
            ...(effect.onWritten === undefined ? [] : effectsRefs(effect.onWritten, [...path, "onWritten"], allowChoice)),
        ];
    }
    if ("connect" in effect) {
        const teller = effect.story === undefined ? [] : [{ kind: "character" as const, id: effect.story.by, path: [...path, "story", "by"] }];
        // A photo not found yet (schema 1.95): its conditions, and the goal that hunts for it.
        const missing = effect.connect.flatMap((pin, i) => [
            ...conditionsRefs(pin.when, [...path, "connect", i, "when"]),
            ...(pin.hunt === undefined ? [] : [{ kind: "goal" as const, id: pin.hunt, path: [...path, "connect", i, "hunt"] }]),
        ]);
        return [...teller, ...missing, ...(effect.onSolved === undefined ? [] : effectsRefs(effect.onSolved, [...path, "onSolved"], allowChoice))];
    }
    if ("prompt" in effect) {
        return effect.options.flatMap((option, o) => [
            ...conditionsRefs(option.when, [...path, "options", o, "when"]),
            ...effectsRefs(option.effects, [...path, "options", o, "effects"], allowChoice),
        ]);
    }
    if ("expression" in effect) return effect.by === undefined ? [] : ref("character", effect.by, "by");
    if ("face" in effect) return ref("character", effect.by, "by");
    if ("gesture" in effect || "perform" in effect) return effect.by === undefined ? [] : ref("character", effect.by, "by");
    // A call-out on the bag or the goals names no object; on any other button, a world.
    if ("enterWorld" in effect) return ref("world", effect.enterWorld, "enterWorld");
    if ("announce" in effect) return isAnnounceButton(effect.at) ? [] : ref("world", effect.at, "at");
    if ("changeStat" in effect) {
        const source = typeof effect.by === "object" ? [{ kind: "stat" as const, id: effect.by.stat, path: [...path, "by", "stat"] }] : [];
        return [...ref("stat", effect.changeStat, "changeStat"), ...source];
    }
    if ("reachGoal" in effect) return ref("goal", effect.reachGoal, "reachGoal");
    if ("addGoal" in effect) return ref("goal", effect.addGoal, "addGoal");
    return [];
}

const conditionsRefs = (conditions: Condition[] | undefined, path: Path) =>
    (conditions ?? []).flatMap((c, i) => conditionRefs(c, [...path, i]));

const effectsRefs = (effects: Effect[], path: Path, allowChoice = false) => effects.flatMap((e, i) => effectRefs(e, [...path, i], allowChoice));

const weekGateRefs = (gate: WeekGate | undefined, path: Path): Reference[] => {
    if (!gate) return [];
    return "act" in gate ? [{ kind: "act", id: gate.act, path: [...path, "act"] }] : [{ kind: "flag", id: gate.flag, path: [...path, "flag"] }];
};

const reactionRefs = (reaction: Reaction, path: Path) => [
    ...conditionsRefs(reaction.when, [...path, "when"]),
    ...effectsRefs(reaction.effects, [...path, "effects"]),
];

const reactionsRefs = (reactions: Reaction[] | undefined, path: Path) =>
    (reactions ?? []).flatMap((r, i) => reactionRefs(r, [...path, i]));

/** A dialogue node's condition lists, with where each is in the node: the references and the linter's reads both walk these. */
export function nodeConditionsOf(node: DialogueNode): { when: Condition[] | undefined; path: Path }[] {
    switch (node.type) {
        case "choice":
            return node.options.map((option, i) => ({ when: option.when, path: ["options", i, "when"] }));
        case "branch":
            return [{ when: node.if, path: ["if"] }];
        case "improv":
            return [
                ...node.situation.map((part, i) => ({ when: part.when, path: ["situation", i, "when"] })),
                ...node.knows.map((part, i) => ({ when: part.when, path: ["knows", i, "when"] })),
                ...node.mustNotReveal.map((part, i) => ({ when: part.when, path: ["mustNotReveal", i, "when"] })),
                ...node.brief.map((line, i) => ({ when: line.when, path: ["brief", i, "when"] })),
                ...node.mustSay.map((must, i) => ({ when: must.when, path: ["mustSay", i, "when"] })),
            ];
        case "line":
        case "action":
            return [];
    }
}

/** A dialogue node's effect lists, with where each one's owner is in the node: the references and the linter's triggers both walk these. */
export function nodeEffectsOf(node: DialogueNode): { effects: Effect[]; path: Path }[] {
    switch (node.type) {
        case "action":
            return [{ effects: node.effects, path: [] }];
        case "improv":
            return [
                ...node.outcomes.map((outcome, i) => ({ effects: outcome.effects, path: ["outcomes", i] })),
                ...(node.fallback ? [{ effects: node.fallback.effects, path: ["fallback"] }] : []),
            ];
        case "line":
        case "choice":
        case "branch":
            return [];
    }
}

const nodeEffectsRefs = (node: DialogueNode, path: Path) =>
    nodeEffectsOf(node).flatMap(({ effects, path: at }) => effectsRefs(effects, [...path, ...at, "effects"]));

/**
 * Every object a game object's rules name, with where it names it. Its other links (a
 * world's start room, a room's model…) are `linksOf`'s.
 */
export function referencesOf({ kind, object }: GameObjectEntry): Reference[] {
    switch (kind) {
        case "item":
            return [
                ...(object.uses ?? []).flatMap((use, i) => [
                    { kind: "item" as const, id: use.item, path: ["uses", i, "item"] },
                    ...reactionRefs(use, ["uses", i]),
                ]),
                ...reactionsRefs(object.onUse, ["onUse"]),
            ];
        case "act":
            return [
                ...conditionsRefs(object.startWith, ["startWith"]),
                ...effectsRefs(object.onStart ?? [], ["onStart"]),
                ...(object.start
                    ? [{ kind: "room" as const, id: object.start.room, path: ["start", "room"], ...(object.start.at && { arrival: { point: object.start.at, path: ["start", "at"] } }) }]
                    : []),
                ...(object.next ?? []).flatMap((next, i) => [
                    { kind: "act" as const, id: next.act, path: ["next", i, "act"] },
                    ...conditionsRefs(next.when, ["next", i, "when"]),
                ]),
                ...goalTree(object.goals).flatMap(({ goal, path }) => [
                    ...(goal.opens ?? []).map((id, i) => ({ kind: "goal" as const, id, path: [...path, "opens", i] })),
                    ...reactionsRefs(goal.onReach, [...path, "onReach"]),
                ]),
            ];
        case "world":
            return [...conditionsRefs(object.unlockWhen, ["unlockWhen"]), ...reactionsRefs(object.press, ["press"])];
        case "puzzle":
            return [
                ...conditionsRefs(object.requires, ["requires"]),
                ...conditionRefs(object.solvedWhen, ["solvedWhen"]),
                ...effectsRefs(object.grants, ["grants"]),
            ];
        case "character":
            return [
                ...(object.situation ?? []).flatMap((part, i) => conditionsRefs(part.when, ["situation", i, "when"])),
                ...(object.briefs ?? []).flatMap((brief, i) => conditionsRefs(brief.when, ["briefs", i, "when"])),
                ...(object.chats ?? []).flatMap((stage, i) => [
                    ...conditionsRefs(stage.when, ["chats", i, "when"]),
                    ...stage.topics.flatMap((topic, j) => [
                        ...conditionsRefs(topic.when, ["chats", i, "topics", j, "when"]),
                        ...effectsRefs(topic.gives ?? [], ["chats", i, "topics", j, "gives"]),
                    ]),
                ]),
                ...(object.triggers ?? []).flatMap((trigger, i) => [
                    ...conditionsRefs(trigger.when, ["triggers", i, "when"]),
                    ...(trigger.notYet ?? []).flatMap((entry, j) => conditionsRefs(entry.when, ["triggers", i, "notYet", j, "when"])),
                    ...reactionsRefs(trigger.onFire, ["triggers", i, "onFire"]),
                    ...(trigger.useItem === undefined ? [] : [{ kind: "item" as const, id: trigger.useItem, path: ["triggers", i, "useItem"] }]),
                ]),
                ...(object.deals ?? []).flatMap((deal, i) => [
                    ...(deal.reaches === undefined ? [] : [{ kind: "goal" as const, id: deal.reaches, path: ["deals", i, "reaches"] }]),
                    ...conditionsRefs(deal.when, ["deals", i, "when"]),
                    ...(deal.reveal
                        ? [
                              ...conditionsRefs(deal.reveal.when, ["deals", i, "reveal", "when"]),
                              ...effectsRefs(deal.reveal.effects, ["deals", i, "reveal", "effects"]),
                          ]
                        : []),
                    ...conditionsRefs(deal.requires, ["deals", i, "requires"]),
                    ...(deal.notYet ?? []).flatMap((entry, j) => conditionsRefs(entry.when, ["deals", i, "notYet", j, "when"])),
                    ...(deal.show ?? []).map((id, j) => ({ kind: "item" as const, id, path: ["deals", i, "show", j] })),
                    ...effectsRefs(deal.gives.effects, ["deals", i, "gives", "effects"], deal.choose !== undefined),
                ]),
                ...(isDirectorPersonality(object.personality)
                    ? [
                          ...(object.personality.dislikes ?? []).map((id, i) => ({ kind: "character" as const, id, path: ["personality", "dislikes", i] })),
                          ...conditionsRefs(object.personality.happyWhen, ["personality", "happyWhen"]),
                      ]
                    : []),
                ...(object.goals ?? []).flatMap((goal, i) => conditionsRefs(goal.when, ["goals", i, "when"])),
                ...(object.knows ?? []).map((id, i) => ({ kind: "knowledge" as const, id, path: ["knows", i] })),
                ...(object.doesNotKnow ?? []).map((id, i) => ({ kind: "knowledge" as const, id, path: ["doesNotKnow", i] })),
                ...conditionsRefs(object.stays, ["stays"]),
                ...effectsRefs(object.onQuit ?? [], ["onQuit"]),
                ...(object.plays ?? []).flatMap((p, i) => [
                    { kind: "instrument" as const, id: p.instrument, path: ["plays", i, "instrument"] },
                    ...(p.raises ?? []).map((r, j) => ({ kind: "stat" as const, id: r.stat, path: ["plays", i, "raises", j, "stat"] })),
                ]),
            ];
        case "watch":
            return [...conditionsRefs(object.when, ["when"]), ...effectsRefs(object.effects, ["effects"])];
        case "preset":
            return [
                { kind: "act" as const, id: object.act, path: ["act"] },
                ...(object.room === undefined ? [] : [{ kind: "room" as const, id: object.room, path: ["room"] }]),
                ...(object.after ?? []).map((id, i) => ({ kind: "act" as const, id, path: ["after", i] })),
                ...conditionsRefs(object.when, ["when"]),
            ];
        case "instrument":
            return [];
        case "weeks":
            return [
                { kind: "room" as const, id: object.show.room, path: ["show", "room"] },
                ...weekGateRefs(object.from, ["from"]),
                ...weekGateRefs(object.until, ["until"]),
                ...reactionsRefs(object.onClose, ["onClose"]),
                ...(object.day?.sleep
                    ? [
                          {
                              kind: "room" as const,
                              id: object.day.sleep.room,
                              path: ["day", "sleep", "room"],
                              ...(object.day.sleep.at && { arrival: { point: object.day.sleep.at, path: ["day", "sleep", "at"] } }),
                          },
                      ]
                    : []),
                ...reactionsRefs(object.day?.onEnd, ["day", "onEnd"]),
                ...reactionsRefs(object.day?.onMorning, ["day", "onMorning"]),
                ...reactionsRefs(object.day?.startWith, ["day", "startWith"]),
                ...(object.day?.eve
                    ? [
                          {
                              kind: "room" as const,
                              id: object.day.eve.room,
                              path: ["day", "eve", "room"],
                              ...(object.day.eve.at && { arrival: { point: object.day.eve.at, path: ["day", "eve", "at"] } }),
                          },
                      ]
                    : []),
                ...reactionsRefs(object.day?.eve?.onArrive, ["day", "eve", "onArrive"]),
                ...(object.director?.ranking === undefined ? [] : [{ kind: "ranking" as const, id: object.director.ranking, path: ["director", "ranking"] }]),
                ...(object.director?.scores ?? []).map((id, i) => ({ kind: "stat" as const, id, path: ["director", "scores", i] })),
                ...(object.director?.recruitable ?? []).flatMap((r, i) => [
                    { kind: "character" as const, id: r.character, path: ["director", "recruitable", i, "character"] },
                    { kind: "instrument" as const, id: r.instrument, path: ["director", "recruitable", i, "instrument"] },
                    ...conditionsRefs(r.when, ["director", "recruitable", i, "when"]),
                ]),
            ];
        case "question":
            return [...conditionsRefs(object.opensWhen, ["opensWhen"]), ...conditionsRefs(object.closesWhen, ["closesWhen"])];
        case "routine":
            return [
                { kind: "character" as const, id: object.id, path: ["id"] },
                ...object.slots.flatMap((slot, i) => [
                    { kind: "room" as const, id: slot.room, path: ["slots", i, "room"] },
                    ...conditionsRefs(slot.when, ["slots", i, "when"]),
                ]),
            ];
        case "knowledge":
            return [
                ...(object.answers ?? []).map((id, i) => ({ kind: "question" as const, orKind: "goal" as const, id, path: ["answers", i] })),
                ...(object.acts ?? []).map((id, i) => ({ kind: "act" as const, id, path: ["acts", i] })),
                ...effectsRefs(object.effects ?? [], ["effects"]),
                ...(object.useItems ?? []).map((id, i) => ({ kind: "item" as const, id, path: ["useItems", i] })),
                ...(object.spread?.among ?? []).map((id, i) => ({ kind: "character" as const, id, path: ["spread", "among", i] })),
            ];
        case "ranking":
            return object.entries.flatMap((entry, i) => [
                ...(entry.character === undefined ? [] : [{ kind: "character" as const, id: entry.character, path: ["entries", i, "character"] }]),
                ...entry.score.flatMap((row, j) => [
                    ...conditionsRefs(row.when, ["entries", i, "score", j, "when"]),
                    ...(typeof row.value === "number" ? [] : [{ kind: "stat" as const, id: row.value.stat, path: ["entries", i, "score", j, "value", "stat"] }]),
                ]),
            ]);
        case "room":
            return [
                ...(object.hints ?? []).flatMap((hint, i) => conditionsRefs(hint.when, ["hints", i, "when"])),
                ...(object.props ?? []).flatMap((prop, i) => [
                    { kind: "object" as const, id: prop.object, path: ["props", i, "object"] },
                    ...conditionsRefs(prop.presentWhen, ["props", i, "presentWhen"]),
                ]),
                ...object.hotspots.flatMap((hotspot, h) => [
                    ...hotspot.interactions.flatMap((interaction, i) => {
                        const path = ["hotspots", h, "interactions", i];
                        return [
                            ...(interaction.item === undefined ? [] : [{ kind: "item" as const, id: interaction.item, path: [...path, "item"] }]),
                            ...reactionRefs(interaction, path),
                        ];
                    }),
                    ...conditionsRefs(hotspot.presentWhen, ["hotspots", h, "presentWhen"]),
                    ...(hotspot.board === undefined ? [] : [{ kind: "ranking" as const, id: hotspot.board, path: ["hotspots", h, "board"] }]),
                    // Character placement and patrol/errand/service/group references (schemas 1.29, 1.45, 1.56, 1.59, 1.60).
                    ...("entity" in hotspot.target
                        ? [
                              ...(hotspot.target.serves?.tray !== undefined
                                  ? [{ kind: "object" as const, id: hotspot.target.serves.tray, path: ["hotspots", h, "target", "serves", "tray"] }]
                                  : []),
                              ...(hotspot.target.orders ?? []).map((id, o) => ({ kind: "object" as const, id, path: ["hotspots", h, "target", "orders", o] })),
                              ...(hotspot.target.visit?.with ?? []).map((id, w) => ({ kind: "character" as const, id, path: ["hotspots", h, "target", "visit", "with", w] })),
                              ...(hotspot.target.wears ?? []).flatMap((worn, w) => [
                                  { kind: "item" as const, id: worn.item, path: ["hotspots", h, "target", "wears", w, "item"] },
                                  ...conditionsRefs(worn.when, ["hotspots", h, "target", "wears", w, "when"]),
                              ]),
                              ...patrolPointsOf(hotspot.target.patrol).flatMap(({ point, path: stopPath }) => {
                                  if (!isPatrolStop(point)) return [];
                                  const base: Path = ["hotspots", h, "target", "patrol", ...stopPath];
                                  return [
                                      ...(point.hold !== undefined
                                          ? [
                                                typeof point.hold === "string"
                                                    ? { kind: "object" as const, id: point.hold, path: [...base, "hold"] }
                                                    : { kind: "object" as const, id: point.hold.object, path: [...base, "hold", "object"] },
                                            ]
                                          : []),
                                      ...(point.putDown !== undefined
                                          ? [{ kind: "object" as const, id: point.putDown.object, path: [...base, "putDown", "object"] }]
                                          : []),
                                      ...(point.orders ?? []).map((id, o) => ({ kind: "object" as const, id, path: [...base, "orders", o] })),
                                      ...(typeof point.queue === "object" && point.queue.cashier !== undefined
                                          ? [{ kind: "character" as const, id: point.queue.cashier, path: [...base, "queue", "cashier"] }]
                                          : []),
                                      ...(point.counterpart !== undefined
                                          ? [{ kind: "character" as const, id: point.counterpart.character, path: [...base, "counterpart", "character"] }]
                                          : []),
                                  ];
                              }),
                          ]
                        : []),
                ]),
                ...reactionsRefs(object.onStart, ["onStart"]),
                ...(object.calls ?? []).flatMap((call, i) => [
                    { kind: "character" as const, id: call.by, path: ["calls", i, "by"] },
                    ...conditionsRefs(call.when, ["calls", i, "when"]),
                ]),
                ...(object.chatter ?? []).flatMap((chatter, i) => [
                    ...chatter.between.map((id, b) => ({ kind: "character" as const, id, path: ["chatter", i, "between", b] })),
                    ...chatter.lines.map((line, l) => ({ kind: "character" as const, id: line.by, path: ["chatter", i, "lines", l, "by"] })),
                    ...conditionsRefs(chatter.when, ["chatter", i, "when"]),
                ]),
                ...(object.creeps ?? []).flatMap((creep, i) => conditionsRefs(creep.when, ["creeps", i, "when"])),
                ...(object.follows ?? []).flatMap((follow, i) => conditionsRefs(follow.when, ["follows", i, "when"])),
            ];
        case "conversation":
            return object.nodes.flatMap((node, n) => {
                const path = ["nodes", n];
                return [
                    ...nodeConditionsOf(node).flatMap(({ when, path: at }) => conditionsRefs(when, [...path, ...at])),
                    ...nodeEffectsRefs(node, path),
                ];
            });
        case "stat":
            return [
                ...(object.sumOf ?? []).map((id, i) => ({ kind: "stat" as const, id, path: ["sumOf", i] })),
                ...conditionsRefs(object.notice?.when, ["notice", "when"]),
                ...Object.keys(object.plusCarried ?? {}).map((id) => ({ kind: "item" as const, id, path: ["plusCarried", id] })),
            ];
        case "game":
            return (object.says ?? []).flatMap((line, i) => conditionsRefs(line.when, ["says", i, "when"]));
        case "flag":
        case "object":
        case "model":
            return [];
    }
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
        case "item":
            return entry.object.model === undefined ? [] : link("object", entry.object.model, "model");
        case "knowledge":
            return entry.object.memory === undefined
                ? []
                : [{ kind: "model", id: entry.object.memory.model, path: ["memory", "model"], modelKind: "character", orModelKind: "object" }];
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
        case "item":
        case "knowledge":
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
                            // "player" is the protagonist, whom no character object stands for.
                            return node.speaker === "player" ? [] : [link("character", node.speaker, "nodes", n, "speaker")];
                        case "improv":
                            return node.mustSay.flatMap((must, i) =>
                                must.unlessHas === undefined ? [] : [link("item", must.unlessHas, "nodes", n, "mustSay", i, "unlessHas")],
                            );
                        default:
                            return [];
                    }
                }),
            ];
        case "flag":
        case "stat":
        case "act":
        case "puzzle":
        case "model":
        case "question":
        case "ranking":
        case "watch":
        case "instrument":
        case "weeks":
        case "routine":
        case "preset":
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
