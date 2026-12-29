"use client";

import { useState, useMemo, useEffect, useRef, useCallback } from "react";
import {
  List,
  X as XIcon,
  BookOpen,
  Clock,
  ArrowLeft,
  Flag,
  Download,
  MessageSquare,
  Plus,
  CheckSquare,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { ThemeToggle } from "@/components/theme-toggle";
import { ReportContentDialog } from "@/components/report-content-dialog";
import { useToast } from "@/components/ui/toast";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { sanitizeDisplayHtml } from "@/lib/sanitize-display";
import { downloadBlob } from "@/lib/download-blob";
import { apiPath } from "@/lib/api-path";
import { countSceneWords, stripBeats } from "@/lib/scene-text";
import type { Annotation, TextQuoteRange, WritingTask } from "@/lib/types";
import { resolveAnnotationRanges } from "@/lib/annotation-anchoring";

interface OutlineNode {
  id: string;
  type: string;
  title: string;
  orderIndex: number;
  parentId: string | null;
  children: OutlineNode[];
  content?: string;
}

interface Project {
  id: string;
  title: string;
  author: string;
  genre: string;
  synopsis: string;
}

interface ReaderViewProps {
  project: Project;
  outline: OutlineNode[];
  isOwner: boolean;
}

/** Count total words across all scenes */
function countWords(outline: OutlineNode[]): number {
  let count = 0;
  for (const node of outline) {
    if (node.type === "SCENE" && node.content) {
      count += countSceneWords(node.content);
    }
    count += countWords(node.children);
  }
  return count;
}

/** Estimate reading time in minutes (~250 wpm) */
function estimateReadingTime(words: number): number {
  return Math.max(1, Math.round(words / 250));
}

/** Collect chapters for TOC */
interface TocEntry {
  id: string;
  title: string;
  type: string;
  depth: number;
}

function collectTocEntries(nodes: OutlineNode[], depth: number = 0): TocEntry[] {
  const entries: TocEntry[] = [];
  for (const node of nodes) {
    if (node.type === "PART" || node.type === "CHAPTER") {
      entries.push({ id: node.id, title: node.title, type: node.type, depth });
      entries.push(...collectTocEntries(node.children, depth + 1));
    }
  }
  return entries;
}

function collectSceneNodes(nodes: OutlineNode[]): OutlineNode[] {
  const scenes: OutlineNode[] = [];
  for (const node of nodes) {
    if (node.type === "SCENE" && node.content && node.content !== "<p></p>") {
      scenes.push(node);
    }
    scenes.push(...collectSceneNodes(node.children));
  }
  return scenes;
}

const PREFIX_SUFFIX_LEN = 32;

function getTextOffset(container: HTMLElement, targetNode: Node, targetOffset: number): number {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let total = 0;
  let textNode: Text | null;
  while ((textNode = walker.nextNode() as Text | null)) {
    if (textNode === targetNode) return total + targetOffset;
    total += textNode.textContent?.length ?? 0;
  }
  return total;
}

/** Flatten every text node under `container` into one string, in document order. */
function collectTextSegments(container: HTMLElement): { nodes: { node: Text; start: number }[]; fullText: string } {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const nodes: { node: Text; start: number }[] = [];
  let fullText = "";
  let textNode: Text | null;
  while ((textNode = walker.nextNode() as Text | null)) {
    nodes.push({ node: textNode, start: fullText.length });
    fullText += textNode.textContent ?? "";
  }
  return { nodes, fullText };
}

/**
 * Map a character offset (into the flattened text produced by
 * `collectTextSegments`) back onto a {node, offset} boundary.
 *
 * `preferEnd` mirrors the asymmetry a range needs at its two ends: a start
 * boundary should land in the first node whose span extends past the
 * offset, while an end boundary should land in the first node whose span
 * reaches (or passes) the offset — otherwise an end offset sitting exactly
 * on a node boundary would spill into the next node.
 */
function mapOffsetToNode(
  nodes: { node: Text; start: number }[],
  offset: number,
  preferEnd: boolean
): { node: Text; offset: number } | null {
  for (const { node, start } of nodes) {
    const length = node.textContent?.length ?? 0;
    const end = start + length;
    if (preferEnd ? end >= offset : end > offset) {
      return { node, offset: offset - start };
    }
  }
  return null;
}

/**
 * Highlight every resolvable annotation's selected text inside `container`
 * by wrapping each match in a `<mark>`.
 *
 * All matches are resolved up front against ONE unmutated flattening of the
 * container's text (see resolveAnnotationRanges), then applied to the DOM
 * in descending start-offset order. Applying highest-offset-first matters:
 * each `Range.surroundContents` call splits text nodes only at/after its
 * own boundaries, so nodes/offsets for matches still pending (all at lower
 * offsets) are never invalidated by an insertion that already happened.
 * Recomputing the text/node list from a partially-highlighted DOM between
 * matches — the previous behavior — silently excludes already-wrapped text
 * from the search space and corrupts matching for every annotation
 * processed afterward, not just the one that happened to be wrapped first.
 */
function applyHighlights(container: HTMLElement, annotations: Annotation[]): void {
  const { nodes, fullText } = collectTextSegments(container);
  const resolved = resolveAnnotationRanges(fullText, annotations);

  for (const { id, start, end } of resolved) {
    const startBoundary = mapOffsetToNode(nodes, start, false);
    const endBoundary = mapOffsetToNode(nodes, end, true);
    if (!startBoundary || !endBoundary) continue;

    try {
      const range = document.createRange();
      range.setStart(startBoundary.node, startBoundary.offset);
      range.setEnd(endBoundary.node, endBoundary.offset);

      const mark = document.createElement("mark");
      mark.dataset.annotationId = id;
      mark.dataset.readerHighlight = "true";
      mark.className = "bg-yellow-200 dark:bg-yellow-900/50 border-b-2 border-yellow-500 cursor-pointer";

      range.surroundContents(mark);
    } catch {
      // Cannot wrap this selection — skip silently
    }
  }
}

/**
 * Remove only the highlight marks THIS component added (`data-reader-
 * highlight`). Annotations created natively in the editor get their
 * `<mark data-annotation-id>` baked directly into the persisted scene
 * content HTML — those must survive untouched here, both because they're
 * already correctly positioned and because re-deriving their location via
 * text-quote search would risk re-anchoring them to the wrong occurrence
 * (native annotations don't carry prefix/suffix context).
 */
function removeHighlights(container: HTMLElement): void {
  for (const mark of container.querySelectorAll("mark[data-reader-highlight]")) {
    const parent = mark.parentNode;
    if (!parent) continue;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    parent.removeChild(mark);
    parent.normalize();
  }
}

function AnnotationTooltip({
  annotation,
  position,
  onClose,
}: {
  annotation: Annotation;
  position: { x: number; y: number };
  onClose: () => void;
}) {
  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} />
      <div
        className="fixed z-50 w-72 bg-surface-raised border border-border rounded-lg shadow-xl p-3 text-sm"
        style={{
          left: Math.min(position.x, window.innerWidth - 300),
          top: position.y + 8,
        }}
      >
        <div className="text-text-secondary whitespace-pre-wrap leading-relaxed">
          {annotation.content}
        </div>
        {annotation.selectedText && (
          <div className="mt-2 bg-surface-sunken p-1.5 rounded text-xs text-text-muted italic border border-border-subtle">
            &quot;{annotation.selectedText}&quot;
          </div>
        )}
      </div>
    </>
  );
}

