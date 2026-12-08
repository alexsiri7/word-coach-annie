"use client";

import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { cn } from "@/lib/utils";
import { nextSlots } from "@/lib/game/dialogue";
import type { Conversation, DialogueNode } from "@/schemas/game-objects";
import { NODE_H, NODE_W, type Position } from "./graph";

/** Movement under this many pixels is a tap, not a drag. */
const TAP_SLOP_PX = 4;
const MARGIN = 40;
const PORT_R = 6;
const EXCERPT_MAX = 30;

export const TYPE_LABELS: Record<DialogueNode["type"], string> = {
    line: "Line",
    choice: "Choice",
    action: "Action",
    branch: "Branch",
    improv: "Improv",
};

const TYPE_CLASSES: Record<DialogueNode["type"], string> = {
    line: "fill-surface",
    choice: "fill-accent/10",
    action: "fill-text-muted/15",
    branch: "fill-text-muted/15",
    improv: "fill-accent/25",
};

type Gesture =
    | { type: "move"; pointerId: number; id: string; origin: Position; start: Position; latest: Position | null }
    | { type: "connect"; pointerId: number; id: string; slot: string }
    | { type: "background"; pointerId: number; last: { x: number; y: number }; panned: boolean };

interface ConversationCanvasProps {
    conversation: Conversation;
    positions: ReadonlyMap<string, Position>;
    selectedId: string | null;
    problemsByNode: ReadonlyMap<string, string[]>;
    /** The id of the element that lists a node's problems, for its aria-errormessage. */
    problemsIdOf: (nodeId: string) => string;
    onSelect: (id: string | null) => void;
    onMove: (id: string, position: Position) => void;
    onConnect: (nodeId: string, slotKey: string, targetId: string) => void;
}

function excerpt(node: DialogueNode): string {
    const text = (() => {
        switch (node.type) {
            case "line":
                return node.text;
            case "choice":
                return node.options.map((o) => o.text).filter(Boolean).join(" / ");
            case "action":
                return node.effects.map((effect) => Object.keys(effect)[0]).join(", ");
            case "branch":
                return node.if.map((condition) => Object.keys(condition)[0]).join(", ");
            case "improv":
                return node.situation[0]?.text || node.persona || node.canned;
        }
    })();
    return text.length > EXCERPT_MAX ? `${text.slice(0, EXCERPT_MAX - 1)}…` : text;
}

const portX = (index: number, count: number) => ((index + 1) * NODE_W) / (count + 1);

function edgePath(from: Position, to: Position): string {
    const bend = Math.max(40, Math.abs(to.y - from.y) / 2);
    return `M ${from.x} ${from.y} C ${from.x} ${from.y + bend}, ${to.x} ${to.y - bend}, ${to.x} ${to.y}`;
}

