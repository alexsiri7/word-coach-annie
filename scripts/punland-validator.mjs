#!/usr/bin/env node
// punland-validator.mjs — fetches Punland's content validator into src/lib/game/punland/.
//
// Annie runs the game engine's own content validator (alexsiri7/punland
// frontend/src/content/validate.ts and manifest.ts) over every game it lints and exports, so an
// export Annie allows is never refused by the game (openspec/specs/game-export). Those files are
// not kept in this repo: this script downloads them, with every file the validator imports, before
// anything compiles. src/lib/game/punland/ is git- and docker-ignored.
//
// It fetches the Punland commit pinned in scripts/punland-validator.lock and checks the files
// against the sha256 recorded there, so every build, test and deploy runs the same, reviewed
// validator. A new Punland validator reaches Annie only through a feature pull request that bumps
// the lock: `npm run punland:bump` (Punland main), or `npm run punland:bump -- <commit>`. A
// nightly workflow (.github/workflows/punland-validator-drift.yml) validates the live GAME project
// export against Punland main's validator and alerts on drift.
//
// It runs from npm's prebuild, predev*, pretypecheck and prelint hooks and from vitest's global
// setup (src/__tests__/globalSetup.ts). A copy already there that matches the lock is kept as it
// is, with no network.
//
// Test-only fixtures (alexsiri7/punland frontend/tests/unit/fixtures/content.ts) are NEVER fetched
// by default, build, dev, typecheck, or `--bump`, so production and pin bumps do not depend on a
// Punland test file. Pass `--with-fixtures` (used only by the test setup) to also fetch them into
// src/__tests__/punland-fixtures/, verified separately against `fixturesSha256` when present in
// scripts/punland-validator.lock.
//
// Pass `--with-prompt` to also fetch the prompt preview's TypeScript closure (`content/validate.ts`,
// `domain/prompt.ts`, `domain/save.ts`, `rules/index.ts`) into `src/lib/game/punland-prompt/` and
// the Python modules listed in `PROMPT_BACKEND_MODULES` under `backend/src/punland_api/` into
// `public/punland-prompt/backend.json`, verified together against `promptSha256` in the lock. With
// `--with-prompt`, it also copies the Pyodide runtime from `node_modules/pyodide` and downloads the
// required `pydantic` wheels from `cdn.jsdelivr.net` (including when `PUNLAND_SRC` is set) into
// `public/punland-prompt/`, checked against the sha256 digests in `node_modules/pyodide/pyodide-lock.json`
// (not `promptSha256`).
//
// Usage:
//   node scripts/punland-validator.mjs                      fetch the pinned validator into src/lib/game/punland
//   npm run punland:fetch                                   the same
//   node scripts/punland-validator.mjs --with-fixtures      also fetch test fixtures into src/__tests__/punland-fixtures
//   node scripts/punland-validator.mjs --with-prompt        also fetch prompt preview engine + Pyodide assets
//   npm run punland:bump [-- <ref>]                         pin Punland's <ref> (default main; a branch,
//                                                           tag or commit), fetch validator + prompt files, and
//                                                           rewrite scripts/punland-validator.lock with promptSha256
//   node scripts/punland-validator.mjs --bump --with-prompt [ref]    the same
//   node scripts/punland-validator.mjs --bump --with-fixtures [ref]  also pin fixturesSha256 in the lock
//   node scripts/punland-validator.mjs --bump [ref]         pin only validator sha256 (omits promptSha256, so
//                                                           builds/tests reject it unless --with-prompt is also
//                                                           passed or a temporary PUNLAND_LOCK is used)
//
// GitHub's brief errors (HTTP 503) are waited out: each file is tried for about a minute. When GitHub
// still can't be reached it fails, naming the URL, unless a copy is already there and CI is not set:
// then it tries for only a few seconds, keeps that copy and warns that it may not be the pinned one
// (offline local dev). Likewise, when `cdn.jsdelivr.net` can't be reached for a wheel, it fails
// naming the wheel URL unless a copy of that wheel is already in `public/punland-prompt/` outside CI
// (kept with a warning); a wheel sha256 mismatch always fails and writes no public files.
// CI and Docker builds always start without a copy.
//
// PUNLAND_SRC=/path/to/punland/frontend/src reads a local checkout instead of GitHub (backend at
// <src>/../../backend); the lock is not checked then. PUNLAND_RAW_BASE replaces
// https://raw.githubusercontent.com, PUNLAND_API_BASE https://api.github.com, PUNLAND_LOCK the lock
// file, PUNLAND_OUT the validator target folder, PUNLAND_FIXTURES_OUT the test-fixtures target
// folder, PUNLAND_PROMPT_OUT the prompt TS target folder, PUNLAND_PROMPT_PUBLIC_OUT the prompt
// public folder, PUNLAND_PYODIDE_DIR the pyodide package folder, and PUNLAND_PYODIDE_CDN the
// Pyodide wheel base URL (all for tests).
//
// The copy holds the import closure of the entry points, found by following their relative
// imports. An import of a package, or of anything outside the allowed folders, fails: the
// validator and engine code Annie runs must stay pure TypeScript, with no DOM, three.js or app code.

