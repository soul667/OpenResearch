import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createReactInlineContentSpec } from "@blocknote/react";
import { useQuery } from "@tanstack/react-query";
import {
  BookOpen,
  ExternalLink,
  FileText,
  ListChecks,
  Loader2,
  MessagesSquare,
  PanelRightOpen,
  Sparkles,
  X,
} from "lucide-react";
import type { HarnessId } from "../api";
import { Md } from "../components/Md";
import { showAlert } from "../components/ui";
import { useWorkspace } from "../workspace";
import {
  EmbeddedChatPane,
  NotesHostContext,
  type EnsuredChatSession,
} from "./NotesChatEmbed";
import {
  alphaXivAbsUrl,
  buildFourElementsNoteBlocks,
  buildSummaryNoteBlocks,
  extractAlphaXivPaperId,
  extractPaperAcademicDigest,
  type CitedPaperInfo,
  type NoteBlockLike,
} from "./notesStore";
import { NotesSegmentedTabs } from "./NotesUiPrimitives";

export {
  buildFourElementsNoteBlocks,
  buildSummaryNoteBlocks,
  extractPaperAcademicDigest,
  type CitedPaperInfo,
};

export interface PaperHoverTarget extends CitedPaperInfo {
  rect: { left: number; top: number; bottom: number; width: number };
}

export interface NotesCitationContextValue {
  openPaperInSidebar: (paper: CitedPaperInfo) => void;
  showPaperHover: (target: PaperHoverTarget) => void;
  scheduleHidePaperHover: () => void;
}

export const NotesCitationContext = createContext<NotesCitationContextValue>({
  openPaperInSidebar: () => {},
  showPaperHover: () => {},
  scheduleHidePaperHover: () => {},
});

interface PaperOverviewPayload {
  ok: boolean;
  paperId: string;
  source: "overview_zh" | "pending_zh";
  zhTitle?: string;
  markdown: string;
  pdfUrl?: string;
  overviewUrl: string;
  absUrl: string;
  error?: string;
}

const OVERVIEW_MEM_CACHE_MAX = 30;
const overviewMemCache = new Map<string, PaperOverviewPayload>();

export async function fetchPaperOverviewCached(paperId: string): Promise<PaperOverviewPayload> {
  const cleanId = paperId.replace(/v\d+$/i, "").trim();
  const hit = overviewMemCache.get(cleanId);
  if (hit && hit.markdown) {
    overviewMemCache.delete(cleanId);
    overviewMemCache.set(cleanId, hit);
    return hit;
  }
  const res = await fetch(`/__notes/paper-overview?id=${encodeURIComponent(cleanId)}`, {
    cache: "no-store",
  });
  const data = (await res.json()) as PaperOverviewPayload;
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  if (overviewMemCache.size >= OVERVIEW_MEM_CACHE_MAX) {
    const oldest = overviewMemCache.keys().next().value;
    if (oldest !== undefined) overviewMemCache.delete(oldest);
  }
  overviewMemCache.set(cleanId, data);
  return data;
}

const SIDEBAR_QUICK_PROMPTS = [
  "用中文按「任务 · 问题 · 方法 · 实验结果」四点精炼这篇论文",
  "提炼这篇论文的核心数学公式与符号定义",
  "这篇方法应用到当前项目有哪些启发与局限？",
] as const;

