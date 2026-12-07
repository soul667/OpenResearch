import { lazy, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createReactBlockSpec } from "@blocknote/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDownToLine,
  BookOpen,
  Check,
  ExternalLink,
  Eye,
  FileText,
  GitBranch,
  Loader2,
  MessagesSquare,
  NotebookPen,
  Pencil,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import type { ChatSession, HarnessId } from "../api";
import { LitSourceLogo } from "../components/LitSourceLogo";
import { Md } from "../components/Md";
import { showAlert } from "../components/ui";
import { useMachines } from "../machineSelection";
import { m } from "../paraglide/messages.js";
import { useWorkspace } from "../workspace";
import { buildSideChatTree } from "./chatEmbedHelpers";
import { FastPaperPdfViewer, prefetchPaperPdf } from "./FastPaperPdfViewer";
import { FolioCapsule, useCapsulePinActions } from "./FolioCapsule";
import {
  EmbeddedChatPane,
  NotesHostContext,
  type EnsuredChatSession,
} from "./NotesChatEmbed";
const LazyNotesChatMindMap = lazy(() =>
  import("./NotesChatMindMap").then((mod) => ({ default: mod.NotesChatMindMap })),
);
import { alphaXivAbsUrl, extractAlphaXivPaperId } from "./notesStore";
import {
  CapsuleIconButton,
  handleMarkdownTextareaShortcut,
  NotesSegmentedTabs,
} from "./NotesUiPrimitives";
import { startSymmetricalResize } from "./resizeHelpers";

type PaperCardTab = "ai" | "paper" | "notes" | "ask";
type PaperSourceMode = "pdf" | "markdown";

