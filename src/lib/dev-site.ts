/**
 * Punland's dev site (openspec/specs/game-export, "The dev site"): the engine's `dev` branch,
 * which plays a game straight from Annie. It reads a game's export from the browser with a
 * game-export token the author connects it with, so this one origin, and only this route, may
 * read across origins. Never a wildcard: the engine's branch previews (*.punland.pages.dev) are unreviewed.
 */
export const DEV_SITE_ORIGIN = "https://punland-dev.pages.dev";

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

/**
 * Where the dev site starts, carried through the connect page unchanged: a room, and one of its
 * cutscenes or a character to talk to; and the act the new game begins in, with or without a room. Anything else is dropped.
 */
export function devSiteStart(params: URLSearchParams): string {
    const out = new URLSearchParams();
    const room = params.get("room");
    if (room && ID.test(room)) {
        out.set("room", room);
        const cutscene = params.get("cutscene");
        const talk = params.get("talk");
        if (cutscene && /^\d{1,3}$/.test(cutscene)) out.set("cutscene", cutscene);
        else if (talk && ID.test(talk)) out.set("talk", talk);
    }
    // The act stands alone too: the engine starts it in the game's start room.
    const act = params.get("act");
    if (act && ID.test(act)) out.set("act", act);
    const s = out.toString();
    return s ? `&${s}` : "";
}

/** The dev site's address for a game, with the token that lets it read the game and where to start. */
export function devSiteLink(projectId: string, token: string, start: string): string {
    return `${DEV_SITE_ORIGIN}/#annie=${encodeURIComponent(projectId)}&token=${encodeURIComponent(token)}${start}`;
}
