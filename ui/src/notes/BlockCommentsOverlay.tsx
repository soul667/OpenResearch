import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { CheckCircle2, MessageSquare, Send, Trash2, X } from "lucide-react";
import type { NoteReviewComment } from "./notesStore";

const COMMENT_AUTHOR_STORAGE_KEY = "orx_notes_comment_author_v1";

export interface ActiveBlockCommentTarget {
  blockId: string;
  preview: string;
}

interface IndicatorPosition {
  blockId: string;
  top: number;
  openCount: number;
  totalCount: number;
  preview: string;
}

function loadDefaultAuthor(): string {
  try {
    const saved = localStorage.getItem(COMMENT_AUTHOR_STORAGE_KEY)?.trim();
    return saved || "我";
  } catch {
    return "我";
  }
}

function formatShortTime(ts: number): string {
  try {
    const d = new Date(ts);
    const now = new Date();
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    if (sameDay) return `${hh}:${mm}`;
    return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
  } catch {
    return "";
  }
}

/**
 * Notion-style Block Comments Layer:
 * 1. Renders quiet right-edge comment count pills next to any block with attached comments.
 * 2. Opens an anchored floating comment popover when clicking `⋮⋮ -> 评论`, `Ctrl+Shift+Alt+X`, or a pill.
 */
