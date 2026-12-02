#!/usr/bin/env node
// punland-validator.mjs — keeps src/lib/game/punland/ identical to Punland's content validator.
//
// Annie runs the game engine's own content validator (alexsiri7/punland
// frontend/src/content/validate.ts and manifest.ts) over every game it lints and exports, so an
// export Annie allows is never refused by the game (openspec/specs/game-export). Those files are
// copied here byte for byte from Punland's main branch, with every file they import, and never
// edited by hand.
//
// Usage:
//   node scripts/punland-validator.mjs           check: exit 1 when the copy differs from Punland main
//   node scripts/punland-validator.mjs --sync    write Punland main's files over the copy
//
// PUNLAND_SRC=/path/to/punland/frontend/src reads a local checkout instead of GitHub.
//
// The copy holds the import closure of the entry points, found by following their relative
// imports. An import of a package, or of anything outside content/ and domain/, fails: the
// validator must stay pure TypeScript, with no DOM, three.js or app code in Annie.

import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, posix, relative } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = "alexsiri7/punland";
const BRANCH = "main";
const SOURCE_DIR = "frontend/src";
const ENTRY_POINTS = ["content/validate.ts", "content/manifest.ts"];
const ALLOWED_DIRS = ["content/", "domain/"];
const TARGET = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "lib", "game", "punland");

const local = process.env.PUNLAND_SRC;

/** A file of Punland's frontend/src by its path there, or null when there is none. */
async function fetchSource(path) {
    if (local) {
        try {
            return await readFile(join(local, path), "utf8");
        } catch (error) {
            if (error.code === "ENOENT") return null;
            throw error;
        }
    }
    const url = `https://raw.githubusercontent.com/${REPO}/${BRANCH}/${SOURCE_DIR}/${path}`;
    for (let attempt = 1; ; attempt++) {
        try {
            const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
            if (response.status === 404) return null;
            if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
            return await response.text();
        } catch (error) {
            if (attempt >= 3) throw error;
            await new Promise((resolve) => setTimeout(resolve, 2000 * attempt));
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
                if (files.has(candidate) || (await fetchSource(candidate)) !== null) {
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

/** The copy's files, by path under src/lib/game/punland. */
async function copied(dir = TARGET) {
    const out = new Map();
    let names;
    try {
        names = await readdir(dir, { withFileTypes: true });
    } catch (error) {
        if (error.code === "ENOENT") return out;
        throw error;
    }
    for (const entry of names) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) for (const [path, text] of await copied(full)) out.set(path, text);
        else out.set(relative(TARGET, full).split("\\").join("/"), await readFile(full, "utf8"));
    }
    return out;
}

async function main() {
    const sync = process.argv.includes("--sync");
    const from = local ? `${local}` : `${REPO} ${BRANCH}`;
    const { files, problems } = await closure();
    if (problems.length > 0) {
        console.error(`Punland's content validator can't be used from ${from}:\n${problems.map((p) => `  ${p}`).join("\n")}`);
        process.exit(1);
    }
    const current = await copied();
    if (sync) {
        for (const path of current.keys()) if (!files.has(path)) await rm(join(TARGET, path));
        for (const [path, text] of files) {
            await mkdir(dirname(join(TARGET, path)), { recursive: true });
            await writeFile(join(TARGET, path), text);
        }
        console.log(`src/lib/game/punland: ${files.size} files from ${from}`);
        return;
    }
    const drift = [
        ...[...files.keys()].filter((path) => !current.has(path)).map((path) => `${path}: missing here`),
        ...[...files].filter(([path, text]) => current.has(path) && current.get(path) !== text).map(([path]) => `${path}: differs`),
        ...[...current.keys()].filter((path) => !files.has(path)).map((path) => `${path}: no longer in Punland's validator`),
    ];
    if (drift.length > 0) {
        console.error(
            `src/lib/game/punland is out of step with Punland's content validator (${from}):\n${drift.map((d) => `  ${d}`).join("\n")}\n` +
                "Run `npm run punland:sync`, then fix whatever its new rules refuse.",
        );
        process.exit(1);
    }
    console.log(`src/lib/game/punland matches ${from} (${files.size} files)`);
}

main().catch((error) => {
    console.error(`punland-validator: ${error.message}`);
    process.exit(1);
});
