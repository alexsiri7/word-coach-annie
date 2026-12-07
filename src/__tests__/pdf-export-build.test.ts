// PDF export in production (#1842): pdfkit requires its standard fonts through its
// "#standard-fonts/*" imports map, which file tracing left out of .next/standalone.
// scripts/check-pdf-export.mjs renders a PDF from the standalone output after every build.
import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = process.cwd();
const script = join(root, "scripts", "check-pdf-export.mjs");

function check(dir: string) {
    return spawnSync(process.execPath, [script, dir], { encoding: "utf8", timeout: 60_000 });
}

describe("PDF export build check", () => {
    it("runs after every build", () => {
        const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
        expect(pkg.scripts.postbuild).toContain("node scripts/check-pdf-export.mjs");
    });

    it("traces the .cjs standard fonts pdfkit requires into the standalone output", () => {
        const config = readFileSync(join(root, "next.config.ts"), "utf8");
        expect(config).toContain('"./node_modules/pdfkit/js/standard-fonts/**/*.cjs"');
        // Every font the imports map resolves to under require is one the glob copies.
        const pdfkit = JSON.parse(readFileSync(join(root, "node_modules/pdfkit/package.json"), "utf8"));
        expect(pdfkit.imports["#standard-fonts/*"].require).toBe("./js/standard-fonts/*.cjs");
        const fonts = readdirSync(join(root, "node_modules/pdfkit/js/standard-fonts"));
        expect(fonts).toContain("Helvetica.cjs");
    });

    it("renders a PDF in every standard font when the packages are all there", () => {
        // The full node_modules stands in for a standalone output that traced everything.
        const result = check(root);
        expect(result.stderr).toBe("");
        expect(result.status).toBe(0);
        expect(result.stdout).toContain("rendered 12 standard fonts");
    }, 60_000);

    it("fails when the output has no node_modules", () => {
        const dir = mkdtempSync(join(tmpdir(), "pdf-check-"));
        const result = check(dir);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain("has no node_modules");
    });

    it("fails when a package the PDF needs is missing", () => {
        // node_modules with react but without @react-pdf/renderer, as a bad trace would leave it.
        const dir = mkdtempSync(join(tmpdir(), "pdf-check-"));
        mkdirSync(join(dir, "node_modules"));
        symlinkSync(join(root, "node_modules", "react"), join(dir, "node_modules", "react"));
        const result = check(dir);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain("PDF export check failed (#1842)");
    });
});