import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, posix, relative } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = "alexsiri7/punland";
const SOURCE_DIR = "frontend/src";
const ENTRY_POINTS = ["content/validate.ts", "content/manifest.ts"];
const ALLOWED_DIRS = ["content/", "domain/"];
const PROMPT_ENTRY_POINTS = ["content/validate.ts", "domain/prompt.ts", "domain/save.ts", "rules/index.ts"];
const PROMPT_ALLOWED_DIRS = ["content/", "domain/", "rules/"];
const PROMPT_BACKEND_DIR = "backend/src/punland_api";
const PROMPT_BACKEND_MODULES = ["config", "limits", "facts", "eligibility", "characters", "model", "conversation", "bundles", "annie"];
const PROMPT_SCRIPTS = ["worker.mjs", "renderer.mjs", "driver.py"];
const PYODIDE_ASSETS = ["pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"];
/**
 * Punland's content test fixture, fetched ONLY when `--with-fixtures` is passed (test path,
 * #1868). Written to its own directory with a `.raw` suffix so `tsc`, ESLint and Next.js never
 * compile its Punland-relative test imports directly.
 */
const FIXTURES = [{ repoPath: "frontend/tests/unit/fixtures/content.ts", outPath: "content.ts.raw" }];
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const TARGET = process.env.PUNLAND_OUT || join(SCRIPT_DIR, "..", "src", "lib", "game", "punland");
const FIXTURES_TARGET = process.env.PUNLAND_FIXTURES_OUT || join(SCRIPT_DIR, "..", "src", "__tests__", "punland-fixtures");
const PROMPT_TARGET = process.env.PUNLAND_PROMPT_OUT || join(SCRIPT_DIR, "..", "src", "lib", "game", "punland-prompt");
const PROMPT_PUBLIC_TARGET = process.env.PUNLAND_PROMPT_PUBLIC_OUT || join(SCRIPT_DIR, "..", "public", "punland-prompt");
const PROMPT_SCRIPTS_DIR = process.env.PUNLAND_PROMPT_SCRIPTS_DIR || join(SCRIPT_DIR, "punland-prompt");
const PYODIDE_DIR = process.env.PUNLAND_PYODIDE_DIR || join(SCRIPT_DIR, "..", "node_modules", "pyodide");
const PYODIDE_CDN = (process.env.PUNLAND_PYODIDE_CDN || "https://cdn.jsdelivr.net/pyodide").replace(/\/+$/, "");
const RAW_BASE = process.env.PUNLAND_RAW_BASE || "https://raw.githubusercontent.com";
const API_BASE = process.env.PUNLAND_API_BASE || "https://api.github.com";
const LOCK = process.env.PUNLAND_LOCK || join(SCRIPT_DIR, "punland-validator.lock");
/** With doubling waits: 63 s in all, and 3 s when there is a copy to fall back on. */
const ATTEMPTS = 7;
const ATTEMPTS_WITH_COPY = 3;
const COMMIT = /^[0-9a-f]{40}$/;
const SHA256 = /^[0-9a-f]{64}$/;

const local = process.env.PUNLAND_SRC;

/** GitHub could not be reached, as opposed to a file that is not there. */
class Unreachable extends Error {}

const cache = new Map();
let maxAttempts = ATTEMPTS;

