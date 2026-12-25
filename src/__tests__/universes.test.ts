import { describe, it, expect } from "vitest";
import { UniversesController } from "../lib/controllers/universes";
import { ProjectsController } from "../lib/controllers/projects";
import { testPrisma } from "./setup";

describe("UniversesController", () => {
    it("should create and list universes", async () => {
        const universe = await UniversesController.createUniverse({
            title: "Test Universe",
            description: "A test universe"
        });

        expect(universe.title).toBe("Test Universe");
        expect(universe.description).toBe("A test universe");

        const universes = await UniversesController.listUniverses();
        expect(universes).toHaveLength(1);
        expect(universes[0].title).toBe("Test Universe");
    });

    it("should get a single universe with related data", async () => {
        const u = await UniversesController.createUniverse({ title: "U1" });
        const p = await ProjectsController.createProject({ title: "P1" });
        await UniversesController.linkProjectToUniverse(p.id, u.id);

        const _wo = await UniversesController.createWorldObject({
            universeId: u.id,
            type: "CHARACTER",
            name: "Hero"
        });

        const universe = await UniversesController.getUniverse(u.id);
        expect(universe.title).toBe("U1");
        expect(universe.projects).toHaveLength(1);
        expect(universe.projects[0].title).toBe("P1");
        expect(universe.worldObjects).toHaveLength(1);
        expect(universe.worldObjects[0].name).toBe("Hero");
    });

    it("should handle world objects and timeline entries", async () => {
        const u = await UniversesController.createUniverse({ title: "U1" });
        const wo = await UniversesController.createWorldObject({
            universeId: u.id,
            type: "CHARACTER",
            name: "Hero"
        });

        const _e1 = await UniversesController.addTimelineEntry({
            worldObjectId: wo.id,
            label: "Birth",
            description: "Born in a village"
        });

        const _e2 = await UniversesController.addTimelineEntry({
            worldObjectId: wo.id,
            label: "War",
            description: "Fought in the war",
            orderIndex: 5
        });

        const woWithTimeline = await UniversesController.getWorldObject(wo.id);
        expect(woWithTimeline.timeline).toHaveLength(2);
        expect(woWithTimeline.timeline[0].label).toBe("Birth");
        expect(woWithTimeline.timeline[1].label).toBe("War");
        expect(woWithTimeline.timeline[1].orderIndex).toBe(5);
    });

    it("should reorder timeline entries", async () => {
        const u = await UniversesController.createUniverse({ title: "U1" });
        const wo = await UniversesController.createWorldObject({
            universeId: u.id,
            type: "CHARACTER",
            name: "Hero"
        });

        const e1 = await UniversesController.addTimelineEntry({ worldObjectId: wo.id, label: "E1" });
        const e2 = await UniversesController.addTimelineEntry({ worldObjectId: wo.id, label: "E2" });

        await UniversesController.reorderTimelineEntries(wo.id, [e2.id, e1.id]);

        const woWithTimeline = await UniversesController.getWorldObject(wo.id);
        expect(woWithTimeline.timeline[0].label).toBe("E2");
        expect(woWithTimeline.timeline[1].label).toBe("E1");
    });

    // Note: these tests cover the controller-layer defense (UniversesController.reorderTimelineEntries).
    // The route-layer guard in reorder/route.ts returns 400 before this controller throw can produce a 500;
    // that HTTP-level behavior is covered in src/__tests__/timeline-reorder-route.test.ts.
    it("should reject orderedIds that belong to a different world object", async () => {
        const u = await UniversesController.createUniverse({ title: "U1" });
        const wo1 = await UniversesController.createWorldObject({ universeId: u.id, type: "CHARACTER", name: "Hero" });
        const wo2 = await UniversesController.createWorldObject({ universeId: u.id, type: "CHARACTER", name: "Villain" });

        const e = await UniversesController.addTimelineEntry({ worldObjectId: wo2.id, label: "E1" });

        await expect(
            UniversesController.reorderTimelineEntries(wo1.id, [e.id])
        ).rejects.toThrow("Some timeline entries do not belong to this world object");
    });

    it("should accept an empty orderedIds array", async () => {
        const u = await UniversesController.createUniverse({ title: "U2" });
        const wo = await UniversesController.createWorldObject({ universeId: u.id, type: "CHARACTER", name: "Hero" });

        await expect(
            UniversesController.reorderTimelineEntries(wo.id, [])
        ).resolves.not.toThrow();
    });

    it("should link and unlink projects", async () => {
        const u = await UniversesController.createUniverse({ title: "U1" });
        const p = await ProjectsController.createProject({ title: "P1" });

        await UniversesController.linkProjectToUniverse(p.id, u.id);
        const _project = await ProjectsController.getProject(p.id);
        // We need to check the raw prisma here or update ProjectsController to include universeId
        const dbProject = await testPrisma.project.findUnique({ where: { id: p.id } });
        expect(dbProject?.universeId).toBe(u.id);

        await UniversesController.unlinkProjectFromUniverse(p.id);
        const dbProject2 = await testPrisma.project.findUnique({ where: { id: p.id } });
        expect(dbProject2?.universeId).toBeNull();
    });
});

