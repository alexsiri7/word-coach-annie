import { describe, it, expect } from "vitest";
import { orderOutlineNodes, orderScenes, plotThreadStatuses } from "@/lib/coaching/plot-threads";
import { sceneObjectLinks } from "@/lib/coaching/scene-links";

describe("plotThreadStatuses", () => {
    const scenes = ["one", "two", "three", "four"].map((id) => ({ id, title: `Scene ${id}` }));
    const plotlines = [{ id: "heist", name: "The Heist" }];

    it("follows a plotline from mentioned to dormant to advancing", () => {
        const links = [{ sceneId: "two", objectId: "heist" }, { sceneId: "four", objectId: "heist" }];

        const statuses = plotThreadStatuses(scenes, plotlines, links);

        expect(statuses).toEqual([
            { sceneId: "one", sceneTitle: "Scene one", indicators: [] },
            { sceneId: "two", sceneTitle: "Scene two", indicators: [{ id: "heist", name: "The Heist", status: "mentioned" }] },
            {
                sceneId: "three",
                sceneTitle: "Scene three",
                indicators: [{ id: "heist", name: "The Heist", status: "dormant", lastSeenTitle: "Scene two" }],
            },
            { sceneId: "four", sceneTitle: "Scene four", indicators: [{ id: "heist", name: "The Heist", status: "advancing" }] },
        ]);
    });

    it("names the most recent linked scene for a dormant plotline", () => {
        const links = ["one", "two"].map((sceneId) => ({ sceneId, objectId: "heist" }));
        const statuses = plotThreadStatuses(scenes, plotlines, links);
        expect(statuses[3].indicators[0].lastSeenTitle).toBe("Scene two");
    });
});

describe("orderOutlineNodes", () => {
    it("visits parts, chapters, and scenes in depth-first outline order", () => {
        const node = (id: string, type: string, parentId: string | null, orderIndex: number) =>
            ({ id, type, title: id, parentId, orderIndex });

        const ordered = orderOutlineNodes([
            node("p2-c1", "CHAPTER", "p2", 0),
            node("p1-c2-s1", "SCENE", "p1-c2", 0),
            node("p1-c2", "CHAPTER", "p1", 1),
            node("p1-c1", "CHAPTER", "p1", 0),
            node("p2", "PART", null, 1),
            node("p1", "PART", null, 0),
            node("p2-c1-s1", "SCENE", "p2-c1", 0),
            node("p1-c1-s1", "SCENE", "p1-c1", 0),
        ]);

        expect(ordered.map((n) => n.id)).toEqual([
            "p1", "p1-c1", "p1-c1-s1", "p1-c2", "p1-c2-s1",
            "p2", "p2-c1", "p2-c1-s1",
        ]);
    });
});

describe("orderScenes", () => {
    it("finishes one part before starting the next", () => {
        const node = (id: string, type: string, parentId: string | null, orderIndex: number) =>
            ({ id, type, title: id, parentId, orderIndex });

        const ordered = orderScenes([
            node("p2-c1-s1", "SCENE", "p2-c1", 0),
            node("p1-c2-s1", "SCENE", "p1-c2", 0),
            node("p1-c1-s2", "SCENE", "p1-c1", 1),
            node("p1-c1-s1", "SCENE", "p1-c1", 0),
            node("p2-c1", "CHAPTER", "p2", 0),
            node("p1-c2", "CHAPTER", "p1", 1),
            node("p1-c1", "CHAPTER", "p1", 0),
            node("p2", "PART", null, 1),
            node("p1", "PART", null, 0),
        ]);

        expect(ordered.map((s) => s.id)).toEqual(["p1-c1-s1", "p1-c1-s2", "p1-c2-s1", "p2-c1-s1"]);
    });
});

describe("sceneObjectLinks", () => {
    it("reads the scene and the object from either end and skips relationships without both", () => {
        const none = { fromObjectId: null, fromNodeId: null, toObjectId: null, toNodeId: null };
        expect(sceneObjectLinks([
            { ...none, fromObjectId: "alice", toNodeId: "s1" },
            { ...none, fromNodeId: "s2", toObjectId: "alice" },
            { ...none, fromObjectId: "alice", toObjectId: "bob" },
        ])).toEqual([{ sceneId: "s1", objectId: "alice" }, { sceneId: "s2", objectId: "alice" }]);
    });
});
