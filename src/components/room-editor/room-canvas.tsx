"use client";

import { useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import type { FloorPoint, Hotspot, Room } from "@/schemas/game-objects";
import { pointLabel } from "@/lib/game/floor";
import { exitOf, nudge, pointerAt, snapshotPlacement, spaceOf } from "./geometry";

/** A point on the canvas the author can drag: a floor corner, the start, or a hotspot's walk-to or character spot. */
export type Handle =
    | { type: "corner"; index: number }
    | { type: "start" }
    | { type: "walkTo"; hotspot: string }
    | { type: "at"; hotspot: string };

export interface Background {
    url: string;
    width: number;
    height: number;
    /** What the game outlined in the snapshot, by hotspot id, in snapshot pixels. */
    things: { key: string; box: { x: number; y: number; w: number; h: number } }[];
}

interface RoomCanvasProps {
    room: Room;
    background: Background | null;
    selectedHotspot: string | null;
    /** What a hotspot is called: an entity hotspot by its character's or object's name. */
    nameOf: (hotspot: Hotspot) => string;
    /** The floor corner a problem names, drawn as the culprit. */
    badCorner?: number;
    onMove: (handle: Handle, to: FloorPoint) => void;
    onSelectHotspot: (id: string | null) => void;
    /** Adds a corner after the edge's first corner. */
    onSplitEdge: (index: number) => void;
}

function handleKey(handle: Handle): string {
    return handle.type === "corner" ? `corner:${handle.index}` : handle.type === "start" ? "start" : `${handle.type}:${handle.hotspot}`;
}

/**
 * The room in its space (geometry.ts `spaceOf`): in scene pixels (1280 × 640) over its latest
 * snapshot (or a grid), and in metres from above, a floor plan over a metre grid. On it, the floor
 * polygon, the start point and each hotspot's points, with exits marked by the room they lead to.
 * A hotspot the snapshot outlines is drawn there too, a scene one tied to its walk-to point.
 * Points drag with a pointer (mouse, pen or touch) and nudge with the arrow keys (Shift: 10 px,
 * or in metres 5 cm, Shift 50 cm).
 */
export function RoomCanvas({ room, background, selectedHotspot, nameOf, badCorner, onMove, onSelectHotspot, onSplitEdge }: RoomCanvasProps) {
    const svg = useRef<SVGSVGElement>(null);
    const [dragging, setDragging] = useState<string | null>(null);

    const space = spaceOf(room);
    const v = space.toView;
    const point = (e: { clientX: number; clientY: number }) => {
        const box = svg.current!.getBoundingClientRect();
        return pointerAt(space, e.clientX, e.clientY, box);
    };

    const dragProps = (handle: Handle, at: FloorPoint, label: string) => ({
        tabIndex: 0,
        role: "slider" as const,
        "aria-label": label,
        "aria-valuetext": pointLabel(at),
        "data-handle": handleKey(handle),
        className: "cursor-grab focus:outline-none [&:focus>.ring]:stroke-white",
        style: { touchAction: "none" as const },
        onPointerDown: (e: ReactPointerEvent<SVGGElement>) => {
            e.stopPropagation();
            e.currentTarget.setPointerCapture?.(e.pointerId);
            setDragging(handleKey(handle));
            if (handle.type === "walkTo" || handle.type === "at") onSelectHotspot(handle.hotspot);
        },
        onPointerMove: (e: ReactPointerEvent<SVGGElement>) => {
            if (dragging !== handleKey(handle)) return;
            onMove(handle, point(e));
        },
        onPointerUp: (e: ReactPointerEvent<SVGGElement>) => {
            e.currentTarget.releasePointerCapture?.(e.pointerId);
            setDragging(null);
        },
        onKeyDown: (e: KeyboardEvent<SVGGElement>) => {
            const to = nudge(at, e.key, e.shiftKey ? space.bigStep : space.step, space);
            if (!to) return;
            e.preventDefault();
            onMove(handle, to);
        },
    });

    // A plan in metres is drawn from above: the eye-level snapshot is shown beside it, not under it.
    const plan = space.units === "metres" ? null : background;
    const placed = plan ? snapshotPlacement(plan.width, plan.height) : null;
    const floor = room.walkable.map((p) => `${v(p).x},${v(p).y}`).join(" ");
    // Each hotspot's outline in the snapshot, in scene pixels: where it is on screen, which its
    // walk-to point on the floor is not.
    const scale = placed && plan ? placed.width / (plan.width || 1) : 1;
    const outlines = new Map(
        (plan?.things ?? []).map((t) => [t.key, { x: t.box.x * scale, y: t.box.y * scale, w: t.box.w * scale, h: t.box.h * scale }]),
    );
    const grid = space.perMetre ?? 80;

    return (
        <svg
            ref={svg}
            viewBox={`0 0 ${space.width} ${space.height}`}
            className="block w-full h-auto select-none rounded-md border border-border bg-[#1d1f24]"
            role="group"
            aria-label={space.units === "metres" ? `Room ${room.id}, floor plan in metres` : `Room ${room.id}`}
            data-units={space.units}
            data-testid="room-canvas"
            onPointerDown={() => onSelectHotspot(null)}
        >
            <defs>
                <pattern id="room-grid" width={grid} height={grid} patternUnits="userSpaceOnUse">
                    <path d={`M ${grid} 0 L 0 0 0 ${grid}`} fill="none" stroke="#ffffff" strokeOpacity="0.08" strokeWidth="1" />
                </pattern>
            </defs>
            {plan && placed ? (
                <image href={plan.url} x={0} y={0} width={placed.width} height={placed.height} preserveAspectRatio="none" data-testid="room-background" />
            ) : (
                <rect x={0} y={0} width={space.width} height={space.height} fill="url(#room-grid)" data-testid="room-grid" />
            )}
            {space.units === "metres" && (
                <text x={12} y={space.height - 12} fontSize="16" fill="#ffffff" fillOpacity="0.5" pointerEvents="none">
                    Floor plan, from above: 1 square = 1 m. The camera is below.
                </text>
            )}

            <polygon points={floor} fill="#34d399" fillOpacity="0.18" stroke="#34d399" strokeWidth="3" strokeLinejoin="round" data-testid="room-floor" />
            {room.walkable.map((a, i) => {
                const [p, q] = [v(a), v(room.walkable[(i + 1) % room.walkable.length])];
                const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
                return (
                    <g key={`edge-${i}`}>
                        <circle
                            cx={mid.x}
                            cy={mid.y}
                            r={9}
                            fill="#0f172a"
                            fillOpacity="0.6"
                            stroke="#34d399"
                            strokeDasharray="3 3"
                            className="cursor-copy"
                            role="button"
                            tabIndex={0}
                            aria-label={`Add a floor corner between corners ${i + 1} and ${((i + 1) % room.walkable.length) + 1}`}
                            onPointerDown={(e) => {
                                e.stopPropagation();
                                onSplitEdge(i);
                            }}
                            onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                    e.preventDefault();
                                    onSplitEdge(i);
                                }
                            }}
                        />
                        <text x={mid.x} y={mid.y + 4} textAnchor="middle" fontSize="13" fill="#34d399" pointerEvents="none">+</text>
                    </g>
                );
            })}
            {room.walkable.map((p, i) => (
                <g key={`corner-${i}`} {...dragProps({ type: "corner", index: i }, p, `Floor corner ${i + 1}`)}>
                    <circle className="ring" cx={v(p).x} cy={v(p).y} r={30} fill="transparent" stroke="transparent" strokeWidth="2" />
                    <circle cx={v(p).x} cy={v(p).y} r={12} fill={badCorner === i ? "#ef4444" : "#34d399"} stroke="#0f172a" strokeWidth="3" />
                </g>
            ))}

            {room.hotspots.map((h) => {
                const selected = h.id === selectedHotspot;
                const exit = exitOf(h);
                const colour = exit ? "#60a5fa" : "#fbbf24";
                const entity = "entity" in h.target ? h.target : null;
                const outline = outlines.get(h.id);
                const name = nameOf(h);
                const walkTo = v(h.walkTo);
                const stands = entity ? v(entity.at) : null;
                return (
                    <g key={h.id} data-hotspot={h.id} opacity={selectedHotspot && !selected ? 0.55 : 1}>
                        {outline && (
                            <rect
                                x={outline.x}
                                y={outline.y}
                                width={outline.w}
                                height={outline.h}
                                rx={6}
                                fill={colour}
                                fillOpacity={selected ? 0.16 : 0.06}
                                stroke={colour}
                                strokeWidth={selected ? 3 : 2}
                                strokeDasharray={selected ? undefined : "8 6"}
                                className="cursor-pointer"
                                data-testid={`hotspot-outline-${h.id}`}
                                onPointerDown={(e) => {
                                    e.stopPropagation();
                                    onSelectHotspot(h.id);
                                }}
                            />
                        )}
                        {outline && !entity && (
                            <line
                                x1={outline.x + outline.w / 2}
                                y1={outline.y + outline.h}
                                x2={walkTo.x}
                                y2={walkTo.y}
                                stroke={colour}
                                strokeWidth="2"
                                strokeDasharray="6 5"
                                pointerEvents="none"
                            />
                        )}
                        {entity && stands && (
                            <line x1={stands.x} y1={stands.y} x2={walkTo.x} y2={walkTo.y} stroke={colour} strokeWidth="2" strokeDasharray="6 5" />
                        )}
                        {entity && stands && (
                            <g {...dragProps({ type: "at", hotspot: h.id }, entity.at, `${name}: where ${entity.entity} stands`)}>
                                <circle className="ring" cx={stands.x} cy={stands.y} r={30} fill="transparent" stroke="transparent" strokeWidth="2" />
                                <rect x={stands.x - 12} y={stands.y - 12} width={24} height={24} transform={`rotate(45 ${stands.x} ${stands.y})`} fill={colour} stroke={selected ? "#ffffff" : "#0f172a"} strokeWidth="3" />
                            </g>
                        )}
                        <g {...dragProps({ type: "walkTo", hotspot: h.id }, h.walkTo, `${name}: where the player walks to`)}>
                            <circle className="ring" cx={walkTo.x} cy={walkTo.y} r={30} fill="transparent" stroke="transparent" strokeWidth="2" />
                            <circle cx={walkTo.x} cy={walkTo.y} r={10} fill={colour} stroke={selected ? "#ffffff" : "#0f172a"} strokeWidth="3" />
                        </g>
                        <title>{exit ? `${name} → ${exit.to}` : name}</title>
                        {(selected || exit) && <text
                            x={outline && !entity ? outline.x + outline.w / 2 : (stands ?? walkTo).x}
                            y={outline && !entity ? Math.max(outline.y - 10, 22) : (stands ?? walkTo).y - 26}
                            textAnchor="middle"
                            fontSize="22"
                            fontWeight={selected ? 700 : 500}
                            fill="#ffffff"
                            stroke="#0f172a"
                            strokeWidth="4"
                            paintOrder="stroke"
                            pointerEvents="none"
                        >
                            {exit ? `${name} → ${exit.to}` : name}
                        </text>}
                    </g>
                );
            })}

            <g {...dragProps({ type: "start" }, room.start, "Start point")}>
                <circle className="ring" cx={v(room.start).x} cy={v(room.start).y} r={30} fill="transparent" stroke="transparent" strokeWidth="2" />
                <circle cx={v(room.start).x} cy={v(room.start).y} r={13} fill="#f472b6" stroke="#0f172a" strokeWidth="3" />
                <text x={v(room.start).x} y={v(room.start).y + 5} textAnchor="middle" fontSize="13" fontWeight="700" fill="#0f172a" pointerEvents="none">S</text>
            </g>
        </svg>
    );
}
