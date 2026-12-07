import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  CornerDownLeft,
  IndentDecrease,
  IndentIncrease,
  Maximize2,
  Minimize2,
  PictureInPicture2,
  Pin,
  Sparkles,
  X,
} from "lucide-react";
import {
  applyBlockHierarchyAction,
  getBlockHierarchyInfo,
  type MinimalBlockTreeEditor,
} from "./blockHierarchyHelpers";
import type { NoteBlockLike } from "./notesStore";
import { centeredResizableWidthStyle } from "./resizeHelpers";
import { CapsuleIconButton, OpenBlockTabButton, ResizableEdgeHandles } from "./NotesUiPrimitives";

const CAPSULE_PIN_KEY = "openresearch-notes-chat-pin-actions";
const CAPSULE_PIN_EVENT = "orx:notes-capsule-pin-change";

/** Exact Notion-matched solid toggle triangle sharing identical 17px/16px geometry with `.bn-toggle-button > svg`. */
export function ToggleTriangle({ expanded }: { expanded: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 -960 960 960"
      width={17}
      height={17}
      fill="currentColor"
      className={`size-[17px] shrink-0 transition-transform duration-150 ease-[cubic-bezier(0.2,0,0,1)] ${
        expanded ? "rotate-90" : ""
      }`}
    >
      <path d="M320-200v-560l440 280-440 280Z" />
    </svg>
  );
}

/** Shared preference hook so all FolioCapsules stay in sync on hover-only vs pinned action bars. */
export function useCapsulePinActions(): [boolean, () => void] {
  const [pinned, setPinned] = useState(() => {
    try {
      return localStorage.getItem(CAPSULE_PIN_KEY) === "1";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const onSync = () => {
      try {
        setPinned(localStorage.getItem(CAPSULE_PIN_KEY) === "1");
      } catch {
        // ignore
      }
    };
    window.addEventListener(CAPSULE_PIN_EVENT, onSync);
    return () => window.removeEventListener(CAPSULE_PIN_EVENT, onSync);
  }, []);

  const toggle = useCallback(() => {
    setPinned((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(CAPSULE_PIN_KEY, next ? "1" : "0");
      } catch {
        // ignore
      }
      window.dispatchEvent(new CustomEvent(CAPSULE_PIN_EVENT));
      return next;
    });
  }, []);

  return [pinned, toggle];
}

export interface FolioAssistantAction {
  id: string;
  label: string;
  onRun: () => void | Promise<void>;
}

export interface FolioAssistantConfig {
  /** Short title shown in the bottom floating assistant dock. */
  title?: string;
  /** Short 1-line summary shown in the bottom floating assistant (works even while collapsed). */
  summary?: string;
  placeholder?: string;
  quickActions?: readonly FolioAssistantAction[];
  onSubmitPrompt?: (prompt: string) => void | Promise<void>;
}

/**
 * 「底部悬浮助手 · Floating Bottom Assistant」
 * Restrained Spotlight-style assistant docked cleanly at the bottom center of the page.
 */