/** A file of Punland at `commit` by its path in the repo, or null when there is none. */
function fetchRepoFile(commit, repoPath) {
    if (!cache.has(repoPath)) cache.set(repoPath, load(commit, repoPath));
    return cache.get(repoPath);
}

/** A file of Punland's frontend/src at `commit` by its path there, or null when there is none. */
function fetchSource(commit, path) {
    return fetchRepoFile(commit, `${SOURCE_DIR}/${path}`);
}

async function load(commit, repoPath) {
    if (local) {
        let localPath;
        if (repoPath.startsWith(`${SOURCE_DIR}/`)) localPath = join(local, repoPath.slice(SOURCE_DIR.length + 1));
        else if (repoPath.startsWith("frontend/")) localPath = join(local, "..", repoPath.slice("frontend/".length));
        else localPath = join(local, "..", "..", repoPath);
        try {
            return await readFile(localPath, "utf8");
        } catch (error) {
            if (error.code === "ENOENT") return null;
            throw error;
        }
    }
    const url = `${RAW_BASE}/${REPO}/${commit}/${repoPath}`;
    return retrying(url, async () => {
        const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
        if (response.status === 404) return null;
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return await response.text();
    });
}

async function fetchBinary(url) {
    return retrying(url, async () => {
        const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return Buffer.from(await response.arrayBuffer());
    });
}

/** run(), tried up to maxAttempts times; an Unreachable naming url if it never succeeds. */
async function retrying(url, run) {
    for (let attempt = 1; ; attempt++) {
        try {
            return await run();
        } catch (error) {
            const failure = `${url}: ${error.cause?.code ?? error.message}`;
            if (attempt >= maxAttempts) throw new Unreachable(failure);
            const wait = 1000 * 2 ** (attempt - 1);
            console.log(`punland-validator: ${failure}; trying again in ${wait / 1000} s`);
            await new Promise((resolve) => setTimeout(resolve, wait));
        }
    }
}

const IMPORT = /(?:^|[\s;])(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|(?:^|[\s;])import\s*\(?\s*['"]([^'"]+)['"]/g;

/** The specifiers a module imports or re-exports from. */
function importsOf(source) {
    return [...source.matchAll(IMPORT)].map((m) => m[1] ?? m[2]);
}

/** Punland's files at `commit` in the import closure of `entryPoints`, by path under frontend/src. */
async function closure(commit, entryPoints = ENTRY_POINTS, allowedDirs = ALLOWED_DIRS) {
    const files = new Map();
    const problems = [];
    const queue = [...entryPoints];
    while (queue.length > 0) {
        const path = queue.shift();
        if (files.has(path)) continue;
        const source = await fetchSource(commit, path);
        if (source === null) {
            problems.push(`${path}: is not in ${commit ? `${REPO} ${commit}` : local} ${SOURCE_DIR}`);
            continue;
        }
        files.set(path, source);
        if (source.includes("import.meta")) problems.push(`${path}: uses import.meta, which only Punland's bundler provides`);
        for (const specifier of importsOf(source)) {
            if (!specifier.startsWith(".")) {
                problems.push(`${path}: imports "${specifier}", a package; the validator Annie runs must import only ${allowedDirs.join(" and ")} files`);
                continue;
            }
            const base = posix.normalize(posix.join(posix.dirname(path), specifier));
            if (!allowedDirs.some((dir) => `${base}/`.startsWith(dir))) {
                problems.push(`${path}: imports "${specifier}", outside ${allowedDirs.join(" and ")}`);
                continue;
            }
            const candidates = base.endsWith(".ts") ? [base] : [`${base}.ts`, `${base}/index.ts`];
            let found = null;
            for (const candidate of candidates) {
                if ((await fetchSource(commit, candidate)) !== null) {
                    found = candidate;
                    break;
                }
            }
            if (found === null) problems.push(`${path}: imports "${specifier}", which is not there`);
            else queue.push(found);
        }
    }
    return { files, problems };
}

/** Punland's Python prompt-rendering modules at `commit`, by filename under punland_api/. */
async function fetchPromptBackend(commit) {
    const files = new Map();
    const problems = [];
    for (const name of PROMPT_BACKEND_MODULES) {
        const fileName = `${name}.py`;
        const repoPath = `${PROMPT_BACKEND_DIR}/${fileName}`;
        const source = await fetchRepoFile(commit, repoPath);
        if (source === null) {
            problems.push(`${repoPath}: is not in ${commit ? `${REPO} ${commit}` : local}`);
            continue;
        }
        files.set(fileName, source);
    }
    return { files, problems };
}

function promptDigestMap(tsFiles, pyFiles) {
    const combined = new Map();
    for (const [path, text] of tsFiles) combined.set(`${SOURCE_DIR}/${path}`, text);
    for (const [name, text] of pyFiles) combined.set(`${PROMPT_BACKEND_DIR}/${name}`, text);
    return combined;
}

function serializeBackendJson(pyFiles) {
    const obj = {};
    for (const name of [...pyFiles.keys()].sort()) obj[name] = pyFiles.get(name);
    return JSON.stringify(obj);
}

function sha256Hex(bytes) {
    return createHash("sha256").update(bytes).digest("hex");
}

/** Punland's test fixtures at `commit`, by path under FIXTURES_TARGET. */
async function fetchFixtures(commit) {
    const files = new Map();
    const problems = [];
    for (const { repoPath, outPath } of FIXTURES) {
        const source = await fetchRepoFile(commit, repoPath);
        if (source === null) {
            problems.push(`${repoPath}: is not in ${commit ? `${REPO} ${commit}` : local}`);
            continue;
        }
        files.set(outPath, source);
    }
    return { files, problems };
}

/** The paths of the files under dir, relative to root. */
async function listed(dir = TARGET, root = dir) {
    const out = [];
    let names;
    try {
        names = await readdir(dir, { withFileTypes: true });
    } catch (error) {
        if (error.code === "ENOENT") return out;
        throw error;
    }
    for (const entry of names) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) out.push(...(await listed(full, root)));
        else out.push(relative(root, full).split("\\").join("/"));
    }
    return out;
}