/** The conversation as boxes in rows; drag a box to move it, drag from a port under it to another box to connect them. */
export function ConversationCanvas({
    conversation,
    positions,
    selectedId,
    problemsByNode,
    problemsIdOf,
    onSelect,
    onMove,
    onConnect,
}: ConversationCanvasProps) {
    const svgRef = useRef<SVGSVGElement>(null);
    const gesture = useRef<Gesture | null>(null);
    const [dragged, setDragged] = useState<{ id: string; position: Position } | null>(null);
    const [wire, setWire] = useState<{ from: Position; to: Position } | null>(null);

    const at = (id: string): Position => (dragged?.id === id ? dragged.position : positions.get(id) ?? { x: 0, y: 0 });
    const ids = new Set(conversation.nodes.map((node) => node.id));

    const all = conversation.nodes.map((node) => at(node.id));
    const width = Math.max(NODE_W, ...all.map((p) => p.x + NODE_W)) + 2 * MARGIN;
    const height = Math.max(NODE_H, ...all.map((p) => p.y + NODE_H)) + 2 * MARGIN;

    const pointOf = (e: ReactPointerEvent): Position => {
        const rect = svgRef.current!.getBoundingClientRect();
        return { x: e.clientX - rect.left - MARGIN, y: e.clientY - rect.top - MARGIN };
    };

    const nodeAtPoint = (p: Position) =>
        conversation.nodes.find((node) => {
            const n = at(node.id);
            return p.x >= n.x && p.x <= n.x + NODE_W && p.y >= n.y && p.y <= n.y + NODE_H;
        });

    const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        svgRef.current?.setPointerCapture?.(e.pointerId);
        const target = e.target as Element;
        const nodeId = target.closest("[data-node-id]")?.getAttribute("data-node-id");
        const slot = target.closest("[data-slot]")?.getAttribute("data-slot");
        if (nodeId && slot) {
            gesture.current = { type: "connect", pointerId: e.pointerId, id: nodeId, slot };
            return;
        }
        if (nodeId) {
            onSelect(nodeId);
            gesture.current = { type: "move", pointerId: e.pointerId, id: nodeId, origin: at(nodeId), start: pointOf(e), latest: null };
            return;
        }
        gesture.current = { type: "background", pointerId: e.pointerId, last: { x: e.clientX, y: e.clientY }, panned: false };
    };

    const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
        const g = gesture.current;
        if (!g || g.pointerId !== e.pointerId) return;
        if (g.type === "background") {
            // The graph is touch-none so a touch drag moves a node rather than scrolling, and browsers ignore
            // touch-action on an SVG's shapes, so a drag on the background scrolls the graph's pane by hand.
            const dx = g.last.x - e.clientX;
            const dy = g.last.y - e.clientY;
            if (!g.panned && Math.hypot(dx, dy) <= TAP_SLOP_PX) return;
            g.panned = true;
            g.last = { x: e.clientX, y: e.clientY };
            svgRef.current?.parentElement?.scrollBy(dx, dy);
            return;
        }
        const p = pointOf(e);
        if (g.type === "move") {
            if (!g.latest && Math.hypot(p.x - g.start.x, p.y - g.start.y) <= TAP_SLOP_PX) return;
            g.latest = { x: Math.max(0, g.origin.x + p.x - g.start.x), y: Math.max(0, g.origin.y + p.y - g.start.y) };
            setDragged({ id: g.id, position: g.latest });
        } else if (g.type === "connect") {
            const node = conversation.nodes.find((n) => n.id === g.id);
            if (!node) return;
            const slots = nextSlots(node);
            const origin = at(g.id);
            const index = slots.findIndex((s) => s.key === g.slot);
            setWire({ from: { x: origin.x + portX(index, slots.length), y: origin.y + NODE_H }, to: p });
        }
    };

    const onPointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
        const g = gesture.current;
        if (!g || g.pointerId !== e.pointerId) return;
        gesture.current = null;
        setWire(null);
        setDragged(null);
        if (e.type === "pointercancel") return;
        if (g.type === "background" && !g.panned) onSelect(null);
        else if (g.type === "move" && g.latest) onMove(g.id, g.latest);
        else if (g.type === "connect") {
            const target = nodeAtPoint(pointOf(e));
            if (target) onConnect(g.id, g.slot, target.id);
        }
    };

    return (
        <svg
            ref={svgRef}
            width={width}
            height={height}
            className="block touch-none select-none"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            role="application"
            aria-label="Conversation graph"
            data-testid="conversation-canvas"
        >
            <g transform={`translate(${MARGIN} ${MARGIN})`}>
                {conversation.nodes.map((node) => {
                    const from = at(node.id);
                    const slots = nextSlots(node);
                    return slots.map((slot, i) => {
                        if (slot.next === null) return null;
                        const port = { x: from.x + portX(i, slots.length), y: from.y + NODE_H };
                        if (!ids.has(slot.next)) {
                            return (
                                <path
                                    key={`${node.id}:${slot.key}`}
                                    d={`M ${port.x} ${port.y} v 24`}
                                    className="stroke-danger"
                                    strokeWidth={1.5}
                                    strokeDasharray="4 3"
                                    pointerEvents="none"
                                />
                            );
                        }
                        const to = at(slot.next);
                        const end = { x: to.x + NODE_W / 2, y: to.y };
                        return (
                            <g key={`${node.id}:${slot.key}`} data-edge={`${node.id}->${slot.next}`} pointerEvents="none">
                                <path d={edgePath(port, end)} fill="none" className="stroke-text-muted" strokeWidth={1.5} />
                                <polygon points={`${end.x - 4},${end.y - 7} ${end.x + 4},${end.y - 7} ${end.x},${end.y}`} className="fill-text-muted" />
                            </g>
                        );
                    });
                })}
                {conversation.nodes.map((node) => {
                    const { x, y } = at(node.id);
                    const problems = problemsByNode.get(node.id) ?? [];
                    const invalid = problems.length > 0;
                    const slots = nextSlots(node);
                    const isEntry = node.id === conversation.entry;
                    return (
                        <g
                            key={node.id}
                            data-node-id={node.id}
                            transform={`translate(${x} ${y})`}
                            role="button"
                            aria-label={`${TYPE_LABELS[node.type]} ${node.id}`}
                            aria-pressed={node.id === selectedId}
                            aria-invalid={invalid || undefined}
                            aria-errormessage={invalid ? problemsIdOf(node.id) : undefined}
                            className="cursor-move"
                        >
                            <rect
                                width={NODE_W}
                                height={NODE_H}
                                rx={8}
                                className={cn(TYPE_CLASSES[node.type], invalid ? "stroke-danger" : "stroke-text-muted")}
                                strokeWidth={node.id === selectedId ? 3 : 1.25}
                            />
                            <text x={10} y={18} fontSize={11} className="fill-text-muted">
                                {TYPE_LABELS[node.type]}
                                {isEntry && <tspan className="fill-accent"> · entry</tspan>}
                            </text>
                            <text x={10} y={36} fontSize={13} fontWeight={600} className="fill-text-primary">
                                {node.id.length > EXCERPT_MAX ? `${node.id.slice(0, EXCERPT_MAX - 1)}…` : node.id}
                            </text>
                            <text x={10} y={56} fontSize={12} className="fill-text-secondary">
                                {excerpt(node)}
                            </text>
                            {invalid && (
                                <g>
                                    <title>{problems.join("\n")}</title>
                                    <circle cx={NODE_W - 14} cy={14} r={9} className="fill-danger" />
                                    <text x={NODE_W - 14} y={18} fontSize={12} fontWeight={700} textAnchor="middle" className="fill-surface">
                                        !
                                    </text>
                                </g>
                            )}
                            {slots.map((slot, i) => (
                                <g key={slot.key} data-slot={slot.key} className="cursor-crosshair">
                                    <title>{`${slot.label}: drag to the node it leads to`}</title>
                                    <circle cx={portX(i, slots.length)} cy={NODE_H} r={PORT_R * 2} fill="transparent" />
                                    <circle cx={portX(i, slots.length)} cy={NODE_H} r={PORT_R} className="fill-surface stroke-accent" strokeWidth={1.5} />
                                </g>
                            ))}
                        </g>
                    );
                })}
                {wire && <path d={edgePath(wire.from, wire.to)} fill="none" className="stroke-accent" strokeWidth={1.5} strokeDasharray="5 4" pointerEvents="none" />}
            </g>
        </svg>
    );
}
