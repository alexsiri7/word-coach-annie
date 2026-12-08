#!/usr/bin/env npx tsx
// punland-validator-drift.ts — exports the live GAME project from Annie and validates it against
// Punland main's content validator, reporting drift without modifying scripts/punland-validator.lock.
//
// Usage:
//   ANNIE_EXPORT_TOKEN=<token> ANNIE_GAME_PROJECT_ID=<id> npx tsx scripts/punland-validator-drift.ts [--json-out <file>]
//
// Environment:
//   ANNIE_URL              Annie base URL (default: https://annie.interstellarai.net)
//   ANNIE_EXPORT_TOKEN     Personal API token with scope `game-export` (required)
//   ANNIE_GAME_PROJECT_ID  Live GAME project ID to export (required)
//   PUNLAND_REF            Punland branch, tag, or commit to validate against (default: main)
//   PUNLAND_LOCK           Path to Annie's pinned lockfile (default: scripts/punland-validator.lock)
//   PUNLAND_RAW_BASE       Override raw.githubusercontent.com (passed through to punland-validator.mjs)
//   PUNLAND_API_BASE       Override api.github.com (passed through to punland-validator.mjs)
//   GITHUB_TOKEN           Optional token for GitHub API rate limits (passed through)
//   DRIFT_REPORT_PATH      Optional path to write the JSON DriftReport (same as --json-out)
//   DRIFT_RETRY_MS         Base retry delay in ms for transient HTTP errors (default: 1000)
//
// Exit codes:
//   0  Live GAME export passed Punland <ref>'s validator (status: "ok")
//   1  Actionable drift detected (status: "drift" | "export-refused" | "validator-broken")
//   2  Transient/config/network error (status: "error")

import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export type DriftStatus = "ok" | "drift" | "export-refused" | "validator-broken" | "error";

export interface DriftReport {
    status: DriftStatus;
    annieUrl: string;
    projectId: string;
    punlandRef: string;
    pinnedCommit: string | null;
    pinnedSha256: string | null;
    mainCommit: string | null;
    mainSha256: string | null;
    pinBehind: boolean;
    issues: string[];
    summary: string;
}

interface ContentIssue {
    file: string;
    field?: string;
    message: string;
}

interface BundleFile {
    path: string;
    content: string;
}

interface ValidatorModules {
    MANIFEST_FILE: string;
    readManifest: (raw: unknown) => { issues: ContentIssue[] };
    readContent: (files: Record<string, unknown>) => { content: unknown; issues: ContentIssue[] };
}

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const VALIDATOR_SCRIPT = join(SCRIPT_DIR, "punland-validator.mjs");
const DEFAULT_ANNIE_URL = "https://annie.interstellarai.net";
const DEFAULT_LOCK = join(SCRIPT_DIR, "punland-validator.lock");

function describeIssue({ file, field, message }: ContentIssue): string {
    return `${file}${field ? ` ${field}` : ""}: ${message}`;
}

function parseJsonOut(argv: string[]): string | undefined {
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === "--json-out" && argv[i + 1]) return argv[i + 1];
        if (argv[i].startsWith("--json-out=")) return argv[i].slice("--json-out=".length);
    }
    return process.env.DRIFT_REPORT_PATH || undefined;
}

async function readPinnedLock(lockPath: string): Promise<{ commit: string | null; sha256: string | null }> {
    try {
        const raw = JSON.parse(await readFile(lockPath, "utf8")) as { commit?: unknown; sha256?: unknown };
        return {
            commit: typeof raw.commit === "string" ? raw.commit : null,
            sha256: typeof raw.sha256 === "string" ? raw.sha256 : null,
        };
    } catch {
        return { commit: null, sha256: null };
    }
}

type ExportFetchResult =
    | { kind: "ok"; files: BundleFile[] }
    | { kind: "refused"; reasons: string[] }
    | { kind: "error"; message: string };

