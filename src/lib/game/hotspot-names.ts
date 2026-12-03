import { isEntityHotspot, type GameObjectEntry, type Hotspot, type Room } from "@/schemas/game-objects";

/** A hotspot with its name, as the engine and a read get it. */
export type NamedHotspot = Hotspot & { name: string };

/** A room whose hotspots carry their names, as a read gives it; a save drops an entity hotspot's. */
export type NamedRoom = Omit<Room, "hotspots"> & { hotspots: NamedHotspot[] };

/** A character or an object a hotspot can place. */
export interface EntityRef {
    kind: "character" | "object";
    name: string;
}

type Named = { id: string; name: string };

/**
 * A game's characters and objects by id: what their hotspots place and are called. A hotspot's
 * entity may name either, and a character wins over an object with the same id.
 */
export function entityRefs(characters: readonly Named[], objects: readonly Named[]): Map<string, EntityRef> {
    return new Map<string, EntityRef>([
        ...objects.map(({ id, name }): [string, EntityRef] => [id, { kind: "object", name }]),
        ...characters.map(({ id, name }): [string, EntityRef] => [id, { kind: "character", name }]),
    ]);
}

/** The names of a game's characters and objects by id, as `entityRefs` resolves them. */
export function entityNames(entries: GameObjectEntry[]): Map<string, string> {
    const characters = entries.flatMap((e) => (e.kind === "character" ? [e.object] : []));
    const objects = entries.flatMap((e) => (e.kind === "object" ? [e.object] : []));
    return new Map([...entityRefs(characters, objects)].map(([id, { name }]) => [id, name]));
}

/**
 * What a hotspot is called: its own name, or for an entity hotspot without one its entity's, or
 * its entity's id when the game lacks it.
 */
export function hotspotName(hotspot: Hotspot, entities: ReadonlyMap<string, string>): string {
    if (!isEntityHotspot(hotspot)) return hotspot.name;
    return hotspot.name ?? entities.get(hotspot.target.entity) ?? hotspot.target.entity;
}

/** The hotspot with its name: an entity hotspot without one of its own gets its entity's, just after its id. */
export function withName(hotspot: Hotspot, entities: ReadonlyMap<string, string>): NamedHotspot {
    if (!isEntityHotspot(hotspot)) return hotspot;
    if (hotspot.name !== undefined) return hotspot as NamedHotspot;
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
