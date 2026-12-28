import { afterEach, describe, expect, it, vi } from "vitest";
import { putObject, type GameObjectDoc, type PutResult } from "@/lib/game/object-client";
import { objectVersion } from "@/lib/game/object-version";
import { AUTOSAVE_MS, createSaveQueue, type SaveEvent, type SavePolicy } from "@/lib/game/save-queue";

type Doc = GameObjectDoc & { name: string };
const pub = (name: string): Doc => ({ id: "pub", name });

const POLICY: SavePolicy = { versioned: true, keepFailed: false, rateLimitRetries: 0 };
const ROOM: SavePolicy = { ...POLICY, rateLimitRetries: 3, skipOvertaken: true };
const LIMITED = { status: "rate-limited", retryAfterMs: 5000, reason: "slow down" } satisfies PutResult;

/** Lets every promise already settled run its reactions. */
const settle = () => new Promise((done) => setImmediate(done));

function setup(policy: SavePolicy) {
    const puts: { name: string; base: string | undefined; answer: (result: PutResult) => Promise<unknown> }[] = [];
    const events: SaveEvent[] = [];
    const stale: GameObjectDoc[] = [];
    const timers = new Map<number, { fn: () => void; ms: number }>();
    let nextTimer = 0;
    let running = 0;
    let mostRunning = 0;
    const queue = createSaveQueue<number>({
        policy,
        put: (_kind, object, base) =>
            new Promise((resolve) => {
                mostRunning = Math.max(mostRunning, ++running);
                const answer = (result: PutResult) => {
                    running--;
                    resolve(result);
                    return settle();
                };
                puts.push({ name: (object as Doc).name, base, answer });
            }),
        timer: {
            set: (fn, ms) => {
                timers.set(++nextTimer, { fn, ms });
                return nextTimer;
            },
            clear: (id) => void timers.delete(id),
        },
        onEvent: (event) => events.push(event),
        onStale: (_kind, stored) => stale.push(stored),
    });
    /** Runs the timers set for `ms`. */
    const pass = (ms: number) => {
        for (const [id, timer] of [...timers]) {
            if (timer.ms !== ms) continue;
            timers.delete(id);
            timer.fn();
        }
        return settle();
    };
    return { queue, puts, events, stale, pass, mostRunning: () => mostRunning };
}

