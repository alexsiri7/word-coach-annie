import { prisma } from "@/lib/db";
import { sanitizeInput } from "@/lib/sanitize-server";
import { NotFoundError, UserFacingError } from "@/lib/controllers/errors";
import { RelationshipType, hasExactlyOneEndpoint } from "@/schemas/relationships";

export type RelationshipEntity = { id: string; name: string; entityType: string } | null;

const nodeSelect = { select: { id: true, title: true, type: true } } as const;
const objectSelect = { select: { id: true, name: true, type: true } } as const;

export const relationshipInclude = {
  fromNode: nodeSelect,
  fromObject: objectSelect,
  fromWorldObject: objectSelect,
  toNode: nodeSelect,
  toObject: objectSelect,
  toWorldObject: objectSelect,
} as const;

export const VALID_RELATIONSHIP_TYPES = RelationshipType.options;

export function resolveEntity(
  node: { id: string; title: string; type: string } | null | undefined,
  obj: { id: string; name: string; type: string } | null | undefined,
  worldObj: { id: string; name: string; type: string } | null | undefined,
): RelationshipEntity {
  if (node) return { id: node.id, name: node.title, entityType: node.type };
  if (obj) return { id: obj.id, name: obj.name, entityType: obj.type };
  if (worldObj) return { id: worldObj.id, name: worldObj.name, entityType: worldObj.type };
  return null;
}

/** Resolves an object id to a local story object, or failing that to a world object in the project's linked universe. */
export async function resolveObjectId(
  objectId: string,
  fieldName: string,
  projectId: string,
  universeId: string | null,
): Promise<{ objectId?: string; worldObjectId?: string }> {
  const storyObj = await prisma.storyObject.findFirst({ where: { id: objectId, projectId } });
  if (storyObj) return { objectId };
  if (universeId) {
    const worldObj = await prisma.worldObject.findFirst({ where: { id: objectId, universeId } });
    if (!worldObj) throw new NotFoundError(`${fieldName} not found in this project or linked universe`);
    return { worldObjectId: objectId };
  }
  throw new NotFoundError(`${fieldName} not found in this project`);
}

function isValidRelationshipType(type: string): type is (typeof VALID_RELATIONSHIP_TYPES)[number] {
  return (VALID_RELATIONSHIP_TYPES as readonly string[]).includes(type);
}

export type CreateRelationshipParams = {
  projectId: string;
  type: string;
  fromNodeId?: string;
  fromObjectId?: string;
  toNodeId?: string;
  toObjectId?: string;
  label?: string;
};

export interface UpdateRelationshipParams {
  type?: string;
  label?: string;
}

export interface RelationshipOwnerLookup {
  projectId?: string;
  universeId?: string;
}

export class RelationshipsController {
  /**
   * Look up which project or universe owns a relationship.
   * Returns `null` if the relationship does not exist, or `{}` if orphaned.
   */
  static async getOwner(relationshipId: string): Promise<RelationshipOwnerLookup | null> {
    const rel = await prisma.relationship.findUnique({
      where: { id: relationshipId },
      select: {
        fromNode: { select: { projectId: true } },
        toNode: { select: { projectId: true } },
        fromObject: { select: { projectId: true } },
        toObject: { select: { projectId: true } },
        fromWorldObject: { select: { universeId: true } },
        toWorldObject: { select: { universeId: true } },
      },
    });
    if (!rel) return null;

    const projectId =
      rel.fromNode?.projectId ??
      rel.toNode?.projectId ??
      rel.fromObject?.projectId ??
      rel.toObject?.projectId;
    if (projectId) return { projectId };

    const universeId =
      rel.fromWorldObject?.universeId ??
      rel.toWorldObject?.universeId;
    if (universeId) return { universeId };

    return {};
  }

