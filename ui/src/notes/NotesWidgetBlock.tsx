import { useCallback, useContext, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createReactBlockSpec } from "@blocknote/react";
import { Menu } from "@base-ui/react/menu";
import {
  Blocks,
  Check,
  Code2,
  Copy,
  CornerDownLeft,
  GitBranch,
  ListFilter,
  ListTree,
  MessageSquareText,
  MoreHorizontal,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import { copyToClipboard } from "../clipboard";
import { MenuItem, showAlert } from "../components/ui";
import { WorkspaceDomContext } from "../WorkspaceDom";
import { useWorkspace } from "../workspace";
import BugLedgerPane from "./BugLedgerPane";
import {
  BUG_PRIORITIES, BUG_STATUSES, hasBugFilters, parseBugViewState, serializeBugViewState, tagsFor, toggleBugTagFilter, updateTaskProps,
  type UpdateTaskIssues, type BugFilters, type BugIssue, type BugViewState,
} from "./bugLedgerModel";
import PaperListPane from "./PaperListPane";
import { PAPER_PRIORITIES, PAPER_STATUSES, hasPaperFilters, paperTagsFor, updatePaperListProps, type PaperFilters, type PaperItem, type UpdatePaperItems } from "./paperListModel";
import { FolioCapsule, useCapsulePinActions } from "./FolioCapsule";
import { NotesHostContext } from "./NotesContext";
import { CapsuleIconButton, LatexFigureCaption, OpenBlockTabButton } from "./NotesUiPrimitives";
import { startSymmetricalResize } from "./resizeHelpers";
import { saveNoteComponent, useNoteComponents } from "./widgetStore";
import {
  buildCoreNativeBlock,
  buildWidgetSrcDoc,
  CORE_NATIVE_COMPONENTS,
  type NoteComponentEntry,
} from "./widgetTypes";

const BUG_FILTERS_CHANGED = "orx:notes-bug-filters-changed";
const transientBugFilters = new Map<string, string>();

function readBugFilters(key: string): string {
  if (typeof window === "undefined") return "{}";
  try {
    return transientBugFilters.get(key) ?? window.localStorage.getItem(key) ?? "{}";
  } catch {
    return transientBugFilters.get(key) ?? "{}";
  }
}

function parseBugFilters(raw: string): BugFilters {
  try {
    const stored = JSON.parse(raw) as Partial<Record<keyof BugFilters, unknown>> | null;
    return {
      statuses: Array.isArray(stored?.statuses) ? stored.statuses : undefined,
      priorities: Array.isArray(stored?.priorities) ? stored.priorities : undefined,
      tags: Array.isArray(stored?.tags) ? stored.tags : undefined,
    };
  } catch {
    return {};
  }
}

const PAPER_FILTERS_CHANGED = "orx:notes-paper-filters-changed";
const transientPaperFilters = new Map<string, string>();

function readPaperFilters(key: string): string {
  if (typeof window === "undefined") return "{}";
  try {
    return transientPaperFilters.get(key) ?? window.localStorage.getItem(key) ?? "{}";
  } catch {
    return transientPaperFilters.get(key) ?? "{}";
  }
}

function parsePaperFilters(raw: string): PaperFilters {
  try {
    const stored = JSON.parse(raw) as Partial<Record<keyof PaperFilters, unknown>> | null;
    return {
      statuses: Array.isArray(stored?.statuses) ? stored.statuses : undefined,
      priorities: Array.isArray(stored?.priorities) ? stored.priorities : undefined,
      tags: Array.isArray(stored?.tags) ? stored.tags : undefined,
    };
  } catch {
    return {};
  }
}

function useBugFilters(key: string | null) {
  const getSnapshot = useCallback(() => key ? readBugFilters(key) : "{}", [key]);
  const subscribe = useCallback((notify: () => void) => {
    if (!key) return () => {};
    const onStorage = (event: StorageEvent) => {
      if (event.key === key || event.key === null) {
        transientBugFilters.delete(key);
        notify();
      }
    };
    const onChange = (event: Event) => {
      if ((event as CustomEvent<string>).detail === key) notify();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(BUG_FILTERS_CHANGED, onChange);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(BUG_FILTERS_CHANGED, onChange);
    };
  }, [key]);
  const raw = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const filters = useMemo(() => parseBugFilters(raw), [raw]);
  const setFilters = useCallback((update: (current: BugFilters) => BugFilters) => {
    if (!key) return;
    const next = update(parseBugFilters(readBugFilters(key)));
    const serialized = hasBugFilters(next) ? JSON.stringify(next) : "{}";
    try {
      if (serialized === "{}") window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, serialized);
      transientBugFilters.delete(key);
    } catch {
      transientBugFilters.set(key, serialized);
    }
    window.dispatchEvent(new CustomEvent(BUG_FILTERS_CHANGED, { detail: key }));
  }, [key]);
  return [filters, setFilters] as const;
}

const BUG_VIEW_CHANGED = "orx:notes-bug-view-changed";
const transientBugView = new Map<string, string>();

function readBugView(key: string | null): string {
  if (!key || typeof window === "undefined") return "";
  try {
    return transientBugView.get(key) ?? window.localStorage.getItem(key) ?? "";
  } catch {
    return transientBugView.get(key) ?? "";
  }
}

function useBugViewState(key: string | null) {
  const getSnapshot = useCallback(() => readBugView(key), [key]);
  const subscribe = useCallback((notify: () => void) => {
    if (!key) return () => {};
    const onStorage = (event: StorageEvent) => {
      if (event.key === key || event.key === null) {
        transientBugView.delete(key);
        notify();
      }
    };
    const onChange = (event: Event) => {
      if ((event as CustomEvent<string>).detail === key) notify();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(BUG_VIEW_CHANGED, onChange);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(BUG_VIEW_CHANGED, onChange);
    };
  }, [key]);
  const raw = useSyncExternalStore(subscribe, getSnapshot, () => "");
  const viewState = useMemo(() => parseBugViewState(raw), [raw]);
  const patchViewState = useCallback((patch: Partial<BugViewState>) => {
    if (!key) return;
    const next = serializeBugViewState({ ...parseBugViewState(readBugView(key)), ...patch });
    try {
      window.localStorage.setItem(key, next);
      transientBugView.delete(key);
    } catch {
      transientBugView.set(key, next);
    }
    window.dispatchEvent(new CustomEvent(BUG_VIEW_CHANGED, { detail: key }));
  }, [key]);
  return [viewState, patchViewState] as const;
}

const BUG_VIEW_MODES = [
  { mode: "list", label: "列表", title: "列表视图", Icon: ListTree },
  { mode: "mindmap", label: "导图", title: "思维导图", Icon: GitBranch },
] as const;

