import { formatPath, type GameObjectEntry, type GameObjectKind, type Path } from "@/schemas/game-objects";

export interface ObjectRef {
    kind: GameObjectKind;
    id: string;
}

export interface Finding {
    severity: "error" | "warning";
    message: string;
    object: ObjectRef;
    /** A path in the object, e.g. `hotspots[door].interactions[0].effects[0].goTo`. */
    field: string;
    related?: { object: ObjectRef; field: string }[];
}

export interface LintResult {
    errors: Finding[];
    warnings: Finding[];
}

export const refOf = (entry: GameObjectEntry): ObjectRef => ({ kind: entry.kind, id: entry.object.id });

/** Where rules put what they find: `error` and `warn` about a field of an object, `add` about an object the game lacks. */
export interface Report {
    error(entry: GameObjectEntry, path: Path, message: string, related?: Finding["related"]): void;
    warn(entry: GameObjectEntry, path: Path, message: string): void;
    add(finding: Finding): void;
}

/** An empty report, and the lists it fills. */
export function createReport(): { report: Report; errors: Finding[]; warnings: Finding[] } {
    const errors: Finding[] = [];
    const warnings: Finding[] = [];
    const add = (finding: Finding) => {
        (finding.severity === "warning" ? warnings : errors).push(finding);
    };
    return {
        errors,
        warnings,
        report: {
            add,
            error: (entry, path, message, related) =>
                add({ severity: "error", message, object: refOf(entry), field: formatPath(path, entry.object), ...(related && { related }) }),
            warn: (entry, path, message) => add({ severity: "warning", message, object: refOf(entry), field: formatPath(path, entry.object) }),
        },
    };
}

/**
 * Adds what Punland refuses on load, and its warnings, to what the rules found. One the linter
 * already reports, at that field or under it, is said once, in the linter's words.
 */
export function mergeEngineFindings({ errors, warnings }: LintResult, engine: Finding[]): void {
    const reported = (list: Finding[], f: Finding) =>
        list.some((e) => e.object.kind === f.object.kind && e.object.id === f.object.id && f.field !== "" && (e.field === f.field || (/^[.[]/.test(e.field.slice(f.field.length)) && e.field.startsWith(f.field))));
    for (const f of engine) {
        const target = f.severity === "warning" ? warnings : errors;
        if (!reported(target, f)) target.push(f);
    }
}

export const sortFindings = (list: Finding[]) =>
    list.sort((a, b) => `${a.object.kind}/${a.object.id}/${a.field}/${a.message}`.localeCompare(`${b.object.kind}/${b.object.id}/${b.field}/${b.message}`));