  static async listByProject(projectId: string) {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, universeId: true },
    });
    if (!project) throw new NotFoundError("Project not found");

    const [nodes, objects] = await Promise.all([
      prisma.structureNode.findMany({
        where: { projectId },
        select: { id: true },
      }),
      prisma.storyObject.findMany({
        where: { projectId },
        select: { id: true },
      }),
    ]);

    const nodeIds = nodes.map((n) => n.id);
    const objectIds = objects.map((o) => o.id);

    return prisma.relationship.findMany({
      where: {
        OR: [
          { fromNodeId: { in: nodeIds } },
          { fromObjectId: { in: objectIds } },
          { toNodeId: { in: nodeIds } },
          { toObjectId: { in: objectIds } },
          ...(project.universeId
            ? [
                { fromWorldObject: { universeId: project.universeId } },
                { toWorldObject: { universeId: project.universeId } },
              ]
            : []),
        ],
      },
      include: relationshipInclude,
      orderBy: { createdAt: "desc" },
    });
  }

  static async getById(relationshipId: string) {
    const relationship = await prisma.relationship.findUnique({
      where: { id: relationshipId },
      include: relationshipInclude,
    });
    if (!relationship) throw new NotFoundError("Relationship not found");
    return relationship;
  }

  static async create(params: CreateRelationshipParams) {
    const { projectId, type, fromNodeId, fromObjectId, toNodeId, toObjectId, label } = params;

    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, universeId: true },
    });
    if (!project) throw new NotFoundError("Project not found");

    if (!isValidRelationshipType(type)) {
      throw new UserFacingError(
        `Invalid type. Must be one of: ${VALID_RELATIONSHIP_TYPES.join(", ")}`
      );
    }

    if (!hasExactlyOneEndpoint(fromNodeId, fromObjectId)) {
      throw new UserFacingError("Exactly one from-field must be provided (fromNodeId or fromObjectId)");
    }

    if (!hasExactlyOneEndpoint(toNodeId, toObjectId)) {
      throw new UserFacingError("Exactly one to-field must be provided (toNodeId or toObjectId)");
    }

    if (fromNodeId) {
      const node = await prisma.structureNode.findFirst({
        where: { id: fromNodeId, projectId },
        select: { id: true },
      });
      if (!node) throw new NotFoundError("fromNodeId not found in this project");
    }

    if (toNodeId) {
      const node = await prisma.structureNode.findFirst({
        where: { id: toNodeId, projectId },
        select: { id: true },
      });
      if (!node) throw new NotFoundError("toNodeId not found in this project");
    }

    const from = fromObjectId
      ? await resolveObjectId(fromObjectId, "fromObjectId", projectId, project.universeId)
      : {};
    const to = toObjectId
      ? await resolveObjectId(toObjectId, "toObjectId", projectId, project.universeId)
      : {};

    return prisma.relationship.create({
      data: {
        type,
        ...(label !== undefined && { label: sanitizeInput(label) }),
        ...(fromNodeId && { fromNodeId }),
        ...(from.objectId && { fromObjectId: from.objectId }),
        ...(from.worldObjectId && { fromWorldObjectId: from.worldObjectId }),
        ...(toNodeId && { toNodeId }),
        ...(to.objectId && { toObjectId: to.objectId }),
        ...(to.worldObjectId && { toWorldObjectId: to.worldObjectId }),
      },
      include: relationshipInclude,
    });
  }

  static async update(relationshipId: string, params: UpdateRelationshipParams) {
    const { type, label } = params;

    if (type !== undefined && !isValidRelationshipType(type)) {
      throw new UserFacingError(
        `Invalid type. Must be one of: ${VALID_RELATIONSHIP_TYPES.join(", ")}`
      );
    }

    const data: Record<string, unknown> = {};
    if (type !== undefined) data.type = type;
    if (label !== undefined) data.label = sanitizeInput(label);

    if (Object.keys(data).length === 0) {
      throw new UserFacingError("No valid fields to update");
    }

    return prisma.relationship.update({
      where: { id: relationshipId },
      data,
      include: relationshipInclude,
    });
  }

  static async delete(relationshipId: string) {
    const existing = await prisma.relationship.findUnique({
      where: { id: relationshipId },
      include: {
        fromNode: { select: { title: true } },
        fromObject: { select: { name: true } },
        fromWorldObject: { select: { name: true } },
        toNode: { select: { title: true } },
        toObject: { select: { name: true } },
        toWorldObject: { select: { name: true } },
      },
    });
    if (!existing) throw new NotFoundError("Relationship not found");

    const fromName = existing.fromNode?.title || existing.fromObject?.name || existing.fromWorldObject?.name || "?";
    const toName = existing.toNode?.title || existing.toObject?.name || existing.toWorldObject?.name || "?";

    await prisma.relationship.delete({ where: { id: relationshipId } });

    return {
      deleted: true as const,
      id: relationshipId,
      description: `${fromName} ${existing.type} ${toName}`,
    };
  }

  static async getProjectGraph(projectId: string) {
    const [structureNodes, storyObjects] = await Promise.all([
      prisma.structureNode.findMany({
        where: { projectId },
        select: { id: true, title: true, type: true },
      }),
      prisma.storyObject.findMany({
        where: { projectId },
        select: { id: true, name: true, type: true },
      }),
    ]);

    const nodeIds = structureNodes.map((n) => n.id);
    const objectIds = storyObjects.map((o) => o.id);

    const relationships = await prisma.relationship.findMany({
      where: {
        OR: [
          { fromNodeId: { in: nodeIds } },
          { fromObjectId: { in: objectIds } },
          { toNodeId: { in: nodeIds } },
          { toObjectId: { in: objectIds } },
        ],
      },
      select: {
        id: true,
        type: true,
        label: true,
        fromNodeId: true,
        fromObjectId: true,
        toNodeId: true,
        toObjectId: true,
      },
    });

    const nodes = [
      ...structureNodes.map((n) => ({
        id: n.id,
        label: n.title,
        type: "structureNode" as const,
        entityType: n.type,
      })),
      ...storyObjects.map((o) => ({
        id: o.id,
        label: o.name,
        type: "storyObject" as const,
        entityType: o.type,
      })),
    ];

    const edges = relationships.map((r) => ({
      id: r.id,
      source: r.fromNodeId ?? r.fromObjectId ?? "",
      target: r.toNodeId ?? r.toObjectId ?? "",
      type: r.type,
      label: r.label,
    }));

    return { nodes, edges };
  }
}
