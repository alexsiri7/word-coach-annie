import React from "react";
import {
  renderToBuffer,
  Document,
  Page,
  Text,
  View,
  StyleSheet,
} from "@react-pdf/renderer";
import { prisma } from "@/lib/db";
import { buildOutlineTree, type OutlineNode } from "@/lib/outline-tree";
import { sceneHtmlToPlainText } from "@/lib/scene-text";
import { NotFoundError } from "@/lib/controllers/errors";
import { sanitizeExportFilename } from "./markdown";

const styles = StyleSheet.create({
  page: { padding: 50, fontFamily: "Helvetica", fontSize: 12 },
  titlePage: {
    padding: 50,
    fontFamily: "Helvetica",
    display: "flex",
    justifyContent: "center",
    alignItems: "center",
  },
  title: { fontSize: 28, marginBottom: 20, textAlign: "center" },
  author: {
    fontSize: 16,
    color: "#666",
    textAlign: "center",
  },
  partTitle: { fontSize: 20, marginTop: 30, marginBottom: 15 },
  chapterTitle: { fontSize: 16, marginTop: 20, marginBottom: 10 },
  body: { fontSize: 12, lineHeight: 1.6, marginBottom: 8 },
});

function renderOutlineNodes(nodes: OutlineNode[]): React.JSX.Element[] {
  const elements: React.JSX.Element[] = [];

  function walk(node: OutlineNode) {
    if (node.type === "PART") {
      elements.push(
        <Text key={`part-${node.id}`} style={styles.partTitle}>
          {node.title}
        </Text>
      );
      for (const child of node.children) walk(child);
    } else if (node.type === "CHAPTER") {
      elements.push(
        <Text key={`ch-${node.id}`} style={styles.chapterTitle}>
          {node.title}
        </Text>
      );
      for (const child of node.children) walk(child);
    } else if (node.type === "SCENE" && node.content) {
      const text = sceneHtmlToPlainText(node.content);
      if (text) {
        elements.push(
          <Text key={`scene-${node.id}`} style={styles.body}>
            {text}
          </Text>
        );
      }
    }
  }

  for (const node of nodes) walk(node);
  return elements;
}

export async function exportProjectPdf(
  projectId: string,
  options: { excludeOutlineScenes?: boolean } = {},
): Promise<{ buffer: Uint8Array; filename: string }> {
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) throw new NotFoundError("Project not found");

  const outline = await buildOutlineTree(projectId, {
    excludeOutlineScenes: options.excludeOutlineScenes,
  });
  const contentElements = renderOutlineNodes(outline);

  const buffer = await renderToBuffer(
    <Document>
      <Page size="A4" style={styles.titlePage}>
        <View>
          <Text style={styles.title}>{project.title}</Text>
          {project.author && (
            <Text style={styles.author}>{project.author}</Text>
          )}
        </View>
      </Page>
      <Page size="A4" style={styles.page}>
        {contentElements}
      </Page>
    </Document>
  );

  return {
    buffer: new Uint8Array(buffer),
    filename: `${sanitizeExportFilename(project.title)}.pdf`,
  };
}
