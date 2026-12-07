import { lazy, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createReactBlockSpec } from "@blocknote/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDownToLine,
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Eye,
  FileText,
  FolderClock,
  GitBranch,
  Globe,
  ImagePlus,
  Loader2,
  MessagesSquare,
  NotebookPen,
  Pencil,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import type { ChatSession, HarnessId } from "../api";
import { ImageModal } from "../components/ImageModal";
import { Md } from "../components/Md";
import { showAlert } from "../components/ui";
import { m } from "../paraglide/messages.js";
import { useWorkspace } from "../workspace";
import { buildSideChatTree } from "./chatEmbedHelpers";
import { FolioCapsule, useCapsulePinActions } from "./FolioCapsule";
import {
  EmbeddedChatPane,
  NotesHostContext,
  type EnsuredChatSession,
} from "./NotesChatEmbed";
const LazyNotesChatMindMap = lazy(() =>
  import("./NotesChatMindMap").then((mod) => ({ default: mod.NotesChatMindMap })),
);
import { collectMediaAssetToNotes } from "./notesStore";
import {
  CapsuleIconButton,
  handleMarkdownTextareaShortcut,
  NotesSegmentedTabs,
} from "./NotesUiPrimitives";
import { startSymmetricalResize } from "./resizeHelpers";
import {
  classifyUrlSource,
  parseShareTextOrUrl,
  type ExtractedWebClip,
  type WebClipSourceKind,
} from "./webClipHelpers";

type WebClipTab = "preview" | "notes" | "ask";

interface WeChatFileEntry {
  name: string;
  relToken: string;
  ext: string;
  sizeBytes: number;
  updatedAt: number;
}

const QUICK_CLIP_PROMPTS = [
  "用 3 点提炼核心干货、关键参数或实现细节",
  "核查文中观点的可靠性与潜在踩坑点",
  "结合当前项目，给出可直接验证的实验/复现方案",
] as const;

function parseImagesArray(rawJson: string): string[] {
  if (!rawJson) return [];
  try {
    const arr = JSON.parse(rawJson);
    if (Array.isArray(arr)) {
      return arr.filter((x): x is string => typeof x === "string" && x.trim().length > 0);
    }
  } catch {
    // ignore
  }
  return [];
}

function appendSectionToNote(existing: string, heading: string, body: string): string {
  const cleanBody = body.trim();
  if (!cleanBody) return existing;
  const block = `### ${heading}\n\n${cleanBody}`;
  const trimmed = existing.trim();
  return trimmed ? `${trimmed}\n\n---\n\n${block}` : block;
}

function sourceShortBadge(kind: string, domainLabel: string): string {
  if (domainLabel.trim()) return domainLabel.trim();
  switch (kind as WebClipSourceKind) {
    case "xiaohongshu":
      return "小红书";
    case "wechat":
      return "公众号";
    case "github":
      return "GitHub";
    case "zhihu":
      return "知乎";
    case "bilibili":
      return "Bilibili";
    case "local-file":
      return "传输助手";
    default:
      return "网页";
  }
}

/**
 * Unified Collapsible Web / Xiaohongshu / WeChat File Transfer Card (`webClip`):
 * - Built on the exact unified `FolioCapsule` + `NotesSegmentedTabs` + `EmbeddedChatPane`
 * - Supports Xiaohongshu口令, WeChat articles, GitHub repos, arbitrary URLs, and local WeChat `xwechat_files`
 */
