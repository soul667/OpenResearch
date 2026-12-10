import { pruneBlockDefaults } from "./blockActionHelpers.ts";
import { preservePendingTaskBodies } from "./bugLedgerModel.ts";
import { preservePendingPaperBodies } from "./paperListModel.ts";
import type { NoteDatabaseConfig } from "./notesDatabase.ts";

export type NoteFontStyle = "latex" | "sans" | "serif" | "mono";
export type NoteKind = "note" | "database";
export type NoteCoverTheme = "mist" | "slate" | "sand" | "sage" | "dusk" | "ocean";
export type NotesSurfaceTheme = "paper" | "warm" | "auto";

export interface NoteReviewComment {
  id: string;
  author: string;
  text: string;
  createdAt: number;
  resolved?: boolean;
  /** Optional block ID when attached as a Notion-style block-level comment. */
  blockId?: string;
  /** Compact 1-line preview of the commented block for review & navigation. */
  blockPreview?: string;
}

export interface NoteFolder {
  id: string;
  name: string;
  collapsed: boolean;
}

export interface NoteBlockLike {
  id?: string;
  type?: string;
  props?: Record<string, unknown>;
  content?: unknown;
  children?: NoteBlockLike[];
}

export interface KnowledgeNote {
  id: string;
  title: string;
  folderId: string | null;
  parentId?: string | null;
  /** `"note"` (default BlockNote doc) or `"database"` (Row-as-Page structured table/board). */
  kind?: NoteKind;
  /** Parent database note ID when this note is a row inside a database. */
  databaseId?: string | null;
  /** Structured property values for database rows / frontmatter. */
  props?: Record<string, unknown>;
  /** Schema + views when `kind === "database"`. */
  database?: NoteDatabaseConfig | null;
  /** Soft-delete timestamp (non-null means note is currently in Trash). */
  deletedAt?: number | null;
  icon?: string | null;
  cover?: NoteCoverTheme | null;
  pinned?: boolean;
  tags?: string[];
  fullWidth?: boolean;
  smallText?: boolean;
  fontStyle?: NoteFontStyle;
  locked?: boolean;
  comments?: NoteReviewComment[];
  blocks: NoteBlockLike[];
  updatedAt: number;
}

export interface NotesOutlineItem {
  id: string;
  title: string;
  level: number;
  kind: "heading" | "toggle" | "chat" | "paper";
}

export interface NoteSearchResult {
  note: KnowledgeNote;
  snippet: string | null;
}

export const NOTE_COVER_THEMES: Record<
  NoteCoverTheme,
  { label: string; light: string; dark: string }
> = {
  mist: {
    label: "薄雾灰",
    light: "linear-gradient(120deg, #e2e8f0 0%, #f8fafc 55%, #cbd5e1 100%)",
    dark: "linear-gradient(120deg, #1f242d 0%, #2b313d 55%, #1a1e26 100%)",
  },
  slate: {
    label: "石板夜",
    light: "linear-gradient(120deg, #475569 0%, #64748b 55%, #334155 100%)",
    dark: "linear-gradient(120deg, #171f2e 0%, #263248 55%, #0f172a 100%)",
  },
  sand: {
    label: "暖羊皮",
    light: "linear-gradient(120deg, #f5e6d3 0%, #ede0d4 55%, #ddb892 100%)",
    dark: "linear-gradient(120deg, #2e261f 0%, #3d3126 55%, #241d17 100%)",
  },
  sage: {
    label: "鼠尾草",
    light: "linear-gradient(120deg, #d8e2dc 0%, #e8f1eb 55%, #b7cece 100%)",
    dark: "linear-gradient(120deg, #1d2b26 0%, #263832 55%, #16211e 100%)",
  },
  dusk: {
    label: "暮光紫",
    light: "linear-gradient(120deg, #6366f1 0%, #8b5cf6 55%, #7c3aed 100%)",
    dark: "linear-gradient(120deg, #26224a 0%, #37255c 55%, #1f1938 100%)",
  },
  ocean: {
    label: "深海蓝",
    light: "linear-gradient(120deg, #0284c7 0%, #0369a1 55%, #1d4ed8 100%)",
    dark: "linear-gradient(120deg, #122a3e 0%, #163b57 55%, #132345 100%)",
  },
};

export const NOTE_ICON_PRESETS = [
  "📝", "🧪", "📄", "💡", "🚀", "🤖", "📐", "🔬",
  "🧠", "📊", "⚙️", "📌", "🗂️", "✨", "🔥", "🎯",
];

const NOTES_STORAGE_KEY = "openresearch-knowledge-notes";
const FOLDERS_STORAGE_KEY = "openresearch-knowledge-note-folders";
const ACTIVE_NOTE_KEY = "openresearch-knowledge-active-note";
const SURFACE_THEME_KEY = "openresearch-notes-surface-theme";

export function loadNotesSurfaceTheme(): NotesSurfaceTheme {
  try {
    const v = localStorage.getItem(SURFACE_THEME_KEY);
    if (v === "paper" || v === "warm" || v === "auto") return v;
  } catch {
    // ignore
  }
  return "paper";
}

export function saveNotesSurfaceTheme(theme: NotesSurfaceTheme): void {
  try {
    localStorage.setItem(SURFACE_THEME_KEY, theme);
  } catch {
    // ignore
  }
}

export const DEFAULT_STARTER_BLOCKS: NoteBlockLike[] = [
  {
    type: "callout",
    props: { tone: "note", icon: "§" },
    content: [
      { type: "text", text: "All-in-One 人机共生科研画布 — ", styles: { bold: true } },
      {
        type: "text",
        text: "在同一篇笔记中同时承载「对话分叉导图 · 实验图表与 MCP 组件 · 右侧共读文献 · 人类思考推导」，人与 Agent 实时协同沉淀。",
        styles: {},
      },
    ],
  },
  {
    type: "heading",
    props: { level: 2, isToggleable: true },
    content: [{ type: "text", text: "1. 公式推导与文献互链（LaTeX Live Preview）", styles: {} }],
    children: [
      {
        type: "paragraph",
        content: [
          { type: "text", text: "行内输入 $...$ 实时渲染（如流匹配插值 ", styles: {} },
          { type: "inlineMath", props: { latex: "x_t = (1-t)x_0 + t x_1" } },
          { type: "text", text: "），输入 @ 引用 alphaXiv 论文或站内笔记：", styles: {} },
        ],
      },
      {
        type: "math",
        props: {
          latex: "\\mathcal{L}_{\\text{FM}}(\\theta) = \\mathbb{E}_{t \\sim \\mathcal{U}(0,1)} \\left[ \\left\\| v_\\theta(x_t, t) - (x_1 - x_0) \\right\\|_2^2 \\right]",
        },
      },
    ],
  },
  {
    type: "heading",
    props: { level: 2, isToggleable: true },
    content: [{ type: "text", text: "2. 对话思维导图 · 图表素材 · MCP 组件迭代", styles: {} }],
    children: [
      { type: "checkListItem", content: "输入 /chat 嵌入对话，在右侧展开 2D 思维导图自由拖拽与多级分叉追问" },
      { type: "checkListItem", content: "输入 /metric 或 /matrix 插入交互实验图表，或通过 MCP 让 AI 持续迭代修改组件" },
    ],
  },
];

export function createExperimentTemplateBlocks(): NoteBlockLike[] {
  return [
    {
      type: "callout",
      props: { tone: "important", icon: "🧪" },
      content: [
        { type: "text", text: "实验目标：", styles: { bold: true } },
        { type: "text", text: "一句话写清本次实验验证的核心假设与基线对照。", styles: {} },
      ],
    },
    {
      type: "heading",
      props: { level: 2, isToggleable: true },
      content: "关键配置与公式",
      children: [
        {
          type: "math",
          props: { latex: "\\mathcal{L} = \\mathcal{L}_{\\text{task}} + \\lambda \\mathcal{L}_{\\text{reg}}" },
        },
        {
          type: "codeBlock",
          props: { language: "bash" },
          content: "# 启动命令\npython train.py --seed 42",
        },
      ],
    },
    {
      type: "heading",
      props: { level: 2, isToggleable: true },
      content: "现象、踩坑与结论",
      children: [
        { type: "checkListItem", content: "指标变化与收敛曲线分析" },
        { type: "checkListItem", content: "下一步消融实验计划" },
      ],
    },
  ];
}

function nextId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

const VALID_FONTS = new Set<NoteFontStyle>(["latex", "sans", "serif", "mono"]);
const VALID_COVERS = new Set<NoteCoverTheme>(["mist", "slate", "sand", "sage", "dusk", "ocean"]);