/** Whether a copy with all expected paths is already in dir. */
async function haveCopy(expected = ENTRY_POINTS, dir = TARGET) {
    const present = new Set(await listed(dir));
    return expected.every((path) => present.has(path));
}

/** Whether dir's copy may be kept when GitHub can't be reached: only outside CI. */
async function mayKeepCopy(expected, dir) {
    return !process.env.CI && (await haveCopy(expected, dir));
}

/** The sha256 of a set of files: each path, its length in bytes and its text, in path order. */
function digest(files) {
    const hash = createHash("sha256");
    for (const path of [...files.keys()].sort()) {
        const bytes = Buffer.from(files.get(path), "utf8");
        hash.update(`${path}\n${bytes.length}\n`);
        hash.update(bytes);
    }
    return hash.digest("hex");
}

/** The copy already in dir, by path. */
async function copy(dir = TARGET) {
    const files = new Map();
    for (const path of await listed(dir)) if (!path.endsWith(".tmp")) files.set(path, await readFile(join(dir, path), "utf8"));
    return files;
}

/** Removes any existing non-tmp files in dir without creating dir if absent. */
async function clearDir(dir) {
    for (const path of await listed(dir)) if (!path.endsWith(".tmp")) await rm(join(dir, path), { force: true });
}

async function readLock() {
    let lock;
    try {
        lock = JSON.parse(await readFile(LOCK, "utf8"));
    } catch (error) {
        throw new Error(`${relative(process.cwd(), LOCK)}: ${error.code === "ENOENT" ? "missing" : error.message}; run npm run punland:bump`);
    }
    if (!COMMIT.test(lock.commit ?? "") || !SHA256.test(lock.sha256 ?? "")) {
        throw new Error(`${relative(process.cwd(), LOCK)}: needs a 40-character "commit" and a 64-character "sha256"`);
    }
    if (lock.fixturesSha256 !== undefined && !SHA256.test(lock.fixturesSha256)) {
        throw new Error(`${relative(process.cwd(), LOCK)}: "fixturesSha256" must be a 64-character hex digest`);
    }
    if (lock.promptSha256 !== undefined && !SHA256.test(lock.promptSha256)) {
        throw new Error(`${relative(process.cwd(), LOCK)}: "promptSha256" must be a 64-character hex digest`);
    }
    return lock;
}

