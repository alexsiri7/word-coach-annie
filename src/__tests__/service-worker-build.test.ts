// The production build must emit the service worker (#1735): next-pwa only runs under webpack,
// and Next 16 builds with Turbopack unless told otherwise.
import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = process.cwd();
const script = join(root, "scripts", "check-service-worker.mjs");

function check(files: Record<string, string>) {
    const dir = mkdtempSync(join(tmpdir(), "sw-check-"));
    mkdirSync(join(dir, "public"));
    for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, "public", name), body);
    return spawnSync(process.execPath, [script], { cwd: dir, encoding: "utf8" });
}

describe("service worker build", () => {
    it("builds with webpack and checks the worker after every build", () => {
        const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
        expect(pkg.scripts.build).toMatch(/next build .*--webpack/);
        expect(pkg.scripts.postbuild).toContain("node scripts/check-service-worker.mjs");
    });

    it("passes a worker with its precache manifest, /offline fallback and workbox runtime", () => {
        const sw = 'precacheAndRoute([{url:"/_next/static/chunks/main.js"}]);fallback("/offline")';
        expect(check({ "sw.js": sw, "workbox-abc123.js": "" }).status).toBe(0);
    });

    it("fails when the build emitted no worker", () => {
        const result = check({ "manifest.json": "{}" });
        expect(result.status).toBe(1);
        expect(result.stderr).toContain("public/sw.js is missing");
        expect(result.stderr).toContain("public/workbox-*.js is missing");
    });

    it("fails a worker without a precache manifest or offline fallback", () => {
        const result = check({ "sw.js": "self.skipWaiting()", "workbox-abc123.js": "" });
        expect(result.status).toBe(1);
        expect(result.stderr).toContain("no precache manifest");
        expect(result.stderr).toContain("no /offline document fallback");
    });
});