export function normalizeKnowledgeNote(entry: unknown): KnowledgeNote | null {
  if (!entry || typeof entry !== "object") return null;
  const r = entry as Record<string, unknown>;
  if (typeof r.id !== "string" || !r.id) return null;
  const tags = Array.isArray(r.tags)
    ? Array.from(new Set(r.tags.filter((t): t is string => typeof t === "string" && t.trim().length > 0).map((t) => t.trim())))
    : [];
  const fontStyle = typeof r.fontStyle === "string" && VALID_FONTS.has(r.fontStyle as NoteFontStyle)
    ? (r.fontStyle as NoteFontStyle)
    : "latex";
  const cover = typeof r.cover === "string" && VALID_COVERS.has(r.cover as NoteCoverTheme)
    ? (r.cover as NoteCoverTheme)
    : null;
  const comments: NoteReviewComment[] = Array.isArray(r.comments)
    ? r.comments
        .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === "object" && typeof (c as Record<string, unknown>).text === "string"))
        .map((c, idx) => ({
          id: typeof c.id === "string" && c.id ? c.id : `cmt_${idx}`,
          author: typeof c.author === "string" && c.author.trim() ? c.author.trim() : "审阅者",
          text: String(c.text).trim(),
          createdAt: typeof c.createdAt === "number" ? c.createdAt : Date.now(),
          resolved: Boolean(c.resolved),
          ...(typeof c.blockId === "string" && c.blockId.trim()
            ? { blockId: c.blockId.trim() }
            : {}),
          ...(typeof c.blockPreview === "string" && c.blockPreview.trim()
            ? { blockPreview: c.blockPreview.trim() }
            : {}),
        }))
    : [];
  return {
    id: r.id,
    title: typeof r.title === "string" ? r.title : "",
    folderId: typeof r.folderId === "string" ? r.folderId : null,
    parentId: typeof r.parentId === "string" ? r.parentId : null,
    ...(r.kind === "database" ? { kind: "database" as const } : {}),
    ...(typeof r.databaseId === "string" && r.databaseId ? { databaseId: r.databaseId } : {}),
    ...(r.props && typeof r.props === "object" && !Array.isArray(r.props)
      ? { props: r.props as Record<string, unknown> }
      : {}),
    ...(r.database && typeof r.database === "object" && !Array.isArray(r.database)
      ? { database: r.database as NoteDatabaseConfig }
      : {}),
    ...(typeof r.deletedAt === "number" && Number.isFinite(r.deletedAt)
      ? { deletedAt: r.deletedAt }
      : {}),
    icon: typeof r.icon === "string" && r.icon.trim() ? r.icon.trim() : null,
    cover,
    pinned: Boolean(r.pinned),
    tags,
    fullWidth: Boolean(r.fullWidth),
    smallText: Boolean(r.smallText),
    fontStyle,
    locked: Boolean(r.locked),
    comments,
    blocks: Array.isArray(r.blocks) ? (r.blocks as NoteBlockLike[]) : [],
    updatedAt: typeof r.updatedAt === "number" ? r.updatedAt : Date.now(),
  };
}

export function normalizeNoteFolder(entry: unknown): NoteFolder | null {
  if (!entry || typeof entry !== "object") return null;
  const r = entry as Record<string, unknown>;
  if (typeof r.id !== "string" || !r.id) return null;
  return {
    id: r.id,
    name: typeof r.name === "string" ? r.name : "",
    collapsed: Boolean(r.collapsed),
  };
}

export function loadNoteFolders(): NoteFolder[] {
  try {
    const raw = localStorage.getItem(FOLDERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(normalizeNoteFolder).filter((x): x is NoteFolder => x !== null);
  } catch {
    return [];
  }
}

export function saveNoteFolders(folders: readonly NoteFolder[]): void {
  try {
    localStorage.setItem(FOLDERS_STORAGE_KEY, JSON.stringify(folders));
  } catch {
    // Ignore storage errors.
  }
}

export function loadKnowledgeNotes(): KnowledgeNote[] {
  try {
    const raw = localStorage.getItem(NOTES_STORAGE_KEY);
    if (!raw) {
      return [
        {
          id: "note_welcome",
          title: "Living Paper · 学术研究笔记指南",
          folderId: null,
          parentId: null,
          icon: null,
          cover: null,
          pinned: false,
          tags: ["指南"],
          fullWidth: false,
          fontStyle: "latex",
          locked: false,
          comments: [],
          blocks: DEFAULT_STARTER_BLOCKS,
          updatedAt: Date.now(),
        },
      ];
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(normalizeKnowledgeNote).filter((x): x is KnowledgeNote => x !== null);
  } catch {
    return [];
  }
}

let pendingLocalNotes: readonly KnowledgeNote[] | null = null;
let localSaveTimer: ReturnType<typeof setTimeout> | null = null;

function stripDerivedCachesForQuota(notes: readonly KnowledgeNote[]): KnowledgeNote[] {
  return notes.map((note) => ({
    ...note,
    blocks: note.blocks.map((b) => {
      if (b.type === "paperCard" && b.props) {
        const nextProps = { ...b.props };
        if (typeof nextProps.fullTextCache === "string" && nextProps.fullTextCache.length > 0) {
          nextProps.fullTextCache = "";
        }
        if (typeof nextProps.aiOverviewCache === "string" && nextProps.aiOverviewCache.length > 4000) {
          nextProps.aiOverviewCache = nextProps.aiOverviewCache.slice(0, 4000);
        }
        return { ...b, props: nextProps };
      }
      if (b.type === "webClip" && b.props) {
        const nextProps = { ...b.props };
        if (typeof nextProps.contentCache === "string" && nextProps.contentCache.length > 4000) {
          nextProps.contentCache = nextProps.contentCache.slice(0, 4000);
        }
        return { ...b, props: nextProps };
      }
      return b;
    }),
  }));
}

function compactNotesForStorage(notes: readonly KnowledgeNote[]): KnowledgeNote[] {
  return notes.map((n) => ({
    ...n,
    blocks: Array.isArray(n.blocks) ? n.blocks.map(pruneBlockDefaults) : [],
  }));
}

function persistNotesToLocalStorage(notes: readonly KnowledgeNote[]): void {
  const compact = compactNotesForStorage(notes);
  try {
    localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(compact));
  } catch {
    try {
      localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(stripDerivedCachesForQuota(compact)));
    } catch {
      // Ignore storage errors if still over quota.
    }
  }
}

export function flushScheduledNotesSave(): void {
  if (localSaveTimer !== null) {
    clearTimeout(localSaveTimer);
    localSaveTimer = null;
  }
  if (pendingLocalNotes !== null) {
    const snapshot = pendingLocalNotes;
    pendingLocalNotes = null;
    persistNotesToLocalStorage(snapshot);
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flushScheduledNotesSave);
  window.addEventListener("beforeunload", flushScheduledNotesSave);
}

export function saveKnowledgeNotes(notes: readonly KnowledgeNote[]): void {
  if (localSaveTimer !== null) {
    clearTimeout(localSaveTimer);
    localSaveTimer = null;
  }
  pendingLocalNotes = null;
  persistNotesToLocalStorage(notes);
}

/** Debounced localStorage save for high-frequency typing so main-thread JSON.stringify never blocks keystrokes. */
export function scheduleSaveKnowledgeNotes(notes: readonly KnowledgeNote[], delayMs = 260): void {
  pendingLocalNotes = notes;
  if (localSaveTimer !== null) clearTimeout(localSaveTimer);
  localSaveTimer = setTimeout(flushScheduledNotesSave, delayMs);
}

export function loadActiveNoteId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_NOTE_KEY);
  } catch {
    return null;
  }
}

