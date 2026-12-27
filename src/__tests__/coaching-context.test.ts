import { describe, it, expect } from "vitest";
import { excerptScenes, htmlToText, targetSceneIds } from "@/lib/coaching/context";

describe("excerptScenes", () => {
    const scene = { id: "s1", title: "Scene 1" };
    const excerpt = (html: string, sceneChars: number) =>
        excerptScenes([scene], new Map([["s1", html]]), { sceneChars });

    it("cuts the prose at the budget, not counting markup", () => {
        const [result] = excerpt(`<p>${"a".repeat(60)}</p><p>${"b".repeat(60)}</p>`, 70);
        expect(result).toEqual({ ...scene, content: `${"a".repeat(60)} ${"b".repeat(9)}` });
    });

    it("leaves out scenes with 50 characters of prose or fewer", () => {
        expect(excerpt(`<p>${"a".repeat(50)}</p>`, 800)).toEqual([]);
        expect(excerpt(`<p>${"a".repeat(51)}</p>`, 800)).toHaveLength(1);
    });

    it("leaves out scenes without content and keeps scene order", () => {
        const scenes = ["s1", "s2", "s3"].map((id) => ({ id, title: id }));
        const prose = "x".repeat(60);
        const excerpts = excerptScenes(scenes, new Map([["s3", prose], ["s1", prose]]), { sceneChars: 800 });
        expect(excerpts.map((e) => e.id)).toEqual(["s1", "s3"]);
    });
});

describe("targetSceneIds", () => {
    const scenes = ["s1", "s2", "s3"].map((id) => ({ id }));

    it("stops at the scene budget", () => {
        expect(targetSceneIds(scenes, undefined, { scenes: 2 })).toEqual(["s1", "s2"]);
    });

    it("returns the focus scene even when it is past the budget", () => {
        expect(targetSceneIds(scenes, "s3", { scenes: 2 })).toEqual(["s3"]);
    });
});

describe("htmlToText", () => {
    it("drops comments, including unclosed ones, and separates blocks with a space", () => {
        expect(htmlToText("<p>One</p><!-- beat: secret --><p>two</p><!-- open", 100)).toBe("One two");
    });
});
