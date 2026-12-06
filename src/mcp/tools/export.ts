import { mcpCache } from "@/lib/cache";
import { ExportController } from "@/lib/controllers/export";
import { ProjectsController } from "@/lib/controllers/projects";
import type { MarkdownOptions } from "@/lib/html-to-markdown";

export function exportManuscript(projectId: string, options: MarkdownOptions = {}): Promise<string> {
    return ExportController.exportManuscript(projectId, options);
}

export function exportStoryBible(projectId: string): Promise<string> {
    return ExportController.exportStoryBible(projectId);
}

export function exportHashnode(projectId: string, nodeId?: string): Promise<string> {
    return ExportController.exportHashnode(projectId, nodeId);
}

export async function getProjectSummary(projectId: string) {
    return mcpCache.getOrSet(
        `projectSummary:${projectId}`,
        () => ProjectsController.getProjectSummary(projectId),
    );
}

export function exportUniverse(universeId: string): Promise<string> {
    return ExportController.exportUniverse(universeId);
}
