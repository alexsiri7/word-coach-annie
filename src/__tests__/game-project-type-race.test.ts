// A game object save racing a change of the project's type (#1502): the change counts the
// project's game objects, then writes the type, and a save landing between the two must not
// leave a project that is not a game holding game objects.
import { describe, it, expect, vi } from "vitest";

const race = vi.hoisted(() => ({ afterCount: undefined as (() => Promise<void>) | undefined }));

// Every Prisma operation, in or out of a transaction, passes through the connection retry,
// so it is where a save can be made to land right after the type change's count.
vi.mock("@/lib/db-retry", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/lib/db-retry")>();
    return {
        ...actual,
        withConnectionRetry: async <T>(run: () => Promise<T>, context: { model?: string; operation?: string }) => {
            const result = await actual.withConnectionRetry(run, context);
            const afterCount = race.afterCount;
            if (afterCount && context.model === "GameObject" && context.operation === "count") {
                race.afterCount = undefined;
                await afterCount();
            }
            return result;
        },
    };
});
vi.mock("@/lib/api-auth", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/lib/api-auth")>();
    return { ...actual, getCurrentUserId: vi.fn(() => null as string | null) };
});
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
vi.mock("@/lib/storage/object-storage", async (importOriginal) =>
    (await import("./game-acceptance")).fakeStorage(await importOriginal()));

import { prisma } from "@/lib/db";
import { GameObjectsController } from "@/lib/controllers/game-objects";
import { ProjectsController } from "@/lib/controllers/projects";
import { connectGame, newGameProject } from "./game-acceptance";

describe("changing a game project's type while a game object is saved", () => {
    it("never leaves a project that is not a game holding game objects", async () => {
        const projectId = await newGameProject(await connectGame(), "Empty");
        let save: Promise<unknown> | undefined;
        race.afterCount = async () => {
            save = GameObjectsController.save(projectId, "flag", { id: "lamp-on" });
            // A database that holds the save until the type change commits would deadlock
            // an await here, so the save is given a moment rather than awaited.
            await Promise.race([save.catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 500))]);
        };

        const change = await ProjectsController.updateProject(projectId, { projectType: "FICTION" }).then(() => "ok", String);
        const saved = await save?.then(() => "ok", String);

        const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { projectType: true } });
        const objects = await prisma.gameObject.count({ where: { projectId } });
        expect(save).toBeDefined();
        expect({ change, saved, holdsObjectsOutsideAGame: project.projectType !== "GAME" && objects > 0 })
            .toMatchObject({ holdsObjectsOutsideAGame: false });
    });
});
