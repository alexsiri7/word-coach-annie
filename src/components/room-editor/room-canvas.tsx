"use client";

import { useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import type { FloorPoint, Hotspot, Room } from "@/schemas/game-objects";
import { SCENE_HEIGHT, SCENE_WIDTH, exitOf, nudge, snapshotPlacement, toScene } from "./geometry";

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
 * The room in scene space (1280 × 640): its latest snapshot (or a grid) underneath, the floor
 * polygon, the start point and each hotspot's points, with exits marked by the room they lead to.
 * A hotspot the snapshot outlines is drawn there too, a scene one tied to its walk-to point.
 * Points drag with a pointer (mouse, pen or touch) and nudge with the arrow keys (Shift: 10 px).
 */
export function RoomCanvas({ room, background, selectedHotspot, nameOf, badCorner, onMove, onSelectHotspot, onSplitEdge }: RoomCanvasProps) {
    const svg = useRef<SVGSVGElement>(null);
    const [dragging, setDragging] = useState<string | null>(null);

    const point = (e: { clientX: number; clientY: number }) => {
        const box = svg.current!.getBoundingClientRect();
        return toScene(e.clientX, e.clientY, box);
    };

    const dragProps = (handle: Handle, at: FloorPoint, label: string) => ({
        tabIndex: 0,
        role: "slider" as const,
        "aria-label": label,
        "aria-valuetext": `${at.x}, ${at.y}`,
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
            const to = nudge(at, e.key, e.shiftKey ? 10 : 1);
            if (!to) return;
            e.preventDefault();
            onMove(handle, to);
        },
    });

    const placed = background ? snapshotPlacement(background.width, background.height) : null;
    const floor = room.walkable.map((p) => `${p.x},${p.y}`).join(" ");
    // Each hotspot's outline in the snapshot, in scene pixels: where it is on screen, which its
    // walk-to point on the floor is not.
    const scale = placed && background ? placed.width / (background.width || 1) : 1;
    const outlines = new Map(
        (background?.things ?? []).map((t) => [t.key, { x: t.box.x * scale, y: t.box.y * scale, w: t.box.w * scale, h: t.box.h * scale }]),
    );

    return (
        <svg
            ref={svg}
            viewBox={`0 0 ${SCENE_WIDTH} ${SCENE_HEIGHT}`}
            className="block w-full h-auto select-none rounded-md border border-border bg-[#1d1f24]"
            role="group"
            aria-label={`Room ${room.id}`}
            data-testid="room-canvas"
            onPointerDown={() => onSelectHotspot(null)}
        >
            <defs>
                <pattern id="room-grid" width="80" height="80" patternUnits="userSpaceOnUse">
                    <path d="M 80 0 L 0 0 0 80" fill="none" stroke="#ffffff" strokeOpacity="0.08" strokeWidth="1" />
                </pattern>
            </defs>
            {background && placed ? (
                <image href={background.url} x={0} y={0} width={placed.width} height={placed.height} preserveAspectRatio="none" data-testid="room-background" />
            ) : (
                <rect x={0} y={0} width={SCENE_WIDTH} height={SCENE_HEIGHT} fill="url(#room-grid)" />
            )}

            <polygon points={floor} fill="#34d399" fillOpacity="0.18" stroke="#34d399" strokeWidth="3" strokeLinejoin="round" data-testid="room-floor" />
            {room.walkable.map((a, i) => {
                const b = room.walkable[(i + 1) % room.walkable.length];
                const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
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
                    <circle className="ring" cx={p.x} cy={p.y} r={30} fill="transparent" stroke="transparent" strokeWidth="2" />
                    <circle cx={p.x} cy={p.y} r={12} fill={badCorner === i ? "#ef4444" : "#34d399"} stroke="#0f172a" strokeWidth="3" />
                </g>
            ))}

            {room.hotspots.map((h) => {
                const selected = h.id === selectedHotspot;
                const exit = exitOf(h);
                const colour = exit ? "#60a5fa" : "#fbbf24";
                const entity = "entity" in h.target ? h.target : null;
                const outline = outlines.get(h.id);
                const name = nameOf(h);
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
                                x2={h.walkTo.x}
                                y2={h.walkTo.y}
                                stroke={colour}
                                strokeWidth="2"
                                strokeDasharray="6 5"
                                pointerEvents="none"
                            />
                        )}
                        {entity && (
                            <line x1={entity.at.x} y1={entity.at.y} x2={h.walkTo.x} y2={h.walkTo.y} stroke={colour} strokeWidth="2" strokeDasharray="6 5" />
                        )}
                        {entity && (
                            <g {...dragProps({ type: "at", hotspot: h.id }, entity.at, `${name}: where ${entity.entity} stands`)}>
                                <circle className="ring" cx={entity.at.x} cy={entity.at.y} r={30} fill="transparent" stroke="transparent" strokeWidth="2" />
                                <rect x={entity.at.x - 12} y={entity.at.y - 12} width={24} height={24} transform={`rotate(45 ${entity.at.x} ${entity.at.y})`} fill={colour} stroke={selected ? "#ffffff" : "#0f172a"} strokeWidth="3" />
                            </g>
                        )}
                        <g {...dragProps({ type: "walkTo", hotspot: h.id }, h.walkTo, `${name}: where the player walks to`)}>
                            <circle className="ring" cx={h.walkTo.x} cy={h.walkTo.y} r={30} fill="transparent" stroke="transparent" strokeWidth="2" />
                            <circle cx={h.walkTo.x} cy={h.walkTo.y} r={10} fill={colour} stroke={selected ? "#ffffff" : "#0f172a"} strokeWidth="3" />
                        </g>
                        <title>{exit ? `${name} → ${exit.to}` : name}</title>
                        {(selected || exit) && <text
                            x={outline && !entity ? outline.x + outline.w / 2 : (entity?.at ?? h.walkTo).x}
                            y={outline && !entity ? Math.max(outline.y - 10, 22) : (entity?.at ?? h.walkTo).y - 26}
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
                <circle className="ring" cx={room.start.x} cy={room.start.y} r={30} fill="transparent" stroke="transparent" strokeWidth="2" />
                <circle cx={room.start.x} cy={room.start.y} r={13} fill="#f472b6" stroke="#0f172a" strokeWidth="3" />
                <text x={room.start.x} y={room.start.y + 5} textAnchor="middle" fontSize="13" fontWeight="700" fill="#0f172a" pointerEvents="none">S</text>
            </g>
        </svg>
    );
}
