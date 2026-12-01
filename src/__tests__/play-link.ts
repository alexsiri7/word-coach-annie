/** Test helpers for Play in the game: an export bundle, and a play link's draft read back as the game reads it. */
export const exportBundle = {
    files: [
        { path: "manifest.json", encoding: "utf8", content: '{"game":"tune-story"}' },
        { path: "content/rooms/pub.json", encoding: "utf8", content: '{"model":"scene/pub"}' },
        { path: "assets/models.json", encoding: "utf8", content: '{"models":[]}' },
        { path: "characters/bartender.json", encoding: "utf8", content: '{"sheet":"long"}' },
    ],
    warnings: [],
};

export async function draftOf(url: string): Promise<{ files: Record<string, unknown>; start: unknown }> {
    const encoded = new URLSearchParams(new URL(url).hash.slice(1)).get("draft")!;
    const bytes = Uint8Array.from(atob(encoded.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    return JSON.parse(await new Response(new Response(bytes).body!.pipeThrough(new DecompressionStream("deflate-raw"))).text());
}

/** A stand-in for the tab Play opens; `window.open` returns it. */
export function fakeTab() {
    return { location: { href: "" }, opener: {} as unknown, close: () => {} };
}
