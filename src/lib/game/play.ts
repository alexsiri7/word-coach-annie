import { DEV_SITE_ORIGIN, devSiteStart } from "@/lib/dev-site";

/**
 * Playing a game straight from Annie (Punland's bundle-loading spec, "Playing from Annie"): the
 * engine's dev site reads the project's saved export with the game-export token this browser
 * connected it with, so an edit plays once it is saved. A browser not connected yet is offered
 * Annie's connect page there, which brings it back to the same start.
 */

/**
 * Where the game starts: a new game in `room`, beginning with its `onStart` reaction number
 * `cutscene`, or talking to `talk`; in act `act` rather than the first, when given (only the act:
 * the flags, items and stats are a new game's).
 */
export interface PlayStart {
    room: string;
    cutscene?: number;
    talk?: string;
    act?: string;
}

/** The dev site's link that plays the project from `start`, with no token: the dev site keeps its own. */
export function playLink(projectId: string, start: PlayStart): string {
    const params = new URLSearchParams({ room: start.room });
    if (start.cutscene !== undefined) params.set("cutscene", String(start.cutscene));
    else if (start.talk !== undefined) params.set("talk", start.talk);
    if (start.act !== undefined) params.set("act", start.act);
    return `${DEV_SITE_ORIGIN}/#annie=${encodeURIComponent(projectId)}${devSiteStart(params)}`;
}