/** The commit `ref` (a branch, tag or commit) of Punland names now. */
async function resolve(ref) {
    if (COMMIT.test(ref)) return ref;
    const url = `${API_BASE}/repos/${REPO}/commits/${encodeURIComponent(ref)}`;
    const headers = { Accept: "application/vnd.github.sha" };
    if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    const sha = await retrying(url, async () => {
        const response = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
        if (response.status === 404 || response.status === 422) return null;
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return (await response.text()).trim();
    });
    if (sha === null || !COMMIT.test(sha)) throw new Error(`${REPO} has no commit "${ref}"`);
    return sha;
}

async function write(files, dir = TARGET) {
    // Each file is written to a temporary name and renamed over the old one, so a run alongside
    // another (gates.sh runs lint and typecheck at once) never sees a half-written file.
    for (const path of await listed(dir)) if (!files.has(path) && !path.endsWith(".tmp")) await rm(join(dir, path), { force: true });
    for (const [path, text] of files) {
        const full = join(dir, path);
        await mkdir(dirname(full), { recursive: true });
        const temporary = `${full}.${process.pid}.tmp`;
        await writeFile(temporary, text);
        await rename(temporary, full);
    }
}

function refuse(from, problems) {
    console.error(`punland-validator: Punland's content validator can't be used from ${from}:\n${problems.map((p) => `  ${p}`).join("\n")}`);
    process.exit(1);
}

function refuseFixtures(from, problems) {
    console.error(`punland-validator: Punland's test fixtures can't be fetched from ${from}:\n${problems.map((p) => `  ${p}`).join("\n")}`);
    process.exit(1);
}

function refusePrompt(from, problems) {
    console.error(`punland-validator: Punland's prompt preview files can't be used from ${from}:\n${problems.map((p) => `  ${p}`).join("\n")}`);
    process.exit(1);
}

function pydanticWheels(lockJson) {
    const norm = (name) => name.toLowerCase().replace(/[-_.]+/g, "-");
    const byNorm = new Map(Object.entries(lockJson.packages ?? {}).map(([k, v]) => [norm(k), v]));
    const wheels = [];
    const seen = new Set();
    const visit = (name) => {
        const key = norm(name);
        if (seen.has(key)) return;
        seen.add(key);
        const pkg = byNorm.get(key);
        if (!pkg) throw new Error(`pyodide-lock.json is missing package "${name}"`);
        wheels.push({ fileName: pkg.file_name, sha256: pkg.sha256 });
        for (const dep of pkg.depends ?? []) visit(dep);
    };
    visit("pydantic");
    return wheels;
}

async function writePublicIfChanged(files) {
    for (const path of await listed(PROMPT_PUBLIC_TARGET)) {
        if (!files.has(path) && !path.endsWith(".tmp")) await rm(join(PROMPT_PUBLIC_TARGET, path), { force: true });
    }
    for (const [path, bytes] of files) {
        const full = join(PROMPT_PUBLIC_TARGET, path);
        let current = null;
        try {
            current = await readFile(full);
        } catch (error) {
            if (error.code !== "ENOENT") throw error;
        }
        if (current && Buffer.compare(current, bytes) === 0) continue;
        await mkdir(dirname(full), { recursive: true });
        const temporary = `${full}.${process.pid}.tmp`;
        await writeFile(temporary, bytes);
        await rename(temporary, full);
    }
}

