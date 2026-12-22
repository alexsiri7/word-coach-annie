import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { UserFacingError } from "@/lib/controllers/errors";

/** The fields of game objects that list what a moment requires (conditions) or gives (effects). */
const CONDITION_FIELDS = ["when", "requires", "opensWhen", "closesWhen"];
const RULE_FIELDS = new Set([...CONDITION_FIELDS, "effects"]);

/** A step into an object: a field, a place in a list, or the one of a list with an id. */
const stepSchema = z.union([z.string(), z.number().int().nonnegative(), z.strictObject({ id: z.string() })]);
const listSchema = z.array(z.record(z.string(), z.unknown()));

export const ruleEditSchema = z.strictObject({
    kind: z.string(),
    id: z.string(),
    path: z.array(stepSchema).min(1),
    /** The list as it was read; null when the object had none. */
    was: listSchema.nullable(),
    now: listSchema,
});
export type RuleEdit = z.infer<typeof ruleEditSchema>;

const own = (value: object, key: string | number): unknown => (Object.hasOwn(value, key) ? Reflect.get(value, key) : undefined);

/** A copy of `object` with the edit's list in place, refused when the list is no longer what it was. */
export function withRuleEdited(object: unknown, { path, was, now }: Pick<RuleEdit, "path" | "was" | "now">): unknown {
    const field = path.at(-1);
    if (typeof field !== "string" || !RULE_FIELDS.has(field)) throw new UserFacingError("path: must end at a list of conditions or effects");
    const copy: unknown = structuredClone(object);
    let at = copy;
    for (const step of path.slice(0, -1)) {
        const next = typeof at !== "object" || at === null ? undefined : typeof step === "object" ? (Array.isArray(at) ? at.find((v) => v?.id === step.id) : undefined) : own(at, step);
        if (next === undefined) throw new UserFacingError("This has changed in Annie since the game was loaded: reload the game and try again");
        at = next;
    }
    if (typeof at !== "object" || at === null) throw new UserFacingError("path: leads to no object");
    const held = own(at, field);
    // No conditions and an empty list of them say the same.
    if (!isDeepStrictEqual(held ?? [], was ?? [])) throw new UserFacingError("This has changed in Annie since the game was loaded: reload the game and try again");
    if (now.length === 0 && CONDITION_FIELDS.includes(field)) Reflect.deleteProperty(at, field);
    else Reflect.set(at, field, now);
    return copy;
}
