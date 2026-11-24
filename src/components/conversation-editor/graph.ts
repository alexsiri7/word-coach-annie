import { nextSlots } from "@/lib/game/dialogue";
import type { Conversation, DialogueNode } from "@/schemas/game-objects";

export const NODE_W = 200;
export const NODE_H = 72;
const GAP_X = 40;
const GAP_Y = 64;
const STEP_X = NODE_W + GAP_X;
const STEP_Y = NODE_H + GAP_Y;

export interface Position {
    x: number;
    y: number;
}

export type NodeType = DialogueNode["type"];

/** The improv node's turn limit a new one starts with: a save refuses an improv node without one. */
const NEW_TURN_LIMIT = 10;

/**
 * Lays nodes out in rows by their distance from the entry, in the order each is first reached;
 * nodes the entry never reaches go in the rows after, in the order the conversation lists them.
 */
export function layoutConversation(conversation: Conversation): Map<string, Position> {
    const byId = new Map(conversation.nodes.map((node) => [node.id, node] as const));
    const rows: string[][] = [];
    const placed = new Set<string>();
    let frontier = byId.has(conversation.entry) ? [conversation.entry] : [];
    for (const id of frontier) placed.add(id);
    while (frontier.length > 0) {
        rows.push(frontier);
        const next: string[] = [];
        for (const id of frontier) {
            for (const slot of nextSlots(byId.get(id)!)) {
                if (slot.next === null || placed.has(slot.next) || !byId.has(slot.next)) continue;
                placed.add(slot.next);
                next.push(slot.next);
            }
        }
        frontier = next;
    }
    const unreached = conversation.nodes.map((node) => node.id).filter((id) => !placed.has(id));
    if (unreached.length > 0) rows.push(unreached);

    const positions = new Map<string, Position>();
    rows.forEach((row, r) => row.forEach((id, c) => positions.set(id, { x: c * STEP_X, y: r * STEP_Y })));
    return positions;
}

const overlaps = (a: Position, b: Position) => Math.abs(a.x - b.x) < NODE_W && Math.abs(a.y - b.y) < NODE_H;

/** Where a new node goes: a row under `near` (or at the origin), at the first spot to the right that is free. */
export function placeNew(positions: ReadonlyMap<string, Position>, near?: Position): Position {
    const spot = near ? { x: near.x, y: near.y + STEP_Y } : { x: 0, y: 0 };
    const taken = [...positions.values()];
    while (taken.some((p) => overlaps(p, spot))) spot.x += STEP_X;
    return spot;
}

export function newNode(type: NodeType, id: string, speaker: string): DialogueNode {
    switch (type) {
        case "line":
            return { id, type, speaker, text: "", next: null };
        case "choice":
            return { id, type, options: [{ text: "", next: null }] };
        case "action":
            return { id, type, effects: [], next: null };
        case "branch":
            return { id, type, if: [], then: null, else: null };
        case "improv":
            return {
                id,
                type,
                persona: "",
                knows: "",
                mustNotReveal: "",
                mustSay: [],
                goal: "",
                escalation: [],
                outcomes: [],
                canned: "",
                turnLimit: NEW_TURN_LIMIT,
            };
    }
}

/** `<type>-<n>` with the lowest n no node has. */
export function freshId(conversation: Conversation, type: NodeType): string {
    const taken = new Set(conversation.nodes.map((node) => node.id));
    let n = 1;
    while (taken.has(`${type}-${n}`)) n++;
    return `${type}-${n}`;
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

/** Renames a node and every slot and the entry that named it: unlike a delete, a rename keeps the graph connected. */
export function renameNode(conversation: Conversation, from: string, to: string): Conversation {
    const nodes = conversation.nodes.map((node) => {
        const renamed = node.id === from ? { ...node, id: to } : node;
        return nextSlots(renamed).reduce((n, slot) => (slot.next === from ? setSlot(n, slot.key, to) : n), renamed);
    });
    return { ...conversation, entry: conversation.entry === from ? to : conversation.entry, nodes };
}

/** Removes the node only: what led to it is left dangling, for the editor to report. */
export function deleteNode(conversation: Conversation, id: string): Conversation {
    return { ...conversation, nodes: conversation.nodes.filter((node) => node.id !== id) };
}
