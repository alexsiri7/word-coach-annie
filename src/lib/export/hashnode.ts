import { prisma } from "@/lib/db";
import { htmlToMarkdown } from "@/lib/html-to-markdown";
import { buildOutlineTree, type OutlineNode } from "@/lib/outline-tree";
import { UserFacingError } from "@/lib/controllers/errors";

function hasScene(nodes: OutlineNode[]): boolean {
  for (const node of nodes) {
    if (node.type === "SCENE" || hasScene(node.children)) return true;
  }
  return false;
}

function findNode(nodes: OutlineNode[], nodeId: string): OutlineNode | null {
  for (const node of nodes) {
    if (node.id === nodeId) return node;
    const found = findNode(node.children, nodeId);
    if (found) return found;
  }
  return null;
}

function collectMarkdown(node: OutlineNode): string[] {
  const result: string[] = [];
  if (node.type === "SCENE" && node.content) {
    const md = htmlToMarkdown(node.content);
    if (md) result.push(md);
  } else if (node.children.length > 0 && (node.type === "CHAPTER" || node.type === "PART")) {
    result.push(`# ${node.title}\n`);
    for (let i = 0; i < node.children.length; i++) {
      if (i > 0) result.push("\n\n---\n\n");
      result.push(...collectMarkdown(node.children[i]));
    }
  }
  return result;
}

export async function exportHashnode(projectId: string, nodeId?: string): Promise<string> {
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { id: true } });
  if (!project) throw new UserFacingError("Project not found");

  const outline = await buildOutlineTree(projectId);

  let targetNodes: OutlineNode[];
  if (nodeId) {
    const found = findNode(outline, nodeId);
    targetNodes = found ? [found] : [];
  } else {
    if (!hasScene(outline)) return "";
    targetNodes = outline;
  }

  const lines: string[] = [];

  for (const node of targetNodes) {
    if (node.type === "CHAPTER" || (nodeId && node.id === nodeId)) {
      lines.push("---");
      // JSON strings are valid YAML double-quoted scalars, so quotes and
      // newlines in user text cannot break out into new front-matter keys.
      lines.push(`title: ${JSON.stringify(node.title)}`);
      if (node.synopsis) lines.push(`description: ${JSON.stringify(node.synopsis)}`);
      lines.push("---");
      lines.push("");
    }

    lines.push(...collectMarkdown(node));
    lines.push("\n\n");
  }

  return lines.join("\n").trim();
}
