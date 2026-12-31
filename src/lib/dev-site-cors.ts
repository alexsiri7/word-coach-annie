import { GAME_CHATS_PATH, GAME_CONVERSATION_PATH, GAME_EXPORT_PATH, GAME_LINES_PATH, GAME_REPORTS_PATH, GAME_RULES_PATH } from "@/lib/personal-tokens";
import { DEV_SITE_ORIGIN } from "@/lib/dev-site";

/** For the proxy only: the dev site's cross-origin access to the export route (see dev-site.ts). */
/**
 * Whether a request is the dev site reading a game's export, keeping a chat, conversation tree or
 * line fixed in dev mode, or sending a report (or asking first, with a preflight).
 */
export function isDevSiteExportRequest(pathname: string, origin: string | null): boolean {
    return (
        origin === DEV_SITE_ORIGIN &&
        (GAME_EXPORT_PATH.test(pathname) ||
            GAME_CHATS_PATH.test(pathname) ||
            GAME_CONVERSATION_PATH.test(pathname) ||
            GAME_LINES_PATH.test(pathname) ||
            GAME_RULES_PATH.test(pathname) ||
            GAME_REPORTS_PATH.test(pathname))
    );
}

/** The headers that let the dev site read the answer: success, a refusal's reasons, or an auth error. */
export function devSiteCorsHeaders(): Record<string, string> {
    return {
        "Access-Control-Allow-Origin": DEV_SITE_ORIGIN,
        "Access-Control-Allow-Methods": "GET, POST, PUT",
        "Access-Control-Allow-Headers": "Authorization, Content-Type",
        "Access-Control-Max-Age": "600",
        Vary: "Origin",
    };
}
