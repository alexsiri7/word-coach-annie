#!/usr/bin/env node
// Fails the production build when it emitted no service worker (#1735).
//
// next-pwa generates public/sw.js from a webpack plugin. Under Turbopack (Next 16's default
// bundler) that plugin never runs, so a build can succeed while shipping no worker at all:
// no offline shell, no /offline fallback, no update banner. `npm run build` runs this as
// postbuild, so the Docker build (CI's Build gate and the deploy) stops instead.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";

const publicDir = join(process.cwd(), "public");
const problems = [];

const swPath = join(publicDir, "sw.js");
if (!existsSync(swPath)) {
    problems.push("public/sw.js is missing");
} else {
    const sw = readFileSync(swPath, "utf8");
    // The precache manifest lists the build's own chunks; without it nothing is cached for offline use.
    if (!sw.includes("_next/static")) problems.push("public/sw.js has no precache manifest (no _next/static entries)");
    if (!sw.includes("/offline")) problems.push("public/sw.js has no /offline document fallback");
}
if (!readdirSync(publicDir).some((f) => /^workbox-.*\.js$/.test(f))) problems.push("public/workbox-*.js is missing");

if (problems.length) {
    console.error(`Service worker check failed (#1735):\n  - ${problems.join("\n  - ")}\nIs the build using webpack (next build --webpack)? next-pwa does not run under Turbopack.`);
    process.exit(1);
}
console.log("Service worker check: public/sw.js with precache manifest and /offline fallback, plus workbox runtime.");
