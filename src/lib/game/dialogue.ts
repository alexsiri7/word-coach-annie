import { UserFacingError } from "@/lib/controllers/errors";
import { withBandName } from "@/lib/game/band-text";
import { FALLBACK, type Condition, type Conversation, type DialogueNode, type Effect } from "@/schemas/game-objects";

/** A pick at the node the preview waits at: an option's index at a choice, an outcome's id (or "fallback") at an improv node. */
export type PreviewStep = { choose: number } | { outcome: string };

/** What the preview plays against: the items the player carries. */
export interface PreviewState {
    items: string[];
    /** The protagonist's name, for {protagonist}; the token stays when the game has none. */
    protagonist?: string;
    /** The band's name, for {band}; falls back to "the band" while unnamed. */
    bandName?: string;
}

export interface PreviewResult {
    transcript: { speaker: string; text: string }[];
    awaiting:
        | null
        | { nodeId: string; kind: "choice"; options: { index: number; text: string }[] }
        | { nodeId: string; kind: "improv"; outcomes: string[] };
    effects: Effect[];
    ended: boolean;
}

/** Conditions other than `has` (and `not`/`any` of them) read game state a preview does not have, so they do not hold. */
function holds(condition: Condition, items: ReadonlySet<string>): boolean {
    if ("has" in condition) return items.has(condition.has);
    if ("not" in condition) return !holds(condition.not, items);
    if ("any" in condition) return condition.any.some((c) => holds(c, items));
    return false;
}

const allHold = (conditions: Condition[] | undefined, items: ReadonlySet<string>) => (conditions ?? []).every((c) => holds(c, items));

/**
 * Plays a conversation from its entry node without the AI, taking one step at each choice
 * or improv node, until it ends or reaches a node it has no step for.
 */
export function previewConversation(conversation: Conversation, steps: PreviewStep[], state: PreviewState): PreviewResult {
    const nodes = new Map(conversation.nodes.map((node) => [node.id, node] as const));
    const items = new Set(state.items);
    const result: PreviewResult = { transcript: [], awaiting: null, effects: [], ended: false };
    const pending = [...steps];
    const nodeAt = (id: string, from: string) => {
        const node = nodes.get(id);
        if (!node) throw new UserFacingError(`${from} leads to node "${id}", which this conversation does not have`);
        return node;
    };

    let node: DialogueNode = nodeAt(conversation.entry, "the entry");
    const pickedOnce = new Set<string>();
    // Lines, actions and branches take no step, so a cycle of them alone would never end.
    let unattended = 0;
    for (;;) {
        let next: string | null;
        switch (node.type) {
            case "line":
                result.transcript.push({ speaker: node.speaker, text: withBandName(protagonistIn(node.text, state.protagonist), state.bandName) });
                next = node.next;
                break;
            case "action":
                result.effects.push(...node.effects);
                next = node.next;
                break;
            case "branch":
                next = allHold(node.if, items) ? node.then : node.else;
                break;
            case "choice": {
                const offered = node.options.flatMap((option, index) =>
                    allHold(option.when, items) && !(option.once && pickedOnce.has(`${node.id}/${option.text}`))
                        ? [{ index, text: withBandName(protagonistIn(option.text, state.protagonist), state.bandName), rawText: option.text, once: option.once, next: option.next }]
                        : [],
                );
                const step = pending.shift();
                if (!step) {
                    result.awaiting = { nodeId: node.id, kind: "choice", options: offered.map(({ index, text }) => ({ index, text })) };
                    return result;
                }
                const chosen = "choose" in step ? offered.find((option) => option.index === step.choose) : undefined;
                if (!chosen) {
                    throw new UserFacingError(`node "${node.id}" is a choice offering options ${offered.map((o) => o.index).join(", ") || "none"}; pick one with { choose: <index> }`);
                }
                if (chosen.once) pickedOnce.add(`${node.id}/${chosen.rawText}`);
                next = chosen.next;
                unattended = 0;
                break;
            }
            case "improv": {
                const outcomes = [...node.outcomes.map((o) => o.id), ...(node.fallback ? [FALLBACK] : [])];
                const step = pending.shift();
                if (!step) {
                    result.awaiting = { nodeId: node.id, kind: "improv", outcomes };
                    return result;
                }
                const picked = !("outcome" in step) ? undefined : step.outcome === FALLBACK ? node.fallback : node.outcomes.find((o) => o.id === step.outcome);
                if (!picked) {
                    throw new UserFacingError(`node "${node.id}" is an improv node with the outcomes ${outcomes.join(", ")}; pick one with { outcome: <id> }`);
                }
                result.effects.push(...picked.effects);
                next = picked.next;
                unattended = 0;
                break;
            }
        }
        if (next === null) {
            if (pending.length > 0) throw new UserFacingError(`the conversation ended at node "${node.id}" with ${pending.length} step(s) left`);
            result.ended = true;
            return result;
        }
        if (++unattended > nodes.size) throw new UserFacingError(`node "${node.id}" is on a loop that never waits for the player`);
        node = nodeAt(next, `node "${node.id}"`);
    }
}