async function fetchLiveExport(annieUrl: string, projectId: string, token: string, retryMs: number): Promise<ExportFetchResult> {
    const base = annieUrl.replace(/\/+$/, "");
    const url = `${base}/api/projects/${encodeURIComponent(projectId)}/game/export`;

    for (let attempt = 1; attempt <= 3; attempt++) {
        let response: Response;
        try {
            response = await fetch(url, {
                headers: {
                    Authorization: `Bearer ${token}`,
                    Accept: "application/json",
                },
                signal: AbortSignal.timeout(30_000),
            });
        } catch (error) {
            const detail = error instanceof Error ? (error.cause as { code?: string } | undefined)?.code ?? error.message : String(error);
            if (attempt < 3) {
                await new Promise((resolve) => setTimeout(resolve, retryMs * attempt));
                continue;
            }
            return { kind: "error", message: `Failed to reach ${url}: ${detail}` };
        }

        if (response.status === 400) {
            const text = await response.text();
            try {
                const parsed = JSON.parse(text) as { error?: unknown };
                if (typeof parsed.error === "string" && parsed.error.trim()) {
                    const lines = parsed.error.split("\n").map((l) => l.trim()).filter(Boolean);
                    return { kind: "refused", reasons: lines };
                }
            } catch {
                // fall through with raw text
            }
            return { kind: "refused", reasons: [text.trim() || "HTTP 400 (export refused)"] };
        }

        if (response.status >= 500 && attempt < 3) {
            await new Promise((resolve) => setTimeout(resolve, retryMs * attempt));
            continue;
        }

        if (!response.ok) {
            return { kind: "error", message: `Live export request to ${url} failed with HTTP ${response.status}` };
        }

        let body: unknown;
        try {
            body = await response.json();
        } catch {
            return { kind: "error", message: `Live export from ${url} returned invalid JSON` };
        }

        const files = (body as { files?: unknown })?.files;
        if (!Array.isArray(files) || !files.every((f) => f && typeof f === "object" && typeof f.path === "string" && typeof f.content === "string")) {
            return { kind: "error", message: `Live export from ${url} did not return a { files: [{ path, content }] } bundle` };
        }
        return { kind: "ok", files: files as BundleFile[] };
    }

    return { kind: "error", message: `Failed to fetch live export from ${url}` };
}

type ValidatorFetchResult =
    | { kind: "ok"; commit: string; sha256: string; validatorDir: string }
    | { kind: "broken"; message: string }
    | { kind: "error"; message: string };

