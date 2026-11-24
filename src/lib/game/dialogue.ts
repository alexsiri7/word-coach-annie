import { UserFacingError } from "@/lib/controllers/errors";
import { FALLBACK, type Condition, type Conversation, type DialogueNode, type Effect } from "@/schemas/game-objects";

/** A pick at the node the preview waits at: an option's index at a choice, an outcome's id (or "fallback") at an improv node. */
export type PreviewStep = { choose: number } | { outcome: string };

/** What the preview plays against: the items the player carries. */
export interface PreviewState {
    items: string[];
    /** The protagonist's name, for {protagonist}; the token stays when the game has none. */
    protagonist?: string;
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

/** Conditions other than `has` (and `not` of one) read game state a preview does not have, so they do not hold. */
function holds(condition: Condition, items: ReadonlySet<string>): boolean {
    if ("has" in condition) return items.has(condition.has);
    if ("not" in condition) return !holds(condition.not, items);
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
    // Lines, actions and branches take no step, so a cycle of them alone would never end.
    let unattended = 0;
    for (;;) {
        let next: string | null;
        switch (node.type) {
            case "line":
                result.transcript.push({ speaker: node.speaker, text: protagonistIn(node.text, state.protagonist) });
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
                const offered = node.options.flatMap((option, index) => (allHold(option.when, items) ? [{ index, text: option.text, next: option.next }] : []));
                const step = pending.shift();
                if (!step) {
                    result.awaiting = { nodeId: node.id, kind: "choice", options: offered.map(({ index, text }) => ({ index, text })) };
                    return result;
                }
                const chosen = "choose" in step ? offered.find((option) => option.index === step.choose) : undefined;
                if (!chosen) {
                    throw new UserFacingError(`node "${node.id}" is a choice offering options ${offered.map((o) => o.index).join(", ") || "none"}; pick one with { choose: <index> }`);
                }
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
