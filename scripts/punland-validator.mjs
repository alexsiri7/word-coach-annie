#!/usr/bin/env node
// punland-validator.mjs — fetches Punland's content validator into src/lib/game/punland/.
//
// Annie runs the game engine's own content validator (alexsiri7/punland
// frontend/src/content/validate.ts and manifest.ts) over every game it lints and exports, so an
// export Annie allows is never refused by the game (openspec/specs/game-export), and round-trips
// Punland's pinned content fixture (frontend/tests/unit/fixtures/content.ts) through Annie's schema
// and export. Those files are not kept in this repo: this script downloads them, with every file
// the validator imports, before anything compiles. src/lib/game/punland/ is git- and docker-ignored.
//
// It fetches the Punland commit pinned in scripts/punland-validator.lock and checks the files
// against the sha256 recorded there, so every build, test and deploy runs the same, reviewed
// validator. A new Punland validator reaches Annie only through a pull request that bumps the
// lock: `npm run punland:bump` (Punland main), or `npm run punland:bump -- <commit>`. Punland's
// .github/workflows/redeploy-annie.yml dispatches .github/workflows/punland-redeploy.yml here when
// its validator changes, and that workflow opens the bump pull request.
//
// It runs from npm's prebuild, predev*, pretypecheck and prelint hooks and from vitest's global
// setup (src/__tests__/globalSetup.ts). A copy already there that matches the lock is kept as it
// is, with no network.
//
// Usage:
//   node scripts/punland-validator.mjs              fetch the pinned validator into src/lib/game/punland
//   npm run punland:fetch                           the same
//   node scripts/punland-validator.mjs --bump [ref] pin Punland's <ref> (default main; a branch,
//                                                   tag or commit), fetch it and rewrite the lock
//   npm run punland:bump [-- <ref>]                 the same
//
// When GitHub can't be reached it fails, naming the URL, unless a copy is already there and CI is
// not set: then it keeps that copy and warns that it may not be the pinned one (offline local dev).
// CI and Docker builds always start without a copy.
//
// PUNLAND_SRC=/path/to/punland/frontend/src reads a local checkout instead of GitHub (to try a
// Punland change in Annie before it is merged); the lock is not checked then. PUNLAND_RAW_BASE
// replaces the https://raw.githubusercontent.com base, PUNLAND_API_BASE https://api.github.com,
// PUNLAND_LOCK the lock file and PUNLAND_OUT the target folder (all for tests).
//
// The copy holds the import closure of the entry points, found by following their relative
// imports. An import of a package, or of anything outside content/ and domain/, fails: the
// validator must stay pure TypeScript, with no DOM, three.js or app code in Annie.

import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, posix, relative } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = "alexsiri7/punland";
const SOURCE_DIR = "frontend/src";
const ENTRY_POINTS = ["content/validate.ts", "content/manifest.ts"];
const ALLOWED_DIRS = ["content/", "domain/"];
/**
 * Punland's pinned content fixture, fetched alongside the validator for the export round-trip test
 * (#1868). Written with a `.raw` suffix so `tsc` and Next.js do not compile its Punland-relative
 * test imports directly; the round-trip test loads its `files` export.
 */
const FIXTURES = [{ repoPath: "frontend/tests/unit/fixtures/content.ts", outPath: "fixtures/content.ts.raw" }];
const TARGET = process.env.PUNLAND_OUT || join(dirname(fileURLToPath(import.meta.url)), "..", "src", "lib", "game", "punland");
const RAW_BASE = process.env.PUNLAND_RAW_BASE || "https://raw.githubusercontent.com";
const API_BASE = process.env.PUNLAND_API_BASE || "https://api.github.com";
const LOCK = process.env.PUNLAND_LOCK || join(dirname(fileURLToPath(import.meta.url)), "punland-validator.lock");
const COMMIT = /^[0-9a-f]{40}$/;

const local = process.env.PUNLAND_SRC;

/** GitHub could not be reached, as opposed to a file that is not there. */
class Unreachable extends Error {}

