import type { BlockNoteEditor } from "@blocknote/core";
import type { NoteBlockLike } from "./notesStore";

export const INTERNAL_NOTE_LINK_PREFIX = "orx-note://";

export interface ParsedInternalNoteLink {
  noteId: string;
  blockId: string | null;
}

/**
 * Parses `orx-note://<noteId>` or `orx-note://<noteId>#<blockId>` deep links.
 */
export function parseInternalNoteLink(rawHref: string): ParsedInternalNoteLink | null {
  const trimmed = String(rawHref ?? "").trim();
  if (!trimmed.startsWith(INTERNAL_NOTE_LINK_PREFIX)) return null;
  const rest = trimmed.slice(INTERNAL_NOTE_LINK_PREFIX.length);
  if (!rest) return null;
  const hashIdx = rest.indexOf("#");
  if (hashIdx === -1) {
    const noteId = rest.trim();
    return noteId ? { noteId, blockId: null } : null;
  }
  const noteId = rest.slice(0, hashIdx).trim();
  const blockId = rest.slice(hashIdx + 1).trim();
  if (!noteId) return null;
  return { noteId, blockId: blockId || null };
}

/** Builds a Notion-style deep block link (`orx-note://<noteId>#<blockId>`). */
export function buildBlockDeepLink(noteId: string, blockId: string): string {
  return `${INTERNAL_NOTE_LINK_PREFIX}${noteId}#${blockId}`;
}

export const COMPONENT_LINK_PREFIX = "orx-notes://components/";

export type ComponentLinkKind = "native" | "widget";

export interface ParsedComponentLink {
  kind: ComponentLinkKind;
  id: string;
}

/** Parses `orx-notes://components/native/<id>` and `.../widget/<id>` warehouse links. */
export function parseComponentLink(rawHref: string): ParsedComponentLink | null {
  const trimmed = String(rawHref ?? "").trim();
  if (!trimmed.startsWith(COMPONENT_LINK_PREFIX)) return null;
  const match = /^(native|widget)\/([a-z0-9][a-z0-9_-]{1,48})$/.exec(
    trimmed.slice(COMPONENT_LINK_PREFIX.length),
  );
  if (!match) return null;
  return { kind: match[1] as ComponentLinkKind, id: match[2] };
}

/** Builds the deep link a component warehouse card copies, mirroring page (`orx-note://`) links. */
export function buildComponentLink(kind: ComponentLinkKind, id: string): string {
  return `${COMPONENT_LINK_PREFIX}${kind}/${id}`;
}

function deepCloneValue(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(deepCloneValue);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = deepCloneValue(v);
  }
  return out;
}

/**
 * Deep-clones a block and all nested children while stripping `id` fields
 * so BlockNote assigns fresh unique IDs cleanly upon insertion.
 */
export function cloneBlockForDuplicate(block: NoteBlockLike): NoteBlockLike {
  const cloned: NoteBlockLike = {
    type: block.type,
  };
  if (block.props && typeof block.props === "object") {
    cloned.props = deepCloneValue(block.props) as Record<string, unknown>;
  }
  if (block.content !== undefined) {
    cloned.content = deepCloneValue(block.content);
  }
  if (Array.isArray(block.children) && block.children.length > 0) {
    cloned.children = block.children.map(cloneBlockForDuplicate);
  } else {
    cloned.children = [];
  }
  return cloned;
}

const CONVERTIBLE_BLOCK_TYPES = new Set([
  "paragraph",
  "heading",
  "toggleListItem",
  "bulletListItem",
  "numberedListItem",
  "checkListItem",
  "quote",
  "callout",
  "codeBlock",
]);

export function isTextConvertibleBlockType(type: string | undefined): boolean {
  return typeof type === "string" && CONVERTIBLE_BLOCK_TYPES.has(type);
}