function protagonistIn(text: string, protagonist: string | undefined): string {
    return protagonist === undefined ? text : text.replaceAll("{protagonist}", protagonist);
}

/** A place in a node that names the node that follows; `key` addresses it for an edit. */
export interface NextSlot {
    key: string;
    label: string;
    next: string | null;
}

const OPTION_LABEL_MAX = 24;

export function nextSlots(node: DialogueNode): NextSlot[] {
    switch (node.type) {
        case "line":
        case "action":
            return [{ key: "next", label: "next", next: node.next }];
        case "branch":
            return [
                { key: "then", label: "then", next: node.then },
                { key: "else", label: "else", next: node.else },
            ];
        case "choice":
            return node.options.map((option, i) => ({
                key: `options.${i}`,
                label: option.text ? `option "${truncate(option.text, OPTION_LABEL_MAX)}"` : `option ${i + 1}`,
                next: option.next,
            }));
        case "improv":
            return [
                ...node.outcomes.map((outcome, i) => ({ key: `outcomes.${i}`, label: `outcome "${outcome.id}"`, next: outcome.next })),
                ...(node.fallback ? [{ key: FALLBACK, label: FALLBACK, next: node.fallback.next }] : []),
            ];
    }
}

/** The node with the slot `key` (a key of `nextSlots`) leading to `next`. */
export function setSlot(node: DialogueNode, key: string, next: string | null): DialogueNode {
    const [list, at] = key.split(".");
    const index = Number(at);
    switch (node.type) {
        case "line":
        case "action":
            return key === "next" ? { ...node, next } : node;
        case "branch":
            if (key === "then") return { ...node, then: next };
            return key === "else" ? { ...node, else: next } : node;
        case "choice":
            return list === "options" ? { ...node, options: node.options.map((o, i) => (i === index ? { ...o, next } : o)) } : node;
        case "improv":
            if (key === "fallback") return node.fallback ? { ...node, fallback: { ...node.fallback, next } } : node;
            return list === "outcomes" ? { ...node, outcomes: node.outcomes.map((o, i) => (i === index ? { ...o, next } : o)) } : node;
    }
}

function truncate(text: string, max: number): string {
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** A structural problem the editor reports as the author edits; `nodeId` is null for the entry. */
export interface ConversationProblem {
    nodeId: string | null;
    message: string;
}

/**
 * The problems the editor reports: a node nothing else leads to, a node that leads to a node
 * the conversation does not have, an improv node without a fallback, and an improv node's blank
 * line. A save does not refuse them, so the author can save a graph part-way through building it.
 */
export function conversationProblems(conversation: Conversation): ConversationProblem[] {
    const ids = new Set(conversation.nodes.map((node) => node.id));
    const problems: ConversationProblem[] = [];
    if (!ids.has(conversation.entry)) {
        problems.push({ nodeId: null, message: `the entry names node "${conversation.entry}", which this conversation does not have` });
    }
    const ledTo = new Set<string>();
    for (const node of conversation.nodes) {
        for (const slot of nextSlots(node)) {
            if (slot.next === null) continue;
            if (slot.next !== node.id) ledTo.add(slot.next);
            if (!ids.has(slot.next)) problems.push({ nodeId: node.id, message: `${slot.label} leads to node "${slot.next}", which this conversation does not have` });
        }
    }
    for (const node of conversation.nodes) {
        if (node.id !== conversation.entry && !ledTo.has(node.id)) problems.push({ nodeId: node.id, message: "nothing leads to this node" });
        if (node.type === "improv") {
            if (!node.fallback) problems.push({ nodeId: node.id, message: "this improv node has no fallback outcome" });
            node.situation.forEach((line, i) => {
                if (!line.text.trim()) problems.push({ nodeId: node.id, message: `situation ${i + 1} is blank` });
            });
            node.knows.forEach((line, i) => {
                if (!line.text.trim()) problems.push({ nodeId: node.id, message: `knows ${i + 1} is blank` });
            });
            node.mustNotReveal.forEach((line, i) => {
                if (!line.text.trim()) problems.push({ nodeId: node.id, message: `must not reveal ${i + 1} is blank` });
            });
            node.brief.forEach((line, i) => {
                if (!line.text.trim()) problems.push({ nodeId: node.id, message: `what they know now ${i + 1} is blank` });
            });
            node.mustSay.forEach((line, i) => {
                if (!line.text.trim()) problems.push({ nodeId: node.id, message: `must say ${i + 1} is blank` });
            });
        }
    }
    return problems;
}
