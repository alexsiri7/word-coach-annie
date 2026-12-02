import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { cutsceneAddress, editorHref } from "@/lib/game/editor-href";

describe("editorHref (issue 1698)", () => {
    it("addresses each editor, on one object or its list", () => {
        expect(editorHref("p", { kind: "room", id: "pub" })).toBe("/project/p/rooms/pub");
        expect(editorHref("p", { kind: "room" })).toBe("/project/p/rooms");
        expect(editorHref("p", { kind: "conversation", id: "cop talk" })).toBe("/project/p/conversations/cop%20talk");
        expect(editorHref("p", { kind: "conversation" })).toBe("/project/p/conversations");
        expect(editorHref("p", { kind: "puzzle", id: "fix" })).toBe("/project/p/puzzles?id=fix");
        expect(editorHref("p", { kind: "puzzle" })).toBe("/project/p/puzzles");
        expect(editorHref("p", { kind: "cutscene", owner: { kind: "room", id: "pub" }, scene: 2 })).toBe("/project/p/cutscenes?owner=room%3Apub&scene=2");
        expect(editorHref("p", { kind: "cutscene", owner: { kind: "character", id: "cop" } })).toBe("/project/p/cutscenes?owner=character%3Acop");
        expect(editorHref("p", { kind: "cutscene" })).toBe("/project/p/cutscenes");
        expect(editorHref("p", { kind: "character", id: "cop" })).toBe("/project/p/game?kind=character&id=cop");
        expect(editorHref("p", { kind: "model", id: "character/crow" })).toBe("/project/p/game?kind=model&id=character%2Fcrow");
        expect(editorHref("p", { kind: "item" })).toBe("/project/p/game?kind=item");
        expect(editorHref("p", { kind: "game", id: "game" })).toBe("/project/p/game?kind=game");
    });

    it("reads a cutscene address back", () => {
        expect(cutsceneAddress("room:pub", "2")).toEqual({ owner: { kind: "room", id: "pub" }, scene: 2 });
        expect(cutsceneAddress("character:a:b", null)).toEqual({ owner: { kind: "character", id: "a:b" }, scene: 0 });
        expect(cutsceneAddress("act:1", "-1")).toEqual({ owner: null, scene: 0 });
        expect(cutsceneAddress(null, null)).toEqual({ owner: null, scene: 0 });
    });
});

/** Every source file under a directory. */
function sources(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) return name === "__tests__" ? [] : sources(path);
        return /\.(ts|tsx)$/.test(name) ? [path] : [];
    });
}

describe("game editor addresses", () => {
    it("are built only by editorHref", () => {
        const root = join(__dirname, "..");
        const helper = join(root, "lib", "game", "editor-href.ts");
        // A link or push to a game editor written by hand: `/project/${…}/rooms…` and the like.
        const byHand = /\/project\/\$\{[^}]*\}\/(game|rooms|conversations|cutscenes|puzzles)\b/;
        const offenders = sources(root)
            .filter((file) => file !== helper)
            .flatMap((file) => readFileSync(file, "utf8").split("\n").map((line, i) => ({ file, line, at: i + 1 })))
            .filter(({ line }) => byHand.test(line))
            .map(({ file, at }) => `${relative(root, file)}:${at}`);
        expect(offenders).toEqual([]);
    });
});