/** Returns a concise Chinese label for the block type (shown in the Notion block menu header). */
export function getBlockTypeLabel(block: NoteBlockLike | null | undefined): string {
  if (!block?.type) return "区块";
  switch (block.type) {
    case "paragraph":
      return "正文";
    case "heading": {
      const level = Number(block.props?.level ?? 1) || 1;
      const toggleable = Boolean(block.props?.isToggleable);
      return toggleable ? `折叠标题 ${level}` : `标题 ${level}`;
    }
    case "toggleListItem":
      return "折叠列表";
    case "bulletListItem":
      return "无序列表";
    case "numberedListItem":
      return "有序列表";
    case "checkListItem":
      return "待办清单";
    case "quote":
      return "引用";
    case "codeBlock":
      return "代码块";
    case "table":
      return "表格";
    case "callout":
      return "提示框";
    case "math":
      return "公式块";
    case "paperCard":
      return "文献卡";
    case "chatEmbed":
      return "嵌入对话";
    case "mediaAsset":
      return String(block.props?.kind ?? "") === "video" ? "视频素材" : "图片素材";
    case "webClip":
      return "网页收集";
    case "widget":
      return "交互组件";
    default:
      return block.type;
  }
}

function extractInlineText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const item of content) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (rec.type === "text" && typeof rec.text === "string") {
      parts.push(rec.text);
    } else if (rec.type === "link" && Array.isArray(rec.content)) {
      parts.push(extractInlineText(rec.content));
    } else if (rec.type === "inlineMath" && rec.props && typeof rec.props === "object") {
      const latex = String((rec.props as Record<string, unknown>).latex ?? "");
      if (latex) parts.push(`$${latex}$`);
    } else if (rec.type === "paperCitation" && rec.props && typeof rec.props === "object") {
      const p = rec.props as Record<string, unknown>;
      parts.push(String(p.label ?? p.title ?? p.paperId ?? ""));
    } else if (rec.type === "noteLink" && rec.props && typeof rec.props === "object") {
      const p = rec.props as Record<string, unknown>;
      const label = String(p.display || p.raw || p.alias || p.title || p.noteId || "");
      const anchor = p.anchor ? `#${String(p.anchor)}` : "";
      if (label) parts.push(`[[${label}${anchor}]]`);
    }
  }
  return parts.join("");
}

/** Extracts a clean single-line preview for block comments, block links, and Copy-Block-to-AI. */
export function extractBlockShortPreview(block: NoteBlockLike | null | undefined, maxLen = 64): string {
  if (!block) return "";
  let raw = extractInlineText(block.content).replace(/\s+/g, " ").trim();
  if (!raw && block.props) {
    const p = block.props;
    if (block.type === "math") raw = String(p.latex ?? "").replace(/\s+/g, " ").trim();
    else if (block.type === "paperCard") raw = String(p.title || p.paperId || "").trim();
    else if (block.type === "chatEmbed") raw = String(p.title || p.sessionId || "").trim();
    else if (block.type === "mediaAsset") raw = String(p.caption || p.src || "").trim();
    else if (block.type === "webClip") raw = String(p.title || p.url || "").trim();
    else if (block.type === "widget") raw = String(p.title || p.componentId || "").trim();
    else if (block.type === "table") raw = "表格";
  }
  if (!raw) return getBlockTypeLabel(block);
  return raw.length > maxLen ? `${raw.slice(0, Math.max(1, maxLen - 1))}…` : raw;
}

