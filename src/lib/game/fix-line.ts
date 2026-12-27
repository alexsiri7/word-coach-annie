// Fixes the dev site sends for what the game says: a line by its words, or a written-chat stage.

/** The fields of game objects that hold a line someone says or the game shows (a cutscene's line, a look, a refusal). */
const LINE_FIELDS = new Set(["say", "line", "text", "sing", "caption", "snap", "noUse", "done", "refer", "canned", "announce", "right", "wrong", "onWrong", "missing", "needMore", "stay", "reply", "opening", "reminisce", "endLine", "ask"]);

/** Whether `key` of `holder` is a line: a line field, or the question of a `prompt` effect (which has `options`; a model's art prompt has none). */
const isLineField = (key: string, holder: object) => LINE_FIELDS.has(key) || (key === "prompt" && "options" in holder);

/** A copy of `value` with every line field that says `from` saying `to`, and whether there was one. */
export function withLineFixed(value: unknown, from: string, to: string): { value: unknown; found: boolean } {
    let found = false;
    const walk = (v: unknown, isLine = false): unknown => {
        if (typeof v === "string") {
            if (isLine && v.trim() === from) {
                found = true;
                return to;
            }
            return v;
        }
        if (Array.isArray(v)) return v.map((item) => walk(item, isLine));
        if (typeof v === "object" && v !== null) return Object.fromEntries(Object.entries(v).map(([k, item]) => [k, walk(item, isLineField(k, v))]));
        return v;
    };
    const fixed = walk(value);
    return { value: fixed, found };
}

/** `chats` with `stage` in place of the one with its id, or added after the others. */
export function withChatStage(chats: readonly { id: string }[], stage: { id: string }): { id: string }[] {
    const at = chats.findIndex((s) => s.id === stage.id);
    return at >= 0 ? chats.with(at, stage) : [...chats, stage];
}
