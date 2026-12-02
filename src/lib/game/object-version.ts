/**
 * A game object's version: a fingerprint of what is stored for it, the same in the browser and on
 * the server. An editor sends the version of the object it loaded with each save (If-Match); a
 * save made from an older copy is refused instead of overwriting someone else's change.
 */

/** The fields a read adds to an object, by kind; never stored, so never part of a version. */
export const DERIVED_FIELDS: Readonly<Record<string, readonly string[]>> = {
    act: ["final"],
    puzzle: ["dependsOn", "unlocks"],
    model: ["placeholder", "storyObjectId"],
    room: ["storyObjectId"],
};

/** JSON with every object's keys in order, so equal objects give equal text. */
function canonical(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
    if (value !== null && typeof value === "object") {
        const entries = Object.entries(value as Record<string, unknown>)
            .filter(([, v]) => v !== undefined)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
        return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
    }
    return JSON.stringify(value);
}

/** FNV-1a over the text, from `seed`, as 8 hex digits. */
function fnv(text: string, seed: number): string {
    let hash = seed;
    for (let i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, "0");
}

/** A hotspot as stored: a read names an entity hotspot after its character or object (hotspot-names.ts). */
function storedHotspot(hotspot: unknown): unknown {
    if (typeof hotspot !== "object" || hotspot === null) return hotspot;
    const { target, name: _name, ...rest } = hotspot as Record<string, unknown>;
    return typeof target === "object" && target !== null && "entity" in target ? { ...rest, target } : hotspot;
}

/** The version of `object` of `kind`, from its stored fields only. */
export function objectVersion(kind: string, object: Record<string, unknown>): string {
    const drop = DERIVED_FIELDS[kind] ?? [];
    const stored = Object.fromEntries(Object.entries(object).filter(([key]) => !drop.includes(key)));
    if (kind === "room" && Array.isArray(stored.hotspots)) stored.hotspots = stored.hotspots.map(storedHotspot);
    const text = canonical(stored);
    return fnv(text, 0x811c9dc5) + fnv(text, 0x050c5d1f);
}

/** The object a successful save answered with, if its answer can be read. */
export async function savedObject(res: Response): Promise<Record<string, unknown> | undefined> {
    try {
        return ((await res.json()) as { object?: Record<string, unknown> }).object;
    } catch {
        return undefined;
    }
}
