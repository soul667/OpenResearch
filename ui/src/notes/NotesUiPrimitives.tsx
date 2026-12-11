import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { SquareArrowOutUpRight, Trash2, X } from "lucide-react";
import { IconButton } from "../components/ui";
import { BlockMenuActionsContext } from "./NotionDragHandleMenu";

/**
 * Shared UI Primitives for OpenResearch Notes (`合并同类项`):
 * Eliminates duplicated modals, segmented switchers, fullscreen overlays,
 * hover icon pills, LaTeX figure captions, resize grips, inline rename inputs,
 * 2-step delete confirmations, and suggestion menu shells across all Notes modules.
 */

export interface SegmentedTabItem<T extends string> {
  id: T;
  label: React.ReactNode;
  icon?: React.ReactNode;
  badge?: React.ReactNode;
}

export function NotesSegmentedTabs<T extends string>({
  value,
  items,
  onChange,
  size = "sm",
}: {
  value: T;
  items: readonly SegmentedTabItem<T>[];
  onChange: (next: T) => void;
  size?: "xs" | "sm";
}) {
  return (
    <div
      role="tablist"
      className={`inline-flex items-center gap-0.5 rounded-md border border-border-variant bg-surface/60 p-0.5 ${
        size === "xs" ? "text-[11.5px]" : "text-xs"
      }`}
    >
      {items.map((item) => {
        const active = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(item.id)}
            className={`inline-flex cursor-pointer items-center gap-1 rounded px-2.5 py-0.5 transition-colors ${
              size === "xs" ? "h-6 px-2" : "py-1"
            } ${
              active
                ? "bg-background font-medium text-text shadow-2xs"
                : "text-subtext hover:text-text"
            }`}
          >
            {item.icon}
            <span>{item.label}</span>
            {item.badge}
          </button>
        );
      })}
    </div>
  );
}