export function saveActiveNoteId(id: string | null): void {
  try {
    if (id) localStorage.setItem(ACTIVE_NOTE_KEY, id);
    else localStorage.removeItem(ACTIVE_NOTE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export function createKnowledgeNote(
  notes: readonly KnowledgeNote[],
  options: {
    id?: string;
    title?: string;
    folderId?: string | null;
    parentId?: string | null;
    kind?: NoteKind;
    databaseId?: string | null;
    props?: Record<string, unknown>;
    database?: NoteDatabaseConfig | null;
    icon?: string | null;
    cover?: NoteCoverTheme | null;
    tags?: string[];
    blocks?: NoteBlockLike[];
  } = {},
): { notes: KnowledgeNote[]; created: KnowledgeNote } {
  const parent = options.parentId ? notes.find((n) => n.id === options.parentId) : null;
  const created: KnowledgeNote = {
    id: options.id ?? nextId("note"),
    title: options.title ?? "",
    folderId: options.folderId !== undefined ? options.folderId : (parent?.folderId ?? null),
    parentId: parent ? parent.id : null,
    ...(options.kind === "database" ? { kind: "database" as const } : {}),
    ...(options.databaseId ? { databaseId: options.databaseId } : {}),
    ...(options.props ? { props: { ...options.props } } : {}),
    ...(options.database ? { database: options.database } : {}),
    icon: options.icon ?? null,
    cover: options.cover ?? null,
    pinned: false,
    tags: options.tags ?? [],
    fullWidth: options.kind === "database",
    smallText: false,
    fontStyle: "latex",
    locked: false,
    comments: [],
    blocks: options.blocks ?? [
      {
        type: "toggleListItem",
        content: "",
        children: [{ type: "paragraph", content: "" }],
      },
    ],
    updatedAt: Date.now(),
  };
  return { notes: [created, ...notes], created };
}

export function updateKnowledgeNote(
  notes: readonly KnowledgeNote[],
  id: string,
  patch: Partial<
    Pick<
      KnowledgeNote,
      | "title"
      | "folderId"
      | "parentId"
      | "kind"
      | "databaseId"
      | "props"
      | "database"
      | "deletedAt"
      | "icon"
      | "cover"
      | "pinned"
      | "tags"
      | "fullWidth"
      | "smallText"
      | "fontStyle"
      | "locked"
      | "comments"
      | "blocks"
    >
  >,
): KnowledgeNote[] {
  return notes.map((note) =>
    note.id === id ? { ...note, ...patch, updatedAt: Math.max(Date.now(), note.updatedAt + 1) } : note,
  );
}

export function toggleNotePinned(notes: readonly KnowledgeNote[], id: string): KnowledgeNote[] {
  return notes.map((note) =>
    note.id === id ? { ...note, pinned: !note.pinned, updatedAt: Date.now() } : note,
  );
}

export function duplicateKnowledgeNote(
  notes: readonly KnowledgeNote[],
  id: string,
  newId?: string,
): { notes: KnowledgeNote[]; created: KnowledgeNote | null } {
  const source = notes.find((n) => n.id === id);
  if (!source) return { notes: [...notes], created: null };
  const clonedBlocks = JSON.parse(JSON.stringify(source.blocks)) as NoteBlockLike[];
  const created: KnowledgeNote = {
    ...source,
    id: newId ?? nextId("note"),
    title: source.title.trim() ? `${source.title.trim()}（副本）` : "未命名笔记（副本）",
    pinned: false,
    locked: false,
    blocks: clonedBlocks,
    updatedAt: Date.now(),
  };
  return { notes: [created, ...notes], created };
}

export function deleteKnowledgeNote(notes: readonly KnowledgeNote[], id: string): KnowledgeNote[] {
  const target = notes.find((n) => n.id === id);
  const fallbackParent = target?.parentId ?? null;
  return notes
    .filter((note) => note.id !== id)
    .map((note) => (note.parentId === id ? { ...note, parentId: fallbackParent } : note));
}

export function getActiveNotes(notes: readonly KnowledgeNote[]): KnowledgeNote[] {
  return notes.filter((n) => !n.deletedAt);
}

export function getTrashedNotes(notes: readonly KnowledgeNote[]): KnowledgeNote[] {
  return notes
    .filter((n) => Boolean(n.deletedAt))
    .sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0));
}

export function softDeleteKnowledgeNote(
  notes: readonly KnowledgeNote[],
  id: string,
  now = Date.now(),
): KnowledgeNote[] {
  return notes.map((n) =>
    n.id === id ? { ...n, deletedAt: now, pinned: false } : n,
  );
}

export function restoreKnowledgeNote(notes: readonly KnowledgeNote[], id: string): KnowledgeNote[] {
  return notes.map((n) => {
    if (n.id !== id) return n;
    const copy = { ...n };
    delete copy.deletedAt;
    return { ...copy, updatedAt: Date.now() };
  });
}

export function emptyNotesTrash(notes: readonly KnowledgeNote[]): KnowledgeNote[] {
  return notes.filter((n) => !n.deletedAt);
}

export function getNoteAncestors(notes: readonly KnowledgeNote[], noteId: string): KnowledgeNote[] {
  const byId = new Map(notes.map((n) => [n.id, n]));
  const chain: KnowledgeNote[] = [];
  const visited = new Set<string>([noteId]);
  let cur = byId.get(noteId)?.parentId ?? null;
  while (cur && !visited.has(cur)) {
    visited.add(cur);
    const parent = byId.get(cur);
    if (!parent) break;
    chain.unshift(parent);
    cur = parent.parentId ?? null;
  }
  return chain;
}

export function createNoteFolder(
  folders: readonly NoteFolder[],
  name: string,
  id?: string,
): { folders: NoteFolder[]; created: NoteFolder } {
  const created: NoteFolder = { id: id ?? nextId("nfold"), name: name.trim(), collapsed: false };
  return { folders: [...folders, created], created };
}

export function toggleNoteFolderCollapsed(folders: readonly NoteFolder[], id: string): NoteFolder[] {
  return folders.map((folder) =>
    folder.id === id ? { ...folder, collapsed: !folder.collapsed } : folder,
  );
}

export function renameNoteFolder(folders: readonly NoteFolder[], id: string, name: string): NoteFolder[] {
  const trimmed = name.trim();
  return folders.map((folder) => (folder.id === id ? { ...folder, name: trimmed } : folder));
}

export function deleteNoteFolder(
  folders: readonly NoteFolder[],
  notes: readonly KnowledgeNote[],
  folderId: string,
): { folders: NoteFolder[]; notes: KnowledgeNote[] } {
  return {
    folders: folders.filter((folder) => folder.id !== folderId),
    notes: notes.map((note) => (note.folderId === folderId ? { ...note, folderId: null } : note)),
  };
}

function inlineContentToText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const item of content) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    if (obj.type === "inlineMath" && obj.props && typeof (obj.props as Record<string, unknown>).latex === "string") {
      parts.push(String((obj.props as Record<string, unknown>).latex));
    } else if (obj.type === "paperCitation" && obj.props) {
      const p = obj.props as Record<string, unknown>;
      parts.push([p.paperId, p.title].filter((x) => typeof x === "string" && x).join(" "));
    } else if (obj.type === "noteLink" && obj.props) {
      const p = obj.props as Record<string, unknown>;
      const label = String(p.display || p.raw || p.noteId || "");
      const anchor = p.anchor ? `#${String(p.anchor)}` : "";
      if (label) parts.push(`${label}${anchor}`);
    } else if (typeof obj.text === "string") parts.push(obj.text);
    else if (Array.isArray(obj.content)) parts.push(inlineContentToText(obj.content));
  }
  return parts.join("");
}

interface CachedBlockDerived {
  plainText: string;
  lowerText: string;
  stats: { blocks: number; chars: number };
  outline: NotesOutlineItem[];
}

const blockDerivedCache = new WeakMap<readonly NoteBlockLike[], CachedBlockDerived>();

