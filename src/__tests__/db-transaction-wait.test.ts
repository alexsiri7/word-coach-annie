import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/db";

/** The pool's `max` in src/lib/db.ts. */
const POOL_SIZE = 5;
/** Longer than Prisma's own 2 s limit on starting a transaction. */
const HOLD_MS = 2_500;

describe("interactive transactions", () => {
    it("wait for a busy pool rather than failing at Prisma's default start limit (#1980)", async () => {
        let release = () => {};
        const released = new Promise<void>((resolve) => { release = resolve; });
        const holders: Promise<void>[] = [];
        const started = Array.from({ length: POOL_SIZE }, () => new Promise<void>((resolve) => {
            holders.push(prisma.$transaction(async () => {
                resolve();
                await released;
            }, { timeout: 10_000 }));
        }));
        await Promise.all(started);

        const waiting = prisma.$transaction(async () => "started");
        setTimeout(release, HOLD_MS);

        await expect(waiting).resolves.toBe("started");
        await Promise.all(holders);
    });
});
