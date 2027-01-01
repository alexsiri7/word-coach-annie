import { isOnFloor, pointLabel } from "@/lib/game/floor";
import { placementsIn, type GameAnalysis, type Rule } from "@/lib/game/lint/analysis";
import type { Report } from "@/lib/game/lint/finding";
import { triggerEffects } from "@/lib/game/lint/triggers";
import { isEntityHotspot, type Path } from "@/schemas/game-objects";

/** Moves: what is moved is placed in a room, and the player stays on the floor. */
function moves({ triggers, rooms, roomsById }: GameAnalysis, { error, warn }: Report) {
    // What a `move` can move: an entity hotspot (a character or an object placed in a room).
    const entityRooms = new Map<string, string[]>();
    for (const room of rooms) {
        for (const h of room.object.hotspots) {
            if ("entity" in h.target) entityRooms.set(h.id, [...(entityRooms.get(h.id) ?? []), room.object.id]);
        }
    }
    for (const t of triggers) {
        for (const { effect: eff, path } of triggerEffects(t)) {
            if (!("move" in eff)) continue;
            if (eff.move !== "player") {
                const inRooms = entityRooms.get(eff.move);
                if (!inRooms) {
                    error(t.entry, [...path, "move"], `${t.label}: move names "${eff.move}", which is no character or object placed in a room (nor "player")`);
                } else if (t.room && !inRooms.includes(t.room)) {
                    warn(t.entry, [...path, "move"], `${t.label}: "${eff.move}" is not in room ${t.room}, so this move happens out of sight`);
                }
                continue;
            }
            const floor = t.room ? roomsById.get(t.room)?.walkable : undefined;
            if (!floor) {
                warn(t.entry, path, `${t.label}: a move of the player outside a room's cutscene cannot be checked against a floor`);
                continue;
            }
            for (const key of ["from", "to"] as const) {
                const point = eff[key];
                if (point && !isOnFloor(point, floor)) {
                    error(t.entry, [...path, key], `${t.label}: the player cannot move to ${pointLabel(point)}: it is off room ${t.room}'s floor`);
                }
            }
        }
    }
}

/** Hiding the player. */
function hiding({ triggers, roomsById }: GameAnalysis, { error }: Report) {
    for (const t of triggers) {
        let hiddenAt: Path | null = null;
        for (const { effect: eff, path } of triggerEffects(t)) {
            if ("hide" in eff) hiddenAt = path;
            if (!("show" in eff)) continue;
            hiddenAt = null;
            const floor = t.room ? roomsById.get(t.room)?.walkable : undefined;
            if (eff.at && floor && !isOnFloor(eff.at, floor)) {
                error(t.entry, [...path, "at"], `${t.label}: the player cannot appear at ${pointLabel(eff.at)}: it is off room ${t.room}'s floor`);
            }
        }
        if (hiddenAt !== null) {
            error(t.entry, hiddenAt, `${t.label}: hides the player with no "show" after it, so the player would be left out of the scene`);
        }
    }
}

/** Zooming the camera. */
function zooming({ triggers, roomsById }: GameAnalysis, { error }: Report) {
    for (const t of triggers) {
        let zoomedAt: Path | null = null;
        for (const { effect: eff, path } of triggerEffects(t)) {
            if ("zoomOut" in eff) zoomedAt = null;
            if ("pullBack" in eff) {
                zoomedAt = path;
                continue;
            }
            if (!("zoom" in eff) && !("dollyZoom" in eff)) continue;
            zoomedAt = path;
            const [field, on] = "zoom" in eff ? ["zoom", eff.zoom] : ["dollyZoom", eff.dollyZoom];
            // The protagonist ("player") is always there to zoom on.
            if (on === "player") continue;
            const room = t.room ? roomsById.get(t.room) : undefined;
            if (room && !room.hotspots.some((h) => h.id === on)) {
                error(t.entry, [...path, field], `${t.label}: zooms on "${on}", which is neither a hotspot of room ${t.room} nor the protagonist`);
            }
        }
        if (zoomedAt !== null) {
            error(t.entry, zoomedAt, `${t.label}: zooms in with no "zoom out" after it, so the camera would stay in`);
        }
    }
}

/** Smoke over hotspots. */
function smoke({ triggers, roomsById }: GameAnalysis, { error }: Report) {
    for (const t of triggers) {
        const room = t.room ? roomsById.get(t.room) : undefined;
        if (!room) continue;
        for (const { effect: eff, path } of triggerEffects(t)) {
            if (!("smoke" in eff)) continue;
            eff.smoke.forEach((id, i) => {
                if (!room.hotspots.some((h) => h.id === id)) {
                    error(t.entry, [...path, "smoke", i], `${t.label}: puts smoke over "${id}", which is not a hotspot of room ${t.room}`);
                }
            });
        }
    }
}

