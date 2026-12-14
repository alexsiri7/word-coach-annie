import { env } from "@/lib/env";
import { NotFoundError, UserFacingError } from "@/lib/controllers/errors";

/**
 * Read-only client for Punland's dev playtest-log and puzzle-quality-report API endpoints.
 * Requires `PUNLAND_DEV_LOG_TOKEN` (fails closed when unset); base URL defaults to
 * `PUNLAND_API_URL` or `DEFAULT_PUNLAND_API_URL`.
 */
export const DEFAULT_PUNLAND_API_URL = "https://punland-api.interstellarai.net";
export const PLAYTEST_SESSION_ID_REGEX = /^[A-Za-z0-9_.-]{1,64}$/;
export const PLAYTEST_REQUEST_TIMEOUT_MS = 10_000;

export type PlaytestFormat = "markdown" | "json";
export type PuzzleReportSite = "dev" | "prod";

export interface ListPlaytestSessionsOptions {
    limit?: number;
    game?: string;
}

export interface GetPlaytestLogOptions {
    session?: string;
    format?: PlaytestFormat;
    game?: string;
}

export interface GetPuzzleReportOptions {
    site?: PuzzleReportSite;
    days?: number;
    format?: PlaytestFormat;
}

export class PlaytestLogsNotConfiguredError extends UserFacingError {
    constructor() {
        super(
            "PUNLAND_DEV_LOG_TOKEN is not configured. Set PUNLAND_DEV_LOG_TOKEN on Annie (matching the Punland API server) to read Punland playtest logs.",
        );
        this.name = "PlaytestLogsNotConfiguredError";
    }
}

export function validatePlaytestSessionId(session: string): string {
    if (!PLAYTEST_SESSION_ID_REGEX.test(session) || session === "." || session === "..") {
        throw new UserFacingError(
            'Invalid session id: must be 1-64 characters matching /^[A-Za-z0-9_.-]{1,64}$/ and cannot be "." or ".."',
        );
    }
    return session;
}

function validateIntRange(name: string, value: number, min: number, max: number): number {
    if (!Number.isInteger(value) || value < min || value > max) {
        throw new UserFacingError(`Invalid ${name}: must be an integer between ${min} and ${max}`);
    }
    return value;
}

function validateFormat(format: string): PlaytestFormat {
    if (format !== "markdown" && format !== "json") {
        throw new UserFacingError('Invalid format: must be "markdown" or "json"');
    }
    return format;
}

function validateSite(site: string): PuzzleReportSite {
    if (site !== "dev" && site !== "prod") {
        throw new UserFacingError('Invalid site: must be "dev" or "prod"');
    }
    return site;
}

function getPunlandConfig(): { baseUrl: string; token: string } {
    const token = env.PUNLAND_DEV_LOG_TOKEN?.trim();
    if (!token) throw new PlaytestLogsNotConfiguredError();

    const rawUrl = env.PUNLAND_API_URL?.trim() || DEFAULT_PUNLAND_API_URL;
    let parsed: URL;
    try {
        parsed = new URL(rawUrl);
    } catch {
        throw new UserFacingError("PUNLAND_API_URL must be a valid http(s) URL");
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new UserFacingError("PUNLAND_API_URL must be a valid http(s) URL");
    }
    return { baseUrl: rawUrl.replace(/\/+$/, ""), token };
}

async function punlandGet(
    path: string,
    params: Record<string, string | undefined>,
    expect: "json" | "text",
    notFoundMessage: string,
    fetcher?: typeof fetch,
): Promise<unknown> {
    const { baseUrl, token } = getPunlandConfig();
    const url = new URL(`${baseUrl}${path}`);
    for (const [key, value] of Object.entries(params)) {
        if (value !== undefined && value !== "") {
            url.searchParams.set(key, value);
        }
    }

    const fetchFn = fetcher ?? globalThis.fetch;
    let res: Response;
    try {
        res = await fetchFn(url.toString(), {
            method: "GET",
            headers: {
                Authorization: `Bearer ${token}`,
                Accept: expect === "json" ? "application/json" : "text/markdown, text/plain;q=0.9",
            },
            signal: AbortSignal.timeout(PLAYTEST_REQUEST_TIMEOUT_MS),
            cache: "no-store",
        });
    } catch (err) {
        if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
            throw new UserFacingError("Punland API request timed out");
        }
        throw new UserFacingError("Could not reach Punland API");
    }

    if (res.status === 404) {
        throw new NotFoundError(notFoundMessage);
    }
    if (res.status === 401 || res.status === 403) {
        throw new UserFacingError(`Punland API rejected authentication (HTTP ${res.status}); check PUNLAND_DEV_LOG_TOKEN`);
    }
    if (!res.ok) {
        throw new UserFacingError(`Punland API request failed (HTTP ${res.status})`);
    }

    if (expect === "text") {
        return res.text();
    }
    try {
        return await res.json();
    } catch {
        throw new UserFacingError("Punland API returned invalid JSON");
    }
}

/** Lists recent dev playtest sessions from the Punland backend. */
export async function listPlaytestSessions(
    options: ListPlaytestSessionsOptions = {},
    fetcher?: typeof fetch,
): Promise<unknown> {
    const limit = validateIntRange("limit", options.limit ?? 20, 1, 100);
    const game = options.game?.trim() || undefined;
    return punlandGet(
        "/dev/sessions",
        { limit: String(limit), game },
        "json",
        "no dev playtest session found",
        fetcher,
    );
}

/** Fetches a dev playtest session log (defaults to "latest") in markdown or JSON format. */
export async function getPlaytestLog(
    options: GetPlaytestLogOptions = {},
    fetcher?: typeof fetch,
): Promise<unknown> {
    const session = validatePlaytestSessionId(options.session ?? "latest");
    const format = validateFormat(options.format ?? "markdown");
    const game = options.game?.trim() || undefined;
    return punlandGet(
        `/dev/sessions/${encodeURIComponent(session)}`,
        { format, game },
        format === "json" ? "json" : "text",
        "no dev playtest session found",
        fetcher,
    );
}

/** Fetches the Punland puzzle-quality report with per-goal friction scores in markdown or JSON format. */
export async function getPuzzleReport(
    options: GetPuzzleReportOptions = {},
    fetcher?: typeof fetch,
): Promise<unknown> {
    const site = validateSite(options.site ?? "dev");
    const days = validateIntRange("days", options.days ?? 30, 1, 180);
    const format = validateFormat(options.format ?? "markdown");
    return punlandGet(
        "/dev/report",
        { site, days: String(days), format },
        format === "json" ? "json" : "text",
        "no puzzle report found",
        fetcher,
    );
}
