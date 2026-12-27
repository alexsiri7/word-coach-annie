import { hotspotName } from "@/lib/game/hotspot-names";
import { doorsIn, placedCharactersIn, servedPlacesIn, type GameAnalysis, type Rule } from "@/lib/game/lint/analysis";
import type { Report } from "@/lib/game/lint/finding";
import { neverBoth, triggerEffects } from "@/lib/game/lint/triggers";
import { heldOf, isEntityHotspot, isPatrolPool, isPatrolStop, patrolPointsOf, servicePointPlace, serviceTablePlace, type EntityHotspot, type GameObjectEntry, type Hotspot, type Path, type Room } from "@/schemas/game-objects";

const NODE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

const modelNodesOf = ({ modelIndex }: GameAnalysis) => (modelIndex && "nodes" in modelIndex ? modelIndex.nodes : undefined);

/** Checks of the ids that name nodes of a room's scene or of a prop's model. */
function sceneChecks(analysis: GameAnalysis, { error, warn }: Report) {
    const { entries, modelFiles } = analysis;
    const objectModelFiles = new Map(
        entries.flatMap((e) => {
            if (e.kind !== "object") return [];
            const file = modelFiles.get(e.object.model);
            return file ? [[e.object.id, file] as const] : [];
        }),
    );
    const modelNodes = modelNodesOf(analysis);
    const checkNodeId = (entry: GameObjectEntry, path: Path, value: string, kind: "place" | "seat" | "state") => {
        if (!NODE_ID.test(value)) {
            error(
                entry,
                path,
                kind === "state"
                    ? `must be the name of a prop state: the <name> of its state_<name> node`
                    : `must be the id of a ${kind} of the scene: the <id> of its ${kind}_<id> node`,
            );
            return;
        }
        if (value.startsWith(`${kind}_`)) {
            const noun = kind === "state" ? "name" : "id";
            warn(entry, path, `"${value}" starts with "${kind}_": write only the <${noun}> without the "${kind}_" prefix (otherwise the engine looks for "${kind}_${value}")`);
        }
    };
    const checkSceneNode = (entry: GameObjectEntry, path: Path, roomId: string, sceneFile: string | undefined, prefix: "place" | "seat", id: string) => {
        if (!sceneFile || !modelNodes || !NODE_ID.test(id)) return;
        const nodes = modelNodes[sceneFile];
        if (nodes && !nodes.has(`${prefix}_${id}`)) {
            error(entry, path, `Room ${roomId}: "${id}" is not a ${prefix} of ${sceneFile} (no node "${prefix}_${id}")`);
        }
    };
    const checkObjectStateNode = (entry: GameObjectEntry, path: Path, objectId: string | undefined, state: string) => {
        if (!objectId || !modelNodes || !NODE_ID.test(state)) return;
        const objFile = objectModelFiles.get(objectId);
        const nodes = objFile ? modelNodes[objFile] : undefined;
        if (nodes && !nodes.has(`state_${state}`)) {
            error(entry, path, `"${state}" is not a state of ${objFile} (no node "state_${state}")`);
        }
    };
    return { checkNodeId, checkSceneNode, checkObjectStateNode };
}

/** The characters and props a room places, each with the path of its target and what messages call it. */
const placementsIn = ({ entities, props }: GameAnalysis, room: Room): { h: EntityHotspot; at: Path; who: string; isProp: boolean }[] =>
    room.hotspots.flatMap((h, index) =>
        isEntityHotspot(h) ? [{ h, at: ["hotspots", index, "target"], who: hotspotName(h, entities), isProp: props.has(h.target.entity) }] : [],
    );

/** The stops of a room's patrols and errands, including stops inside `{ pick, from }` pools. */
const stopsIn = (analysis: GameAnalysis, room: Room) =>
    placementsIn(analysis, room).flatMap(({ h, at, who }) =>
        patrolPointsOf(h.target.patrol).flatMap(({ point, path }) => (isPatrolStop(point) ? [{ point, stopPath: [...at, "patrol", ...path], who }] : [])),
    );

