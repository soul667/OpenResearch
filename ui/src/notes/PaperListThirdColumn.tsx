// Third pane of the paper list widget: the item header (title, priority, reading
// status, copy-to-agent, tags) plus a compact switcher that hosts the three
// interchangeable reading components on the same item contract —
//   1. alphaXiv 摘要 (structured digest + official Chinese overview Markdown)
//   2. PDF 原文  (PDF.js viewer, or an inline <iframe> for a direct .pdf link)
//   3. 笔记      (the BlockNote reading-notes editor, identical to the task list)
// The arXiv / alphaXiv binding is edited inline in the switcher bar (no dialogs).
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { VALID_LINK_PROTOCOLS } from "@blocknote/core/extensions";
import { zh } from "@blocknote/core/locales";
import { useBlockNoteEditor, useCreateBlockNote } from "@blocknote/react";
import { BlockNoteView } from "@blocknote/shadcn";
import {
  BookOpen, Check, ChevronDown, Copy, ExternalLink, FileText, Flag, Link2,
  Loader2, Maximize2, Minimize2, NotebookPen, Pencil, RefreshCw, Sparkles, Tag,
} from "lucide-react";
import { Menu } from "@base-ui/react/menu";
import { copyToClipboard } from "../clipboard";
import { MenuItem, showAlert } from "../components/ui";
import { useWorkspace } from "../workspace";
import { WorkspaceDomContext } from "../WorkspaceDom";
import { releaseNoteCardSelection } from "./blockActionHelpers";
import { FolioHoverAssistant, type FolioAssistantAction } from "./FolioCapsule";
import { NotesHostContext } from "./NotesContext";
import { CapsuleIconButton, NotesSegmentedTabs } from "./NotesUiPrimitives";
import {
  alphaXivAbsUrl, extractAlphaXivPaperId, uploadNoteMediaFile, type NoteBlockLike,
} from "./notesStore";
import { extractPaperAcademicDigest, fetchPaperOverviewCached } from "./PaperCitationSystem";
import { FastPaperPdfViewer, normalizeCleanPaperId } from "./FastPaperPdfViewer";
import {
  DEFAULT_PAPER_ASSISTANT_POSITION, PAPER_PRIORITIES, PAPER_STATUSES, appendPaperNoteLines,
  appendPaperSavedOutput, buildPaperAssistantPrompt, paperAssistantPositionKey, paperOverviewExcerpt,
  paperPriority, paperStatus, parsePaperAssistantPosition, parsePaperInput,
  serializePaperAssistantPosition,
  type PaperAssistantPosition, type PaperItem, type PaperPriority, type PaperStatus, type PaperThirdTab,
} from "./paperListModel";

const statusTone: Record<PaperStatus, string> = {
  待读: "border-border-variant bg-surface/60 text-subtext",
  在读: "border-sky-500/30 bg-sky-500/12 text-sky-600 dark:text-sky-400",
  已读: "border-emerald-500/30 bg-emerald-500/12 text-emerald-600 dark:text-emerald-400",
  已归档: "border-border-variant bg-muted/10 text-muted",
};

const statusDot: Record<PaperStatus, string> = {
  待读: "bg-muted",
  在读: "bg-sky-500",
  已读: "bg-emerald-500",
  已归档: "bg-slate-400",
};

const THIRD_TABS = [
  { id: "alphaxiv", icon: <Sparkles size={11} />, label: "alphaXiv 摘要" },
  { id: "pdf", icon: <FileText size={11} />, label: "PDF 原文" },
  { id: "notes", icon: <NotebookPen size={11} />, label: "笔记" },
] as const;