async function fetchMainValidator(workDir: string, punlandRef: string): Promise<ValidatorFetchResult> {
    const validatorDir = join(workDir, "punland");
    const tempLock = join(workDir, "main.lock");
    const childEnv: NodeJS.ProcessEnv = { ...process.env, PUNLAND_OUT: validatorDir, PUNLAND_LOCK: tempLock };
    delete childEnv.PUNLAND_SRC;

    const result = spawnSync(process.execPath, [VALIDATOR_SCRIPT, "--bump", punlandRef], {
        env: childEnv,
        encoding: "utf8",
    });

    if (result.status !== 0) {
        const stderr = (result.stderr || "").trim();
        if (stderr.includes("can't be used from")) {
            return { kind: "broken", message: stderr };
        }
        return {
            kind: "error",
            message: stderr || `punland-validator.mjs exited with status ${result.status}`,
        };
    }

    const lock = JSON.parse(await readFile(tempLock, "utf8")) as { commit: string; sha256: string };
    return { kind: "ok", commit: lock.commit, sha256: lock.sha256, validatorDir };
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

async function writeReport(path: string | undefined, report: DriftReport): Promise<void> {
    if (!path) return;
    await writeFile(path, `${JSON.stringify(report, null, 2)}\n`, "utf8");
}

async function main(): Promise<void> {
    const jsonOut = parseJsonOut(process.argv.slice(2));
    const annieUrl = (process.env.ANNIE_URL || DEFAULT_ANNIE_URL).replace(/\/+$/, "");
    const token = process.env.ANNIE_EXPORT_TOKEN || "";
    const projectId = process.env.ANNIE_GAME_PROJECT_ID || "";
    const punlandRef = process.env.PUNLAND_REF || "main";
    const lockPath = process.env.PUNLAND_LOCK || DEFAULT_LOCK;
    const retryMs = Number(process.env.DRIFT_RETRY_MS ?? "1000");

    const pinned = await readPinnedLock(lockPath);
    const baseReport = {
        annieUrl,
        projectId,
        punlandRef,
        pinnedCommit: pinned.commit,
        pinnedSha256: pinned.sha256,
        mainCommit: null as string | null,
        mainSha256: null as string | null,
        pinBehind: false,
    };

    if (!token || !projectId) {
        const report: DriftReport = {
            ...baseReport,
            status: "error",
            issues: ["ANNIE_EXPORT_TOKEN and ANNIE_GAME_PROJECT_ID must both be set"],
            summary: "Missing required configuration: ANNIE_EXPORT_TOKEN and ANNIE_GAME_PROJECT_ID",
        };
        await writeReport(jsonOut, report);
        console.error(`punland-validator-drift: ${report.summary}`);
        process.exit(2);
    }

    const workDir = await mkdtemp(join(tmpdir(), "punland-drift-"));
    try {
        const fetched = await fetchMainValidator(workDir, punlandRef);
        if (fetched.kind === "broken") {
            const report: DriftReport = {
                ...baseReport,
                status: "validator-broken",
                issues: fetched.message.split("\n").filter(Boolean),
                summary: `Punland ${punlandRef}'s validator cannot be loaded by Annie`,
            };
            await writeReport(jsonOut, report);
            console.error(`punland-validator-drift: ${report.summary}\n${fetched.message}`);
            process.exit(1);
        }
        if (fetched.kind === "error") {
            const report: DriftReport = {
                ...baseReport,
                status: "error",
                issues: [fetched.message],
                summary: `Could not fetch Punland ${punlandRef}'s validator: ${fetched.message}`,
            };
            await writeReport(jsonOut, report);
            console.error(`punland-validator-drift: ${report.summary}`);
            process.exit(2);
        }

        const withMain = {
            ...baseReport,
            mainCommit: fetched.commit,
            mainSha256: fetched.sha256,
            pinBehind: pinned.sha256 !== null && fetched.sha256 !== pinned.sha256,
        };

        const loaded = await loadValidator(fetched.validatorDir);
        if ("broken" in loaded) {
            const report: DriftReport = {
                ...withMain,
                status: "validator-broken",
                issues: [loaded.broken],
                summary: `Punland ${punlandRef} (${fetched.commit.slice(0, 7)}) validator module contract broke`,
            };
            await writeReport(jsonOut, report);
            console.error(`punland-validator-drift: ${report.summary}\n  ${loaded.broken}`);
            process.exit(1);
        }

        const exported = await fetchLiveExport(annieUrl, projectId, token, Number.isFinite(retryMs) ? retryMs : 1000);
        if (exported.kind === "refused") {
            const report: DriftReport = {
                ...withMain,
                status: "export-refused",
                issues: exported.reasons,
                summary: `Live GAME project export was refused by Annie (${exported.reasons.length} line(s))`,
            };
            await writeReport(jsonOut, report);
            console.error(`punland-validator-drift: ${report.summary}\n${exported.reasons.map((r) => `  ${r}`).join("\n")}`);
            process.exit(1);
        }
        if (exported.kind === "error") {
            const report: DriftReport = {
                ...withMain,
                status: "error",
                issues: [exported.message],
                summary: exported.message,
            };
            await writeReport(jsonOut, report);
            console.error(`punland-validator-drift: ${report.summary}`);
            process.exit(2);
        }

        const issues = validateBundle(exported.files, loaded);
        if (issues.length > 0) {
            const report: DriftReport = {
                ...withMain,
                status: "drift",
                issues,
                summary: `Punland ${punlandRef} (${fetched.commit.slice(0, 7)}) refused the live GAME export with ${issues.length} issue(s)`,
            };
            await writeReport(jsonOut, report);
            console.error(`punland-validator-drift: ${report.summary}\n${issues.map((i) => `  ${i}`).join("\n")}`);
            process.exit(1);
        }

        const report: DriftReport = {
            ...withMain,
            status: "ok",
            issues: [],
            summary: `Live GAME export (${exported.files.length} files) passed Punland ${punlandRef} (${fetched.commit.slice(0, 7)})`,
        };
        await writeReport(jsonOut, report);
        console.log(`punland-validator-drift: ${report.summary}`);
        if (report.pinBehind) {
            console.log(
                `punland-validator-drift: note — scripts/punland-validator.lock pins ${pinned.commit?.slice(0, 7) ?? "unknown"}, while ${punlandRef} is at ${fetched.commit.slice(0, 7)} (live export still passes)`,
            );
        }
    } finally {
        await rm(workDir, { recursive: true, force: true });
    }
}

main().catch((error) => {
    console.error(`punland-validator-drift: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
});