const cache = new Map();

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
        const localPath = repoPath.startsWith(`${SOURCE_DIR}/`)
            ? join(local, repoPath.slice(SOURCE_DIR.length + 1))
            : join(local, "..", repoPath.replace(/^frontend\//, ""));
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

/** run(), tried three times; an Unreachable naming url if it never succeeds. */
async function retrying(url, run) {
    for (let attempt = 1; ; attempt++) {
        try {
            return await run();
        } catch (error) {
            if (attempt >= 3) throw new Unreachable(`${url}: ${error.cause?.code ?? error.message}`);
            await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
        }
    }
}

const IMPORT = /(?:^|[\s;])(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|(?:^|[\s;])import\s*\(?\s*['"]([^'"]+)['"]/g;

/** The specifiers a module imports or re-exports from. */
function importsOf(source) {
    return [...source.matchAll(IMPORT)].map((m) => m[1] ?? m[2]);
}

/** Punland's validator files at `commit` and everything they import, by path under frontend/src. */
async function closure(commit) {
    const files = new Map();
    const problems = [];
    const queue = [...ENTRY_POINTS];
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
                problems.push(`${path}: imports "${specifier}", a package; the validator Annie runs must import only content/ and domain/ files`);
                continue;
            }
            const base = posix.normalize(posix.join(posix.dirname(path), specifier));
            if (!ALLOWED_DIRS.some((dir) => `${base}/`.startsWith(dir))) {
                problems.push(`${path}: imports "${specifier}", outside ${ALLOWED_DIRS.join(" and ")}`);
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

/** The paths of the files under dir, relative to it. */
async function listed(dir = TARGET) {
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
        if (entry.isDirectory()) out.push(...(await listed(full)));
        else out.push(relative(TARGET, full).split("\\").join("/"));
    }
    return out;
}

/** Whether a copy with all entry points and fixtures is already there. */
async function haveCopy() {
    const present = new Set(await listed());
    return [...ENTRY_POINTS, ...FIXTURES.map((f) => f.outPath)].every((path) => present.has(path));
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

/** The copy already in the target folder, by path. */
async function copy() {
    const files = new Map();
    for (const path of await listed()) if (!path.endsWith(".tmp")) files.set(path, await readFile(join(TARGET, path), "utf8"));
    return files;
}

async function readLock() {
    let lock;
    try {
        lock = JSON.parse(await readFile(LOCK, "utf8"));
    } catch (error) {
        throw new Error(`${relative(process.cwd(), LOCK)}: ${error.code === "ENOENT" ? "missing" : error.message}; run npm run punland:bump`);
    }
    if (!COMMIT.test(lock.commit ?? "") || !/^[0-9a-f]{64}$/.test(lock.sha256 ?? "")) {
        throw new Error(`${relative(process.cwd(), LOCK)}: needs a 40-character "commit" and a 64-character "sha256"`);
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

async function write(files) {
    // Each file is written to a temporary name and renamed over the old one, so a run alongside
    // another (gates.sh runs lint and typecheck at once) never sees a half-written file.
    for (const path of await listed()) if (!files.has(path) && !path.endsWith(".tmp")) await rm(join(TARGET, path), { force: true });
    for (const [path, text] of files) {
        const full = join(TARGET, path);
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

async function main() {
    const target = relative(process.cwd(), TARGET) || TARGET;
    const args = process.argv.slice(2);
    const bump = args[0] === "--bump";

    if (local && !bump) {
        const { files, problems } = await closure(null);
        if (problems.length > 0) refuse(local, problems);
        await write(files);
        console.log(`punland-validator: ${target}: ${files.size} files from ${local} (PUNLAND_SRC: the lock is not checked)`);
        return;
    }

    if (bump) {
        const commit = await resolve(args[1] || "main");
        const { files, problems } = await closure(commit);
        if (problems.length > 0) refuse(`${REPO} ${commit}`, problems);
        const lock = { commit, sha256: digest(files) };
        await writeFile(LOCK, `${JSON.stringify(lock, null, 2)}\n`);
        await write(files);
        console.log(`punland-validator: pinned ${REPO} ${commit} (${files.size} files, sha256 ${lock.sha256})`);
        return;
    }

    const lock = await readLock();
    const present = await copy();
    if (present.size > 0 && digest(present) === lock.sha256) return;

    let result;
    try {
        result = await closure(lock.commit);
    } catch (error) {
        if (!(error instanceof Unreachable)) throw error;
        if (!process.env.CI && (await haveCopy())) {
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
    await write(files);
    console.log(`punland-validator: ${target}: ${files.size} files from ${REPO} ${lock.commit.slice(0, 7)}`);
}

main().catch((error) => {
    console.error(`punland-validator: ${error.message}`);
    process.exit(1);
});
