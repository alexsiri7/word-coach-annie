"use client";

import { useRef, type PointerEvent as ReactPointerEvent } from "react";
import { cn } from "@/lib/utils";
import {
    GOAL_H, GOAL_W, PUZZLE_H, PUZZLE_W,
    conditionText, effectText, summary,
    type ChartGoal, type Position, type PuzzleChart,
} from "@/lib/game/puzzle-chart";
import type { Puzzle } from "@/schemas/game-objects";

const MARGIN = 32;
const TAP_SLOP_PX = 4;
const NAME_MAX = 26;

interface PuzzleCanvasProps {
    puzzles: Puzzle[];
    goals: ChartGoal[];
    /** Entity hotspot id → its name, for the moves a puzzle grants. */
    movers: ReadonlyMap<string, string>;
    chart: PuzzleChart;
    selectedId: string | null;
    onSelect: (id: string | null) => void;
}

function curve(from: Position, to: Position): string {
    const bend = Math.max(30, (to.x - from.x) / 2);
    return `M ${from.x} ${from.y} C ${from.x + bend} ${from.y}, ${to.x - bend} ${to.y}, ${to.x} ${to.y}`;
}

function Arrow({ at, className }: { at: Position; className: string }) {
    return <polygon points={`${at.x - 7},${at.y - 4} ${at.x - 7},${at.y + 4} ${at.x},${at.y}`} className={className} />;
}

/**
 * The puzzle chart: puzzles left to right by what they depend on (an arrow from the puzzle that
 * sets a flag to the one that needs it), and the acts' goals in the last column, which the puzzles
 * that reach them point to. Tap a puzzle to edit it; drag the background to pan.
 */
