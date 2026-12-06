import { mcpRun } from "@/mcp/tool-errors";
import { GameObjectsController } from "@/lib/controllers/game-objects";
import { assertProjectOwner as verifyProjectOwnership } from "@/lib/ownership";
import {
    listGameObjectsSpec,
    getGameObjectSpec,
    saveGameObjectSpec,
    deleteGameObjectSpec,
    renameGameObjectSpec,
    previewConversationSpec,
    lintGameSpec,
    exportGameSpec,
} from "@/lib/ai/tool-catalog/game-objects";
import { registerTool, type RegisterContext } from "./register-tool";

export function registerGameObjectTools(ctx: RegisterContext): void {
    const { userId } = ctx;

    registerTool(ctx, listGameObjectsSpec, async ({ projectId, kind }) =>
        mcpRun("list_game_objects", "Error listing game objects", async () => {
            await verifyProjectOwnership(projectId, userId);
            return { objects: await GameObjectsController.list(projectId, kind) };
        }));

    registerTool(ctx, getGameObjectSpec, async ({ projectId, kind, id }) =>
        mcpRun("get_game_object", "Error reading game object", async () => {
            await verifyProjectOwnership(projectId, userId);
            return GameObjectsController.get(projectId, kind, id);
        }));

    registerTool(ctx, saveGameObjectSpec, async ({ projectId, kind, object }) =>
        mcpRun("save_game_object", "Error saving game object", async () => {
            await verifyProjectOwnership(projectId, userId);
            return GameObjectsController.save(projectId, kind, object);
        }));

    registerTool(ctx, deleteGameObjectSpec, async ({ projectId, kind, id, confirm }) =>
        mcpRun("delete_game_object", "Error deleting game object", async () => {
            await verifyProjectOwnership(projectId, userId);
            return GameObjectsController.delete(projectId, kind, id, confirm);
        }));

    registerTool(ctx, renameGameObjectSpec, async ({ projectId, kind, id, newId }) =>
        mcpRun("rename_game_object", "Error renaming game object", async () => {
            await verifyProjectOwnership(projectId, userId);
            return GameObjectsController.rename(projectId, kind, id, newId);
        }));

    registerTool(ctx, lintGameSpec,async ({ projectId }) =>
        mcpRun("lint_game", "Error linting game", async () => {
            await verifyProjectOwnership(projectId, userId);
            return GameObjectsController.lint(projectId);
        }));

    registerTool(ctx, exportGameSpec, async ({ projectId }) =>
        mcpRun("export_game", "Error exporting game", async () => {
            await verifyProjectOwnership(projectId, userId);
            return GameObjectsController.exportGame(projectId);
        }));

    registerTool(ctx, previewConversationSpec, async ({ projectId, conversationId, steps, state }) =>
        mcpRun("preview_conversation", "Error previewing conversation", async () => {
            await verifyProjectOwnership(projectId, userId);
            return GameObjectsController.preview(projectId, conversationId, steps, state?.items);
        }));
}
