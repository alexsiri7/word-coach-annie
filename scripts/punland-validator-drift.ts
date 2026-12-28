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
//   DRIFT_UNSANDBOXED      Set to 1 to run Punland's validator without Docker. It can then read this
//                          process's tokens and change your files: only for tests and a ref you trust
//
// Needs Docker on a Linux host, because the container uses this checkout's node_modules. Punland's
// validator at PUNLAND_REF is unreviewed code, so only punland-validate-bundle.ts loads it, in a
// container with no network, no environment and read-only mounts. This process holds the tokens and
// must never import it.
//
// Exit codes:
//   0  Live GAME export passed Punland <ref>'s validator (status: "ok")
//   1  Actionable drift detected (status: "drift" | "export-refused" | "validator-broken")
//   2  Transient/config/network error (status: "error")

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { BundleFile, BundleResult } from "./punland-validate-bundle";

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

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const VALIDATOR_SCRIPT = join(SCRIPT_DIR, "punland-validator.mjs");
const BUNDLE_SCRIPT = join(SCRIPT_DIR, "punland-validate-bundle.ts");
const REPO_DIR = join(SCRIPT_DIR, "..");
const TSX_CLI = "node_modules/tsx/dist/cli.mjs";
const DEFAULT_ANNIE_URL = "https://annie.interstellarai.net";
const DEFAULT_LOCK = join(SCRIPT_DIR, "punland-validator.lock");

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
    delete childEnv.ANNIE_EXPORT_TOKEN;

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

/** The node image Annie's own Dockerfile pins, so Dependabot bumps the sandbox with it. */
function sandboxImage(): string {
    const image = /^FROM (node:\S+@sha256:[0-9a-f]{64})/m.exec(readFileSync(join(REPO_DIR, "Dockerfile"), "utf8"))?.[1];
    if (!image) throw new Error("Dockerfile has no digest-pinned node image to run Punland's validator in");
    return image;
}

function sandboxArgs(validatorDir: string): string[] {
    const readOnlyMount = (src: string, dst: string) => ["--mount", `type=bind,src=${src},dst=${dst},readonly`];
    return [
        ...["run", "--rm", "-i", "--network", "none", "--read-only", "--tmpfs", "/tmp"],
        ...["--user", "65534:65534", "--cap-drop", "ALL", "--security-opt", "no-new-privileges"],
        ...readOnlyMount(join(REPO_DIR, "node_modules"), "/app/node_modules"),
        ...readOnlyMount(BUNDLE_SCRIPT, "/app/punland-validate-bundle.ts"),
        ...readOnlyMount(validatorDir, "/validator"),
        ...["-w", "/app", sandboxImage()],
        ...["timeout", "-s", "KILL", "120", "node", TSX_CLI, "punland-validate-bundle.ts", "/validator"],
    ];
}

function parseBundleResult(stdout: string): BundleResult | null {
    try {
        const raw = JSON.parse(stdout.trimEnd().split("\n").pop() ?? "") as { issues?: unknown; broken?: unknown } | null;
        if (typeof raw?.broken === "string") return { broken: raw.broken };
        if (Array.isArray(raw?.issues) && raw.issues.every((issue): issue is string => typeof issue === "string")) {
            return { issues: raw.issues };
        }
    } catch {
        // not a result
    }
    return null;
}

/** Runs the validator over files, or only loads it when files is null. `failure` lines say why it could not run. */
function runValidator(validatorDir: string, files: BundleFile[] | null): BundleResult | { failure: string[] } {
    const options = { input: JSON.stringify(files), encoding: "utf8", maxBuffer: 10 * 1024 * 1024 } as const;
    const child =
        process.env.DRIFT_UNSANDBOXED === "1"
            ? spawnSync(process.execPath, [join(REPO_DIR, TSX_CLI), BUNDLE_SCRIPT, validatorDir], { ...options, env: {} as NodeJS.ProcessEnv })
            : spawnSync("docker", sandboxArgs(validatorDir), options);

    const stderrTail = (child.stderr ?? "").trim().split("\n").slice(-20).filter(Boolean);
    if (child.error) return { failure: [child.error.message, ...stderrTail] };
    if (child.status !== 0) return { failure: [`exited with status ${child.status}`, ...stderrTail] };
    return parseBundleResult(child.stdout) ?? { failure: ["printed no result", ...stderrTail] };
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

        const exported = await fetchLiveExport(annieUrl, projectId, token, Number.isFinite(retryMs) ? retryMs : 1000);
        const result = runValidator(fetched.validatorDir, exported.kind === "ok" ? exported.files : null);
        if ("broken" in result) {
            const report: DriftReport = {
                ...withMain,
                status: "validator-broken",
                issues: [result.broken],
                summary: `Punland ${punlandRef} (${fetched.commit.slice(0, 7)}) validator module contract broke`,
            };
            await writeReport(jsonOut, report);
            console.error(`punland-validator-drift: ${report.summary}\n  ${result.broken}`);
            process.exit(1);
        }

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

        if ("failure" in result) {
            const report: DriftReport = {
                ...withMain,
                status: "error",
                issues: result.failure,
                summary: `Could not run Punland ${punlandRef} (${fetched.commit.slice(0, 7)})'s validator in its sandbox`,
            };
            await writeReport(jsonOut, report);
            console.error(`punland-validator-drift: ${report.summary}\n${result.failure.map((l) => `  ${l}`).join("\n")}`);
            process.exit(2);
        }

        const { issues } = result;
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