export const paperCitationSpec = createReactInlineContentSpec(
  {
    type: "paperCitation",
    propSchema: {
      paperId: { default: "" },
      title: { default: "" },
      authors: { default: "" },
      url: { default: "" },
    },
    content: "none",
  },
  {
    render: (props) => {
      const ctx = useContext(NotesCitationContext);
      const chipRef = useRef<HTMLSpanElement>(null);

      const rawUrl = props.inlineContent.props.url.trim();
      const paperId =
        props.inlineContent.props.paperId.trim() || extractAlphaXivPaperId(rawUrl) || "";
      const cleanId = paperId.replace(/v\d+$/i, "");
      const title =
        props.inlineContent.props.title.trim() || (cleanId ? `arXiv:${cleanId}` : "论文引用");
      const authors = props.inlineContent.props.authors.trim();
      const url = rawUrl || (cleanId ? alphaXivAbsUrl(cleanId) : "");

      const resolveAnchorBlockId = () =>
        chipRef.current?.closest<HTMLElement>("[data-id]")?.getAttribute("data-id") ?? null;

      return (
        <span
          ref={chipRef}
          contentEditable={false}
          role="button"
          tabIndex={0}
          data-paper-citation-id={cleanId || undefined}
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onMouseEnter={() => {
            const el = chipRef.current;
            if (!el) return;
            const r = el.getBoundingClientRect();
            ctx.showPaperHover({
              paperId: cleanId,
              title,
              authors,
              url,
              anchorBlockId: resolveAnchorBlockId(),
              rect: { left: r.left, top: r.top, bottom: r.bottom, width: r.width },
            });
          }}
          onMouseLeave={() => {
            ctx.scheduleHidePaperHover();
          }}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            ctx.openPaperInSidebar({
              paperId: cleanId,
              title,
              authors,
              url,
              anchorBlockId: resolveAnchorBlockId(),
            });
          }}
          className="orx-paper-cite-chip mx-0.5 inline-flex max-w-[min(420px,100%)] cursor-pointer items-baseline gap-1 rounded border border-border bg-surface/90 px-1.5 py-0.2 align-baseline text-[0.86em] leading-snug text-text transition-colors hover:border-border-strong hover:bg-panel"
        >
          <BookOpen size={10.5} className="shrink-0 self-center text-subtext" />
          {cleanId && (
            <span className="shrink-0 font-mono text-[0.84em] text-subtext">[{cleanId}]</span>
          )}
          <span className="truncate font-medium">{title}</span>
        </span>
      );
    },
    toExternalHTML: (props) => {
      const id = props.inlineContent.props.paperId;
      const title = props.inlineContent.props.title || id;
      const href = props.inlineContent.props.url || (id ? alphaXivAbsUrl(id) : "#");
      return <a href={href}>{`[${id || "Paper"}] ${title}`}</a>;
    },
  },
);

