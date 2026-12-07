#!/usr/bin/env node
// Fails the production build when the standalone output cannot render a PDF (#1842).
//
// pdfkit loads its standard fonts lazily, through a require of its "#standard-fonts/*"
// imports map, so file tracing can leave them out of .next/standalone and the build still
// succeeds; PDF export then fails only in production. This renders a PDF in each standard
// font @react-pdf/renderer registers, with the packages from the standalone output, as the
// deployed server.js would.
// `npm run build` runs it as postbuild, so the Docker build (CI's Build gate and the deploy)
// stops instead.
//
// Usage: node scripts/check-pdf-export.mjs [standalone dir, default .next/standalone]
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

const FONTS = [
    "Helvetica", "Helvetica-Bold", "Helvetica-Oblique", "Helvetica-BoldOblique",
    "Times-Roman", "Times-Bold", "Times-Italic", "Times-BoldItalic",
    "Courier", "Courier-Bold", "Courier-Oblique", "Courier-BoldOblique",
];

const dir = resolve(process.argv[2] ?? join(process.cwd(), ".next", "standalone"));
if (!existsSync(join(dir, "node_modules"))) {
    console.error(`PDF export check failed (#1842): ${dir} has no node_modules. Is next.config output "standalone"?`);
    process.exit(1);
}

try {
    // Resolve from the standalone directory, so only the traced copy of each package is used.
    const require = createRequire(join(dir, "server.js"));
    const React = require("react");
    const { renderToBuffer, Document, Page, Text } = require("@react-pdf/renderer");
    const h = React.createElement;
    const page = h(Page, null, ...FONTS.map((font) => h(Text, { key: font, style: { fontFamily: font } }, font)));
    const pdf = await renderToBuffer(h(Document, null, page));
    if (pdf.subarray(0, 5).toString() !== "%PDF-") throw new Error("the output is not a PDF");
    console.log(`PDF export check: rendered ${FONTS.length} standard fonts from ${dir}.`);
} catch (error) {
    console.error(
        `PDF export check failed (#1842): ${error instanceof Error ? error.message : error}\n` +
        "Does next.config's outputFileTracingIncludes still copy pdfkit's standard fonts?",
    );
    process.exit(1);
}