async function syncPromptPublic(backendJsonText) {
    const pyodidePkg = JSON.parse(await readFile(join(PYODIDE_DIR, "package.json"), "utf8"));
    const lockText = await readFile(join(PYODIDE_DIR, "pyodide-lock.json"), "utf8");
    const lockJson = JSON.parse(lockText);
    const wheels = pydanticWheels(lockJson);
    const files = new Map();
    files.set("backend.json", Buffer.from(backendJsonText, "utf8"));
    for (const script of PROMPT_SCRIPTS) {
        files.set(script, await readFile(join(PROMPT_SCRIPTS_DIR, script)));
    }
    for (const asset of PYODIDE_ASSETS) {
        files.set(asset, asset === "pyodide-lock.json" ? Buffer.from(lockText, "utf8") : await readFile(join(PYODIDE_DIR, asset)));
    }
    for (const { fileName, sha256 } of wheels) {
        const existingPath = join(PROMPT_PUBLIC_TARGET, fileName);
        let existing = null;
        try {
            existing = await readFile(existingPath);
        } catch (error) {
            if (error.code !== "ENOENT") throw error;
        }
        if (existing && sha256Hex(existing) === sha256) {
            files.set(fileName, existing);
            continue;
        }
        const url = `${PYODIDE_CDN}/v${pyodidePkg.version}/full/${fileName}`;
        let downloaded;
        try {
            maxAttempts = existing && !process.env.CI ? ATTEMPTS_WITH_COPY : ATTEMPTS;
            downloaded = await fetchBinary(url);
        } catch (error) {
            if (error instanceof Unreachable && existing && !process.env.CI) {
                console.warn(`punland-validator: WARNING: can't reach ${url} (${error.message}). Keeping existing ${fileName}.`);
                files.set(fileName, existing);
                continue;
            }
            throw new Error(`can't fetch Pyodide wheel from ${url}: ${error.message}`);
        }
        const got = sha256Hex(downloaded);
        if (got !== sha256) {
            throw new Error(`${url}: sha256 ${got}, expected ${sha256}. No public files were written.`);
        }
        files.set(fileName, downloaded);
    }
    await writePublicIfChanged(files);
}

async function presentPromptCopy() {
    const tsFiles = await copy(PROMPT_TARGET);
    if (tsFiles.size === 0) return null;
    let backendRaw;
    try {
        backendRaw = await readFile(join(PROMPT_PUBLIC_TARGET, "backend.json"), "utf8");
    } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
    }
    let backendObj;
    try {
        backendObj = JSON.parse(backendRaw);
    } catch {
        return null;
    }
    if (!backendObj || typeof backendObj !== "object" || Array.isArray(backendObj)) return null;
    const pyFiles = new Map();
    for (const name of PROMPT_BACKEND_MODULES) {
        const key = `${name}.py`;
        if (typeof backendObj[key] !== "string") return null;
        pyFiles.set(key, backendObj[key]);
    }
    return { tsFiles, pyFiles, backendRaw };
}

async function fetchPromptSet(commit) {
    const [tsResult, pyResult] = await Promise.all([
        closure(commit, PROMPT_ENTRY_POINTS, PROMPT_ALLOWED_DIRS),
        fetchPromptBackend(commit),
    ]);
    return {
        tsFiles: tsResult.files,
        pyFiles: pyResult.files,
        problems: [...tsResult.problems, ...pyResult.problems],
    };
}

async function syncPrompt(lock, promptTarget, promptPublicTarget) {
    if (!lock.promptSha256) {
        throw new Error(`${relative(process.cwd(), LOCK)} has no "promptSha256"; run npm run punland:bump`);
    }
    const present = await presentPromptCopy();
    if (present && digest(promptDigestMap(present.tsFiles, present.pyFiles)) === lock.promptSha256) {
        await syncPromptPublic(present.backendRaw);
        return;
    }

    const keepCopy = Boolean(present) && (await mayKeepCopy(PROMPT_ENTRY_POINTS, PROMPT_TARGET));
    maxAttempts = keepCopy ? ATTEMPTS_WITH_COPY : ATTEMPTS;
    let result;
    try {
        result = await fetchPromptSet(lock.commit);
    } catch (error) {
        if (!(error instanceof Unreachable)) throw error;
        if (keepCopy) {
            console.warn(
                `punland-validator: WARNING: can't reach GitHub (${error.message}).\n` +
                    `  Keeping the prompt preview copy already in ${promptTarget} and ${promptPublicTarget}, which may not be the pinned Punland ${lock.commit.slice(0, 7)}.`,
            );
            await syncPromptPublic(present.backendRaw);
            return;
        }
        console.error(
            `punland-validator: can't fetch Punland's prompt preview files from GitHub:\n  ${error.message}\n` +
                `Check the network, or set PUNLAND_SRC to a local punland checkout's frontend/src.`,
        );
        process.exit(1);
    }
    const { tsFiles, pyFiles, problems } = result;
    if (problems.length > 0) refusePrompt(`${REPO} ${lock.commit}`, problems);
    const got = digest(promptDigestMap(tsFiles, pyFiles));
    if (got !== lock.promptSha256) {
        console.error(
            `punland-validator: ${REPO} ${lock.commit} prompt preview files do not match ${relative(process.cwd(), LOCK)}:\n` +
                `  promptSha256 ${got}, the lock says ${lock.promptSha256}. Nothing was written.`,
        );
        process.exit(1);
    }
    const backendJson = serializeBackendJson(pyFiles);
    await write(tsFiles, PROMPT_TARGET);
    await syncPromptPublic(backendJson);
    console.log(
        `punland-validator: ${promptTarget} (${tsFiles.size} TS files) + ${promptPublicTarget} (${pyFiles.size} Python modules) from ${REPO} ${lock.commit.slice(0, 7)}`,
    );
}