/** Daily routines (Punland schema 1.61). */
function routines({ entries, roomsById }: GameAnalysis, { error, warn }: Report) {
    for (const entry of entries) {
        if (entry.kind !== "routine") continue;
        entry.object.slots.forEach((slot, i) => {
            const room = roomsById.get(slot.room);
            if (!room) return;
            if (slot.door !== undefined && !room.hotspots.some((h) => h.id === slot.door && "door" in h && h.door === true)) {
                error(entry, ["slots", i, "door"], `"${slot.door}" is not a door hotspot of room "${slot.room}"`);
            }
            if (slot.errand !== undefined) {
                const errand = room.hotspots.find((h) => h.id === slot.errand);
                if (!errand) error(entry, ["slots", i, "errand"], `room "${slot.room}" has no hotspot "${slot.errand}" to take the errand from`);
                else if (!("entity" in errand.target) || !errand.target.patrol) {
                    warn(entry, ["slots", i, "errand"], `hotspot "${slot.errand}" of room "${slot.room}" has no patrol, so the character stands by the door`);
                }
            }
        });
    }
}

/** The nodes of a room's scene its doors need (schema 1.39). */
function doorNodes(analysis: GameAnalysis, report: Report) {
    const { rooms, modelFiles } = analysis;
    const { error, warn } = report;
    const modelNodes = modelNodesOf(analysis);
    for (const room of rooms) {
        const sceneFile = modelFiles.get(room.object.model);
        const sceneNodes = sceneFile && modelNodes ? modelNodes[sceneFile] : undefined;
        room.object.hotspots.forEach((h, index) => {
            if (isEntityHotspot(h) || h.door !== true) return;
            const node = h.target.node;
            if (/^(?:leaf|spawn|hit)_/.test(node)) {
                warn(room, ["hotspots", index, "target", "node"], `Room ${room.object.id}: door "${h.id}" targets "${node}" — write the base node name without a prefix (the scene needs leaf_${node} and spawn_${node})`);
            }
            if (sceneNodes) {
                for (const part of [`leaf_${node}`, `spawn_${node}`]) {
                    if (!sceneNodes.has(part)) {
                        error(room, ["hotspots", index, "door"], `Room ${room.object.id}: door "${h.id}" needs node "${part}" in ${sceneFile}`);
                    }
                }
            }
        });
    }
}

/** Seats: groups of them, and who sits where. */
function seats(analysis: GameAnalysis, report: Report) {
    const { rooms, modelFiles, entities } = analysis;
    const { error, warn } = report;
    const { checkNodeId, checkSceneNode } = sceneChecks(analysis, report);
    for (const room of rooms) {
        const sceneFile = modelFiles.get(room.object.model);
        const seated = new Map<string, EntityHotspot[]>();
        room.object.seatGroups?.forEach((group, gIndex) => {
            group.forEach((seat, sIndex) => {
                checkNodeId(room, ["seatGroups", gIndex, sIndex], seat, "seat");
                checkSceneNode(room, ["seatGroups", gIndex, sIndex], room.object.id, sceneFile, "seat", seat);
            });
        });
        for (const { h, at, who, isProp } of placementsIn(analysis, room.object)) {
            if (h.target.seat !== undefined) {
                if (isProp) error(room, [...at, "seat"], `Room ${room.object.id}: ${who} is a prop, so it can't sit on a seat: only a character sits`);
                checkNodeId(room, [...at, "seat"], h.target.seat, "seat");
                checkSceneNode(room, [...at, "seat"], room.object.id, sceneFile, "seat", h.target.seat);
                const earlier = seated.get(h.target.seat) ?? [];
                seated.set(h.target.seat, [...earlier, h]);
                const alongside = earlier.find((other) => !neverBoth(other.presentWhen ?? [], h.presentWhen ?? []));
                if (alongside) warn(room, [...at, "seat"], `Room ${room.object.id}: ${hotspotName(alongside, entities)} and ${who} both sit on seat "${h.target.seat}" and can be there at once`);
            }
            if (h.target.seats !== undefined) {
                if (isProp) error(room, [...at, "seats"], `Room ${room.object.id}: ${who} is a prop, so it can't sit on seats: only a character sits`);
                h.target.seats.forEach((seat, sIndex) => {
                    checkNodeId(room, [...at, "seats", sIndex], seat, "seat");
                    checkSceneNode(room, [...at, "seats", sIndex], room.object.id, sceneFile, "seat", seat);
                });
            }
            if (h.target.clip !== undefined && isProp) {
                error(room, [...at, "clip"], `Room ${room.object.id}: ${who} is a prop, so it can't play a seated clip: only a character sits`);
            }
        }
    }
}

