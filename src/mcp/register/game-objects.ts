import { logToolError, mcpRun, toolError, type McpResult } from "@/mcp/tool-errors";
import { GameObjectsController } from "@/lib/controllers/game-objects";
import { assertProjectOwner as verifyProjectOwnership } from "@/lib/ownership";
import { getPlaytestLog, getPuzzleReport, listPlaytestSessions } from "@/lib/game/playtest-logs";
import {
    listGameObjectsSpec,
    getGameObjectSpec,
    saveGameObjectSpec,
    deleteGameObjectSpec,
    renameGameObjectSpec,
    previewConversationSpec,
    lintGameSpec,
    exportGameSpec,
    listPlaytestSessionsSpec,
    getPlaytestLogSpec,
    getPuzzleReportSpec,
} from "@/lib/ai/tool-catalog/game-objects";
import { registerTool, type RegisterContext } from "./register-tool";

async function mcpRunTextOrJson(
    logLabel: string,
    errorPrefix: string,
    fn: () => Promise<unknown>,
): Promise<McpResult> {
    try {
        const result = await fn();
        const text = typeof result === "string" ? result : JSON.stringify(result, null, 2);
        return { content: [{ type: "text", text }] };
    } catch (e) {
        logToolError(logLabel, e);
        return toolError(errorPrefix, e);
    }
}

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

    registerTool(ctx, lintGameSpec, async ({ projectId }) =>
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

    registerTool(ctx, listPlaytestSessionsSpec, async ({ projectId, limit, game }) =>
        mcpRun("list_playtest_sessions", "Error listing playtest sessions", async () => {
            await verifyProjectOwnership(projectId, userId);
            await GameObjectsController.assertGameProject(projectId, "Playtest logs");
            return listPlaytestSessions({ limit, game });
        }));

    registerTool(ctx, getPlaytestLogSpec, async ({ projectId, session, format, game }) =>
        mcpRunTextOrJson("get_playtest_log", "Error fetching playtest log", async () => {
            await verifyProjectOwnership(projectId, userId);
            await GameObjectsController.assertGameProject(projectId, "Playtest logs");
            return getPlaytestLog({ session, format, game });
        }));

    registerTool(ctx, getPuzzleReportSpec, async ({ projectId, site, days, format }) =>
        mcpRunTextOrJson("get_puzzle_report", "Error fetching puzzle report", async () => {
            await verifyProjectOwnership(projectId, userId);
            await GameObjectsController.assertGameProject(projectId, "Puzzle reports");
            return getPuzzleReport({ site, days, format });
        }));
}
