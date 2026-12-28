import { ConflictError, StructureController, toNodeSummary, type OutlineNode } from "@/lib/controllers/structure";
import { trace } from "@opentelemetry/api";
import { mcpCache } from "@/lib/cache";
import { computeContentHash, StaleWriteError, verifyContentHash } from "@/mcp/content-hash";
import {
    deleteBeatAt,
    flattenToParagraphs,
    insertBeatAfter,
    paragraphHash,
    replaceParagraph,
    sceneContentHash,
} from "@/lib/scene-document";
import type { SceneBlock } from "@/lib/types";

/** Invalidate caches affected by structure/content changes. */
function invalidateStructureCaches(projectId?: string) {
    if (projectId) {
        mcpCache.delete(`outline:${projectId}`);
        mcpCache.delete(`projectSummary:${projectId}`);
    } else {
        mcpCache.invalidatePrefix("outline:");
        mcpCache.invalidatePrefix("projectSummary:");
    }
    mcpCache.invalidatePrefix("projects:");
}

function nodeContentHash(node: { title: string; synopsis: string; status: string }): string {
    return computeContentHash(node.title, node.synopsis, node.status);
}

function addHashesToOutline(nodes: OutlineNode[]): (OutlineNode & { contentHash: string })[] {
    return nodes.map(node => ({
        ...node,
        contentHash: nodeContentHash(node),
        children: addHashesToOutline(node.children),
    }));
}

export async function getOutline(projectId: string) {
    const nodes = await mcpCache.getOrSet(
        `outline:${projectId}`,
        () => StructureController.getOutline(projectId),
    );
    return addHashesToOutline(nodes);
}

export async function createNode(params: {
    projectId: string;
    type: string;
    title: string;
    parentId?: string;
    synopsis?: string;
    status?: string;
    insertAfterIndex?: number;
}) {
    const result = await StructureController.createNode(params);
    invalidateStructureCaches(params.projectId);
    return result;
}

export async function updateNode(
    nodeId: string,
    data: {
        title?: string;
        synopsis?: string;
        status?: string;
        orderIndex?: number;
        parentId?: string | null;
    },
    contentHash?: string
) {
    if (contentHash !== undefined) {
        const current = await StructureController.getNode(nodeId);
        verifyContentHash(contentHash, nodeContentHash(current), "get_outline");
    }
    const node = await StructureController.updateNode(nodeId, data);
    invalidateStructureCaches();
    return toNodeSummary(node);
}

export async function deleteNode(nodeId: string) {
    const result = await StructureController.deleteNode(nodeId);
    invalidateStructureCaches();
    return result;
}

export async function readSceneContent(nodeId: string) {
    const raw = await mcpCache.getOrSet(
        `sceneContent:${nodeId}`,
        () => StructureController.readSceneContent(nodeId),
    );
    const paragraphs = flattenToParagraphs(raw.blocks).map((p) => ({
        index: p.index,
        type: p.type,
        content: p.content,
        contentHash: paragraphHash(p),
    }));
    return {
        ...raw,
        contentHash: sceneContentHash(raw.content),
        paragraphs,
    };
}

/** Runs a scene write, dropping the scene cache on conflict before reporting StaleWriteError, and dropping scene caches on success. */
async function writeScene<T>(nodeId: string, write: () => Promise<T>): Promise<T> {
    let result: T;
    try {
        result = await write();
    } catch (e) {
        if (e instanceof ConflictError) {
            mcpCache.delete(`sceneContent:${nodeId}`);
            throw new StaleWriteError("read_scene_content");
        }
        throw e;
    }
    mcpCache.delete(`sceneContent:${nodeId}`);
    invalidateStructureCaches();
    return result;
}

function paragraphGuard(index: number, paragraphContentHash?: string) {
    return paragraphContentHash === undefined ? undefined : { index, contentHash: paragraphContentHash };
}

export async function updateParagraph(
    nodeId: string,
    index: number,
    content: string,
    paragraphContentHash?: string,
    sceneContentHash?: string,
) {
    return writeScene(nodeId, () => StructureController.editScene(
        nodeId,
        (blocks) => replaceParagraph(blocks, index, content),
        { sceneContentHash, paragraph: paragraphGuard(index, paragraphContentHash) },
    ));
}