interface SelectionState {
  position: { x: number; y: number };
  sceneId: string;
  selectedText: string;
  prefix: string;
  suffix: string;
  mode: "buttons" | "comment" | "task";
}

function SelectionPopover({
  projectId,
  isOwner,
  onAnnotationCreated,
}: {
  projectId: string;
  isOwner: boolean;
  onAnnotationCreated: (sceneId: string, annotation: Annotation) => void;
}) {
  const [sel, setSel] = useState<SelectionState | null>(null);
  const commentRef = useRef<HTMLTextAreaElement>(null);
  const taskRef = useRef<HTMLInputElement>(null);
  const { error: toastError } = useToast();

  useEffect(() => {
    const handleMouseUp = () => {
      // Once the popover is in an editing mode (comment/task entry), the
      // document selection has already been collapsed by the
      // textarea/input's autoFocus — that's expected, not a reason to close
      // the popover. Without this guard, releasing the mouse on the Save
      // button (or anywhere else) sees a collapsed selection and clears
      // `sel` before the button's own click handler runs, silently
      // discarding whatever the user typed. Mirrors the same guard in
      // handleSelectionChange below.
      if (sel && sel.mode !== "buttons") return;
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed) {
        setSel(null);
        return;
      }
      const anchorEl =
        selection.anchorNode?.nodeType === Node.TEXT_NODE
          ? selection.anchorNode.parentElement
          : (selection.anchorNode as HTMLElement | null);
      const proseEl = anchorEl?.closest<HTMLElement>(".reader-prose");
      if (!proseEl) {
        setSel(null);
        return;
      }
      const sceneId = proseEl.dataset.nodeId;
      if (!sceneId) return;
      const selectedText = selection.toString().trim();
      if (!selectedText) return;
      const domRange = selection.getRangeAt(0);
      const rect = domRange.getBoundingClientRect();
      const startOff = getTextOffset(proseEl, domRange.startContainer, domRange.startOffset);
      const fullText = proseEl.textContent ?? "";
      const prefix = fullText.slice(Math.max(0, startOff - PREFIX_SUFFIX_LEN), startOff);
      const suffix = fullText.slice(startOff + selectedText.length, startOff + selectedText.length + PREFIX_SUFFIX_LEN);
      setSel({
        position: {
          x: rect.left + rect.width / 2,
          y: rect.bottom,
        },
        sceneId,
        selectedText,
        prefix,
        suffix,
        mode: "buttons",
      });
    };
    document.addEventListener("mouseup", handleMouseUp);
    return () => document.removeEventListener("mouseup", handleMouseUp);
  }, [sel]);

  useEffect(() => {
    if (!sel) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSel(null);
    };
    const handleSelectionChange = () => {
      if (sel.mode !== "buttons") return;
      const s = window.getSelection();
      if (!s || s.isCollapsed) setSel(null);
    };
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("selectionchange", handleSelectionChange);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("selectionchange", handleSelectionChange);
    };
  }, [sel]);

  const handleCommentSave = async () => {
    const text = commentRef.current?.value.trim();
    if (!text || !sel) return;
    try {
      const res = await fetch(apiPath`/api/nodes/${sel.sceneId}/annotations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content: text,
          range: JSON.stringify({
            type: "textQuote",
            selectedText: sel.selectedText,
            prefix: sel.prefix,
            suffix: sel.suffix,
          } satisfies TextQuoteRange),
          selectedText: sel.selectedText,
        }),
      });
      if (res.ok) {
        const annotation: Annotation = await res.json();
        onAnnotationCreated(sel.sceneId, annotation);
        setSel(null);
      } else {
        // Keep the popover open (with the typed text intact) so the user
        // can see something went wrong and retry, instead of the request
        // failing silently.
        console.error("Failed to add annotation", res.status, await res.text().catch(() => ""));
        toastError("Failed to add comment. Please try again.");
      }
    } catch (e) {
      console.error("Failed to add annotation", e);
      toastError("Failed to add comment. Please try again.");
    }
  };

  const handleTaskSave = async () => {
    const name = taskRef.current?.value.trim();
    if (!name || !sel) return;
    try {
      const res = await fetch("/api/writing-tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId,
          sceneId: sel.sceneId,
          name,
          whatIsNeeded: sel.selectedText,
        }),
      });
      if (res.ok) setSel(null);
    } catch (e) {
      console.error("Failed to create writing task", e);
    }
  };

  if (!sel) return null;

  return (
    <>
      <div className="fixed inset-0 z-40" onClick={() => setSel(null)} />
      <div
        className="fixed z-50 bg-surface-raised border border-border rounded-lg shadow-xl p-2 text-sm"
        style={{
          left: Math.min(sel.position.x - 60, window.innerWidth - 240),
          top: sel.position.y + 8,
        }}
      >
        {sel.mode === "buttons" && (
          <div className="flex gap-1">
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs gap-1"
              // Clicking this button targets an element outside the current
              // text selection, so the browser's default mousedown behavior
              // would collapse the selection before the click handler below
              // ever runs — preventDefault suppresses that collapse so the
              // selection (and this popover) survives into the click.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setSel((s) => s && { ...s, mode: "comment" })}
            >
              <MessageSquare className="h-3 w-3" /> Comment
            </Button>
            {isOwner && (
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs gap-1"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setSel((s) => s && { ...s, mode: "task" })}
              >
                <Plus className="h-3 w-3" /> Add task
              </Button>
            )}
          </div>
        )}
        {sel.mode === "comment" && (
          <div className="flex flex-col gap-2 w-64">
            <h4 className="font-medium text-xs text-text-secondary">Add Comment</h4>
            <Textarea
              ref={commentRef}
              placeholder="Type your comment..."
              className="text-sm min-h-[80px] w-full"
              autoFocus
            />
            <div className="flex justify-end gap-1">
              <Button size="sm" variant="ghost" onClick={() => setSel(null)}>
                Cancel
              </Button>
              <Button size="sm" onClick={handleCommentSave}>
                Save
              </Button>
            </div>
          </div>
        )}
        {sel.mode === "task" && (
          <div className="flex flex-col gap-2 w-64">
            <h4 className="font-medium text-xs text-text-secondary">Add Task</h4>
            <Input
              ref={taskRef}
              placeholder="Task name..."
              className="text-sm"
              autoFocus
            />
            <div className="flex justify-end gap-1">
              <Button size="sm" variant="ghost" onClick={() => setSel(null)}>
                Cancel
              </Button>
              <Button size="sm" onClick={handleTaskSave}>
                Save
              </Button>
            </div>
          </div>
        )}
      </div>
    </>
  );
}

function SceneContent({
  content,
  nodeId,
  annotations,
  onAnnotationClick,
}: {
  content: string;
  nodeId?: string;
  annotations?: Annotation[];
  onAnnotationClick?: (annotation: Annotation, pos: { x: number; y: number }) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const cleaned = stripBeats(content);

  // Sanitize HTML to prevent XSS — content may come from another user via sharing.
  // <mark> is allowed for the elements already embedded in saved content (from
  // the editor's native annotation mark) plus the ones we inject client-side
  // below for annotations that aren't embedded.
  const sanitized = useMemo(() => sanitizeDisplayHtml(cleaned, ["mark"]), [cleaned]);

  // `dangerouslySetInnerHTML` MUST receive a referentially-stable object, not
  // a fresh `{ __html: sanitized }` literal on every render. This component
  // isn't memoized (its parent, ManuscriptNode, re-renders it on every
  // ReaderView state change — e.g. clicking ANY annotation on the page sets
  // ReaderView's activeAnnotation/tooltipPos, which re-renders every
  // SceneContent instance for every scene). A fresh wrapper object each
  // render makes React treat the prop as changed and reset the container's
  // innerHTML back to `sanitized` on every one of those re-renders — wiping
  // out the `<mark>` elements the effect below inserted via raw DOM APIs
  // (they live outside React's tree, so React has no way to preserve them
  // across an innerHTML reset). That silently destroyed every highlight on
  // the page on the very next click anywhere, not just the one clicked.
  const htmlProp = useMemo(() => ({ __html: sanitized }), [sanitized]);

  // Apply DOM highlights after render
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    removeHighlights(container);
    if (!annotations || annotations.length === 0) return;

    // Annotations created natively in the editor already have their
    // `<mark data-annotation-id>` baked into `sanitized` (see removeHighlights'
    // docstring) — skip those here rather than re-deriving their position.
    const embeddedIds = new Set(
      Array.from(container.querySelectorAll("mark[data-annotation-id]"))
        .map((el) => (el as HTMLElement).dataset.annotationId)
        .filter((id): id is string => !!id)
    );
    const unresolved = annotations.filter(
      (a) => !a.resolved && a.selectedText && !embeddedIds.has(a.id)
    );
    if (unresolved.length === 0) return;
    applyHighlights(container, unresolved);
  }, [annotations, sanitized]);

  // Click handler delegated to container
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !onAnnotationClick) return;
    const handleClick = (e: MouseEvent) => {
      const target = (e.target as HTMLElement).closest("mark[data-annotation-id]") as HTMLElement | null;
      if (!target) return;
      const id = target.dataset.annotationId;
      const annotation = annotations?.find((a) => a.id === id);
      if (!annotation) return;
      const rect = target.getBoundingClientRect();
      onAnnotationClick(annotation, { x: rect.left, y: rect.bottom });
    };
    container.addEventListener("click", handleClick);
    return () => container.removeEventListener("click", handleClick);
  }, [annotations, onAnnotationClick]);

  if (!cleaned || cleaned === "<p></p>") return null;

  return (
    // NOTE: class name "reader-prose" is referenced in sentry.client.config.ts
    // for session replay masking (PII). Update sentry config if this class is renamed.
    <div
      ref={containerRef}
      className="reader-prose"
      data-node-id={nodeId}
      dangerouslySetInnerHTML={htmlProp}
    />
  );
}

function ManuscriptNode({
  node,
  chapterCounter,
  isFirst,
  annotationsByScene,
  onAnnotationClick,
}: {
  node: OutlineNode;
  chapterCounter: { value: number };
  isFirst?: boolean;
  annotationsByScene: Map<string, Annotation[]>;
  onAnnotationClick: (annotation: Annotation, pos: { x: number; y: number }) => void;
}) {
  if (node.type === "PART") {
    return (
      <section id={node.id} className="mt-24 mb-12 first:mt-8">
        <h2 className="font-editorial text-3xl sm:text-4xl font-bold text-text-primary text-center tracking-tight mb-2">
          {node.title}
        </h2>
        <div className="flex justify-center items-center gap-3 my-8">
          <div className="h-px w-8 bg-border/40" />
          <BookOpen className="h-3.5 w-3.5 text-text-muted/40" />
          <div className="h-px w-8 bg-border/40" />
        </div>
        {node.children.map((child, i) => (
          <ManuscriptNode
            key={child.id}
            node={child}
            chapterCounter={chapterCounter}
            isFirst={i === 0 && isFirst}
            annotationsByScene={annotationsByScene}
            onAnnotationClick={onAnnotationClick}
          />
        ))}
      </section>
    );
  }

  if (node.type === "CHAPTER") {
    chapterCounter.value++;
    const scenes = node.children.filter((c) => c.type === "SCENE");
    const hasAnyContent = scenes.some(
      (s) => s.content && s.content !== "<p></p>"
    );

    return (
      <section id={node.id} className="mt-20 mb-12">
        {/* Chapter start typography */}
        <div className="text-center mb-16">
          <span className="label-md text-text-muted tracking-[0.3em] block mb-4">
            Chapter {chapterCounter.value}
          </span>
          <h3 className="display-lg italic font-extralight tracking-tight text-text-primary leading-tight">
            {node.title}
          </h3>
          <div className="flex justify-center items-center gap-3 mt-10">
            <div className="h-px w-8 bg-border/40" />
            <BookOpen className="h-3.5 w-3.5 text-text-muted/40" />
            <div className="h-px w-8 bg-border/40" />
          </div>
        </div>
        {hasAnyContent ? (
          scenes.map((scene, i) => (
            <div key={scene.id}>
              {i > 0 && scene.content && scene.content !== "<p></p>" && (
                <hr className="my-10 border-0 h-px bg-border/30" />
              )}
              <SceneContent
                nodeId={scene.id}
                content={scene.content || ""}
                annotations={annotationsByScene.get(scene.id)}
                onAnnotationClick={onAnnotationClick}
              />
            </div>
          ))
        ) : (
          <p className="text-center text-text-muted italic text-sm py-4">
            No content yet.
          </p>
        )}
      </section>
    );
  }

  // Standalone scene (not inside a chapter)
  if (node.type === "SCENE" && node.content && node.content !== "<p></p>") {
    return (
      <section id={node.id} className="my-8">
        <SceneContent
          nodeId={node.id}
          content={node.content}
          annotations={annotationsByScene.get(node.id)}
          onAnnotationClick={onAnnotationClick}
        />
      </section>
    );
  }

  return null;
}

export function ReaderView({ project, outline, isOwner }: ReaderViewProps) {
  const [tocOpen, setTocOpen] = useState(false);
  const [includeOutlineScenes, setIncludeOutlineScenes] = useState(false);
  const [tasksOpen, setTasksOpen] = useState(false);
  const [tasks, setTasks] = useState<WritingTask[]>([]);
  const [tasksLoading, setTasksLoading] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [annotationsByScene, setAnnotationsByScene] = useState<Map<string, Annotation[]>>(new Map());
  const [activeAnnotation, setActiveAnnotation] = useState<Annotation | null>(null);
  const [tooltipPos, setTooltipPos] = useState<{ x: number; y: number } | null>(null);
  const tocEntries = collectTocEntries(outline);
  const wordCount = countWords(outline);
  const readingTime = estimateReadingTime(wordCount);
  const chapterCounter = { value: 0 };

  useEffect(() => {
    const scenes = collectSceneNodes(outline);
    if (scenes.length === 0) return;
    let cancelled = false;
    (async () => {
      const results = await Promise.all(
        scenes.map(async (scene) => {
          try {
            const res = await fetch(apiPath`/api/nodes/${scene.id}/annotations`);
            if (!res.ok) return { sceneId: scene.id, annotations: [] as Annotation[] };
            const data: Annotation[] = await res.json();
            return { sceneId: scene.id, annotations: data };
          } catch {
            return { sceneId: scene.id, annotations: [] as Annotation[] };
          }
        })
      );
      if (cancelled) return;
      setAnnotationsByScene(new Map(results.map(({ sceneId, annotations }) => [sceneId, annotations])));
    })();
    return () => { cancelled = true; };
  }, [outline]);

  const handleTooltipClose = useCallback(() => {
    setActiveAnnotation(null);
    setTooltipPos(null);
  }, []);

  const handleAnnotationClick = useCallback((annotation: Annotation, pos: { x: number; y: number }) => {
    setActiveAnnotation(annotation);
    setTooltipPos(pos);
  }, []);

  const handleAnnotationCreated = useCallback((sceneId: string, annotation: Annotation) => {
    setAnnotationsByScene(prev => {
      const next = new Map(prev);
      const existing = next.get(sceneId) ?? [];
      next.set(sceneId, [annotation, ...existing]);
      return next;
    });
  }, []);

  const handleTasksOpen = useCallback(async () => {
    setTasksOpen(true);
    setTasksLoading(true);
    try {
      const res = await fetch(apiPath`/api/writing-tasks?projectId=${project.id}`);
      if (res.ok) {
        const data: { tasks: WritingTask[] } = await res.json();
        setTasks(data.tasks);
      }
    } catch {
      // silent fail — drawer will show empty state
    } finally {
      setTasksLoading(false);
    }
  }, [project.id]);

  const handleTasksToggle = useCallback(() => {
    if (tasksOpen) {
      setTasksOpen(false);
    } else {
      handleTasksOpen();
    }
  }, [tasksOpen, handleTasksOpen]);

  const handleTaskComplete = useCallback(async (taskId: string) => {
    // Optimistic update
    setTasks((prev) =>
      prev.map((t) => (t.id === taskId ? { ...t, completed: true } : t))
    );
    try {
      const res = await fetch(apiPath`/api/writing-tasks/${taskId}/complete`, { method: "POST" });
      if (!res.ok) throw new Error(`complete failed: ${res.status}`);
    } catch {
      // Revert on failure
      setTasks((prev) =>
        prev.map((t) => (t.id === taskId ? { ...t, completed: false } : t))
      );
    }
  }, []);

  const handleTocClick = (id: string) => {
    setTocOpen(false);
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  // The choice is made per download, so every opening of the menu starts with it off.
  function handleDownloadMenuOpenChange(open: boolean) {
    if (open) setIncludeOutlineScenes(false);
  }

  async function downloadAs(format: "pdf" | "epub" | "docx") {
    const query = includeOutlineScenes ? "?includeOutlineScenes=true" : "";
    const res = await fetch(apiPath`/api/projects/${project.id}/export/${format}` + query);
    if (!res.ok) return;
    const blob = await res.blob();
    downloadBlob(blob, `${project.title}.${format}`);
  }

  return (
    <div className="min-h-screen bg-surface">
      {/* Translucent top bar */}
      <header className="fixed top-0 left-0 w-full z-40 bg-surface/40 backdrop-blur-sm transition-all duration-300">
        <div className="flex justify-between items-center w-full px-6 md:px-8 py-4 max-w-full mx-auto">
          <div className="flex items-center gap-4">
            <button
              onClick={() => window.history.back()}
              className="p-2 text-text-primary hover:bg-surface-overlay rounded-full transition-colors duration-150 active:scale-95"
              aria-label="Go back"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div className="hidden md:block">
              <h1 className="text-lg font-editorial italic font-bold text-text-primary leading-none tracking-tight">Annie</h1>
              <p className="label-md text-[10px] text-text-muted opacity-60">Reader Mode</p>
            </div>
          </div>
          <div className="flex items-center gap-4 md:gap-6">
            {wordCount > 0 && (
              <div className="flex items-center gap-2 label-md text-[10px] font-bold tracking-wider text-text-muted">
                <Clock className="h-3.5 w-3.5" />
                <span>{readingTime}m read</span>
              </div>
            )}
            <ThemeToggle />
            <DropdownMenu onOpenChange={handleDownloadMenuOpenChange}>
              <DropdownMenuTrigger asChild>
                <button
                  className="h-9 w-9 rounded-full flex items-center justify-center transition-colors hover:bg-surface-overlay text-text-secondary hover:text-text-primary"
                  aria-label="Download manuscript"
                >
                  <Download className="h-4 w-4" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {isOwner && (
                  <>
                    <DropdownMenuCheckboxItem
                      checked={includeOutlineScenes}
                      onCheckedChange={setIncludeOutlineScenes}
                      onSelect={(e) => e.preventDefault()}
                    >
                      Include Outline scenes
                    </DropdownMenuCheckboxItem>
                    <DropdownMenuSeparator />
                  </>
                )}
                <DropdownMenuItem onClick={() => downloadAs("pdf")}>
                  Download PDF
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => downloadAs("epub")}>
                  Download EPUB
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => downloadAs("docx")}>
                  Download DOCX
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            {tocEntries.length > 0 && (
              <button
                onClick={() => setTocOpen(!tocOpen)}
                className={cn(
                  "h-9 w-9 rounded-full flex items-center justify-center transition-colors",
                  "hover:bg-surface-overlay text-text-secondary hover:text-text-primary"
                )}
                aria-label="Table of contents"
              >
                {tocOpen ? (
                  <XIcon className="h-4 w-4" />
                ) : (
                  <List className="h-4 w-4" />
                )}
              </button>
            )}
            <button
              onClick={handleTasksToggle}
              className={cn(
                "h-9 w-9 rounded-full flex items-center justify-center transition-colors",
                "hover:bg-surface-overlay text-text-secondary hover:text-text-primary"
              )}
              aria-label="Writing tasks"
            >
              <CheckSquare className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Table of contents drawer */}
      {tocOpen && (
        <>
          <div
            className="fixed inset-0 z-40 bg-background/60 backdrop-blur-sm animate-fade-in"
            onClick={() => setTocOpen(false)}
          />
          <nav className="fixed top-0 right-0 z-50 h-full w-80 max-w-[85vw] bg-surface-raised border-l border-border/15 shadow-2xl overflow-y-auto animate-slide-in-right">
            <div className="p-6">
              <div className="flex items-center justify-between mb-6">
                <h2 className="label-md text-text-muted">
                  Contents
                </h2>
                <button
                  onClick={() => setTocOpen(false)}
                  className="h-8 w-8 rounded-md flex items-center justify-center text-text-muted hover:text-text-primary hover:bg-surface-overlay transition-colors"
                  aria-label="Close table of contents"
                >
                  <XIcon className="h-4 w-4" />
                </button>
              </div>
              <ul className="space-y-1">
                {tocEntries.map((entry) => (
                  <li key={entry.id}>
                    <button
                      onClick={() => handleTocClick(entry.id)}
                      className={cn(
                        "w-full text-left px-3 py-2 rounded-md text-sm transition-colors",
                        "hover:bg-surface-overlay text-text-secondary hover:text-text-primary",
                        entry.type === "PART" && "font-semibold text-text-primary",
                        entry.depth > 0 && "pl-6"
                      )}
                    >
                      {entry.title}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </nav>
        </>
      )}

      {/* Writing tasks drawer */}
      {tasksOpen && (
        <>
          <div
            className="fixed inset-0 z-40 bg-background/60 backdrop-blur-sm animate-fade-in"
            onClick={() => setTasksOpen(false)}
          />
          <nav className="fixed top-0 right-0 z-50 h-full w-80 max-w-[85vw] bg-surface-raised border-l border-border/15 shadow-2xl overflow-y-auto animate-slide-in-right">
            <div className="p-6">
              <div className="flex items-center justify-between mb-6">
                <h2 className="label-md text-text-muted">Tasks</h2>
                <button
                  onClick={() => setTasksOpen(false)}
                  className="h-8 w-8 rounded-md flex items-center justify-center text-text-muted hover:text-text-primary hover:bg-surface-overlay transition-colors"
                  aria-label="Close tasks"
                >
                  <XIcon className="h-4 w-4" />
                </button>
              </div>
              {tasksLoading ? (
                <p className="text-sm text-text-muted text-center py-8">Loading…</p>
              ) : tasks.length === 0 ? (
                <p className="text-sm text-text-muted text-center py-8">No tasks yet.</p>
              ) : (
                <ul className="space-y-2">
                  {tasks.map((task) => (
                    <li
                      key={task.id}
                      className={cn(
                        "flex items-start gap-3 px-3 py-2 rounded-md",
                        task.completed && "opacity-50"
                      )}
                    >
                      <button
                        disabled={task.completed}
                        onClick={() => handleTaskComplete(task.id)}
                        className="mt-0.5 flex-shrink-0 h-4 w-4 rounded border border-border/40 flex items-center justify-center hover:border-accent transition-colors disabled:cursor-default"
                        aria-label={task.completed ? "Completed" : "Mark complete"}
                      >
                        {task.completed && <CheckSquare className="h-3 w-3 text-accent" />}
                      </button>
                      <span className={cn("text-sm flex-1", task.completed ? "line-through text-text-muted" : "text-text-secondary")}>
                        {task.name}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </nav>
        </>
      )}

      {/* Main manuscript canvas */}
      <main className="relative pt-32 pb-64 px-6 md:px-0 max-w-2xl mx-auto">
        {/* Title page */}
        <section className="mb-24 text-center">
          <span className="label-md text-[10px] tracking-[0.3em] text-text-muted block mb-4">
            {project.author ? `by ${project.author}` : "A Manuscript"}
          </span>
          <h2 className="font-editorial text-5xl md:text-6xl italic font-extralight tracking-tight text-text-primary leading-tight">
            {project.title}
          </h2>
          <div className="mt-12 flex justify-center items-center gap-3">
            <div className="h-px w-8 bg-border/40" />
            <BookOpen className="h-3.5 w-3.5 text-text-muted/40" />
            <div className="h-px w-8 bg-border/40" />
          </div>
        </section>

        {/* Manuscript body */}
        <article className="space-y-10">
          {outline.length === 0 ? (
            <div className="text-center py-16">
              <p className="text-text-muted italic font-editorial text-lg">
                This manuscript has no content yet.
              </p>
            </div>
          ) : (
            outline.map((node, i) => (
              <ManuscriptNode
                key={node.id}
                node={node}
                chapterCounter={chapterCounter}
                isFirst={i === 0}
                annotationsByScene={annotationsByScene}
                onAnnotationClick={handleAnnotationClick}
              />
            ))
          )}
        </article>

        {/* Stamp chip footer */}
        {outline.length > 0 && (
          <footer className="mt-32 pt-16 border-t border-border/10 flex flex-wrap gap-4 justify-center">
            {wordCount > 0 && (
              <span className="stamp-chip gap-2">
                <BookOpen className="h-3 w-3" />
                <span>{wordCount.toLocaleString()} Words</span>
              </span>
            )}
            {project.genre && (
              <span className="stamp-chip gap-2">
                {project.genre}
              </span>
            )}
            <span className="stamp-chip gap-2 text-accent">
              <Clock className="h-3 w-3" />
              <span>{readingTime} min read</span>
            </span>
          </footer>
        )}
      </main>

      {/* Bottom navigation bar */}
      <nav className="fixed bottom-0 left-0 w-full flex justify-between items-center px-8 md:px-12 py-3 bg-surface/80 backdrop-blur-md border-t border-border/5 z-40">
        <div className="flex items-center gap-6 md:gap-8">
          {tocEntries.length > 0 && (
            <button
              onClick={() => setTocOpen(!tocOpen)}
              className="flex flex-col items-center gap-1 group"
            >
              <List className="h-4 w-4 text-text-muted group-hover:text-text-primary transition-colors" />
              <span className="label-md text-[10px] font-bold tracking-wider text-text-muted">Outline</span>
            </button>
          )}
          <button
            onClick={handleTasksToggle}
            className="flex flex-col items-center gap-1 group"
          >
            <CheckSquare className="h-4 w-4 text-text-muted group-hover:text-text-primary transition-colors" />
            <span className="label-md text-[10px] font-bold tracking-wider text-text-muted">Tasks</span>
          </button>
        </div>
        {/* Progress bar (desktop) */}
        <div className="hidden md:flex items-center gap-4">
          {wordCount > 0 && (
            <>
              <div className="w-48 h-1 bg-surface-overlay rounded-full overflow-hidden">
                <div className="w-full h-full bg-accent rounded-full" />
              </div>
              <span className="label-md text-[10px] font-bold text-text-muted">
                {wordCount.toLocaleString()} words
              </span>
            </>
          )}
        </div>
        <div className="flex items-center gap-6 md:gap-8">
          <button
            onClick={() => setReportOpen(true)}
            className="flex flex-col items-center gap-1 group"
          >
            <Flag className="h-4 w-4 text-text-muted group-hover:text-text-primary transition-colors" />
            <span className="label-md text-[10px] font-bold tracking-wider text-text-muted">Report</span>
          </button>
          <button
            onClick={() => window.history.back()}
            className="flex flex-col items-center gap-1 group"
          >
            <ArrowLeft className="h-4 w-4 text-text-muted group-hover:text-text-primary transition-colors" />
            <span className="label-md text-[10px] font-bold tracking-wider text-text-muted">Back</span>
          </button>
        </div>
      </nav>

      <ReportContentDialog
        open={reportOpen}
        onOpenChange={setReportOpen}
        projectId={project.id}
        projectTitle={project.title}
      />

      {activeAnnotation && tooltipPos && (
        <AnnotationTooltip
          annotation={activeAnnotation}
          position={tooltipPos}
          onClose={handleTooltipClose}
        />
      )}

      <SelectionPopover
        projectId={project.id}
        isOwner={isOwner}
        onAnnotationCreated={handleAnnotationCreated}
      />
    </div>
  );
}
