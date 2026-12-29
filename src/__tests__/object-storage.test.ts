import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ACCOUNT = "0123456789abcdef0123456789abcdef";
const { env } = vi.hoisted(() => ({ env: {} as Record<string, string | undefined> }));
vi.mock("@/lib/env", () => ({ env }));

import {
    StorageNotConfiguredError,
    createSignedUrl,
    createSignedUrls,
    isStorageConfigured,
    listObjectPaths,
    removeObjects,
    storageOrigin,
    uploadObject,
} from "@/lib/storage/object-storage";

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
    Object.assign(env, {
        R2_ACCOUNT_ID: ACCOUNT,
        R2_ACCESS_KEY_ID: "test-access-key",
        R2_SECRET_ACCESS_KEY: "test-secret-key",
        R2_BUCKET: undefined,
    });
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
    vi.unstubAllGlobals();
});

function sent(i = 0): Request {
    const [input, init] = fetchMock.mock.calls[i];
    return input instanceof Request ? input : new Request(input, init);
}

describe("object storage (R2)", () => {
    it("is not configured without all three credentials", async () => {
        env.R2_SECRET_ACCESS_KEY = undefined;
        expect(isStorageConfigured()).toBe(false);
        await expect(createSignedUrl("a.webp", 60)).rejects.toBeInstanceOf(StorageNotConfiguredError);
        await expect(uploadObject("a.webp", Buffer.from("x"), "image/webp")).rejects.toBeInstanceOf(StorageNotConfiguredError);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("derives the bucket origin only from a real account id", () => {
        expect(storageOrigin()).toBe(`https://${ACCOUNT}.r2.cloudflarestorage.com`);
        expect(storageOrigin("not-an-account")).toBeNull();
    });

    it("uploads with a signed PUT that refuses to overwrite", async () => {
        await uploadObject("loc/1/a b.webp", Buffer.from("img"), "image/webp");
        const req = sent();
        expect(req.method).toBe("PUT");
        expect(req.url).toBe(`https://${ACCOUNT}.r2.cloudflarestorage.com/annie-location-images/loc/1/a%20b.webp`);
        expect(req.headers.get("if-none-match")).toBe("*");
        expect(req.headers.get("content-type")).toBe("image/webp");
        expect(req.headers.get("cache-control")).toBe("max-age=31536000");
        expect(req.headers.get("authorization")).toMatch(/^AWS4-HMAC-SHA256 Credential=test-access-key\/\d{8}\/auto\/s3\/aws4_request/);
        // R2 refuses a PUT without Content-Length, so the bytes go to fetch as-is, never as a stream.
        const body = fetchMock.mock.calls[0][1]?.body;
        expect(body).toBeInstanceOf(Uint8Array);
        expect(new TextDecoder().decode(body as Uint8Array)).toBe("img");
    });

    it("reports a failed request with its status", async () => {
        fetchMock.mockResolvedValue(new Response("<Error>PreconditionFailed</Error>", { status: 412 }));
        await expect(uploadObject("a.webp", Buffer.from("x"), "image/webp")).rejects.toThrow(/PUT failed: 412/);
    });

    // Node's fetch reports every network failure as this TypeError; only the cause tells them apart.
    const fetchFailed = (code: string) =>
        new TypeError("fetch failed", { cause: Object.assign(new Error(code), { code }) });

    it("uploads the same bytes again after a connect timeout", async () => {
        fetchMock.mockRejectedValueOnce(fetchFailed("UND_ERR_CONNECT_TIMEOUT"));
        await uploadObject("a.webp", Buffer.from("img"), "image/webp");
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(sent(1).method).toBe("PUT");
        expect(await sent(1).text()).toBe("img");
    });

    it("fails with the connect timeout when storage stays unreachable", async () => {
        const error = fetchFailed("UND_ERR_CONNECT_TIMEOUT");
        fetchMock.mockRejectedValue(error);
        await expect(uploadObject("a.webp", Buffer.from("x"), "image/webp")).rejects.toBe(error);
        expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it("does not repeat an upload that may have reached storage", async () => {
        const error = fetchFailed("UND_ERR_SOCKET");
        fetchMock.mockRejectedValueOnce(error);
        await expect(uploadObject("a.webp", Buffer.from("x"), "image/webp")).rejects.toBe(error);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("presigns GET URLs locally, in the configured bucket, with the expiry capped at a week", async () => {
        env.R2_BUCKET = "other-bucket";
        const url = new URL(await createSignedUrl("loc/1/a.webp", 3600));
        expect(url.origin + url.pathname).toBe(`https://${ACCOUNT}.r2.cloudflarestorage.com/other-bucket/loc/1/a.webp`);
        expect(url.searchParams.get("X-Amz-Expires")).toBe("3600");
        expect(url.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);

        const long = new URL(await createSignedUrl("a.webp", 30 * 24 * 3600));
        expect(long.searchParams.get("X-Amz-Expires")).toBe(String(7 * 24 * 3600));
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("signs many paths at once, one entry per distinct path", async () => {
        const signed = await createSignedUrls(["a.webp", "b.webp", "a.webp"], 60);
        expect([...signed.keys()]).toEqual(["a.webp", "b.webp"]);
        expect(await createSignedUrls([], 60)).toEqual(new Map());
    });

    it("deletes each path", async () => {
        await removeObjects(["a.webp", "b.webp"]);
        expect(fetchMock.mock.calls.map((_, i) => `${sent(i).method} ${new URL(sent(i).url).pathname}`).sort()).toEqual([
            "DELETE /annie-location-images/a.webp",
            "DELETE /annie-location-images/b.webp",
        ]);
        fetchMock.mockClear();
        await removeObjects([]);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    const page = (keys: string[], more = "") =>
        new Response(`<ListBucketResult>${more}${keys.map((k) => `<Contents><Key>${k}</Key><Size>1</Size></Contents>`).join("")}</ListBucketResult>`);

    it("lists every page of the bucket", async () => {
        fetchMock
            .mockResolvedValueOnce(page(["p1/a.webp", "p1/b.webp"], "<IsTruncated>true</IsTruncated><NextContinuationToken>a+b/c=</NextContinuationToken>"))
            .mockResolvedValueOnce(page(["p2/c.webp"], "<IsTruncated>false</IsTruncated>"));
        expect(await listObjectPaths()).toEqual(["p1/a.webp", "p1/b.webp", "p2/c.webp"]);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        const [first, second] = [new URL(sent(0).url), new URL(sent(1).url)];
        expect(first.pathname).toBe("/annie-location-images");
        expect(first.searchParams.get("list-type")).toBe("2");
        expect(first.searchParams.has("continuation-token")).toBe(false);
        expect(second.searchParams.get("continuation-token")).toBe("a+b/c=");
    });

    it("refuses a partial list rather than passing it for the whole bucket", async () => {
        fetchMock.mockResolvedValueOnce(page(["p1/a.webp"], "<IsTruncated>true</IsTruncated>"));
        await expect(listObjectPaths()).rejects.toThrow(/truncated/);
    });
});
