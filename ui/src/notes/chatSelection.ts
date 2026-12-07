import { useLayoutEffect } from "react";
import {
  escapeMarkdownText,
  fencedCodeMarkdown,
  formatMath,
  headingMarkdown,
  inlineCodeMarkdown,
  listItemMarkdown,
  tableMarkdown,
} from "../components/annotationMarkdown";

export interface PendingEmbedAnnotation {
  id: string;
  text: string;
  range?: Range;
}

export interface SelectionPopoverState {
  text: string;
  range: Range;
  x: number;
  top: number;
  bottom: number;
}

const NOTES_ANNOTATION_HIGHLIGHT_NAME = "notes-chat-annotations";
const SELECTION_ACTION_GAP_PX = 8;

// Shared across all embedded chat panes (main + side mind-map branches) so highlights never overwrite each other
const embedHighlightRegistry = new Map<string, Range[]>();

function syncNotesAnnotationHighlights() {
  if (typeof CSS === "undefined" || !("highlights" in CSS) || typeof Highlight === "undefined") {
    return;
  }
  const allRanges: Range[] = [];
  for (const ranges of embedHighlightRegistry.values()) {
    for (const r of ranges) {
      if (r.startContainer.isConnected && r.endContainer.isConnected) {
        allRanges.push(r);
      }
    }
  }
  if (allRanges.length === 0) {
    CSS.highlights.delete(NOTES_ANNOTATION_HIGHLIGHT_NAME);
    return;
  }
  CSS.highlights.set(NOTES_ANNOTATION_HIGHLIGHT_NAME, new Highlight(...allRanges));
}

export function useEmbedAnnotationHighlights(
  ownerId: string,
  annotations: readonly PendingEmbedAnnotation[],
  activeDialogRange?: Range | null,
) {
  useLayoutEffect(() => {
    const ranges = annotations.flatMap((a) => (a.range ? [a.range] : []));
    if (activeDialogRange) ranges.push(activeDialogRange);
    if (ranges.length === 0) embedHighlightRegistry.delete(ownerId);
    else embedHighlightRegistry.set(ownerId, ranges);
    syncNotesAnnotationHighlights();
    return () => {
      embedHighlightRegistry.delete(ownerId);
      syncNotesAnnotationHighlights();
    };
  }, [ownerId, annotations, activeDialogRange]);
}

function elementForNode(node: Node | null): Element | null {
  if (!node) return null;
  return node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
}

function markdownTableFromElement(table: HTMLElement): string {
  const rows = Array.from(table.querySelectorAll("tr")).map((tr) =>
    Array.from(tr.children).map((cell) => markdownFromSelectionNode(cell).replace(/\n+/g, " ").trim()),
  );
  return rows.length > 0
    ? `\n\n${tableMarkdown(rows, Boolean(table.querySelector("tr:first-child th")))}\n\n`
    : "";
}

function markdownListFromElement(list: HTMLElement): string {
  const ordered = list.tagName === "OL";
  const start = ordered ? Number(list.getAttribute("start") ?? "1") || 1 : 1;
  const lines: string[] = [];
  let idx = start;
  for (const item of Array.from(list.children)) {
    if (!(item instanceof HTMLElement) || item.tagName !== "LI") continue;
    const val = ordered ? Number(item.getAttribute("value")) || idx : idx;
    idx = val + 1;
    const content = Array.from(item.childNodes)
      .map((child) =>
        child instanceof HTMLElement && child.matches("UL, OL")
          ? `\n${markdownListFromElement(child).trim()}\n`
          : markdownFromSelectionNode(child),
      )
      .join("")
      .trim();
    lines.push(listItemMarkdown(ordered ? `${val}.` : "-", content));
  }
  return `\n\n${lines.join("\n")}\n\n`;
}

function markdownFromSelectionNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return escapeMarkdownText(node.textContent ?? "");
  if (!(node instanceof HTMLElement)) {
    return Array.from(node.childNodes).map(markdownFromSelectionNode).join("");
  }
  if (node.matches(".katex-display")) {
    const tex = node.querySelector("annotation[encoding='application/x-tex']")?.textContent?.trim();
    return tex ? formatMath(tex, true) : "";
  }
  if (node.matches(".katex")) {
    const tex = node.querySelector("annotation[encoding='application/x-tex']")?.textContent?.trim();
    return tex ? formatMath(tex, false) : "";
  }
  if (node.tagName === "BR") return "\n";
  if (node.tagName === "TABLE") return markdownTableFromElement(node);
  if (node.matches("UL, OL")) return markdownListFromElement(node);
  if (node.tagName === "CODE" && node.parentElement?.tagName !== "PRE") {
    return inlineCodeMarkdown(node.textContent ?? "");
  }
  if (node.tagName === "PRE") return fencedCodeMarkdown(node.textContent ?? "");
  const inner = Array.from(node.childNodes).map(markdownFromSelectionNode).join("");
  if (!inner) return "";
  if (node.matches("strong, b")) return `**${inner}**`;
  if (node.matches("em, i")) return `*${inner}*`;
  if (node.tagName === "A") {
    const href = node.getAttribute("href");
    return href ? `[${inner}](${href})` : inner;
  }
  if (node.tagName === "LI") return `${inner.trim()}\n`;
  if (node.matches("TH, TD")) return `${inner.trim()} | `;
  if (node.tagName === "TR") return `${inner.replace(/ \| $/, "")}\n`;
  if (node.tagName === "BLOCKQUOTE") {
    return `\n\n${inner.trim().split("\n").map((line) => `> ${line}`).join("\n")}\n\n`;
  }
  const heading = headingMarkdown(node.tagName, inner);
  if (heading) return `\n\n${heading}\n\n`;
  if (node.matches("P, DIV, UL, OL, TABLE")) return `\n\n${inner.trim()}\n\n`;
  return inner;
}

function extractSelectionMarkdown(range: Range, fallback: string): string {
  try {
    const container = document.createElement("div");
    const cloned = range.cloneContents();
    const startEl = elementForNode(range.startContainer);
    const katexAncestor = startEl?.closest<HTMLElement>(".katex-display, .katex");
    if (katexAncestor && katexAncestor.contains(range.endContainer)) {
      const tex = katexAncestor.querySelector("annotation[encoding='application/x-tex']")?.textContent?.trim();
      if (tex) return formatMath(tex, katexAncestor.matches(".katex-display")).trim();
    }
    container.appendChild(cloned);
    const text = markdownFromSelectionNode(container)
      .replace(/\r\n?/g, "\n")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    return text || fallback;
  } catch {
    return fallback;
  }
}

export function readEmbedTranscriptSelection(root: HTMLElement): SelectionPopoverState | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  const focusNode = selection.focusNode;
  if (!focusNode) return null;

  const commonEl = elementForNode(range.commonAncestorContainer);
  const focusEl = elementForNode(focusNode);
  if (!commonEl || !root.contains(commonEl) || !focusEl || !root.contains(focusEl)) return null;

  const startEl = elementForNode(range.startContainer);
  const endEl = elementForNode(range.endContainer);
  const startMd = startEl?.closest<HTMLElement>(".orx-chat-embed-md .md");
  const endMd = endEl?.closest<HTMLElement>(".orx-chat-embed-md .md");
  if (!startMd || !endMd) return null;
  const startMsg = startMd.closest<HTMLElement>(".orx-chat-embed-assistant");
  const endMsg = endMd.closest<HTMLElement>(".orx-chat-embed-assistant");
  if (
    !startMsg ||
    startMsg !== endMsg ||
    startMd.dataset.streaming === "true" ||
    endMd.dataset.streaming === "true"
  ) {
    return null;
  }

  const fallbackText = selection
    .toString()
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!fallbackText) return null;

  const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0);
  const firstRect = rects[0] ?? range.getBoundingClientRect();
  if (firstRect.width === 0 && firstRect.height === 0) return null;
  const firstLineRects = rects.filter((r) => r.top < firstRect.bottom && r.bottom > firstRect.top);
  const lineRects = firstLineRects.length > 0 ? firstLineRects : [firstRect];
  const left = Math.min(...lineRects.map((r) => r.left));
  const right = Math.max(...lineRects.map((r) => r.right));
  const selTop = Math.min(...lineRects.map((r) => r.top));
  const selBottom = Math.max(...lineRects.map((r) => r.bottom));

  const barHeight = 32;
  const halfWidth = 128;
  const top =
    selTop >= barHeight + SELECTION_ACTION_GAP_PX
      ? selTop - barHeight - SELECTION_ACTION_GAP_PX
      : selBottom + SELECTION_ACTION_GAP_PX;

  return {
    text: extractSelectionMarkdown(range, fallbackText),
    range: range.cloneRange(),
    x: Math.min(window.innerWidth - halfWidth, Math.max(halfWidth, left + (right - left) / 2)),
    top,
    bottom: selBottom,
  };
}