export const createWebClipBlock = createReactBlockSpec(
  {
    type: "webClip",
    propSchema: {
      url: { default: "" },
      rawInput: { default: "" },
      wechatToken: { default: "" },
      sourceKind: { default: "web" },
      domainLabel: { default: "" },
      title: { default: "" },
      author: { default: "" },
      summary: { default: "" },
      contentCache: { default: "" },
      imagesJson: { default: "[]" },
      collapsed: { default: true },
      activeTab: {
        default: "preview" as const,
        values: ["preview", "notes", "ask"] as const,
      },
      userNote: { default: "" },
      chatSessionId: { default: "" },
      chatProjectId: { default: "" },
      widthPx: { default: 0 },
      heightPx: { default: 380 },
    },
    content: "none",
  },
  {
    render: (props) => {
      const workspace = useWorkspace();
      const queryClient = useQueryClient();
      const host = useContext(NotesHostContext);
      const editable = props.editor.isEditable;
      const [pinActions, togglePinActions] = useCapsulePinActions();

      const storedUrl = props.block.props.url.trim();
      const storedRawInput = props.block.props.rawInput.trim();
      const storedWechatToken = props.block.props.wechatToken.trim();
      const sourceKind = props.block.props.sourceKind || "web";
      const domainLabel = sourceShortBadge(sourceKind, props.block.props.domainLabel);
      const storedTitle = props.block.props.title.trim();
      const author = props.block.props.author.trim();
      const summary = props.block.props.summary.trim();
      const storedContent = props.block.props.contentCache;
      const images = useMemo(
        () => parseImagesArray(props.block.props.imagesJson),
        [props.block.props.imagesJson],
      );
      const storedUserNote = props.block.props.userNote;
      const chatSessionId = props.block.props.chatSessionId.trim();
      const chatProjectId = props.block.props.chatProjectId.trim();
      const storedWidthPx = Number(props.block.props.widthPx) || 0;
      const storedHeightPx = Math.min(1000, Math.max(220, Number(props.block.props.heightPx) || 380));

      const isBound = Boolean(storedUrl || storedWechatToken || storedRawInput);

      const [collapsed, setCollapsed] = useState(props.block.props.collapsed);
      const [activeTab, setActiveTab] = useState<WebClipTab>(props.block.props.activeTab);
      const [fullscreen, setFullscreen] = useState(false);
      const [dragWidthPx, setDragWidthPx] = useState<number | null>(null);
      const [dragHeightPx, setDragHeightPx] = useState<number | null>(null);
      const cardBoxRef = useRef<HTMLDivElement>(null);

      // Unbound capture state (`/clip`)
      const [captureInput, setCaptureInput] = useState("");
      const [wechatFiles, setWechatFiles] = useState<WeChatFileEntry[]>([]);
      const [loadingWechat, setLoadingWechat] = useState(false);

      // Snapshot fetch & manual body supplement state
      const [fetchingClip, setFetchingClip] = useState(false);
      const [fetchError, setFetchError] = useState<string | null>(null);
      const [editingContent, setEditingContent] = useState(false);
      const [contentDraft, setContentDraft] = useState(storedContent);
      const [renamingTitle, setRenamingTitle] = useState(false);
      const [titleDraft, setTitleDraft] = useState(storedTitle);

      // Multi-image gallery state
      const [activeImgIdx, setActiveImgIdx] = useState(0);
      const [zoomImgSrc, setZoomImgSrc] = useState<string | null>(null);

      // Reader text selection floating action
      const [readerSelection, setReaderSelection] = useState<{
        text: string;
        x: number;
        y: number;
      } | null>(null);
      const previewBoxRef = useRef<HTMLDivElement>(null);

      // Personal note tab state
      const [noteDraft, setNoteDraft] = useState(storedUserNote);
      const [editingNote, setEditingNote] = useState(!storedUserNote.trim());
      const [justDistilled, setJustDistilled] = useState(false);
      const distillTimerRef = useRef<number | null>(null);

      useEffect(() => {
        return () => {
          if (distillTimerRef.current !== null) {
            window.clearTimeout(distillTimerRef.current);
          }
        };
      }, []);

      // Unified `EmbeddedChatPane` state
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
        setNoteDraft(storedUserNote);
      }, [storedUserNote]);

      useEffect(() => {
        setContentDraft(storedContent);
      }, [storedContent]);

      useEffect(() => {
        setTitleDraft(storedTitle);
      }, [storedTitle]);

      useEffect(() => {
        if (isBound) return;
        let cancelled = false;
        setLoadingWechat(true);
        fetch("/__notes/wechat-files", { cache: "no-store" })
          .then((r) => (r.ok ? r.json() : null))
          .then((data: { files?: WeChatFileEntry[] } | null) => {
            if (!cancelled && Array.isArray(data?.files)) {
              setWechatFiles(data.files.slice(0, 10));
            }
          })
          .catch(() => {})
          .finally(() => {
            if (!cancelled) setLoadingWechat(false);
          });
        return () => {
          cancelled = true;
        };
      }, [isBound]);

      const resolveClipFromServer = useCallback(
        async (opts: { input?: string; wechatToken?: string; refresh?: boolean }) => {
          setFetchingClip(true);
          setFetchError(null);
          try {
            const res = await fetch("/__notes/web-clip", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(opts),
            });
            const data = (await res.json()) as {
              ok?: boolean;
              clip?: ExtractedWebClip;
              error?: string;
            };
            if (!res.ok || !data.clip) {
              throw new Error(data.error || `HTTP ${res.status}`);
            }
            const clip = data.clip;
            if (editable) {
              props.editor.updateBlock(props.block, {
                props: {
                  url: clip.finalUrl || clip.url,
                  ...(opts.input ? { rawInput: opts.input } : {}),
                  ...(opts.wechatToken ? { wechatToken: opts.wechatToken } : {}),
                  sourceKind: clip.sourceKind,
                  domainLabel: clip.domainLabel,
                  title: storedTitle && !opts.refresh ? storedTitle : clip.title,
                  author: clip.author || "",
                  summary: (clip.summary || "").slice(0, 1200),
                  contentCache: (clip.contentMarkdown || clip.summary || "").slice(0, 12_000),
                  imagesJson: JSON.stringify((clip.images ?? []).slice(0, 16)),
                },
              });
            }
          } catch (err) {
            setFetchError(err instanceof Error ? err.message : String(err));
          } finally {
            setFetchingClip(false);
          }
        },
        [editable, props.block, props.editor, storedTitle],
      );

      const autoFetchedRef = useRef(false);
      useEffect(() => {
        if (autoFetchedRef.current || !isBound) return;
        if (storedContent.trim() && storedTitle) return;
        autoFetchedRef.current = true;
        void resolveClipFromServer({
          input: storedRawInput || storedUrl,
          wechatToken: storedWechatToken || undefined,
        });
      }, [
        isBound,
        resolveClipFromServer,
        storedContent,
        storedRawInput,
        storedTitle,
        storedUrl,
        storedWechatToken,
      ]);

      const handleBindRawInput = useCallback(
        async (raw: string) => {
          const cleaned = raw.trim();
          if (!cleaned) return;
          const parsed = parseShareTextOrUrl(cleaned);
          if (!parsed) {
            showAlert("未识别到链接，请粘贴包含 http(s):// 的网页链接或小红书分享口令", "info");
            return;
          }
          setCollapsed(false);
          props.editor.updateBlock(props.block, {
            props: {
              url: parsed.url,
              rawInput: cleaned,
              sourceKind: parsed.sourceKind,
              domainLabel: parsed.domainLabel,
              title: parsed.hintTitle || parsed.url,
              summary: parsed.hintBody || "",
              collapsed: false,
              activeTab: "preview",
            },
          });
          await resolveClipFromServer({ input: cleaned, refresh: true });
        },
        [props.block, props.editor, resolveClipFromServer],
      );

      const handleBindWeChatFile = useCallback(
        async (file: WeChatFileEntry) => {
          const rawUrl = `/__notes/wechat-file-raw?token=${encodeURIComponent(file.relToken)}`;
          setCollapsed(false);
          props.editor.updateBlock(props.block, {
            props: {
              url: rawUrl,
              wechatToken: file.relToken,
              sourceKind: "local-file",
              domainLabel: "传输助手",
              title: file.name,
              collapsed: false,
              activeTab: "preview",
            },
          });
          await resolveClipFromServer({ wechatToken: file.relToken, refresh: true });
        },
        [props.block, props.editor, resolveClipFromServer],
      );

      const effectiveProjectId = chatProjectId || host.currentProjectId || "";
      const effectiveHeightPx = dragHeightPx ?? storedHeightPx;
      const effectiveWidthPx = dragWidthPx ?? storedWidthPx;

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
        (nextTab: WebClipTab, expand = true) => {
          setActiveTab(nextTab);
          setReaderSelection(null);
          if (expand && collapsed) setCollapsed(false);
          if (editable) {
            props.editor.updateBlock(props.block, {
              props: {
                activeTab: nextTab,
                ...(expand && collapsed ? { collapsed: false } : {}),
              },
            });
          }
          if (nextTab === "ask") {
            window.requestAnimationFrame(() => composerRef.current?.focus());
          }
        },
        [collapsed, editable, props.block, props.editor],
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
          const next = appendSectionToNote(noteDraft, heading, content);
          setNoteDraft(next);
          setEditingNote(false);
          setJustDistilled(true);
          if (distillTimerRef.current !== null) {
            window.clearTimeout(distillTimerRef.current);
          }
          distillTimerRef.current = window.setTimeout(() => {
            distillTimerRef.current = null;
            setJustDistilled(false);
          }, 1600);
          if (editable) {
            props.editor.updateBlock(props.block, { props: { userNote: next } });
          }
          showAlert("已沉淀到此卡片「我的笔记」", "success");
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
            showAlert(`已将卡片笔记展开为 ${parsed.length} 个正文块`, "success");
          }
        } catch (err) {
          showAlert(err instanceof Error ? err.message : String(err), "error");
        }
      }, [noteDraft, props.block, props.editor]);

      const ensureClipSession = useCallback(async (): Promise<EnsuredChatSession> => {
        if (chatSessionId) {
          return { sessionId: chatSessionId, projectId: effectiveProjectId };
        }
        const targetProjectId = host.currentProjectId || projectsQuery.data?.[0]?.id;
        if (!targetProjectId) {
          throw new Error("请先在 OpenResearch 中打开一个项目，再向 Agent 提问");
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
            props: { chatSessionId: created.id, chatProjectId: created.projectId },
          });
        }
        const contextPreamble = [
          `来源：${domainLabel}`,
          `标题：${storedTitle || storedUrl}`,
          `链接：${storedUrl}`,
          ...(author ? [`作者：${author}`] : []),
          ...(storedContent.trim()
            ? [`抓取正文节选：\n${storedContent.trim().slice(0, 3200)}`]
            : summary
              ? [`摘要：\n${summary}`]
              : []),
          ...(noteDraft.trim() ? [`我的已有批注：\n${noteDraft.trim().slice(0, 1000)}`] : []),
        ].join("\n");

        return {
          sessionId: created.id,
          projectId: created.projectId,
          contextPreamble,
        };
      }, [
        author,
        chatSessionId,
        domainLabel,
        editable,
        effectiveProjectId,
        harnessesQuery.data,
        host.currentProjectId,
        host.preferredHarness,
        host.preferredModel,
        noteDraft,
        projectsQuery.data,
        props.block,
        props.editor,
        storedContent,
        storedTitle,
        storedUrl,
        summary,
        workspace.api,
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
            showAlert("已分叉出侧边对话", "success");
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
            minHeight: 220,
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
        props.editor.updateBlock(props.block, { props: { widthPx: 0, heightPx: 380 } });
      }, [editable, props.block, props.editor]);

      // Unbound capture UI (`/clip`)
      if (!isBound) {
        return (
          <div
            tabIndex={-1}
            contentEditable={false}
            onKeyDown={(e) => e.stopPropagation()}
            className="orx-web-clip my-1.5 w-full rounded-xl border border-dashed border-border bg-surface/30 p-3 text-xs"
          >
            <div className="mb-2 flex items-center justify-between">
              <span className="flex items-center gap-1.5 font-medium text-text">
                <Bookmark size={13} className="text-subtext" />
                <span>沉淀小红书 / 公众号 / 网页 / 微信传输助手文件</span>
              </span>
              {editable && (
                <button
                  type="button"
                  aria-label="取消"
                  onClick={() => props.editor.removeBlocks([props.block])}
                  className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-muted hover:bg-surface hover:text-text"
                >
                  <X size={13} />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <input
                autoFocus
                spellCheck={false}
                value={captureInput}
                onChange={(e) => setCaptureInput(e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter" && captureInput.trim()) {
                    e.preventDefault();
                    void handleBindRawInput(captureInput);
                  } else if (e.key === "Escape" && editable) {
                    props.editor.removeBlocks([props.block]);
                  }
                }}
                placeholder="直接粘贴小红书分享口令（含 xhslink.com）、公众号、GitHub 或任意网页链接回车…"
                className="h-8 min-w-0 flex-1 rounded-lg border border-border-variant bg-background px-2.5 text-xs text-text outline-none focus:border-border"
              />
              <button
                type="button"
                disabled={!captureInput.trim() || fetchingClip}
                onClick={() => void handleBindRawInput(captureInput)}
                className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-text px-3 text-xs font-medium text-background hover:opacity-90 disabled:opacity-45"
              >
                {fetchingClip ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
                <span>成卡</span>
              </button>
            </div>

            {(loadingWechat || wechatFiles.length > 0) && (
              <div className="mt-2.5 border-t border-border-variant/60 pt-2">
                <div className="mb-1.5 flex items-center gap-1 text-[11px] text-muted">
                  <FolderClock size={11} />
                  <span>本机微信「文件传输助手」近期文件（点击一键沉淀为折叠卡）</span>
                </div>
                {loadingWechat ? (
                  <div className="py-1 text-[11px] text-muted">扫描 xwechat_files 中…</div>
                ) : (
                  <div className="flex max-h-36 flex-col gap-0.5 overflow-y-auto [scrollbar-width:thin]">
                    {wechatFiles.map((f) => (
                      <button
                        key={f.relToken}
                        type="button"
                        onClick={() => void handleBindWeChatFile(f)}
                        className="flex cursor-pointer items-center justify-between gap-2 rounded px-2 py-1 text-start text-[11px] text-subtext transition-colors hover:bg-background hover:text-text"
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <FileText size={12} className="shrink-0 text-muted" />
                          <span className="truncate">{f.name}</span>
                        </span>
                        <span className="shrink-0 font-mono text-[10px] text-muted">
                          {(f.sizeBytes / 1024).toFixed(0)} KB
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      }

      const displayTitle = storedTitle || classifyUrlSource(storedUrl).domainLabel || storedUrl;
      const isPdfFile = sourceKind === "local-file" && /\.pdf($|\?)/i.test(storedTitle || storedUrl);
      const currentImg = images[Math.min(activeImgIdx, Math.max(0, images.length - 1))] ?? null;
      const hasNotes = Boolean(noteDraft.trim());
      const contentHeightPx = fullscreen
        ? typeof window !== "undefined"
          ? Math.max(380, window.innerHeight - 190)
          : 620
        : effectiveHeightPx;

      return (
        <>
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
            isFloating={Boolean(host.floatingItemIds?.has(`webclip:${props.block.id}`))}
            onFloat={
              host.onPinFloatingItem
                ? () =>
                    host.onPinFloatingItem?.({
                      id: `webclip:${props.block.id}`,
                      kind: "webclip",
                      title: displayTitle,
                      url: storedUrl,
                      domainLabel,
                      contentMarkdown: storedContent || summary,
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
            className="orx-web-clip"
            assistant={{
              summary: storedContent
                ? storedContent.replace(/[#>*_`]/g, "").replace(/\s+/g, " ").trim().slice(0, 110)
                : `${domainLabel} · ${displayTitle}`,
              placeholder: "针对此灵感卡快速提问… (Enter)",
              quickActions: [
                {
                  id: "preview",
                  label: "快速预览",
                  onRun: () => switchTab("preview", true),
                },
                {
                  id: "ask",
                  label: "问 OpenResearch",
                  onRun: () => switchTab("ask", true),
                },
              ],
              onSubmitPrompt: editable
                ? async (prompt) => {
                    const ensured = await ensureClipSession();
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
                  aria-label="编辑卡片标题"
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onBlur={() => {
                    setRenamingTitle(false);
                    if (editable && titleDraft.trim()) {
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
                      setTitleDraft(storedTitle);
                      setRenamingTitle(false);
                    }
                  }}
                  className="orx-ghost-input orx-capsule-title-btn min-w-0 flex-1 border-b border-border text-text select-text"
                />
              ) : (
                <button
                  type="button"
                  data-web-clip-source={sourceKind}
                  onClick={() => {
                    if (!fullscreen) setCardCollapsed(!collapsed);
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    if (editable) setRenamingTitle(true);
                  }}
                  title="单击展开/收起 · 双击重命名标题"
                  className="orx-capsule-title-btn flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 overflow-hidden text-start text-text"
                >
                  <span className="min-w-0 truncate">{displayTitle}</span>
                  <span className="inline-flex shrink-0 items-center gap-1 rounded bg-surface/85 px-1.5 py-0.5 text-[10px] font-normal text-muted">
                    {sourceKind === "local-file" ? <FileText size={10} /> : <Globe size={10} />}
                    <span>{domainLabel}</span>
                  </span>
                  {hasNotes && (
                    <span title="已沉淀个人笔记" className="inline-flex shrink-0 text-muted">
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
                  active={!collapsed && activeTab === "ask"}
                  title="问 OpenResearch"
                  ariaLabel="问 OpenResearch"
                  onClick={(e) => {
                    e.stopPropagation();
                    switchTab("ask", true);
                  }}
                >
                  <MessagesSquare size={12} />
                </CapsuleIconButton>
                {storedUrl && (
                  <a
                    href={storedUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="在新标签页打开原链接"
                    aria-label="打开原链接"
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
                    title="移除卡片"
                    ariaLabel="移除卡片"
                  >
                    <Trash2 size={12} />
                  </CapsuleIconButton>
                )}
              </>
            }
          >
            {/* Unified Sub-Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 pt-1">
              <NotesSegmentedTabs<WebClipTab>
                size="xs"
                value={activeTab}
                onChange={(next) => switchTab(next, false)}
                items={[
                  {
                    id: "preview",
                    icon: <Eye size={11} />,
                    label: `快速预览${images.length > 0 ? ` (${images.length})` : ""}`,
                  },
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

              <div className="flex items-center gap-1">
                {activeTab === "preview" && editable && (
                  <>
                    <CapsuleIconButton
                      active={editingContent}
                      onClick={() => {
                        setContentDraft(storedContent);
                        setEditingContent((v) => !v);
                      }}
                      title="手工补充或编辑抓取正文"
                      ariaLabel="编辑正文快照"
                    >
                      <Pencil size={11} />
                    </CapsuleIconButton>
                    <CapsuleIconButton
                      disabled={fetchingClip}
                      onClick={() =>
                        void resolveClipFromServer({
                          input: storedRawInput || storedUrl,
                          wechatToken: storedWechatToken || undefined,
                          refresh: true,
                        })
                      }
                      title="重新抓取网页快照"
                      ariaLabel="刷新快照"
                    >
                      <RefreshCw size={11} className={fetchingClip ? "animate-spin" : ""} />
                    </CapsuleIconButton>
                  </>
                )}
                {activeTab === "notes" && editable && (
                  <>
                    <CapsuleIconButton
                      onClick={() => setEditingNote((v) => !v)}
                      title={editingNote ? "预览笔记" : "编辑笔记"}
                      ariaLabel={editingNote ? "预览笔记" : "编辑笔记"}
                    >
                      {editingNote ? <Eye size={12} /> : <Pencil size={11} />}
                    </CapsuleIconButton>
                    {hasNotes && (
                      <CapsuleIconButton
                        onClick={() => void promoteNotesToBlocks()}
                        title="将卡片内笔记转为下方正文块"
                        ariaLabel="展开为正文块"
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
                      title="在主工作区打开完整对话"
                      ariaLabel="主栏打开"
                    >
                      <ExternalLink size={11.5} />
                    </CapsuleIconButton>
                  </>
                )}
              </div>
            </div>

            {/* TAB 1: Quick Preview */}
            {activeTab === "preview" && (
              <div
                ref={previewBoxRef}
                onMouseUp={() => {
                  const sel = window.getSelection();
                  const txt = sel?.toString().trim() ?? "";
                  if (!txt || txt.length < 3 || !previewBoxRef.current || !sel || sel.rangeCount === 0) {
                    setReaderSelection(null);
                    return;
                  }
                  const range = sel.getRangeAt(0);
                  if (!previewBoxRef.current.contains(range.commonAncestorContainer)) {
                    setReaderSelection(null);
                    return;
                  }
                  const rect = range.getBoundingClientRect();
                  setReaderSelection({ text: txt, x: rect.left + rect.width / 2, y: rect.top - 36 });
                }}
                style={{ maxHeight: `${contentHeightPx}px` }}
                className="overflow-y-auto rounded-lg border border-border-variant/65 bg-surface/15 p-3 text-xs [scrollbar-width:thin]"
              >
                {fetchingClip && !storedContent && (
                  <div className="flex items-center justify-center gap-2 py-6 text-muted">
                    <Loader2 size={14} className="animate-spin" />
                    <span>正在解析标题、配图与正文快照…</span>
                  </div>
                )}

                {fetchError && (
                  <div className="mb-2 rounded border border-border-variant bg-surface/50 px-2.5 py-1.5 text-[11px] text-subtext">
                    提示：{fetchError}（可点击右上角铅笔图标直接粘贴补充正文）
                  </div>
                )}

                {images.length > 0 && currentImg && (
                  <div className="mb-3 rounded-md border border-border-variant/70 bg-surface/25 p-2">
                    <div className="relative flex items-center justify-center overflow-hidden rounded bg-background">
                      <img
                        src={currentImg}
                        alt={displayTitle}
                        referrerPolicy="no-referrer"
                        onClick={() => setZoomImgSrc(currentImg)}
                        className="max-h-64 w-auto max-w-full cursor-zoom-in object-contain"
                      />
                      {images.length > 1 && (
                        <>
                          <button
                            type="button"
                            aria-label="上一张图"
                            onClick={() => setActiveImgIdx((i) => (i - 1 + images.length) % images.length)}
                            className="absolute start-1.5 top-1/2 flex h-6 w-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-black/65 text-white hover:bg-black/80"
                          >
                            <ChevronLeft size={13} />
                          </button>
                          <button
                            type="button"
                            aria-label="下一张图"
                            onClick={() => setActiveImgIdx((i) => (i + 1) % images.length)}
                            className="absolute end-1.5 top-1/2 flex h-6 w-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-black/65 text-white hover:bg-black/80"
                          >
                            <ChevronRight size={13} />
                          </button>
                        </>
                      )}
                      <div className="absolute end-1.5 bottom-1.5 flex items-center gap-1">
                        <span className="rounded bg-black/65 px-1.5 py-0.5 font-mono text-[10px] text-white">
                          {activeImgIdx + 1} / {images.length}
                        </span>
                        <button
                          type="button"
                          title="收藏此配图到「素材库」笔记"
                          aria-label="收藏配图到素材库"
                          onClick={() => {
                            void collectMediaAssetToNotes({
                              kind: "image",
                              src: currentImg,
                              name: `${displayTitle.slice(0, 24)}_${activeImgIdx + 1}.jpg`,
                              caption: `${displayTitle} (${domainLabel})`,
                              sourceLabel: domainLabel,
                            }).then(({ duplicate }) =>
                              showAlert(
                                duplicate ? "素材库中已存在此图" : "已收藏配图到「素材库」笔记",
                                "success",
                              ),
                            );
                          }}
                          className="flex h-5 w-5 cursor-pointer items-center justify-center rounded bg-black/65 text-white hover:bg-black/85"
                        >
                          <ImagePlus size={11} />
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {isPdfFile && (!collapsed || fullscreen) && (
                  <iframe
                    title={displayTitle}
                    src={storedUrl}
                    className="mb-2.5 h-80 w-full rounded border border-border-variant bg-surface"
                  />
                )}

                {editingContent && editable ? (
                  <div className="flex flex-col gap-1.5" onKeyDown={(e) => e.stopPropagation()}>
                    <textarea
                      rows={7}
                      spellCheck={false}
                      value={contentDraft}
                      onChange={(e) => setContentDraft(e.target.value)}
                      placeholder="在此粘贴或修订正文快照（支持 Markdown 与 LaTeX 公式）…"
                      className="w-full resize-y rounded border border-border-variant bg-surface/40 p-2 font-mono text-xs leading-relaxed text-text outline-none focus:border-border"
                    />
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEditingContent(false)}
                        className="cursor-pointer rounded px-2 py-1 text-[11px] text-subtext hover:bg-surface"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          props.editor.updateBlock(props.block, {
                            props: { contentCache: contentDraft.trim() },
                          });
                          setEditingContent(false);
                        }}
                        className="cursor-pointer rounded bg-text px-2.5 py-1 text-[11px] font-medium text-background"
                      >
                        保存快照
                      </button>
                    </div>
                  </div>
                ) : storedContent.trim() ? (
                  <div className="orx-chat-embed-md select-text text-[13px] leading-relaxed text-text">
                    <Md text={storedContent} />
                  </div>
                ) : (
                  !fetchingClip && (
                    <div className="flex items-center justify-between gap-2 rounded border border-dashed border-border-variant px-3 py-3 text-muted">
                      <span>该页面未公开正文摘要（如小红书登录态限制），可点右侧补充原文或直接向 OpenResearch 提问。</span>
                      {editable && (
                        <button
                          type="button"
                          onClick={() => setEditingContent(true)}
                          className="shrink-0 cursor-pointer rounded border border-border bg-surface px-2 py-1 text-[11px] text-text hover:bg-panel"
                        >
                          粘贴正文
                        </button>
                      )}
                    </div>
                  )
                )}

                {readerSelection && (
                  <div
                    style={{
                      left: readerSelection.x,
                      top: Math.max(10, readerSelection.y),
                      transform: "translateX(-50%)",
                    }}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                    }}
                    className="fixed z-50 flex items-center gap-0.5 rounded-lg border border-border bg-background p-1 shadow-lg"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        distillIntoCard("原文摘录", `> ${readerSelection.text}`);
                        setReaderSelection(null);
                        window.getSelection()?.removeAllRanges();
                      }}
                      className="inline-flex h-6 cursor-pointer items-center gap-1 rounded px-2 text-[11px] font-medium text-text hover:bg-surface"
                    >
                      <ArrowDownToLine size={11} />
                      <span>沉淀</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setQuotedExcerpt(readerSelection.text);
                        setReaderSelection(null);
                        window.getSelection()?.removeAllRanges();
                        switchTab("ask", false);
                      }}
                      className="inline-flex h-6 cursor-pointer items-center gap-1 rounded px-2 text-[11px] text-subtext hover:bg-surface hover:text-text"
                    >
                      <MessagesSquare size={11} />
                      <span>追问 OpenResearch</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* TAB 2: Personal Notes */}
            {activeTab === "notes" && (
              <div
                className="rounded-lg border border-border-variant/65 bg-surface/15 p-3 text-xs"
                onKeyDown={(e) => e.stopPropagation()}
              >
                {editingNote && editable ? (
                  <textarea
                    autoFocus
                    spellCheck={false}
                    rows={6}
                    value={noteDraft}
                    onKeyDown={(e) => {
                      handleMarkdownTextareaShortcut(e, noteDraft, commitUserNote);
                    }}
                    onChange={(e) => commitUserNote(e.target.value)}
                    placeholder="记录你对这篇小红书 / 网页的核心摘录、灵感或待验证实验（支持 Markdown 与 $...$ 公式）…"
                    className="orx-ghost-input min-h-28 w-full resize-y font-sans text-[13px] leading-relaxed text-text placeholder:text-muted/70"
                  />
                ) : hasNotes ? (
                  <div
                    onDoubleClick={() => {
                      if (editable) setEditingNote(true);
                    }}
                    className="orx-chat-embed-md select-text text-[13px] leading-relaxed text-text"
                  >
                    <Md text={noteDraft} />
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setEditingNote(true)}
                    className="w-full cursor-text py-6 text-center text-xs text-muted hover:text-subtext"
                  >
                    点击记录对此灵感卡的批注，或切到「问 OpenResearch」一键沉淀结论…
                  </button>
                )}
              </div>
            )}

            {/* TAB 3: Unified Embedded OpenResearch Chat Pane */}
            {activeTab === "ask" && (
              <div className="flex min-w-0 flex-col gap-3 lg:flex-row">
                <div className="flex min-w-0 flex-1 flex-col">
                  <EmbeddedChatPane
                    sessionId={chatSessionId}
                    projectId={effectiveProjectId}
                    heightPx={Math.max(190, contentHeightPx - 96)}
                    editable={editable}
                    composerRef={composerRef}
                    onEnsureSession={ensureClipSession}
                    quickPrompts={QUICK_CLIP_PROMPTS}
                    emptyHint="基于此灵感卡的标题、正文快照与你的批注，直接向本地 OpenResearch 提问"
                    quotedExcerpt={quotedExcerpt}
                    onClearQuotedExcerpt={() => setQuotedExcerpt(null)}
                    composerPlaceholder="询问这篇小红书/网页里的技巧、代码或实验思路… (Enter 发送)"
                    contextBadge={`已挂载${domainLabel}快照上下文`}
                    distillLabel="沉淀到卡片笔记"
                    onExtractMarkdown={(md) => distillIntoCard("OpenResearch 分析沉淀", md)}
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
                        heightPx={Math.max(200, contentHeightPx - 100)}
                        editable={editable}
                        creatingBranch={false}
                        onSelectSide={(sid) => setSelectedSideId(sid === chatSessionId ? null : sid)}
                        onCreateBranch={handleStartSideBranch}
                        onClose={() => setSideMapOpen(false)}
                        onOpenSession={(sid) => handleOpenSessionInMain(sid)}
                      />
                    </Suspense>
                  </div>
                )}
              </div>
            )}
          </FolioCapsule>

          {zoomImgSrc && (
            <ImageModal
              src={zoomImgSrc}
              alt={displayTitle}
              name={displayTitle}
              onClose={() => setZoomImgSrc(null)}
            />
          )}
        </>
      );
    },
    toExternalHTML: (props) => {
      const label = props.block.props.title || props.block.props.url || "Web Clip";
      return (
        <section data-web-clip={props.block.props.url}>
          <p>{props.block.props.url ? <a href={props.block.props.url}>{label}</a> : label}</p>
          {props.block.props.userNote && <p>{props.block.props.userNote}</p>}
        </section>
      );
    },
  },
);