describe("createSaveQueue", () => {
    it("sends an edit made during a save after it, from the version that save returned", async () => {
        const { queue, puts, events, pass, mostRunning } = setup(POLICY);
        queue.setBase("room", pub("loaded"));
        queue.edit("room", pub("first"));
        expect(puts).toHaveLength(0);
        await pass(AUTOSAVE_MS);
        queue.edit("room", pub("second"));
        await pass(AUTOSAVE_MS);
        expect(puts.map((p) => p.name)).toEqual(["first"]);
        await puts[0].answer({ status: "saved", object: pub("first, as stored") });
        await puts[1].answer({ status: "saved" });
        expect(puts.map(({ name, base }) => ({ name, base }))).toEqual([
            { name: "first", base: objectVersion("room", pub("loaded")) },
            { name: "second", base: objectVersion("room", pub("first, as stored")) },
        ]);
        expect(mostRunning()).toBe(1);
        expect(events.at(-1)).toEqual({ type: "saved", more: false });
    });

    it("shows the stored object and drops the edit when a save is stale, then saves from the stored version", async () => {
        const { queue, puts, stale, pass } = setup(POLICY);
        queue.setBase("room", pub("loaded"));
        queue.edit("room", pub("mine"));
        await pass(AUTOSAVE_MS);
        await puts[0].answer({ status: "stale", reason: "Changed", object: pub("theirs") });
        expect(stale).toEqual([pub("theirs")]);
        expect(await queue.flush()).toMatchObject({ pending: 0 });
        expect(puts).toHaveLength(1);

        queue.edit("room", pub("mine again"));
        await pass(AUTOSAVE_MS);
        expect(puts[1]).toMatchObject({ name: "mine again", base: objectVersion("room", pub("theirs")) });
    });

    it.each([
        { keepFailed: true, sent: ["mine", "mine"] },
        { keepFailed: false, sent: ["mine"] },
    ])("sends a failed edit again on the next flush only when it is kept ($keepFailed)", async ({ keepFailed, sent }) => {
        const { queue, puts, pass } = setup({ ...POLICY, keepFailed });
        queue.edit("room", pub("mine"));
        await pass(AUTOSAVE_MS);
        await puts[0].answer({ status: "failed", reason: "no" });
        void queue.flush();
        await settle();
        expect(puts.map((p) => p.name)).toEqual(sent);
    });

    it("resolves a flush once the save in progress and its own are done", async () => {
        const { queue, puts, pass } = setup(POLICY);
        queue.edit("room", pub("first"));
        await pass(AUTOSAVE_MS);
        queue.edit("room", pub("second"));
        const done = vi.fn();
        void queue.flush().then(done);
        await settle();
        await puts[0].answer({ status: "saved" });
        expect(done).not.toHaveBeenCalled();
        await puts[1].answer({ status: "saved" });
        expect(done).toHaveBeenCalledWith({ saved: true, pending: 0, error: null });
    });

    it("stops trying a rate-limited save again once a newer edit overtakes it", async () => {
        const { queue, puts, pass } = setup(ROOM);
        queue.edit("room", pub("first"));
        await pass(AUTOSAVE_MS);
        await puts[0].answer(LIMITED);
        queue.edit("room", pub("second"));
        await pass(LIMITED.retryAfterMs);
        expect(puts).toHaveLength(1);
        await pass(AUTOSAVE_MS);
        expect(puts.map((p) => p.name)).toEqual(["first", "second"]);
    });

    it("sends nothing more when cancelled with a newer edit waiting behind a rate-limited save", async () => {
        const { queue, puts, pass } = setup(ROOM);
        queue.edit("room", pub("first"));
        await pass(AUTOSAVE_MS);
        await puts[0].answer(LIMITED);
        queue.edit("room", pub("second"));
        queue.cancel();
        await pass(LIMITED.retryAfterMs);
        await pass(AUTOSAVE_MS);
        expect(puts).toHaveLength(1);
    });

    /** A play's flush of an edit whose own autosave is queued behind the save of an older one. */
    async function playBehindAutosave() {
        const harness = setup(ROOM);
        const { queue, puts, pass } = harness;
        queue.edit("room", pub("older"));
        await pass(AUTOSAVE_MS);
        const mine = pub("mine");
        queue.edit("room", mine);
        await pass(AUTOSAVE_MS);
        const done = queue.flush({ kind: "room", object: mine });
        await settle();
        await puts[0].answer({ status: "saved" });
        return { ...harness, done };
    }

    it.each([
        { outcome: "failed", answer: { status: "failed", reason: "unavailable" } satisfies PutResult },
        { outcome: "saved", answer: { status: "saved" } satisfies PutResult },
    ])("sends the edit a flush is given again after its queued autosave $outcome", async ({ answer }) => {
        const { puts, done } = await playBehindAutosave();
        await puts[1].answer(answer);
        expect(puts.map((p) => p.name)).toEqual(["older", "mine", "mine"]);
        await puts[2].answer({ status: "saved" });
        expect(await done).toEqual({ saved: true, pending: 0, error: null });
    });

    it("does not send the edit a flush is given once it was dropped as stale", async () => {
        const { puts, done } = await playBehindAutosave();
        await puts[1].answer({ status: "stale", reason: "Changed", object: pub("theirs") });
        expect(await done).toMatchObject({ saved: false, error: expect.stringContaining("Changed") });
        expect(puts).toHaveLength(2);
    });

    it.each([
        { since: "edited", change: (queue: ReturnType<typeof setup>["queue"]) => queue.edit("room", pub("newer")) },
        { since: "held", change: (queue: ReturnType<typeof setup>["queue"]) => queue.hold() },
    ])("does not send the edit a flush is given once the object was $since", async ({ change }) => {
        const { queue, puts, pass } = setup(ROOM);
        queue.edit("room", pub("older"));
        await pass(AUTOSAVE_MS);
        void queue.flush({ kind: "room", object: pub("mine") });
        await settle();
        change(queue);
        await puts[0].answer({ status: "saved" });
        expect(puts).toHaveLength(1);
    });

    it("drops the kept failed edit of a forgotten object", async () => {
        const { queue, puts, pass } = setup({ ...POLICY, keepFailed: true });
        queue.edit("room", pub("deleted later"));
        await pass(AUTOSAVE_MS);
        await puts[0].answer({ status: "failed", reason: "no" });
        queue.forget("room", "pub");
        expect(await queue.flush()).toMatchObject({ pending: 0 });
        expect(puts).toHaveLength(1);
    });

    it("says more is unsaved when an edit is held during a save", async () => {
        const { queue, puts, events, pass } = setup(ROOM);
        queue.edit("room", pub("first"));
        await pass(AUTOSAVE_MS);
        queue.hold();
        await puts[0].answer({ status: "saved" });
        expect(events.at(-1)).toEqual({ type: "saved", more: true });
    });

    it("does not send a rate-limited save again once an edit is held", async () => {
        const { queue, puts, pass } = setup(ROOM);
        queue.edit("room", pub("first"));
        await pass(AUTOSAVE_MS);
        await puts[0].answer(LIMITED);
        queue.hold();
        await pass(LIMITED.retryAfterMs);
        expect(puts).toHaveLength(1);
    });
});

describe("putObject", () => {
    afterEach(() => void vi.unstubAllGlobals());
    const answer = (status: number) => vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "no", object: pub("theirs") }, { status })));

    it("reads a 409 as stale only for a save that sent its version", async () => {
        answer(409);
        expect(await putObject("p1", "room", pub("mine"), { base: "abc" })).toEqual({ status: "stale", reason: "no", object: pub("theirs") });
        expect(await putObject("p1", "room", pub("mine"))).toEqual({ status: "failed", reason: "no" });
    });

    it("waits a second after a 429 that names no wait", async () => {
        answer(429);
        expect(await putObject("p1", "room", pub("mine"))).toEqual({ status: "rate-limited", retryAfterMs: 1000, reason: "no" });
    });
});