/** Counts characters and approximate words recursively inside a block and its children. */
export function countBlockWordsAndChars(block: NoteBlockLike | null | undefined): {
  words: number;
  chars: number;
} {
  if (!block) return { words: 0, chars: 0 };
  const chunks: string[] = [];
  const walk = (b: NoteBlockLike) => {
    const t = extractInlineText(b.content).trim();
    if (t) chunks.push(t);
    else if (b.props && typeof b.props.title === "string" && b.props.title.trim()) {
      chunks.push(b.props.title.trim());
    }
    if (Array.isArray(b.children)) {
      for (const child of b.children) walk(child);
    }
  };
  walk(block);
  const joined = chunks.join(" ").trim();
  if (!joined) return { words: 0, chars: 0 };
  const chars = joined.replace(/\s+/g, "").length;
  const cjkCount = (joined.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const latinWords = joined
    .replace(/[\u4e00-\u9fff]+/g, " ")
    .split(/\s+/)
    .filter(Boolean).length;
  return { words: cjkCount + latinWords, chars };
}

/** Finds a block by ID inside a NoteBlockLike tree. */
export function findBlockInTree(
  blocks: readonly NoteBlockLike[],
  blockId: string,
): NoteBlockLike | null {
  for (const b of blocks) {
    if (b.id === blockId) return b;
    if (Array.isArray(b.children) && b.children.length > 0) {
      const hit = findBlockInTree(b.children, blockId);
      if (hit) return hit;
    }
  }
  return null;
}

const DEFAULT_BLOCK_PROPS: Record<string, unknown> = {
  backgroundColor: "default",
  textColor: "default",
  textAlignment: "left",
  linkUrl: "",
  platform: "",
  summary: "",
  caption: "",
  widthPx: 0,
  heightPx: 0,
};

/**
 * Losslessly prunes BlockNote default boilerplate (`backgroundColor: "default"`, empty `styles: {}`,
 * empty `children: []`, empty optional media/card props) — shrinks block JSON by ~65–75% without data loss.
 */
export function pruneBlockDefaults(block: NoteBlockLike): NoteBlockLike {
  const out: NoteBlockLike = {};
  if (block.id) out.id = block.id;
  if (block.type) out.type = block.type;
  if (block.props && typeof block.props === "object") {
    const cleanProps: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(block.props)) {
      if (k in DEFAULT_BLOCK_PROPS && v === DEFAULT_BLOCK_PROPS[k]) continue;
      cleanProps[k] = v;
    }
    if (Object.keys(cleanProps).length > 0) out.props = cleanProps;
  }
  if (Array.isArray(block.content)) {
    const cleanContent = block.content.map((item) => {
      if (!item || typeof item !== "object") return item;
      const rec = { ...(item as Record<string, unknown>) };
      if (
        rec.styles &&
        typeof rec.styles === "object" &&
        !Array.isArray(rec.styles) &&
        Object.keys(rec.styles as Record<string, unknown>).length === 0
      ) {
        delete rec.styles;
      }
      return rec;
    });
    if (cleanContent.length > 0) out.content = cleanContent;
  } else if (typeof block.content === "string" && block.content.length > 0) {
    out.content = block.content;
  }
  if (Array.isArray(block.children) && block.children.length > 0) {
    out.children = block.children.map(pruneBlockDefaults);
  }
  return out;
}

/** Resolves `/__notes/assets/<file>` to an absolute disk path when `notesStateFile` is known. */
export function resolveNoteAssetAbsPath(src: string, notesStateFile?: string): string {
  const raw = String(src ?? "").trim();
  if (!raw.startsWith("/__notes/assets/")) return raw;
  const filename = raw.slice("/__notes/assets/".length);
  if (!filename) return raw;
  const statePath = notesStateFile?.trim();
  if (statePath) {
    const dir = statePath.replace(/[/\\][^/\\]+$/, "");
    return `${dir}/notes-assets/${filename}`;
  }
  return `~/.local/share/openresearch/notes-assets/${filename}`;
}

function shortBlockTag(block: NoteBlockLike): string {
  switch (block.type) {
    case "paragraph":
      return "p";
    case "heading": {
      const lvl = Number(block.props?.level ?? 2) || 2;
      return block.props?.isToggleable ? `th${lvl}` : `h${lvl}`;
    }
    case "toggleListItem":
      return "toggle";
    case "bulletListItem":
      return "li";
    case "numberedListItem":
      return "ol";
    case "checkListItem":
      return block.props?.checked ? "todo:x" : "todo";
    case "quote":
      return "quote";
    case "callout":
      return "callout";
    case "codeBlock":
      return "code";
    case "math":
      return "math";
    case "mediaAsset":
      return String(block.props?.kind ?? "") === "video" ? "video" : "img";
    case "paperCard":
      return "paper";
    case "chatEmbed":
      return "chat";
    case "webClip":
      return "clip";
    case "widget":
      return `widget:${String(block.props?.componentId || "custom")}`;
    default:
      return block.type || "blk";
  }
}

/**
 * Renders a block and all nested children as a token-minimal indented outline,
 * resolving attached `/__notes/assets/*` images/videos directly to absolute disk paths.
 */