async function syncValidator(lock, target) {
    const present = await copy(TARGET);
    if (present.size > 0 && digest(present) === lock.sha256) return;

    const keepCopy = await mayKeepCopy(ENTRY_POINTS, TARGET);
    maxAttempts = keepCopy ? ATTEMPTS_WITH_COPY : ATTEMPTS;
    let result;
    try {
        result = await closure(lock.commit);
    } catch (error) {
        if (!(error instanceof Unreachable)) throw error;
        if (keepCopy) {
            console.warn(
                `punland-validator: WARNING: can't reach GitHub (${error.message}).\n` +
                    `  Keeping the copy already in ${target}, which may not be the pinned Punland ${lock.commit.slice(0, 7)}.`,
            );
            return;
        }
        console.error(
            `punland-validator: can't fetch Punland's content validator from GitHub:\n  ${error.message}\n` +
                `Annie needs ${REPO}'s ${SOURCE_DIR}/content/validate.ts and the files it imports to build, test and typecheck. ` +
                `Check the network, or set PUNLAND_SRC to a local punland checkout's frontend/src.`,
        );
        process.exit(1);
    }
    const { files, problems } = result;
    if (problems.length > 0) refuse(`${REPO} ${lock.commit}`, problems);
    const got = digest(files);
    if (got !== lock.sha256) {
        console.error(
            `punland-validator: ${REPO} ${lock.commit} does not match ${relative(process.cwd(), LOCK)}:\n` +
                `  sha256 ${got}, the lock says ${lock.sha256}. Nothing was written.`,
        );
        process.exit(1);
    }
    await write(files, TARGET);
    console.log(`punland-validator: ${target}: ${files.size} files from ${REPO} ${lock.commit.slice(0, 7)}`);
}

async function syncFixtures(lock, fixturesTarget) {
    const fixtureOutPaths = FIXTURES.map((f) => f.outPath);
    const present = await copy(FIXTURES_TARGET);
    if (lock.fixturesSha256 && present.size > 0 && digest(present) === lock.fixturesSha256) return;

    const keepCopy = await mayKeepCopy(fixtureOutPaths, FIXTURES_TARGET);
    maxAttempts = keepCopy ? ATTEMPTS_WITH_COPY : ATTEMPTS;
    let result;
    try {
        result = await fetchFixtures(lock.commit);
    } catch (error) {
        if (!(error instanceof Unreachable)) throw error;
        if (keepCopy) {
            console.warn(
                `punland-validator: WARNING: can't reach GitHub (${error.message}).\n` +
                    `  Keeping the fixture copy already in ${fixturesTarget}, which may not be the pinned Punland ${lock.commit.slice(0, 7)}.`,
            );
            return;
        }
        console.error(
            `punland-validator: can't fetch Punland's test fixtures from GitHub:\n  ${error.message}\n` +
                `Check the network, or set PUNLAND_SRC to a local punland checkout's frontend/src.`,
        );
        process.exit(1);
    }
    const { files, problems } = result;
    if (problems.length > 0) {
        await clearDir(FIXTURES_TARGET);
        refuseFixtures(`${REPO} ${lock.commit}`, problems);
    }
    if (lock.fixturesSha256) {
        const got = digest(files);
        if (got !== lock.fixturesSha256) {
            await clearDir(FIXTURES_TARGET);
            console.error(
                `punland-validator: ${REPO} ${lock.commit} fixtures do not match ${relative(process.cwd(), LOCK)}:\n` +
                    `  fixturesSha256 ${got}, the lock says ${lock.fixturesSha256}. Nothing was written.`,
            );
            process.exit(1);
        }
    }
    await write(files, FIXTURES_TARGET);
    console.log(`punland-validator: ${fixturesTarget}: ${files.size} fixture(s) from ${REPO} ${lock.commit.slice(0, 7)}`);
}

