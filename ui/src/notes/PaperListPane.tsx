// Three-pane paper list: root topics, an unbounded folder/paper tree, and the reading
// pane. The grid, dividers and row chrome reuse the task ledger styles so both widgets
// stay visually identical; only the persisted width variables are widget-local.
import { useCallback, useContext, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { ChevronDown, ChevronRight, Check, FilePlus2, FileText, Folder, FolderOpen, FolderPlus, GitBranchPlus } from "lucide-react";
import { copyToClipboard } from "../clipboard";
import { useWorkspace } from "../workspace";
import { appendCopyAiPrompt } from "./copyAiPrompt";
import { taskLocation } from "../workspaceState";
import { NotesHostContext } from "./NotesContext";
import { CapsuleIconButton, ConfirmDeleteButton } from "./NotesUiPrimitives";
import PaperListThirdColumn from "./PaperListThirdColumn";
import {
  DEFAULT_PAPER_LAYOUT, PAPER_LAYOUT_LIMITS, PAPER_PRIORITIES, buildPaperGroups, firstPaperIn,
  hasPaperFilters, matchesPaperFilters, paperPriority, paperStatus, paperTagsFor, parsePaperInput, parsePaperLayout,
  resolvePaperColumnWidths,
  type PaperBranch, type PaperFilters, type PaperItem, type PaperLayout, type PaperStatus,
} from "./paperListModel";
import type { NoteBlockLike } from "./notesStore";

interface PaperSelection {
  rootId: string;
  itemId: string;
}

const PAPER_LAYOUT_CHANGED = "orx:notes-paper-layout-change";

const statusDot: Record<PaperStatus, string> = {
  待读: "bg-muted",
  在读: "bg-sky-500",
  已读: "bg-emerald-500",
  已归档: "bg-slate-400",
};

function readPaperLayoutRaw(key: string | null): string {
  if (!key || typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

/** Persisted three-pane widths, shared by every mounted instance of the same list. */
function usePaperLayout(key: string | null) {
  const getSnapshot = useCallback(() => readPaperLayoutRaw(key), [key]);
  const subscribe = useCallback((notify: () => void) => {
    if (!key) return () => {};
    const onStorage = (event: StorageEvent) => {
      if (event.key === key || event.key === null) notify();
    };
    const onChange = (event: Event) => {
      if ((event as CustomEvent<string>).detail === key) notify();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(PAPER_LAYOUT_CHANGED, onChange);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(PAPER_LAYOUT_CHANGED, onChange);
    };
  }, [key]);
  const raw = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const layout = useMemo(() => parsePaperLayout(raw), [raw]);
  const setLayout = useCallback((update: (current: PaperLayout) => PaperLayout) => {
    if (!key) return;
    const next = update(parsePaperLayout(readPaperLayoutRaw(key)));
    try {
      window.localStorage.setItem(key, JSON.stringify(next));
    } catch {
      return;
    }
    window.dispatchEvent(new CustomEvent(PAPER_LAYOUT_CHANGED, { detail: key }));
  }, [key]);
  return [layout, setLayout] as const;
}

function randomId(prefix: string): string {
  const hex = Array.from(crypto.getRandomValues(new Uint8Array(12)), (value) => value.toString(16).padStart(2, "0")).join("");
  return `${prefix}-${hex}`;
}

function noteBodyLines(blocks: readonly NoteBlockLike[] | undefined): string[] {
  const lines: string[] = [];
  const stack = [...(blocks ?? [])].reverse();
  while (stack.length) {
    const block = stack.pop()!;
    const inline = Array.isArray(block.content) ? block.content as { text?: string; content?: { text?: string }[] }[] : [];
    const line = inline.map((part) => part.text ?? part.content?.map((child) => child.text ?? "").join("") ?? "").join("");
    if (line.trim()) lines.push(line);
    if (block.children) stack.push(...[...block.children].reverse());
  }
  return lines;
}

export default function PaperListPane({
  data, editable, dark, filters, onResetFilters, createRequest, onConsumeCreate, updateItems, layoutKey, heightPx,
}: {
  data: Record<string, unknown>;
  editable: boolean;
  dark: boolean;
  filters: PaperFilters;
  onResetFilters: () => void;
  createRequest: number | null;
  onConsumeCreate: (request: number) => void;
  updateItems: (update: (items: PaperItem[]) => PaperItem[]) => void;
  /** localStorage key scoped to this note + widget block, e.g. orx:notes-paper-layout:... */
  layoutKey: string | null;
  /** Widget height in px (0 in fullscreen), so the panes fill the card instead of the default 31rem. */
  heightPx?: number;
}) {
  const workspace = useWorkspace();
  const host = useContext(NotesHostContext);
  const draftId = useId();
  const items = useMemo(() => Array.isArray(data.items) ? data.items as PaperItem[] : [], [data.items]);
  const [selection, setSelection] = useState<PaperSelection | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [folded, setFolded] = useState<Set<string>>(() => new Set());
  /** Branch whose title the third pane should focus + select after creation (no dialog). */
  const [renameId, setRenameId] = useState<string | null>(null);
  /** Inline quick-add bar in the middle column: which folder receives the next paper. */
  const [quickAdd, setQuickAdd] = useState<{ parentId: string } | null>(null);
  const [quickValue, setQuickValue] = useState("");
  const quickAddRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!quickAdd) return;
    const frame = window.requestAnimationFrame(() => quickAddRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [quickAdd]);

  useEffect(() => {
    if (createRequest === null || !editable) return;
    setDraft("");
    onConsumeCreate(createRequest);
  }, [createRequest, editable, onConsumeCreate]);

  const { groups, byId, folderCounts } = useMemo(() => buildPaperGroups(items, filters), [items, filters]);
  const group = groups.find(({ root }) => root.id === selection?.rootId) ?? groups[0];
  const selected = selection && group?.visible.has(selection.itemId) ? byId.get(selection.itemId) : undefined;
  const item = selected ?? firstPaperIn(group, group?.visible ?? new Set<string>(), group?.matches) ?? group?.root;
  const filtering = hasPaperFilters(filters);

  // Three-pane widths: drag either divider, persist the fractions per note + widget block.
  const [storedLayout, setStoredLayout] = usePaperLayout(layoutKey);
  const [dragLayout, setDragLayout] = useState<PaperLayout | null>(null);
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
  const pendingLayoutRef = useRef<PaperLayout | null>(null);
  const columns = useMemo(
    () => resolvePaperColumnWidths(activeLayout, gridWidth),
    [activeLayout, gridWidth],
  );
  // The shared ledger grid reads its column tracks from these two variables.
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
  }, []);

  const scrollStyle = heightPx && heightPx > 0
    ? { maxHeight: Math.max(220, heightPx - 44) }
    : undefined;

  /** The reading pane needs a real height (not a max-height) so PDF.js can fill it. */
  const detailStyle = heightPx && heightPx > 0
    ? { height: Math.max(220, heightPx - 44) }
    : undefined;

  const nextLayoutFromPixels = (leftPx: number, midPx: number, width: number): PaperLayout => {
    const available = Math.max(0, width - PAPER_LAYOUT_LIMITS.dividerPx * 2);
    const left = Math.min(
      Math.max(leftPx, PAPER_LAYOUT_LIMITS.minLeftPx),
      available - PAPER_LAYOUT_LIMITS.minMidPx - PAPER_LAYOUT_LIMITS.minRightPx,
    );
    const mid = Math.min(
      Math.max(midPx, PAPER_LAYOUT_LIMITS.minMidPx),
      available - left - PAPER_LAYOUT_LIMITS.minRightPx,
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

  function patchItem(id: string, patch: Partial<PaperItem>) {
    updateItems((current) => current.map((entry) => entry.id === id ? { ...entry, ...patch } : entry));
  }

  function addItem(entry: PaperItem, rootId: string) {
    updateItems((current) => [...current, entry]);
    if (!matchesPaperFilters(entry, filters)) onResetFilters();
    setSelection({ rootId, itemId: entry.id });
    setDraft(null);
  }

  function createRoot(event?: FormEvent) {
    event?.preventDefault();
    const title = draft?.trim();
    if (!editable || !title) return;
    const entry: PaperItem = {
      id: randomId("paper"),
      parentId: null,
      kind: "folder",
      title,
      status: "待读",
      tags: [],
      createdAt: new Date().toISOString(),
    };
    addItem(entry, entry.id);
    setRenameId(null);
  }

  function unfoldAncestors(target: PaperItem, rootId: string) {
    setFolded((current) => {
      const next = new Set(current);
      const seen = new Set<string>();
      for (let cursor: PaperItem | undefined = target; cursor && !seen.has(cursor.id);) {
        seen.add(cursor.id);
        next.delete(cursor.id);
        cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
      }
      next.delete(rootId);
      return next;
    });
  }

  /**
   * Nearest enclosing folder for the current selection: a selected paper ascends to its
   * parent folder, and anything that resolves to no folder falls back to the group root.
   */
  function enclosingFolder(target?: PaperItem): PaperItem | undefined {
    if (!group) return undefined;
    let cursor: PaperItem | undefined = target ?? item;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor.id)) {
      seen.add(cursor.id);
      if (cursor.kind === "folder") return cursor;
      cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
    }
    return group.root;
  }

  /** Create a folder node inline (no dialog); the right pane title is focused for renaming. */
  function addFolder(parent: PaperItem | undefined, rootId: string) {
    if (!editable) return;
    const entry: PaperItem = {
      id: randomId("paper"),
      parentId: parent?.id ?? null,
      kind: "folder",
      title: "新文件夹",
      status: "待读",
      tags: parent ? paperTagsFor(parent) : [],
      createdAt: new Date().toISOString(),
    };
    addItem(entry, rootId);
    if (parent) unfoldAncestors(parent, rootId);
    setQuickAdd(null);
    setRenameId(entry.id);
  }

  /** Create a paper leaf under `parent`, either parsed from input or as an empty branch. */
  function addPaper(
    parent: PaperItem,
    rootId: string,
    parsed: { title: string; paperId?: string; url?: string },
    rename = false,
  ) {
    if (!editable) return;
    const entry: PaperItem = {
      id: randomId("paper"),
      parentId: parent.id,
      kind: "paper",
      title: parsed.title || (parsed.paperId ? `arXiv:${parsed.paperId}` : "新文献"),
      ...(parsed.paperId ? { paperId: parsed.paperId } : {}),
      ...(parsed.url ? { url: parsed.url } : {}),
      status: "待读",
      tags: paperTagsFor(parent),
      createdAt: new Date().toISOString(),
    };
    addItem(entry, rootId);
    unfoldAncestors(parent, rootId);
    setRenameId(rename ? entry.id : null);
  }

  function openQuickAdd(parent: PaperItem) {
    if (!editable) return;
    setQuickValue("");
    setRenameId(null);
    setQuickAdd({ parentId: parent.id });
  }

  function toggleQuickAdd() {
    if (!editable) return;
    if (quickAdd) {
      setQuickAdd(null);
      setQuickValue("");
      return;
    }
    const target = enclosingFolder() ?? group?.root;
    if (target) openQuickAdd(target);
  }

  /** Enter in the inline bar creates a paper under the locked target folder. */
  function submitQuickAdd(event?: FormEvent) {
    event?.preventDefault();
    const parent = quickAdd ? byId.get(quickAdd.parentId) : undefined;
    const text = quickValue.trim();
    if (!editable || !parent || !group || !text) return;
    addPaper(parent, group.root.id, parsePaperInput(text));
    setQuickAdd(null);
    setQuickValue("");
  }

  /** Rename a node; a paper title that carries an arXiv id also binds `paperId` + `url`. */
  function renameItem(target: PaperItem, next: string) {
    const title = next.trim();
    setRenameId((current) => (current === target.id ? null : current));
    if (!title || title === target.title) return;
    const patch: Partial<PaperItem> = { title };
    if (target.kind !== "folder" && !target.paperId) {
      const parsed = parsePaperInput(title);
      if (parsed.paperId) {
        patch.title = parsed.title || title;
        patch.paperId = parsed.paperId;
        if (parsed.url && !target.url) patch.url = parsed.url;
      }
    }
    patchItem(target.id, patch);
  }

  function deleteItem(target: PaperItem) {
    const doomed = new Set([target.id]);
    for (let grew = true; grew;) {
      grew = false;
      for (const entry of items) {
        if (entry.parentId && doomed.has(entry.parentId) && !doomed.has(entry.id)) {
          doomed.add(entry.id);
          grew = true;
        }
      }
    }
    updateItems((current) => current.filter((entry) => !doomed.has(entry.id)));
    setFolded((current) => {
      const next = new Set(current);
      for (const id of doomed) next.delete(id);
      return next;
    });
    setSelection((current) => current && doomed.has(current.itemId) ? null : current);
    setRenameId((current) => current && doomed.has(current) ? null : current);
    setDraft(null);
    setQuickAdd((current) => current && doomed.has(current.parentId) ? null : current);
  }

  function editTags(target: PaperItem) {
    workspace.dialogs.showTextDialog({
      title: "编辑文献标签",
      description: "用逗号分隔标签。",
      initialValue: paperTagsFor(target).join("，"),
      validateInput: () => true,
      onCancel: "close",
      onConfirm: (value) => {
        const tags = [...new Set(value.split(/[，,]/).map((part) => part.trim()).filter(Boolean))];
        patchItem(target.id, { tags });
      },
    });
  }

  function copyItem(target: PaperItem) {
    const context = data.context as { noteId?: string; blockId?: string } | undefined;
    const link = context?.noteId && context.blockId ? `orx-note://${context.noteId}#${context.blockId}` : "当前 Noted 笔记的 paper 列表组件";
    const noteId = context?.noteId ?? host.currentNoteId;
    const branch = noteId ? host.getEmbeddedBranch?.(noteId) : undefined;
    const sessionId = branch?.sessionId ?? host.currentSessionId;
    const projectId = branch?.projectId || host.currentProjectId;
    const chatLink = sessionId && projectId ? window.location.origin + taskLocation(projectId, sessionId) : "";
    void copyToClipboard(appendCopyAiPrompt([
      `请在 ${link} 的精读列表里协助整理文献「${target.title}」。`,
      `条目 ID：${target.id}`,
      target.paperId ? `arXiv：${target.paperId}` : "",
      target.url ? `链接：${target.url}` : "",
      `阅读状态：${target.status || "待读"}`,
      paperPriority(target) ? `优先级：${PAPER_PRIORITIES.find(([value]) => value === target.priority)?.[1]}` : "",
      paperTagsFor(target).length ? `标签：${paperTagsFor(target).join("、")}` : "",
      sessionId ? `${branch ? `当前子对话：${branch.title}` : "当前对话"}（${sessionId}）${chatLink ? ` ${chatLink}` : ""}` : "",
      ...noteBodyLines(target.bodyBlocks),
      "读取组件最新的 propsJson.items，通过条目 ID 定位本条。用 update_widget_in_note 更新本条 bodyBlocks，保留已有正文、媒体、其他条目与 parentId。标明未验证的结论。",
      "完成后在本条 bodyBlocks 追加「处理记录」，写入你本次实际处理任务的对话 ID（有链接可一并附上）和日志文件路径或日志 ID。只写可核实的引用，缺失项标为「未记录」。",
    ].filter(Boolean).join("\n")));
  }

  function renderBranch(node: PaperBranch, isRoot = false) {
    if (!group?.visible.has(node.item.id)) return null;
    const row = node.item;
    const children = node.children.filter((child) => group.visible.has(child.item.id));
    const isFolded = folded.has(row.id) && !filtering;
    const disabled = !group.matches.has(row.id);
    const isFolder = row.kind === "folder";
    const counts = folderCounts.get(row.id) ?? { total: 0, read: 0 };
    const current = item?.id === row.id;
    // Row actions stay visible on the selected row and fade in on hover elsewhere.
    const actionClass = current ? "shrink-0" : "shrink-0 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100";
    const deleteClass = `flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded text-muted transition-opacity hover:bg-surface hover:text-text ${current ? "" : "opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100"}`;
    return (
      <li key={row.id} className={isRoot ? "" : "relative ps-2 before:absolute before:start-0 before:top-4 before:w-2 before:border-t before:border-border-strong"} data-paper-branch-node={row.id}>
        <div className="bug-ledger-branch group/row flex h-8 min-w-0 items-center gap-1 rounded pe-0.5" data-current={current || undefined}>
          {children.length > 0 && !filtering ? (
            <CapsuleIconButton className="shrink-0" ariaLabel={isFolded ? `展开分支：${row.title}` : `折叠分支：${row.title}`}
              ariaPressed={!isFolded} onClick={() => setFolded((current) => {
                const next = new Set(current);
                if (next.has(row.id)) next.delete(row.id);
                else next.add(row.id);
                return next;
              })}
            >{isFolded ? <ChevronRight size={12}/> : <ChevronDown size={12}/>}</CapsuleIconButton>
          ) : <span aria-hidden className={`mx-2 inline-block size-1.5 shrink-0 rounded-full ${isFolder ? "bg-border-strong" : "bg-accent-blue/60"}`} />}
          {isFolder ? (
            <span aria-hidden className="shrink-0 text-amber-500/75">{isFolded ? <Folder size={13}/> : <FolderOpen size={13}/>}</span>
          ) : (
            <>
              <FileText size={12.5} aria-hidden className="shrink-0 text-muted" />
              <span aria-hidden title={`阅读状态：${paperStatus(row)}`} className={`size-1.5 shrink-0 rounded-full ${statusDot[paperStatus(row)]}`} />
            </>
          )}
          <button type="button" disabled={disabled}
            aria-current={current ? "true" : undefined}
            className={`min-w-0 flex-1 truncate text-start text-xs disabled:text-muted ${isRoot ? "font-medium" : ""}`}
            title={row.title}
            onClick={() => {
              setSelection({ rootId: group!.root.id, itemId: row.id });
              setRenameId(null);
              setDraft(null);
            }}
          >{row.title}</button>
          {isFolder && counts.total > 0 && (
            <span data-folder-count={row.id} title={`${counts.total} 篇文献：已读 ${counts.read}，未读 ${counts.total - counts.read}`}
              className="shrink-0 font-mono text-[10px] tabular-nums text-muted">{counts.read}/{counts.total}</span>
          )}
          {!isFolder && row.paperId && (
            <span className="shrink-0 rounded bg-surface px-1 font-mono text-[10px] text-subtext">{row.paperId}</span>
          )}
          {editable && !disabled && (isFolder ? (
            <>
              <CapsuleIconButton className={actionClass} ariaLabel={`在「${row.title}」下新建子文件夹`} title={`在「${row.title}」下新建子文件夹`}
                onClick={() => addFolder(row, group!.root.id)}>
                <FolderPlus size={12}/>
              </CapsuleIconButton>
              <CapsuleIconButton className={actionClass} ariaLabel={`向「${row.title}」添加文献`} title={`向「${row.title}」添加文献`}
                onClick={() => openQuickAdd(row)}>
                <FilePlus2 size={12}/>
              </CapsuleIconButton>
              <ConfirmDeleteButton
                ariaLabel={`删除分支：${row.title}`}
                title={`删除分支：${row.title}`}
                iconSize={12}
                buttonClassName={deleteClass}
                onDelete={() => deleteItem(row)}
              />
            </>
          ) : (
            <>
              <CapsuleIconButton className={actionClass} ariaLabel={`为「${row.title}」新建文献分支`} title={`为「${row.title}」新建文献分支`}
                onClick={() => addPaper(row, group!.root.id, { title: "新文献分支" }, true)}>
                <GitBranchPlus size={12}/>
              </CapsuleIconButton>
              <ConfirmDeleteButton
                ariaLabel={`删除分支：${row.title}`}
                title={`删除分支：${row.title}`}
                iconSize={12}
                buttonClassName={deleteClass}
                onDelete={() => deleteItem(row)}
              />
            </>
          ))}
        </div>
        {children.length > 0 && !isFolded && (
          <ul className="ms-3 list-none border-s border-border-strong ps-0">
            {children.map((child) => renderBranch(child))}
          </ul>
        )}
      </li>
    );
  }

  return (
    <div className="@container" data-paper-list-panes>
      <div
        ref={gridRef}
        className="bug-ledger-grid min-w-0 border-t border-border-variant/60"
        style={gridStyle}
      >
        <section aria-label="文献专题" className="min-w-0">
          <h3 className="bug-ledger-heading">
            文献专题
            <span className="bug-ledger-count">{groups.length}</span>
          </h3>
          <div className="max-h-52 overflow-y-auto px-1.5 py-1 @min-[590px]:max-h-[31rem]" style={scrollStyle}>
            {groups.map((entry) => {
              const { root, paperCount, readCount, descendants } = entry;
              return (
                <button key={root.id} type="button"
                  aria-current={group?.root.id === root.id ? "true" : undefined}
                  onClick={() => {
                    setSelection({ rootId: root.id, itemId: firstPaperIn(entry, entry.visible)?.id ?? root.id });
                    setRenameId(null);
                    setDraft(null);
                  }}
                  className="bug-ledger-root flex w-full min-w-0 items-center gap-1.5 rounded px-1.5 py-1.5 text-start text-xs hover:bg-surface"
                >
                  <span className="min-w-0 flex-1 truncate" title={root.title}>{root.title}</span>
                  {paperPriority(root) && <span className="shrink-0 text-subtext">{PAPER_PRIORITIES.find(([value]) => value === root.priority)?.[1]}</span>}
                  <span className="shrink-0 text-muted" title={`${paperCount} 篇文献：已读 ${readCount}，未读 ${paperCount - readCount}`}>{readCount}/{paperCount}</span>
                  {descendants > 0 && <span className="shrink-0 text-muted/70" title={`${descendants} 个子节点`}>{descendants}</span>}
                </button>
              );
            })}
            {groups.length === 0 && <p className="px-1.5 py-2 text-xs text-muted">{filtering ? "没有匹配的文献" : "暂无文献专题"}</p>}
          </div>
        </section>

        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="调整「文献专题」栏宽度"
          title="拖动调整宽度，双击恢复默认"
          tabIndex={0}
          data-paper-list-divider="left"
          onPointerDown={beginResize("left")}
          onPointerMove={moveResize}
          onPointerUp={endResize}
          onPointerCancel={endResize}
          onDoubleClick={() => setStoredLayout(() => ({ ...DEFAULT_PAPER_LAYOUT }))}
          onKeyDown={nudgeResize("left")}
          className="bug-ledger-divider hidden cursor-col-resize touch-none @min-[590px]:block"
        />

        <section aria-label="文件夹与文献" className="min-w-0 border-s border-border-variant/60 @min-[590px]:border-s-0">
          <h3 className="bug-ledger-heading">
            <span className="min-w-0 truncate">文件夹与文献</span>
            <span className="flex shrink-0 items-center gap-1">
              <span className="bug-ledger-count">{group?.paperCount ?? 0}</span>
              {editable && group && (
                <>
                  <CapsuleIconButton className="shrink-0" ariaLabel="新建文件夹" title="新建文件夹分组"
                    onClick={() => addFolder(enclosingFolder(), group.root.id)}>
                    <FolderPlus size={13}/>
                  </CapsuleIconButton>
                  <CapsuleIconButton className="shrink-0" ariaLabel="添加文献" title="添加文献（支持 arXiv 链接或标题）"
                    active={Boolean(quickAdd)} onClick={toggleQuickAdd}>
                    <FilePlus2 size={13}/>
                  </CapsuleIconButton>
                </>
              )}
            </span>
          </h3>
          {quickAdd && (
            <form data-paper-quick-add onSubmit={submitQuickAdd}
              className="mx-1.5 mt-1 flex min-w-0 flex-col gap-1 rounded-lg border border-border-variant/70 bg-surface/40 px-2 py-1.5 transition-colors focus-within:border-border focus-within:bg-surface/60">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="shrink-0 text-[10px] text-muted">添加至：{byId.get(quickAdd.parentId)?.title ?? group?.root.title ?? ""}</span>
                <span className="min-w-0 flex-1" />
                <button type="button" className="shrink-0 cursor-pointer text-[10px] text-muted hover:text-text" onClick={() => { setQuickAdd(null); setQuickValue(""); }}>取消</button>
              </div>
              <div className="flex min-w-0 items-center gap-1">
                <input ref={quickAddRef} aria-label="快速添加文献" value={quickValue}
                  placeholder="粘贴 arXiv/alphaXiv 链接或输入论文标题，回车添加…"
                  onChange={(event) => setQuickValue(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing) return;
                    if (event.key === "Escape") {
                      event.preventDefault();
                      event.stopPropagation();
                      setQuickAdd(null);
                      setQuickValue("");
                    }
                  }}
                  className="orx-ghost-input h-6 min-w-0 flex-1 rounded px-1 text-xs text-text placeholder:text-muted"
                />
                <button type="submit" aria-label="确认添加文献" title="添加文献"
                  className="grid size-5 shrink-0 cursor-pointer place-items-center rounded bg-text text-background transition-opacity hover:opacity-90 disabled:opacity-40"
                  disabled={!quickValue.trim()}>
                  <Check size={11}/>
                </button>
              </div>
            </form>
          )}
          <div className="max-h-52 overflow-y-auto px-1.5 py-1 @min-[590px]:max-h-[31rem]" style={scrollStyle}>
            {group && <ul className="list-none ps-0">{renderBranch(group.tree, true)}</ul>}
          </div>
        </section>

        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="调整「文件夹与文献」栏宽度"
          title="拖动调整宽度，双击恢复默认"
          tabIndex={0}
          data-paper-list-divider="mid"
          onPointerDown={beginResize("mid")}
          onPointerMove={moveResize}
          onPointerUp={endResize}
          onPointerCancel={endResize}
          onDoubleClick={() => setStoredLayout(() => ({ ...DEFAULT_PAPER_LAYOUT }))}
          onKeyDown={nudgeResize("mid")}
          className="bug-ledger-divider hidden cursor-col-resize touch-none @min-[590px]:block"
        />

        <section aria-label="文献详情" className="col-span-2 flex min-h-0 min-w-0 flex-col border-t border-border-variant/60 @min-[590px]:col-span-1 @min-[590px]:border-t-0">
          {draft !== null ? (
            <form className="flex min-w-0 flex-col gap-2 p-3" onSubmit={createRoot}>
              <div className="flex min-w-0 items-center gap-1.5 text-xs">
                <span className="grid size-5 shrink-0 place-items-center rounded-md bg-amber-500/10 text-amber-500">📚</span>
                <span className="shrink-0 font-medium text-text">新建文献专题</span>
                <span className="min-w-0 truncate text-muted">先建专题，再往里放文献</span>
              </div>
              <div className="rounded-xl border border-border-variant/70 bg-surface/35 p-2.5 transition-colors focus-within:border-border focus-within:bg-surface/55">
                <input id={draftId} aria-label="新专题名称" autoFocus value={draft}
                  placeholder="例如：三维场景重建"
                  onChange={(event) => setDraft(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing) return;
                    if (event.key === "Escape") {
                      event.preventDefault();
                      event.stopPropagation();
                      setDraft(null);
                    }
                  }}
                  className="orx-ghost-input block w-full text-sm leading-relaxed text-text placeholder:text-muted"
                />
                <div className="mt-1.5 flex items-center justify-between gap-2">
                  <span className="text-muted">Enter 创建 · Esc 取消</span>
                  <div className="flex items-center gap-1.5">
                    <button type="button" className="h-6.5 rounded-md px-2 text-[11px] text-subtext transition-colors hover:bg-surface hover:text-text" onClick={() => setDraft(null)}>取消</button>
                    <button type="submit" className="h-6.5 rounded-md bg-text px-2.5 text-[11px] font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-40" disabled={!draft.trim()}>创建</button>
                  </div>
                </div>
              </div>
            </form>
          ) : item && (
            <div className="flex h-[33.25rem] min-h-0 min-w-0 flex-col overflow-hidden" style={detailStyle}>
              <PaperListThirdColumn
                key={item.id}
                item={item}
                editable={editable}
                dark={dark}
                layoutScopeKey={layoutKey}
                autofocusTitle={renameId === item.id}
                onPatchItem={patchItem}
                onRenameTitle={renameItem}
                onEditTags={editTags}
                onCopyItem={copyItem}
              />
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
