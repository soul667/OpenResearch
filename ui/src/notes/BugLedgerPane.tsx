import { useCallback, useContext, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { VALID_LINK_PROTOCOLS } from "@blocknote/core/extensions";
import { zh } from "@blocknote/core/locales";
import { useBlockNoteEditor, useCreateBlockNote } from "@blocknote/react";
import { BlockNoteView } from "@blocknote/shadcn";
import { Check, ChevronDown, ChevronRight, Copy, Flag, GitBranchPlus, Tag } from "lucide-react";
import { Menu } from "@base-ui/react/menu";
import BugLedgerMindMap from "./BugLedgerMindMap";
import { copyToClipboard } from "../clipboard";
import { appendCopyAiPrompt } from "./copyAiPrompt";
import { MenuItem } from "../components/ui";
import { taskLocation } from "../workspaceState";
import { NotesHostContext } from "./NotesContext";
import { WorkspaceDomContext } from "../WorkspaceDom";
import {
  BUG_LAYOUT_LIMITS, BUG_PRIORITIES, BUG_STATUSES, DEFAULT_BUG_LAYOUT, DEFAULT_BUG_VIEW_STATE, bugPriority, bugStatus, buildBugGroups, hasBugFilters, matchesBugFilters, parseBugLayout, resolveBugColumnWidths, tagsFor,
  type BugBranch, type BugFilters, type BugIssue, type BugLayout, type BugMindMapNodeSpec, type BugPriority, type BugStatus, type BugViewState,
} from "./bugLedgerModel";
import { useWorkspace } from "../workspace";
import { CapsuleIconButton, ConfirmDeleteButton } from "./NotesUiPrimitives";
import { releaseNoteCardSelection } from "./blockActionHelpers";
import { uploadNoteMediaFile, type NoteBlockLike } from "./notesStore";

interface BugSelection {
  rootId: string;
  issueId: string;
}

const debugFields = [
  ["reproduction", "复现步骤"],
  ["environment", "环境与版本"],
  ["findings", "排查发现"],
  ["verification", "修复验证"],
] as const;

const statusTone: Record<BugStatus, string> = {
  待处理: "border-border-variant bg-surface/60 text-subtext",
  进行中: "border-accent-blue-border bg-accent-blue-subtle text-accent-blue",
  已修复: "border-border-variant bg-accent-green-subtle text-ink-green",
  已归档: "border-border-variant bg-surface text-muted",
};

const statusDot: Record<BugStatus, string> = {
  待处理: "bg-muted",
  进行中: "bg-accent-blue",
  已修复: "bg-accent-green",
  已归档: "bg-border-strong",
};

function initialBody(issue: BugIssue): NoteBlockLike[] {
  if (Array.isArray(issue.bodyBlocks) && issue.bodyBlocks.length) return issue.bodyBlocks;
  const text = [
    issue.report && issue.report !== issue.title ? issue.report : "",
    ...(issue.notes ?? []),
    ...debugFields.flatMap(([key, label]) => issue.debug?.[key] ? [`${label}：${issue.debug[key]}`] : []),
  ].filter(Boolean);
  return [
    ...text.map((line, index) => ({
      id: `${issue.id}-text-${index}`,
      type: "paragraph",
      content: [{ type: "text", text: line, styles: {} }],
    })),
    ...(issue.evidence ?? []).map(({ src, caption }, index) => ({
      id: `${issue.id}-evidence-${index}`,
      type: "mediaAsset",
      props: { kind: "image", src, caption: caption ?? "", widthPx: 0 },
    })),
  ];
}

function bodyText(blocks: readonly NoteBlockLike[]): string[] {
  const lines: string[] = [];
  const stack = [...blocks].reverse();
  while (stack.length) {
    const block = stack.pop()!;
    const inline = Array.isArray(block.content) ? block.content as { text?: string; content?: { text?: string }[] }[] : [];
    const line = inline.map((part) => part.text ?? part.content?.map((child) => child.text ?? "").join("") ?? "").join("");
    if (line.trim()) lines.push(line);
    if (block.children) stack.push(...[...block.children].reverse());
  }
  return lines;
}

function IssueEditor({ issue, editable, dark, onSave }: {
  issue: BugIssue;
  editable: boolean;
  dark: boolean;
  onSave: (blocks: NoteBlockLike[]) => void;
}) {
  const { schema } = useBlockNoteEditor();
  const body = useMemo(() => initialBody(issue), [issue]);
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
      data-bug-note-editor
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

function IssueTitle({ issue, autofocus, onRename }: {
  issue: BugIssue;
  autofocus: boolean;
  onRename: (value: string) => void;
}) {
  const [value, setValue] = useState(issue.title);
  const skipSave = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (document.activeElement !== input.current) setValue(issue.title);
  }, [issue.title]);
  useEffect(() => {
    if (autofocus) {
      input.current?.focus();
      input.current?.select();
    }
  }, [autofocus]);

  return <input ref={input} aria-label="任务标题" value={value} title={issue.title}
    className="orx-ghost-input min-w-0 flex-1 truncate rounded px-1 text-xs font-medium text-text hover:bg-surface focus-visible:outline-2 focus-visible:outline-focus"
    onChange={(event) => setValue(event.currentTarget.value)}
    onBlur={() => {
      const next = skipSave.current ? issue.title : value.trim() || issue.title;
      skipSave.current = false;
      setValue(next);
      if (next !== issue.title) onRename(next);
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
  />;
}

const BUG_LAYOUT_CHANGED = "orx:notes-bug-layout-change";

function readBugLayoutRaw(key: string | null): string {
  if (!key || typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

/** Persisted three-pane widths, shared by every mounted instance of the same ledger. */
function useBugLayout(key: string | null) {
  const getSnapshot = useCallback(() => readBugLayoutRaw(key), [key]);
  const subscribe = useCallback((notify: () => void) => {
    if (!key) return () => {};
    const onStorage = (event: StorageEvent) => {
      if (event.key === key || event.key === null) notify();
    };
    const onChange = (event: Event) => {
      if ((event as CustomEvent<string>).detail === key) notify();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(BUG_LAYOUT_CHANGED, onChange);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(BUG_LAYOUT_CHANGED, onChange);
    };
  }, [key]);
  const raw = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const layout = useMemo(() => parseBugLayout(raw), [raw]);
  const setLayout = useCallback((update: (current: BugLayout) => BugLayout) => {
    if (!key) return;
    const next = update(parseBugLayout(readBugLayoutRaw(key)));
    try {
      window.localStorage.setItem(key, JSON.stringify(next));
    } catch {
      return;
    }
    window.dispatchEvent(new CustomEvent(BUG_LAYOUT_CHANGED, { detail: key }));
  }, [key]);
  return [layout, setLayout] as const;
}

export default function BugLedgerPane({
  data, editable, dark, filters, onResetFilters, createRequest, onConsumeCreate, updateIssues, layoutKey,
  viewState, onChangeViewState, onToggleTagFilter, heightPx,
}: {
  data: Record<string, unknown>;
  editable: boolean;
  dark: boolean;
  filters: BugFilters;
  onResetFilters: () => void;
  createRequest: number | null;
  onConsumeCreate: (request: number) => void;
  updateIssues: (update: (issues: BugIssue[]) => BugIssue[]) => void;
  /** localStorage key scoped to this note + widget block, e.g. orx:notes-bug-layout:... */
  layoutKey: string | null;
  viewState?: BugViewState;
  onChangeViewState?: (patch: Partial<BugViewState>) => void;
  onToggleTagFilter?: (tag: string | null) => void;
  heightPx?: number;
}) {
  const effectiveViewState = viewState ?? DEFAULT_BUG_VIEW_STATE;
  const mindmap = effectiveViewState.mode === "mindmap";
  const workspace = useWorkspace();
  const { portalContainer } = useContext(WorkspaceDomContext);
  const host = useContext(NotesHostContext);
  const draftId = useId();
  const issues = useMemo(() => Array.isArray(data.issues) ? data.issues as BugIssue[] : [], [data.issues]);
  const [selection, setSelection] = useState<BugSelection | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [renameId, setRenameId] = useState<string | null>(null);
  const [folded, setFolded] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (createRequest === null || !editable) return;
    setDraft("");
    onConsumeCreate(createRequest);
  }, [createRequest, editable, onConsumeCreate]);

  const { groups, byId } = useMemo(() => buildBugGroups(issues, filters), [issues, filters]);
  const group = groups.find(({ root }) => root.id === selection?.rootId) ?? groups[0];
  const picked = group && selection && group.visible.has(selection.issueId) ? byId.get(selection.issueId) : undefined;
  const issue = picked ?? (group && byId.get(group.matches.values().next().value ?? ""));
  const filtering = hasBugFilters(filters);
  const roots = useMemo(() => groups.map(({ root }) => root), [groups]);
  const showInspector = effectiveViewState.inspectorOpen || draft !== null;
  const [dragCanvasPct, setDragCanvasPct] = useState<number | null>(null);
  const mindmapDrag = useRef<{ pointerId: number; pct: number } | null>(null);
  const canvasPct = dragCanvasPct ?? effectiveViewState.canvasPct;

  function resizeCanvas(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = mindmapDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const el = event.currentTarget.parentElement;
    if (!el) return;
    event.stopPropagation();
    const { left, right, width } = el.getBoundingClientRect();
    if (!width) return;
    const offset = getComputedStyle(el).direction === "rtl" ? right - event.clientX : event.clientX - left;
    drag.pct = Math.max(0.35, Math.min(0.82, (width - 245) / width, offset / width));
    setDragCanvasPct(drag.pct);
  }

  function finishCanvasResize(event: ReactPointerEvent<HTMLDivElement>, commit: boolean) {
    const drag = mindmapDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    mindmapDrag.current = null;
    setDragCanvasPct(null);
    if (commit) onChangeViewState?.({ canvasPct: drag.pct });
  }

  useEffect(() => {
    if (mindmap && showInspector) return;
    mindmapDrag.current = null;
    setDragCanvasPct(null);
  }, [mindmap, showInspector]);

  // Three-pane widths: drag either divider, persist the fractions per note + widget block.
  const [storedLayout, setStoredLayout] = useBugLayout(layoutKey);
  const [dragLayout, setDragLayout] = useState<BugLayout | null>(null);
  const activeLayout = dragLayout ?? storedLayout;
  const [gridWidth, setGridWidth] = useState(0);
  const gridRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    which: "left" | "mid";
    startX: number;
    startLeft: number;
    startMid: number;
    width: number;
  } | null>(null);
  const pendingLayoutRef = useRef<BugLayout | null>(null);
  const columns = useMemo(
    () => resolveBugColumnWidths(activeLayout, gridWidth),
    [activeLayout, gridWidth],
  );
  const gridStyle = gridWidth > 0
    ? ({
        "--bug-ledger-left": `${columns.leftPx}px`,
        "--bug-ledger-mid": `${columns.midPx}px`,
      } as CSSProperties)
    : undefined;

  useEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    const measure = () => setGridWidth(el.getBoundingClientRect().width);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [mindmap]);

  const nextLayoutFromPixels = (leftPx: number, midPx: number, width: number): BugLayout => {
    const available = Math.max(0, width - BUG_LAYOUT_LIMITS.dividerPx * 2);
    const left = Math.min(
      Math.max(leftPx, BUG_LAYOUT_LIMITS.minLeftPx),
      available - BUG_LAYOUT_LIMITS.minMidPx - BUG_LAYOUT_LIMITS.minRightPx,
    );
    const mid = Math.min(
      Math.max(midPx, BUG_LAYOUT_LIMITS.minMidPx),
      available - left - BUG_LAYOUT_LIMITS.minRightPx,
    );
    return { left: left / width, mid: mid / width };
  };

  const beginResize = (which: "left" | "mid") => (event: ReactPointerEvent<HTMLDivElement>) => {
    if (gridWidth < 590) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      which,
      startX: event.clientX,
      startLeft: columns.leftPx,
      startMid: columns.midPx,
      width: gridWidth,
    };
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  };

  const moveResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    event.preventDefault();
    event.stopPropagation();
    const dx = event.clientX - drag.startX;
    const next = drag.which === "left"
      ? nextLayoutFromPixels(drag.startLeft + dx, drag.startMid, drag.width)
      : nextLayoutFromPixels(drag.startLeft, drag.startMid + dx, drag.width);
    pendingLayoutRef.current = next;
    setDragLayout(next);
  };

  const endResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // The pointer may already be released.
    }
    dragRef.current = null;
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
    if (pendingLayoutRef.current) setStoredLayout(() => pendingLayoutRef.current!);
    pendingLayoutRef.current = null;
    setDragLayout(null);
  };

  const nudgeResize = (which: "left" | "mid") => (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    event.stopPropagation();
    if (gridWidth < 590) return;
    const step = event.shiftKey ? 48 : 16;
    const dx = event.key === "ArrowLeft" ? -step : step;
    const next = which === "left"
      ? nextLayoutFromPixels(columns.leftPx + dx, columns.midPx, gridWidth)
      : nextLayoutFromPixels(columns.leftPx, columns.midPx + dx, gridWidth);
    setStoredLayout(() => next);
  };

  function createIssue(rootId: string | null, parent?: BugIssue, report?: string) {
    const id = "bug-" + Array.from(crypto.getRandomValues(new Uint8Array(12)), (value) => value.toString(16).padStart(2, "0")).join("");
    const first = report?.split(/[。！？\n]/, 1)[0].trim() || report || "新分支";
    const chars = Array.from(first);
    const title = chars.length > 42 ? chars.slice(0, 42).join("") + "…" : first;
    const selectedTags = (filters.tags ?? []).filter((tag): tag is string => tag !== null);
    const entry: BugIssue = {
      id, parentId: parent?.id ?? null, title, report, status: "待处理",
      // Only a single selected tag is auto-applied; multiple tag filters and the 无标签
      // sentinel are never stamped onto new tasks (无标签-only keeps them tagless so they stay visible).
      tags: filters.tags?.length && selectedTags.length === 0
        ? []
        : selectedTags.length === 1
          ? [...new Set([...tagsFor(parent), selectedTags[0]])]
          : tagsFor(parent),
      createdAt: new Date().toISOString(),
      debug: Object.fromEntries(debugFields.map(([key]) => [key, ""])),
    };
    updateIssues((current) => [...current, entry]);
    if (!matchesBugFilters(entry, filters)) onResetFilters();
    if (parent) {
      setFolded((current) => {
        const next = new Set(current);
        const seen = new Set<string>();
        for (let entry: BugIssue | undefined = parent; entry && !seen.has(entry.id); entry = entry.parentId ? byId.get(entry.parentId) : undefined) {
          seen.add(entry.id);
          next.delete(entry.id);
        }
        return next;
      });
    }
    setSelection({rootId: rootId ?? id, issueId: id});
    setRenameId(parent ? id : null);
    setDraft(null);
  }

  function submitRoot(event: FormEvent) {
    event.preventDefault();
    if (!editable || !draft?.trim()) return;
    createIssue(null, undefined, draft.trim());
  }

  function patchIssue(id: string, patch: Partial<BugIssue>) {
    updateIssues((current) => current.map((entry) => entry.id === id ? {...entry, ...patch} : entry));
  }

  function deleteIssue(target: BugIssue) {
    const doomed = new Set([target.id]);
    for (let grew = true; grew;) {
      grew = false;
      for (const entry of issues) {
        if (entry.parentId && doomed.has(entry.parentId) && !doomed.has(entry.id)) {
          doomed.add(entry.id);
          grew = true;
        }
      }
    }
    updateIssues((current) => current.filter((entry) => !doomed.has(entry.id)));
    setFolded((current) => {
      const next = new Set(current);
      for (const id of doomed) next.delete(id);
      return next;
    });
    setSelection((current) => current && doomed.has(current.issueId) ? null : current);
    setRenameId((current) => current && doomed.has(current) ? null : current);
    setDraft(null);
  }

  function editTags(target: BugIssue) {
    workspace.dialogs.showTextDialog({
      title: "编辑任务标签",
      description: "用逗号分隔标签。",
      initialValue: tagsFor(target).join("，"),
      validateInput: () => true,
      onCancel: "close",
      onConfirm: (value) => {
        const tags = [...new Set(value.split(/[，,]/).map((part) => part.trim()).filter(Boolean))];
        updateIssues((current) => current.map((entry) => entry.id === target.id ? { ...entry, tags } : entry));
      },
    });
  }

  function copyIssue(target: BugIssue) {
    const context = data.context as { noteId?: string; blockId?: string } | undefined;
    const link = context?.noteId && context.blockId ? `orx-note://${context.noteId}#${context.blockId}` : "当前 Noted 笔记的任务列表组件";
    const source = target.parentId ? byId.get(target.parentId) : undefined;
    const noteId = context?.noteId ?? host.currentNoteId;
    const branch = noteId ? host.getEmbeddedBranch?.(noteId) : undefined;
    const sessionId = branch?.sessionId ?? host.currentSessionId;
    const projectId = branch?.projectId || host.currentProjectId;
    const chatLink = sessionId && projectId ? window.location.origin + taskLocation(projectId, sessionId) : "";
    const chatContext = sessionId
      ? `${branch ? `当前子对话：${branch.title}` : "当前对话"}（${sessionId}）${chatLink ? ` ${chatLink}` : ""}`
      : "";
    void copyToClipboard(appendCopyAiPrompt([
      `请排查 ${link} 的任务「${target.title}」。`,
      `条目 ID：${target.id}`,
      source ? `父条目：${source.title}（${source.id}）` : "",
      `状态：${target.status || "待处理"}`,
      chatContext,
      tagsFor(target).length ? `标签：${tagsFor(target).join("、")}` : "",
      bugPriority(target) ? `优先级：${BUG_PRIORITIES.find(([value]) => value === target.priority)?.[1]}` : "",
      ...bodyText(initialBody(target)),
      "读取组件最新的 propsJson.issues，通过条目 ID 定位本条。用 update_widget_in_note 更新本条 bodyBlocks，保留已有正文、媒体、其他条目与 parentId。标明未验证的结论。",
      "完成后在本条 bodyBlocks 追加「处理记录」，写入你本次实际处理任务的对话 ID（有链接可一并附上）和日志文件路径或日志 ID。只写可核实的引用，缺失项标为「未记录」。",
    ].filter(Boolean).join("\n")));
  }

  function selectTask(rootId: string, issueId: string) {
    setSelection({ rootId, issueId });
    setDraft(null);
    setRenameId(null);
  }

  function toggleFold(id: string) {
    setFolded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function addMapChild(spec: BugMindMapNodeSpec) {
    if (!editable || !spec.issue || !spec.rootId) return;
    if (!effectiveViewState.inspectorOpen) onChangeViewState?.({ inspectorOpen: true });
    createIssue(spec.rootId, spec.issue);
  }

  function renderBranch(node: BugBranch, isRoot = false) {
    if (!group?.visible.has(node.issue.id)) return null;
    const row = node.issue;
    const children = node.children.filter((child) => group.visible.has(child.issue.id));
    const isFolded = folded.has(row.id) && !filtering;
    const disabled = !group.matches.has(row.id);
    return (
      <li key={row.id} className={isRoot ? "" : "relative ps-2 before:absolute before:start-0 before:top-4 before:w-2 before:border-t before:border-border-strong"} data-bug-branch-node={row.id}>
        <div className="bug-ledger-branch group/row flex h-8 min-w-0 items-center gap-0.5 rounded pe-0.5" data-current={issue?.id === row.id || undefined}>
          {children.length > 0 && !filtering ? (
            <CapsuleIconButton className="shrink-0" ariaLabel={isFolded ? `展开分支：${row.title}` : `折叠分支：${row.title}`}
              ariaPressed={!isFolded} onClick={() => toggleFold(row.id)}
            >{isFolded ? <ChevronRight size={12}/> : <ChevronDown size={12}/>}</CapsuleIconButton>
          ) : <span aria-hidden className="mx-2 inline-block size-1.5 shrink-0 rounded-full bg-border-strong" />}
          <button type="button" disabled={disabled}
            aria-current={issue?.id === row.id ? "true" : undefined}
            className={`min-w-0 flex-1 truncate text-start text-xs disabled:text-muted ${isRoot ? "font-medium" : ""}`}
            title={row.title}
            onClick={() => selectTask(group.root.id, row.id)}
          >{row.title}</button>
          {editable && !disabled && (
            <>
              <CapsuleIconButton className="shrink-0" title={`为「${row.title}」新建分支`}
                onClick={() => createIssue(group.root.id, row)}>
                <GitBranchPlus size={12}/>
              </CapsuleIconButton>
              <ConfirmDeleteButton
                ariaLabel={`删除分支：${row.title}`}
                title={`删除分支：${row.title}`}
                iconSize={12}
                buttonClassName={`flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded text-muted transition-opacity hover:bg-surface hover:text-text ${issue?.id === row.id ? "" : "opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100"}`}
                onDelete={() => deleteIssue(row)}
              />
            </>
          )}
        </div>
        {children.length > 0 && !isFolded && (
          <ul className="ms-3 border-s border-border-strong">
            {children.map((child) => renderBranch(child))}
          </ul>
        )}
      </li>
    );
  }

  const listPanes = !mindmap && (
    <>
      <section aria-label="主任务" className="min-w-0">
        <h3 className="bug-ledger-heading">
          主任务
          <span className="bug-ledger-count">{groups.length}</span>
        </h3>
        <div className="max-h-52 overflow-y-auto px-1.5 py-1 @min-[590px]:max-h-[31rem]">
          {groups.map(({ root, matches, descendants, fixed }) => (
            <button key={root.id} type="button"
              aria-current={group?.root.id === root.id ? "true" : undefined}
              onClick={() => selectTask(root.id, matches.values().next().value ?? root.id)}
              className="bug-ledger-root flex w-full min-w-0 items-center gap-1.5 rounded px-1.5 py-1.5 text-start text-xs hover:bg-surface"
            >
              <span className="min-w-0 flex-1 truncate" title={root.title}>{root.title}</span>
              {bugPriority(root) && <span className="shrink-0 text-subtext">{BUG_PRIORITIES.find(([value]) => value === root.priority)?.[1]}</span>}
              {descendants > 0 && <span className="shrink-0 text-muted" title={`${descendants} 个子任务：已修复 ${fixed}，未修复 ${descendants - fixed}`}>{fixed}/{descendants}</span>}
            </button>
          ))}
          {groups.length === 0 && <p className="px-1.5 py-2 text-xs text-muted">{filtering ? "没有匹配的任务" : "暂无任务"}</p>}
        </div>
      </section>

      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="调整「主任务」栏宽度"
        title="拖动调整宽度，双击恢复默认"
        tabIndex={0}
        data-bug-ledger-divider="left"
        onPointerDown={beginResize("left")}
        onPointerMove={moveResize}
        onPointerUp={endResize}
        onPointerCancel={endResize}
        onDoubleClick={() => setStoredLayout(() => ({ ...DEFAULT_BUG_LAYOUT }))}
        onKeyDown={nudgeResize("left")}
        className="bug-ledger-divider hidden cursor-col-resize touch-none @min-[590px]:block"
      />

      <section aria-label="子任务" className="min-w-0 border-s border-border-variant/60 @min-[590px]:border-s-0">
        <h3 className="bug-ledger-heading">
          子任务
          <span className="bug-ledger-count">{group?.descendants ?? 0}</span>
        </h3>
        <div className="max-h-52 overflow-y-auto px-1.5 py-1 @min-[590px]:max-h-[31rem]">
          {group && <ul>{renderBranch(group.tree, true)}</ul>}
        </div>
      </section>

      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="调整「子任务」栏宽度"
        title="拖动调整宽度，双击恢复默认"
        tabIndex={0}
        data-bug-ledger-divider="mid"
        onPointerDown={beginResize("mid")}
        onPointerMove={moveResize}
        onPointerUp={endResize}
        onPointerCancel={endResize}
        onDoubleClick={() => setStoredLayout(() => ({ ...DEFAULT_BUG_LAYOUT }))}
        onKeyDown={nudgeResize("mid")}
        className="bug-ledger-divider hidden cursor-col-resize touch-none @min-[590px]:block"
      />

    </>
  );

  const detail = draft !== null ? (
    <form className="flex min-w-0 flex-col gap-2 p-3" onSubmit={submitRoot}>
      <div className="flex min-w-0 items-center gap-1.5 text-xs">
        <span className="grid size-5 shrink-0 place-items-center rounded-md bg-accent-amber-subtle text-ink-amber"><Flag size={12}/></span>
        <span className="shrink-0 font-medium text-text">新建主任务</span>
        <span className="min-w-0 truncate text-2xs text-muted">描述现象，标题会自动生成</span>
      </div>
      <div className="rounded-xl border border-border-variant/70 bg-surface/35 p-2.5 transition-colors focus-within:border-border focus-within:bg-surface/55">
        <textarea id={draftId} autoFocus rows={3} value={draft} aria-label="任务描述"
          placeholder="发生了什么？"
          onChange={(event) => setDraft(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              submitRoot(event);
            } else if (event.key === "Escape") {
              event.preventDefault();
              setDraft(null);
            }
          }}
          className="orx-ghost-input block w-full resize-none text-sm leading-relaxed text-text placeholder:text-muted"
        />
        <div className="mt-1.5 flex items-center justify-between gap-2">
          <span className="text-2xs text-muted">Enter 创建 · Shift+Enter 换行</span>
          <div className="flex items-center gap-1.5">
            <button type="button" className="h-6.5 rounded-md px-2 text-xs text-subtext transition-colors hover:bg-surface hover:text-text" onClick={() => setDraft(null)}>取消</button>
            <button type="submit" className="h-6.5 rounded-md bg-text px-2.5 text-xs font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-40" disabled={!draft.trim()}>创建</button>
          </div>
        </div>
      </div>
    </form>
  ) : issue && (
    <>
      <div className={`bug-ledger-heading bug-ledger-detail-heading ${mindmap ? "flex min-h-9 shrink-0 items-center justify-between gap-1 border-b border-border-variant bg-background px-3" : ""}`}>
        {editable ? <IssueTitle key={issue.id} issue={issue} autofocus={renameId === issue.id}
          onRename={(title) => patchIssue(issue.id, {title})}
        /> : <h3 className="min-w-0 flex-1 truncate text-xs font-medium text-text" title={issue.title}>{issue.title}</h3>}
        {editable && (
          <Menu.Root>
            <Menu.Trigger aria-label="设置优先级" title={BUG_PRIORITIES.find(([key]) => key === issue.priority)?.[1] ?? "设置优先级"}
              className={`grid size-6 shrink-0 place-items-center rounded hover:bg-surface ${bugPriority(issue) ? "text-text" : "text-muted"}`}>
              <Flag size={12} />
            </Menu.Trigger>
            <Menu.Portal container={portalContainer}>
              <Menu.Positioner side="bottom" align="end" sideOffset={4} className="z-100">
                <Menu.Popup aria-label="优先级" className="option-menu min-w-32 rounded-md border border-border bg-background p-1 shadow-menu outline-none">
                  <Menu.RadioGroup value={bugPriority(issue) ?? ""} onValueChange={(value) => patchIssue(issue.id, {priority: (value || undefined) as BugPriority | undefined})}>
                    {([...BUG_PRIORITIES, ["", "未设置"]] as const).map(([value, label]) => (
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
              className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-full border px-2 text-xs font-medium transition-opacity hover:opacity-80 ${statusTone[bugStatus(issue)]}`}
            >
              <span className={`size-1.5 rounded-full ${statusDot[bugStatus(issue)]}`} />
              <span>{bugStatus(issue)}</span>
              <ChevronDown size={10} className="opacity-60" />
            </Menu.Trigger>
            <Menu.Portal container={portalContainer}>
              <Menu.Positioner side="bottom" align="end" sideOffset={4} className="z-100">
                <Menu.Popup aria-label="状态" className="option-menu min-w-28 rounded-md border border-border bg-background p-1 shadow-menu outline-none">
                  <Menu.RadioGroup value={bugStatus(issue)} onValueChange={(value) => patchIssue(issue.id, {status: value as BugStatus})}>
                    {BUG_STATUSES.map((status) => (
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
          <span className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-full border px-2 text-xs font-medium ${statusTone[bugStatus(issue)]}`}>
            <span className={`size-1.5 rounded-full ${statusDot[bugStatus(issue)]}`} />
            {bugStatus(issue)}
          </span>
        )}
        <CapsuleIconButton className="shrink-0" title="复制给 Agent" onClick={() => copyIssue(issue)}><Copy size={12}/></CapsuleIconButton>
        {editable && <CapsuleIconButton className="shrink-0" title="编辑标签" onClick={() => editTags(issue)}><Tag size={12}/></CapsuleIconButton>}
      </div>
      <div className={`min-w-0 overflow-y-auto ${mindmap ? "min-h-0 flex-1" : "max-h-[31rem]"}`}>
        <IssueEditor key={issue.id} issue={issue} editable={editable} dark={dark}
          onSave={(blocks) => patchIssue(issue.id, {bodyBlocks:blocks})}
        />
      </div>
    </>
  );

  return (
    <div className="@container" data-bug-ledger-panes={mindmap ? undefined : ""}>
      <div
        ref={mindmap ? undefined : gridRef}
        data-bug-mindmap-workspace={mindmap ? "" : undefined}
        className={`min-w-0 border-t border-border-variant/60 ${mindmap ? "flex flex-col overflow-hidden @min-[640px]:flex-row" : "bug-ledger-grid"}`}
        style={mindmap ? { height: heightPx && heightPx > 0 ? Math.max(360, heightPx - 44) : 512 } : gridStyle}
      >
        {mindmap ? (
          <div key="canvas" style={showInspector ? { "--bug-canvas-width": `${Math.round(canvasPct * 100)}%` } as CSSProperties : undefined}
            className={showInspector ? "min-h-0 w-full flex-2 @min-[640px]:w-(--bug-canvas-width) @min-[640px]:max-w-[calc(100%-245px)] @min-[640px]:flex-none" : "min-h-0 w-full flex-1"}>
            <BugLedgerMindMap issues={issues} editable={editable} filters={filters} filtering={filtering}
              viewState={effectiveViewState} activeRootId={group?.root.id ?? null} roots={roots}
              selectedId={draft === null ? issue?.id ?? null : null} foldedIds={folded}
              onChangeViewState={(patch) => onChangeViewState?.(patch)}
              onSelect={(spec) => { if (spec.rootId) selectTask(spec.rootId, spec.id); }}
              onFocusRoot={(id) => {
                const nextGroup = groups.find(({ root }) => root.id === id);
                if (nextGroup) selectTask(id, nextGroup.matches.values().next().value ?? id);
              }}
              onCreateRoot={() => setDraft((current) => current ?? "")} onAddChild={addMapChild}
              onChangeStatus={(id, status) => patchIssue(id, { status })} onCopy={copyIssue} onToggleFold={toggleFold}
              onToggleTagFilter={onToggleTagFilter} onClearFilters={onResetFilters}
            />
          </div>
        ) : listPanes}
        {mindmap && showInspector && (
          <div key="divider" data-bug-mindmap-divider role="separator" aria-label="调整导图栏宽度" aria-orientation="vertical"
            aria-valuemin={35} aria-valuemax={82} aria-valuenow={Math.round(canvasPct * 100)} tabIndex={0}
            title="拖动调整宽度，双击恢复默认" className="bug-ledger-divider hidden w-[5px] shrink-0 cursor-col-resize touch-none select-none @min-[640px]:block"
            onPointerDown={(event) => {
              if (!event.isPrimary || event.button !== 0 || !onChangeViewState) return;
              event.preventDefault();
              event.stopPropagation();
              event.currentTarget.setPointerCapture(event.pointerId);
              mindmapDrag.current = { pointerId: event.pointerId, pct: canvasPct };
            }}
            onPointerMove={resizeCanvas} onPointerUp={(event) => finishCanvasResize(event, true)}
            onPointerCancel={(event) => finishCanvasResize(event, false)} onLostPointerCapture={(event) => finishCanvasResize(event, false)}
            onDoubleClick={() => onChangeViewState?.({ canvasPct: DEFAULT_BUG_VIEW_STATE.canvasPct })}
            onKeyDown={(event) => {
              if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
              event.preventDefault();
              event.stopPropagation();
              const width = event.currentTarget.parentElement?.clientWidth ?? 640;
              const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
              const direction = (event.key === "ArrowRight") !== rtl ? 1 : -1;
              const current = Math.min(canvasPct, (width - 245) / width);
              const next = current + direction * (event.shiftKey ? 0.08 : 0.025);
              onChangeViewState?.({ canvasPct: Math.max(0.35, Math.min(0.82, (width - 245) / width, next)) });
            }}
          />
        )}
        {/* Keep the same keyed section and editor instance when switching layouts. */}
        <section key="detail" aria-label="任务正文" hidden={mindmap && !showInspector}
          className={mindmap ? (showInspector ? "flex min-h-0 min-w-[240px] flex-1 flex-col overflow-y-auto border-t border-border-variant/60 @min-[640px]:border-t-0" : "hidden")
            : "col-span-2 flex min-w-0 flex-col border-t border-border-variant/60 @min-[590px]:col-span-1 @min-[590px]:border-t-0"}>
          {detail}
        </section>
      </div>
    </div>
  );
}