function usePaperFilters(key: string | null) {
  const getSnapshot = useCallback(() => key ? readPaperFilters(key) : "{}", [key]);
  const subscribe = useCallback((notify: () => void) => {
    if (!key) return () => {};
    const onStorage = (event: StorageEvent) => {
      if (event.key === key || event.key === null) {
        transientPaperFilters.delete(key);
        notify();
      }
    };
    const onChange = (event: Event) => {
      if ((event as CustomEvent<string>).detail === key) notify();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(PAPER_FILTERS_CHANGED, onChange);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(PAPER_FILTERS_CHANGED, onChange);
    };
  }, [key]);
  const raw = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const filters = useMemo(() => parsePaperFilters(raw), [raw]);
  const setFilters = useCallback((update: (current: PaperFilters) => PaperFilters) => {
    if (!key) return;
    const next = update(parsePaperFilters(readPaperFilters(key)));
    const serialized = hasPaperFilters(next) ? JSON.stringify(next) : "{}";
    try {
      if (serialized === "{}") window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, serialized);
      transientPaperFilters.delete(key);
    } catch {
      transientPaperFilters.set(key, serialized);
    }
    window.dispatchEvent(new CustomEvent(PAPER_FILTERS_CHANGED, { detail: key }));
  }, [key]);
  return [filters, setFilters] as const;
}

function resolveNotesTheme(hostEl: HTMLElement | null): { dark: boolean; vars: Record<string, string> } {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return {
      dark: false,
      vars: {
        "--bg": "#ffffff",
        "--surface": "#f6f6f4",
        "--panel": "#ededeb",
        "--text": "#161615",
        "--subtext": "#595955",
        "--muted": "#8f8f8a",
        "--border": "#dfdfd9",
        "--accent": "#161615",
      },
    };
  }
  const rootEl = hostEl?.closest<HTMLElement>(".orx-notes-root") ?? document.documentElement;
  const surfaceAttr = rootEl.getAttribute("data-notes-surface");
  const dark =
    surfaceAttr === "dark" ||
    (!surfaceAttr &&
      (document.documentElement.classList.contains("dark") ||
        document.documentElement.getAttribute("data-theme") === "dark"));

  const cs = getComputedStyle(rootEl);
  const pick = (names: string[], fallback: string) => {
    for (const n of names) {
      const v = cs.getPropertyValue(n).trim();
      if (v) return v;
    }
    return fallback;
  };
  return {
    dark,
    vars: {
      "--bg": pick(["--base", "--background", "--bg"], dark ? "#181818" : "#ffffff"),
      "--surface": pick(["--surface"], dark ? "#202020" : "#f6f6f4"),
      "--panel": pick(["--panel"], dark ? "#2b2b2b" : "#ededeb"),
      "--text": pick(["--text"], dark ? "#dcdcdc" : "#161615"),
      "--subtext": pick(["--subtext"], dark ? "#9e9e9e" : "#595955"),
      "--muted": pick(["--muted"], "#8f8f8a"),
      "--border": pick(["--border", "--border-variant"], dark ? "#404040" : "#dfdfd9"),
      "--accent": pick(["--primary", "--accent-blue"], dark ? "#dcdcdc" : "#161615"),
    },
  };
}

function parsePropsObject(raw: string, fallback: Record<string, unknown>): Record<string, unknown> {
  if (!raw || !raw.trim()) return { ...fallback };
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return { ...fallback, ...(parsed as Record<string, unknown>) };
    }
  } catch {
    // Fall back to defaults on malformed JSON
  }
  return { ...fallback };
}

export function SandboxedWidgetFrame({
  entry,
  propsObj,
  editable,
  forcedHeightPx = 0,
  minHeight = 68,
  onAutoHeight,
  onPatchProps,
}: {
  entry: NoteComponentEntry;
  propsObj: Record<string, unknown>;
  editable: boolean;
  forcedHeightPx?: number;
  minHeight?: number;
  onAutoHeight?: (h: number) => void;
  onPatchProps?: (patch: Record<string, unknown>) => void;
}) {
  const instanceId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [autoHeight, setAutoHeight] = useState<number>(
    Math.max(minHeight, entry.manifest.defaultHeight ?? 180),
  );

  const latestPropsRef = useRef(propsObj);
  latestPropsRef.current = propsObj;
  const onPatchPropsRef = useRef(onPatchProps);
  onPatchPropsRef.current = onPatchProps;
  const onAutoHeightRef = useRef(onAutoHeight);
  onAutoHeightRef.current = onAutoHeight;
  const initialPropsRef = useRef(propsObj);

  const srcDoc = useMemo(() => {
    initialPropsRef.current = latestPropsRef.current;
    const theme = resolveNotesTheme(wrapRef.current);
    return buildWidgetSrcDoc({
      code: entry.code,
      dark: theme.dark,
      themeVars: theme.vars,
      initialProps: initialPropsRef.current,
      editable,
      instanceId,
    });
  }, [entry.code, entry.manifest.id, entry.manifest.updatedAt, editable, instanceId]);

  // Sync Notes surface theme (`paper` / `warm` / `dark`) immediately on mount & changes
  useEffect(() => {
    if (typeof document === "undefined") return;
    const pushTheme = () => {
      const theme = resolveNotesTheme(wrapRef.current);
      iframeRef.current?.contentWindow?.postMessage(
        { type: "orx-widget-theme", instanceId, dark: theme.dark, vars: theme.vars },
        "*",
      );
    };
    const notesRoot = wrapRef.current?.closest(".orx-notes-root");
    const obs = new MutationObserver(pushTheme);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme"] });
    if (notesRoot) {
      obs.observe(notesRoot, { attributes: true, attributeFilter: ["data-notes-surface"] });
    }
    const timer = window.setTimeout(pushTheme, 60);
    return () => {
      obs.disconnect();
      window.clearTimeout(timer);
    };
  }, [instanceId, srcDoc]);

  useEffect(() => {
    iframeRef.current?.contentWindow?.postMessage(
      { type: "orx-widget-props", instanceId, props: propsObj },
      "*",
    );
  }, [instanceId, propsObj]);

  const isBugListFrame = entry.manifest.id === "bug-ledger";

  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (ev.source !== iframeRef.current?.contentWindow) return;
      const msg = ev.data;
      if (
        isBugListFrame && msg?.type === "orx-bug-copy" &&
        typeof msg.requestId === "number" && typeof msg.text === "string" && msg.text.length <= 48000
      ) {
        const frame = iframeRef.current?.contentWindow;
        const copied = navigator.userActivation?.isActive === false
          ? Promise.resolve(false)
          : copyToClipboard(msg.text);
        void copied.then((ok) => frame?.postMessage({ type: "orx-bug-copy-result", requestId: msg.requestId, ok }, "*"));
        return;
      }
      if (!msg || typeof msg !== "object" || msg.instanceId !== instanceId) return;
      if (msg.type === "orx-widget-resize" && typeof msg.height === "number") {
        const clamped = Math.min(1100, Math.max(minHeight, Math.ceil(msg.height)));
        setAutoHeight((prev) => (Math.abs(prev - clamped) > 1 ? clamped : prev));
        onAutoHeightRef.current?.(clamped);
      } else if (msg.type === "orx-widget-set-props" && msg.patch && typeof msg.patch === "object") {
        onPatchPropsRef.current?.(msg.patch as Record<string, unknown>);
      } else if (msg.type === "orx-widget-toast" && typeof msg.message === "string") {
        const kind = msg.kind === "error" || msg.kind === "success" ? msg.kind : "info";
        showAlert(msg.message, kind);
      } else if (msg.type === "orx-widget-open-url" && typeof msg.url === "string") {
        if (/^https?:\/\//i.test(msg.url)) {
          window.open(msg.url, "_blank", "noopener,noreferrer");
        }
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [instanceId, isBugListFrame, minHeight]);

  const displayHeight = forcedHeightPx > 0 ? forcedHeightPx : autoHeight;

  return (
    <div ref={wrapRef} className="w-full">
      <iframe
        ref={iframeRef}
        title={entry.manifest.name || entry.manifest.id}
        sandbox="allow-scripts allow-modals"
        srcDoc={srcDoc}
        style={{ height: `${displayHeight}px` }}
        className="block w-full border-0 bg-transparent"
      />
    </div>
  );
}