const PDF_LINK_RE = /^https?:\/\/\S+\.pdf(?:[?#]\S*)?$/i;

/** Stable ids for blocks / saved outputs, with a fallback for browsers without randomUUID. */
function paperNewId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `paper-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function PaperTitle({ item, autofocus, onRename }: {
  item: PaperItem;
  /** Set right after a branch is created, so the title is renamed inline (no dialog). */
  autofocus: boolean;
  onRename: (value: string) => void;
}) {
  const [value, setValue] = useState(item.title);
  const skipSave = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (document.activeElement !== input.current) setValue(item.title);
  }, [item.title]);
  useEffect(() => {
    if (!autofocus) return;
    input.current?.focus();
    input.current?.select();
  }, [autofocus]);

  return (
    <input ref={input} aria-label="文献标题" value={value} title={item.title}
      className="orx-ghost-input min-w-0 flex-1 truncate rounded px-1 text-xs font-medium text-text hover:bg-surface focus-visible:outline-2 focus-visible:outline-focus"
      onChange={(event) => setValue(event.currentTarget.value)}
      onBlur={() => {
        const next = skipSave.current ? item.title : value.trim() || item.title;
        skipSave.current = false;
        setValue(next);
        if (next !== item.title) onRename(next);
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter" || event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          skipSave.current = event.key === "Escape";
          event.currentTarget.blur();
        }
      }}
    />
  );
}

function PaperNoteEditor({ item, editable, dark, onSave }: {
  item: PaperItem;
  editable: boolean;
  dark: boolean;
  onSave: (blocks: NoteBlockLike[]) => void;
}) {
  const { schema } = useBlockNoteEditor();
  const body = useMemo<NoteBlockLike[]>(
    () => (Array.isArray(item.bodyBlocks) ? item.bodyBlocks : []),
    [item.bodyBlocks],
  );
  const editor = useCreateBlockNote({
    schema,
    dictionary: zh,
    initialContent: body.length ? body as never : undefined,
    uploadFile: async (file) => (await uploadNoteMediaFile(file)).url,
    links: {
      isValidLink: (href) => {
        if (/^orx-note:\/\/[\w-]+(?:#[\w-]+)?$/.test(href)) return true;
        try {
          return VALID_LINK_PROTOCOLS.includes(new URL(href, window.location.href).protocol.slice(0, -1));
        } catch {
          return false;
        }
      },
    },
  });
  const source = useRef(JSON.stringify(body));
  const replacing = useRef(false);
  useEffect(() => {
    const next = JSON.stringify(body);
    if (next === source.current) return;
    source.current = next;
    replacing.current = true;
    try {
      editor.replaceBlocks(editor.document, (body.length ? body : [{ type: "paragraph" }]) as never);
    } finally {
      replacing.current = false;
    }
  }, [body, editor]);

  return (
    <div
      className="orx-notes-editor orx-note-content min-w-0 flex-1 [&_.bn-editor]:px-3.5 [&_.bn-editor]:pt-2"
      data-paper-note-editor
      onFocusCapture={(event) => releaseNoteCardSelection(editor, event.target)}
    >
      <BlockNoteView
        editor={editor}
        editable={editable}
        theme={dark ? "dark" : "light"}
        sideMenu={false}
        onChange={() => {
          if (!editable || replacing.current) return;
          const blocks = editor.document as unknown as NoteBlockLike[];
          const next = JSON.stringify(blocks);
          if (next === source.current) return;
          source.current = next;
          onSave(blocks);
        }}
      />
    </div>
  );
}

/** One-line, dialog-free arXiv / PDF binding field. Enter commits, Escape cancels. */
function PaperBindField({ initial, placeholder, onSubmit, onCancel }: {
  initial: string;
  placeholder: string;
  onSubmit: (raw: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  return (
    <input ref={input} aria-label="绑定 arXiv 或 PDF 链接" value={value} placeholder={placeholder}
      className="orx-ghost-input h-6 min-w-0 flex-1 rounded border border-border-variant bg-background px-1.5 font-mono text-[11px] text-text placeholder:font-sans placeholder:text-muted focus-visible:outline-2 focus-visible:outline-focus"
      onChange={(event) => setValue(event.currentTarget.value)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
          const next = value.trim();
          if (next) onSubmit(next);
        } else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onCancel();
        }
      }}
    />
  );
}

type OverviewPayload = Awaited<ReturnType<typeof fetchPaperOverviewCached>>;

/** `?refresh=1` bypasses both the module memory cache and the server-side overview cache. */
async function fetchPaperOverviewRefresh(paperId: string): Promise<OverviewPayload> {
  const res = await fetch(`/__notes/paper-overview?id=${encodeURIComponent(paperId)}&refresh=1`, {
    cache: "no-store",
  });
  const data = (await res.json()) as OverviewPayload;
  if (!res.ok || data.ok === false) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

export default function PaperListThirdColumn({ item, editable, dark, layoutScopeKey, autofocusTitle, onPatchItem, onRenameTitle, onEditTags, onCopyItem }: {
  item: PaperItem;
  editable: boolean;
  dark: boolean;
  /** Focus + select the title input, used right after creating a branch. */
  autofocusTitle: boolean;
  /** Scope key shared with the pane layout, so nested local editors stay isolated per widget. */
  layoutScopeKey: string | null;
  onPatchItem: (id: string, patch: Partial<PaperItem>) => void;
  /** Commits a renamed title; a paper title carrying an arXiv id also binds paperId + url. */
  onRenameTitle: (item: PaperItem, title: string) => void;
  onEditTags: (item: PaperItem) => void;
  onCopyItem: (item: PaperItem) => void;
}) {
  const workspaceDom = useContext(WorkspaceDomContext);
  const columnRef = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const portalContainer = fullscreen ? columnRef.current ?? undefined : workspaceDom.portalContainer;
  useEffect(() => {
    const updateFullscreen = () => setFullscreen(document.fullscreenElement === columnRef.current);
    document.addEventListener("fullscreenchange", updateFullscreen);
    return () => document.removeEventListener("fullscreenchange", updateFullscreen);
  }, []);

  const toggleFullscreen = async () => {
    const column = columnRef.current;
    if (!column) return;
    try {
      if (document.fullscreenElement === column) await document.exitFullscreen();
      else await column.requestFullscreen();
    } catch {
      showAlert("当前浏览器无法切换全屏", "error");
    }
  };
  const workspace = useWorkspace();
  const host = useContext(NotesHostContext);

  const resolvedId = useMemo(
    () => item.paperId || extractAlphaXivPaperId(item.url || "") || "",
    [item.paperId, item.url],
  );
  const cleanId = normalizeCleanPaperId(resolvedId);
  const directPdfUrl = useMemo(() => {
    const stored = (item.pdfUrl || "").trim();
    if (stored) return stored;
    const url = (item.url || "").trim();
    return PDF_LINK_RE.test(url) ? url : "";
  }, [item.pdfUrl, item.url]);

  // Paper-list branches are rendered with `key={item.id}`, so this seeds once per item.
  const [tab, setTab] = useState<PaperThirdTab>(() => {
    if (item.activeView) return item.activeView;
    return item.kind !== "folder" && resolvedId ? "alphaxiv" : "notes";
  });
  const [binding, setBinding] = useState(false);
  const [nearViewport, setNearViewport] = useState(false);
  useEffect(() => {
    const column = columnRef.current;
    if (!column || typeof IntersectionObserver === "undefined") {
      setNearViewport(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setNearViewport(true);
        observer.disconnect();
      }
    }, { rootMargin: "240px 0px" });
    observer.observe(column);
    return () => observer.disconnect();
  }, []);
  const [alphaXivOpened, setAlphaXivOpened] = useState(() => tab === "alphaxiv");

  const [overviewMd, setOverviewMd] = useState<string>(() => item.overviewCache ?? "");
  const [zhTitle, setZhTitle] = useState("");
  const [overviewRefreshing, setOverviewRefreshing] = useState(false);
  // Bumped by the reload button: alphaXiv renders the whole paper page itself inside the iframe.
  const [frameNonce, setFrameNonce] = useState(0);
  const [frameLoading, setFrameLoading] = useState(() => Boolean(resolvedId));
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  // Mirrors the persisted cache so the "write back only on change" guard never loops.
  const cacheRef = useRef(item.overviewCache ?? "");
  const requestedFor = useRef<string>("");

  useEffect(() => {
    if (typeof item.overviewCache === "string" && item.overviewCache !== cacheRef.current) {
      cacheRef.current = item.overviewCache;
    }
  }, [item.overviewCache]);

  const persistCache = useCallback((markdown: string) => {
    if (!editable || !markdown) return;
    const next = markdown.slice(0, 12000);
    if (next === cacheRef.current) return;
    cacheRef.current = next;
    onPatchItem(item.id, { overviewCache: next });
  }, [editable, item.id, onPatchItem]);

  // The visible pane is alphaXiv's own page; this background copy still feeds the floating
  // assistant's summaries and quick actions without re-implementing their overview UI.
  const loadOverview = useCallback(async (refresh: boolean) => {
    if (!cleanId) return;
    if (refresh) setOverviewRefreshing(true);
    try {
      const res = refresh
        ? await fetchPaperOverviewRefresh(cleanId)
        : await fetchPaperOverviewCached(cleanId);
      setOverviewMd(res.markdown || "");
      if (res.zhTitle) setZhTitle(res.zhTitle);
      persistCache(res.markdown || "");
    } catch {
      // The official iframe is the source of truth now; a failed digest fetch must not blank it.
    } finally {
      setOverviewRefreshing(false);
    }
  }, [cleanId, persistCache]);

  // One fetch per bound id: the cached body paints instantly, the network copy lands after.
  useEffect(() => {
    if (!cleanId) {
      requestedFor.current = "";
      setOverviewMd("");
      setZhTitle("");
      return;
    }
    if (!nearViewport || requestedFor.current === cleanId) return;
    requestedFor.current = cleanId;
    setOverviewMd(cacheRef.current);
    void loadOverview(false);
  }, [cleanId, loadOverview, nearViewport]);

  const switchTab = useCallback((next: PaperThirdTab) => {
    if (next === "alphaxiv") setAlphaXivOpened(true);
    setTab(next);
    if (editable && item.activeView !== next) onPatchItem(item.id, { activeView: next });
  }, [editable, item.activeView, item.id, onPatchItem]);

  /** Parse a bare id / alphaXiv / arXiv link / direct .pdf URL and bind it to the item. */
  const applyBinding = useCallback((raw: string) => {
    const text = raw.trim();
    if (!text) return;
    setBinding(false);
    const parsed = parsePaperInput(text);
    if (parsed.paperId) {
      onPatchItem(item.id, {
        paperId: parsed.paperId,
        ...(parsed.url ? { url: parsed.url } : {}),
      });
      switchTab("alphaxiv");
      return;
    }
    if (PDF_LINK_RE.test(text)) {
      onPatchItem(item.id, { pdfUrl: text });
      switchTab("pdf");
    }
  }, [item.id, onPatchItem, switchTab]);

  const digest = useMemo(
    () => extractPaperAcademicDigest(overviewMd, zhTitle || item.title),
    [overviewMd, item.title, zhTitle],
  );
  const absHref = cleanId ? alphaXivAbsUrl(cleanId) : directPdfUrl;
  // alphaXiv's own paper page owns the abstract, authors, figures and AI overview; embedding it
  // keeps this pane identical to the site instead of maintaining a second, hand-rolled digest.
  const alphaXivEmbedUrl = cleanId
    ? `https://www.alphaxiv.org/zh/abs/${encodeURIComponent(cleanId)}`
    : "";

  // Retain one frame for this paper when changing tabs. Navigate only after the element exists: a memory-cached page can finish loading before React
  // commits the JSX listener, leaving the spinner up forever. Assigning src here guarantees the
  // native load event is observed, and the nonce key remounts the frame on 刷新.
  useEffect(() => {
    if (!nearViewport || !alphaXivOpened || !alphaXivEmbedUrl) return;
    const frame = frameRef.current;
    if (!frame) return;
    setFrameLoading(true);
    const onLoad = () => setFrameLoading(false);
    frame.addEventListener("load", onLoad);
    frame.src = alphaXivEmbedUrl;
    return () => frame.removeEventListener("load", onLoad);
  }, [alphaXivEmbedUrl, alphaXivOpened, frameNonce, nearViewport]);

  // alphaXiv's page never settles its window `load` promptly (analytics/images can hold it), so
  // reveal the frame on a short timeout as well; the page paints its SSR content on its own.
  useEffect(() => {
    if (!nearViewport || !alphaXivOpened || !frameLoading) return;
    const timer = window.setTimeout(() => setFrameLoading(false), 2500);
    return () => window.clearTimeout(timer);
  }, [frameLoading, frameNonce, cleanId, nearViewport, alphaXivOpened]);

  // ------------------------------------------------------------------------------------------
  // SECTION: floating 「组件助手」 (branch 4)
  // A draggable ball that lives *inside* the third pane only, stays mounted on every reading
  // view (alphaXiv 摘要 / PDF 原文 / 笔记), and remembers the position the user parked it at.
  // ------------------------------------------------------------------------------------------
  const [assistantOpen, setAssistantOpen] = useState(false);
  const toggleAssistant = useCallback(() => setAssistantOpen((open) => !open), []);

  const assistantPosKey = useMemo(() => paperAssistantPositionKey(layoutScopeKey), [layoutScopeKey]);
  const [assistantPos, setAssistantPos] = useState<PaperAssistantPosition>(() => {
    if (typeof window === "undefined") return { ...DEFAULT_PAPER_ASSISTANT_POSITION };
    try {
      return parsePaperAssistantPosition(window.localStorage.getItem(assistantPosKey));
    } catch {
      return { ...DEFAULT_PAPER_ASSISTANT_POSITION };
    }
  });
  const posKeyRef = useRef(assistantPosKey);
  useEffect(() => {
    if (posKeyRef.current === assistantPosKey) return;
    posKeyRef.current = assistantPosKey;
    try {
      setAssistantPos(parsePaperAssistantPosition(window.localStorage.getItem(assistantPosKey)));
    } catch {
      setAssistantPos({ ...DEFAULT_PAPER_ASSISTANT_POSITION });
    }
  }, [assistantPosKey]);
  /** Drag release: keep the in-memory position and mirror it into localStorage. */
  const moveAssistant = useCallback((next: PaperAssistantPosition) => {
    setAssistantPos(next);
    try {
      window.localStorage.setItem(assistantPosKey, serializePaperAssistantPosition(next));
    } catch {
      // Storage can be blocked or full; the in-memory position still applies.
    }
  }, [assistantPosKey]);

  /**
   * Append plain lines as real BlockNote paragraphs to *this paper's* reading notes. Works the
   * same from every view: the notes tab is selected, so `PaperNoteEditor` renders the new blocks
   * immediately (and an empty fresh editor has its lone blank paragraph replaced, not appended to).
   */
  const appendMarkdownLinesToNotes = useCallback((rawText: string): boolean => {
    const nextBlocks = appendPaperNoteLines(item.bodyBlocks, rawText, paperNewId);
    if (!nextBlocks) return false;
    onPatchItem(item.id, { bodyBlocks: nextBlocks, activeView: "notes" });
    setTab("notes");
    showAlert("已插入本文献笔记", "success");
    return true;
  }, [item.bodyBlocks, item.id, onPatchItem]);

  // Bound to the current paper only: the pane is keyed by `item.id`, so a paper switch remounts.
  const [scratchpadDraft, setScratchpadDraft] = useState(() => item.scratchpad ?? "");
  const scratchpadRef = useRef(scratchpadDraft);
  scratchpadRef.current = scratchpadDraft;
  const scratchpadSaved = useRef(item.scratchpad ?? "");
  const scratchpadTimer = useRef<number | null>(null);
  const scratchpadPatch = useRef({ editable, itemId: item.id, onPatchItem });
  scratchpadPatch.current = { editable, itemId: item.id, onPatchItem };

  const flushScratchpad = useCallback((value?: string) => {
    if (!editable) return;
    const next = value ?? scratchpadRef.current;
    if (next === scratchpadSaved.current) return;
    scratchpadSaved.current = next;
    onPatchItem(item.id, { scratchpad: next });
  }, [editable, item.id, onPatchItem]);

  const updateScratchpad = useCallback((value: string) => {
    setScratchpadDraft(value);
    scratchpadRef.current = value;
    if (scratchpadTimer.current !== null) window.clearTimeout(scratchpadTimer.current);
    scratchpadTimer.current = window.setTimeout(() => {
      scratchpadTimer.current = null;
      flushScratchpad(value);
    }, 450);
  }, [flushScratchpad]);

  useEffect(() => {
    const next = item.scratchpad ?? "";
    if (next === scratchpadSaved.current) return;
    scratchpadSaved.current = next;
    setScratchpadDraft(next);
  }, [item.scratchpad]);

  // Flush a pending keystroke burst when the pane unmounts (paper switch / widget collapse).
  useEffect(() => () => {
    if (scratchpadTimer.current !== null) {
      window.clearTimeout(scratchpadTimer.current);
      scratchpadTimer.current = null;
    }
    const { editable: canEdit, itemId, onPatchItem: patch } = scratchpadPatch.current;
    if (!canEdit || scratchpadRef.current === scratchpadSaved.current) return;
    scratchpadSaved.current = scratchpadRef.current;
    patch(itemId, { scratchpad: scratchpadRef.current });
  }, []);

  const savedOutputs = useMemo(
    () => (Array.isArray(item.savedOutputs) ? item.savedOutputs : []),
    [item.savedOutputs],
  );

  /** The line 「收藏最新回复」 captures: the digest summary, else the overview's first paragraph. */
  const latestExcerpt = useMemo(() => {
    const summary = (digest.summary ?? "").trim();
    if (summary) return summary;
    return paperOverviewExcerpt(overviewMd);
  }, [digest.summary, overviewMd]);

  const saveLatestOutput = useCallback(() => {
    if (!editable) return;
    if (!latestExcerpt) {
      showAlert("还没有可收藏的摘要", "info");
      return;
    }
    const next = appendPaperSavedOutput(savedOutputs, latestExcerpt, paperNewId);
    if (!next) {
      showAlert("这条摘要已经收藏过了", "info");
      return;
    }
    onPatchItem(item.id, { savedOutputs: next });
    showAlert("已收藏当前摘要", "success");
  }, [editable, item.id, latestExcerpt, onPatchItem, savedOutputs]);

  const deleteSavedOutput = useCallback((id: string) => {
    if (!editable) return;
    onPatchItem(item.id, { savedOutputs: savedOutputs.filter((entry) => entry.id !== id) });
  }, [editable, item.id, onPatchItem, savedOutputs]);

  const appendLatestToScratchpad = useCallback(() => {
    const text = latestExcerpt;
    if (!text) {
      showAlert("还没有可存入的摘要", "info");
      return;
    }
    const stamp = new Date().toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
    const current = scratchpadRef.current.trimEnd();
    const next = `${current}${current ? "\n\n" : ""}[${stamp}] ${text}`;
    updateScratchpad(next);
    flushScratchpad(next);
    showAlert("已存入速记", "success");
  }, [flushScratchpad, latestExcerpt, updateScratchpad]);

  /** One-line status of the view the user is actually looking at. */
  const assistantSummary = useMemo(() => {
    if (tab === "alphaxiv") {
      const summary = (digest.summary ?? "").replace(/\s+/g, " ").trim();
      if (summary) return summary.slice(0, 90);
      return cleanId ? `arXiv:${cleanId} · 尚未获取中文导读` : "这篇文献尚未绑定 arXiv 编号";
    }
    if (tab === "pdf") {
      return `PDF 原文精读 · ${cleanId ? `arXiv:${cleanId}` : directPdfUrl || item.title}`;
    }
    return `文献笔记 · 已记录 ${(item.bodyBlocks ?? []).length} 个内容块`;
  }, [cleanId, digest.summary, directPdfUrl, item.bodyBlocks, item.title, tab]);

  const assistantQuickActions = useMemo<FolioAssistantAction[]>(() => {
    const actions: FolioAssistantAction[] = [];
    const canDistill = editable && Boolean(cleanId) && Boolean(overviewMd);
    if (canDistill) {
      actions.push({
        id: "distill-summary",
        label: "摘录摘要到笔记",
        onRun: () => { appendMarkdownLinesToNotes(`【alphaXiv 摘要】${digest.summary}`); },
      });
      actions.push({
        id: "distill-four",
        label: "插入四要素到笔记",
        onRun: () => {
          appendMarkdownLinesToNotes([
            "【四要素精读】",
            `任务：${digest.task}`,
            `问题：${digest.problem}`,
            `方法：${digest.method}`,
            `结果：${digest.results}`,
          ].join("\n"));
        },
      });
    }
    actions.push({
      id: "copy-ai",
      label: "复制给 Agent",
      onRun: () => {
        onCopyItem(item);
        showAlert("已复制文献上下文", "success");
      },
    });
    if (tab !== "notes") {
      actions.push({ id: "switch-notes", label: "打开笔记", onRun: () => switchTab("notes") });
    } else if (cleanId || directPdfUrl) {
      actions.push({
        id: "switch-source",
        label: cleanId ? "查看导读" : "查看 PDF",
        onRun: () => switchTab(cleanId ? "alphaxiv" : "pdf"),
      });
    }
    return actions;
  }, [
    appendMarkdownLinesToNotes, cleanId, digest.method, digest.problem, digest.results,
    digest.summary, digest.task, directPdfUrl, editable, item, onCopyItem, overviewMd, switchTab, tab,
  ]);

  /** Ask the currently open chat about this paper; falls back to the clipboard. */
  const submitAssistantPrompt = useCallback(async (question: string) => {
    const prompt = buildPaperAssistantPrompt({
      title: item.title,
      paperId: cleanId || undefined,
      summary: digest.summary,
      question,
    });
    const sessionId = host.currentSessionId;
    if (sessionId) {
      try {
        await workspace.api.sendChatMessage(sessionId, prompt, {});
        void workspace.queries.refreshChatMessages(sessionId).catch(() => {});
        showAlert("已发送到当前对话", "success");
        return;
      } catch (error) {
        showAlert(error instanceof Error ? error.message : String(error), "error");
        return;
      }
    }
    await copyToClipboard(prompt);
    showAlert("已复制提问指令，可粘贴到任意对话", "success");
  }, [cleanId, digest.summary, host.currentSessionId, item.title, workspace]);

  const assistantConfig = useMemo(() => ({
    variant: "floating" as const,
    position: assistantPos,
    onPositionChange: moveAssistant,
    title: item.title,
    summary: assistantSummary,
    placeholder: "就这篇文献向当前对话提问… (Enter)",
    quickActions: assistantQuickActions,
    onSubmitPrompt: submitAssistantPrompt,
    scratchpad: editable
      ? {
          value: scratchpadDraft,
          placeholder: "随手记下这篇文献的结论、待办或下一句想问的话…",
          onChange: updateScratchpad,
          onCommit: () => flushScratchpad(),
          onInsert: (value: string) => { appendMarkdownLinesToNotes(value); },
          onAppendLatest: (digest.summary && overviewMd) ? appendLatestToScratchpad : undefined,
        }
      : undefined,
    outputs: {
      items: savedOutputs,
      onSaveLatest: editable && overviewMd ? saveLatestOutput : undefined,
      onInsert: editable ? (text: string) => { appendMarkdownLinesToNotes(text); } : undefined,
      onDelete: editable ? deleteSavedOutput : undefined,
    },
  }), [
    appendLatestToScratchpad, appendMarkdownLinesToNotes, assistantPos, assistantQuickActions,
    assistantSummary, deleteSavedOutput, digest.summary, editable, flushScratchpad, item.title,
    moveAssistant, overviewMd, savedOutputs, saveLatestOutput, scratchpadDraft,
    submitAssistantPrompt, updateScratchpad,
  ]);

  const bindGuide = (hint: string) => (
    <div className="rounded-lg border border-dashed border-border-variant bg-surface/30 p-2.5" data-paper-bind-guide>
      <div className="mb-1.5 flex items-center gap-1 font-medium text-text">
        <Link2 size={12} className="text-muted" />
        <span>绑定 arXiv 编号或 PDF 链接</span>
      </div>
      <p className="mb-2 leading-relaxed text-muted">{hint}</p>
      {editable ? (
        <PaperBindField
          initial={cleanId || directPdfUrl}
          placeholder="2410.24221 / alphaXiv 链接 / https://…/paper.pdf"
          onSubmit={applyBinding}
          onCancel={() => setBinding(false)}
        />
      ) : null}
    </div>
  );

  return (
    <WorkspaceDomContext.Provider value={{ ...workspaceDom, portalContainer }}>
    <div ref={columnRef} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden fullscreen:bg-background" data-paper-third-column={layoutScopeKey ?? ""}>
      <div className="bug-ledger-heading bug-ledger-detail-heading">
        {editable
          ? <PaperTitle key={item.id} item={item} autofocus={autofocusTitle} onRename={(title) => onRenameTitle(item, title)} />
          : <h3 className="min-w-0 flex-1 truncate text-xs font-medium text-text" title={item.title}>{item.title}</h3>}
        {editable && (
          <Menu.Root>
            <Menu.Trigger aria-label="设置优先级" title={PAPER_PRIORITIES.find(([key]) => key === item.priority)?.[1] ?? "设置优先级"}
              className={`grid size-6 shrink-0 place-items-center rounded hover:bg-surface ${paperPriority(item) ? "text-text" : "text-muted"}`}>
              <Flag size={12} />
            </Menu.Trigger>
            <Menu.Portal container={portalContainer}>
              <Menu.Positioner side="bottom" align="end" sideOffset={4} className="z-100">
                <Menu.Popup aria-label="优先级" className="option-menu min-w-32 rounded-md border border-border bg-background p-1 shadow-menu outline-none">
                  <Menu.RadioGroup value={paperPriority(item) ?? ""} onValueChange={(value) => onPatchItem(item.id, { priority: (value || undefined) as PaperPriority | undefined })}>
                    {([...PAPER_PRIORITIES, ["", "未设置"]] as const).map(([value, label]) => (
                      <Menu.RadioItem key={value} value={value} closeOnClick nativeButton render={<MenuItem size="compact" className="justify-between gap-2 data-highlighted:bg-surface" />}>
                        {label}<Menu.RadioItemIndicator><Check size={12}/></Menu.RadioItemIndicator>
                      </Menu.RadioItem>
                    ))}
                  </Menu.RadioGroup>
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          </Menu.Root>
        )}
        {editable ? (
          <Menu.Root>
            <Menu.Trigger
              aria-label="设置状态"
              title="设置状态"
              className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-full border px-2 text-[11px] font-medium transition-opacity hover:opacity-80 ${statusTone[paperStatus(item)]}`}
            >
              <span className={`size-1.5 rounded-full ${statusDot[paperStatus(item)]}`} />
              <span>{paperStatus(item)}</span>
              <ChevronDown size={10} className="opacity-60" />
            </Menu.Trigger>
            <Menu.Portal container={portalContainer}>
              <Menu.Positioner side="bottom" align="end" sideOffset={4} className="z-100">
                <Menu.Popup aria-label="状态" className="option-menu min-w-32 rounded-md border border-border bg-background p-1 shadow-menu outline-none">
                  <Menu.RadioGroup value={paperStatus(item)} onValueChange={(value) => onPatchItem(item.id, { status: value as PaperStatus })}>
                    {PAPER_STATUSES.map((status) => (
                      <Menu.RadioItem key={status} value={status} closeOnClick nativeButton render={<MenuItem size="compact" className="justify-between gap-2 data-highlighted:bg-surface" />}>
                        <span className="inline-flex items-center gap-1.5"><span className={`size-2 rounded-full ${statusDot[status]}`} />{status}</span>
                        <Menu.RadioItemIndicator><Check size={12}/></Menu.RadioItemIndicator>
                      </Menu.RadioItem>
                    ))}
                  </Menu.RadioGroup>
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          </Menu.Root>
        ) : (
          <span className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-full border px-2 text-[11px] font-medium ${statusTone[paperStatus(item)]}`}>
            <span className={`size-1.5 rounded-full ${statusDot[paperStatus(item)]}`} />
            {paperStatus(item)}
          </span>
        )}
        <CapsuleIconButton className="shrink-0" title="复制给 Agent" onClick={() => onCopyItem(item)}><Copy size={12}/></CapsuleIconButton>
        {editable && <CapsuleIconButton className="shrink-0" title="编辑标签" onClick={() => onEditTags(item)}><Tag size={12}/></CapsuleIconButton>}
        <CapsuleIconButton className="shrink-0" title={fullscreen ? "退出全屏" : "第三列全屏"} onClick={() => void toggleFullscreen()}>
          {fullscreen ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
        </CapsuleIconButton>
      </div>

      {/* Component switcher + inline arXiv / PDF binding — always pinned above the body. */}
      <div className="flex min-h-8.5 shrink-0 flex-wrap items-center justify-between gap-1.5 border-b border-border-variant/70 bg-surface/25 px-2.5 py-1">
        <NotesSegmentedTabs<PaperThirdTab>
          size="xs"
          value={tab}
          onChange={switchTab}
          items={THIRD_TABS}
        />
        <div className="ms-auto flex min-w-0 shrink-0 items-center gap-1">
          {binding ? (
            <PaperBindField
              initial={cleanId || directPdfUrl}
              placeholder="arXiv 编号或 PDF 链接，回车绑定"
              onSubmit={applyBinding}
              onCancel={() => setBinding(false)}
            />
          ) : cleanId || directPdfUrl ? (
            <>
              <span data-paper-binding-badge className="shrink-0 rounded bg-surface px-1 font-mono text-[10px] text-subtext">
                {cleanId ? `arXiv:${cleanId}` : "PDF 直链"}
              </span>
              {editable && (
                <CapsuleIconButton
                  ariaLabel="编辑 arXiv 编号或 PDF 链接"
                  title="编辑 arXiv 编号或 PDF 链接"
                  onClick={() => setBinding(true)}
                >
                  <Pencil size={11}/>
                </CapsuleIconButton>
              )}
              {absHref && (
                <a
                  href={absHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="外部打开 alphaXiv"
                  title="外部打开 alphaXiv"
                  style={{ color: "inherit", textDecoration: "none" }}
                  className="grid size-6 shrink-0 place-items-center rounded text-muted hover:bg-surface hover:text-text"
                >
                  <ExternalLink size={11} />
                </a>
              )}
            </>
          ) : editable ? (
            <button
              type="button"
              onClick={() => setBinding(true)}
              className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded border border-border-variant bg-surface/60 px-1.5 text-[10.5px] text-subtext hover:border-border hover:text-text"
            >
              <Link2 size={10.5} />
              <span>绑定 arXiv / PDF</span>
            </button>
          ) : null}
        </div>
      </div>

      {/* Branch 4: the draggable floating assistant lives inside this body only, so it can
          never cover the left / middle panes or the surrounding note. */}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden" data-paper-third-body>
        <FolioHoverAssistant config={assistantConfig} open={assistantOpen} onToggle={toggleAssistant} />

        {nearViewport && alphaXivOpened && (
          <div data-paper-view="alphaxiv" hidden={tab !== "alphaxiv"} className={tab === "alphaxiv" ? "flex min-h-0 flex-1 flex-col overflow-hidden" : "hidden"}>
            {cleanId ? (
              <>
                <div className="flex min-h-8 shrink-0 items-center justify-between gap-2 border-b border-border-variant/70 bg-surface/25 px-2 py-1 text-[11px]">
                  <span className="inline-flex min-w-0 items-center gap-1 font-mono text-[11px] text-subtext">
                    <BookOpen size={12} className="shrink-0" />
                    <span className="truncate" title={zhTitle || `arXiv:${cleanId}`}>{zhTitle || `arXiv:${cleanId}`}</span>
                  </span>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      data-paper-alphaxiv-reload
                      aria-label="重新加载 alphaXiv 页面"
                      title="重新加载 alphaXiv 官方页面"
                      onClick={() => { setFrameLoading(true); setFrameNonce((nonce) => nonce + 1); void loadOverview(true); }}
                      className="inline-flex h-6 cursor-pointer items-center gap-1 rounded border border-border-variant bg-surface/60 px-1.5 text-[10.5px] text-subtext transition-colors hover:border-border hover:text-text"
                    >
                      <RefreshCw size={10.5} className={overviewRefreshing ? "animate-spin" : ""} />
                      <span>{overviewRefreshing ? "刷新中" : "刷新"}</span>
                    </button>
                    <a href={`https://www.alphaxiv.org/signin?flow=${encodeURIComponent(new URL(alphaXivEmbedUrl).pathname)}`}
                      target="_blank" rel="noopener noreferrer"
                      title="在新标签登录 alphaXiv，返回后可刷新内嵌页面"
                      className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-subtext hover:bg-surface hover:text-text">
                      <ExternalLink size={11} />
                      官网登录
                    </a>
                  </div>
                </div>
                <div className="relative min-h-[340px] flex-1">
                  <iframe
                    key={`${cleanId}:${frameNonce}`}
                    ref={frameRef}
                    data-paper-alphaxiv-frame
                    title={`alphaXiv · ${zhTitle || item.title}`}
                    allow="clipboard-write"
                    className="absolute inset-0 h-full w-full border-0 bg-background"
                  />
                  {frameLoading && (
                    <div data-paper-alphaxiv-loading className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/95 px-6 text-center text-xs text-muted">
                      <Loader2 size={16} className="animate-spin" />
                      <span>正在加载 alphaXiv 官方页面…</span>
                      <a href={alphaXivEmbedUrl} target="_blank" rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-subtext underline-offset-2 hover:text-text hover:underline">
                        <ExternalLink size={11} />加载较慢时可在 alphaXiv 打开
                      </a>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="flex flex-col gap-2 overflow-y-auto p-3 text-xs [scrollbar-width:thin]">
                <div className="rounded-lg border border-border-variant bg-surface/40 p-2.5 leading-relaxed text-subtext">
                  <span className="font-medium text-text">这篇文献还没有绑定 arXiv 编号。</span>
                  <p className="mt-1 text-muted">粘贴编号或 alphaXiv 链接即可直接嵌入 alphaXiv 官方摘要页、AI 导读与原文 PDF。</p>
                </div>
                {bindGuide("例如：2410.24221，或 https://www.alphaxiv.org/zh/abs/2410.24221，或 https://arxiv.org/abs/2410.24221v2")}
              </div>
            )}
          </div>
        )}

        {nearViewport && tab === "pdf" && (
          <div data-paper-view="pdf" className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {cleanId ? (
              <FastPaperPdfViewer paperId={cleanId} title={item.title} className="min-h-[340px] flex-1" />
            ) : directPdfUrl ? (
              <>
                <div className="flex min-h-8 shrink-0 flex-wrap items-center justify-between gap-1.5 border-b border-border-variant/70 bg-background/85 px-2 py-1 text-[11px]">
                  <span className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-subtext" title={directPdfUrl}>{directPdfUrl}</span>
                  <a
                    href={directPdfUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: "inherit", textDecoration: "none" }}
                    className="inline-flex h-6 shrink-0 items-center gap-1 rounded px-1.5 text-[10.5px] text-subtext hover:bg-surface hover:text-text"
                  >
                    <ExternalLink size={10.5} />
                    <span>外部打开</span>
                  </a>
                </div>
                <iframe title={item.title} src={directPdfUrl} className="min-h-[340px] w-full flex-1 border-0" />
              </>
            ) : (
              <div className="min-h-0 flex-1 overflow-y-auto p-3 text-xs">
                <div className="mb-2 rounded-lg border border-border-variant bg-surface/40 p-2.5 leading-relaxed text-subtext">
                  <span className="font-medium text-text">还没有可预览的原文。</span>
                  <p className="mt-1 text-muted">绑定 arXiv 编号即可内嵌 PDF.js 极速原文阅读器，或直接贴一个 .pdf 直链。</p>
                </div>
                {bindGuide("arXiv 编号会走本地多线程缓存加速；非 arXiv 的 .pdf 直链将用内嵌阅读器打开。")}
              </div>
            )}
          </div>
        )}

        {tab === "notes" && (
          <div data-paper-view="notes" className="min-h-0 flex-1 overflow-y-auto [scrollbar-width:thin]">
            <PaperNoteEditor key={item.id} item={item} editable={editable} dark={dark}
              onSave={(blocks) => onPatchItem(item.id, { bodyBlocks: blocks })}
            />
          </div>
        )}
      </div>
    </div>
    </WorkspaceDomContext.Provider>
  );
}
