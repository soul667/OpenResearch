import { Tabs } from "@base-ui/react/tabs";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Copy,
  CornerDownLeft,
  IndentDecrease,
  IndentIncrease,
  Maximize2,
  Minimize2,
  PictureInPicture2,
  Pin,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { copyToClipboard } from "../clipboard";
import { EscapeScope } from "../components/EscapeScope";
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
      className={`size-[17px] shrink-0 motion-safe:transition-transform duration-150 ease-[cubic-bezier(0.2,0,0,1)] ${
        expanded ? "rotate-90" : ""
      }`}
    >
      <path d="M320-200v-560l440 280-440 280Z" />
    </svg>
  );
}

/** A faceted compass prism with an active teal dispatch node on its inclined orbit. */
export function CopilotOrbGlyph({ size = 16, active = false, busy = false }: {
  size?: number;
  active?: boolean;
  busy?: boolean;
}) {
  return (
    <svg
      data-copilot-orb-glyph
      aria-hidden="true"
      viewBox="0 0 20 20"
      width={size}
      height={size}
      fill="none"
      className="shrink-0"
    >
      <path
        d="M6.75 3.65 A8.4 5.35 34 0 1 16.55 13.45 M13.25 16.35 A8.4 5.35 34 0 1 3.45 6.55"
        stroke="currentColor"
        strokeOpacity={active || busy ? "0.58" : "0.34"}
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      <path
        d="M10.15 3.6 11.9 8.15 15.65 10 11.9 11.85 10.15 16.4 8.4 11.85 4.65 10 8.4 8.15Z"
        fill="currentColor"
        fillOpacity={active || busy ? "0.2" : "0.1"}
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="10.15" cy="10" r="1.1" fill="currentColor" />
      <circle
        cx="4.75"
        cy="4.85"
        r="1.55"
        fill="currentColor"
        className={busy ? "text-accent-green" : "text-accent-teal"}
      />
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

export interface FolioAssistantOutput {
  id: string;
  text: string;
  createdAt?: number;
}

export interface FolioAssistantScratchpad {
  value: string;
  placeholder?: string;
  onChange: (value: string) => void;
  /** Flush the debounced save (called on blur). */
  onCommit?: () => void;
  /** Insert the current scratchpad into the surrounding note. */
  onInsert?: (value: string) => void;
  /** Append the latest assistant reply to the scratchpad. */
  onAppendLatest?: () => void;
}

export interface FolioAssistantOutputs {
  items: readonly FolioAssistantOutput[];
  /** Save the latest assistant reply into the list. */
  onSaveLatest?: () => void;
  onInsert?: (text: string) => void;
  onDelete?: (id: string) => void;
}

interface AssistantPosition {
  x: number;
  y: number;
}

const DEFAULT_ASSISTANT_POSITION = { x: 0.985, y: 0.78 };
const ASSISTANT_TRIGGER_SIZE = 34;
const clampFraction = (value: number) => Math.max(0, Math.min(1, value));

export type FolioAssistantSectionId = "chat" | "orchestrate" | "scratchpad" | "outputs";

export interface FolioAssistantConfig {
  /** `page` keeps the original bottom-center dock; `floating` overlays the capsule body. */
  variant?: "page" | "floating";
  /** Fractions of the trigger's available horizontal and vertical travel. */
  position?: AssistantPosition;
  onPositionChange?: (position: AssistantPosition) => void;
  /** Short title shown in the assistant dock. */
  title?: string;
  /** Short 1-line summary shown in the assistant dock. */
  summary?: string;
  placeholder?: string;
  quickActions?: readonly FolioAssistantAction[];
  onSubmitPrompt?: (prompt: string) => void | Promise<void>;
  /** Optional persistent quick-note area. */
  scratchpad?: FolioAssistantScratchpad;
  /** Optional saved-output list. */
  outputs?: FolioAssistantOutputs;
  /** Independent embedded chat pane rendered inside the primary 「副驾对话」 tab. */
  chatSlot?: React.ReactNode;
  /** Orchestration deck rendered inside the 「调度台」 tab. */
  orchestrateSlot?: React.ReactNode;
  /** Extra controls rendered in the assistant dialog header. */
  headerExtra?: React.ReactNode;
  /** Whether the independent assistant chat is currently generating/busy. */
  busy?: boolean;
  /** Whether the assistant chat has an unread reply while collapsed. */
  unread?: boolean;
  /** Number of staged prompts waiting in the dispatch queue. */
  queueCount?: number;
  /** Optional controlled or default wide panel mode. */
  wide?: boolean;
  defaultWide?: boolean;
  onWideChange?: (wide: boolean) => void;
  /** Optional controlled active section tab. */
  activeSection?: FolioAssistantSectionId;
  onSectionChange?: (section: FolioAssistantSectionId) => void;
}

/** A floating copilot or a compact quick-note, saved-output and prompt assistant. */
export function FolioHoverAssistant({
  config,
  open,
  onToggle,
}: {
  config: FolioAssistantConfig;
  open: boolean;
  onToggle: () => void;
}) {
  const floating = config.variant === "floating";
  const { scratchpad, outputs } = config;
  const hasChat = Boolean(config.chatSlot);
  const outputCount = outputs?.items.length ?? 0;
  const queueCount = config.queueCount ?? 0;
  const badgeCount = queueCount + outputCount;
  const tabs: { id: FolioAssistantSectionId; label: string }[] = [];
  if (hasChat) tabs.push({ id: "chat", label: "副驾对话" });
  if (config.orchestrateSlot) tabs.push({ id: "orchestrate", label: `调度台${queueCount > 0 ? ` (${queueCount})` : ""}` });
  if (scratchpad) tabs.push({ id: "scratchpad", label: "速记" });
  if (outputs) tabs.push({ id: "outputs", label: `收藏${outputCount > 0 ? ` (${outputCount})` : ""}` });

  const defaultTab = tabs[0]?.id ?? "outputs";
  const [section, setSection] = useState<FolioAssistantSectionId>(defaultTab);
  const requestedTab = config.activeSection ?? section;
  const activeTab = tabs.some(({ id }) => id === requestedTab) ? requestedTab : defaultTab;
  if (config.activeSection === undefined && section !== activeTab) setSection(activeTab);

  const [wide, setWide] = useState(Boolean(config.defaultWide));
  const isWide = config.wide ?? wide;
  const [draft, setDraft] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const panelId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const [dragPosition, setDragPosition] = useState<AssistantPosition | null>(null);
  const dragRef = useRef<{
    id: number;
    startX: number;
    startY: number;
    grabX: number;
    grabY: number;
    moved: boolean;
  } | null>(null);
  const suppressClick = useRef(false);
  const savedPosition = config.position ?? DEFAULT_ASSISTANT_POSITION;
  const x = dragPosition?.x ?? (Number.isFinite(savedPosition.x) ? clampFraction(savedPosition.x) : DEFAULT_ASSISTANT_POSITION.x);
  const y = dragPosition?.y ?? (Number.isFinite(savedPosition.y) ? clampFraction(savedPosition.y) : DEFAULT_ASSISTANT_POSITION.y);
  const panelAbove = y >= 0.5;
  const panelOffset = `calc(${(panelAbove ? 1 - y : y) * 100}% + ${(panelAbove ? y : 1 - y) * ASSISTANT_TRIGGER_SIZE + 6}px)`;

  useEffect(() => {
    if (!open) return;
    const raf = window.requestAnimationFrame(() => {
      const panel = panelRef.current;
      if (panel && !panel.contains(document.activeElement)) {
        (inputRef.current ?? panel).focus({ preventScroll: floating });
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [floating, open]);

  const dragPositionAt = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    const host = hostRef.current;
    if (!drag || drag.id !== e.pointerId || !host) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 5) return;
    drag.moved = true;
    const rect = host.getBoundingClientRect();
    const width = rect.width - e.currentTarget.offsetWidth;
    const height = rect.height - e.currentTarget.offsetHeight;
    return {
      x: width > 0 ? clampFraction((e.clientX - rect.left - drag.grabX) / width) : x,
      y: height > 0 ? clampFraction((e.clientY - rect.top - drag.grabY) / height) : y,
    };
  };

  const cancelDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (dragRef.current?.id !== e.pointerId) return;
    dragRef.current = null;
    setDragPosition(null);
  };

  const closeAssistant = () => {
    triggerRef.current?.focus({ preventScroll: true });
    onToggle();
  };

  const handleSubmit = async () => {
    const text = draft.trim();
    if (!text || !config.onSubmitPrompt || submitting) return;
    setSubmitting(true);
    try {
      await config.onSubmitPrompt(text);
      setDraft("");
      onToggle();
    } finally {
      setSubmitting(false);
    }
  };

  const selectTab = (value: unknown) => {
    const tab = tabs.find(({ id }) => id === value);
    if (!tab || tab.id === activeTab) return;
    if (config.activeSection === undefined) setSection(tab.id);
    config.onSectionChange?.(tab.id);
  };

  const toggleWide = () => {
    const next = !isWide;
    if (config.wide === undefined) setWide(next);
    config.onWideChange?.(next);
  };

  const assistantTitle = hasChat ? "独立调度副驾" : floating ? "组件助手" : "悬浮助手";
  const insertScratchpad = () => {
    if (!scratchpad?.onInsert || !scratchpad.value.trim()) return;
    scratchpad.onInsert(scratchpad.value);
    onToggle();
  };

  const controls = (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          if (floating && e.detail !== 0 && suppressClick.current) return;
          onToggle();
        }}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={floating ? (e) => {
          if (e.key !== "Escape") e.stopPropagation();
        } : undefined}
        onPointerDown={floating ? (e) => {
          e.stopPropagation();
          if (!e.isPrimary || e.button !== 0) return;
          suppressClick.current = false;
          if (!config.onPositionChange) return;
          const rect = e.currentTarget.getBoundingClientRect();
          dragRef.current = {
            id: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            grabX: e.clientX - rect.left,
            grabY: e.clientY - rect.top,
            moved: false,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
        } : undefined}
        onPointerMove={floating ? (e) => {
          const next = dragPositionAt(e);
          if (next) setDragPosition(next);
        } : undefined}
        onPointerUp={floating ? (e) => {
          const next = dragPositionAt(e);
          cancelDrag(e);
          if (!next) return;
          suppressClick.current = true;
          config.onPositionChange?.(next);
        } : undefined}
        onPointerCancel={floating ? cancelDrag : undefined}
        onLostPointerCapture={floating ? cancelDrag : undefined}
        data-folio-assistant-trigger
        data-assistant-busy={config.busy ? "true" : undefined}
        data-assistant-unread={config.unread ? "true" : undefined}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? panelId : undefined}
        aria-label={floating ? (config.chatSlot ? "打开独立调度副驾" : "打开组件助手") : "打开悬浮助手"}
        title={hasChat
          ? assistantTitle
          : floating
            ? `组件助手${outputCount ? ` · 已收藏 ${outputCount} 条输出` : "（速记 · 收藏输出 · 快捷指令）"}`
            : "底部悬浮助手（速览 · 快捷指令 · AI 迭代）"}
        style={floating ? {
          width: ASSISTANT_TRIGGER_SIZE,
          height: ASSISTANT_TRIGGER_SIZE,
          left: `${x * 100}%`,
          top: `${y * 100}%`,
          transform: `translate(${-x * 100}%, ${-y * 100}%)`,
        } : undefined}
        className={
          floating
            ? `pointer-events-auto absolute z-10 flex max-h-full max-w-full select-none items-center justify-center rounded-xl border text-text transition-[background,border-color,color,transform] duration-150 ease-standard hover:bg-surface ${
                config.onPositionChange ? (dragPosition ? "touch-none cursor-grabbing" : "touch-none cursor-grab") : "cursor-pointer"
              } ${open ? "bg-surface shadow-dropdown" : "bg-background shadow-dropdown"} ${
                config.busy ? "border-accent-teal" : open ? "border-border-strong" : "border-border hover:border-border-strong"
              }`
            : `flex h-6 w-6 cursor-pointer items-center justify-center rounded transition-colors ${
                open ? "bg-surface text-text" : "text-muted hover:bg-surface hover:text-text"
              }`
        }
      >
        <CopilotOrbGlyph size={floating ? 18 : 14} active={open} busy={config.busy} />
        {floating && (config.busy || (config.unread && !open)) && (
          <span aria-hidden="true" className={`pointer-events-none absolute -start-1 -bottom-1 h-2.5 w-2.5 rounded-full border-2 border-background ${
            config.busy ? "bg-accent-green motion-safe:animate-pulse" : "bg-accent-blue"
          }`} />
        )}
        {floating && badgeCount > 0 && (
          <span aria-hidden="true" className="pointer-events-none absolute -end-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full border border-background bg-text px-1 font-mono text-2xs text-background shadow-hairline">
            {badgeCount}
          </span>
        )}
      </button>

      {open && (
        <EscapeScope enabled={open} onEscape={closeAssistant}>
          <div
            ref={panelRef}
            id={panelId}
            role="dialog"
            tabIndex={-1}
            aria-label={floating || hasChat ? assistantTitle : "底部悬浮助手"}
            data-folio-assistant-panel
            data-assistant-wide={isWide ? "true" : "false"}
            onMouseDown={(e) => e.stopPropagation()}
            onPointerDown={floating ? (e) => e.stopPropagation() : undefined}
            onKeyDown={(e) => {
              // Keep editor shortcuts out of the panel but let unhandled Escape reach EscapeScope.
              if (e.key !== "Escape") e.stopPropagation();
            }}
            style={floating ? {
              left: `${x * 100}%`,
              transform: `translateX(${-x * 100}%)`,
              [panelAbove ? "bottom" : "top"]: panelOffset,
              maxHeight: `min(560px, calc(100% - ${panelOffset}))`,
              height: activeTab === "chat" && config.chatSlot ? `min(470px, calc(100% - ${panelOffset}))` : undefined,
            } : undefined}
            className={`flex flex-col overflow-hidden rounded-2xl border border-border bg-background p-3 text-xs text-text shadow-modal outline-none ${
              floating
                ? `orx-component-assistant pointer-events-auto absolute w-full ${isWide ? "max-w-[560px]" : hasChat ? "max-w-[430px]" : "max-w-[390px]"}`
                : "orx-bottom-assistant fixed bottom-5 left-1/2 z-50 max-h-[min(560px,calc(100dvh-2.5rem))] w-[min(540px,calc(100vw-32px))] -translate-x-1/2"
            }`}
          >
            <div className="mb-2 flex shrink-0 items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <CopilotOrbGlyph size={14} active busy={config.busy} />
                <span className="shrink-0 font-medium">{assistantTitle}</span>
                {config.title && (
                  <>
                    <span aria-hidden="true" className="text-muted">·</span>
                    <span className="truncate text-subtext" title={config.title}>{config.title}</span>
                  </>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {config.headerExtra}
                {floating && (hasChat || Boolean(config.orchestrateSlot)) && (
                  <button
                    type="button"
                    data-assistant-wide-toggle
                    aria-label={isWide ? "收窄副驾面板" : "拓宽副驾面板"}
                    onClick={toggleWide}
                    className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-subtext hover:bg-surface hover:text-text"
                  >
                    {isWide ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
                  </button>
                )}
                <button
                  type="button"
                  onClick={closeAssistant}
                  aria-label="关闭助手"
                  className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-subtext hover:bg-surface hover:text-text"
                >
                  <X size={12} />
                </button>
              </div>
            </div>

            {!hasChat && config.summary && (
              <div className="mb-2 line-clamp-2 shrink-0 text-xs leading-relaxed text-subtext">
                {config.summary}
              </div>
            )}

            {!hasChat && config.quickActions && config.quickActions.length > 0 && (
              <div className="mb-2 flex shrink-0 flex-wrap gap-1.5">
                {config.quickActions.map((act) => (
                  <button
                    key={act.id}
                    type="button"
                    onClick={() => {
                      void act.onRun();
                      onToggle();
                    }}
                    className="cursor-pointer rounded-full border border-border-variant bg-surface/65 px-2.5 py-0.5 text-xs text-subtext transition-colors hover:border-border hover:bg-surface hover:text-text"
                  >
                    {act.label}
                  </button>
                ))}
              </div>
            )}

            {tabs.length > 0 && (
              <Tabs.Root value={activeTab} onValueChange={selectTab} className="flex min-h-0 flex-1 flex-col">
                <Tabs.List aria-label="助手功能" className="mb-2 flex w-fit max-w-full shrink-0 items-center gap-0.5 overflow-x-auto rounded-lg border border-border-variant bg-surface p-0.5">
                  {tabs.map(({ id, label }) => (
                    <Tabs.Tab
                      key={id}
                      value={id}
                      type="button"
                      data-assistant-tab={id}
                      className="h-6 shrink-0 cursor-pointer rounded-md px-2 text-2xs whitespace-nowrap text-subtext transition-colors hover:bg-hover-faint hover:text-text data-active:bg-background data-active:font-medium data-active:text-text data-active:shadow-hairline"
                    >
                      {label}
                    </Tabs.Tab>
                  ))}
                </Tabs.List>

                {hasChat && (
                  <Tabs.Panel value="chat" className="flex min-h-0 flex-1 flex-col overflow-hidden">
                    {config.chatSlot}
                  </Tabs.Panel>
                )}

                {Boolean(config.orchestrateSlot) && (
                  <Tabs.Panel value="orchestrate" className="min-h-0 flex-1 overflow-y-auto overscroll-contain pe-0.5">
                    {config.orchestrateSlot}
                  </Tabs.Panel>
                )}

                {scratchpad && (
                  <Tabs.Panel value="scratchpad" className="min-h-0 flex-1 overflow-y-auto overscroll-contain pe-0.5">
                    <textarea
                      spellCheck={false}
                      rows={4}
                      aria-label="组件速记"
                      value={scratchpad.value}
                      placeholder={scratchpad.placeholder || "随手记下结论、待办或下一句想问的话…"}
                      onChange={(e) => scratchpad.onChange(e.currentTarget.value)}
                      onBlur={scratchpad.onCommit}
                      className="orx-ghost-input w-full resize-y rounded-lg border border-border-variant bg-background px-2 py-1.5 text-xs leading-relaxed text-text placeholder:text-muted focus:border-border"
                    />
                    <div className="mt-1 flex items-center justify-between gap-1">
                      {scratchpad.onAppendLatest ? (
                        <button
                          type="button"
                          onClick={scratchpad.onAppendLatest}
                          className="cursor-pointer rounded-md px-2 py-0.5 text-2xs text-subtext hover:bg-surface hover:text-text"
                        >
                          存入最新回复
                        </button>
                      ) : <span />}
                      {scratchpad.onInsert && (
                        <button
                          type="button"
                          disabled={!scratchpad.value.trim()}
                          onClick={insertScratchpad}
                          className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md bg-text px-2 text-2xs font-medium text-background transition-opacity hover:opacity-90 disabled:cursor-default disabled:bg-surface disabled:text-muted"
                        >
                          <Plus size={10.5} />
                          插入笔记
                        </button>
                      )}
                    </div>
                  </Tabs.Panel>
                )}

                {outputs && (
                  <Tabs.Panel value="outputs" className="min-h-0 flex-1 overflow-y-auto overscroll-contain pe-0.5">
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <span className="text-2xs text-muted">按时间倒序 · 最多 20 条</span>
                      {outputs.onSaveLatest && (
                        <button
                          type="button"
                          onClick={outputs.onSaveLatest}
                          className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border border-border-variant bg-background px-2 text-2xs text-subtext hover:border-border hover:text-text"
                        >
                          <Plus size={10.5} />
                          收藏最新回复
                        </button>
                      )}
                    </div>
                    {outputs.items.length === 0 ? (
                      <p className="rounded-lg border border-dashed border-border px-2 py-3 text-center text-2xs text-muted">
                        还没有收藏。点上方按钮，把本次对话的最新回复存进来。
                      </p>
                    ) : (
                      <div className={`flex flex-col gap-1 ${!hasChat ? "max-h-40 overflow-y-auto pe-0.5" : ""}`}>
                        {outputs.items.map((item) => (
                          <div key={item.id} className="rounded-lg border border-border-variant/70 bg-background/80 px-2 py-1.5">
                            <p className="line-clamp-2 text-2xs leading-relaxed text-text">{item.text}</p>
                            <div className="mt-1 flex items-center justify-between gap-1">
                              <span className="truncate font-mono text-2xs text-muted">
                                {item.createdAt
                                  ? new Date(item.createdAt).toLocaleString(undefined, {
                                      month: "numeric",
                                      day: "numeric",
                                      hour: "2-digit",
                                      minute: "2-digit",
                                    })
                                  : ""}
                              </span>
                              <span className="flex shrink-0 items-center gap-0.5">
                                <button
                                  type="button"
                                  aria-label="复制这条收藏"
                                  title="复制"
                                  onClick={() => void copyToClipboard(item.text)}
                                  className="flex h-5 w-5 cursor-pointer items-center justify-center rounded text-muted hover:bg-surface hover:text-text"
                                >
                                  <Copy size={10.5} />
                                </button>
                                {outputs.onInsert && (
                                  <button
                                    type="button"
                                    aria-label="把这条收藏插入笔记"
                                    title="插入笔记"
                                    onClick={() => {
                                      outputs.onInsert?.(item.text);
                                      onToggle();
                                    }}
                                    className="flex h-5 w-5 cursor-pointer items-center justify-center rounded text-muted hover:bg-surface hover:text-text"
                                  >
                                    <Plus size={10.5} />
                                  </button>
                                )}
                                {outputs.onDelete && (
                                  <button
                                    type="button"
                                    aria-label="删除这条收藏"
                                    title="删除"
                                    onClick={() => outputs.onDelete?.(item.id)}
                                    className="flex h-5 w-5 cursor-pointer items-center justify-center rounded text-muted hover:bg-surface hover:text-accent-red"
                                  >
                                    <Trash2 size={10.5} />
                                  </button>
                                )}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </Tabs.Panel>
                )}
              </Tabs.Root>
            )}

            {!hasChat && config.onSubmitPrompt && (
              <div className={`flex shrink-0 items-center gap-2 rounded-xl border border-border-variant bg-surface/50 px-3 py-1.5 focus-within:border-border focus-within:bg-background ${tabs.length > 0 ? "mt-2" : ""}`}>
                <input
                  ref={inputRef}
                  spellCheck={false}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      void handleSubmit();
                    }
                  }}
                  placeholder={config.placeholder || "向助手下达指令… (Enter)"}
                  className="orx-ghost-input min-w-0 flex-1 text-xs text-text placeholder:text-muted"
                />
                <button
                  type="button"
                  disabled={submitting || !draft.trim()}
                  onClick={() => void handleSubmit()}
                  aria-label="发送助手指令"
                  className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-0.5 rounded-md bg-text px-2 text-xs font-medium text-background transition-colors disabled:cursor-default disabled:bg-surface disabled:text-muted"
                >
                  <span>发送</span>
                  <CornerDownLeft size={10.5} />
                </button>
              </div>
            )}
          </div>
        </EscapeScope>
      )}
    </>
  );

  return floating ? (
    <div ref={hostRef} className="pointer-events-none absolute inset-1.5 z-30">
      {controls}
    </div>
  ) : controls;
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
  showHierarchyActions = true,
  blockId,
  showOpenBlockTabButton = true,
  pinActions,
  onTogglePinActions,
  showPinButton = true,
  hideActions = false,
  forceShowActions = false,
  assistant,
  headerLeft,
  headerActions,
  headerActionsEnd,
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
  showHierarchyActions?: boolean;
  blockId?: string;
  showOpenBlockTabButton?: boolean;
  pinActions: boolean;
  onTogglePinActions: () => void;
  showPinButton?: boolean;
  hideActions?: boolean;
  forceShowActions?: boolean;
  assistant?: FolioAssistantConfig;
  headerLeft: React.ReactNode;
  headerActions?: React.ReactNode;
  headerActionsEnd?: React.ReactNode;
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
  const toggleAssistant = useCallback(() => setAssistantOpen((v) => !v), []);
  const bodyAssistant = assistant?.variant === "floating" && isOpen && (
    <FolioHoverAssistant config={assistant} open={assistantOpen} onToggle={toggleAssistant} />
  );

  const hierarchyInfo =
    showHierarchyActions && hierarchyEditor && blockId
      ? getBlockHierarchyInfo(hierarchyEditor.document as unknown as NoteBlockLike[], blockId)
      : null;

  useEffect(() => {
    if (isOpen && !everOpened) setEverOpened(true);
  }, [everOpened, isOpen]);

  const assistantVisible = assistant?.variant === "floating" ? isOpen : !hideActions;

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
      onDragStart={(e) => {
        if (e.target === e.currentTarget) e.preventDefault();
      }}
      onKeyDown={handleCapsuleKeyDown}
      style={!fullscreen ? centeredResizableWidthStyle(effectiveWidthPx) : undefined}
      {...dataAttributes}
      className={
        fullscreen
          ? `fixed inset-3 z-50 flex flex-col overflow-hidden rounded-xl border border-border bg-background p-4 shadow-modal outline-none ${className}`
          : `group/capsule relative min-w-0 bg-transparent outline-none ${
              !collapsed || Boolean(subHeader) ? "my-1" : "my-0"
            } ${effectiveWidthPx > 0 ? "" : "w-full"} ${className}`
      }
      contentEditable={false}
    >
      <EscapeScope
        enabled={fullscreen && !(assistant && assistantOpen && assistantVisible)}
        onEscape={onToggleFullscreen}
      />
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
            {assistant && assistant.variant !== "floating" && (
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
                    className="me-0.5 rounded bg-surface px-1 py-0.2 font-mono text-2xs text-subtext"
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
            {showOpenBlockTabButton && !fullscreen && <OpenBlockTabButton blockId={blockId} />}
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
            {headerActionsEnd}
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
            {bodyAssistant}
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
                  {bodyAssistant}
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