export function NotesModal({
  ariaLabel,
  icon,
  title,
  headerCenter,
  headerRight,
  maxWidthClass = "max-w-xl",
  onClose,
  closeAriaLabel = "关闭",
  footer,
  children,
}: {
  ariaLabel: string;
  icon?: React.ReactNode;
  title: React.ReactNode;
  headerCenter?: React.ReactNode;
  headerRight?: React.ReactNode;
  maxWidthClass?: string;
  onClose: () => void;
  closeAriaLabel?: string;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/48 p-4 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label={ariaLabel}
        className={`flex max-h-[85vh] w-full ${maxWidthClass} flex-col overflow-hidden rounded-xl border border-border bg-background text-text shadow-2xl`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-2.5">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <span className="flex items-center gap-1.5 text-sm font-semibold text-text">
              {icon}
              <span>{title}</span>
            </span>
            {headerCenter}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {headerRight}
            <IconButton size="small" aria-label={closeAriaLabel} onClick={onClose}>
              <X size={14} />
            </IconButton>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
        {footer && (
          <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border px-4 py-2.5">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

export function BlockFullscreenOverlay({
  ariaLabel,
  onClose,
  darkBackdrop = false,
  children,
}: {
  ariaLabel: string;
  onClose: () => void;
  darkBackdrop?: boolean;
  children: React.ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-label={ariaLabel}
      className={
        darkBackdrop
          ? "fixed inset-0 z-50 flex items-center justify-center bg-black/88 p-6"
          : "fixed inset-0 z-50 flex flex-col bg-background/98 p-5 backdrop-blur-xs"
      }
      onClick={darkBackdrop ? onClose : undefined}
    >
      {darkBackdrop && (
        <button
          type="button"
          aria-label="退出全屏"
          onClick={onClose}
          className="absolute end-5 top-5 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
        >
          <X size={16} />
        </button>
      )}
      {children}
    </div>
  );
}

export function CapsuleIconButton({
  onClick,
  title,
  ariaLabel,
  active = false,
  disabled = false,
  ariaPressed,
  ariaExpanded,
  ariaControls,
  className = "",
  children,
}: {
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  title?: string;
  ariaLabel?: string;
  active?: boolean;
  disabled?: boolean;
  ariaPressed?: boolean;
  ariaExpanded?: boolean;
  ariaControls?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      title={title}
      aria-label={ariaLabel ?? title}
      aria-pressed={ariaPressed}
      aria-expanded={ariaExpanded}
      aria-controls={ariaControls}
      className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded transition-colors hover:bg-surface hover:text-text disabled:opacity-45 ${
        active ? "bg-surface text-text" : "text-muted"
      } ${className}`}
    >
      {children}
    </button>
  );
}

export function OpenBlockTabButton({ blockId, className }: { blockId?: string; className?: string }) {
  const openBlockTab = useContext(BlockMenuActionsContext)?.onOpenBlockTab;
  if (!blockId || !openBlockTab) return null;
  return (
    <CapsuleIconButton
      title="在独立标签页打开"
      className={className}
      onClick={(event) => {
        event.stopPropagation();
        openBlockTab(blockId);
      }}
    >
      <SquareArrowOutUpRight size={13} aria-hidden="true" />
    </CapsuleIconButton>
  );
}

export function BlockHoverPill({
  visibleClass = "opacity-0 group-hover/media:opacity-100 focus-within:opacity-100",
  className = "",
  children,
}: {
  visibleClass?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      onMouseDown={(e) => e.stopPropagation()}
      className={`absolute end-2 top-2 z-20 flex items-center gap-0.5 rounded-md border border-white/12 bg-black/72 p-0.5 text-white/90 shadow-sm backdrop-blur-xs transition-opacity duration-150 ${visibleClass} ${className}`}
    >
      {children}
    </div>
  );
}

export function LatexFigureCaption({
  value,
  editable,
  editing,
  onEditingChange,
  onCommit,
  placeholder = "输入学术图注（Enter 保存，清空移除）…",
  inputAriaLabel = "编辑素材备注",
  className = "mt-2",
}: {
  value: string;
  editable: boolean;
  editing: boolean;
  onEditingChange: (next: boolean) => void;
  onCommit: (cleaned: string) => void;
  placeholder?: string;
  inputAriaLabel?: string;
  className?: string;
}) {
  const [draft, setDraft] = useState(value);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setDraft(value);
  }, [value]);

  useEffect(() => {
    if (!editing) return;
    const raf = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(raf);
  }, [editing]);

  const finish = useCallback(
    (raw: string) => {
      onEditingChange(false);
      if (!editable) return;
      const cleaned = raw.trim();
      setDraft(cleaned);
      if (cleaned !== value) onCommit(cleaned);
    },
    [editable, onCommit, onEditingChange, value],
  );

  if (!draft.trim() && !editing) return null;

  return (
    <figcaption
      className={`${className} flex items-baseline justify-center gap-1 px-2 text-center text-[12.5px] leading-relaxed text-subtext`}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <span className="orx-latex-fig-prefix shrink-0 select-none text-[12px]" />
      {editable && editing ? (
        <input
          ref={inputRef}
          value={draft}
          aria-label={inputAriaLabel}
          size={Math.min(Math.max(draft.length + 6, 14), 64)}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => finish(draft)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              finish(draft);
            } else if (e.key === "Escape") {
              e.preventDefault();
              setDraft(value);
              onEditingChange(false);
            }
          }}
          placeholder={placeholder}
          className="orx-ghost-input max-w-full text-center text-[12.5px] text-text placeholder:text-muted/60"
        />
      ) : (
        <span
          onClick={() => {
            if (editable) onEditingChange(true);
          }}
          className={editable ? "cursor-text hover:text-text" : undefined}
        >
          {draft}
        </span>
      )}
    </figcaption>
  );
}

export function ResizableEdgeHandles({
  variant = "capsule",
  enableHeight = true,
  dragWidthPx = null,
  dragHeightPx = null,
  sizeLabel,
  hoverVisibilityClass = "opacity-0 group-hover/capsule:opacity-100",
  leftAriaLabel = "左侧拖拽调节宽度",
  rightAriaLabel = "右侧拖拽调节宽度",
  bottomAriaLabel = "拖拽调节高度",
  onResizeStart,
  onResetSize,
}: {
  variant?: "capsule" | "media";
  enableHeight?: boolean;
  dragWidthPx?: number | null;
  dragHeightPx?: number | null;
  sizeLabel?: string;
  hoverVisibilityClass?: string;
  leftAriaLabel?: string;
  rightAriaLabel?: string;
  bottomAriaLabel?: string;
  onResizeStart: (axis: "left" | "right" | "height", e: React.PointerEvent<HTMLDivElement>) => void;
  onResetSize?: () => void;
}) {
  const pillClass =
    variant === "media"
      ? "h-9 w-1 rounded-full bg-black/65 shadow-xs ring-1 ring-white/80"
      : "h-9 w-1 rounded-full bg-border-strong";
  const sideOffset = variant === "media" ? "-start-2" : "-start-2.5";
  const sideEndOffset = variant === "media" ? "-end-2" : "-end-2.5";

  return (
    <>
      {enableHeight && (
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label={bottomAriaLabel}
          title="上下拖拽调节高度 · 双击还原"
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onPointerDown={(e) => onResizeStart("height", e)}
          onDoubleClick={onResetSize}
          className={`relative z-20 ms-[10px] flex h-3.5 cursor-ns-resize touch-none select-none items-center justify-center transition-opacity ${
            dragHeightPx !== null ? "opacity-100" : hoverVisibilityClass
          }`}
        >
          <span className="h-0.5 w-10 rounded-full bg-border-strong" />
        </div>
      )}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={leftAriaLabel}
        title="左右拖拽调节宽度 · 双击还原"
        onMouseDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onPointerDown={(e) => onResizeStart("left", e)}
        onDoubleClick={onResetSize}
        className={`absolute ${sideOffset} top-1/2 z-20 flex h-14 w-4 -translate-y-1/2 cursor-ew-resize touch-none select-none items-center justify-center transition-opacity ${
          dragWidthPx !== null ? "opacity-100" : hoverVisibilityClass
        }`}
      >
        <span className={pillClass} />
      </div>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={rightAriaLabel}
        title="左右拖拽调节宽度 · 双击还原"
        onMouseDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onPointerDown={(e) => onResizeStart("right", e)}
        onDoubleClick={onResetSize}
        className={`absolute ${sideEndOffset} top-1/2 z-20 flex h-14 w-4 -translate-y-1/2 cursor-ew-resize touch-none select-none items-center justify-center transition-opacity ${
          dragWidthPx !== null ? "opacity-100" : hoverVisibilityClass
        }`}
      >
        <span className={pillClass} />
      </div>
      {(dragWidthPx !== null || dragHeightPx !== null) && sizeLabel && (
        <div
          className={
            variant === "media"
              ? "pointer-events-none absolute end-2.5 bottom-2 z-20 rounded bg-black/75 px-1.5 py-0.5 font-mono text-[10px] text-white"
              : "pointer-events-none absolute end-4 bottom-3 z-40 rounded border border-border bg-background/95 px-2 py-0.5 font-mono text-[10px] text-text shadow-md"
          }
        >
          {sizeLabel}
        </div>
      )}
    </>
  );
}

export function ConfirmDeleteButton({
  requireConfirm = true,
  onDelete,
  ariaLabel,
  confirmAriaLabel = "确认删除",
  title,
  iconSize = 11,
  buttonClassName = "flex h-5 w-5 cursor-pointer items-center justify-center rounded-sm text-muted hover:bg-hover-strong hover:text-text",
  onArmChange,
}: {
  requireConfirm?: boolean;
  onDelete: () => void;
  ariaLabel: string;
  confirmAriaLabel?: string;
  title?: string;
  iconSize?: number;
  buttonClassName?: string;
  onArmChange?: (armed: boolean) => void;
}) {
  const [armed, setArmed] = useState(false);
  const onArmChangeRef = useRef(onArmChange);
  onArmChangeRef.current = onArmChange;

  useEffect(() => {
    onArmChangeRef.current?.(armed);
    if (!armed) return;
    const t = window.setTimeout(() => setArmed(false), 5000);
    return () => window.clearTimeout(t);
  }, [armed]);

  if (armed) {
    return (
      <button
        type="button"
        aria-label={confirmAriaLabel}
        onClick={(e) => {
          e.stopPropagation();
          setArmed(false);
          onDelete();
        }}
        className="cursor-pointer rounded bg-accent-red px-1.5 py-0.5 text-[10px] font-medium text-white hover:opacity-90"
      >
        确认
      </button>
    );
  }

  return (
    <button
      type="button"
      aria-label={ariaLabel}
      title={title ?? ariaLabel}
      onClick={(e) => {
        e.stopPropagation();
        if (!requireConfirm) onDelete();
        else setArmed(true);
      }}
      className={buttonClassName}
    >
      <Trash2 size={iconSize} />
    </button>
  );
}

export function InlineRenameInput({
  initialValue,
  ariaLabel,
  placeholder,
  className = "h-6 min-w-0 flex-1 rounded-md border border-border bg-background px-1.5 text-xs font-medium text-text outline-none select-text",
  onCommit,
  onCancel,
}: {
  initialValue: string;
  ariaLabel: string;
  placeholder?: string;
  className?: string;
  onCommit: (value: string) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(initialValue);
  const inputRef = useRef<HTMLInputElement>(null);
  const cancelledRef = useRef(false);

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(raf);
  }, []);

  return (
    <input
      ref={inputRef}
      value={draft}
      aria-label={ariaLabel}
      placeholder={placeholder}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (cancelledRef.current) {
          cancelledRef.current = false;
          return;
        }
        onCommit(draft);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter" && !e.nativeEvent.isComposing) {
          e.preventDefault();
          onCommit(draft);
        } else if (e.key === "Escape") {
          e.preventDefault();
          cancelledRef.current = true;
          onCancel();
        }
      }}
      className={className}
    />
  );
}

export function SuggestionMenuFrame({
  widthClass = "w-72",
  maxHeightClass = "max-h-68",
  footerLeft,
  footerRight,
  children,
}: {
  widthClass?: string;
  maxHeightClass?: string;
  footerLeft: React.ReactNode;
  footerRight: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`orx-opencode-menu relative z-50 ${widthClass} overflow-hidden rounded-lg border border-border bg-background text-text shadow-lg`}
      onMouseDown={(e) => e.preventDefault()}
    >
      <div className={`${maxHeightClass} overflow-y-auto p-1 [scrollbar-width:thin]`}>{children}</div>
      <div className="flex items-center justify-between border-t border-border-variant/60 bg-surface/35 px-2.5 py-1 text-[10px] text-muted select-none">
        <span>{footerLeft}</span>
        <span>{footerRight}</span>
      </div>
    </div>
  );
}

/** Notion-style menu row with an accessible pill switch (`小字号` / `全宽` / `目录` / `锁定`). */
export function NotesMenuSwitchRow({
  icon,
  label,
  checked,
  onChange,
}: {
  icon: React.ReactNode;
  label: React.ReactNode;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex w-full cursor-pointer items-center justify-between rounded-md px-2 py-1.5 text-xs text-text transition-colors hover:bg-surface"
    >
      <span className="flex items-center gap-2">
        <span className="flex w-4 shrink-0 items-center justify-center text-subtext">{icon}</span>
        <span>{label}</span>
      </span>
      <span
        aria-hidden="true"
        className={`relative inline-flex h-[17px] w-[30px] shrink-0 items-center rounded-full p-0.5 transition-colors duration-150 ${
          checked ? "bg-text" : "bg-border-strong/70"
        }`}
      >
        <span
          className={`h-[13px] w-[13px] rounded-full bg-background shadow-2xs transition-transform duration-150 ${
            checked ? "translate-x-[13px]" : "translate-x-0"
          }`}
        />
      </span>
    </button>
  );
}

/**
 * Standard Markdown inline formatting shortcuts for card note `<textarea>` editors:
 * Ctrl/Cmd+B (`**bold**`), Ctrl/Cmd+I (`*italic*`), Ctrl/Cmd+Shift+S/X (`~~strike~~`),
 * Ctrl/Cmd+E (`` `code` ``), Ctrl/Cmd+K (`[text](url)`).
 */
export function handleMarkdownTextareaShortcut(
  event: React.KeyboardEvent<HTMLTextAreaElement>,
  value: string,
  onChange: (next: string) => void,
): boolean {
  const mod = event.metaKey || event.ctrlKey;
  if (!mod || event.altKey) return false;
  const keyLow = event.key.toLowerCase();
  const code = event.code;

  let prefix = "";
  let suffix = "";
  let placeholder = "";
  if (!event.shiftKey && (keyLow === "b" || code === "KeyB")) {
    prefix = "**";
    suffix = "**";
    placeholder = "加粗文本";
  } else if (!event.shiftKey && (keyLow === "i" || code === "KeyI")) {
    prefix = "*";
    suffix = "*";
    placeholder = "斜体文本";
  } else if (!event.shiftKey && (keyLow === "e" || code === "KeyE")) {
    prefix = "`";
    suffix = "`";
    placeholder = "code";
  } else if (!event.shiftKey && (keyLow === "k" || code === "KeyK")) {
    prefix = "[";
    suffix = "](https://)";
    placeholder = "链接文本";
  } else if (
    event.shiftKey &&
    (keyLow === "s" || code === "KeyS" || keyLow === "x" || code === "KeyX")
  ) {
    prefix = "~~";
    suffix = "~~";
    placeholder = "删除线";
  } else {
    return false;
  }

  event.preventDefault();
  event.stopPropagation();
  const el = event.currentTarget;
  const start = el.selectionStart ?? value.length;
  const end = el.selectionEnd ?? value.length;
  const selected = value.slice(start, end);

  // Toggle off if already wrapped with identical symmetric markers
  const symmetric = prefix === suffix;
  if (
    symmetric &&
    selected.length > 0 &&
    start >= prefix.length &&
    value.slice(start - prefix.length, start) === prefix &&
    value.slice(end, end + suffix.length) === suffix
  ) {
    const next =
      value.slice(0, start - prefix.length) + selected + value.slice(end + suffix.length);
    onChange(next);
    window.requestAnimationFrame(() => {
      el.setSelectionRange(start - prefix.length, end - prefix.length);
    });
    return true;
  }

  const inner = selected || placeholder;
  const next = value.slice(0, start) + prefix + inner + suffix + value.slice(end);
  onChange(next);
  window.requestAnimationFrame(() => {
    const selStart = start + prefix.length;
    el.setSelectionRange(selStart, selStart + inner.length);
  });
  return true;
}