export function BlockCommentsOverlay({
  editorContainerRef,
  comments,
  activeTarget,
  onOpenTarget,
  onCloseTarget,
  onPatchComments,
  onJumpToBlock,
}: {
  editorContainerRef: RefObject<HTMLDivElement | null>;
  comments: readonly NoteReviewComment[];
  activeTarget: ActiveBlockCommentTarget | null;
  onOpenTarget: (target: ActiveBlockCommentTarget) => void;
  onCloseTarget: () => void;
  onPatchComments: (next: NoteReviewComment[]) => void;
  onJumpToBlock: (blockId: string) => void;
}) {
  const [author, setAuthor] = useState<string>(() => loadDefaultAuthor());
  const [draft, setDraft] = useState("");
  const [showResolved, setShowResolved] = useState(false);
  const [indicators, setIndicators] = useState<IndicatorPosition[]>([]);
  const [popoverCoords, setPopoverCoords] = useState<{ top: number; left: number } | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const groupedByBlock = useMemo(() => {
    const map = new Map<string, NoteReviewComment[]>();
    for (const c of comments) {
      if (!c.blockId) continue;
      const list = map.get(c.blockId);
      if (list) list.push(c);
      else map.set(c.blockId, [c]);
    }
    return map;
  }, [comments]);

  const recomputePositions = useCallback(() => {
    const container = editorContainerRef.current;
    if (!container) return;
    const containerRect = container.getBoundingClientRect();

    const nextIndicators: IndicatorPosition[] = [];
    for (const [blockId, list] of groupedByBlock.entries()) {
      const el = container.querySelector<HTMLElement>(`[data-id="${CSS.escape(blockId)}"]`);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (rect.height <= 0 && rect.width <= 0) continue;
      const openCount = list.filter((c) => !c.resolved).length;
      const latestPreview =
        list.find((c) => c.blockPreview)?.blockPreview ||
        (el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 60) ||
        "区块";
      nextIndicators.push({
        blockId,
        top: Math.max(0, rect.top - containerRect.top + 3),
        openCount,
        totalCount: list.length,
        preview: latestPreview,
      });
    }
    setIndicators(nextIndicators);

    if (activeTarget) {
      const el = container.querySelector<HTMLElement>(
        `[data-id="${CSS.escape(activeTarget.blockId)}"]`,
      );
      const popW = 320;
      const popH = 300;
      if (el) {
        const rect = el.getBoundingClientRect();
        const preferRight = rect.right + 14 + popW <= window.innerWidth - 12;
        const left = preferRight
          ? rect.right + 14
          : Math.max(12, Math.min(rect.right - popW, window.innerWidth - popW - 12));
        const rawTop = preferRight ? rect.top - 4 : rect.bottom + 8;
        const top = Math.max(12, Math.min(rawTop, window.innerHeight - popH - 12));
        setPopoverCoords({ top, left });
      } else {
        setPopoverCoords({
          top: Math.max(64, Math.round(window.innerHeight * 0.2)),
          left: Math.max(16, window.innerWidth - popW - 28),
        });
      }
    } else {
      setPopoverCoords(null);
    }
  }, [activeTarget, editorContainerRef, groupedByBlock]);

  useEffect(() => {
    let rafId = 0;
    const schedule = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        recomputePositions();
      });
    };
    recomputePositions();
    const container = editorContainerRef.current;
    const resizeObs = container && typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
    if (container && resizeObs) resizeObs.observe(container);
    const mutObs =
      container && typeof MutationObserver !== "undefined"
        ? new MutationObserver(schedule)
        : null;
    if (container && mutObs) {
      mutObs.observe(container, { childList: true, subtree: true });
    }
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      resizeObs?.disconnect();
      mutObs?.disconnect();
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
    };
  }, [editorContainerRef, recomputePositions]);

  useEffect(() => {
    if (!activeTarget) return;
    setDraft("");
    window.requestAnimationFrame(() => inputRef.current?.focus());
  }, [activeTarget?.blockId]);

  useEffect(() => {
    if (!activeTarget) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (popoverRef.current?.contains(target)) return;
      if (target?.closest?.(".orx-block-comment-pill")) return;
      onCloseTarget();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onCloseTarget();
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [activeTarget, onCloseTarget]);

  const activeComments = useMemo(() => {
    if (!activeTarget) return [];
    return groupedByBlock.get(activeTarget.blockId) ?? [];
  }, [activeTarget, groupedByBlock]);

  const openActiveComments = useMemo(
    () => activeComments.filter((c) => !c.resolved),
    [activeComments],
  );
  const resolvedActiveComments = useMemo(
    () => activeComments.filter((c) => c.resolved),
    [activeComments],
  );
  const visibleComments = showResolved ? activeComments : openActiveComments;

  const handleSubmit = () => {
    if (!activeTarget) return;
    const text = draft.trim();
    if (!text) return;
    const cleanAuthor = author.trim() || "我";
    try {
      localStorage.setItem(COMMENT_AUTHOR_STORAGE_KEY, cleanAuthor);
    } catch {
      /* ignore */
    }
    const nextComment: NoteReviewComment = {
      id: `cmt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      author: cleanAuthor,
      text,
      createdAt: Date.now(),
      resolved: false,
      blockId: activeTarget.blockId,
      blockPreview: activeTarget.preview,
    };
    onPatchComments([...comments, nextComment]);
    setDraft("");
  };

  return (
    <>
      {/* Subtle Right-Margin Comment Indicators on Commented Blocks */}
      {indicators.map((ind) => {
        const isActive = activeTarget?.blockId === ind.blockId;
        const allResolved = ind.openCount === 0;
        return (
          <button
            key={ind.blockId}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenTarget({ blockId: ind.blockId, preview: ind.preview });
            }}
            title={
              allResolved
                ? `查看已解决的区块评论 (${ind.totalCount})`
                : `查看/回复区块评论 (${ind.openCount} 条未解决)`
            }
            style={{ top: ind.top }}
            className={`orx-block-comment-pill absolute -right-1 z-20 inline-flex h-5 translate-x-full cursor-pointer items-center gap-1 rounded-full border px-1.5 font-mono text-[10px] transition-all ${
              isActive
                ? "border-border bg-text text-background shadow-sm"
                : allResolved
                  ? "border-border-variant/60 bg-base/75 text-muted opacity-55 hover:opacity-100"
                  : "border-border-variant bg-base/90 text-subtext shadow-xs hover:border-border hover:text-text"
            }`}
          >
            <MessageSquare size={10} />
            <span>{allResolved ? ind.totalCount : ind.openCount}</span>
          </button>
        );
      })}

      {/* Anchored Notion-style Floating Block Comment Popover */}
      {activeTarget && popoverCoords && (
        <div
          ref={popoverRef}
          style={{ top: popoverCoords.top, left: popoverCoords.left }}
          className="fixed z-90 flex w-80 max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-xl border border-border bg-base text-text shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2 border-b border-border-variant/80 px-3 py-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <MessageSquare size={13} className="shrink-0 text-subtext" />
              <span className="text-[12px] font-medium text-text">区块评论</span>
              {openActiveComments.length > 0 && (
                <span className="rounded-full bg-surface px-1.5 py-0.5 font-mono text-[10px] text-subtext">
                  {openActiveComments.length}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              {resolvedActiveComments.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowResolved((v) => !v)}
                  className="cursor-pointer rounded px-1.5 py-0.5 text-[10.5px] text-muted hover:bg-surface hover:text-text"
                >
                  {showResolved ? "隐藏已解决" : `已解决 (${resolvedActiveComments.length})`}
                </button>
              )}
              <button
                type="button"
                onClick={onCloseTarget}
                title="关闭 (Esc)"
                className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-surface hover:text-text"
              >
                <X size={13} />
              </button>
            </div>
          </div>

          {/* Quoted Block Preview */}
          <button
            type="button"
            onClick={() => onJumpToBlock(activeTarget.blockId)}
            title="点击高亮定位该区块"
            className="mx-3 mt-2.5 flex cursor-pointer items-center gap-1.5 border-l-2 border-border-strong pl-2 text-left text-[11px] text-subtext hover:text-text"
          >
            <span className="truncate">{activeTarget.preview || "当前区块"}</span>
          </button>

          {/* Existing Comment Thread */}
          <div className="max-h-56 overflow-y-auto px-3 py-2">
            {visibleComments.length === 0 ? (
              <div className="py-2 text-[11.5px] text-muted">
                {resolvedActiveComments.length > 0
                  ? "该区块评论已全部解决，可添加新评论或展开历史。"
                  : "暂无评论，在下方输入批注按 Enter 发布。"}
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {visibleComments.map((c) => (
                  <div
                    key={c.id}
                    className={`rounded-lg border px-2.5 py-2 ${
                      c.resolved
                        ? "border-border-variant/60 bg-surface/25 opacity-60"
                        : "border-border-variant/80 bg-surface/45"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5 text-[11px]">
                        <span className="truncate font-semibold text-text">{c.author}</span>
                        <span className="shrink-0 text-[10px] text-muted">
                          {formatShortTime(c.createdAt)}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() =>
                            onPatchComments(
                              comments.map((x) =>
                                x.id === c.id ? { ...x, resolved: !x.resolved } : x,
                              ),
                            )
                          }
                          title={c.resolved ? "重新打开" : "标记已解决"}
                          className="inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded text-muted hover:bg-panel hover:text-text"
                        >
                          <CheckCircle2 size={12} />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onPatchComments(comments.filter((x) => x.id !== c.id))
                          }
                          title="删除评论"
                          className="inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded text-muted hover:bg-panel hover:text-ink-red"
                        >
                          <Trash2 size={11.5} />
                        </button>
                      </div>
                    </div>
                    <div className="mt-1 whitespace-pre-wrap text-[12px] leading-relaxed text-text">
                      {c.text}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Inline Composer */}
          <div className="border-t border-border-variant/80 bg-surface/30 px-3 py-2">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <input
                type="text"
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
                placeholder="署名"
                className="orx-ghost-input w-24 text-[11px] font-medium text-subtext focus:text-text"
              />
              <span className="text-[10px] text-muted">Enter 发送 · ⇧Enter 换行</span>
            </div>
            <div className="flex items-end gap-1.5 rounded-lg border border-border-variant bg-base px-2 py-1.5 focus-within:border-border">
              <textarea
                ref={inputRef}
                rows={2}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    handleSubmit();
                  }
                }}
                placeholder="添加针对此区块的评论或审阅意见…"
                className="orx-ghost-input min-h-[34px] flex-1 resize-none text-[12px] leading-relaxed text-text placeholder:text-muted"
              />
              <button
                type="button"
                disabled={!draft.trim()}
                onClick={handleSubmit}
                title="发送评论"
                className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md bg-text text-background transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-35"
              >
                <Send size={12} />
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