interface PaperOverviewResponse {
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

interface PaperFullTextResponse {
  ok: boolean;
  paperId: string;
  pdfUrl: string;
  fullTextMarkdown: string;
  error?: string;
}

const PAPER_FULLTEXT_LRU_MAX = 15;
const paperFullTextMemCache = new Map<string, string>();

function setBoundedFullTextCache(paperId: string, markdown: string) {
  if (paperFullTextMemCache.has(paperId)) {
    paperFullTextMemCache.delete(paperId);
  } else if (paperFullTextMemCache.size >= PAPER_FULLTEXT_LRU_MAX) {
    const oldest = paperFullTextMemCache.keys().next().value;
    if (oldest !== undefined) paperFullTextMemCache.delete(oldest);
  }
  paperFullTextMemCache.set(paperId, markdown);
}

const QUICK_PAPER_PROMPTS = [
  "用中文按「研究问题 · 核心方法 · 关键公式 · 实验结论」精炼这篇论文",
  "拆解这篇论文的核心算法流程与符号定义",
  "结合当前项目，指出这篇论文可直接借鉴的设计与潜在局限",
] as const;

function appendSectionToUserNote(existing: string, heading: string, body: string): string {
  const cleanBody = body.trim();
  if (!cleanBody) return existing;
  const block = `### ${heading}\n\n${cleanBody}`;
  const trimmed = existing.trim();
  return trimmed ? `${trimmed}\n\n---\n\n${block}` : block;
}

/**
 * Unified Academic Literature Folio Card (`paperCard`):
 * - Built on the exact unified `FolioCapsule` (frameless `ToggleTriangle` row, left indent guide,
 *   `FolioHoverAssistant`, symmetrical width/height resize, pin/hover toolbar, and fullscreen)
 * - 4 Scholarly Tabs (`NotesSegmentedTabs`):
 *   1) `官方 AI 注释` — Strictly alphaXiv Official Chinese AI Overview (`overview/zh`)
 *   2) `论文原文` — Official alphaXiv PDF (`pdfs.assets.alphaxiv.org`) + alphaXiv Full-Text Markdown (`abs/{id}.md`)
 *   3) `我的笔记` — Persistent Markdown + KaTeX personal notes & distilled insights
 *   4) `问 OpenResearch` — Exact unified `EmbeddedChatPane` + 2D side-chat branching + Academic Composer Dock
 */
export const createPaperCardBlock = createReactBlockSpec(
  {
    type: "paperCard",
    propSchema: {
      paperId: { default: "" },
      title: { default: "" },
      zhTitle: { default: "" },
      authors: { default: "" },
      url: { default: "" },
      pdfUrlCache: { default: "" },
      collapsed: { default: true },
      activeTab: {
        default: "ai" as const,
        values: ["ai", "paper", "notes", "ask"] as const,
      },
      paperViewMode: {
        default: "pdf" as const,
        values: ["pdf", "markdown"] as const,
      },
      userNote: { default: "" },
      aiOverviewCache: { default: "" },
      aiOverviewSource: { default: "" },
      fullTextCache: { default: "" },
      chatSessionId: { default: "" },
      chatProjectId: { default: "" },
      widthPx: { default: 0 },
      heightPx: { default: 420 },
    },
    content: "none",
  },
  {
    render: (props) => {
      const workspace = useWorkspace();
      const queryClient = useQueryClient();
      const owner = useMachines().owner;
      const host = useContext(NotesHostContext);
      const editable = props.editor.isEditable;
      const [pinActions, togglePinActions] = useCapsulePinActions();

      const storedUrl = props.block.props.url.trim();
      const paperId =
        props.block.props.paperId.trim() || extractAlphaXivPaperId(storedUrl) || "";
      const cleanId = paperId ? paperId.replace(/v\d+$/i, "") : "";
      const title = props.block.props.title.trim();
      const storedZhTitle = props.block.props.zhTitle.trim();
      const authors = props.block.props.authors.trim();
      const resolvedUrl =
        storedUrl || (cleanId ? `https://www.alphaxiv.org/zh/overview/${encodeURIComponent(cleanId)}` : "");
      const storedPdfUrl = props.block.props.pdfUrlCache.trim();
      const storedUserNote = props.block.props.userNote;
      const storedOverviewSource = props.block.props.aiOverviewSource;
      // Strictly honor ONLY Chinese official overview cache (`overview_zh`), ignoring any legacy English cache!
      const validStoredZhOverview =
        storedOverviewSource === "overview_zh" ? props.block.props.aiOverviewCache : "";
      const storedFullText = props.block.props.fullTextCache;
      const chatSessionId = props.block.props.chatSessionId.trim();
      const chatProjectId = props.block.props.chatProjectId.trim();
      const storedWidthPx = Number(props.block.props.widthPx) || 0;
      const storedHeightPx = Math.min(1000, Math.max(240, Number(props.block.props.heightPx) || 420));

      const [collapsed, setCollapsed] = useState(props.block.props.collapsed);
      const [activeTab, setActiveTab] = useState<PaperCardTab>(props.block.props.activeTab);
      const [paperViewMode, setPaperViewMode] = useState<PaperSourceMode>(
        props.block.props.paperViewMode,
      );
      const [fullscreen, setFullscreen] = useState(false);
      const [dragWidthPx, setDragWidthPx] = useState<number | null>(null);
      const [dragHeightPx, setDragHeightPx] = useState<number | null>(null);
      const cardBoxRef = useRef<HTMLDivElement>(null);

      // Unbound `/paper` picker state
      const [searchInput, setSearchInput] = useState("");
      const [resolving, setResolving] = useState(false);
      const [searchHits, setSearchHits] = useState<Array<{ paperId: string; title: string }>>([]);

      // Inline title rename
      const [renamingTitle, setRenamingTitle] = useState(false);
      const [titleDraft, setTitleDraft] = useState(title);

      // Tab 1: Official Chinese AI Overview state
      const [zhTitle, setZhTitle] = useState(storedZhTitle);
      const [overviewMd, setOverviewMd] = useState(validStoredZhOverview);
      const [overviewSource, setOverviewSource] = useState<string>(
        validStoredZhOverview ? "overview_zh" : "",
      );
      const [pdfUrl, setPdfUrl] = useState(storedPdfUrl);
      const [loadingOverview, setLoadingOverview] = useState(false);
      const [overviewError, setOverviewError] = useState<string | null>(null);

      // Tab 2: Paper Original (`论文原文` from alphaXiv) — stored in bounded client LRU, never bloated into block JSON
      const [fullTextMd, setFullTextMd] = useState(
        () => (cleanId ? paperFullTextMemCache.get(cleanId) : undefined) || storedFullText,
      );
      const [loadingFullText, setLoadingFullText] = useState(false);
      const [fullTextError, setFullTextError] = useState<string | null>(null);
      const distillTimerRef = useRef<number | null>(null);

      useEffect(() => {
        return () => {
          if (distillTimerRef.current !== null) {
            window.clearTimeout(distillTimerRef.current);
          }
        };
      }, []);

      // Shared reader selection pill (`沉淀` | `追问`) for `官方 AI 注释` & `论文原文` Markdown
      const [readerSelection, setReaderSelection] = useState<{
        text: string;
        x: number;
        y: number;
      } | null>(null);
      const overviewBoxRef = useRef<HTMLDivElement>(null);
      const fullTextBoxRef = useRef<HTMLDivElement>(null);

      // Tab 3: Personal note state
      const [noteDraft, setNoteDraft] = useState(storedUserNote);
      const [editingNote, setEditingNote] = useState(!storedUserNote.trim());
      const [justDistilled, setJustDistilled] = useState(false);

      // Tab 4: Unified `EmbeddedChatPane` + Mind-Map Side-Branch state
      const [quotedExcerpt, setQuotedExcerpt] = useState<string | null>(null);
      const [paneMeta, setPaneMeta] = useState<{
        messageCount: number;
        latestAssistantMd: string | null;
        busy: boolean;
      }>({ messageCount: 0, latestAssistantMd: null, busy: false });
      const [sideMapOpen, setSideMapOpen] = useState(false);
      const [selectedSideId, setSelectedSideId] = useState<string | null>(null);
      const composerRef = useRef<HTMLTextAreaElement>(null);

      useEffect(() => {
        setCollapsed(props.block.props.collapsed);
      }, [props.block.props.collapsed]);

      useEffect(() => {
        setActiveTab(props.block.props.activeTab);
      }, [props.block.props.activeTab]);

      useEffect(() => {
        setPaperViewMode(props.block.props.paperViewMode);
      }, [props.block.props.paperViewMode]);

      useEffect(() => {
        setNoteDraft(storedUserNote);
      }, [storedUserNote]);

      useEffect(() => {
        if (validStoredZhOverview) {
          setOverviewMd(validStoredZhOverview);
          setOverviewSource("overview_zh");
        }
      }, [validStoredZhOverview]);

      useEffect(() => {
        if (storedZhTitle) setZhTitle(storedZhTitle);
      }, [storedZhTitle]);

      useEffect(() => {
        if (storedPdfUrl) setPdfUrl(storedPdfUrl);
      }, [storedPdfUrl]);

      useEffect(() => {
        if (storedFullText) setFullTextMd(storedFullText);
      }, [storedFullText]);

      const effectiveHeightPx = dragHeightPx ?? storedHeightPx;
      const effectiveWidthPx = dragWidthPx ?? storedWidthPx;
      const effectiveProjectId = chatProjectId || host.currentProjectId || "";

      // Fetch Official Chinese AI Overview (`overview/zh`) + alphaXiv PDF URL
      const fetchChineseOverview = useCallback(
        async (forceRefresh = false) => {
          if (!cleanId) return;
          setLoadingOverview(true);
          setOverviewError(null);
          try {
            const res = await fetch(
              `/__notes/paper-overview?id=${encodeURIComponent(cleanId)}${forceRefresh ? "&refresh=1" : ""}`,
              { cache: "no-store" },
            );
            const data = (await res.json()) as PaperOverviewResponse;
            if (!res.ok) {
              throw new Error(data.error || `HTTP ${res.status}`);
            }
            const md = (data.markdown ?? "").trim();
            const nextZhTitle = (data.zhTitle ?? "").trim();
            const nextPdf = (data.pdfUrl ?? "").trim();
            setOverviewMd(md);
            setOverviewSource(data.source || "pending_zh");
            if (nextZhTitle) setZhTitle(nextZhTitle);
            if (nextPdf) setPdfUrl(nextPdf);

            if (editable) {
              props.editor.updateBlock(props.block, {
                props: {
                  aiOverviewCache: md.slice(0, 12_000),
                  aiOverviewSource: data.source || "pending_zh",
                  ...(nextZhTitle ? { zhTitle: nextZhTitle } : {}),
                  ...(nextPdf ? { pdfUrlCache: nextPdf } : {}),
                },
              });
            }
          } catch (err) {
            setOverviewError(err instanceof Error ? err.message : String(err));
          } finally {
            setLoadingOverview(false);
          }
        },
        [cleanId, editable, props.block, props.editor],
      );

      // Fetch alphaXiv Full-Text Markdown + PDF URL (`?fulltext=1`)
      const fetchPaperOriginal = useCallback(
        async (forceRefresh = false) => {
          if (!cleanId) return;
          setLoadingFullText(true);
          setFullTextError(null);
          try {
            const res = await fetch(
              `/__notes/paper-overview?id=${encodeURIComponent(cleanId)}&fulltext=1${
                forceRefresh ? "&refresh=1" : ""
              }`,
              { cache: "no-store" },
            );
            const data = (await res.json()) as PaperFullTextResponse;
            if (!res.ok) {
              throw new Error(data.error || `HTTP ${res.status}`);
            }
            const ft = (data.fullTextMarkdown ?? "").trim();
            const nextPdf = (data.pdfUrl ?? "").trim();
            if (ft && cleanId) {
              setBoundedFullTextCache(cleanId, ft);
              setFullTextMd(ft);
            }
            if (nextPdf) setPdfUrl(nextPdf);
            if (editable && nextPdf && nextPdf !== storedPdfUrl) {
              props.editor.updateBlock(props.block, {
                props: { pdfUrlCache: nextPdf },
              });
            }
          } catch (err) {
            setFullTextError(err instanceof Error ? err.message : String(err));
          } finally {
            setLoadingFullText(false);
          }
        },
        [cleanId, editable, props.block, props.editor],
      );

      useEffect(() => {
        if ((!collapsed || fullscreen) && cleanId) {
          prefetchPaperPdf(cleanId);
        }
      }, [cleanId, collapsed, fullscreen]);

      // Auto-load Chinese AI Overview (which also resolves the exact versioned alphaXiv PDF URL!)
      useEffect(() => {
        if ((collapsed && !fullscreen) || !cleanId) return;
        if (activeTab === "ai" || (activeTab === "paper" && !pdfUrl)) {
          if (!overviewMd.trim() && overviewSource !== "pending_zh" && !loadingOverview && !overviewError) {
            void fetchChineseOverview(false);
          }
        }
      }, [
        activeTab,
        cleanId,
        collapsed,
        fetchChineseOverview,
        fullscreen,
        loadingOverview,
        overviewError,
        overviewMd,
        overviewSource,
        pdfUrl,
      ]);

      // Auto-load Full-Text Markdown when user opens `论文原文` -> `全文 Markdown`
      useEffect(() => {
        if ((collapsed && !fullscreen) || activeTab !== "paper" || paperViewMode !== "markdown" || !cleanId) {
          return;
        }
        if (!fullTextMd.trim() && !loadingFullText && !fullTextError) {
          void fetchPaperOriginal(false);
        }
      }, [
        activeTab,
        cleanId,
        collapsed,
        fetchPaperOriginal,
        fullTextError,
        fullTextMd,
        fullscreen,
        loadingFullText,
        paperViewMode,
      ]);

      // Queries for OpenResearch Agent session & side-branch tree
      const projectsQuery = useQuery({
        ...workspace.queries.listProjectsQuery(),
        enabled: (!collapsed || fullscreen) && activeTab === "ask",
        staleTime: 60_000,
      });

      const harnessesQuery = useQuery({
        ...workspace.queries.getHarnessesQuery(),
        enabled: (!collapsed || fullscreen) && activeTab === "ask",
        staleTime: 30_000,
      });

      const projectSessionsQuery = useQuery({
        ...workspace.queries.listChatSessionsQuery(effectiveProjectId),
        enabled: Boolean((!collapsed || fullscreen) && chatSessionId && effectiveProjectId),
        staleTime: 15_000,
      });

      const sideTree = useMemo(
        () => buildSideChatTree(projectSessionsQuery.data ?? [], chatSessionId),
        [chatSessionId, projectSessionsQuery.data],
      );

      const setCardCollapsed = useCallback(
        (next: boolean) => {
          setCollapsed(next);
          setReaderSelection(null);
          if (editable) {
            props.editor.updateBlock(props.block, { props: { collapsed: next } });
          }
        },
        [editable, props.block, props.editor],
      );

      const switchTab = useCallback(
        (nextTab: PaperCardTab, expandIfCollapsed = true) => {
          setActiveTab(nextTab);
          setReaderSelection(null);
          if (expandIfCollapsed && collapsed) {
            setCollapsed(false);
          }
          if (editable) {
            props.editor.updateBlock(props.block, {
              props: {
                activeTab: nextTab,
                ...(expandIfCollapsed && collapsed ? { collapsed: false } : {}),
              },
            });
          }
          if (nextTab === "ask") {
            window.requestAnimationFrame(() => composerRef.current?.focus());
          }
        },
        [collapsed, editable, props.block, props.editor],
      );

      const switchPaperMode = useCallback(
        (mode: PaperSourceMode) => {
          setPaperViewMode(mode);
          setReaderSelection(null);
          if (editable) {
            props.editor.updateBlock(props.block, { props: { paperViewMode: mode } });
          }
        },
        [editable, props.block, props.editor],
      );

      const commitUserNote = useCallback(
        (val: string) => {
          setNoteDraft(val);
          if (editable && val !== storedUserNote) {
            props.editor.updateBlock(props.block, { props: { userNote: val } });
          }
        },
        [editable, props.block, props.editor, storedUserNote],
      );

      const distillIntoCard = useCallback(
        (heading: string, content: string) => {
          const next = appendSectionToUserNote(noteDraft, heading, content);
          setNoteDraft(next);
          setEditingNote(false);
          setJustDistilled(true);
          if (distillTimerRef.current !== null) {
            window.clearTimeout(distillTimerRef.current);
          }
          distillTimerRef.current = window.setTimeout(() => {
            distillTimerRef.current = null;
            setJustDistilled(false);
          }, 1800);
          if (editable) {
            props.editor.updateBlock(props.block, { props: { userNote: next } });
          }
          showAlert("已沉淀到本文献卡片「我的笔记」", "success");
        },
        [editable, noteDraft, props.block, props.editor],
      );

      const promoteNotesToBlocks = useCallback(async () => {
        const cleaned = noteDraft.trim();
        if (!cleaned) return;
        try {
          const parsed = await props.editor.tryParseMarkdownToBlocks(cleaned);
          if (parsed.length > 0) {
            props.editor.insertBlocks(parsed as never, props.block, "after");
            showAlert(`已将文献笔记转为 ${parsed.length} 个正文块`, "success");
          }
        } catch (err) {
          showAlert(err instanceof Error ? err.message : String(err), "error");
        }
      }, [noteDraft, props.block, props.editor]);

      const ensurePaperSession = useCallback(async (): Promise<EnsuredChatSession> => {
        if (chatSessionId) {
          return {
            sessionId: chatSessionId,
            projectId: effectiveProjectId,
          };
        }
        const targetProjectId = host.currentProjectId || projectsQuery.data?.[0]?.id;
        if (!targetProjectId) {
          throw new Error("请先在 OpenResearch 中打开或创建一个项目，再向本地 Agent 提问");
        }
        const harnesses = harnessesQuery.data ?? [];
        const chosen =
          (host.preferredHarness
            ? harnesses.find((h) => h.id === host.preferredHarness && h.agentReady)
            : undefined) ??
          harnesses.find((h) => h.agentReady) ??
          harnesses.find((h) => h.installed) ??
          harnesses[0];
        const harnessId: HarnessId = chosen?.id ?? host.preferredHarness ?? "codex";
        const created: ChatSession = await workspace.api.createChatSession(
          targetProjectId,
          harnessId,
          { model: host.preferredModel ?? undefined },
        );
        if (editable) {
          props.editor.updateBlock(props.block, {
            props: {
              chatSessionId: created.id,
              chatProjectId: created.projectId,
            },
          });
        }
        const contextPreamble = [
          `论文标题：${zhTitle ? `${zhTitle} (${title || cleanId})` : title || cleanId}`,
          ...(cleanId ? [`alphaXiv / arXiv：${cleanId} (${resolvedUrl})`] : []),
          ...(authors ? [`作者：${authors}`] : []),
          ...(overviewMd.trim()
            ? [`官方中文 AI 导读节选：\n${overviewMd.trim().slice(0, 2600)}`]
            : []),
          ...(fullTextMd.trim()
            ? [`论文原文节选：\n${fullTextMd.trim().slice(0, 2000)}`]
            : []),
        ].join("\n");

        return {
          sessionId: created.id,
          projectId: created.projectId,
          contextPreamble,
        };
      }, [
        authors,
        chatSessionId,
        cleanId,
        editable,
        effectiveProjectId,
        fullTextMd,
        harnessesQuery.data,
        host.currentProjectId,
        host.preferredHarness,
        host.preferredModel,
        overviewMd,
        projectsQuery.data,
        props.block,
        props.editor,
        resolvedUrl,
        title,
        workspace.api,
        zhTitle,
      ]);

      const handleStartSideBranch = useCallback(
        async (parentSid: string, excerpt?: string, question?: string) => {
          if (!parentSid) return;
          try {
            const created = await workspace.api.openSideChat(parentSid);
            if (effectiveProjectId) {
              queryClient.setQueryData<ChatSession[]>(
                workspace.queries.listChatSessionsQuery(effectiveProjectId).queryKey,
                (cur) => (cur ? [created, ...cur.filter((r) => r.id !== created.id)] : [created]),
              );
            }
            setSideMapOpen(true);
            setSelectedSideId(created.id);
            if (excerpt || question?.trim()) {
              const msgText = question?.trim() || m.chat_asked_about_selection();
              const wireAnnotations = excerpt ? [{ text: excerpt }] : undefined;
              await queryClient
                .fetchQuery(workspace.queries.getChatMessagesQuery(created.id))
                .catch(() => {});
              await workspace.api.sendChatMessage(created.id, msgText, {}, undefined, wireAnnotations);
              void workspace.queries.refreshChatMessages(created.id).catch(() => {});
            }
            showAlert("已从文献讨论分叉出侧边对话", "success");
          } catch (err) {
            showAlert(err instanceof Error ? err.message : String(err), "error");
          }
        },
        [effectiveProjectId, queryClient, workspace.api, workspace.queries],
      );

      const handleOpenSessionInMain = useCallback(
        (targetSid?: string) => {
          const sid = targetSid || chatSessionId;
          if (!sid) return;
          if (host.onOpenSession) {
            host.onOpenSession(sid, effectiveProjectId || undefined);
          } else if (effectiveProjectId) {
            window.open(
              `/projects/${encodeURIComponent(effectiveProjectId)}/tasks/${encodeURIComponent(sid)}`,
              "_blank",
              "noopener,noreferrer",
            );
          }
        },
        [chatSessionId, effectiveProjectId, host],
      );

      const handleResizeStart = useCallback(
        (axis: "left" | "right" | "height", event: React.PointerEvent<HTMLDivElement>) => {
          if (!editable || fullscreen) return;
          startSymmetricalResize({
            event,
            boxEl: cardBoxRef.current,
            axis,
            minWidth: 320,
            minHeight: 240,
            maxHeight: 1000,
            initialHeight: effectiveHeightPx,
            onWidthPreview: setDragWidthPx,
            onHeightPreview: setDragHeightPx,
            onCommit: ({ widthPx, heightPx, maxWidthPx }) => {
              setDragWidthPx(null);
              setDragHeightPx(null);
              const patch: Partial<{ widthPx: number; heightPx: number }> = {};
              if (widthPx !== undefined) {
                patch.widthPx = Math.abs(widthPx - maxWidthPx) < 12 ? 0 : widthPx;
              }
              if (heightPx !== undefined) {
                patch.heightPx = heightPx;
              }
              props.editor.updateBlock(props.block, { props: patch });
            },
          });
        },
        [editable, effectiveHeightPx, fullscreen, props.block, props.editor],
      );

      const handleResetSize = useCallback(() => {
        if (!editable) return;
        props.editor.updateBlock(props.block, { props: { widthPx: 0, heightPx: 420 } });
      }, [editable, props.block, props.editor]);

      const handleBindPaperFromInput = useCallback(
        async (rawValue?: string) => {
          const q = (rawValue ?? searchInput).trim();
          if (!q || resolving) return;
          const directId = extractAlphaXivPaperId(q);
          setResolving(true);
          try {
            if (directId) {
              const resolved = await owner.api.resolvePaper(directId);
              const pid = (resolved.paperId || directId).replace(/v\d+$/i, "");
              const authLine = resolved.authors?.length
                ? `${resolved.authors.slice(0, 4).join(", ")}${resolved.authors.length > 4 ? " et al." : ""}`
                : "";
              props.editor.updateBlock(props.block, {
                props: {
                  paperId: pid,
                  title: resolved.title?.trim() || `arXiv:${pid}`,
                  authors: authLine,
                  url: `https://www.alphaxiv.org/zh/overview/${encodeURIComponent(pid)}`,
                  collapsed: false,
                  activeTab: "ai",
                },
              });
              setCollapsed(false);
              setActiveTab("ai");
              return;
            }
            const hits = await owner.api.searchPapers(q);
            setSearchHits(hits.slice(0, 6).map((h) => ({ paperId: h.paperId, title: h.title })));
            if (hits.length === 0) {
              showAlert("未检索到匹配论文，可直接粘贴 arXiv ID（如 2404.09526）", "info");
            }
          } catch (err) {
            showAlert(err instanceof Error ? err.message : String(err), "error");
          } finally {
            setResolving(false);
          }
        },
        [owner.api, props.block, props.editor, resolving, searchInput],
      );

      const handleReaderMouseUp = useCallback((containerEl: HTMLDivElement | null) => {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed || !containerEl) {
          setReaderSelection(null);
          return;
        }
        const text = sel.toString().trim();
        if (text.length < 4) {
          setReaderSelection(null);
          return;
        }
        const range = sel.getRangeAt(0);
        if (!containerEl.contains(range.commonAncestorContainer)) {
          setReaderSelection(null);
          return;
        }
        const rect = range.getBoundingClientRect();
        setReaderSelection({
          text,
          x: rect.left + rect.width / 2,
          y: Math.max(12, rect.top - 38),
        });
      }, []);

      // Unbound `/paper` inline picker
      if (!cleanId && !title) {
        return (
          <div
            tabIndex={-1}
            contentEditable={false}
            onKeyDown={(e) => e.stopPropagation()}
            className="orx-paper-card my-1.5 w-full rounded-xl border border-dashed border-border bg-surface/30 p-3 text-xs"
          >
            <div className="flex h-8 items-center gap-2 rounded-lg border border-border-variant bg-background px-2.5 focus-within:border-border">
              <Search size={13} className="shrink-0 text-muted" />
              <input
                autoFocus
                spellCheck={false}
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void handleBindPaperFromInput();
                  } else if (e.key === "Escape" && editable) {
                    props.editor.removeBlocks([props.block]);
                  }
                }}
                placeholder="输入 arXiv ID（如 2404.09526）、alphaXiv 链接或论文关键词回车…"
                className="orx-ghost-input min-w-0 flex-1 text-xs text-text placeholder:text-muted"
              />
              {resolving && <Loader2 size={13} className="shrink-0 animate-spin text-muted" />}
              {editable && (
                <button
                  type="button"
                  aria-label="取消"
                  onClick={() => props.editor.removeBlocks([props.block])}
                  className="flex h-5.5 w-5.5 cursor-pointer items-center justify-center rounded text-muted hover:bg-surface hover:text-text"
                >
                  <X size={12} />
                </button>
              )}
            </div>
            {searchHits.length > 0 && (
              <div className="mt-1.5 flex flex-col gap-0.5">
                {searchHits.map((h) => (
                  <button
                    key={h.paperId}
                    type="button"
                    onClick={() => void handleBindPaperFromInput(h.paperId)}
                    className="flex h-7.5 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-start text-xs text-subtext hover:bg-surface hover:text-text"
                  >
                    <BookOpen size={11.5} className="shrink-0 text-muted" />
                    <span className="min-w-0 flex-1 truncate text-text">{h.title}</span>
                    <span className="shrink-0 font-mono text-[10px] text-muted">{h.paperId}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      }

      const displayTitle = zhTitle || title || (cleanId ? `arXiv:${cleanId}` : "文献卡片");
      const resolvedPdfUrl =
        pdfUrl ||
        (cleanId ? `https://pdfs.assets.alphaxiv.org/${encodeURIComponent(cleanId)}v1.pdf` : "");
      const hasNotes = Boolean(noteDraft.trim());
      const contentHeightPx = fullscreen
        ? typeof window !== "undefined"
          ? Math.max(380, window.innerHeight - 190)
          : 620
        : effectiveHeightPx;

      return (
        <FolioCapsule
          boxRef={cardBoxRef}
          collapsed={collapsed}
          onToggleCollapse={() => setCardCollapsed(!collapsed)}
          fullscreen={fullscreen}
          onToggleFullscreen={() => {
            if (collapsed && !fullscreen) setCardCollapsed(false);
            setFullscreen((v) => !v);
          }}
          hierarchyEditor={editable ? props.editor : undefined}
          blockId={props.block.id}
          isFloating={Boolean(host.floatingItemIds?.has(`paper:${props.block.id}`))}
          onFloat={
            host.onPinFloatingItem
              ? () =>
                  host.onPinFloatingItem?.({
                    id: `paper:${props.block.id}`,
                    kind: "paper",
                    title: displayTitle,
                    paperId: cleanId,
                    url: resolvedUrl,
                    pdfUrl: resolvedPdfUrl,
                    sourceNoteId: host.currentNoteId ?? undefined,
                    sourceBlockId: props.block.id,
                  })
              : undefined
          }
          pinActions={pinActions}
          onTogglePinActions={togglePinActions}
          widthPx={storedWidthPx}
          dragWidthPx={dragWidthPx}
          dragHeightPx={dragHeightPx}
          resizable={editable}
          onResizeStart={handleResizeStart}
          onResetSize={handleResetSize}
          sizeLabel={`${effectiveWidthPx > 0 ? `${effectiveWidthPx}px` : "自适应"} × ${effectiveHeightPx}px`}
          className="orx-paper-card"
          assistant={{
            summary: overviewMd
              ? overviewMd.replace(/[#>*_`]/g, "").replace(/\s+/g, " ").trim().slice(0, 110)
              : `${displayTitle}${cleanId ? ` · arXiv:${cleanId}` : ""}`,
            placeholder: "针对此论文快速提问… (Enter)",
            quickActions: [
              {
                id: "zh-overview",
                label: "中文 AI 导读",
                onRun: () => switchTab("ai", true),
              },
              {
                id: "paper-pdf",
                label: "论文原文",
                onRun: () => switchTab("paper", true),
              },
              ...(editable && overviewMd.trim()
                ? [
                    {
                      id: "distill",
                      label: "沉淀导读要点",
                      onRun: () =>
                        distillIntoCard(
                          "官方中文 AI 注释摘录",
                          overviewMd.trim().slice(0, 1400) +
                            (overviewMd.trim().length > 1400 ? "\n\n…" : ""),
                        ),
                    },
                  ]
                : []),
            ],
            onSubmitPrompt: editable
              ? async (prompt) => {
                  const ensured = await ensurePaperSession();
                  const wire = ensured.contextPreamble
                    ? [{ text: ensured.contextPreamble }]
                    : undefined;
                  await workspace.api.sendChatMessage(ensured.sessionId, prompt, {}, undefined, wire);
                  void workspace.queries.refreshChatMessages(ensured.sessionId).catch(() => {});
                  switchTab("ask", true);
                }
              : undefined,
          }}
          headerLeft={
            renamingTitle ? (
              <input
                autoFocus
                spellCheck={false}
                value={titleDraft}
                aria-label="编辑文献卡片标题"
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={() => {
                  setRenamingTitle(false);
                  if (editable && titleDraft.trim() && titleDraft.trim() !== title) {
                    props.editor.updateBlock(props.block, { props: { title: titleDraft.trim() } });
                  }
                }}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    setRenamingTitle(false);
                    if (editable && titleDraft.trim()) {
                      props.editor.updateBlock(props.block, { props: { title: titleDraft.trim() } });
                    }
                  } else if (e.key === "Escape") {
                    setTitleDraft(title);
                    setRenamingTitle(false);
                  }
                }}
                className="orx-ghost-input orx-capsule-title-btn min-w-0 flex-1 border-b border-border text-text select-text"
              />
            ) : (
              <button
                type="button"
                data-paper-card-id={cleanId || undefined}
                onClick={() => {
                  if (!fullscreen) setCardCollapsed(!collapsed);
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if (editable) {
                    setTitleDraft(displayTitle);
                    setRenamingTitle(true);
                  }
                }}
                title="单击展开/收起 · 双击自定义文献标题"
                className="orx-capsule-title-btn flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 overflow-hidden text-start text-text"
              >
                <span className="min-w-0 truncate">{displayTitle}</span>
                <LitSourceLogo
                  source="alphaxiv"
                  decorative
                  framed={false}
                  className="size-3 shrink-0 text-muted/60 [&_svg_*]:fill-current"
                />
                {cleanId && (
                  <span className="hidden shrink-0 rounded bg-surface/80 px-1.5 py-0.5 font-mono text-[10.5px] font-normal text-muted sm:inline">
                    {cleanId}
                  </span>
                )}
                {hasNotes && (
                  <span
                    title="已沉淀个人笔记"
                    className="inline-flex shrink-0 items-center text-muted"
                  >
                    <NotebookPen size={11} />
                  </span>
                )}
                {paneMeta.busy && (
                  <span
                    className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-accent-green"
                    title="OpenResearch 正在回复"
                  />
                )}
              </button>
            )
          }
          headerActions={
            <>
              <CapsuleIconButton
                active={!collapsed && activeTab === "paper"}
                title="查看 alphaXiv 论文原文 (PDF / 全文)"
                ariaLabel="论文原文"
                onClick={(e) => {
                  e.stopPropagation();
                  switchTab("paper", true);
                }}
              >
                <FileText size={12} />
              </CapsuleIconButton>
              <CapsuleIconButton
                active={!collapsed && activeTab === "ask"}
                title="打开 OpenResearch 对话面板"
                ariaLabel="问 OpenResearch"
                onClick={(e) => {
                  e.stopPropagation();
                  switchTab("ask", true);
                }}
              >
                <MessagesSquare size={12} />
              </CapsuleIconButton>
              {resolvedUrl && (
                <a
                  href={resolvedUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="在 alphaXiv 打开中文主页"
                  aria-label="打开 alphaXiv"
                  style={{ color: "inherit", textDecoration: "none" }}
                  onClick={(e) => e.stopPropagation()}
                  className="flex h-6 w-6 items-center justify-center rounded text-muted transition-colors hover:bg-surface hover:text-text"
                >
                  <ExternalLink size={12} />
                </a>
              )}
              {editable && !fullscreen && (
                <CapsuleIconButton
                  onClick={(e) => {
                    e.stopPropagation();
                    props.editor.removeBlocks([props.block]);
                  }}
                  title="移除文献卡片"
                  ariaLabel="移除文献卡片"
                >
                  <Trash2 size={12} />
                </CapsuleIconButton>
              )}
            </>
          }
        >
          {/* Unified Sub-Toolbar: 4 Tabs + Contextual Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 pt-1">
            <NotesSegmentedTabs<PaperCardTab>
              size="xs"
              value={activeTab}
              onChange={(next) => switchTab(next, false)}
              items={[
                { id: "ai", icon: <Sparkles size={11} />, label: "官方 AI 注释" },
                { id: "paper", icon: <FileText size={11} />, label: "论文原文" },
                {
                  id: "notes",
                  icon: <NotebookPen size={11} />,
                  label: "我的笔记",
                  badge: justDistilled ? (
                    <Check size={10} className="text-accent-green" />
                  ) : hasNotes ? (
                    <span className="h-1.5 w-1.5 rounded-full bg-text/55" />
                  ) : undefined,
                },
                {
                  id: "ask",
                  icon: <MessagesSquare size={11} />,
                  label: "问 OpenResearch",
                  badge:
                    paneMeta.messageCount > 0 ? (
                      <span className="font-mono text-[10px] text-muted">
                        {paneMeta.messageCount}
                      </span>
                    ) : undefined,
                },
              ]}
            />

            <div className="flex items-center gap-1 text-subtext">
              {activeTab === "ai" && cleanId && (
                <>
                  {zhTitle && title && zhTitle !== title && (
                    <span className="hidden max-w-52 truncate text-[11px] text-muted lg:inline">
                      {title}
                    </span>
                  )}
                  {overviewMd.trim() && editable && (
                    <CapsuleIconButton
                      onClick={() =>
                        distillIntoCard(
                          "官方中文 AI 注释摘录",
                          overviewMd.trim().slice(0, 1600) +
                            (overviewMd.trim().length > 1600 ? "\n\n…" : ""),
                        )
                      }
                      title="将官方中文 AI 注释要点沉淀到「我的笔记」"
                      ariaLabel="沉淀官方注释"
                    >
                      <ArrowDownToLine size={12} />
                    </CapsuleIconButton>
                  )}
                  <CapsuleIconButton
                    disabled={loadingOverview}
                    onClick={() => void fetchChineseOverview(true)}
                    title="重新拉取 alphaXiv 官方中文 AI 注释"
                    ariaLabel="刷新官方中文注释"
                  >
                    <RefreshCw size={11} className={loadingOverview ? "animate-spin" : undefined} />
                  </CapsuleIconButton>
                </>
              )}

              {activeTab === "paper" && (
                <div className="flex items-center gap-1">
                  <NotesSegmentedTabs<PaperSourceMode>
                    size="xs"
                    value={paperViewMode}
                    onChange={switchPaperMode}
                    items={[
                      { id: "pdf", label: "PDF 原版" },
                      { id: "markdown", label: "全文文本" },
                    ]}
                  />
                  {paperViewMode === "markdown" && (
                    <CapsuleIconButton
                      disabled={loadingFullText}
                      onClick={() => void fetchPaperOriginal(true)}
                      title="重新从 alphaXiv 拉取论文全文 Markdown"
                      ariaLabel="刷新论文全文"
                    >
                      <RefreshCw size={11} className={loadingFullText ? "animate-spin" : undefined} />
                    </CapsuleIconButton>
                  )}
                  {resolvedPdfUrl && (
                    <a
                      href={resolvedPdfUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      title="新标签页打开 alphaXiv 官方 PDF"
                      aria-label="打开 alphaXiv PDF"
                      style={{ color: "inherit", textDecoration: "none" }}
                      className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-surface hover:text-text"
                    >
                      <ExternalLink size={11.5} />
                    </a>
                  )}
                </div>
              )}

              {activeTab === "notes" && editable && (
                <>
                  <CapsuleIconButton
                    onClick={() => setEditingNote((v) => !v)}
                    title={editingNote ? "预览排版（含 KaTeX 公式）" : "编辑 Markdown 笔记"}
                    ariaLabel={editingNote ? "预览笔记" : "编辑笔记"}
                  >
                    {editingNote ? <Eye size={12} /> : <Pencil size={11} />}
                  </CapsuleIconButton>
                  {hasNotes && (
                    <CapsuleIconButton
                      onClick={() => void promoteNotesToBlocks()}
                      title="将此卡片笔记转出为下方正文块"
                      ariaLabel="转出为正文块"
                    >
                      <ArrowDownToLine size={12} />
                    </CapsuleIconButton>
                  )}
                </>
              )}

              {activeTab === "ask" && chatSessionId && (
                <>
                  <button
                    type="button"
                    onClick={() => setSideMapOpen((v) => !v)}
                    aria-pressed={sideMapOpen}
                    title={`2D 侧边对话分支导图 (${sideTree.totalCount})`}
                    className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded px-1.5 text-[11px] transition-colors ${
                      sideMapOpen
                        ? "bg-surface font-medium text-text"
                        : "text-muted hover:bg-surface hover:text-text"
                    }`}
                  >
                    <GitBranch size={11.5} />
                    {sideTree.totalCount > 0 && (
                      <span className="font-mono text-[10px]">{sideTree.totalCount}</span>
                    )}
                  </button>
                  <CapsuleIconButton
                    onClick={() => handleOpenSessionInMain()}
                    title="在主工作区打开此文献会话"
                    ariaLabel="主栏打开"
                  >
                    <ExternalLink size={11.5} />
                  </CapsuleIconButton>
                </>
              )}
            </div>
          </div>

          {/* TAB 1: Official Chinese alphaXiv AI Overview ONLY */}
          {activeTab === "ai" && (
            <div
              ref={overviewBoxRef}
              onMouseUp={() => handleReaderMouseUp(overviewBoxRef.current)}
              style={{ maxHeight: `${contentHeightPx}px` }}
              className="relative select-text overflow-y-auto rounded-lg border border-border-variant/60 bg-surface/15 px-4 py-3 text-[13px] leading-relaxed [scrollbar-width:thin]"
            >
              {loadingOverview ? (
                <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted">
                  <Loader2 size={14} className="animate-spin" />
                  <span>正在从 alphaXiv 获取官方中文 AI 注释…</span>
                </div>
              ) : overviewError ? (
                <div className="flex flex-col items-center gap-2 py-8 text-center text-xs text-subtext">
                  <span>获取官方中文 AI 注释失败（{overviewError}）</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void fetchChineseOverview(true)}
                      className="cursor-pointer rounded-md border border-border bg-surface px-2.5 py-1 text-text hover:bg-panel"
                    >
                      重试拉取
                    </button>
                    <button
                      type="button"
                      onClick={() => switchTab("paper", false)}
                      className="cursor-pointer rounded-md border border-border bg-background px-2.5 py-1 text-text hover:bg-surface"
                    >
                      查看论文原文
                    </button>
                  </div>
                </div>
              ) : overviewMd.trim() ? (
                <div className="orx-chat-embed-md min-w-0 max-w-full">
                  <Md text={overviewMd} />
                </div>
              ) : (
                <div className="flex flex-col items-center gap-2.5 py-8 text-center text-xs text-muted">
                  <span>alphaXiv 暂未生成该论文的官方中文 AI 注释</span>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => switchTab("paper", false)}
                      className="cursor-pointer rounded-md border border-border bg-surface px-2.5 py-1 text-text hover:bg-panel"
                    >
                      查看 alphaXiv 论文原文
                    </button>
                    <button
                      type="button"
                      onClick={() => switchTab("ask", false)}
                      className="cursor-pointer rounded-md bg-text px-2.5 py-1 text-background hover:opacity-90"
                    >
                      让本地 OpenResearch 生成中文精读
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: Paper Original (`论文原文` directly from alphaXiv: Official PDF + Full-Text Markdown) */}
          {activeTab === "paper" && (!collapsed || fullscreen) && (
            <div className="overflow-hidden rounded-lg border border-border-variant/70 bg-surface/20">
              {paperViewMode === "pdf" ? (
                cleanId ? (
                  <FastPaperPdfViewer
                    paperId={cleanId}
                    title={displayTitle}
                    style={{ height: `${Math.max(380, contentHeightPx)}px` }}
                  />
                ) : (
                  <div className="flex h-64 items-center justify-center p-6 text-center text-xs text-muted">
                    未识别到有效 arXiv ID，无法加载原文 PDF
                  </div>
                )
              ) : (
                <div
                  ref={fullTextBoxRef}
                  onMouseUp={() => handleReaderMouseUp(fullTextBoxRef.current)}
                  style={{ maxHeight: `${Math.max(360, contentHeightPx)}px` }}
                  className="select-text overflow-y-auto px-4 py-3 text-[13px] leading-relaxed [scrollbar-width:thin]"
                >
                  {loadingFullText ? (
                    <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted">
                      <Loader2 size={14} className="animate-spin" />
                      <span>正在从 alphaXiv 拉取论文完整原文 Markdown…</span>
                    </div>
                  ) : fullTextError ? (
                    <div className="flex flex-col items-center gap-2 py-8 text-center text-xs text-subtext">
                      <span>拉取全文文本失败（{fullTextError}）</span>
                      <button
                        type="button"
                        onClick={() => switchPaperMode("pdf")}
                        className="cursor-pointer rounded-md border border-border bg-surface px-2.5 py-1 text-text hover:bg-panel"
                      >
                        切换至 alphaXiv PDF 原版
                      </button>
                    </div>
                  ) : fullTextMd.trim() ? (
                    <div className="orx-chat-embed-md min-w-0 max-w-full">
                      <Md text={fullTextMd} />
                    </div>
                  ) : (
                    <div className="flex flex-col items-center gap-2 py-8 text-center text-xs text-muted">
                      <span>alphaXiv 暂未提供该篇的纯文本解析版，可直接阅读 PDF 原版</span>
                      <button
                        type="button"
                        onClick={() => switchPaperMode("pdf")}
                        className="cursor-pointer rounded-md border border-border bg-surface px-2.5 py-1 text-text hover:bg-panel"
                      >
                        切回 PDF 原版阅读
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Floating Reader Selection Pill (`沉淀` | `追问`) across AI Overview & Full-Text */}
          {readerSelection && (activeTab === "ai" || activeTab === "paper") && (
            <div
              onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              style={{
                left: `${Math.min(Math.max(readerSelection.x, 96), window.innerWidth - 110)}px`,
                top: `${readerSelection.y}px`,
                transform: "translateX(-50%)",
              }}
              className="fixed z-50 flex items-center gap-0.5 rounded-lg border border-border bg-background p-1 text-xs shadow-lg"
            >
              {editable && (
                <button
                  type="button"
                  onClick={() => {
                    distillIntoCard(
                      activeTab === "paper" ? "论文原文划选摘录" : "官方中文注释摘录",
                      `> ${readerSelection.text.replace(/\n+/g, "\n> ")}`,
                    );
                    setReaderSelection(null);
                    window.getSelection()?.removeAllRanges();
                  }}
                  className="inline-flex h-6 cursor-pointer items-center gap-1 rounded px-2 font-medium text-text hover:bg-surface"
                >
                  <ArrowDownToLine size={11.5} />
                  <span>沉淀</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setQuotedExcerpt(readerSelection.text);
                  setReaderSelection(null);
                  window.getSelection()?.removeAllRanges();
                  switchTab("ask", false);
                }}
                className="inline-flex h-6 cursor-pointer items-center gap-1 rounded px-2 text-subtext hover:bg-surface hover:text-text"
              >
                <MessagesSquare size={11.5} />
                <span>追问 OpenResearch</span>
              </button>
            </div>
          )}

          {/* TAB 3: Personal Notes & Distilled Insights */}
          {activeTab === "notes" && (
            <div
              onKeyDown={(e) => e.stopPropagation()}
              className="rounded-lg border border-border-variant/65 bg-surface/15 px-3.5 py-3"
            >
              {editable && editingNote ? (
                <textarea
                  autoFocus
                  spellCheck={false}
                  rows={fullscreen ? 16 : 7}
                  value={noteDraft}
                  onKeyDown={(e) => {
                    handleMarkdownTextareaShortcut(e, noteDraft, (next) => {
                      setNoteDraft(next);
                      commitUserNote(next);
                    });
                  }}
                  onChange={(e) => {
                    setNoteDraft(e.target.value);
                    commitUserNote(e.target.value);
                  }}
                  onBlur={() => commitUserNote(noteDraft)}
                  placeholder="记录你对这篇论文的思考、公式推导与复现笔记（支持 Markdown / LaTeX $...$；从上方导读、论文原文或 OpenResearch 对话沉淀的内容都会汇总于此）…"
                  className="orx-ghost-input min-h-32 w-full resize-y font-sans text-[13px] leading-relaxed text-text placeholder:text-muted/70"
                />
              ) : hasNotes ? (
                <div
                  onDoubleClick={() => {
                    if (editable) setEditingNote(true);
                  }}
                  title={editable ? "双击编辑笔记" : undefined}
                  style={{ maxHeight: `${contentHeightPx}px` }}
                  className="orx-chat-embed-md select-text overflow-y-auto text-[13px] leading-relaxed [scrollbar-width:thin]"
                >
                  <Md text={noteDraft} />
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setEditingNote(true)}
                  className="w-full cursor-text py-6 text-center text-xs text-muted hover:text-subtext"
                >
                  点击撰写此文献笔记，或在「官方 AI 注释 / 论文原文 / 问 OpenResearch」中划选一键沉淀…
                </button>
              )}
            </div>
          )}

          {/* TAB 4: Unified Embedded OpenResearch Chat Pane + 2D Side-Branch Mind-Map */}
          {activeTab === "ask" && (
            <div className="flex min-w-0 flex-col gap-3 lg:flex-row">
              <div className="flex min-w-0 flex-1 flex-col">
                <EmbeddedChatPane
                  sessionId={chatSessionId}
                  projectId={effectiveProjectId}
                  heightPx={Math.max(200, contentHeightPx - 96)}
                  editable={editable}
                  composerRef={composerRef}
                  onEnsureSession={ensurePaperSession}
                  quickPrompts={QUICK_PAPER_PROMPTS}
                  emptyHint="基于本文献的 alphaXiv 中文导读与原文，直接向本地 OpenResearch 提问或讨论"
                  quotedExcerpt={quotedExcerpt}
                  onClearQuotedExcerpt={() => setQuotedExcerpt(null)}
                  composerPlaceholder="针对这篇论文的方法、推导或实验细节提问… (Enter 发送)"
                  contextBadge="已挂载中文导读与论文原文"
                  distillLabel="沉淀到卡片笔记"
                  onExtractMarkdown={(md) => distillIntoCard("OpenResearch 问答沉淀", md)}
                  onOpenInMainPane={chatSessionId ? () => handleOpenSessionInMain() : undefined}
                  onStartSideBranch={editable ? handleStartSideBranch : undefined}
                  onMetaChange={setPaneMeta}
                />
              </div>

              {sideMapOpen && chatSessionId && (
                <div className="flex min-w-0 flex-col border-t border-border-variant pt-3 lg:w-[46%] lg:border-s lg:border-t-0 lg:ps-3 lg:pt-0">
                  <Suspense fallback={null}>
                    <LazyNotesChatMindMap
                      rootSessionId={chatSessionId}
                      rootTitle={displayTitle}
                      rootBusy={paneMeta.busy}
                      treeRoots={sideTree.roots}
                      totalCount={sideTree.totalCount}
                      selectedSideId={selectedSideId}
                      heightPx={Math.max(220, contentHeightPx - 120)}
                      editable={editable}
                      creatingBranch={false}
                      onSelectSide={(sid) => setSelectedSideId(sid === chatSessionId ? null : sid)}
                      onCreateBranch={handleStartSideBranch}
                      onClose={() => setSideMapOpen(false)}
                      onOpenSession={(sid) => handleOpenSessionInMain(sid)}
                    />
                  </Suspense>
                  {selectedSideId && selectedSideId !== chatSessionId && (
                    <div className="mt-2 border-t border-border-variant/70 pt-2">
                      <EmbeddedChatPane
                        sessionId={selectedSideId}
                        projectId={effectiveProjectId}
                        heightPx={220}
                        editable={editable}
                        composerPlaceholder="在此侧边分支继续追问…"
                        contextBadge="文献侧边分支"
                        distillLabel="沉淀分支结论"
                        onExtractMarkdown={(md) => distillIntoCard("侧边分支沉淀", md)}
                        onOpenInMainPane={() => handleOpenSessionInMain(selectedSideId)}
                        onStartSideBranch={editable ? handleStartSideBranch : undefined}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </FolioCapsule>
      );
    },
    toExternalHTML: (props) => {
      const label =
        props.block.props.zhTitle ||
        props.block.props.title ||
        props.block.props.paperId ||
        "Paper";
      const href =
        props.block.props.url ||
        (props.block.props.paperId ? alphaXivAbsUrl(props.block.props.paperId) : "");
      return (
        <section data-paper-card={props.block.props.paperId}>
          <p>{href ? <a href={href}>{label}</a> : label}</p>
          {props.block.props.userNote && <p>{props.block.props.userNote}</p>}
        </section>
      );
    },
  },
);