/** Tables served, the places served from, and who orders at them. */
function service(analysis: GameAnalysis, report: Report) {
    const { rooms, modelFiles } = analysis;
    const { error, warn } = report;
    const { checkNodeId, checkSceneNode } = sceneChecks(analysis, report);
    for (const room of rooms) {
        const sceneFile = modelFiles.get(room.object.model);
        const servedPlaces = servedPlacesIn(room.object);
        for (const { h, at, who, isProp } of placementsIn(analysis, room.object)) {
            if (h.target.serves !== undefined) {
                if (isProp) error(room, [...at, "serves"], `Room ${room.object.id}: ${who} is a prop, so it can't serve tables: only a character serves`);
                const fromPlace = servicePointPlace(h.target.serves.from);
                if (fromPlace !== undefined) {
                    const p = typeof h.target.serves.from === "string" ? [...at, "serves", "from"] : [...at, "serves", "from", "place"];
                    checkNodeId(room, p, fromPlace, "place");
                    checkSceneNode(room, p, room.object.id, sceneFile, "place", fromPlace);
                }
                const backPlace = h.target.serves.back ? servicePointPlace(h.target.serves.back) : undefined;
                if (backPlace !== undefined) {
                    const p = typeof h.target.serves.back === "string" ? [...at, "serves", "back"] : [...at, "serves", "back", "place"];
                    checkNodeId(room, p, backPlace, "place");
                    checkSceneNode(room, p, room.object.id, sceneFile, "place", backPlace);
                }
                h.target.serves.tables.forEach((t, tIndex) => {
                    const place = serviceTablePlace(t);
                    const p = typeof t === "string" ? [...at, "serves", "tables", tIndex] : [...at, "serves", "tables", tIndex, "place"];
                    checkNodeId(room, p, place, "place");
                    checkSceneNode(room, p, room.object.id, sceneFile, "place", place);
                });
            }
            if (h.target.place !== undefined) {
                checkNodeId(room, [...at, "place"], h.target.place, "place");
                checkSceneNode(room, [...at, "place"], room.object.id, sceneFile, "place", h.target.place);
            }
            if (h.target.orders !== undefined) {
                if (isProp) error(room, [...at, "orders"], `Room ${room.object.id}: ${who} is a prop, so it can't order: only a character orders`);
                const customerPlace = h.target.place ?? h.target.seat;
                if (customerPlace !== undefined) {
                    if (h.target.place === undefined) checkSceneNode(room, [...at, "seat"], room.object.id, sceneFile, "place", customerPlace);
                    if (!servedPlaces.has(customerPlace)) {
                        warn(room, [...at, "orders"], `Room ${room.object.id}: ${who} orders at place "${customerPlace}", which no server in this room serves`);
                    }
                } else if (h.target.seats !== undefined) {
                    h.target.seats.forEach((seat, sIndex) => checkSceneNode(room, [...at, "seats", sIndex], room.object.id, sceneFile, "place", seat));
                    if (!h.target.seats.some((seat) => servedPlaces.has(seat))) {
                        warn(room, [...at, "orders"], `Room ${room.object.id}: ${who} orders at seats [${h.target.seats.join(", ")}], none of which a server in this room serves`);
                    }
                }
            }
        }
    }
}