export async function deleteBeat(
    nodeId: string,
    index: number,
    paragraphContentHash?: string,
    sceneContentHash?: string,
) {
    return writeScene(nodeId, () => StructureController.editScene(
        nodeId,
        (blocks) => deleteBeatAt(blocks, index),
        { sceneContentHash, paragraph: paragraphGuard(index, paragraphContentHash) },
    ));
}

export async function insertBeat(
    nodeId: string,
    afterParagraphIndex: number,
    beatContent: string,
    sceneContentHash: string,
) {
    return writeScene(nodeId, () => StructureController.editScene(
        nodeId,
        (blocks) => insertBeatAfter(blocks, afterParagraphIndex, beatContent),
        { sceneContentHash },
    ));
}

export async function writeSceneContent(nodeId: string, content: string, contentHash?: string) {
    return writeScene(nodeId, () => StructureController.writeSceneContent(nodeId, content, contentHash));
}

export async function writeSceneContentFromBlocks(
    nodeId: string,
    blocks: SceneBlock[],
    contentHash?: string
) {
    return writeScene(nodeId, () => StructureController.writeSceneContentFromBlocks(nodeId, blocks, contentHash));
}

export async function getSceneVersions(nodeId: string, limit: number = 20) {
    return StructureController.getSceneVersions(nodeId, limit);
}

export async function restoreSceneVersion(nodeId: string, versionId: string) {
    const result = await StructureController.restoreSceneVersion(nodeId, versionId);
    mcpCache.delete(`sceneContent:${nodeId}`);
    invalidateStructureCaches();
    return result;
}

export async function addAnnotation(nodeId: string, content: string, range: string = "", selectedText: string | null = null) {
    const result = await StructureController.addAnnotation(nodeId, content, range, selectedText);
    mcpCache.delete(`sceneContent:${nodeId}`);
    return result;
}

export async function updateAnnotation(annotationId: string, data: { content?: string; resolved?: boolean }) {
    const result = await StructureController.updateAnnotation(annotationId, data);
    mcpCache.delete(`sceneContent:${result.nodeId}`);
    return result;
}

export async function deleteAnnotation(annotationId: string) {
    const result = await StructureController.deleteAnnotation(annotationId);
    mcpCache.delete(`sceneContent:${result.nodeId}`);
    return result;
}

export async function resolveAnnotation(annotationId: string, resolved: boolean) {
    const result = await StructureController.resolveAnnotation(annotationId, resolved);
    mcpCache.delete(`sceneContent:${result.nodeId}`);
    return result;
}

export async function batchCreateNodes(
    projectId: string,
    nodes: Array<{
        type: string;
        title: string;
        parentId?: string;
        synopsis?: string;
        status?: string;
    }>
) {
    const span = trace.getActiveSpan();
    span?.setAttribute("batch.size", nodes.length);
    span?.setAttribute("batch.operation", "create_nodes");
    const result = await StructureController.batchCreateNodes(projectId, nodes);
    span?.setAttribute("batch.total_created", result.totalCreated ?? 0);
    span?.setAttribute("batch.total_errors", result.totalErrors ?? 0);
    invalidateStructureCaches(projectId);
    return result;
}

export async function batchUpdateNodes(
    updates: Array<{
        nodeId: string;
        title?: string;
        synopsis?: string;
        status?: string;
        orderIndex?: number;
        parentId?: string | null;
    }>
) {
    const span = trace.getActiveSpan();
    span?.setAttribute("batch.size", updates.length);
    span?.setAttribute("batch.operation", "update_nodes");
    const result = await StructureController.batchUpdateNodes(updates);
    span?.setAttribute("batch.total_updated", result.totalUpdated ?? 0);
    span?.setAttribute("batch.total_errors", result.totalErrors ?? 0);
    invalidateStructureCaches();
    return result;
}

export async function batchDeleteNodes(nodeIds: string[]) {
    const span = trace.getActiveSpan();
    span?.setAttribute("batch.size", nodeIds.length);
    span?.setAttribute("batch.operation", "delete_nodes");
    const result = await StructureController.batchDeleteNodes(nodeIds);
    span?.setAttribute("batch.total_deleted", result.totalDeleted ?? 0);
    span?.setAttribute("batch.total_errors", result.totalErrors ?? 0);
    invalidateStructureCaches();
    return result;
}

export async function getOpenAnnotations(projectId?: string, userId?: string | null) {
    return StructureController.getOpenAnnotations(projectId, userId);
}
