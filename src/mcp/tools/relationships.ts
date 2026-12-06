import { mcpCache } from "@/lib/cache";
import {
    RelationshipsController,
    relationshipInclude,
    resolveEntity,
    resolveObjectId,
    type CreateRelationshipParams,
} from "@/lib/controllers/relationships";

export { relationshipInclude, resolveObjectId };

export async function listRelationships(projectId: string) {
    return mcpCache.getOrSet(
        `relationships:${projectId}`,
        async () => {
            const relationships = await RelationshipsController.listByProject(projectId);

            return {
                relationships: relationships.map((r) => ({
                    id: r.id,
                    type: r.type,
                    label: r.label,
                    from: resolveEntity(r.fromNode, r.fromObject, r.fromWorldObject),
                    to: resolveEntity(r.toNode, r.toObject, r.toWorldObject),
                })),
                total: relationships.length,
            };
        },
    );
}

export async function createRelationship(params: CreateRelationshipParams) {
    const relationship = await RelationshipsController.create(params);

    mcpCache.delete(`relationships:${params.projectId}`);
    mcpCache.delete(`projectSummary:${params.projectId}`);

    return {
        id: relationship.id,
        type: relationship.type,
        label: relationship.label,
        from: resolveEntity(relationship.fromNode, relationship.fromObject, relationship.fromWorldObject),
        to: resolveEntity(relationship.toNode, relationship.toObject, relationship.toWorldObject),
    };
}

export async function deleteRelationship(relationshipId: string) {
    const result = await RelationshipsController.delete(relationshipId);

    mcpCache.invalidatePrefix("relationships:");
    mcpCache.invalidatePrefix("projectSummary:");

    return result;
}