async function main() {
    const target = relative(process.cwd(), TARGET) || TARGET;
    const fixturesTarget = relative(process.cwd(), FIXTURES_TARGET) || FIXTURES_TARGET;
    const promptTarget = relative(process.cwd(), PROMPT_TARGET) || PROMPT_TARGET;
    const promptPublicTarget = relative(process.cwd(), PROMPT_PUBLIC_TARGET) || PROMPT_PUBLIC_TARGET;
    const rawArgs = process.argv.slice(2);
    const withFixtures = rawArgs.includes("--with-fixtures");
    const withPrompt = rawArgs.includes("--with-prompt");
    const args = rawArgs.filter((arg) => arg !== "--with-fixtures" && arg !== "--with-prompt");
    const bump = args[0] === "--bump";

    if (local && !bump) {
        const { files, problems } = await closure(null);
        if (problems.length > 0) refuse(local, problems);
        await write(files, TARGET);
        console.log(`punland-validator: ${target}: ${files.size} files from ${local} (PUNLAND_SRC: the lock is not checked)`);
        if (withFixtures) {
            const fx = await fetchFixtures(null);
            if (fx.problems.length > 0) {
                await clearDir(FIXTURES_TARGET);
                refuseFixtures(local, fx.problems);
            }
            await write(fx.files, FIXTURES_TARGET);
            console.log(`punland-validator: ${fixturesTarget}: ${fx.files.size} fixture(s) from ${local} (PUNLAND_SRC: the lock is not checked)`);
        }
        if (withPrompt) {
            const prompt = await fetchPromptSet(null);
            if (prompt.problems.length > 0) refusePrompt(local, prompt.problems);
            await write(prompt.tsFiles, PROMPT_TARGET);
            await syncPromptPublic(serializeBackendJson(prompt.pyFiles));
            console.log(
                `punland-validator: ${promptTarget} (${prompt.tsFiles.size} TS files) + ${promptPublicTarget} (${prompt.pyFiles.size} Python modules) from ${local} (PUNLAND_SRC: the lock is not checked)`,
            );
        }
        return;
    }

    if (bump) {
        const commit = await resolve(args[1] || "main");
        const { files, problems } = await closure(commit);
        if (problems.length > 0) refuse(`${REPO} ${commit}`, problems);
        const lock = { commit, sha256: digest(files) };
        let fx = null;
        if (withFixtures) {
            fx = await fetchFixtures(commit);
            if (fx.problems.length > 0) {
                await clearDir(FIXTURES_TARGET);
                refuseFixtures(`${REPO} ${commit}`, fx.problems);
            }
            lock.fixturesSha256 = digest(fx.files);
        }
        let prompt = null;
        if (withPrompt) {
            prompt = await fetchPromptSet(commit);
            if (prompt.problems.length > 0) refusePrompt(`${REPO} ${commit}`, prompt.problems);
            lock.promptSha256 = digest(promptDigestMap(prompt.tsFiles, prompt.pyFiles));
        }
        await writeFile(LOCK, `${JSON.stringify(lock, null, 2)}\n`);
        await write(files, TARGET);
        if (fx) await write(fx.files, FIXTURES_TARGET);
        if (prompt) {
            await write(prompt.tsFiles, PROMPT_TARGET);
            await syncPromptPublic(serializeBackendJson(prompt.pyFiles));
        }
        const extras = [
            fx && `${fx.files.size} fixture(s), fixturesSha256 ${lock.fixturesSha256}`,
            prompt && `${prompt.tsFiles.size} TS + ${prompt.pyFiles.size} Python, promptSha256 ${lock.promptSha256}`,
        ].filter(Boolean);
        console.log(
            `punland-validator: pinned ${REPO} ${commit} (${files.size} files, sha256 ${lock.sha256}${extras.length ? `; ${extras.join("; ")}` : ""})`,
        );
        return;
    }

    const lock = await readLock();
    await syncValidator(lock, target);
    if (withFixtures) await syncFixtures(lock, fixturesTarget);
    if (withPrompt) await syncPrompt(lock, promptTarget, promptPublicTarget);
}

main().catch((error) => {
    console.error(`punland-validator: ${error.message}`);
    process.exit(1);
});