export function PaperHoverPopover({
  target,
  editable,
  onMouseEnter,
  onMouseLeave,
  onOpenSidebar,
  onInsertSummary,
  onInsertFourElements,
}: {
  target: PaperHoverTarget;
  editable: boolean;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onOpenSidebar: (paper: CitedPaperInfo) => void;
  onInsertSummary: (paper: CitedPaperInfo) => Promise<void>;
  onInsertFourElements: (paper: CitedPaperInfo) => Promise<void>;
}) {
  const [busyMode, setBusyMode] = useState<"summary" | "four" | null>(null);

  const width = 332;
  const left =
    typeof window !== "undefined"
      ? Math.min(window.innerWidth - width - 12, Math.max(12, target.rect.left))
      : target.rect.left;
  const placeAbove =
    typeof window !== "undefined" && target.rect.bottom + 148 > window.innerHeight;
  const top = placeAbove ? Math.max(12, target.rect.top - 134) : target.rect.bottom + 6;

  return (
    <div
      role="dialog"
      aria-label="文献快捷操作"
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onMouseDown={(e) => e.stopPropagation()}
      style={{ left: `${left}px`, top: `${top}px`, width: `${width}px` }}
      className="orx-paper-hover-card fixed z-50 rounded-lg border border-border bg-background p-2.5 text-xs text-text shadow-xl"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="line-clamp-2 font-semibold leading-snug text-text">{target.title}</div>
          <div className="mt-0.5 flex items-center gap-1.5 text-[10.5px] text-muted">
            {target.paperId && <span className="font-mono">arXiv:{target.paperId}</span>}
            {target.authors && <span className="truncate">· {target.authors}</span>}
          </div>
        </div>
        {target.url && (
          <a
            href={target.url}
            target="_blank"
            rel="noopener noreferrer"
            title="新标签页打开 alphaXiv"
            style={{ color: "var(--muted)", textDecoration: "none" }}
            className="flex h-5.5 w-5.5 shrink-0 items-center justify-center rounded hover:bg-surface hover:text-text"
          >
            <ExternalLink size={11} />
          </a>
        )}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1 border-t border-border-variant/70 pt-2">
        <button
          type="button"
          onClick={() => onOpenSidebar(target)}
          className="inline-flex h-6.5 cursor-pointer items-center gap-1 rounded border border-border bg-surface px-2 text-[11px] font-medium text-text transition-colors hover:bg-panel"
        >
          <PanelRightOpen size={11.5} />
          <span>右侧精读</span>
        </button>

        {editable && (
          <>
            <button
              type="button"
              disabled={busyMode !== null}
              onClick={async () => {
                setBusyMode("summary");
                try {
                  await onInsertSummary(target);
                } finally {
                  setBusyMode(null);
                }
              }}
              className="inline-flex h-6.5 cursor-pointer items-center gap-1 rounded border border-border-variant bg-background px-2 text-[11px] text-subtext transition-colors hover:border-border hover:bg-surface hover:text-text disabled:opacity-50"
            >
              {busyMode === "summary" ? (
                <Loader2 size={11} className="animate-spin" />
              ) : (
                <Sparkles size={11} />
              )}
              <span>+ 中文摘要</span>
            </button>

            <button
              type="button"
              disabled={busyMode !== null}
              onClick={async () => {
                setBusyMode("four");
                try {
                  await onInsertFourElements(target);
                } finally {
                  setBusyMode(null);
                }
              }}
              className="inline-flex h-6.5 cursor-pointer items-center gap-1 rounded border border-border-variant bg-background px-2 text-[11px] text-subtext transition-colors hover:border-border hover:bg-surface hover:text-text disabled:opacity-50"
            >
              {busyMode === "four" ? (
                <Loader2 size={11} className="animate-spin" />
              ) : (
                <ListChecks size={11} />
              )}
              <span>+ 任务·问题·方法·结果</span>
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * Right-Side Resizable Literature Reader Sidebar (`右侧文献精读栏`):
 * - Tab 1: `官方 AI 注释` (100% Chinese alphaXiv `overview/zh`)
 * - Tab 2: `论文原文` (alphaXiv Official PDF `pdfs.assets.alphaxiv.org` + Full-Text Markdown toggle)
 * - Tab 3: `问 OpenResearch` (Unified `EmbeddedChatPane` + Academic Composer Dock)
 */
export function PaperReaderSidebar({
  paper,
  editable,
  onClose,
  onInsertBlocks,
}: {
  paper: CitedPaperInfo;
  editable: boolean;
  onClose: () => void;
  onInsertBlocks: (blocks: NoteBlockLike[], anchorBlockId?: string | null) => void;
}) {
  const workspace = useWorkspace();
  const host = useContext(NotesHostContext);
  const [width, setWidth] = useState(440);
  const [tab, setTab] = useState<"overview" | "pdf" | "ask">("overview");
  const [sourceMode, setSourceMode] = useState<"pdf" | "markdown">("pdf");
  const [loading, setLoading] = useState(false);
  const [zhTitle, setZhTitle] = useState("");
  const [overviewMd, setOverviewMd] = useState("");
  const [pdfUrl, setPdfUrl] = useState("");
  const [fullTextMd, setFullTextMd] = useState("");
  const [loadingFullText, setLoadingFullText] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [chatSid, setChatSid] = useState("");
  const [chatPid, setChatPid] = useState("");

  const cleanId = (paper.paperId || extractAlphaXivPaperId(paper.url) || "").replace(/v\d+$/i, "");
  const resolvedPdfUrl =
    pdfUrl ||
    (cleanId ? `https://pdfs.assets.alphaxiv.org/${encodeURIComponent(cleanId)}v1.pdf` : "");
  const absUrl =
    paper.url ||
    (cleanId ? `https://www.alphaxiv.org/zh/overview/${encodeURIComponent(cleanId)}` : "");

  useEffect(() => {
    setZhTitle("");
    setOverviewMd("");
    setPdfUrl("");
    setFullTextMd("");
    setError(null);
    setChatSid("");
    setChatPid("");
    if (!cleanId) return;
    let cancelled = false;
    setLoading(true);
    fetchPaperOverviewCached(cleanId)
      .then((res) => {
        if (cancelled) return;
        setOverviewMd(res.markdown || "");
        if (res.zhTitle) setZhTitle(res.zhTitle);
        if (res.pdfUrl) setPdfUrl(res.pdfUrl);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [cleanId]);

  useEffect(() => {
    if (tab !== "pdf" || sourceMode !== "markdown" || !cleanId || fullTextMd || loadingFullText) {
      return;
    }
    let cancelled = false;
    setLoadingFullText(true);
    fetch(`/__notes/paper-overview?id=${encodeURIComponent(cleanId)}&fulltext=1`, {
      cache: "no-store",
    })
      .then((r) => r.json())
      .then((data: { fullTextMarkdown?: string; pdfUrl?: string }) => {
        if (cancelled) return;
        if (data.fullTextMarkdown) setFullTextMd(data.fullTextMarkdown);
        if (data.pdfUrl) setPdfUrl(data.pdfUrl);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingFullText(false);
      });
    return () => {
      cancelled = true;
    };
  }, [cleanId, fullTextMd, loadingFullText, sourceMode, tab]);

  const projectsQuery = useQuery({
    ...workspace.queries.listProjectsQuery(),
    enabled: tab === "ask",
    staleTime: 60_000,
  });

  const harnessesQuery = useQuery({
    ...workspace.queries.getHarnessesQuery(),
    enabled: tab === "ask",
    staleTime: 30_000,
  });

  const digest = useMemo(
    () => extractPaperAcademicDigest(overviewMd, zhTitle || paper.title),
    [overviewMd, paper.title, zhTitle],
  );

  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
    };
  }, []);

  const startWidthDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragCleanupRef.current?.();
    const startX = e.clientX;
    const startW = width;
    const onMove = (ev: PointerEvent) => {
      const next = Math.round(Math.min(720, Math.max(300, startW + (startX - ev.clientX))));
      setWidth(next);
    };
    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", cleanup);
      window.removeEventListener("pointercancel", cleanup);
      dragCleanupRef.current = null;
    };
    dragCleanupRef.current = cleanup;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", cleanup);
    window.addEventListener("pointercancel", cleanup);
  };

  const ensureSidebarSession = useCallback(async (): Promise<EnsuredChatSession> => {
    if (chatSid) {
      return { sessionId: chatSid, projectId: chatPid || host.currentProjectId || "" };
    }
    const pid = host.currentProjectId || projectsQuery.data?.[0]?.id;
    if (!pid) {
      throw new Error("请先在左侧选择一个项目以启动 OpenResearch 共读");
    }
    const harnesses = harnessesQuery.data ?? [];
    const chosen =
      (host.preferredHarness
        ? harnesses.find((h) => h.id === host.preferredHarness && h.agentReady)
        : undefined) ??
      harnesses.find((h) => h.agentReady) ??
      harnesses[0];
    const hid: HarnessId = chosen?.id ?? host.preferredHarness ?? "codex";
    const created = await workspace.api.createChatSession(pid, hid, {
      model: host.preferredModel ?? undefined,
    });
    setChatSid(created.id);
    setChatPid(created.projectId);
    return {
      sessionId: created.id,
      projectId: created.projectId,
      contextPreamble: `共读论文：《${zhTitle || paper.title}》(${
        cleanId ? `arXiv:${cleanId}` : absUrl
      })\n${overviewMd ? `官方中文导读节选：\n${overviewMd.slice(0, 2600)}` : ""}`,
    };
  }, [
    absUrl,
    chatPid,
    chatSid,
    cleanId,
    harnessesQuery.data,
    host.currentProjectId,
    host.preferredHarness,
    host.preferredModel,
    overviewMd,
    paper.title,
    projectsQuery.data,
    workspace.api,
    zhTitle,
  ]);

  return (
    <aside
      style={{ width: `${width}px` }}
      aria-label="右侧文献精读栏"
      className="orx-paper-reader-sidebar relative flex shrink-0 flex-col border-s border-border-variant bg-background text-text"
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="拖拽调节文献侧栏宽度"
        onPointerDown={startWidthDrag}
        onDoubleClick={() => setWidth(440)}
        className="absolute inset-y-0 -start-1 z-20 w-2 cursor-col-resize transition-colors hover:bg-resizer-hover active:bg-border-strong"
      />

      <div className="flex shrink-0 items-start justify-between gap-2 border-b border-border-variant px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <div className="line-clamp-2 text-xs font-semibold leading-snug text-text">
            {zhTitle || paper.title}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10.5px] text-muted">
            {cleanId && <span className="font-mono">arXiv:{cleanId}</span>}
            {editable && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onInsertBlocks(
                      buildSummaryNoteBlocks(paper, digest.summary),
                      paper.anchorBlockId,
                    );
                    showAlert("已插入中文摘要到正文", "success");
                  }}
                  className="inline-flex cursor-pointer items-center gap-0.5 rounded border border-border-variant bg-surface px-1.5 py-0.2 text-[10px] text-subtext hover:border-border hover:text-text"
                >
                  <Sparkles size={9.5} />
                  <span>插入摘要</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onInsertBlocks(
                      buildFourElementsNoteBlocks(paper, digest),
                      paper.anchorBlockId,
                    );
                    showAlert("已插入「任务·问题·方法·结果」到正文", "success");
                  }}
                  className="inline-flex cursor-pointer items-center gap-0.5 rounded border border-border-variant bg-surface px-1.5 py-0.2 text-[10px] text-subtext hover:border-border hover:text-text"
                >
                  <ListChecks size={9.5} />
                  <span>插入四要素</span>
                </button>
              </>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {absUrl && (
            <a
              href={absUrl}
              target="_blank"
              rel="noopener noreferrer"
              title="外部打开 alphaXiv"
              style={{ color: "var(--muted)", textDecoration: "none" }}
              className="flex h-6 w-6 items-center justify-center rounded hover:bg-surface hover:text-text"
            >
              <ExternalLink size={12} />
            </a>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭文献侧栏"
            className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-muted hover:bg-surface hover:text-text"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      <div className="flex h-9 shrink-0 items-center justify-between gap-1.5 border-b border-border-variant bg-surface/30 px-2.5">
        <NotesSegmentedTabs<"overview" | "pdf" | "ask">
          size="xs"
          value={tab}
          onChange={setTab}
          items={[
            { id: "overview", icon: <Sparkles size={11} />, label: "官方 AI 注释" },
            { id: "pdf", icon: <FileText size={11} />, label: "论文原文" },
            { id: "ask", icon: <MessagesSquare size={11} />, label: "问 OpenResearch" },
          ]}
        />
        {tab === "pdf" && (
          <NotesSegmentedTabs<"pdf" | "markdown">
            size="xs"
            value={sourceMode}
            onChange={setSourceMode}
            items={[
              { id: "pdf", label: "PDF" },
              { id: "markdown", label: "文本" },
            ]}
          />
        )}
      </div>

      {tab === "overview" && (
        <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-3 text-xs leading-relaxed [scrollbar-width:thin]">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-muted">
              <Loader2 size={14} className="animate-spin" />
              <span>正在从 alphaXiv 获取官方中文 AI 注释…</span>
            </div>
          ) : overviewMd ? (
            <div className="orx-chat-embed-md select-text">
              <Md text={overviewMd} />
            </div>
          ) : (
            <div className="py-6 text-center text-muted">
              {error
                ? `暂未获取到官方中文 AI 注释 (${error})`
                : "alphaXiv 暂未生成该论文的官方中文 AI 注释，可切到「论文原文」或「问 OpenResearch」。"}
            </div>
          )}
        </div>
      )}

      {tab === "pdf" && (
        <div className="min-h-0 flex-1 overflow-y-auto bg-surface/20 [scrollbar-width:thin]">
          {sourceMode === "pdf" ? (
            resolvedPdfUrl ? (
              <iframe title={paper.title} src={resolvedPdfUrl} className="h-full w-full border-0" />
            ) : (
              <div className="flex h-full items-center justify-center p-6 text-center text-xs text-muted">
                未识别到 arXiv ID，无法内嵌 alphaXiv PDF
              </div>
            )
          ) : loadingFullText ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted">
              <Loader2 size={14} className="animate-spin" />
              <span>正在从 alphaXiv 拉取论文完整原文…</span>
            </div>
          ) : fullTextMd ? (
            <div className="orx-chat-embed-md select-text p-3.5 text-xs leading-relaxed">
              <Md text={fullTextMd} />
            </div>
          ) : (
            <div className="p-6 text-center text-xs text-muted">暂无纯文本原文，请切换至 PDF 视图</div>
          )}
        </div>
      )}

      {tab === "ask" && (
        <div className="flex min-h-0 flex-1 flex-col p-2.5">
          <EmbeddedChatPane
            sessionId={chatSid}
            projectId={chatPid || host.currentProjectId || ""}
            heightPx={typeof window !== "undefined" ? Math.max(240, window.innerHeight - 280) : 400}
            editable={editable}
            onEnsureSession={ensureSidebarSession}
            quickPrompts={SIDEBAR_QUICK_PROMPTS}
            emptyHint="基于本文献的 alphaXiv 中文导读与原文，与本地 OpenResearch 共读讨论"
            composerPlaceholder="与 OpenResearch 共读讨论此论文…"
            contextBadge="已挂载文献中文导读"
            distillLabel="写入正文"
            onExtractMarkdown={(md) => {
              onInsertBlocks(
                [{ type: "paragraph", content: [{ type: "text", text: md, styles: {} }] }],
                paper.anchorBlockId,
              );
              showAlert("已沉淀到笔记正文", "success");
            }}
          />
        </div>
      )}
    </aside>
  );
}