/** Runs `action` while the database refuses `event` on `table`, to make an operation fail part-way. */
async function whileRefusing(event: "INSERT" | "DELETE", table: string, action: () => Promise<void>) {
    await testPrisma.$executeRawUnsafe(
        `CREATE FUNCTION refuse_for_test() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'refused for test'; END $$ LANGUAGE plpgsql`
    );
    try {
        await testPrisma.$executeRawUnsafe(
            `CREATE TRIGGER refuse_for_test BEFORE ${event} ON "${table}" FOR EACH ROW EXECUTE FUNCTION refuse_for_test()`
        );
        await action();
    } finally {
        await testPrisma.$executeRawUnsafe(`DROP FUNCTION refuse_for_test() CASCADE`);
    }
}

describe("moving and copying between a project and its universe", () => {
    async function setup() {
        const universe = await UniversesController.createUniverse({ title: "U1" });
        const project = await ProjectsController.createProject({ title: "P1" });
        const scene = await testPrisma.structureNode.create({
            data: { projectId: project.id, type: "SCENE", title: "Scene 1" },
        });
        return { universe, project, scene };
    }

    async function relatedCharacter(projectId: string, sceneId: string) {
        const mara = await testPrisma.storyObject.create({ data: { projectId, type: "CHARACTER", name: "Mara" } });
        await testPrisma.relationship.create({
            data: { type: "APPEARS_IN", label: "from", fromObjectId: mara.id, toNodeId: sceneId },
        });
        await testPrisma.relationship.create({
            data: { type: "APPEARS_IN", label: "to", fromNodeId: sceneId, toObjectId: mara.id },
        });
        return mara;
    }

    it("carries a moved story object's relationships over to the world object", async () => {
        const { universe, project, scene } = await setup();
        const mara = await relatedCharacter(project.id, scene.id);

        const moved = await UniversesController.transferStoryObjectToUniverse(mara.id, universe.id);

        expect(await testPrisma.relationship.findMany({ orderBy: { label: "asc" } })).toMatchObject([
            { fromWorldObjectId: moved.id, fromObjectId: null, toNodeId: scene.id },
            { fromNodeId: scene.id, toWorldObjectId: moved.id, toObjectId: null },
        ]);
    });

    it("leaves everything as it was when a move fails at its last step", async () => {
        const { universe, project, scene } = await setup();
        const mara = await relatedCharacter(project.id, scene.id);
        const before = await testPrisma.relationship.findMany({ orderBy: { label: "asc" } });

        await whileRefusing("DELETE", "StoryObject", async () => {
            await expect(UniversesController.transferStoryObjectToUniverse(mara.id, universe.id)).rejects.toThrow("refused for test");
        });

        expect(await testPrisma.worldObject.count()).toBe(0);
        expect(await testPrisma.relationship.findMany({ orderBy: { label: "asc" } })).toEqual(before);
    });

    it("leaves no story object behind when a copy fails on its relationships", async () => {
        const { universe, project, scene } = await setup();
        const reyes = await UniversesController.createWorldObject({ universeId: universe.id, type: "CHARACTER", name: "Reyes" });
        await testPrisma.relationship.create({
            data: { type: "APPEARS_IN", fromWorldObjectId: reyes.id, toNodeId: scene.id },
        });

        await whileRefusing("INSERT", "Relationship", async () => {
            await expect(UniversesController.copyWorldObjectToProject(reyes.id, project.id)).rejects.toThrow("refused for test");
        });

        expect(await testPrisma.storyObject.count()).toBe(0);
    });
});
