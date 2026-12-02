/** Test helpers for Play in the game: an export bundle, and where a play link starts the dev site. */
export const exportBundle = {
    files: [
        { path: "manifest.json", encoding: "utf8", content: '{"game":"tune-story"}' },
        { path: "content/rooms/pub.json", encoding: "utf8", content: '{"model":"scene/pub"}' },
        { path: "assets/models.json", encoding: "utf8", content: '{"models":[]}' },
        { path: "characters/bartender.json", encoding: "utf8", content: '{"sheet":"long"}' },
    ],
    warnings: [],
};

/** Where a play link starts the dev site: its fragment's params, without `annie`. */
export function startOf(url: string): Record<string, string> {
    const params = Object.fromEntries(new URLSearchParams(new URL(url).hash.slice(1)));
    delete params.annie;
    return params;
}

/** A stand-in for the tab Play opens; `window.open` returns it. */
export function fakeTab() {
    return { location: { href: "" }, opener: {} as unknown, close: () => {} };
}
