/** The `error` string of a JSON error response, or `fallback` when the body carries none. */
export async function errorMessage(res: Response, fallback: string): Promise<string> {
    const body = await res.json().catch(() => null);
    return typeof body?.error === "string" ? body.error : fallback;
}
