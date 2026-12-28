import { describe, it, expect } from "vitest";
import { adjacentScenes, relatedElements, type SceneRelationship } from "@/lib/coaching/scene-focus";

describe("adjacentScenes", () => {
    const scenes = ["a", "b", "c"].map((id) => ({ id, title: `Scene ${id}` }));
    const [a, b, c] = scenes;

    it.each([
        ["first", "a", { prevScene: null, nextScene: b }],
        ["middle", "b", { prevScene: a, nextScene: c }],
        ["last", "c", { prevScene: b, nextScene: null }],
    ])("returns the neighbours of the %s scene", (_position, sceneId, expected) => {
        expect(adjacentScenes(scenes, sceneId)).toEqual(expected);
    });
});

describe("relatedElements", () => {
    const none: SceneRelationship = { fromObject: null, toObject: null, fromWorldObject: null, toWorldObject: null };
    const alice = { id: "alice", type: "CHARACTER", name: "Alice", description: "Hero", role: "protagonist" };
    const castle = { id: "castle", type: "LOCATION", name: "Castle", description: null };

    it("lists an element once however many relationships link it", () => {
        const elements = relatedElements([
            { ...none, fromObject: alice },
            { ...none, fromWorldObject: castle },
            { ...none, toObject: alice },
            { ...none, toWorldObject: castle },
        ]);

        expect(elements).toEqual([
            { ...alice, source: "project" },
            { ...castle, role: null, source: "universe" },
        ]);
    });

    it("exposes only the element's public fields", () => {
        const stored = { ...alice, notes: "private notes" };
        expect(relatedElements([{ ...none, fromObject: stored }])).toEqual([{ ...alice, source: "project" }]);
    });
});
