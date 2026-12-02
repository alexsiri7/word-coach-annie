import { isEntityHotspot, type GameObjectEntry, type Hotspot, type Room } from "@/schemas/game-objects";

/** A hotspot with its name, as the engine and a read get it. */
export type NamedHotspot = Hotspot & { name: string };

/** A room whose hotspots carry their names, as a read gives it; a save drops an entity hotspot's. */
export type NamedRoom = Omit<Room, "hotspots"> & { hotspots: NamedHotspot[] };

/**
 * The names of a game's characters and objects by id: what their hotspots are called. A
 * hotspot's entity may name either, and a character wins over an object with the same id.
 */
export function entityNames(entries: GameObjectEntry[]): Map<string, string> {
    const names = new Map<string, string>();
    for (const e of entries) if (e.kind === "object") names.set(e.object.id, e.object.name);
    for (const e of entries) if (e.kind === "character") names.set(e.object.id, e.object.name);
    return names;
}

/** What a hotspot is called: a node hotspot's own name, an entity hotspot's entity's, or its entity's id when the game lacks it. */
export function hotspotName(hotspot: Hotspot, entities: ReadonlyMap<string, string>): string {
    return isEntityHotspot(hotspot) ? (entities.get(hotspot.target.entity) ?? hotspot.target.entity) : hotspot.name;
}

/** The hotspot with its name: an entity hotspot gets its entity's, just after its id. */
export function withName(hotspot: Hotspot, entities: ReadonlyMap<string, string>): NamedHotspot {
    if (!isEntityHotspot(hotspot)) return hotspot;
    const { id, ...rest } = hotspot;
    return { id, name: hotspotName(hotspot, entities), ...rest };
}

/** What each entity hotspot is called, by its id: what a `move` names. Where rooms share an id, the first room's. */
export function moverNames(rooms: NamedRoom[]): Map<string, string> {
    const names = new Map<string, string>();
    for (const room of rooms) {
        for (const h of room.hotspots) if (isEntityHotspot(h) && !names.has(h.id)) names.set(h.id, h.name);
    }
    return names;
}