/** Rounds, visits and the doors they come in by: only a character walks, in one group at a time. */
function visits(analysis: GameAnalysis, report: Report) {
    const { rooms, characterIds } = analysis;
    const { error } = report;
    for (const room of rooms) {
        const doors = doorsIn(room.object);
        const placedCharacters = placedCharactersIn(room.object, characterIds);
        const claimedCompanions = new Map<string, string>();
        for (const { h, at, who, isProp } of placementsIn(analysis, room.object)) {
            if (h.target.patrol !== undefined && isProp) {
                error(room, [...at, "patrol"], `Room ${room.object.id}: ${who} is a prop, so it can't walk rounds: only a character walks`);
            }
            if (h.target.visit !== undefined && isProp) {
                error(room, [...at, "visit"], `Room ${room.object.id}: ${who} is a prop, so it can't come and go: only a character visits`);
            }
            if (h.target.visit?.with) {
                h.target.visit.with.forEach((charId, wi) => {
                    const withPath = [...at, "visit", "with", wi];
                    if (characterIds.has(charId) && !placedCharacters.has(charId)) {
                        error(room, withPath, `Room ${room.object.id}: "${charId}" is not placed in this room`);
                    } else if (claimedCompanions.has(charId)) {
                        error(room, withPath, `Room ${room.object.id}: "${charId}" is already in another visit group in this room`);
                    } else {
                        claimedCompanions.set(charId, h.id);
                    }
                    const companion = room.object.hotspots.find((other) => isEntityHotspot(other) && other.target.entity === charId);
                    if (companion && isEntityHotspot(companion) && companion.target.visit?.with) {
                        error(room, withPath, `Room ${room.object.id}: "${charId}" already has its own visit.with group`);
                    }
                });
            }
            for (const [path, via] of [[[...at, "via"], h.target.via], [[...at, "visit", "via"], h.target.visit?.via]] as const) {
                if (via !== undefined && !doors.has(via)) {
                    error(room, path, `Room ${room.object.id}: ${who} comes in by "${via}", which is not a door hotspot (door: true) of the room`);
                }
            }
            if ((h.target.via !== undefined || h.target.visit?.via !== undefined) && isProp) {
                error(room, [...at, h.target.via !== undefined ? "via" : "visit"], `Room ${room.object.id}: ${who} is a prop, so it can't come and go by a door: only a character walks`);
            }
        }
    }
}

/** The seats and places of the stops on a character's rounds. */
function stopPlaces(analysis: GameAnalysis, report: Report) {
    const { rooms, modelFiles } = analysis;
    const { warn } = report;
    const { checkNodeId, checkSceneNode } = sceneChecks(analysis, report);
    for (const room of rooms) {
        const sceneFile = modelFiles.get(room.object.model);
        const servedPlaces = servedPlacesIn(room.object);
        for (const { point, stopPath, who } of stopsIn(analysis, room.object)) {
            if (point.seat !== undefined) {
                checkNodeId(room, [...stopPath, "seat"], point.seat, "seat");
                checkSceneNode(room, [...stopPath, "seat"], room.object.id, sceneFile, "seat", point.seat);
            }
            if (point.seats !== undefined) {
                point.seats.forEach((seat, sIndex) => {
                    checkNodeId(room, [...stopPath, "seats", sIndex], seat, "seat");
                    checkSceneNode(room, [...stopPath, "seats", sIndex], room.object.id, sceneFile, "seat", seat);
                });
            }
            if (point.place !== undefined) {
                checkNodeId(room, [...stopPath, "place"], point.place, "place");
                checkSceneNode(room, [...stopPath, "place"], room.object.id, sceneFile, "place", point.place);
            }
            if (point.orders !== undefined) {
                const stopPlace = point.place ?? point.seat;
                if (stopPlace !== undefined) {
                    if (point.place === undefined) checkSceneNode(room, [...stopPath, "seat"], room.object.id, sceneFile, "place", stopPlace);
                    if (!servedPlaces.has(stopPlace)) {
                        warn(room, [...stopPath, "orders"], `Room ${room.object.id}: ${who} orders at place "${stopPlace}", which no server in this room serves`);
                    }
                } else if (point.seats !== undefined) {
                    point.seats.forEach((seat, sIndex) => checkSceneNode(room, [...stopPath, "seats", sIndex], room.object.id, sceneFile, "place", seat));
                    if (!point.seats.some((seat) => servedPlaces.has(seat))) {
                        warn(room, [...stopPath, "orders"], `Room ${room.object.id}: ${who} orders at seats [${point.seats.join(", ")}], none of which a server in this room serves`);
                    }
                }
            }
        }
    }
}