export function formatBlockSubtreeCompact(
  block: NoteBlockLike,
  opts?: { notesStateFile?: string; maxChars?: number; includeIds?: boolean },
): string {
  const maxChars = opts?.maxChars ?? 600;
  const includeIds = opts?.includeIds ?? false;
  const lines: string[] = [];
  let charCount = 0;
  let omitted = 0;

  const walk = (b: NoteBlockLike, depth: number) => {
    const indent = "  ".repeat(depth);
    const tag = shortBlockTag(b);
    const idPart = includeIds && b.id ? `#${b.id}` : "";
    let body = extractInlineText(b.content).replace(/\s+/g, " ").trim();
    if (b.type === "mediaAsset" && b.props?.src) {
      const abs = resolveNoteAssetAbsPath(String(b.props.src), opts?.notesStateFile);
      const cap = String(b.props.caption || "").trim();
      body = cap ? `${abs} (${cap})` : abs;
    } else if (!body && b.props) {
      if (b.type === "math") body = String(b.props.latex || "").trim();
      else if (b.type === "paperCard") body = `${String(b.props.paperId || "")} ${String(b.props.title || "")}`.trim();
      else if (b.type === "chatEmbed") body = `${String(b.props.title || b.props.sessionId || "")}`.trim();
      else if (b.type === "webClip") body = `${String(b.props.title || "")} ${String(b.props.url || "")}`.trim();
      else if (b.type === "widget") body = String(b.props.caption || b.props.componentId || "").trim();
    }
    const line = body ? `${indent}[${tag}${idPart}] ${body}` : `${indent}[${tag}${idPart}]`;
    const isEmptyLeaf = !body && (!Array.isArray(b.children) || b.children.length === 0) && depth > 0;
    if (!isEmptyLeaf) {
      if (charCount + line.length + 1 <= maxChars || lines.length === 0) {
        lines.push(line);
        charCount += line.length + 1;
      } else {
        omitted += 1;
        return;
      }
    }
    if (Array.isArray(b.children)) {
      for (const child of b.children) walk(child, depth + 1);
    }
  };

  walk(block, 0);
  if (omitted > 0) {
    lines.push(`… (+${omitted} more blocks)`);
  }
  return lines.join("\n");
}

/**
 * Builds a token-minimal, zero-roundtrip reference for AI editing of a single block:
 * includes deep-link ref, recursive compact subtree outline, absolute image paths, and 1-line CLI command.
 */
export function buildBlockCopy2AiText(input: {
  noteTitle: string;
  noteId: string;
  block: NoteBlockLike;
  notesStateFile?: string;
  mcpServerPath?: string;
}): string {
  const title = input.noteTitle.trim() || "未命名笔记";
  const blockId = input.block.id ?? "";
  const blockType = input.block.type ?? "block";
  const deepRef = blockId ? buildBlockDeepLink(input.noteId, blockId) : `${INTERNAL_NOTE_LINK_PREFIX}${input.noteId}`;
  const subtree = formatBlockSubtreeCompact(input.block, {
    notesStateFile: input.notesStateFile,
    maxChars: 520,
    includeIds: false,
  });
  const lines = [
    `Block: ${title} (noteId=${input.noteId}, blockId=${blockId}, type=${blockType})`,
    `Ref: ${deepRef}`,
    subtree,
    `CLI: orx-note read ${deepRef} | orx-note edit ${deepRef} --text "..."`,
  ];
  return lines.join("\n");
}

const NOTE_CARD_NODE_VIEWS = ".node-widget, .node-chatEmbed, .node-mediaAsset, .node-paperCard, .node-webClip";

interface CardSelectionEditor {
  readonly prosemirrorView: BlockNoteEditor["prosemirrorView"];
  getTextCursorPosition(): {
    nextBlock?: { id: string; type: string };
    prevBlock?: { id: string; type: string };
  };
  setTextCursorPosition(blockId: string, placement: "start" | "end"): void;
}

export function releaseNoteCardSelection(editor: CardSelectionEditor, target: EventTarget) {
  const view = editor.prosemirrorView;
  if (!view || !(target instanceof Node)) return;
  const { selection } = view.state;
  if (!("node" in selection)) return;
  const selectedNode = view.nodeDOM(selection.from);
  if (!(selectedNode instanceof Element) || !selectedNode.matches(NOTE_CARD_NODE_VIEWS) ||
      !selectedNode.contains(target)) return;

  // Move the outer selection without pulling DOM focus out of the card control.
  const { nextBlock, prevBlock } = editor.getTextCursorPosition();
  const { nodes } = view.state.schema;
  if (nextBlock && nodes[nextBlock.type]?.isTextblock) {
    editor.setTextCursorPosition(nextBlock.id, "start");
  } else if (prevBlock && nodes[prevBlock.type]?.isTextblock) {
    editor.setTextCursorPosition(prevBlock.id, "end");
  }
}