/**
 * AI-Iterative Custom Note Component Block (`widget`):
 * - Width & Height resizable (symmetrical centered width + scroll-locked bottom height!)
 * - Fullscreen mode (`Maximize2` / `Esc`)
 * - 1-click AI Iterative Refinement (`Sparkles` — sends iterative MCP modification request straight to OpenResearch AI chat or clipboard!)
 * - Centered LaTeX `Fig. N` academic caption support
 */
export const createWidgetBlock = createReactBlockSpec(
  {
    type: "widget",
    propSchema: {
      componentId: { default: "" },
      propsJson: { default: "{}" },
      caption: { default: "" },
      collapsed: { default: false },
      widthPx: { default: 0 },
      heightPx: { default: 0 },
    },
    content: "none",
  },
  {
    render: (props) => {
      const workspace = useWorkspace();
      const host = useContext(NotesHostContext);
      const { portalContainer } = useContext(WorkspaceDomContext);
      const { components } = useNoteComponents();

      const componentId = props.block.props.componentId.trim();
      const rawPropsJson = props.block.props.propsJson;
      const storedCaption = props.block.props.caption;
      const storedWidthPx = props.block.props.widthPx;
      const storedHeightPx = props.block.props.heightPx;
      const editable = props.editor.isEditable;
      const [localCollapsed, setLocalCollapsed] = useState(Boolean(props.block.props.collapsed));
      const [pinActions, togglePinActions] = useCapsulePinActions();

      useEffect(() => {
        setLocalCollapsed(Boolean(props.block.props.collapsed));
      }, [props.block.props.collapsed]);

      const toggleCollapsed = useCallback(() => {
        const next = !localCollapsed;
        setLocalCollapsed(next);
        if (editable) {
          props.editor.updateBlock(props.block, { props: { collapsed: next } });
        }
      }, [editable, localCollapsed, props.block, props.editor]);

      const entry = useMemo(
        () =>
          components.find((c) => c.manifest.id === componentId) ??
          (componentId === "opencode-storyboard"
            ? components.find((c) => c.manifest.id === "video-storyboard") ?? null
            : null),
        [components, componentId],
      );

      const parsedProps = useMemo(
        () => parsePropsObject(rawPropsJson, entry?.manifest.defaultProps ?? {}),
        [rawPropsJson, entry?.manifest.defaultProps],
      );

      const isBugList = componentId === "bug-ledger";
      const { onUpdateTaskIssues } = host;
      const canEditTasks = editable || Boolean(onUpdateTaskIssues);
      const bugTags = useMemo(() => {
        if (!isBugList || !Array.isArray(parsedProps.issues)) return [];
        return [...new Set((parsedProps.issues as BugIssue[]).flatMap(tagsFor))].sort((a, b) => a.localeCompare(b));
      }, [isBugList, parsedProps.issues]);
      const bugFilterKey = isBugList
        ? `orx:notes-bug-filters:${JSON.stringify([host.currentNoteId ?? null, props.block.id])}`
        : null;
      const bugLayoutKey = isBugList
        ? `orx:notes-bug-layout:${JSON.stringify([host.currentNoteId ?? null, props.block.id])}`
        : null;
      const bugViewKey = isBugList
        ? `orx:notes-bug-view:${JSON.stringify([host.currentNoteId ?? null, props.block.id])}`
        : null;
      const [bugViewState, patchBugViewState] = useBugViewState(bugViewKey);
      const [bugFilters, setBugFilters] = useBugFilters(bugFilterKey);
      const [bugCreateRequest, setBugCreateRequest] = useState<number | null>(null);
      const bugRequestCounter = useRef(0);
      const filters = useMemo<BugFilters>(() => ({
        ...bugFilters,
        tags: bugFilters.tags?.filter((tag) => tag === null || bugTags.includes(tag)),
      }), [bugFilters, bugTags]);
      const bugFiltering = hasBugFilters(filters);
      const resetBugFilters = useCallback(() => setBugFilters(() => ({})), [setBugFilters]);
      const toggleBugFilter = useCallback((category: "statuses" | "priorities" | "tags", value: string | null) => {
        setBugFilters((current) => {
          if (category === "tags") return toggleBugTagFilter(current, value);
          const values = (current[category] ?? []) as (string | null)[];
          const next = values.includes(value) ? values.filter((entry) => entry !== value) : [...values, value];
          return { ...current, [category]: next } as BugFilters;
        });
      }, [setBugFilters]);
      const consumeBugCreateRequest = useCallback((id: number) => {
        setBugCreateRequest((request) => request === id ? null : request);
      }, []);
      const updateBugIssues = useCallback((update: UpdateTaskIssues) => {
        if (onUpdateTaskIssues) {
          onUpdateTaskIssues(props.block.id, update);
          return;
        }
        if (!editable) return;
        const current = props.editor.getBlock(props.block.id);
        if (!current || current.type !== "widget" || current.props.componentId !== "bug-ledger") return;
        props.editor.updateBlock(current, {
          props: { propsJson: updateTaskProps(current.props.propsJson, update) },
        });
      }, [editable, onUpdateTaskIssues, props.block.id, props.editor]);

      const isPaperList = componentId === "paper-list";
      const { onUpdatePaperItems } = host;
      const canEditPapers = editable || Boolean(onUpdatePaperItems);
      const paperTags = useMemo(() => {
        if (!isPaperList || !Array.isArray(parsedProps.items)) return [];
        return [...new Set((parsedProps.items as PaperItem[]).flatMap(paperTagsFor))].sort((a, b) => a.localeCompare(b));
      }, [isPaperList, parsedProps.items]);
      const paperFilterKey = isPaperList
        ? `orx:notes-paper-filters:${JSON.stringify([host.currentNoteId ?? null, props.block.id])}`
        : null;
      const paperLayoutKey = isPaperList
        ? `orx:notes-paper-layout:${JSON.stringify([host.currentNoteId ?? null, props.block.id])}`
        : null;
      const [paperFilters, setPaperFilters] = usePaperFilters(paperFilterKey);
      const [paperCreateRequest, setPaperCreateRequest] = useState<number | null>(null);
      const [moreMenuOpen, setMoreMenuOpen] = useState(false);
      const moreMenuRef = useRef<HTMLDivElement>(null);
      const moreMenuId = useId();
      useEffect(() => {
        if (!moreMenuOpen) return;
        const menu = moreMenuRef.current;
        if (!menu) return;
        const owner = menu.ownerDocument;
        const closeOnOutsidePointerDown = (event: PointerEvent) => {
          if (event.target instanceof Node && !menu.contains(event.target)) {
            setMoreMenuOpen(false);
          }
        };
        owner.addEventListener("pointerdown", closeOnOutsidePointerDown, true);
        return () => owner.removeEventListener("pointerdown", closeOnOutsidePointerDown, true);
      }, [moreMenuOpen]);
      const paperRequestCounter = useRef(0);
      const papersFilters = useMemo<PaperFilters>(() => ({
        ...paperFilters,
        tags: paperFilters.tags?.filter((tag) => tag === null || paperTags.includes(tag)),
      }), [paperFilters, paperTags]);
      const paperFiltering = hasPaperFilters(papersFilters);
      const resetPaperFilters = useCallback(() => setPaperFilters(() => ({})), [setPaperFilters]);
      const togglePaperFilter = useCallback((category: "statuses" | "priorities" | "tags", value: string | null) => {
        setPaperFilters((current) => {
          const values = (current[category] ?? []) as (string | null)[];
          const next = values.includes(value) ? values.filter((entry) => entry !== value) : [...values, value];
          return { ...current, [category]: next } as PaperFilters;
        });
      }, [setPaperFilters]);
      const consumePaperCreateRequest = useCallback((id: number) => {
        setPaperCreateRequest((request) => request === id ? null : request);
      }, []);
      const updatePaperItems = useCallback((update: UpdatePaperItems) => {
        if (onUpdatePaperItems) {
          onUpdatePaperItems(props.block.id, update);
          return;
        }
        if (!editable) return;
        const current = props.editor.getBlock(props.block.id);
        if (!current || current.type !== "widget" || current.props.componentId !== "paper-list") return;
        props.editor.updateBlock(current, {
          props: { propsJson: updatePaperListProps(current.props.propsJson, update) },
        });
      }, [editable, onUpdatePaperItems, props.block.id, props.editor]);

      const [drawer, setDrawer] = useState<"none" | "iterate" | "props" | "code">("none");
      const [iteratePrompt, setIteratePrompt] = useState("");
      const [sendingIterate, setSendingIterate] = useState(false);
      const [propsDraft, setPropsDraft] = useState("");
      const [propsError, setPropsError] = useState<string | null>(null);
      const [codeDraft, setCodeDraft] = useState("");
      const [savingCode, setSavingCode] = useState(false);
      const [fullscreen, setFullscreen] = useState(false);
      const [editingCaption, setEditingCaption] = useState(false);
      const [dragWidthPx, setDragWidthPx] = useState<number | null>(null);
      const [dragHeightPx, setDragHeightPx] = useState<number | null>(null);
      const [measuredAutoH, setMeasuredAutoH] = useState(180);

      const boxRef = useRef<HTMLDivElement>(null);

      const handlePatchProps = useCallback(
        (patch: Record<string, unknown>) => {
          if (!editable) return;
          const merged = { ...parsedProps, ...patch };
          props.editor.updateBlock(props.block, {
            props: { propsJson: JSON.stringify(merged) },
          });
        },
        [editable, parsedProps, props.block, props.editor],
      );

      const buildMcpIterateInstruction = useCallback(
        (userReq: string) => {
          const req = userReq.trim() || "优化此组件的学术图表排版与交互细节";
          return [
            `请通过 openresearch-notes MCP 迭代修改当前笔记中的组件：`,
            `- 组件 ID: \`${componentId}\`（版本 ${entry?.manifest.version ?? "1.0.0"}）`,
            `- 笔记块 ID: \`${props.block.id}\``,
            `- 修改需求: ${req}`,
            `请先调用 \`get_component\` 与 \`get_note\` 查看当前源码与实例数据，再用 \`create_or_update_component\`（改组件源码/样式）或 \`update_widget_in_note\`（改当前块实例数据）热更新。`,
          ].join("\n");
        },
        [componentId, entry?.manifest.version, props.block.id],
      );

      const handleSendIterateToAi = useCallback(async () => {
        const text = buildMcpIterateInstruction(iteratePrompt);
        if (host.currentSessionId) {
          setSendingIterate(true);
          try {
            await workspace.api.sendChatMessage(host.currentSessionId, text, {});
            void workspace.queries.refreshChatMessages(host.currentSessionId).catch(() => {});
            setIteratePrompt("");
            setDrawer("none");
            showAlert("已发送给当前 OpenResearch 对话，AI 修改后将自动热更新此组件", "success");
            return;
          } catch {
            // Fall back to clipboard if sending fails
          } finally {
            setSendingIterate(false);
          }
        }
        await copyToClipboard(text);
        setDrawer("none");
        showAlert("已复制 MCP 迭代指令，粘贴给任意 AI 代理即可热更新此组件", "success");
      }, [buildMcpIterateInstruction, host.currentSessionId, iteratePrompt, workspace.api, workspace.queries]);

      const handleStartResize = useCallback(
        (axis: "left" | "right" | "height", event: React.PointerEvent<HTMLDivElement>) => {
          if (!editable) return;
          startSymmetricalResize({
            event,
            boxEl: boxRef.current,
            axis,
            minWidth: 240,
            minHeight: 80,
            maxHeight: 960,
            initialHeight: storedHeightPx > 0 ? storedHeightPx : measuredAutoH,
            onWidthPreview: setDragWidthPx,
            onHeightPreview: setDragHeightPx,
            onCommit: ({ widthPx, heightPx, maxWidthPx }) => {
              setDragWidthPx(null);
              setDragHeightPx(null);
              const patch: Partial<{ widthPx: number; heightPx: number }> = {};
              if (widthPx !== undefined) {
                patch.widthPx = Math.abs(widthPx - maxWidthPx) < 10 ? 0 : widthPx;
              }
              if (heightPx !== undefined) {
                patch.heightPx = heightPx;
              }
              props.editor.updateBlock(props.block, { props: patch });
            },
          });
        },
        [editable, measuredAutoH, props.block, props.editor, storedHeightPx],
      );

      const handleSavePropsDraft = useCallback(() => {
        try {
          const parsed = JSON.parse(propsDraft);
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            setPropsError("组件数据必须是 JSON 对象 { ... }");
            return;
          }
          setPropsError(null);
          props.editor.updateBlock(props.block, {
            props: { propsJson: JSON.stringify(parsed) },
          });
          setDrawer("none");
        } catch (err) {
          setPropsError(err instanceof Error ? err.message : "JSON 语法错误");
        }
      }, [props.block, props.editor, propsDraft]);

      const handleSaveCodeDraft = useCallback(async () => {
        if (!entry) return;
        setSavingCode(true);
        try {
          await saveNoteComponent({ manifest: entry.manifest, code: codeDraft });
          setDrawer("none");
          showAlert(`已热更新组件 ${entry.manifest.name}`, "success");
        } catch (err) {
          showAlert(err instanceof Error ? err.message : String(err), "error");
        } finally {
          setSavingCode(false);
        }
      }, [codeDraft, entry]);

      if (!componentId) {
        return (
          <div
            tabIndex={-1}
            contentEditable={false}
            className="orx-widget-block my-2 w-full rounded-md border border-dashed border-border bg-surface/35 p-3 text-xs"
          >
            <div className="mb-2 flex items-center justify-between">
              <span className="flex items-center gap-1.5 font-medium text-text">
                <Blocks size={13} className="text-subtext" />
                <span>选择图表 / 交互组件</span>
              </span>
              <div className="flex items-center gap-1">
              <OpenBlockTabButton blockId={props.block.id} />
                  {editable && (
                    <button
                      type="button"
                      aria-label="移除"
                      onClick={() => props.editor.removeBlocks([props.block])}
                      className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-muted hover:bg-surface hover:text-text"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
            </div>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {CORE_NATIVE_COMPONENTS.map((core) => (
                <button
                  key={core.id}
                  type="button"
                  onClick={() => {
                    const nativeBlock = buildCoreNativeBlock(core.id);
                    if (nativeBlock) {
                      props.editor.updateBlock(props.block, nativeBlock as never);
                    }
                  }}
                  className="flex cursor-pointer items-start gap-2 rounded-md border border-border-variant bg-background p-2 text-start transition-colors hover:border-border hover:bg-surface"
                >
                  <span className="mt-0.5 text-sm leading-none">{core.icon}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 font-medium text-text">
                      <span className="truncate">{core.name}</span>
                      <span className="font-mono text-[10px] text-muted">/{core.slashCommand}</span>
                    </span>
                    <span className="mt-0.5 line-clamp-1 block text-[11px] text-subtext">
                      {core.description}
                    </span>
                  </span>
                </button>
              ))}
              {components.map((comp) => (
                <button
                  key={comp.manifest.id}
                  type="button"
                  onClick={() =>
                    props.editor.updateBlock(props.block, {
                      props: {
                        componentId: comp.manifest.id,
                        propsJson: JSON.stringify(comp.manifest.defaultProps ?? {}),
                      },
                    })
                  }
                  className="flex cursor-pointer items-start gap-2 rounded-md border border-border-variant bg-background p-2 text-start transition-colors hover:border-border hover:bg-surface"
                >
                  <span className="mt-0.5 text-sm leading-none">{comp.manifest.icon || "◇"}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 font-medium text-text">
                      <span className="truncate">{comp.manifest.name}</span>
                      <span className="font-mono text-[10px] text-muted">
                        /{comp.manifest.slashCommand || comp.manifest.id}
                      </span>
                    </span>
                    <span className="mt-0.5 line-clamp-1 block text-[11px] text-subtext">
                      {comp.manifest.description}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        );
      }

      if (!entry) {
        return (
          <div
            tabIndex={-1}
            contentEditable={false}
            className="orx-widget-block my-2 flex items-center justify-between gap-2 rounded-md border border-dashed border-border bg-surface/40 px-3 py-2 text-xs text-subtext"
          >
            <span>
              缺失组件 <code className="font-mono text-text">{componentId}</code>
            </span>
            <div className="flex items-center gap-1">
              <OpenBlockTabButton blockId={props.block.id} />
            {editable && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() =>
                    props.editor.updateBlock(props.block, { props: { componentId: "", propsJson: "{}" } })
                  }
                  className="cursor-pointer rounded border border-border bg-background px-2 py-0.5 text-[11px] text-text hover:bg-surface"
                >
                  重选
                </button>
                <button
                  type="button"
                  aria-label="删除"
                  onClick={() => props.editor.removeBlocks([props.block])}
                  className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-muted hover:text-text"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            )}
            </div>
          </div>
        );
      }

      const activeWidthPx = dragWidthPx ?? storedWidthPx;
      const activeHeightPx = dragHeightPx ?? storedHeightPx;
      const showCaption = Boolean(storedCaption.trim()) || editingCaption;
      const displayHeight = activeHeightPx > 0 ? activeHeightPx : measuredAutoH;

      return (
        <figure
          tabIndex={-1}
          draggable={false}
          onDragStart={(e) => e.preventDefault()}
          contentEditable={false}
          data-widget-component-id={entry.manifest.id}
          className={`orx-widget-block mx-0 w-full min-w-0 outline-none ${localCollapsed ? "my-0" : "my-1"} ${showCaption ? "orx-latex-fig" : ""}`}
        >
          <FolioCapsule
            boxRef={boxRef}
            collapsed={localCollapsed}
            onToggleCollapse={toggleCollapsed}
            fullscreen={fullscreen}
            onToggleFullscreen={() => setFullscreen((v) => !v)}
            hierarchyEditor={editable ? props.editor : undefined}
            showHierarchyActions={!isBugList}
            blockId={props.block.id}
            isFloating={Boolean(host.floatingItemIds?.has(`widget:${props.block.id}`))}
            onFloat={
              host.onPinFloatingItem
                ? () =>
                    host.onPinFloatingItem?.({
                      id: `widget:${props.block.id}`,
                      kind: "widget",
                      title: entry.manifest.name,
                      icon: entry.manifest.icon || "◇",
                      componentId: entry.manifest.id,
                      propsJson: props.block.props.propsJson,
                      sourceNoteId: host.currentNoteId ?? undefined,
                      sourceBlockId: props.block.id,
                      onPatchProps: editable ? handlePatchProps : undefined,
                    })
                : undefined
            }
            pinActions={pinActions}
            onTogglePinActions={togglePinActions}
            forceShowActions={drawer !== "none" || moreMenuOpen}
            widthPx={storedWidthPx}
            dragWidthPx={dragWidthPx}
            dragHeightPx={dragHeightPx}
            resizable={editable}
            onResizeStart={handleStartResize}
            onResetSize={() =>
              props.editor.updateBlock(props.block, { props: { widthPx: 0, heightPx: 0 } })
            }
            sizeLabel={`${dragWidthPx ?? (activeWidthPx > 0 ? activeWidthPx : "Auto")} × ${displayHeight}px`}
            assistant={
              editable && !isBugList
                ? {
                    title: entry.manifest.name,
                    summary: entry.manifest.description || `${entry.manifest.name} (/${entry.manifest.slashCommand || entry.manifest.id})`,
                    placeholder: host.currentSessionId
                      ? "告诉悬浮助手如何迭代此组件… (Enter)"
                      : "输入需求，回车复制 MCP 迭代指令…",
                    quickActions: [
                      {
                        id: "mcp-refine",
                        label: "优化学术排版",
                        onRun: async () => {
                          const text = buildMcpIterateInstruction("优化此组件的学术克制排版与暗/白双主题适配");
                          if (host.currentSessionId) {
                            await workspace.api.sendChatMessage(host.currentSessionId, text, {});
                            showAlert("已发给当前对话执行 MCP 迭代", "success");
                          } else {
                            await copyToClipboard(text);
                            showAlert("已复制 MCP 迭代指令", "success");
                          }
                        },
                      },
                      {
                        id: "open-props",
                        label: "改数据 JSON",
                        onRun: () => {
                          if (localCollapsed) setLocalCollapsed(false);
                          setPropsDraft(JSON.stringify(parsedProps, null, 2));
                          setPropsError(null);
                          setDrawer("props");
                        },
                      },
                    ],
                    onSubmitPrompt: async (prompt) => {
                      const text = buildMcpIterateInstruction(prompt);
                      if (host.currentSessionId) {
                        await workspace.api.sendChatMessage(host.currentSessionId, text, {});
                        void workspace.queries.refreshChatMessages(host.currentSessionId).catch(() => {});
                        showAlert("悬浮助手已将迭代需求发送至当前对话", "success");
                      } else {
                        await copyToClipboard(text);
                        showAlert("已复制 MCP 迭代指令", "success");
                      }
                    },
                  }
                : undefined
            }
            headerLeft={
              <button
                type="button"
                onClick={toggleCollapsed}
                className="orx-capsule-title-btn flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 overflow-hidden text-start text-text"
              >
                <span className="min-w-0 truncate">{entry.manifest.name}</span>
                <Blocks size={11.5} strokeWidth={1.5} className="shrink-0 text-muted/50" />
                <span className="shrink-0 font-mono text-[10px] font-normal text-muted/70">
                  v{entry.manifest.version}
                </span>
              </button>
            }
            headerActions={
              <>
                {isBugList && (
                  <>
                    <div data-bug-view-mode-toggle role="group" aria-label="任务视图" className="flex shrink-0 items-center gap-0.5 rounded-md bg-surface/65 p-0.5">
                      {BUG_VIEW_MODES.map(({ mode, label, title, Icon }) => (
                        <button key={mode} type="button" data-bug-view-mode={mode} aria-pressed={bugViewState.mode === mode}
                          aria-label={title} title={title}
                          className="inline-flex h-5 cursor-pointer items-center gap-1 whitespace-nowrap rounded px-1.5 text-2xs font-medium text-muted transition-colors hover:text-text focus-visible:outline-2 focus-visible:outline-focus aria-pressed:bg-background aria-pressed:text-text aria-pressed:shadow-xs"
                          onClick={() => {
                            if (localCollapsed) toggleCollapsed();
                            patchBugViewState({ mode });
                          }}>
                          <Icon size={11} aria-hidden="true" />{label}
                        </button>
                      ))}
                    </div>
                    <Menu.Root>
                      <Menu.Trigger
                        aria-label="筛选任务"
                        title="筛选任务"
                        className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded transition-colors hover:bg-surface hover:text-text focus-visible:outline-2 focus-visible:outline-focus ${bugFiltering ? "bg-surface text-text" : "text-subtext"}`}
                      >
                        <ListFilter size={12} />
                      </Menu.Trigger>
                      <Menu.Portal container={portalContainer}>
                        <Menu.Positioner side="bottom" align="end" sideOffset={5} className="z-100">
                          <Menu.Popup
                            aria-label="筛选任务"
                            className="option-menu min-w-36 max-h-(--available-height) overflow-y-auto rounded-md border border-border bg-background p-1 shadow-menu outline-none"
                          >
                            {([
                              { category: "statuses", title: "状态", allLabel: "全部状态", selected: (filters.statuses ?? []) as readonly (string | null)[], choices: BUG_STATUSES.map((status) => [status, status]), stored: (value: string) => value },
                              { category: "priorities", title: "优先级", allLabel: "全部优先级", selected: (filters.priorities ?? []) as readonly (string | null)[], choices: [...BUG_PRIORITIES, ["unset", "未设置"]], stored: (value: string) => value },
                              { category: "tags", title: "标签", allLabel: "全部标签", selected: (filters.tags ?? []) as readonly (string | null)[], choices: [...bugTags.map((tag) => ["tag:" + tag, tag]), ["untagged", "无标签"]], stored: (value: string) => value === "untagged" ? null : value.slice(4) },
                            ] as const).map(({ category, title, allLabel, selected, choices, stored }) => (
                              <div key={category}>
                                <div className="flex items-center justify-between gap-2 px-2 pt-1 text-xs text-muted">
                                  <span>{title}</span>
                                  <Menu.Item nativeButton render={<MenuItem size="compact" active={!selected.length} className="h-5 px-1 text-xs" />}
                                    onClick={() => setBugFilters((current) => ({ ...current, [category]: [] }))}>
                                    {allLabel}
                                  </Menu.Item>
                                </div>
                                {choices.map(([key, label]) => (
                                  <Menu.CheckboxItem
                                    key={key}
                                    checked={selected.includes(stored(key))}
                                    onCheckedChange={() => {
                                      toggleBugFilter(category, stored(key));
                                      if (localCollapsed) toggleCollapsed();
                                    }}
                                    nativeButton
                                    render={<MenuItem size="compact" className="justify-between gap-3 data-highlighted:bg-surface" />}
                                  >
                                    <span className="truncate">{label}</span>
                                    <Menu.CheckboxItemIndicator className="shrink-0"><Check size={13} /></Menu.CheckboxItemIndicator>
                                  </Menu.CheckboxItem>
                                ))}
                              </div>
                            ))}
                            {bugFiltering && (
                              <Menu.Item nativeButton render={<MenuItem size="compact" />} onClick={resetBugFilters}>清除筛选</Menu.Item>
                            )}
                          </Menu.Popup>
                        </Menu.Positioner>
                      </Menu.Portal>
                    </Menu.Root>
                    {canEditTasks && (
                      <CapsuleIconButton
                        title="新建任务"
                        ariaLabel="新建任务"
                        onClick={() => {
                          if (localCollapsed) toggleCollapsed();
                          setBugCreateRequest(++bugRequestCounter.current);
                        }}
                      >
                        <Plus size={12} aria-hidden="true" />
                      </CapsuleIconButton>
                    )}
                  </>
                )}
                {isPaperList && (
                  <>
                    <Menu.Root>
                      <Menu.Trigger
                        aria-label="筛选文献"
                        title="筛选文献"
                        className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded transition-colors hover:bg-surface hover:text-text focus-visible:outline-2 focus-visible:outline-focus ${paperFiltering ? "bg-surface text-text" : "text-subtext"}`}
                      >
                        <ListFilter size={12} />
                      </Menu.Trigger>
                      <Menu.Portal container={portalContainer}>
                        <Menu.Positioner side="bottom" align="end" sideOffset={5} className="z-100">
                          <Menu.Popup
                            aria-label="筛选文献"
                            className="option-menu min-w-36 max-h-(--available-height) overflow-y-auto rounded-md border border-border bg-background p-1 shadow-menu outline-none"
                          >
                            {([
                              { category: "statuses", title: "阅读状态", allLabel: "全部状态", selected: (papersFilters.statuses ?? []) as readonly (string | null)[], choices: PAPER_STATUSES.map((status) => [status, status]), stored: (value: string) => value },
                              { category: "priorities", title: "优先级", allLabel: "全部优先级", selected: (papersFilters.priorities ?? []) as readonly (string | null)[], choices: [...PAPER_PRIORITIES, ["unset", "未设置"]], stored: (value: string) => value },
                              { category: "tags", title: "标签", allLabel: "全部标签", selected: (papersFilters.tags ?? []) as readonly (string | null)[], choices: [...paperTags.map((tag) => ["tag:" + tag, tag]), ["untagged", "无标签"]], stored: (value: string) => value === "untagged" ? null : value.slice(4) },
                            ] as const).map(({ category, title, allLabel, selected, choices, stored }) => (
                              <div key={category}>
                                <div className="flex items-center justify-between gap-2 px-2 pt-1 text-xs text-muted">
                                  <span>{title}</span>
                                  <Menu.Item nativeButton render={<MenuItem size="compact" active={!selected.length} className="h-5 px-1 text-xs" />}
                                    onClick={() => setPaperFilters((current) => ({ ...current, [category]: [] }))}>
                                    {allLabel}
                                  </Menu.Item>
                                </div>
                                {choices.map(([key, label]) => (
                                  <Menu.CheckboxItem
                                    key={key}
                                    checked={selected.includes(stored(key))}
                                    onCheckedChange={() => {
                                      togglePaperFilter(category, stored(key));
                                      if (localCollapsed) toggleCollapsed();
                                    }}
                                    nativeButton
                                    render={<MenuItem size="compact" className="justify-between gap-3 data-highlighted:bg-surface" />}
                                  >
                                    <span className="truncate">{label}</span>
                                    <Menu.CheckboxItemIndicator className="shrink-0"><Check size={13} /></Menu.CheckboxItemIndicator>
                                  </Menu.CheckboxItem>
                                ))}
                              </div>
                            ))}
                            {paperFiltering && (
                              <Menu.Item nativeButton render={<MenuItem size="compact" />} onClick={resetPaperFilters}>清除筛选</Menu.Item>
                            )}
                          </Menu.Popup>
                        </Menu.Positioner>
                      </Menu.Portal>
                    </Menu.Root>
                    {canEditPapers && (
                      <CapsuleIconButton
                        title="新建文献专题"
                        className="group w-auto! shrink-0 gap-1 whitespace-nowrap px-1.5 text-xs"
                        onClick={() => {
                          if (localCollapsed) toggleCollapsed();
                          setPaperCreateRequest(++paperRequestCounter.current);
                        }}
                      >
                        <Plus size={12} aria-hidden="true" />
                        <span className="text-subtext group-hover:text-text">新建</span>
                      </CapsuleIconButton>
                    )}
                  </>
                )}
                {editable && (
                  <>
                    <CapsuleIconButton
                      active={drawer === "iterate"}
                      onClick={() => setDrawer((d) => (d === "iterate" ? "none" : "iterate"))}
                      title="让 AI 通过 MCP 持续迭代修改此组件"
                      ariaLabel="AI 迭代组件"
                    >
                      <Wand2 size={12} />
                    </CapsuleIconButton>
                    {!isBugList && (
                      <>
                        <CapsuleIconButton
                          active={drawer === "props"}
                          onClick={() => {
                            if (drawer === "props") setDrawer("none");
                            else {
                              setPropsDraft(JSON.stringify(parsedProps, null, 2));
                              setPropsError(null);
                              setDrawer("props");
                            }
                          }}
                          title="编辑实例数据 (JSON)"
                          ariaLabel="编辑组件数据"
                        >
                          <SlidersHorizontal size={12} />
                        </CapsuleIconButton>
                        <CapsuleIconButton
                          active={drawer === "code"}
                          onClick={() => {
                            if (drawer === "code") setDrawer("none");
                            else {
                              setCodeDraft(entry.code);
                              setDrawer("code");
                            }
                          }}
                          title="编辑组件源码（实时热更新）"
                          ariaLabel="编辑组件源码"
                        >
                          <Code2 size={12} />
                        </CapsuleIconButton>
                        <CapsuleIconButton
                          onClick={() => {
                            if (localCollapsed) setLocalCollapsed(false);
                            setEditingCaption(true);
                          }}
                          title={storedCaption ? "编辑图注" : "添加 LaTeX 图注"}
                          ariaLabel="编辑组件图注"
                        >
                          <MessageSquareText size={12} />
                        </CapsuleIconButton>
                        <CapsuleIconButton
                          onClick={() => props.editor.removeBlocks([props.block])}
                          title="移除组件块"
                          ariaLabel="删除组件块"
                        >
                          <Trash2 size={12} />
                        </CapsuleIconButton>
                      </>
                    )}
                  </>
                )}
              </>
            }
            headerActionsEnd={
              isBugList && editable ? (
                <div
                  ref={moreMenuRef}
                  className="relative"
                  onKeyDown={(e) => {
                    if (e.key === "Tab") e.stopPropagation();
                    if (e.key === "Escape" && moreMenuOpen) {
                      e.stopPropagation();
                      setMoreMenuOpen(false);
                      moreMenuRef.current?.querySelector("button")?.focus();
                    }
                  }}
                >
                  <CapsuleIconButton
                    active={moreMenuOpen}
                    ariaExpanded={moreMenuOpen}
                    ariaControls={moreMenuOpen ? moreMenuId : undefined}
                    onClick={(e) => {
                      e.stopPropagation();
                      setMoreMenuOpen((open) => !open);
                    }}
                    title="组件操作菜单"
                    ariaLabel="更多组件操作"
                  >
                    <MoreHorizontal size={13} />
                  </CapsuleIconButton>
                  {moreMenuOpen && (
                    <div
                      id={moreMenuId}
                      onClick={(e) => e.stopPropagation()}
                      className="absolute end-0 top-7 z-40 w-max min-w-40 rounded-lg border border-border bg-background p-1 text-xs text-text shadow-xl"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setMoreMenuOpen(false);
                          if (drawer === "code") setDrawer("none");
                          else {
                            setCodeDraft(entry.code);
                            setDrawer("code");
                          }
                        }}
                        className="flex h-7 w-full cursor-pointer items-center gap-2 whitespace-nowrap rounded px-2 hover:bg-surface"
                      >
                        <Code2 size={11.5} className="text-subtext" />
                        <span>编辑组件源码</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMoreMenuOpen(false);
                          if (localCollapsed) setLocalCollapsed(false);
                          setEditingCaption(true);
                        }}
                        className="flex h-7 w-full cursor-pointer items-center gap-2 whitespace-nowrap rounded px-2 hover:bg-surface"
                      >
                        <MessageSquareText size={11.5} className="text-subtext" />
                        <span>{storedCaption ? "编辑图注" : "添加 LaTeX 图注"}</span>
                      </button>
                      <div className="my-1 border-t border-border-variant" />
                      <button
                        type="button"
                        onClick={() => {
                          setMoreMenuOpen(false);
                          props.editor.removeBlocks([props.block]);
                        }}
                        className="flex h-7 w-full cursor-pointer items-center gap-2 whitespace-nowrap rounded px-2 text-accent-red hover:bg-surface"
                      >
                        <Trash2 size={11.5} />
                        <span>移除组件块</span>
                      </button>
                    </div>
                  )}
                </div>
              ) : undefined
            }
            footer={
              !localCollapsed ? (
                <LatexFigureCaption
                  value={storedCaption}
                  editable={editable}
                  editing={editingCaption}
                  onEditingChange={setEditingCaption}
                  onCommit={(cleaned) => props.editor.updateBlock(props.block, { props: { caption: cleaned } })}
                  placeholder="输入图表标题（Enter 保存）…"
                  inputAriaLabel="编辑图表标题"
                  className="mt-1.5"
                />
              ) : null
            }
          >
            <div className={fullscreen ? "mx-auto w-full max-w-5xl" : undefined}>
              {isBugList ? (
                <BugLedgerPane
                  data={parsedProps}
                  editable={canEditTasks}
                  dark={resolveNotesTheme(boxRef.current).dark}
                  filters={filters}
                  onResetFilters={resetBugFilters}
                  createRequest={bugCreateRequest}
                  onConsumeCreate={consumeBugCreateRequest}
                  updateIssues={updateBugIssues}
                  layoutKey={bugLayoutKey}
                  viewState={bugViewState}
                  onChangeViewState={patchBugViewState}
                  onToggleTagFilter={(tag) => toggleBugFilter("tags", tag)}
                  heightPx={fullscreen ? 0 : activeHeightPx}
                />
              ) : isPaperList ? (
                <PaperListPane
                  data={parsedProps}
                  editable={canEditPapers}
                  dark={resolveNotesTheme(boxRef.current).dark}
                  filters={papersFilters}
                  onResetFilters={resetPaperFilters}
                  createRequest={paperCreateRequest}
                  onConsumeCreate={consumePaperCreateRequest}
                  updateItems={updatePaperItems}
                  layoutKey={paperLayoutKey}
                  heightPx={fullscreen ? 0 : activeHeightPx}
                />
              ) : (
                <SandboxedWidgetFrame
                  entry={entry}
                  propsObj={parsedProps}
                  editable={editable}
                  forcedHeightPx={fullscreen ? 0 : activeHeightPx}
                  minHeight={fullscreen ? 420 : 64}
                  onAutoHeight={setMeasuredAutoH}
                  onPatchProps={handlePatchProps}
                />
              )}

              {/* AI MCP Iterative Refinement Bar */}
              {drawer === "iterate" && editable && (
                <div
                  onKeyDown={(e) => e.stopPropagation()}
                  className="mt-1.5 flex items-center gap-1.5 rounded-md border border-border bg-surface/75 px-2.5 py-1.5 text-xs"
                >
                  <Wand2 size={13} className="shrink-0 text-subtext" />
                  <input
                    autoFocus
                    value={iteratePrompt}
                    onChange={(e) => setIteratePrompt(e.target.value)}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        void handleSendIterateToAi();
                      } else if (e.key === "Escape") {
                        setDrawer("none");
                      }
                    }}
                    placeholder={`输入迭代要求（如：加误差棒 / 改为折线图 / 调整配色），${host.currentSessionId ? "回车直发当前 AI 对话" : "回车复制 MCP 指令"}…`}
                    className="orx-ghost-input min-w-0 flex-1 text-xs text-text placeholder:text-muted"
                  />
                  <button
                    type="button"
                    onClick={() => void copyToClipboard(buildMcpIterateInstruction(iteratePrompt)).then(() => showAlert("已复制 MCP 迭代指令", "success"))}
                    title="复制 MCP 迭代指令"
                    className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded text-subtext hover:bg-panel hover:text-text"
                  >
                    <Copy size={12} />
                  </button>
                  <button
                    type="button"
                    disabled={sendingIterate}
                    onClick={() => void handleSendIterateToAi()}
                    title={host.currentSessionId ? "发送到当前 OpenResearch 对话" : "复制迭代指令"}
                    className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded bg-text text-background hover:opacity-90 disabled:opacity-45"
                  >
                    <CornerDownLeft size={12} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDrawer("none")}
                    className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded text-muted hover:text-text"
                  >
                    <X size={12} />
                  </button>
                </div>
              )}

              {/* Props JSON Drawer */}
              {drawer === "props" && editable && (
                <div
                  onKeyDown={(e) => e.stopPropagation()}
                  className="mt-1.5 rounded-md border border-border bg-surface/65 p-2.5 text-xs"
                >
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="font-mono text-[11px] text-subtext">props.json</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        title="重置为默认数据"
                        onClick={() => {
                          setPropsDraft(JSON.stringify(entry.manifest.defaultProps ?? {}, null, 2));
                          setPropsError(null);
                        }}
                        className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-subtext hover:bg-background hover:text-text"
                      >
                        <RotateCcw size={11} />
                      </button>
                      <button
                        type="button"
                        title="保存数据"
                        onClick={handleSavePropsDraft}
                        className="flex h-6 w-6 cursor-pointer items-center justify-center rounded bg-text text-background hover:opacity-90"
                      >
                        <Check size={12} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDrawer("none")}
                        className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-muted hover:text-text"
                      >
                        <X size={12} />
                      </button>
                    </div>
                  </div>
                  <textarea
                    rows={6}
                    value={propsDraft}
                    onChange={(e) => setPropsDraft(e.target.value)}
                    className="w-full resize-y rounded border border-border-variant bg-background p-2 font-mono text-[11px] leading-relaxed text-text outline-none focus:border-border"
                  />
                  {propsError && <div className="mt-1 text-[11px] text-accent-red">{propsError}</div>}
                </div>
              )}

              {/* Live Code Drawer */}
              {drawer === "code" && editable && (
                <div
                  onKeyDown={(e) => e.stopPropagation()}
                  className="mt-1.5 rounded-md border border-border bg-surface/65 p-2.5 text-xs"
                >
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="font-mono text-[11px] text-subtext">
                      {entry.manifest.id}/widget.html (v{entry.manifest.version})
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={savingCode}
                        title="保存并热更新"
                        onClick={() => void handleSaveCodeDraft()}
                        className="flex h-6 w-6 cursor-pointer items-center justify-center rounded bg-text text-background hover:opacity-90 disabled:opacity-50"
                      >
                        <Check size={12} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDrawer("none")}
                        className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-muted hover:text-text"
                      >
                        <X size={12} />
                      </button>
                    </div>
                  </div>
                  <textarea
                    rows={10}
                    value={codeDraft}
                    onChange={(e) => setCodeDraft(e.target.value)}
                    className="w-full resize-y rounded border border-border-variant bg-background p-2 font-mono text-[11px] leading-relaxed text-text outline-none focus:border-border"
                  />
                </div>
              )}
            </div>
          </FolioCapsule>
        </figure>
      );
    },
    toExternalHTML: (props) => (
      <div data-widget-component-id={props.block.props.componentId}>
        {`[Component: ${props.block.props.componentId}]`}
      </div>
    ),
  },
);