export function PuzzleCanvas({ puzzles, goals, movers, chart, selectedId, onSelect }: PuzzleCanvasProps) {
    const goalNames = new Map(goals.map((g) => [g.id, g.name]));
    const goalName = (id: string) => goalNames.get(id) ?? id;
    const moverName = (id: string) => movers.get(id) ?? id;
    const svgRef = useRef<SVGSVGElement>(null);
    const pan = useRef<{ pointerId: number; last: { x: number; y: number }; panned: boolean } | null>(null);

    const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        const id = (e.target as Element).closest("[data-puzzle-id]")?.getAttribute("data-puzzle-id");
        if (id) {
            onSelect(id);
            return;
        }
        svgRef.current?.setPointerCapture?.(e.pointerId);
        pan.current = { pointerId: e.pointerId, last: { x: e.clientX, y: e.clientY }, panned: false };
    };
    const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
        const p = pan.current;
        if (!p || p.pointerId !== e.pointerId) return;
        const dx = p.last.x - e.clientX;
        const dy = p.last.y - e.clientY;
        if (!p.panned && Math.hypot(dx, dy) <= TAP_SLOP_PX) return;
        p.panned = true;
        p.last = { x: e.clientX, y: e.clientY };
        svgRef.current?.parentElement?.scrollBy(dx, dy);
    };
    const onPointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
        const p = pan.current;
        if (!p || p.pointerId !== e.pointerId) return;
        pan.current = null;
        if (e.type !== "pointercancel" && !p.panned) onSelect(null);
    };

    const byId = new Map(puzzles.map((p) => [p.id, p]));
    const related = new Set<string>();
    if (selectedId) {
        for (const edge of chart.edges) {
            if (edge.from === selectedId) related.add(edge.to);
            if (edge.to === selectedId) related.add(edge.from);
        }
        for (const edge of chart.goalEdges) if (edge.from === selectedId) related.add(`goal:${edge.goal}`);
    }

    return (
        <svg
            ref={svgRef}
            width={chart.width + 2 * MARGIN}
            height={chart.height + 2 * MARGIN}
            className="block touch-none select-none"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            role="application"
            aria-label="Puzzle chart"
            data-testid="puzzle-canvas"
        >
            <g transform={`translate(${MARGIN} ${MARGIN})`}>
                {chart.edges.map(({ from, to }) => {
                    const a = chart.puzzles.get(from);
                    const b = chart.puzzles.get(to);
                    if (!a || !b) return null;
                    const start = { x: a.x + PUZZLE_W, y: a.y + PUZZLE_H / 2 };
                    const end = { x: b.x, y: b.y + PUZZLE_H / 2 };
                    const hot = selectedId !== null && (from === selectedId || to === selectedId);
                    return (
                        <g key={`${from}->${to}`} data-edge={`${from}->${to}`} pointerEvents="none">
                            <path d={curve(start, end)} fill="none" className={hot ? "stroke-accent" : "stroke-text-muted"} strokeWidth={hot ? 2 : 1.25} />
                            <Arrow at={end} className={hot ? "fill-accent" : "fill-text-muted"} />
                        </g>
                    );
                })}
                {chart.goalEdges.map(({ from, goal }) => {
                    const a = chart.puzzles.get(from);
                    const b = chart.goals.get(goal);
                    if (!a || !b) return null;
                    const start = { x: a.x + PUZZLE_W, y: a.y + PUZZLE_H / 2 };
                    const end = { x: b.x, y: b.y + GOAL_H / 2 };
                    const hot = from === selectedId;
                    return (
                        <g key={`${from}=>${goal}`} data-goal-edge={`${from}->${goal}`} pointerEvents="none">
                            <path d={curve(start, end)} fill="none" className={hot ? "stroke-accent" : "stroke-accent/40"} strokeWidth={hot ? 2 : 1.25} strokeDasharray="5 4" />
                            <Arrow at={end} className={hot ? "fill-accent" : "fill-accent/40"} />
                        </g>
                    );
                })}
                {goals.map((goal) => {
                    const at = chart.goals.get(goal.id);
                    if (!at) return null;
                    const reached = chart.goalEdges.some((e) => e.goal === goal.id);
                    return (
                        <g key={goal.id} transform={`translate(${at.x} ${at.y})`} data-goal-id={goal.id} aria-label={`Goal ${goal.name}, act ${goal.act}`} role="img">
                            {goal.parent ? <title>Reached once all its sub-goals are</title> : !reached && <title>No puzzle reaches this goal</title>}
                            <rect
                                width={GOAL_W}
                                height={GOAL_H}
                                rx={GOAL_H / 2}
                                className={cn("fill-accent/10", related.has(`goal:${goal.id}`) ? "stroke-accent" : reached || goal.parent ? "stroke-accent/50" : "stroke-danger")}
                                strokeWidth={related.has(`goal:${goal.id}`) ? 2 : 1.25}
                                strokeDasharray={reached || goal.parent ? undefined : "4 3"}
                            />
                            <text x={16} y={19} fontSize={10} className="fill-text-muted">{`Act ${goal.act} ${goal.depth > 0 ? "sub-goal" : "goal"}`}</text>
                            <text x={16} y={35} fontSize={12} fontWeight={600} className="fill-text-primary">
                                {goal.name.length > NAME_MAX ? `${goal.name.slice(0, NAME_MAX - 1)}…` : goal.name}
                            </text>
                        </g>
                    );
                })}
                {puzzles.map((puzzle) => {
                    const at = chart.puzzles.get(puzzle.id);
                    if (!at) return null;
                    const p = byId.get(puzzle.id)!;
                    const selected = puzzle.id === selectedId;
                    return (
                        <g
                            key={puzzle.id}
                            data-puzzle-id={puzzle.id}
                            transform={`translate(${at.x} ${at.y})`}
                            role="button"
                            tabIndex={0}
                            aria-label={`Puzzle ${p.name}`}
                            aria-pressed={selected}
                            onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                    e.preventDefault();
                                    onSelect(puzzle.id);
                                }
                            }}
                            className={cn("cursor-pointer outline-none", related.size > 0 && !selected && !related.has(puzzle.id) && "opacity-50")}
                        >
                            <title>{`Done when: ${conditionText(p.solvedWhen, goalName)}`}</title>
                            <rect
                                width={PUZZLE_W}
                                height={PUZZLE_H}
                                rx={8}
                                className={cn("fill-surface", selected ? "stroke-accent" : "stroke-text-muted")}
                                strokeWidth={selected ? 3 : 1.25}
                            />
                            <text x={10} y={20} fontSize={13} fontWeight={600} className="fill-text-primary">
                                {p.name.length > NAME_MAX ? `${p.name.slice(0, NAME_MAX - 1)}…` : p.name}
                            </text>
                            <text x={10} y={40} fontSize={11} className="fill-text-secondary">
                                <tspan className="fill-text-muted">needs </tspan>
                                {summary(p.requires.map((c) => conditionText(c, goalName)), "nothing", 28)}
                            </text>
                            <text x={10} y={58} fontSize={11} className="fill-text-secondary">
                                <tspan className="fill-text-muted">done </tspan>
                                {summary([conditionText(p.solvedWhen, goalName)], "", 29)}
                            </text>
                            <text x={10} y={76} fontSize={11} className="fill-text-secondary">
                                <tspan className="fill-text-muted">grants </tspan>
                                {summary(p.grants.map((e) => effectText(e, goalName, moverName)), "nothing", 27)}
                            </text>
                        </g>
                    );
                })}
            </g>
        </svg>
    );
}