/** What a character holds, puts down, picks up and changes at the stops on their rounds. */
function stopObjects(analysis: GameAnalysis, report: Report) {
    const { rooms, modelFiles } = analysis;
    const { checkNodeId, checkSceneNode, checkObjectStateNode } = sceneChecks(analysis, report);
    for (const room of rooms) {
        const sceneFile = modelFiles.get(room.object.model);
        for (const { h, at } of placementsIn(analysis, room.object)) {
            let heldObject: string | undefined;
            (h.target.patrol?.path ?? []).forEach((entry, pIndex) => {
                const checkStop = (point: typeof entry, stopPath: Path, inPool: boolean) => {
                    if (!isPatrolStop(point)) return;
                    const held = heldOf(point);
                    if (held !== undefined) {
                        if (!inPool) heldObject = held.object;
                        if (held.state !== undefined) {
                            const statePath = typeof point.hold === "object" && point.hold.state !== undefined ? [...stopPath, "hold", "state"] : [...stopPath, "state"];
                            checkNodeId(room, statePath, held.state, "state");
                            checkObjectStateNode(room, statePath, held.object, held.state);
                        }
                    } else if (!inPool && (point.putAway || point.putDown !== undefined || point.pickUp !== undefined)) {
                        heldObject = undefined;
                    }
                    if (point.heldState !== undefined && point.heldState !== "next") {
                        checkNodeId(room, [...stopPath, "heldState"], point.heldState, "state");
                        checkObjectStateNode(room, [...stopPath, "heldState"], heldObject, point.heldState);
                    }
                    if (point.putDown !== undefined) {
                        checkNodeId(room, [...stopPath, "putDown", "at"], point.putDown.at, "place");
                        checkSceneNode(room, [...stopPath, "putDown", "at"], room.object.id, sceneFile, "place", point.putDown.at);
                        if (point.putDown.state !== undefined) {
                            checkNodeId(room, [...stopPath, "putDown", "state"], point.putDown.state, "state");
                            checkObjectStateNode(room, [...stopPath, "putDown", "state"], point.putDown.object, point.putDown.state);
                        }
                        if (point.putDown.becomes !== undefined) {
                            checkNodeId(room, [...stopPath, "putDown", "becomes"], point.putDown.becomes, "state");
                            checkObjectStateNode(room, [...stopPath, "putDown", "becomes"], point.putDown.object, point.putDown.becomes);
                        }
                    }
                    if (point.pickUp !== undefined) {
                        checkNodeId(room, [...stopPath, "pickUp"], point.pickUp, "place");
                        checkSceneNode(room, [...stopPath, "pickUp"], room.object.id, sceneFile, "place", point.pickUp);
                    }
                    if (point.propState !== undefined) {
                        checkNodeId(room, [...stopPath, "propState", "at"], point.propState.at, "place");
                        checkSceneNode(room, [...stopPath, "propState", "at"], room.object.id, sceneFile, "place", point.propState.at);
                        checkNodeId(room, [...stopPath, "propState", "state"], point.propState.state, "state");
                    }
                };
                if (isPatrolPool(entry)) {
                    entry.heldStates?.forEach((st, sIndex) => {
                        checkNodeId(room, [...at, "patrol", "path", pIndex, "heldStates", sIndex], st, "state");
                        checkObjectStateNode(room, [...at, "patrol", "path", pIndex, "heldStates", sIndex], heldObject, st);
                    });
                    entry.from.forEach((pt, j) => checkStop(pt, [...at, "patrol", "path", pIndex, "from", j], true));
                } else {
                    checkStop(entry, [...at, "patrol", "path", pIndex], false);
                }
            });
        }
    }
}