export function FolioHoverAssistant({
  config,
  open,
  onToggle,
}: {
  config: FolioAssistantConfig;
  open: boolean;
  onToggle: () => void;
}) {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const raf = window.requestAnimationFrame(() => inputRef.current?.focus());
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onToggle();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onKey);
    };
  }, [onToggle, open]);

  const handleSubmit = async () => {
    const text = draft.trim();
    if (!text || !config.onSubmitPrompt || busy) return;
    setBusy(true);
    try {
      await config.onSubmitPrompt(text);
      setDraft("");
      onToggle();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onToggle();
        }}
        aria-expanded={open}
        aria-label="打开悬浮助手"
        title="底部悬浮助手（速览 · 快捷指令 · AI 迭代）"
        className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded transition-colors ${
          open ? "bg-surface text-text" : "text-muted hover:bg-surface hover:text-text"
        }`}
      >
        <Sparkles size={11.5} />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="底部悬浮助手"
          onMouseDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
          className="orx-bottom-assistant fixed bottom-5 left-1/2 z-50 w-[min(540px,calc(100vw-32px))] -translate-x-1/2 rounded-2xl border border-border bg-background/95 p-3 text-xs text-text shadow-2xl backdrop-blur-md"
        >
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-subtext">
              <Sparkles size={11.5} className="shrink-0 text-text" />
              <span className="font-medium text-text">悬浮助手</span>
              {config.title && (
                <>
                  <span className="text-muted">·</span>
                  <span className="truncate text-muted">{config.title}</span>
                </>
              )}
            </div>
            <button
              type="button"
              onClick={onToggle}
              aria-label="关闭悬浮助手"
              className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted hover:bg-surface hover:text-text"
            >
              <X size={11.5} />
            </button>
          </div>

          {config.summary && (
            <div className="mb-2 line-clamp-2 text-[11.5px] leading-relaxed text-subtext">
              {config.summary}
            </div>
          )}

          {config.quickActions && config.quickActions.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1.5">
              {config.quickActions.map((act) => (
                <button
                  key={act.id}
                  type="button"
                  onClick={() => {
                    void act.onRun();
                    onToggle();
                  }}
                  className="cursor-pointer rounded-full border border-border-variant bg-surface/65 px-2.5 py-0.5 text-[11px] text-subtext transition-colors hover:border-border hover:bg-surface hover:text-text"
                >
                  {act.label}
                </button>
              ))}
            </div>
          )}

          {config.onSubmitPrompt && (
            <div className="flex items-center gap-2 rounded-xl border border-border-variant bg-surface/50 px-3 py-1.5 focus-within:border-border focus-within:bg-background">
              <input
                ref={inputRef}
                spellCheck={false}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void handleSubmit();
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    onToggle();
                  }
                }}
                placeholder={config.placeholder || "向底部悬浮助手下达指令… (Enter)"}
                className="orx-ghost-input min-w-0 flex-1 text-xs text-text placeholder:text-muted"
              />
              <button
                type="button"
                disabled={busy || !draft.trim()}
                onClick={() => void handleSubmit()}
                aria-label="发送助手指令"
                className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-0.5 rounded-md bg-text px-2 text-[11px] font-medium text-background transition-colors disabled:cursor-default disabled:bg-surface disabled:text-muted"
              >
                <span>发送</span>
                <CornerDownLeft size={10.5} />
              </button>
            </div>
          )}
        </div>
      )}
    </>
  );
}

/**
 * 「活页折叠卡 · FolioCapsule」
 * Unified frameless academic collapsible multi-function card primitive:
 * - Smooth CSS grid-row accordion glide (zero abrupt pop-in)
 * - Built-in 「悬浮助手」(FolioHoverAssistant) on every collapsible card
 * - Hover-only or Pin-locked right-hand icon toolbar + Fullscreen toggle
 * - Left vertical indent guide when expanded + optional symmetrical resize handles
 */
export function FolioCapsule({
  boxRef,
  collapsed,
  onToggleCollapse,
  toggleAriaLabel,
  fullscreen,
  onToggleFullscreen,
  canFullscreen = true,
  onFloat,
  isFloating = false,
  hierarchyEditor,
  blockId,
  pinActions,
  onTogglePinActions,
  showPinButton = true,
  hideActions = false,
  forceShowActions = false,
  assistant,
  headerLeft,
  headerActions,
  subHeader,
  renderBody = true,
  widthPx = 0,
  dragWidthPx = null,
  dragHeightPx = null,
  resizable = false,
  onResizeStart,
  onResetSize,
  sizeLabel,
  leftResizeAriaLabel,
  rightResizeAriaLabel,
  bottomResizeAriaLabel,
  indentBody = true,
  bodyClassName,
  fullscreenBodyClassName,
  dataAttributes,
  className = "",
  children,
  footer,
}: {
  boxRef?: React.RefObject<HTMLDivElement | null>;
  collapsed: boolean;
  onToggleCollapse: () => void;
  toggleAriaLabel?: string;
  fullscreen: boolean;
  onToggleFullscreen: () => void;
  canFullscreen?: boolean;
  onFloat?: () => void;
  isFloating?: boolean;
  hierarchyEditor?: MinimalBlockTreeEditor;
  blockId?: string;
  pinActions: boolean;
  onTogglePinActions: () => void;
  showPinButton?: boolean;
  hideActions?: boolean;
  forceShowActions?: boolean;
  assistant?: FolioAssistantConfig;
  headerLeft: React.ReactNode;
  headerActions?: React.ReactNode;
  subHeader?: React.ReactNode;
  renderBody?: boolean;
  widthPx?: number;
  dragWidthPx?: number | null;
  dragHeightPx?: number | null;
  resizable?: boolean;
  onResizeStart?: (axis: "left" | "right" | "height", e: React.PointerEvent<HTMLDivElement>) => void;
  onResetSize?: () => void;
  sizeLabel?: string;
  leftResizeAriaLabel?: string;
  rightResizeAriaLabel?: string;
  bottomResizeAriaLabel?: string;
  indentBody?: boolean;
  bodyClassName?: string;
  fullscreenBodyClassName?: string;
  dataAttributes?: Record<string, string | undefined>;
  className?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  const effectiveWidthPx = dragWidthPx ?? widthPx;
  const isOpen = (!collapsed || fullscreen) && renderBody;
  const [everOpened, setEverOpened] = useState(isOpen);
  const [assistantOpen, setAssistantOpen] = useState(false);

  const hierarchyInfo =
    hierarchyEditor && blockId
      ? getBlockHierarchyInfo(hierarchyEditor.document as unknown as NoteBlockLike[], blockId)
      : null;

  useEffect(() => {
    if (isOpen && !everOpened) setEverOpened(true);
  }, [everOpened, isOpen]);

  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onToggleFullscreen();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fullscreen, onToggleFullscreen]);

  const handleCapsuleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!hierarchyEditor || !blockId || fullscreen) return;
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable)
    ) {
      return;
    }
    if (e.key === "Tab") {
      const ok = applyBlockHierarchyAction(
        hierarchyEditor,
        blockId,
        e.shiftKey ? "outdent" : "indent",
      );
      if (ok) {
        e.preventDefault();
        e.stopPropagation();
      }
    } else if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      const ok = applyBlockHierarchyAction(
        hierarchyEditor,
        blockId,
        e.key === "ArrowUp" ? "up" : "down",
      );
      if (ok) {
        e.preventDefault();
        e.stopPropagation();
      }
    }
  };

  return (
    <div
      ref={boxRef}
      tabIndex={-1}
      draggable={false}
      onDragStart={(e) => e.preventDefault()}
      onKeyDown={handleCapsuleKeyDown}
      style={!fullscreen ? centeredResizableWidthStyle(effectiveWidthPx) : undefined}
      {...dataAttributes}
      className={
        fullscreen
          ? `fixed inset-3 z-50 flex flex-col overflow-hidden rounded-xl border border-border bg-background p-4 shadow-2xl outline-none ${className}`
          : `group/capsule relative min-w-0 bg-transparent outline-none ${
              !collapsed || Boolean(subHeader) ? "my-1" : "my-0"
            } ${effectiveWidthPx > 0 ? "" : "w-full"} ${className}`
      }
      contentEditable={false}
    >
      {/* Frameless Native Toggle Header Row — 100% subpixel aligned with `.bn-toggle-frame` */}
      <div className="group/caphead flex min-h-[26px] min-w-0 shrink-0 items-center justify-between gap-2 py-0 select-none">
        <div className="flex min-w-0 flex-1 items-center overflow-hidden">
          {!fullscreen && (
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-expanded={!collapsed}
              aria-label={toggleAriaLabel ?? (collapsed ? "展开卡片" : "折叠卡片")}
              className="orx-folio-toggle-btn shrink-0 cursor-pointer items-center justify-center rounded outline-none focus:outline-none"
            >
              <ToggleTriangle expanded={!collapsed} />
            </button>
          )}
          {headerLeft}
        </div>

        {!hideActions && (
          <div
            onMouseDown={(e) => e.stopPropagation()}
            className={`flex shrink-0 items-center gap-0.5 transition-opacity duration-150 ${
              pinActions || fullscreen || forceShowActions || assistantOpen
                ? "opacity-100"
                : "opacity-0 group-hover/caphead:opacity-100 focus-within:opacity-100"
            }`}
          >
            {assistant && (
              <FolioHoverAssistant
                config={assistant}
                open={assistantOpen}
                onToggle={() => setAssistantOpen((v) => !v)}
              />
            )}
            {hierarchyEditor && blockId && !fullscreen && hierarchyInfo && (
              <>
                {hierarchyInfo.depth > 0 && (
                  <span
                    title={`当前处于第 ${hierarchyInfo.depth} 层子级（点击右侧按钮或按 Shift+Tab 提回上级）`}
                    className="me-0.5 rounded bg-surface px-1 py-0.2 font-mono text-[9.5px] text-subtext"
                  >
                    L{hierarchyInfo.depth}
                  </span>
                )}
                <CapsuleIconButton
                  disabled={!hierarchyInfo.canOutdent}
                  onClick={(e) => {
                    e.stopPropagation();
                    applyBlockHierarchyAction(hierarchyEditor, blockId, "outdent");
                  }}
                  title={
                    hierarchyInfo.canOutdent
                      ? "提升层级（移出缩进 · Shift+Tab）"
                      : "当前已在最外层顶层（无需再提级）"
                  }
                  ariaLabel="提升层级"
                  className={hierarchyInfo.canOutdent ? "text-text" : "opacity-30"}
                >
                  <IndentDecrease size={12} />
                </CapsuleIconButton>
                <CapsuleIconButton
                  disabled={!hierarchyInfo.canIndent}
                  onClick={(e) => {
                    e.stopPropagation();
                    applyBlockHierarchyAction(hierarchyEditor, blockId, "indent");
                  }}
                  title={
                    hierarchyInfo.canIndent
                      ? "缩进为上方块的子级（Tab）"
                      : "上方无同级块可缩进"
                  }
                  ariaLabel="缩进子级"
                  className={hierarchyInfo.canIndent ? "" : "opacity-30"}
                >
                  <IndentIncrease size={12} />
                </CapsuleIconButton>
                {hierarchyInfo.canMoveUp && (
                  <CapsuleIconButton
                    onClick={(e) => {
                      e.stopPropagation();
                      applyBlockHierarchyAction(hierarchyEditor, blockId, "up");
                    }}
                    title="同级上移（Alt+↑）"
                    ariaLabel="上移此块"
                  >
                    <ArrowUp size={11.5} />
                  </CapsuleIconButton>
                )}
                {hierarchyInfo.canMoveDown && (
                  <CapsuleIconButton
                    onClick={(e) => {
                      e.stopPropagation();
                      applyBlockHierarchyAction(hierarchyEditor, blockId, "down");
                    }}
                    title="同级下移（Alt+↓）"
                    ariaLabel="下移此块"
                  >
                    <ArrowDown size={11.5} />
                  </CapsuleIconButton>
                )}
              </>
            )}
            {headerActions}
            {!fullscreen && <OpenBlockTabButton blockId={blockId} />}
            {onFloat && !fullscreen && (
              <CapsuleIconButton
                active={isFloating}
                onClick={(e) => {
                  e.stopPropagation();
                  onFloat();
                }}
                title={isFloating ? "已在悬浮组件窗打开" : "置为悬浮组件（跨滚动/跨笔记常驻）"}
                ariaLabel="置为悬浮组件"
              >
                <PictureInPicture2 size={12} />
              </CapsuleIconButton>
            )}
            {canFullscreen && (
              <CapsuleIconButton
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleFullscreen();
                }}
                title={fullscreen ? "退出全屏 (Esc)" : "全屏展开"}
                ariaLabel={fullscreen ? "退出全屏" : "全屏展开"}
              >
                {fullscreen ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
              </CapsuleIconButton>
            )}
            {showPinButton && !fullscreen && (
              <CapsuleIconButton
                onClick={(e) => {
                  e.stopPropagation();
                  onTogglePinActions();
                }}
                active={pinActions}
                ariaPressed={pinActions}
                ariaLabel={pinActions ? "切换为悬停显示工具栏" : "常驻显示工具栏"}
                title={pinActions ? "当前：常驻显示（点击改为滑到上面显示）" : "当前：滑到上面显示（点击改为常驻显示）"}
              >
                <Pin size={11.5} className={pinActions ? "" : "rotate-45 opacity-75"} />
              </CapsuleIconButton>
            )}
          </div>
        )}
      </div>

      {subHeader}

      {/* Smooth Animated Collapsible Body */}
      {renderBody &&
        (fullscreen ? (
          <div
            className={
              fullscreenBodyClassName ??
              "mt-2 flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto border-t border-border-variant pt-3"
            }
          >
            {children}
          </div>
        ) : (
          everOpened && (
            <div className="orx-folio-collapse" data-open={isOpen ? "true" : "false"}>
              <div className="orx-folio-collapse-inner">
                <div
                  className={
                    bodyClassName ??
                    (indentBody
                      ? "ms-[10px] mt-0.5 min-w-0 border-s border-border-variant/85 ps-4"
                      : "mt-0.5 min-w-0")
                  }
                >
                  {children}
                </div>
              </div>
            </div>
          )
        ))}

      {isOpen && resizable && !fullscreen && onResizeStart && (
        <ResizableEdgeHandles
          variant="capsule"
          enableHeight
          dragWidthPx={dragWidthPx}
          dragHeightPx={dragHeightPx}
          sizeLabel={sizeLabel}
          leftAriaLabel={leftResizeAriaLabel}
          rightAriaLabel={rightResizeAriaLabel}
          bottomAriaLabel={bottomResizeAriaLabel}
          hoverVisibilityClass="opacity-0 group-hover/capsule:opacity-100"
          onResizeStart={onResizeStart}
          onResetSize={onResetSize}
        />
      )}

      {footer}
    </div>
  );
}
