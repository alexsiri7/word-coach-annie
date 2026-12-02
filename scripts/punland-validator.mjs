#!/usr/bin/env node
// punland-validator.mjs — fetches Punland's content validator into src/lib/game/punland/.
//
// Annie runs the game engine's own content validator (alexsiri7/punland
// frontend/src/content/validate.ts and manifest.ts) over every game it lints and exports, so an
// export Annie allows is never refused by the game (openspec/specs/game-export). Those files are
// not kept in this repo: this script downloads them from Punland's main branch, with every file
// they import, before anything compiles. src/lib/game/punland/ is git- and docker-ignored.
//
// It runs from npm's prebuild, predev*, pretypecheck and prelint hooks and from vitest's global
// setup (src/__tests__/globalSetup.ts), so `npm run build` (and the Dockerfile, which runs it),
// `npm run dev`, typecheck, lint and every vitest run get Punland main's current validator.
// Annie redeploys when Punland's validator changes (punland .github/workflows/redeploy-annie.yml
// dispatches .github/workflows/punland-redeploy.yml here).
//
// Usage:
//   node scripts/punland-validator.mjs           fetch Punland main's validator into src/lib/game/punland
//   npm run punland:fetch                        the same
//
// When GitHub can't be reached it fails, naming the URL, unless a copy is already there and CI is
// not set: then it keeps that copy and warns that it may be stale (offline local dev). CI and
// Docker builds always start without a copy, so they never build with a stale validator.
//
// PUNLAND_SRC=/path/to/punland/frontend/src reads a local checkout instead of GitHub (to try a
// Punland change in Annie before it is merged). PUNLAND_RAW_BASE replaces the
// https://raw.githubusercontent.com base and PUNLAND_OUT the target folder (both for tests).
//
// The copy holds the import closure of the entry points, found by following their relative
// imports. An import of a package, or of anything outside content/ and domain/, fails: the
// validator must stay pure TypeScript, with no DOM, three.js or app code in Annie.

import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, posix, relative } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = "alexsiri7/punland";
const BRANCH = "main";
const SOURCE_DIR = "frontend/src";
const ENTRY_POINTS = ["content/validate.ts", "content/manifest.ts"];
const ALLOWED_DIRS = ["content/", "domain/"];
const TARGET = process.env.PUNLAND_OUT || join(dirname(fileURLToPath(import.meta.url)), "..", "src", "lib", "game", "punland");
const RAW_BASE = process.env.PUNLAND_RAW_BASE || "https://raw.githubusercontent.com";

const local = process.env.PUNLAND_SRC;

/** GitHub could not be reached, as opposed to a file that is not there. */
class Unreachable extends Error {}

const cache = new Map();

/** A file of Punland's frontend/src by its path there, or null when there is none. */
function fetchSource(path) {
    if (!cache.has(path)) cache.set(path, load(path));
    return cache.get(path);
}

async function load(path) {
    if (local) {
        try {
            return await readFile(join(local, path), "utf8");
        } catch (error) {
            if (error.code === "ENOENT") return null;
            throw error;
        }
    }
    const url = `${RAW_BASE}/${REPO}/${BRANCH}/${SOURCE_DIR}/${path}`;
    for (let attempt = 1; ; attempt++) {
        try {
            const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
            if (response.status === 404) return null;
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return await response.text();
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

/** Punland's validator files and everything they import, by path under frontend/src. */
async function closure() {
    const files = new Map();
    const problems = [];
    const queue = [...ENTRY_POINTS];
    while (queue.length > 0) {
        const path = queue.shift();
        if (files.has(path)) continue;
        const source = await fetchSource(path);
        if (source === null) {
            problems.push(`${path}: is not in ${REPO} ${BRANCH} ${SOURCE_DIR}`);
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
                if ((await fetchSource(candidate)) !== null) {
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

/** Whether a copy with both entry points is already there. */
async function haveCopy() {
    const present = new Set(await listed());
    return ENTRY_POINTS.every((path) => present.has(path));
}

async function main() {
    const from = local ? `${local}` : `${REPO} ${BRANCH}`;
    const target = relative(process.cwd(), TARGET) || TARGET;
    let result;
    try {
        result = await closure();
    } catch (error) {
        if (!(error instanceof Unreachable)) throw error;
        if (!process.env.CI && (await haveCopy())) {
            console.warn(
                `punland-validator: WARNING: can't reach GitHub (${error.message}).\n` +
                    `  Keeping the copy already in ${target}, which may be older than Punland main.`,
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
    if (problems.length > 0) {
        console.error(`punland-validator: Punland's content validator can't be used from ${from}:\n${problems.map((p) => `  ${p}`).join("\n")}`);
        process.exit(1);
    }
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
    console.log(`punland-validator: ${target}: ${files.size} files from ${from}`);
}

main().catch((error) => {
    console.error(`punland-validator: ${error.message}`);
    process.exit(1);
});
