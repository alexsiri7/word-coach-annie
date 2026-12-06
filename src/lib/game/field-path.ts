/**
 * A linter finding's field (`formatPath`'s `hotspots[door].interactions[0].effects[0].goTo`) read
 * back, so an editor can open the input it names (issue 1822).
 */

/** Where each step of a field path ends, a bracketed id kept whole even when it holds dots or brackets. */
function stepEnds(field: string): number[] {
    const ends: number[] = [];
    let depth = 0;
    for (let i = 0; i < field.length; i++) {
        const c = field[i];
        if (c === "[") {
            if (depth === 0 && i > 0) ends.push(i);
            depth++;
        } else if (c === "]" && depth > 0) {
            depth--;
        } else if (c === "." && depth === 0) {
            ends.push(i);
        }
    }
    if (field.length) ends.push(field.length);
    return [...new Set(ends)];
}

/** The field and each path above it, most precise first: `a[0].b`, `a[0]`, `a`. */
export function fieldPrefixes(field: string): string[] {
    return stepEnds(field)
        .map((end) => field.slice(0, end))
        .filter((p) => p !== "")
        .reverse();
}

/** The id or index in the field's first step when it is a member of `list`: `door` for `hotspots[door].name` and `hotspots`. */
export function fieldListId(field: string, list: string): string | null {
    if (!field.startsWith(`${list}[`)) return null;
    const end = stepEnds(field).find((e) => e > list.length);
    if (end === undefined) return null;
    const step = field.slice(list.length, end);
    return step.endsWith("]") ? step.slice(1, -1) : null;
}
