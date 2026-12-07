import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  ExternalLink,
  FolderSymlink,
  Globe,
  GripHorizontal,
  Maximize2,
  Minus,
  PictureInPicture2,
  X,
} from "lucide-react";
import { Md } from "../components/Md";
import { EmbeddedChatPane } from "./NotesChatEmbed";
import type { FloatingDockItem } from "./NotesContext";
import { SandboxedWidgetFrame } from "./NotesWidgetBlock";
import { extractPaperAcademicDigest, fetchPaperOverviewCached } from "./PaperCitationSystem";
import { useNoteComponents } from "./widgetStore";

const STANDALONE_PROPS_PREFIX = "orx-floating-widget-props:";

function parseJsonSafe(raw: string, fallback: Record<string, unknown>): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return { ...fallback, ...(parsed as Record<string, unknown>) };
    }
  } catch {
    // ignore
  }
  return { ...fallback };
}

/**
 * 「悬浮组件窗 · NotesFloatingDock」
 * Draggable, resizable, minimizable, multi-tab Picture-in-Picture Floating Window
 * that stays pinned above the Notes workspace across scrolling AND across switching notes!
 */
export function NotesFloatingDock({
  items,
  activeId,
  onSelectId,
  onCloseItem,
  onCloseAll,
  onJumpToSourceNote,
  onOpenSessionInMain,
}: {
  items: readonly FloatingDockItem[];
  activeId: string | null;
  onSelectId: (id: string) => void;
  onCloseItem: (id: string) => void;
  onCloseAll: () => void;
  onJumpToSourceNote?: (noteId: string, blockId?: string) => void;
  onOpenSessionInMain?: (sessionId: string, projectId?: string) => void;
}) {
  const { components } = useNoteComponents();
  const [minimized, setMinimized] = useState(false);
  const [expandedLarge, setExpandedLarge] = useState(false);
  const [pos, setPos] = useState<{ right: number; bottom: number }>({ right: 20, bottom: 20 });
  const [size, setSize] = useState<{ width: number; height: number }>({ width: 420, height: 340 });
  const [localPropsById, setLocalPropsById] = useState<Record<string, Record<string, unknown>>>({});
  const [paperMdCache, setPaperMdCache] = useState<Record<string, string>>({});
  const boxRef = useRef<HTMLDivElement>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
    };
  }, []);

  const activeItem = useMemo(
    () => items.find((i) => i.id === activeId) ?? items[items.length - 1] ?? null,
    [activeId, items],
  );

  // Fetch paper overview lazily when a paper is active in the floating dock
  useEffect(() => {
    if (!activeItem || activeItem.kind !== "paper" || !activeItem.paperId) return;
    if (paperMdCache[activeItem.paperId] !== undefined) return;
    let cancelled = false;
    void fetchPaperOverviewCached(activeItem.paperId)
      .then((res) => {
        if (!cancelled) {
          setPaperMdCache((prev) => ({ ...prev, [activeItem.paperId]: res.markdown || "" }));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPaperMdCache((prev) => ({ ...prev, [activeItem.paperId]: "" }));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeItem, paperMdCache]);

  const startDragMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if ((e.target as HTMLElement | null)?.closest("button")) return;
      e.preventDefault();
      dragCleanupRef.current?.();
      const startX = e.clientX;
      const startY = e.clientY;
      const startRight = pos.right;
      const startBottom = pos.bottom;

      const onMove = (ev: PointerEvent) => {
        const nextRight = Math.max(
          8,
          Math.min(window.innerWidth - 220, startRight - (ev.clientX - startX)),
        );
        const nextBottom = Math.max(
          8,
          Math.min(window.innerHeight - 80, startBottom - (ev.clientY - startY)),
        );
        setPos({ right: Math.round(nextRight), bottom: Math.round(nextBottom) });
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
    },
    [pos.bottom, pos.right],
  );

  const startResizeCorner = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      dragCleanupRef.current?.();
      const startX = e.clientX;
      const startY = e.clientY;
      const startW = size.width;
      const startH = size.height;

      const onMove = (ev: PointerEvent) => {
        const nextW = Math.max(300, Math.min(820, startW - (ev.clientX - startX)));
        const nextH = Math.max(220, Math.min(720, startH - (ev.clientY - startY)));
        setSize({ width: Math.round(nextW), height: Math.round(nextH) });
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
    },
    [size.height, size.width],
  );

  if (items.length === 0 || !activeItem) return null;

  if (minimized) {
    return (
      <div
        role="region"
        aria-label="已最小化悬浮组件"
        style={{ right: `${pos.right}px`, bottom: `${pos.bottom}px` }}
        className="fixed z-40 flex items-center gap-1.5 rounded-full border border-border bg-background/95 py-1.5 pe-2 ps-3 text-xs text-text shadow-xl backdrop-blur-xs"
      >
        <PictureInPicture2 size={13} className="text-subtext" />
        <button
          type="button"
          onClick={() => setMinimized(false)}
          className="max-w-44 cursor-pointer truncate font-medium hover:underline"
        >
          {activeItem.title}
        </button>
        {items.length > 1 && (
          <span className="rounded-full bg-surface px-1.5 py-0.2 font-mono text-[10px] text-subtext">
            {items.length}
          </span>
        )}
        <button
          type="button"
          onClick={() => setMinimized(false)}
          title="展开悬浮组件窗"
          aria-label="展开悬浮组件窗"
          className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-subtext hover:bg-surface hover:text-text"
        >
          <Maximize2 size={11} />
        </button>
        <button
          type="button"
          onClick={onCloseAll}
          title="关闭全部悬浮组件"
          aria-label="关闭悬浮组件窗"
          className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-muted hover:bg-surface hover:text-text"
        >
          <X size={11} />
        </button>
      </div>
    );
  }

  const renderW = expandedLarge ? Math.min(720, window.innerWidth - 48) : size.width;
  const renderH = expandedLarge ? Math.min(620, window.innerHeight - 96) : size.height;

  return (
    <div
      ref={boxRef}
      role="dialog"
      aria-label="悬浮组件窗"
      style={{
        right: `${pos.right}px`,
        bottom: `${pos.bottom}px`,
        width: `${renderW}px`,
      }}
      className="fixed z-40 flex flex-col overflow-hidden rounded-xl border border-border bg-background/98 text-text shadow-2xl backdrop-blur-xs"
    >
      {/* Top-Left Resize Corner Grip */}
      {!expandedLarge && (
        <div
          onPointerDown={startResizeCorner}
          title="拖拽左上角调节悬浮窗大小"
          aria-label="拖拽调节悬浮窗大小"
          className="absolute start-0 top-0 z-30 h-3.5 w-3.5 cursor-nwse-resize"
        />
      )}

      {/* Draggable Title & Multi-Item Tab Strip */}
      <div
        onPointerDown={startDragMove}
        className="flex shrink-0 cursor-grab items-center justify-between gap-1.5 border-b border-border-variant bg-surface/65 px-2.5 py-1.5 select-none active:cursor-grabbing"
      >
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          <GripHorizontal size={12} className="shrink-0 text-muted" />
          {items.length === 1 ? (
            <span className="truncate text-xs font-semibold text-text">{activeItem.title}</span>
          ) : (
            items.map((it) => {
              const isAct = it.id === activeItem.id;
              return (
                <div
                  key={it.id}
                  className={`inline-flex max-w-36 shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] ${
                    isAct
                      ? "border-border bg-background font-medium text-text shadow-2xs"
                      : "border-transparent text-subtext hover:bg-background/60 hover:text-text"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectId(it.id)}
                    className="max-w-28 cursor-pointer truncate"
                  >
                    {it.title}
                  </button>
                  <button
                    type="button"
                    onClick={() => onCloseItem(it.id)}
                    className="text-muted hover:text-text"
                    aria-label={`关闭 ${it.title}`}
                  >
                    <X size={10} />
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {activeItem.sourceNoteId && onJumpToSourceNote && (
            <button
              type="button"
              onClick={() => onJumpToSourceNote(activeItem.sourceNoteId!, activeItem.sourceBlockId)}
              title="定位回原笔记块"
              aria-label="定位原笔记"
              className="flex h-5.5 w-5.5 cursor-pointer items-center justify-center rounded text-subtext hover:bg-background hover:text-text"
            >
              <FolderSymlink size={11.5} />
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpandedLarge((v) => !v)}
            title={expandedLarge ? "恢复紧凑尺寸" : "放大悬浮窗"}
            aria-label="切换悬浮窗大小"
            className="flex h-5.5 w-5.5 cursor-pointer items-center justify-center rounded text-subtext hover:bg-background hover:text-text"
          >
            <Maximize2 size={11} />
          </button>
          <button
            type="button"
            onClick={() => setMinimized(true)}
            title="最小化为角落胶囊"
            aria-label="最小化悬浮窗"
            className="flex h-5.5 w-5.5 cursor-pointer items-center justify-center rounded text-subtext hover:bg-background hover:text-text"
          >
            <Minus size={12} />
          </button>
          <button
            type="button"
            onClick={() => onCloseItem(activeItem.id)}
            title="关闭此悬浮组件"
            aria-label="关闭悬浮组件"
            className="flex h-5.5 w-5.5 cursor-pointer items-center justify-center rounded text-muted hover:bg-background hover:text-text"
          >
            <X size={12} />
          </button>
        </div>
      </div>

      {/* Active Floating Component Body */}
      <div
        style={{ maxHeight: `${renderH}px` }}
        className="min-h-0 flex-1 overflow-y-auto p-2.5"
      >
        {activeItem.kind === "widget" &&
          (() => {
            const entry = components.find((c) => c.manifest.id === activeItem.componentId);
            if (!entry) {
              return (
                <div className="py-6 text-center text-xs text-muted">
                  未找到组件 `{activeItem.componentId}`
                </div>
              );
            }
            const storageKey = `${STANDALONE_PROPS_PREFIX}${activeItem.id}`;
            const baseProps = parseJsonSafe(
              activeItem.propsJson,
              entry.manifest.defaultProps ?? {},
            );
            let storedStandalone: Record<string, unknown> = {};
            if (!activeItem.onPatchProps) {
              try {
                const raw = localStorage.getItem(storageKey);
                if (raw) storedStandalone = JSON.parse(raw);
              } catch {
                // ignore
              }
            }
            const mergedProps = {
              ...baseProps,
              ...storedStandalone,
              ...(localPropsById[activeItem.id] ?? {}),
            };
            return (
              <SandboxedWidgetFrame
                entry={entry}
                propsObj={mergedProps}
                editable
                onPatchProps={(patch) => {
                  const next = { ...mergedProps, ...patch };
                  setLocalPropsById((prev) => ({ ...prev, [activeItem.id]: next }));
                  if (activeItem.onPatchProps) {
                    activeItem.onPatchProps(patch);
                  } else {
                    try {
                      localStorage.setItem(storageKey, JSON.stringify(next));
                    } catch {
                      // ignore
                    }
                  }
                }}
              />
            );
          })()}

        {activeItem.kind === "chat" && (
          <div className="flex flex-col">
            <EmbeddedChatPane
              key={activeItem.sessionId}
              sessionId={activeItem.sessionId}
              projectId={activeItem.projectId}
              heightPx={Math.max(200, renderH - 56)}
              editable
              onExtractMarkdown={() => {}}
              onOpenInMainPane={() =>
                onOpenSessionInMain?.(activeItem.sessionId, activeItem.projectId)
              }
            />
          </div>
        )}

        {activeItem.kind === "paper" &&
          (() => {
            const md = paperMdCache[activeItem.paperId] ?? "";
            const digest = extractPaperAcademicDigest(md, activeItem.title);
            return (
              <div className="flex flex-col gap-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] text-subtext">
                    <BookOpen size={12} />
                    <span>{activeItem.paperId || "Paper"}</span>
                  </span>
                  {activeItem.url && (
                    <a
                      href={activeItem.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: "inherit", textDecoration: "none" }}
                      className="inline-flex items-center gap-1 text-[11px] text-subtext hover:text-text"
                    >
                      <span>打开原页</span>
                      <ExternalLink size={11} />
                    </a>
                  )}
                </div>
                <div className="rounded-lg border border-border-variant bg-surface/50 p-2 leading-relaxed">
                  <span className="font-semibold text-subtext">摘要：</span>
                  {digest.summary}
                </div>
                {(
                  [
                    ["任务", digest.task],
                    ["问题", digest.problem],
                    ["方法", digest.method],
                    ["结果", digest.results],
                  ] as const
                ).map(([k, v]) => (
                  <div
                    key={k}
                    className="rounded-md border border-border-variant bg-background p-2 leading-relaxed"
                  >
                    <span className="font-semibold text-subtext">{k}：</span>
                    <span>{v}</span>
                  </div>
                ))}
                {md && (
                  <details className="rounded-md border border-border-variant bg-surface/30 p-2">
                    <summary className="cursor-pointer text-[11px] font-medium text-subtext">
                      展开完整官方导读
                    </summary>
                    <div className="orx-chat-embed-md mt-2">
                      <Md text={md} />
                    </div>
                  </details>
                )}
              </div>
            );
          })()}

        {activeItem.kind === "webclip" && (
          <div className="flex flex-col gap-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 rounded bg-surface px-1.5 py-0.5 text-[10.5px] text-subtext">
                <Globe size={10.5} />
                <span>{activeItem.domainLabel}</span>
              </span>
              {activeItem.url && (
                <a
                  href={activeItem.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ color: "inherit", textDecoration: "none" }}
                  className="inline-flex items-center gap-1 text-[11px] text-subtext hover:text-text"
                >
                  <span>打开原页</span>
                  <ExternalLink size={10.5} />
                </a>
              )}
            </div>
            {activeItem.contentMarkdown ? (
              <div className="orx-chat-embed-md select-text leading-relaxed">
                <Md text={activeItem.contentMarkdown} />
              </div>
            ) : (
              <div className="py-4 text-muted">暂无正文快照</div>
            )}
          </div>
        )}

        {activeItem.kind === "media" && (
          <div className="flex flex-col gap-2 text-xs">
            {activeItem.mediaKind === "video" ? (
              <video
                src={activeItem.src}
                controls
                playsInline
                className="max-h-72 w-full rounded-md bg-black object-contain"
              />
            ) : activeItem.mediaKind === "image" ? (
              <img
                src={activeItem.src}
                alt={activeItem.title}
                referrerPolicy="no-referrer"
                className="max-h-72 w-full rounded-md object-contain"
              />
            ) : (
              <div className="flex flex-col gap-2 rounded-lg border border-border-variant bg-surface/45 p-3">
                <div className="flex items-center justify-between">
                  <span className="rounded-full border border-border-variant bg-background px-2 py-0.5 text-[10.5px] text-subtext">
                    {activeItem.platform || "灵感收藏"}
                  </span>
                  {(activeItem.linkUrl || activeItem.src) && (
                    <a
                      href={activeItem.linkUrl || activeItem.src}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: "inherit", textDecoration: "none" }}
                      className="inline-flex items-center gap-1 text-[11px] text-subtext hover:text-text"
                    >
                      <span>打开原帖</span>
                      <ExternalLink size={11} />
                    </a>
                  )}
                </div>
                <div className="text-[13px] font-semibold text-text">{activeItem.title}</div>
                {activeItem.summary && (
                  <p className="text-xs leading-relaxed text-subtext">{activeItem.summary}</p>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