function computeBlockDerived(blocks: readonly NoteBlockLike[]): CachedBlockDerived {
  const hit = blockDerivedCache.get(blocks);
  if (hit) return hit;

  const chunks: string[] = [];
  const out: NotesOutlineItem[] = [];
  let blockCount = 0;

  const walk = (list: readonly NoteBlockLike[], depth: number) => {
    for (const block of list) {
      if (!block || typeof block !== "object") continue;
      blockCount += 1;
      const id = typeof block.id === "string" ? block.id : "";

      if (block.type === "math" && typeof block.props?.latex === "string" && block.props.latex.trim()) {
        chunks.push(block.props.latex.trim());
      } else if (block.type === "mediaAsset") {
        const parts = [
          typeof block.props?.caption === "string" ? block.props.caption.trim() : "",
          typeof block.props?.name === "string" ? block.props.name.trim() : "",
          typeof block.props?.sourceLabel === "string" ? block.props.sourceLabel.trim() : "",
          typeof block.props?.summary === "string" ? block.props.summary.trim() : "",
          typeof block.props?.platform === "string" ? block.props.platform.trim() : "",
          typeof block.props?.linkUrl === "string" ? block.props.linkUrl.trim() : "",
        ].filter(Boolean);
        if (parts.length > 0) chunks.push(parts.join(" "));
      } else if (block.type === "chatEmbed") {
        const label =
          (typeof block.props?.customTitle === "string" && block.props.customTitle.trim()) ||
          (typeof block.props?.title === "string" && block.props.title.trim()) ||
          "";
        if (label) chunks.push(label);
        const chatTitle =
          label ||
          (typeof block.props?.sessionId === "string" && block.props.sessionId.trim()
            ? `对话 ${block.props.sessionId.trim().slice(0, 10)}`
            : "");
        if (chatTitle) out.push({ id, title: chatTitle, level: 2, kind: "chat" });
      } else if (block.type === "paperCard") {
        const parts = [
          typeof block.props?.title === "string" ? block.props.title.trim() : "",
          typeof block.props?.paperId === "string" ? block.props.paperId.trim() : "",
          typeof block.props?.authors === "string" ? block.props.authors.trim() : "",
          typeof block.props?.userNote === "string" ? block.props.userNote.trim() : "",
        ].filter(Boolean);
        if (parts.length > 0) chunks.push(parts.join(" "));
        const paperTitle =
          (typeof block.props?.title === "string" && block.props.title.trim()) ||
          (typeof block.props?.paperId === "string" && block.props.paperId.trim()
            ? `arXiv:${block.props.paperId.trim()}`
            : "");
        if (paperTitle) out.push({ id, title: paperTitle, level: 2, kind: "paper" });
      } else if (block.type === "widget") {
        const parts = [
          typeof block.props?.componentId === "string" ? block.props.componentId.trim() : "",
          typeof block.props?.caption === "string" ? block.props.caption.trim() : "",
          typeof block.props?.propsJson === "string" ? block.props.propsJson.slice(0, 400) : "",
        ].filter(Boolean);
        if (parts.length > 0) chunks.push(parts.join(" "));
      } else {
        const text = inlineContentToText(block.content).trim();
        if (text) {
          chunks.push(text);
          if (block.type === "heading") {
            const lvl = typeof block.props?.level === "number" ? block.props.level : 1;
            out.push({ id, title: text, level: Math.min(Math.max(lvl, 1), 3), kind: "heading" });
          } else if (block.type === "toggleListItem" && depth === 0) {
            out.push({ id, title: text, level: 2, kind: "toggle" });
          }
        }
      }

      if (Array.isArray(block.children) && block.children.length > 0) {
        walk(block.children, depth + 1);
      }
    }
  };

  walk(blocks, 0);
  const plainText = chunks.join("\n");
  const computed: CachedBlockDerived = {
    plainText,
    lowerText: plainText.toLowerCase(),
    stats: { blocks: blockCount, chars: plainText.replace(/\s+/g, "").length },
    outline: out,
  };
  blockDerivedCache.set(blocks, computed);
  return computed;
}

export function extractBlocksPlainText(blocks: readonly NoteBlockLike[]): string {
  return computeBlockDerived(blocks).plainText;
}

export function countNoteStats(blocks: readonly NoteBlockLike[]): { blocks: number; chars: number } {
  return computeBlockDerived(blocks).stats;
}

export function extractNoteOutline(blocks: readonly NoteBlockLike[]): NotesOutlineItem[] {
  return computeBlockDerived(blocks).outline;
}

export function searchKnowledgeNotes(
  notes: readonly KnowledgeNote[],
  rawQuery: string,
  tagFilter?: string | null,
): NoteSearchResult[] {
  const q = rawQuery.trim().toLowerCase();
  const results: NoteSearchResult[] = [];
  for (const note of notes) {
    if (tagFilter && !(note.tags ?? []).includes(tagFilter)) continue;
    if (!q) {
      results.push({ note, snippet: null });
      continue;
    }
    const titleHit = (note.title || "").toLowerCase().includes(q);
    const tagHit = (note.tags ?? []).some((t) => t.toLowerCase().includes(q));
    const derived = computeBlockDerived(note.blocks);
    const bodyIdx = derived.lowerText.indexOf(q);
    if (titleHit || tagHit || bodyIdx !== -1) {
      let snippet: string | null = null;
      if (bodyIdx !== -1) {
        const body = derived.plainText;
        const start = Math.max(0, bodyIdx - 18);
        const end = Math.min(body.length, bodyIdx + q.length + 34);
        snippet = `${start > 0 ? "…" : ""}${body.slice(start, end).replace(/\n+/g, " ")}${end < body.length ? "…" : ""}`;
      }
      results.push({ note, snippet });
    }
  }
  return results;
}

