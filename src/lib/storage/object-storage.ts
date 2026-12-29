/**
 * Minimal client for the private bucket that holds location images, snapshots and game-report
 * screenshots: a Cloudflare R2 bucket reached through its S3 API, signed with SigV4 (aws4fetch).
 * The credentials are an R2 API token scoped to this bucket only, so they reach
 * nothing else. Browsers only ever get short-lived presigned URLs minted here.
 */
import { AwsClient } from "aws4fetch";
import { env } from "@/lib/env";
import { UserFacingError } from "@/lib/controllers/errors";
import { logger } from "@/lib/logger";

export class StorageNotConfiguredError extends UserFacingError {
    constructor() {
        super("Image storage is not configured");
        this.name = "StorageNotConfiguredError";
    }
}

/**
 * A UserFacingError the caller caused, which is expected and only warrants a
 * warning. Missing storage configuration is the operator's fault and every call
 * will hit it, so it is logged as an error and reported to Sentry like any
 * unexpected failure.
 */
export function isCallerError(error: unknown): error is UserFacingError {
    return error instanceof UserFacingError && !(error instanceof StorageNotConfiguredError);
}

/** Presigned S3 URLs live at most a week. */
const MAX_EXPIRES_SECONDS = 7 * 24 * 60 * 60;

export function isStorageConfigured(): boolean {
    return Boolean(env.R2_ACCOUNT_ID && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY);
}

/** The origin presigned URLs point at, for the CSP's img-src; null when storage is not configured. */
export function storageOrigin(accountId: string | undefined = env.R2_ACCOUNT_ID): string | null {
    return accountId && /^[0-9a-f]{32}$/.test(accountId) ? `https://${accountId}.r2.cloudflarestorage.com` : null;
}

export function storageBucket(): string {
    return env.R2_BUCKET || "annie-location-images";
}

let cached: { key: string; client: AwsClient } | null = null;

function config() {
    const origin = storageOrigin();
    const accessKeyId = env.R2_ACCESS_KEY_ID;
    const secretAccessKey = env.R2_SECRET_ACCESS_KEY;
    if (!origin || !accessKeyId || !secretAccessKey) throw new StorageNotConfiguredError();
    const key = `${accessKeyId}:${secretAccessKey}`;
    if (cached?.key !== key) {
        cached = { key, client: new AwsClient({ accessKeyId, secretAccessKey, service: "s3", region: "auto" }) };
    }
    return { client: cached.client, base: `${origin}/${storageBucket()}` };
}

function encodePath(path: string): string {
    return path.split("/").map(encodeURIComponent).join("/");
}

async function request(client: AwsClient, url: string, init: RequestInit): Promise<Response> {
    const res = await client.fetch(url, init);
    if (!res.ok) {
        const body = (await res.text().catch(() => "")).slice(0, 200);
        throw new Error(`Object storage ${init.method} failed: ${res.status} ${body}`);
    }
    return res;
}

/** Each connect timeout takes Node's fetch 10 s, so three attempts hold the caller about 30 s at most. */
const MAX_CONNECT_ATTEMPTS = 3;

/**
 * Raised before any byte of the request is sent. Other network failures can follow a write that
 * reached the bucket, where a second PUT would be refused because the path now exists.
 */
function isConnectTimeout(error: unknown): boolean {
    const cause = error instanceof Error ? error.cause : undefined;
    return cause instanceof Error && "code" in cause && cause.code === "UND_ERR_CONNECT_TIMEOUT";
}

async function fetchRetryingConnectTimeouts(url: string, init: RequestInit): Promise<Response> {
    for (let attempt = 1; ; attempt++) {
        try {
            return await fetch(url, init);
        } catch (error) {
            if (attempt === MAX_CONNECT_ATTEMPTS || !isConnectTimeout(error)) throw error;
            logger.warn("Retrying object storage request after connect timeout", { method: init.method, attempt });
        }
    }
}

/** Objects are immutable once written (an existing path is refused), so they carry a one-year cache lifetime. */
export async function uploadObject(path: string, data: Buffer, contentType: string): Promise<void> {
    const { client, base } = config();
    const body = new Uint8Array(data);
    // aws4fetch's own fetch re-sends the body as a stream, which Node sends chunked, and R2
    // refuses a PUT without Content-Length (411). Sign, then send the bytes so fetch sets it.
    const signed = await client.sign(`${base}/${encodePath(path)}`, {
        method: "PUT",
        headers: { "content-type": contentType, "cache-control": "max-age=31536000", "if-none-match": "*" },
        body,
    });
    const res = await fetchRetryingConnectTimeouts(signed.url, { method: "PUT", headers: signed.headers, body });
    if (!res.ok) {
        const detail = (await res.text().catch(() => "")).slice(0, 200);
        throw new Error(`Object storage PUT failed: ${res.status} ${detail}`);
    }
}

/** Signing is local: no request reaches the bucket until the browser follows the URL. */
async function sign(client: AwsClient, base: string, path: string, expiresIn: number): Promise<string> {
    const url = new URL(`${base}/${encodePath(path)}`);
    url.searchParams.set("X-Amz-Expires", String(Math.max(1, Math.min(Math.floor(expiresIn), MAX_EXPIRES_SECONDS))));
    const signed = await client.sign(url.toString(), { method: "GET", aws: { signQuery: true } });
    return signed.url;
}

export async function createSignedUrl(path: string, expiresIn: number): Promise<string> {
    const { client, base } = config();
    return sign(client, base, path, expiresIn);
}

/** Signs many paths; the result maps each path to its signed URL. */
export async function createSignedUrls(paths: string[], expiresIn: number): Promise<Map<string, string>> {
    const signed = new Map<string, string>();
    if (paths.length === 0) return signed;
    const { client, base } = config();
    for (const path of new Set(paths)) signed.set(path, await sign(client, base, path, expiresIn));
    return signed;
}

/** An object's bytes, read server-side (an MCP tool handing an agent a screenshot). */
export async function downloadObject(path: string): Promise<Buffer> {
    const { client, base } = config();
    const res = await request(client, `${base}/${encodePath(path)}`, { method: "GET" });
    return Buffer.from(await res.arrayBuffer());
}

/** Deleting a path that does not exist succeeds, as S3 does. */
export async function removeObjects(paths: string[]): Promise<void> {
    if (paths.length === 0) return;
    const { client, base } = config();
    await Promise.all(paths.map((path) => request(client, `${base}/${encodePath(path)}`, { method: "DELETE" })));
}

/**
 * Every object's path in the bucket. Paths are returned as the XML spells them: the ids
 * and UUIDs Annie builds paths from contain nothing XML escapes.
 */
export async function listObjectPaths(): Promise<string[]> {
    const { client, base } = config();
    const paths: string[] = [];
    let token: string | undefined;
    do {
        const url = new URL(base);
        url.searchParams.set("list-type", "2");
        if (token) url.searchParams.set("continuation-token", token);
        const xml = await (await request(client, url.toString(), { method: "GET" })).text();
        for (const [, key] of xml.matchAll(/<Key>([^<]*)<\/Key>/g)) paths.push(key);
        token = xml.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/)?.[1];
        const truncated = xml.includes("<IsTruncated>true</IsTruncated>");
        if (truncated && !token) throw new Error("Object storage list is truncated but names no next page");
        if (!truncated) token = undefined;
    } while (token);
    return paths;
}
