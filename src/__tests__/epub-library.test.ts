// @vitest-environment node
// The real epub-gen-memory on the DOM libraries package.json overrides it to (export-pdf-epub.test.ts
// mocks the library, so only this catches an override it can't run on).
import { describe, it, expect } from "vitest";
import epub from "epub-gen-memory";

describe("epub-gen-memory", () => {
    it("builds an EPUB from chapter HTML", async () => {
        const book = await epub({ title: "T", version: 3 }, [{ title: "One", content: '<div><p odd="1">a</p><ul><li>b</li></ul></div>' }]);
        expect(book.subarray(0, 2).toString()).toBe("PK");
    });
});