/** The others a stop on a character's rounds counts on being in the room. */
function stopPeople(analysis: GameAnalysis, report: Report) {
    const { rooms, characterIds } = analysis;
    const { warn } = report;
    for (const room of rooms) {
        const placedCharacters = placedCharactersIn(room.object, characterIds);
        for (const { point, stopPath } of stopsIn(analysis, room.object)) {
            if (typeof point.queue === "object" && point.queue.cashier !== undefined && characterIds.has(point.queue.cashier) && !placedCharacters.has(point.queue.cashier)) {
                warn(room, [...stopPath, "queue", "cashier"], `Room ${room.object.id}: queue cashier "${point.queue.cashier}" is not placed in this room`);
            }
            if (point.counterpart !== undefined && characterIds.has(point.counterpart.character) && !placedCharacters.has(point.counterpart.character)) {
                warn(room, [...stopPath, "counterpart", "character"], `Room ${room.object.id}: counterpart "${point.counterpart.character}" is not placed in this room`);
            }
        }
    }
}

/** The seats, places, prop states and doors effects name. */
function effectNodesAndDoors(analysis: GameAnalysis, report: Report) {
    const { triggers, roomsById, modelFiles, characterIds } = analysis;
    const { error } = report;
    const { checkNodeId, checkSceneNode, checkObjectStateNode } = sceneChecks(analysis, report);
    for (const t of triggers) {
        const roomObj = t.room ? roomsById.get(t.room) : undefined;
        const sceneFile = roomObj ? modelFiles.get(roomObj.model) : undefined;
        for (const { effect: eff, path } of triggerEffects(t)) {
            if ("sit" in eff) {
                checkNodeId(t.entry, [...path, "sit"], eff.sit, "seat");
                if (t.room) checkSceneNode(t.entry, [...path, "sit"], t.room, sceneFile, "seat", eff.sit);
            }
            if ("lie" in eff) {
                checkNodeId(t.entry, [...path, "lie"], eff.lie, "seat");
                if (t.room) checkSceneNode(t.entry, [...path, "lie"], t.room, sceneFile, "seat", eff.lie);
            }
            if ("hold" in eff && eff.state !== undefined) {
                checkNodeId(t.entry, [...path, "state"], eff.state, "state");
                checkObjectStateNode(t.entry, [...path, "state"], eff.hold, eff.state);
            }
            if ("propState" in eff) {
                checkNodeId(t.entry, [...path, "at"], eff.at, "place");
                checkNodeId(t.entry, [...path, "propState"], eff.propState, "state");
                if (t.room) checkSceneNode(t.entry, [...path, "at"], t.room, sceneFile, "place", eff.at);
            }
            if ("goTo" in eff && eff.via !== undefined) {
                const to = roomsById.get(eff.goTo);
                if (to && !doorsIn(to).has(eff.via)) error(t.entry, [...path, "via"], `${t.label}: "${eff.via}" is not a door hotspot (door: true) of room ${eff.goTo}`);
            }
            if (!("enter" in eff) && !("exit" in eff)) continue;
            const [field, id] = "enter" in eff ? ["enter", eff.enter] : ["exit", eff.exit];
            // In a room, its own placements and doors; elsewhere, any room's.
            const rooms = t.room ? [roomsById.get(t.room)].filter((r) => r !== undefined) : [...roomsById.values()];
            const placed = rooms.flatMap((r) => r.hotspots).find((h) => h.id === id && isEntityHotspot(h));
            if (!placed || !isEntityHotspot(placed) || !characterIds.has(placed.target.entity)) {
                error(t.entry, [...path, field], `${t.label}: "${id}" is no hotspot that places a character${t.room ? ` in room ${t.room}` : " in a room"}`);
            }
            if (!rooms.some((r) => doorsIn(r).has(eff.via))) {
                error(t.entry, [...path, "via"], `${t.label}: "${eff.via}" is not a door hotspot (door: true)${t.room ? ` of room ${t.room}` : " of any room"}`);
            }
        }
    }
}

