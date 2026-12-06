import { describe, it, expect } from "vitest";
import { fadeText } from "@/lib/game/fade-text";

describe("fadeText", () => {
    it("says which way the screen fades, to which colour and over how long", () => {
        expect(fadeText({ fade: "out" })).toBe("Fade out to black");
        expect(fadeText({ fade: "in", colour: "white" })).toBe("Fade in from white");
        expect(fadeText({ fade: "out", ms: 1500 })).toBe("Fade out to black over 1.5 s");
        expect(fadeText({ fade: "in", ms: 300 })).toBe("Fade in from black over 300 ms");
    });
});