/** Fading the screen. */
function fading({ triggers }: GameAnalysis, { warn }: Report) {
    for (const t of triggers) {
        let fadedAt: Path | null = null;
        for (const { effect: eff, path } of triggerEffects(t)) {
            if ("fade" in eff) fadedAt = eff.fade === "out" ? path : null;
        }
        if (fadedAt !== null) {
            warn(t.entry, fadedAt, `${t.label}: fades out with no "fade in" after it, so the screen would stay dark`);
        }
    }
}

/**
 * Placed entities off the walkable floor. The engine stands a placed character or object anywhere
 * on its room's 3D floor, which only the engine can check: behind a counter, where the player can't
 * walk, is fine. A warning, then.
 */
function placedOffFloor(analysis: GameAnalysis, { warn }: Report) {
    for (const room of analysis.rooms) {
        for (const { h, at, who } of placementsIn(analysis, room.object)) {
            if (!isOnFloor(h.target.at, room.object.walkable)) {
                warn(room, [...at, "at"], `Room ${room.object.id}: ${who} stands at ${pointLabel(h.target.at)}, off the room's walkable floor: fine behind a counter, if it is on the room's 3D floor; to start it off-screen, give its first move a "from" point instead`);
            }
        }
    }
}

/** Facing on a prop. Only a character turns to look at a point: a prop stands as it was modelled. */
function facingProps(analysis: GameAnalysis, { error }: Report) {
    for (const room of analysis.rooms) {
        for (const { h, at, who, isProp } of placementsIn(analysis, room.object)) {
            if (h.target.faces !== undefined && isProp) {
                error(room, [...at, "faces"], `Room ${room.object.id}: ${who} is a prop, so it can't face a point: only a character turns to look`);
            }
        }
    }
}

/** Voices calling from a hotspot of the room. */
function calls({ rooms }: GameAnalysis, { error }: Report) {
    for (const room of rooms) {
        room.object.calls?.forEach((call, i) => {
            if (!room.object.hotspots.some((h) => h.id === call.from)) {
                error(room, ["calls", i, "from"], `Room ${room.object.id}: a voice calls from "${call.from}", which is no hotspot of the room`);
            }
        });
    }
}

/** Characters who creep up on another. */
function creeps({ rooms, characterIds }: GameAnalysis, { error }: Report) {
    for (const room of rooms) {
        room.object.creeps?.forEach((creep, i) => {
            for (const key of ["by", "upOn"] as const) {
                const hotspot = room.object.hotspots.find((h) => h.id === creep[key]);
                if (!hotspot) error(room, ["creeps", i, key], `Room ${room.object.id}: "${creep[key]}" creeps or is crept up on, and is no hotspot of the room`);
                else if (!isEntityHotspot(hotspot) || !characterIds.has(hotspot.target.entity)) error(room, ["creeps", i, key], `Room ${room.object.id}: "${creep[key]}" creeps or is crept up on, and places no character`);
                else if (key === "by" && (hotspot.target.patrol || hotspot.target.visit || hotspot.target.serves || hotspot.target.seat || hotspot.target.seats || hotspot.target.pose))
                    error(room, ["creeps", i, key], `Room ${room.object.id}: "${creep.by}" is on its rounds, seated or in a pose, and only one who stands still can creep`);
            }
            if (creep.by === creep.upOn) error(room, ["creeps", i, "upOn"], `Room ${room.object.id}: "${creep.by}" can't creep up on itself`);
        });
    }
}

/** Characters who walk along with the player. */
function follows({ rooms, characterIds }: GameAnalysis, { error }: Report) {
    for (const room of rooms) {
        room.object.follows?.forEach(({ by }, i) => {
            const hotspot = room.object.hotspots.find((h) => h.id === by);
            if (!hotspot) error(room, ["follows", i, "by"], `Room ${room.object.id}: "${by}" follows the player, and is no hotspot of the room`);
            else if (!isEntityHotspot(hotspot) || !characterIds.has(hotspot.target.entity)) error(room, ["follows", i, "by"], `Room ${room.object.id}: "${by}" follows the player, and places no character`);
            else if (hotspot.target.patrol || hotspot.target.visit || hotspot.target.serves || hotspot.target.seat || hotspot.target.seats || hotspot.target.pose)
                error(room, ["follows", i, "by"], `Room ${room.object.id}: "${by}" is on its rounds, seated or in a pose, and only one who stands still can follow`);
        });
    }
}

export const stagingRules: Rule[] = [moves, hiding, zooming, smoke, fading, placedOffFloor, facingProps, calls, creeps, follows];
