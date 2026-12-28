// punland-validate-bundle.ts — runs a Punland content validator over a GAME export bundle.
//
// punland-validator-drift.ts starts this in a locked-down container, because it executes whatever
// Punland's branch holds, unreviewed. Never give this process a secret, a network or a writable
// mount, and never import it (other than its types) into a process that has one.
//
// Usage: punland-validate-bundle.ts <validatorDir> < bundle.json
//
// stdin is the bundle's files as JSON, or `null` to only check that the validator loads. The last
// line of stdout is a BundleResult as JSON; the validator's own output may come before it.

import { join } from "node:path";
import { text } from "node:stream/consumers";
import { pathToFileURL } from "node:url";

export interface BundleFile {
    path: string;
    content: string;
}

export type BundleResult = { issues: string[] } | { broken: string };

interface ContentIssue {
    file: string;
    field?: string;
    message: string;
}

interface ValidatorModules {
    MANIFEST_FILE: string;
    readManifest: (raw: unknown) => { issues: ContentIssue[] };
    readContent: (files: Record<string, unknown>) => { content: unknown; issues: ContentIssue[] };
}

function describeIssue({ file, field, message }: ContentIssue): string {
    return `${file}${field ? ` ${field}` : ""}: ${message}`;
}

async function loadValidator(validatorDir: string): Promise<ValidatorModules | { broken: string }> {
    try {
        const manifestMod = (await import(pathToFileURL(join(validatorDir, "content", "manifest.ts")).href)) as Partial<ValidatorModules>;
        const validateMod = (await import(pathToFileURL(join(validatorDir, "content", "validate.ts")).href)) as Partial<ValidatorModules>;
        if (
            typeof manifestMod.MANIFEST_FILE !== "string" ||
            typeof manifestMod.readManifest !== "function" ||
            typeof validateMod.readContent !== "function"
        ) {
            return {
                broken: "Punland validator no longer exports MANIFEST_FILE, readManifest, and readContent",
            };
        }
        return {
            MANIFEST_FILE: manifestMod.MANIFEST_FILE,
            readManifest: manifestMod.readManifest,
            readContent: validateMod.readContent,
        };
    } catch (error) {
        return {
            broken: `Failed to load Punland validator: ${error instanceof Error ? error.message : String(error)}`,
        };
    }
}

function validateBundle(files: BundleFile[], validator: ValidatorModules): string[] {
    const parsed: Record<string, unknown> = {};
    const parseIssues: string[] = [];
    for (const file of files) {
        try {
            parsed[file.path] = JSON.parse(file.content);
        } catch (error) {
            parseIssues.push(`${file.path}: invalid JSON (${error instanceof Error ? error.message : String(error)})`);
        }
    }
    if (parseIssues.length > 0) return parseIssues;

    const { issues: manifestIssues } = validator.readManifest(parsed[validator.MANIFEST_FILE]);
    const content = validator.readContent(parsed);
    const unread: ContentIssue[] =
        content.content === null && content.issues.length === 0
            ? [{ file: "", field: "", message: "the game cannot read the content" }]
            : [];
    return [...manifestIssues, ...content.issues, ...unread].map(describeIssue);
}

async function run(validatorDir: string, files: BundleFile[] | null): Promise<BundleResult> {
    const validator = await loadValidator(validatorDir);
    if ("broken" in validator) return validator;
    return { issues: files ? validateBundle(files, validator) : [] };
}

async function main(): Promise<void> {
    const files = JSON.parse(await text(process.stdin)) as BundleFile[] | null;
    const result = await run(process.argv[2], files);
    process.stdout.write(`\n${JSON.stringify(result)}\n`);
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