/** Props on places and prop states (Punland schema 1.45, 1.56, 1.59). */
function propPlaces(analysis: GameAnalysis, report: Report) {
    const { rooms, triggers, modelFiles } = analysis;
    const { warn } = report;
    const { checkNodeId, checkSceneNode, checkObjectStateNode } = sceneChecks(analysis, report);
    const placedPlacesByRoom = new Map<string, Set<string>>();
    for (const room of rooms) {
        const sceneFile = modelFiles.get(room.object.model);
        const placedPlaces = new Set<string>();
        room.object.props?.forEach((p, pIndex) => {
            placedPlaces.add(p.at);
            checkNodeId(room, ["props", pIndex, "at"], p.at, "place");
            checkSceneNode(room, ["props", pIndex, "at"], room.object.id, sceneFile, "place", p.at);
            if (p.state !== undefined) {
                checkNodeId(room, ["props", pIndex, "state"], p.state, "state");
                checkObjectStateNode(room, ["props", pIndex, "state"], p.object, p.state);
            }
            if (p.becomes !== undefined) {
                checkNodeId(room, ["props", pIndex, "becomes"], p.becomes, "state");
                checkObjectStateNode(room, ["props", pIndex, "becomes"], p.object, p.becomes);
            }
        });
        room.object.hotspots.forEach((h) => {
            if (!isEntityHotspot(h)) return;
            h.target.serves?.tables.forEach((t) => placedPlaces.add(serviceTablePlace(t)));
            for (const { point } of patrolPointsOf(h.target.patrol)) {
                if (isPatrolStop(point) && point.putDown !== undefined) placedPlaces.add(point.putDown.at);
            }
        });
        placedPlacesByRoom.set(room.object.id, placedPlaces);
        room.object.hotspots.forEach((h, hIndex) => {
            if (!isEntityHotspot(h)) return;
            for (const { point, path } of patrolPointsOf(h.target.patrol)) {
                if (!isPatrolStop(point)) continue;
                const stopPath: Path = ["hotspots", hIndex, "target", "patrol", ...path];
                if (point.pickUp !== undefined && !placedPlaces.has(point.pickUp)) {
                    warn(room, [...stopPath, "pickUp"], `Room ${room.object.id}: place "${point.pickUp}" has no prop placed on it in this room (neither in room props nor by a patrol putDown)`);
                }
                if (point.propState !== undefined && !placedPlaces.has(point.propState.at)) {
                    warn(room, [...stopPath, "propState", "at"], `Room ${room.object.id}: place "${point.propState.at}" has no prop placed on it in this room (neither in room props nor by a patrol putDown)`);
                }
            }
        });
    }
    for (const t of triggers) {
        for (const { effect: eff, path } of triggerEffects(t)) {
            if (!("propState" in eff) || !t.room) continue;
            const placedPlaces = placedPlacesByRoom.get(t.room);
            if (placedPlaces && !placedPlaces.has(eff.at)) {
                warn(t.entry, [...path, "at"], `${t.label}: place "${eff.at}" has no prop placed on it in room ${t.room} (neither in room props nor by a patrol putDown)`);
            }
        }
    }
}

/** Room conditional hints (Punland schema 1.50). */
function roomHints({ rooms }: GameAnalysis, { error }: Report) {
    for (const room of rooms) {
        (room.object.hints ?? []).forEach((hint, i) => {
            if (!hint.text.trim()) error(room, ["hints", i, "text"], `Room ${room.object.id}: conditional hint is empty`);
        });
    }
}

/**
 * Hotspots called the same. The player tells a room's hotspots apart by name: two called the same (as
 * entity hotspots sharing one object are, without names of their own) look like one destination. Two
 * that can never show at once are one thing in two states, so they are left alone.
 */
function sameNames({ rooms, entities }: GameAnalysis, { warn }: Report) {
    for (const room of rooms) {
        const calledBefore = new Map<string, Hotspot[]>();
        room.object.hotspots.forEach((h, index) => {
            const name = hotspotName(h, entities);
            const key = name.trim().toLowerCase();
            const earlier = calledBefore.get(key) ?? [];
            calledBefore.set(key, [...earlier, h]);
            const alongside = earlier.find((other) => !neverBoth(other.presentWhen ?? [], h.presentWhen ?? []));
            if (alongside) warn(room, ["hotspots", index, "name"], `Room ${room.object.id}: hotspots ${alongside.id} and ${h.id} are both called "${name}", so the player can't tell them apart: give one a name of its own`);
        });
    }
}

export const roomRules: Rule[] = [routines, doorNodes, seats, service, visits, stopPlaces, stopObjects, stopPeople, effectNodesAndDoors, propPlaces, roomHints, sameNames];