const ARXIV_URL_OR_ID_RE =
  /^(?:https?:\/\/(?:www\.)?(?:alphaxiv\.org|arxiv\.org)\/(?:abs|pdf|html|overview)\/|arxiv:)?([0-9]{4}\.[0-9]{4,5}(?:v\d+)?|[a-z-]+\/\d{7}(?:v\d+)?)(?:[?#].*)?$/i;

/** Extracts an arXiv / alphaXiv paper ID from a URL or bare ID, or returns null. */
export function extractAlphaXivPaperId(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const match = ARXIV_URL_OR_ID_RE.exec(trimmed);
  return match ? match[1] : null;
}

export function alphaXivAbsUrl(paperId: string): string {
  return `https://alphaxiv.org/abs/${encodeURIComponent(paperId.replace(/v\d+$/i, ""))}`;
}

const blockShape = (block: NoteBlockLike) => JSON.stringify(pruneBlockDefaults(block));

function textEdit(base: string, edited: string) {
  let start = 0;
  while (start < base.length && start < edited.length && base[start] === edited[start]) start++;
  let end = base.length;
  let editedEnd = edited.length;
  while (end > start && editedEnd > start && base[end - 1] === edited[editedEnd - 1]) {
    end--;
    editedEnd--;
  }
  return { start, end, text: edited.slice(start, editedEnd) };
}

function mergeBlockContent(base: unknown, draft: unknown, incoming: unknown): unknown {
  // Rich inline structure can only be combined safely when the same plain-text run survives.
  const plainText = (content: unknown) => {
    if (content === undefined) return "";
    if (typeof content === "string") return content;
    if (!Array.isArray(content) || content.length !== 1) return null;
    const item = content[0];
    return item?.type === "text" && typeof item.text === "string" &&
      Object.keys(item.styles ?? {}).length === 0 ? item.text : null;
  };
  const originalText = plainText(base);
  const draftText = plainText(draft);
  const incomingText = plainText(incoming);
  if (originalText === null || draftText === null || incomingText === null) return draft;
  const localEdit = textEdit(originalText, draftText);
  const remoteEdit = textEdit(originalText, incomingText);
  const [first, second] = localEdit.start <= remoteEdit.start
    ? [localEdit, remoteEdit] : [remoteEdit, localEdit];
  // Keep the active draft for overlapping edits. The saved remote revision is in note history.
  if (first.end > second.start || first.start === second.start) return draft;
  const text = originalText.slice(0, first.start) + first.text +
    originalText.slice(first.end, second.start) + second.text + originalText.slice(second.end);
  return typeof draft === "string" ? text : [{ type: "text", text, styles: {} }];
}

function collectBlockIds(blocks: readonly NoteBlockLike[], ids = new Set<string>()): Set<string> {
  for (const block of blocks) {
    if (block.id) ids.add(block.id);
    if (block.children?.length) collectBlockIds(block.children, ids);
  }
  return ids;
}

// A remote move must not create a second copy when recovering a locally edited subtree.
function recoverAbsentBlock(block: NoteBlockLike, incomingIds: Set<string>): NoteBlockLike[] {
  if (block.id && incomingIds.has(block.id)) return [];
  if (!block.children?.length) return [block];
  return [{ ...block, children: block.children.flatMap((child) => recoverAbsentBlock(child, incomingIds)) }];
}

function rebaseNoteBlocks(
  baseline: readonly NoteBlockLike[],
  local: readonly NoteBlockLike[],
  remote: NoteBlockLike[],
  incomingIds?: Set<string>,
): NoteBlockLike[] {
  const baseShape = baseline.map(blockShape);
  const localShape = local.map(blockShape);
  const remoteShape = remote.map(blockShape);
  const baseJson = JSON.stringify(baseShape);
  if (JSON.stringify(localShape) === baseJson) return remote;
  const remoteJson = JSON.stringify(remoteShape);
  if (JSON.stringify(localShape) === remoteJson) return remote;
  if (remoteJson === baseJson) return [...local];

  const diskIds = incomingIds ?? collectBlockIds(remote);
  const before = new Map(baseline.flatMap((block, i) => block.id ? [[block.id, { block, shape: baseShape[i] }]] : []));
  const drafts = new Map(local.flatMap((block, i) => block.id ? [[block.id, { block, shape: localShape[i] }]] : []));
  const merged = remote.flatMap((block, i) => {
    if (!block.id) return [block];
    const base = before.get(block.id);
    if (!base) return [block];
    const draft = drafts.get(block.id);
    if (base.shape === remoteShape[i]) return draft ? [draft.block] : [];
    if (!draft || draft.shape === base.shape || draft.shape === remoteShape[i]) return [block];

    const original = pruneBlockDefaults(base.block);
    const edited = pruneBlockDefaults(draft.block);
    const incoming = pruneBlockDefaults(block);
    const children = rebaseNoteBlocks(base.block.children ?? [], draft.block.children ?? [], block.children ?? [], diskIds);
    const withChildren = children.length || block.children ? { children } : {};
    if (draft.block.type !== block.type || draft.block.type !== base.block.type) return [{ ...block, ...withChildren }];

    const originalContent = JSON.stringify(original.content);
    const editedContent = JSON.stringify(edited.content);
    const incomingContent = JSON.stringify(incoming.content);
    let content = block.content;
    if (editedContent !== originalContent && editedContent !== incomingContent) {
      content = originalContent === incomingContent ? draft.block.content
        : mergeBlockContent(original.content, edited.content, incoming.content);
    }
    return [{ ...block, content, ...withChildren }];
  });

  let after = -1;
  for (const block of local) {
    if (!block.id) continue;
    const present = merged.findIndex((entry) => entry.id === block.id);
    if (present !== -1) {
      after = present;
    } else if (!diskIds.has(block.id) && drafts.get(block.id)?.shape !== before.get(block.id)?.shape) {
      const recovered = recoverAbsentBlock(block, diskIds);
      merged.splice(after + 1, 0, ...recovered);
      after += recovered.length;
    }
  }
  return JSON.stringify(merged.map(blockShape)) === remoteJson ? remote : merged;
}

export function rebasePendingNotes(
  baseline: readonly KnowledgeNote[],
  local: readonly KnowledgeNote[],
  remote: KnowledgeNote[],
): KnowledgeNote[] {
  const before = new Map(baseline.map((note) => [note.id, note]));
  const drafts = new Map(local.map((note) => [note.id, note]));
  const remoteIds = new Set(remote.map((note) => note.id));
  const created = local.filter((note) => !before.has(note.id) && !remoteIds.has(note.id));
  let changed = created.length > 0;

  const rebased = remote.map((note) => {
    const base = before.get(note.id);
    const draft = drafts.get(note.id);
    if (!base || !draft || draft === base || (note.locked && !base.locked) ||
        (note.deletedAt && note.deletedAt !== base.deletedAt)) return note;

    const next = { ...note };
    const fields = [
      "title", "folderId", "parentId", "kind", "databaseId", "props", "database", "deletedAt",
      "icon", "cover", "pinned", "tags", "fullWidth", "smallText", "fontStyle", "locked", "comments",
    ] as const;
    let metadataChanged = false;
    for (const key of fields) {
      const previous = JSON.stringify(base[key]);
      if (JSON.stringify(draft[key]) !== previous && JSON.stringify(note[key]) === previous) {
        Object.assign(next, { [key]: draft[key] });
        metadataChanged = true;
      }
    }

    const remoteBlocks = preservePendingPaperBodies(base.blocks, draft.blocks, preservePendingTaskBodies(base.blocks, draft.blocks, note.blocks));
    const blocks = rebaseNoteBlocks(base.blocks, draft.blocks, remoteBlocks);
    if (!metadataChanged && blocks === note.blocks) return note;
    changed = true;
    return { ...next, blocks, updatedAt: Math.max(Date.now(), note.updatedAt + 1) };
  });
  return changed ? [...created, ...rebased] : remote;
}

export interface NotesStateRevision {
  notes: Record<string, string>;
  folders: string;
}

interface NotesSnapshot {
  folders: NoteFolder[];
  notes: KnowledgeNote[];
  exists?: boolean;
  revision?: NotesStateRevision;
  requestOrder?: number;
}

let notesRequestOrder = 0;

type NotesSyncResult =
  | { status: "saved"; revision?: NotesStateRevision; requestOrder: number }
  | { status: "conflict" | "unavailable" };

/** Dev-bridge persistence helpers (gracefully fall back to /api/notes when running under full `orx`). */
export async function fetchRemoteKnowledgeNotes(
  apiFallback?: () => Promise<{ folders: NoteFolder[]; notes: KnowledgeNote[] }>,
): Promise<NotesSnapshot | null> {
  const requestOrder = ++notesRequestOrder;
  try {
    const devRes = await fetch("/__notes/state", { cache: "no-store" });
    if (devRes.ok) {
      const ct = devRes.headers.get("content-type") ?? "";
      if (ct.includes("application/json")) {
        const data = (await devRes.json()) as { folders?: unknown[]; notes?: unknown[] } & Pick<NotesSnapshot, "exists" | "revision">;
        return {
          exists: data.exists,
          revision: data.revision,
          requestOrder,
          folders: Array.isArray(data.folders)
            ? data.folders.map(normalizeNoteFolder).filter((x): x is NoteFolder => x !== null)
            : [],
          notes: Array.isArray(data.notes)
            ? data.notes.map(normalizeKnowledgeNote).filter((x): x is KnowledgeNote => x !== null)
            : [],
        };
      }
    }
  } catch {
    // Fall through to backend API
  }
  if (apiFallback) {
    try {
      const remote = await apiFallback();
      return {
        requestOrder,
        folders: remote.folders.map(normalizeNoteFolder).filter((x): x is NoteFolder => x !== null),
        notes: remote.notes.map(normalizeKnowledgeNote).filter((x): x is KnowledgeNote => x !== null),
      };
    } catch {
      return null;
    }
  }
  return null;
}

export async function syncRemoteKnowledgeNotes(
  payload: { folders: NoteFolder[]; notes: KnowledgeNote[] },
  options?: {
    revision?: NotesStateRevision;
    baselineNotes: readonly KnowledgeNote[];
    deletedNoteIds?: readonly string[];
  },
  apiFallback?: (body: { folders: NoteFolder[]; notes: KnowledgeNote[] }) => Promise<unknown>,
): Promise<NotesSyncResult> {
  const compactPayload = {
    folders: payload.folders,
    notes: compactNotesForStorage(payload.notes),
  };
  const baseline = options?.revision;
  const before = new Map(options?.baselineNotes.map((note) => [note.id, note]));
  const body = baseline ? {
    ...compactPayload,
    baseline,
    updatedNoteIds: payload.notes.filter((note) => before.get(note.id) !== note).map((note) => note.id),
    deletedNoteIds: options?.deletedNoteIds ?? [],
  } : compactPayload;
  try {
    const devRes = await fetch("/__notes/state", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (devRes.status === 409) return { status: "conflict" };
    if (devRes.ok && (devRes.headers.get("content-type") ?? "").includes("application/json")) {
      const result = (await devRes.json()) as { mergedExternal?: boolean; revision?: NotesStateRevision };
      if (result.mergedExternal) return { status: "conflict" };
      // A read started before this write was confirmed can still contain its old baseline.
      return { status: "saved", revision: result.revision, requestOrder: ++notesRequestOrder };
    }
  } catch {
    // Fall through to backend API.
  }
  if (apiFallback && !baseline) {
    try {
      await apiFallback(compactPayload);
      return { status: "saved", requestOrder: ++notesRequestOrder };
    } catch {
      // Offline / dev fallback keeps localStorage as truth.
    }
  }
  return { status: "unavailable" };
}

export const MEDIA_ASSET_NOTE_ID = "note_media_assets";
export const NOTES_EXTERNAL_UPDATE_EVENT = "orx:notes-external-update";

export interface MediaAssetInput {
  kind: "image" | "video";
  src: string;
  name?: string;
  caption?: string;
  sourceLabel?: string;
}

export interface NotesExternalUpdateDetail extends NotesSnapshot {
  targetNoteId: string;
}

/**
 * Pure helper: append a `mediaAsset` block into either `targetNoteId` (if found) or
 * the dedicated `素材库（图/视频）` note (auto-creating it on first use).
 */
export function appendMediaAssetToNotes(
  notes: readonly KnowledgeNote[],
  asset: MediaAssetInput,
  targetNoteId?: string | null,
): { notes: KnowledgeNote[]; targetNote: KnowledgeNote; duplicate: boolean } {
  const cleanSrc = asset.src.trim();
  const cleanName = (asset.name || "").trim() || (asset.kind === "video" ? "video.mp4" : "image.png");
  const cleanCaption = (asset.caption || "").trim();
  const cleanSource = (asset.sourceLabel || "").trim();
  const now = Date.now();

  const existingTarget =
    (targetNoteId ? notes.find((n) => n.id === targetNoteId) : undefined) ??
    (!targetNoteId
      ? notes.find((n) => n.id === MEDIA_ASSET_NOTE_ID) ??
        notes.find((n) => (n.tags ?? []).includes("素材") && n.title.includes("素材库"))
      : undefined);

  const assetBlock: NoteBlockLike = {
    id: `media_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    type: "mediaAsset",
    props: {
      kind: asset.kind,
      src: cleanSrc,
      name: cleanName,
      caption: cleanCaption,
      sourceLabel: cleanSource,
      widthPx: 0,
    },
  };

  if (existingTarget) {
    const alreadyPresent = existingTarget.blocks.some(
      (b) => b.type === "mediaAsset" && typeof b.props?.src === "string" && b.props.src === cleanSrc,
    );
    if (alreadyPresent) {
      return { notes: [...notes], targetNote: existingTarget, duplicate: true };
    }
    const updatedTarget: KnowledgeNote = {
      ...existingTarget,
      blocks: [...existingTarget.blocks, assetBlock],
      updatedAt: now,
    };
    const nextNotes = notes.map((n) => (n.id === existingTarget.id ? updatedTarget : n));
    return { notes: nextNotes, targetNote: updatedTarget, duplicate: false };
  }

  const createdInbox: KnowledgeNote = {
    id: MEDIA_ASSET_NOTE_ID,
    title: "素材库（图/视频）",
    folderId: null,
    parentId: null,
    icon: "🎬",
    cover: null,
    pinned: false,
    tags: ["素材"],
    blocks: [
      {
        id: `media_intro_${now.toString(36)}`,
        type: "callout",
        props: { tone: "paper", icon: "🎬" },
        content: [
          {
            type: "text",
            text: "从 OpenResearch 对话、产物或预览中收藏的图片与视频会自动汇总在这里，可自由填写实验备注、调整大小或整理到其他笔记。",
            styles: {},
          },
        ],
      },
      assetBlock,
    ],
    updatedAt: now,
  };
  return {
    notes: [createdInbox, ...notes],
    targetNote: createdInbox,
    duplicate: false,
  };
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read file"));
    reader.readAsDataURL(file);
  });
}

export async function uploadNoteMediaFile(
  file: File,
): Promise<{ url: string; name: string; kind: "image" | "video" }> {
  const kind: "image" | "video" = file.type.startsWith("video/") ? "video" : "image";
  const fallbackName = file.name || (kind === "video" ? "pasted-video.mp4" : "pasted-image.png");
  try {
    const res = await fetch("/__notes/assets", {
      method: "POST",
      headers: {
        "content-type": file.type || (kind === "video" ? "video/mp4" : "image/png"),
        "x-filename": encodeURIComponent(fallbackName),
      },
      body: file,
    });
    if (res.ok && (res.headers.get("content-type") ?? "").includes("application/json")) {
      const data = (await res.json()) as { url?: string; name?: string };
      if (data.url) return { url: data.url, name: data.name || fallbackName, kind };
    }
  } catch {
    // Fall back to inline data URL when local asset bridge is unavailable
  }
  const dataUrl = await readFileAsDataUrl(file);
  return { url: dataUrl, name: fallbackName, kind };
}

/**
 * Collect any image or video from anywhere in OpenResearch into the dedicated
 * 「素材库（图/视频）」 note or currently active note, persisting safely to disk
 * and notifying any mounted `NotesTab` live.
 */
export async function collectMediaAssetToNotes(
  asset: MediaAssetInput,
  mode: "inbox" | "active" = "inbox",
): Promise<{ targetNote: KnowledgeNote; duplicate: boolean }> {
  const targetId = mode === "active" ? loadActiveNoteId() : null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const remote = await fetchRemoteKnowledgeNotes();
    if (!remote && attempt > 0) continue;
    const useRemote = remote && (remote.exists === true || remote.notes.length > 0 || remote.folders.length > 0);
    const baseNotes = useRemote ? remote.notes : loadKnowledgeNotes();
    const folders = useRemote ? remote.folders : loadNoteFolders();
    const result = appendMediaAssetToNotes(baseNotes, asset, targetId);
    if (result.duplicate) return result;

    const save = remote ? await syncRemoteKnowledgeNotes({ folders, notes: result.notes }, {
      baselineNotes: useRemote ? baseNotes : [],
      revision: remote.revision,
    }) : undefined;
    if (save?.status === "conflict") continue;
    if (save?.status === "unavailable" && remote?.revision) break;

    const unclaimed = typeof window === "undefined" || window.dispatchEvent(
      new CustomEvent<NotesExternalUpdateDetail>(NOTES_EXTERNAL_UPDATE_EVENT, {
        cancelable: true,
        detail: {
          notes: result.notes,
          folders,
          revision: save?.status === "saved" ? save.revision : undefined,
          requestOrder: save?.status === "saved" ? save.requestOrder : undefined,
          targetNoteId: result.targetNote.id,
        },
      }),
    );
    if (unclaimed) {
      saveKnowledgeNotes(result.notes);
      saveNoteFolders(folders);
    }
    return result;
  }
  throw new Error("笔记保存时发生冲突，请重新收藏。");
}

/* ============================================================================
 * Collaboration, Peer-Review Bundle (.orxnote.json) & Academic LaTeX (.tex) Export
 * ============================================================================ */
export interface NoteShareBundle {
  format: "openresearch-note-v1";
  exportedAt: number;
  note: KnowledgeNote;
  components: Array<{ manifest: Record<string, unknown>; code: string }>;
}

export function buildNoteShareBundle(
  note: KnowledgeNote,
  allComponents: ReadonlyArray<{ manifest: { id: string } & Record<string, unknown>; code: string }>,
): NoteShareBundle {
  const usedIds = new Set<string>();
  const walk = (list: readonly NoteBlockLike[]) => {
    for (const b of list) {
      if (b.type === "widget" && typeof b.props?.componentId === "string" && b.props.componentId) {
        usedIds.add(b.props.componentId);
      }
      if (Array.isArray(b.children)) walk(b.children);
    }
  };
  walk(note.blocks);
  const bundledComponents = allComponents
    .filter((c) => usedIds.has(c.manifest.id))
    .map((c) => ({ manifest: { ...c.manifest }, code: c.code }));
  return {
    format: "openresearch-note-v1",
    exportedAt: Date.now(),
    note: JSON.parse(JSON.stringify(note)) as KnowledgeNote,
    components: bundledComponents,
  };
}

export function parseNoteShareBundle(raw: string): NoteShareBundle {
  const parsed = JSON.parse(raw) as Record<string, unknown>;
  if (!parsed || typeof parsed !== "object") {
    throw new Error("无效的笔记协作包 JSON");
  }
  const rawNote = parsed.format === "openresearch-note-v1" ? parsed.note : parsed;
  const note = normalizeKnowledgeNote(rawNote);
  if (!note) {
    throw new Error("协作包中未找到合法的笔记结构");
  }
  const components = Array.isArray(parsed.components)
    ? parsed.components.filter(
        (c): c is { manifest: Record<string, unknown>; code: string } =>
          Boolean(c && typeof c === "object" && typeof (c as Record<string, unknown>).code === "string"),
      )
    : [];
  return {
    format: "openresearch-note-v1",
    exportedAt: typeof parsed.exportedAt === "number" ? parsed.exportedAt : Date.now(),
    note: { ...note, id: nextId("note") },
    components,
  };
}

function escapeLatexText(s: string): string {
  return s
    .replace(/\\/g, "\\textbackslash{}")
    .replace(/([&%$#_{}])/g, "\\$1")
    .replace(/~/g, "\\textasciitilde{}")
    .replace(/\^/g, "\\textasciicircum{}");
}

function inlineToLatex(content: unknown): string {
  if (typeof content === "string") return escapeLatexText(content);
  if (!Array.isArray(content)) return "";
  return content
    .map((item) => {
      if (!item || typeof item !== "object") return "";
      const obj = item as Record<string, unknown>;
      if (obj.type === "inlineMath" && obj.props && typeof (obj.props as Record<string, unknown>).latex === "string") {
        return `$${String((obj.props as Record<string, unknown>).latex)}$`;
      }
      if (obj.type === "paperCitation" && obj.props) {
        const p = obj.props as Record<string, unknown>;
        const pid = String(p.paperId ?? "");
        const title = escapeLatexText(String(p.title ?? pid));
        const href = String(p.url ?? (pid ? alphaXivAbsUrl(pid) : ""));
        return href ? `\\href{${href}}{[${escapeLatexText(pid || "Paper")}] ${title}}` : title;
      }
      if (obj.type === "noteLink" && obj.props) {
        const p = obj.props as Record<string, unknown>;
        const label = String(p.display || p.raw || p.noteId || "");
        const anchor = p.anchor ? `#${String(p.anchor)}` : "";
        return escapeLatexText(`${label}${anchor}`);
      }
      if (obj.type === "link" && typeof obj.href === "string") {
        const label = inlineToLatex(obj.content) || escapeLatexText(obj.href);
        return `\\href{${obj.href}}{${label}}`;
      }
      if (typeof obj.text === "string") {
        let t = escapeLatexText(obj.text);
        const styles = (obj.styles as Record<string, unknown>) ?? {};
        if (styles.code) t = `\\texttt{${t}}`;
        if (styles.bold) t = `\\textbf{${t}}`;
        if (styles.italic) t = `\\textit{${t}}`;
        return t;
      }
      return "";
    })
    .join("");
}

export function exportNoteToLatex(note: KnowledgeNote): string {
  const lines: string[] = [
    "\\documentclass[11pt,a4paper]{article}",
    "\\usepackage[UTF8]{ctex}",
    "\\usepackage{amsmath,amssymb,graphicx,hyperref,booktabs}",
    "\\usepackage[margin=2.4cm]{geometry}",
    `\\title{${escapeLatexText(note.title.trim() || "Untitled Research Note")}}`,
    `\\date{${new Date(note.updatedAt).toISOString().slice(0, 10)}}`,
    "\\begin{document}",
    "\\maketitle",
    "",
  ];

  const emitBlocks = (blocks: readonly NoteBlockLike[]) => {
    for (const b of blocks) {
      if (!b || typeof b !== "object") continue;
      if (b.type === "heading") {
        const lvl = Number(b.props?.level ?? 1);
        const cmd = lvl === 1 ? "section" : lvl === 2 ? "subsection" : "subsubsection";
        lines.push(`\\${cmd}{${inlineToLatex(b.content)}}`);
      } else if (b.type === "math") {
        const latex = String(b.props?.latex ?? "").trim();
        if (latex) lines.push("\\begin{equation}", latex, "\\end{equation}");
      } else if (b.type === "mediaAsset") {
        const kind = String(b.props?.kind ?? "image");
        const src = String(b.props?.src ?? "");
        const linkUrl = String(b.props?.linkUrl ?? src);
        const cap = String(b.props?.caption ?? b.props?.name ?? "").trim();
        if (kind === "social") {
          lines.push(
            `\\noindent\\textbf{[${escapeLatexText(String(b.props?.platform || "Link"))}]} \\href{${linkUrl}}{${escapeLatexText(cap || linkUrl)}}`,
            "",
          );
        } else {
          lines.push(
            "\\begin{figure}[htbp]",
            "  \\centering",
            `  % Asset URL: ${src}`,
            `  \\includegraphics[width=0.82\\textwidth]{${escapeLatexText(String(b.props?.name || "figure.png"))}}`,
            ...(cap ? [`  \\caption{${escapeLatexText(cap)}}`] : []),
            "\\end{figure}",
          );
        }
      } else if (b.type === "codeBlock") {
        const raw = typeof b.content === "string" ? b.content : inlineContentToText(b.content);
        lines.push("\\begin{verbatim}", raw, "\\end{verbatim}");
      } else if (b.type === "callout") {
        lines.push("\\begin{quote}", inlineToLatex(b.content), "\\end{quote}");
      } else if (b.type === "paperCard") {
        const pTitle = String(b.props?.title ?? b.props?.paperId ?? "Paper").trim();
        const pUrl = String(b.props?.url ?? "").trim();
        const pNote = String(b.props?.userNote ?? "").trim();
        lines.push(`\\subsection{${escapeLatexText(pTitle)}}`);
        if (pUrl) lines.push(`\\noindent\\href{${pUrl}}{${escapeLatexText(pUrl)}}`, "");
        if (pNote) lines.push(escapeLatexText(pNote), "");
      } else if (b.type === "widget") {
        const cid = String(b.props?.componentId ?? "widget");
        lines.push(`% [Interactive MCP Component: ${cid}]`);
      } else {
        const txt = inlineToLatex(b.content).trim();
        if (txt) lines.push(txt, "");
      }
      if (Array.isArray(b.children) && b.children.length > 0) {
        emitBlocks(b.children);
      }
    }
  };

  emitBlocks(note.blocks);
  if ((note.comments ?? []).length > 0) {
    lines.push("", "\\section*{Peer Review Comments}", "\\begin{itemize}");
    for (const c of note.comments ?? []) {
      lines.push(`  \\item \\textbf{${escapeLatexText(c.author)}}: ${escapeLatexText(c.text)}`);
    }
    lines.push("\\end{itemize}");
  }
  lines.push("\\end{document}", "");
  return lines.join("\n");
}

export interface CitedPaperInfo {
  paperId: string;
  title: string;
  authors?: string;
  url: string;
  anchorBlockId?: string | null;
}

function cleanMdSnippet(raw: string, maxLen = 280): string {
  const stripped = raw
    .replace(/^#+\s+.*$/gm, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`>#]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (stripped.length <= maxLen) return stripped;
  return `${stripped.slice(0, maxLen).trim()}…`;
}

/**
 * Extracts a concise AI Summary AND structured 4-Element Academic Digest
 * (`任务 Task` · `问题 Problem` · `方法 Method` · `结果 Results`) from alphaXiv overview/abstract markdown.
 */
export function extractPaperAcademicDigest(
  markdown: string,
  paperTitle: string,
): {
  summary: string;
  task: string;
  problem: string;
  method: string;
  results: string;
} {
  const src = (markdown || "").trim();
  if (!src) {
    return {
      summary: `《${paperTitle}》核心内容概览（可点击右侧栏查看原文 PDF 或与 Agent 共读）。`,
      task: `围绕《${paperTitle}》展开的核心研究任务。`,
      problem: "现有方法在效率、泛化性或精度上的关键瓶颈（待补充）。",
      method: "论文提出的核心建模框架与关键算法设计（待补充）。",
      results: "主实验与消融实验相对基线的核心指标提升（待补充）。",
    };
  }

  const sections: Array<{ heading: string; body: string }> = [];
  const lines = src.split(/\r?\n/);
  let curHeading = "intro";
  let curBuf: string[] = [];
  for (const line of lines) {
    const hm = /^#{1,4}\s+(.+)$/.exec(line.trim());
    if (hm) {
      if (curBuf.join("\n").trim()) {
        sections.push({ heading: curHeading.toLowerCase(), body: curBuf.join("\n").trim() });
      }
      curHeading = hm[1].trim();
      curBuf = [];
    } else {
      curBuf.push(line);
    }
  }
  if (curBuf.join("\n").trim()) {
    sections.push({ heading: curHeading.toLowerCase(), body: curBuf.join("\n").trim() });
  }

  const pickSection = (keywords: string[]): string => {
    for (const s of sections) {
      if (keywords.some((k) => s.heading.includes(k))) {
        const cleaned = cleanMdSnippet(s.body, 220);
        if (cleaned.length > 20) return cleaned;
      }
    }
    return "";
  };

  const fullPlain = cleanMdSnippet(src, 900);
  const sentences = fullPlain
    .split(/(?<=[.!?。！？])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 12);

  const summary =
    pickSection(["summary", "tl;dr", "abstract", "overview", "摘要", "概述"]) ||
    sentences.slice(0, 3).join(" ") ||
    cleanMdSnippet(src, 260);

  const task =
    pickSection(["introduction", "background", "task", "goal", "objective", "任务", "背景"]) ||
    sentences[0] ||
    summary;

  const problem =
    pickSection(["problem", "challenge", "motivation", "limitation", "痛点", "问题", "挑战", "动机"]) ||
    sentences.find((s) => /however|challenge|limit|bottleneck|struggle|lack|difficult|问题|瓶颈|挑战|然而/i.test(s)) ||
    sentences[1] ||
    "针对现有基线在复杂场景下的性能与泛化瓶颈展开改进。";

  const method =
    pickSection(["method", "approach", "architecture", "framework", "model", "algorithm", "方法", "模型", "架构"]) ||
    sentences.find((s) => /propose|introduce|present|design|formulate|framework|method|提出|设计|构建|引入/i.test(s)) ||
    sentences[Math.min(2, Math.max(0, sentences.length - 1))] ||
    "见右侧文献导读中的核心架构与公式推导。";

  const results =
    pickSection(["experiment", "result", "evaluation", "performance", "ablation", "实验", "结果", "评估"]) ||
    sentences.find((s) => /outperform|achieve|improve|gain|sota|state-of-the-art|benchmark|%|提升|超越|实验表明/i.test(s)) ||
    sentences[sentences.length - 1] ||
    "在基准评测与消融实验中取得稳定优于基线的表现。";

  return { summary, task, problem, method, results };
}

export function buildSummaryNoteBlocks(paper: CitedPaperInfo, summary: string): NoteBlockLike[] {
  const tag = paper.paperId ? `arXiv:${paper.paperId.replace(/v\d+$/i, "")}` : paper.title;
  return [
    {
      type: "callout",
      props: { tone: "paper", icon: "†" },
      content: [
        { type: "text", text: `[${tag}] AI 摘要 — `, styles: { bold: true } },
        { type: "text", text: summary, styles: {} },
      ],
    },
  ];
}

export function buildFourElementsNoteBlocks(
  paper: CitedPaperInfo,
  digest: { task: string; problem: string; method: string; results: string },
): NoteBlockLike[] {
  const shortTitle =
    paper.title.length > 56 ? `${paper.title.slice(0, 56).trim()}…` : paper.title;
  return [
    {
      type: "toggleListItem",
      content: [
        {
          type: "text",
          text: `文献精要 · ${shortTitle}${paper.paperId ? ` (${paper.paperId.replace(/v\d+$/i, "")})` : ""}`,
          styles: { bold: true },
        },
      ],
      children: [
        {
          type: "bulletListItem",
          content: [
            { type: "text", text: "任务 (Task)：", styles: { bold: true } },
            { type: "text", text: digest.task, styles: {} },
          ],
        },
        {
          type: "bulletListItem",
          content: [
            { type: "text", text: "问题 (Problem)：", styles: { bold: true } },
            { type: "text", text: digest.problem, styles: {} },
          ],
        },
        {
          type: "bulletListItem",
          content: [
            { type: "text", text: "方法 (Method)：", styles: { bold: true } },
            { type: "text", text: digest.method, styles: {} },
          ],
        },
        {
          type: "bulletListItem",
          content: [
            { type: "text", text: "结果 (Results)：", styles: { bold: true } },
            { type: "text", text: digest.results, styles: {} },
          ],
        },
      ],
    },
  ];
}

export type SocialPlatformId =
  | "xiaohongshu"
  | "bilibili"
  | "youtube"
  | "github"
  | "arxiv"
  | "x"
  | "zhihu"
  | "web";

export interface ParsedSocialShare {
  url: string;
  extractedTitle: string;
  summary: string;
  platform: SocialPlatformId;
  platformLabel: string;
  badgeIcon: string;
  embedVideoUrl: string | null;
}

export function detectSocialPlatform(url: string): {
  platform: SocialPlatformId;
  platformLabel: string;
  badgeIcon: string;
  embedVideoUrl: string | null;
} {
  const lower = url.toLowerCase();
  if (lower.includes("xiaohongshu.com") || lower.includes("xhslink.com")) {
    return { platform: "xiaohongshu", platformLabel: "小红书", badgeIcon: "📕", embedVideoUrl: null };
  }
  if (lower.includes("bilibili.com") || lower.includes("b23.tv")) {
    const bvMatch = /\/video\/(BV[0-9A-Za-z]+)/i.exec(url);
    const embedVideoUrl = bvMatch
      ? `https://player.bilibili.com/player.html?bvid=${encodeURIComponent(bvMatch[1])}&high_quality=1&autoplay=0`
      : null;
    return { platform: "bilibili", platformLabel: "Bilibili", badgeIcon: "📺", embedVideoUrl };
  }
  if (lower.includes("youtube.com") || lower.includes("youtu.be")) {
    const ytMatch =
      /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/)([0-9A-Za-z_-]{6,})/.exec(url);
    const embedVideoUrl = ytMatch ? `https://www.youtube.com/embed/${ytMatch[1]}` : null;
    return { platform: "youtube", platformLabel: "YouTube", badgeIcon: "▶️", embedVideoUrl };
  }
  if (lower.includes("github.com")) {
    return { platform: "github", platformLabel: "GitHub", badgeIcon: "🐙", embedVideoUrl: null };
  }
  if (lower.includes("arxiv.org") || lower.includes("alphaxiv.org")) {
    return { platform: "arxiv", platformLabel: "arXiv", badgeIcon: "📄", embedVideoUrl: null };
  }
  if (lower.includes("x.com/") || lower.includes("twitter.com/")) {
    return { platform: "x", platformLabel: "X", badgeIcon: "𝕏", embedVideoUrl: null };
  }
  if (lower.includes("zhihu.com")) {
    return { platform: "zhihu", platformLabel: "知乎", badgeIcon: "📘", embedVideoUrl: null };
  }
  return { platform: "web", platformLabel: "网页收藏", badgeIcon: "🌐", embedVideoUrl: null };
}

/**
 * Parses raw Xiaohongshu share text (`62 【标题...】 http://xhslink.com/... 复制后打开【小红书】...`),
 * Bilibili share text (`【标题】 https://www.bilibili.com/video/BV...`), or any URL into structured metadata!
 */
export function parseSocialShareInput(raw: string): ParsedSocialShare | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const urlMatch = /https?:\/\/[^\s"'<>，。！？）】\]]+/i.exec(trimmed);
  if (!urlMatch) return null;
  const cleanUrl = urlMatch[0].replace(/[.,;!?，。！？]+$/, "");
  const meta = detectSocialPlatform(cleanUrl);

  // Extract bracketed title `【...】` (standard in Xiaohongshu & Bilibili share copy!)
  const bracketMatches = Array.from(trimmed.matchAll(/【([^】]+)】/g))
    .map((m) => m[1].trim())
    .filter((t) => t && t !== "小红书" && !/^小红书\s*App$/i.test(t));

  let extractedTitle = bracketMatches[0] ?? "";
  let summary = "";

  if (!extractedTitle) {
    const withoutUrl = trimmed
      .replace(urlMatch[0], "")
      .replace(/复制本条信息.*$/i, "")
      .replace(/复制后打开.*$/i, "")
      .replace(/^\d+\s+/, "")
      .trim();
    if (withoutUrl.length >= 2) {
      extractedTitle = withoutUrl.slice(0, 96);
    }
  } else {
    const rest = trimmed
      .replace(`【${extractedTitle}】`, "")
      .replace(urlMatch[0], "")
      .replace(/复制本条信息.*$/i, "")
      .replace(/复制后打开.*$/i, "")
      .replace(/【小红书】/g, "")
      .replace(/^\d+\s+/, "")
      .trim();
    if (rest.length >= 4) summary = rest.slice(0, 180);
  }

  return {
    url: cleanUrl,
    extractedTitle,
    summary,
    ...meta,
  };
}

/**
 * Upgrades standalone `@Paper` link paragraphs or standalone `paperCitation` paragraphs
 * into the unified collapsible `paperCard` block (`跟对话一样的折叠式文献组件`).
 */
export function upgradeStandalonePaperParagraphs(
  blocks: readonly NoteBlockLike[],
): { blocks: NoteBlockLike[]; changed: boolean } {
  let changed = false;

  const upgradeList = (list: readonly NoteBlockLike[]): NoteBlockLike[] =>
    list.map((b) => {
      const nextChildren =
        Array.isArray(b.children) && b.children.length > 0 ? upgradeList(b.children) : b.children;

      if (b.type === "paragraph" && Array.isArray(b.content) && b.content.length > 0) {
        const meaningful = (b.content as Array<Record<string, unknown>>).filter(
          (node) => !(node?.type === "text" && String(node.text ?? "").trim() === ""),
        );
        if (meaningful.length === 1) {
          const single = meaningful[0];
          if (single?.type === "paperCitation" && single.props && typeof single.props === "object") {
            const p = single.props as Record<string, unknown>;
            changed = true;
            return {
              id: b.id,
              type: "paperCard",
              props: {
                paperId: String(p.paperId ?? ""),
                title: String(p.title ?? p.paperId ?? "论文"),
                authors: String(p.authors ?? ""),
                url: String(p.url ?? ""),
                collapsed: true,
                activeTab: "digest",
                userNote: "",
                aiOverviewCache: "",
                aiOverviewSource: "",
                chatSessionId: "",
                chatProjectId: "",
                widthPx: 0,
                heightPx: 0,
              },
              children: nextChildren ?? [],
            };
          }
          if (single?.type === "link" && typeof single.href === "string") {
            const pid = extractAlphaXivPaperId(single.href);
            if (pid) {
              const rawLabel = inlineContentToText(single.content).replace(/^[@＠]\s*/, "").trim();
              changed = true;
              return {
                id: b.id,
                type: "paperCard",
                props: {
                  paperId: pid,
                  title: rawLabel || `arXiv:${pid}`,
                  authors: "",
                  url: single.href,
                  collapsed: true,
                  activeTab: "digest",
                  userNote: "",
                  aiOverviewCache: "",
                  aiOverviewSource: "",
                  chatSessionId: "",
                  chatProjectId: "",
                  widthPx: 0,
                  heightPx: 0,
                },
                children: nextChildren ?? [],
              };
            }
          }
        }
      }

      return nextChildren !== b.children ? { ...b, children: nextChildren } : b;
    });

  const next = upgradeList(blocks);
  return { blocks: changed ? next : (blocks as NoteBlockLike[]), changed };
}
