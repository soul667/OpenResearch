import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  CopyPlus,
  FilePlus2,
  FolderOpen,
  FolderOutput,
  FolderPlus,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Star,
  Table2,
  Trash2,
  X,
} from "lucide-react";
import { IconButton, Tooltip } from "../components/ui";
import { notesLabels } from "./labels";
import { ToggleTriangle } from "./FolioCapsule";
import { ConfirmDeleteButton, InlineRenameInput } from "./NotesUiPrimitives";
import type { NoteDatabasePresetId } from "./notesDatabase";
import {
  countNoteStats,
  searchKnowledgeNotes,
  type KnowledgeNote,
  type NoteFolder,
} from "./notesStore";

export const NOTE_DRAG_MIME = "application/x-openresearch-note-id";
const SIDEBAR_WIDTH_KEY = "openresearch-notes-sidebar-width";

function loadSidebarWidth(): number {
  try {
    const n = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY));
    if (Number.isFinite(n) && n >= 156 && n <= 440) return Math.round(n);
  } catch {
    // ignore
  }
  return 212;
}

export interface NotesSidebarProps {
  notes: readonly KnowledgeNote[];
  trashedNotes?: readonly KnowledgeNote[];
  folders: readonly NoteFolder[];
  activeNoteId: string | null;
  railCollapsed: boolean;
  trashOpen?: boolean;
  onSetTrashOpen?: (open: boolean) => void;
  onSetRailCollapsed: (collapsed: boolean) => void;
  onSelectNote: (id: string) => void;
  onNewNote: (folderId?: string | null, parentId?: string | null) => string | void;
  onNewDatabase?: (preset?: NoteDatabasePresetId) => void;
  onOpenCommandPalette?: () => void;
  onDuplicateNote: (id: string) => void;
  onDeleteNote: (id: string) => void;
  onRestoreNote?: (id: string) => void;
  onPurgeNote?: (id: string) => void;
  onEmptyTrash?: () => void;
  onRenameNote: (noteId: string, newTitle: string) => void;
  onToggleNotePinned: (noteId: string) => void;
  onMoveNote: (noteId: string, folderId: string | null, parentId: string | null) => void;
  onNewFolder: () => string;
  onRenameFolder: (folderId: string, newName: string) => void;
  onToggleFolderCollapsed: (folderId: string) => void;
  onDeleteFolder: (folderId: string) => void;
}

export const NotesSidebar = memo(function NotesSidebar({
  notes,
  trashedNotes = [],
  folders,
  activeNoteId,
  railCollapsed,
  trashOpen = false,
  onSetTrashOpen,
  onSetRailCollapsed,
  onSelectNote,
  onNewNote,
  onNewDatabase,
  onOpenCommandPalette,
  onDuplicateNote,
  onDeleteNote,
  onRestoreNote,
  onPurgeNote,
  onEmptyTrash,
  onRenameNote,
  onToggleNotePinned,
  onMoveNote,
  onNewFolder,
  onRenameFolder,
  onToggleFolderCollapsed,
  onDeleteFolder,
}: NotesSidebarProps) {
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => loadSidebarWidth());
  const [query, setQuery] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [expandedParents, setExpandedParents] = useState<Set<string>>(() => new Set());
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [draggingNoteId, setDraggingNoteId] = useState<string | null>(null);
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);
  const [armedDeleteKey, setArmedDeleteKey] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    kind: "note" | "folder";
    id: string;
    x: number;
    y: number;
  } | null>(null);
  const folderClickTimerRef = useRef<number | null>(null);
  const sidebarDragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      if (folderClickTimerRef.current !== null) {
        window.clearTimeout(folderClickTimerRef.current);
      }
      sidebarDragCleanupRef.current?.();
      sidebarDragCleanupRef.current = null;
    };
  }, []);

  const startRenameNote = useCallback((target: KnowledgeNote) => {
    setContextMenu(null);
    setEditingFolderId(null);
    setEditingNoteId(target.id);
  }, []);

  const startRenameFolder = useCallback((folder: NoteFolder) => {
    setContextMenu(null);
    setEditingNoteId(null);
    setEditingFolderId(folder.id);
  }, []);

  const commitRenameNote = useCallback(
    (noteId: string, draftValue: string) => {
      setEditingNoteId((cur) => (cur === noteId ? null : cur));
      const trimmed = draftValue.trim();
      if (trimmed) onRenameNote(noteId, trimmed);
    },
    [onRenameNote],
  );

  const commitRenameFolder = useCallback(
    (folderId: string, draftValue: string) => {
      setEditingFolderId((cur) => (cur === folderId ? null : cur));
      const trimmed = draftValue.trim();
      if (trimmed) onRenameFolder(folderId, trimmed);
    },
    [onRenameFolder],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setContextMenu(null);
        setArmedDeleteKey(null);
        return;
      }
      if (
        event.key === "F2" &&
        !railCollapsed &&
        activeNoteId &&
        !editingNoteId &&
        !editingFolderId
      ) {
        const activeEl = document.activeElement as HTMLElement | null;
        if (
          activeEl &&
          (activeEl.tagName === "INPUT" ||
            activeEl.tagName === "TEXTAREA" ||
            activeEl.tagName === "SELECT" ||
            activeEl.isContentEditable)
        ) {
          return;
        }
        const target = notes.find((n) => n.id === activeNoteId);
        if (target) {
          event.preventDefault();
          startRenameNote(target);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeNoteId, editingFolderId, editingNoteId, notes, railCollapsed, startRenameNote]);

  const handleCreateSubpage = useCallback(
    (folderId: string | null, parentId: string | null) => {
      onNewNote(folderId, parentId);
      if (parentId) {
        setExpandedParents((prev) => new Set(prev).add(parentId));
      }
    },
    [onNewNote],
  );

  const handleCreateFolder = useCallback(() => {
    const createdId = onNewFolder();
    if (createdId) {
      setContextMenu(null);
      setEditingNoteId(null);
      setEditingFolderId(createdId);
    }
  }, [onNewFolder]);

  // O(N) pre-indexed lookup sets (eliminates all O(N^2) `notes.some(...)` / `folders.some(...)` scans)
  const { noteIdSet, hasChildrenSet, nonEmptyFolderSet, allTags } = useMemo(() => {
    const nSet = new Set<string>();
    const pSet = new Set<string>();
    const fSet = new Set<string>();
    const tSet = new Set<string>();
    for (const n of notes) {
      nSet.add(n.id);
      if (n.parentId) pSet.add(n.parentId);
      if (n.folderId) fSet.add(n.folderId);
      for (const t of n.tags ?? []) tSet.add(t);
    }
    return {
      noteIdSet: nSet,
      hasChildrenSet: pSet,
      nonEmptyFolderSet: fSet,
      allTags: Array.from(tSet).sort(),
    };
  }, [notes]);

  const folderIdSet = useMemo(() => new Set(folders.map((f) => f.id)), [folders]);

  const searchResults = useMemo(
    () => searchKnowledgeNotes(notes, query, tagFilter),
    [notes, query, tagFilter],
  );

  const isFiltering = Boolean(query.trim() || tagFilter);
  const filteredNotes = useMemo(() => searchResults.map((r) => r.note), [searchResults]);
  const snippetById = useMemo(
    () => new Map(searchResults.map((r) => [r.note.id, r.snippet])),
    [searchResults],
  );

  const { pinnedNotes, childrenByParent, membersByFolder, topLevelUngroupedNotes } = useMemo(() => {
    const pinned: KnowledgeNote[] = [];
    const byParent = new Map<string, KnowledgeNote[]>();
    const byFolder = new Map<string, KnowledgeNote[]>();
    const ungrouped: KnowledgeNote[] = [];

    for (const n of filteredNotes) {
      if (n.pinned) pinned.push(n);
      const validParent = Boolean(n.parentId && noteIdSet.has(n.parentId));
      const validFolder = Boolean(n.folderId && folderIdSet.has(n.folderId));
      if (validParent && n.parentId) {
        const list = byParent.get(n.parentId) ?? [];
        list.push(n);
        byParent.set(n.parentId, list);
      } else if (validFolder && n.folderId) {
        const list = byFolder.get(n.folderId) ?? [];
        list.push(n);
        byFolder.set(n.folderId, list);
      } else if (!n.pinned) {
        ungrouped.push(n);
      }
    }

    return {
      pinnedNotes: pinned,
      childrenByParent: byParent,
      membersByFolder: byFolder,
      topLevelUngroupedNotes: ungrouped,
    };
  }, [filteredNotes, folderIdSet, noteIdSet]);

  const draggingCanMoveToRoot = useMemo(() => {
    if (!draggingNoteId) return false;
    const dragged = notes.find((n) => n.id === draggingNoteId);
    return Boolean(dragged && (dragged.folderId || dragged.parentId));
  }, [draggingNoteId, notes]);

  const renderNoteTree = (note: KnowledgeNote, depth = 0, showChildren = true) => {
    const isActive = note.id === activeNoteId;
    const isEditing = editingNoteId === note.id;
    const deleteKey = `note:${note.id}`;
    const isConfirmingDelete = armedDeleteKey === deleteKey;
    const kids = showChildren ? (childrenByParent.get(note.id) ?? []) : [];
    const hasKids = kids.length > 0;
    const expanded = expandedParents.has(note.id) || isFiltering;
    const snippet = snippetById.get(note.id);
    const hasContent =
      countNoteStats(note.blocks).chars > 0 || hasChildrenSet.has(note.id);

    return (
      <div key={`${note.id}:${depth}:${showChildren ? "t" : "p"}`}>
        <div
          draggable={!isEditing}
          onDragStart={(event) => {
            if (isEditing) {
              event.preventDefault();
              return;
            }
            event.dataTransfer.setData(NOTE_DRAG_MIME, note.id);
            event.dataTransfer.effectAllowed = "move";
            setDraggingNoteId(note.id);
          }}
          onDragEnd={() => {
            setDraggingNoteId(null);
            setDragOverTarget(null);
          }}
          onClick={() => {
            if (!isEditing) onSelectNote(note.id);
          }}
          onContextMenu={(event) => {
            event.preventDefault();
            event.stopPropagation();
            setContextMenu({ kind: "note", id: note.id, x: event.clientX, y: event.clientY });
          }}
          style={depth > 0 ? { paddingInlineStart: `${depth * 14 + 8}px` } : undefined}
          className={`group/note-row relative flex min-h-7 cursor-pointer flex-col justify-center rounded-md px-2 py-0.5 text-[12.5px] transition-colors select-none ${
            isActive
              ? "bg-hover/75 font-medium text-text"
              : "text-subtext hover:bg-hover/40 hover:text-text"
          }`}
        >
          <div className="flex items-center gap-1">
            {hasKids && (
              <button
                type="button"
                aria-label="展开子页面"
                onClick={(e) => {
                  e.stopPropagation();
                  setExpandedParents((prev) => {
                    const next = new Set(prev);
                    if (next.has(note.id)) next.delete(note.id);
                    else next.add(note.id);
                    return next;
                  });
                }}
                className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-muted hover:text-text"
              >
                <ToggleTriangle expanded={expanded} />
              </button>
            )}
            {isEditing ? (
              <InlineRenameInput
                initialValue={note.title}
                ariaLabel="编辑笔记标题"
                onCommit={(val) => commitRenameNote(note.id, val)}
                onCancel={() => setEditingNoteId(null)}
              />
            ) : (
              <>
                <span
                  onDoubleClick={(event) => {
                    event.stopPropagation();
                    startRenameNote(note);
                  }}
                  title={note.title.trim() || notesLabels().untitled}
                  className="min-w-0 flex-1 truncate"
                >
                  {note.title.trim() || notesLabels().untitled}
                </span>
                <div
                  className={`absolute end-1 top-1/2 flex -translate-y-1/2 items-center gap-0.5 rounded bg-surface/95 ps-1 transition-opacity ${
                    isConfirmingDelete
                      ? "opacity-100"
                      : "pointer-events-none opacity-0 group-hover/note-row:pointer-events-auto group-hover/note-row:opacity-100"
                  }`}
                >
                  <button
                    type="button"
                    aria-label="重命名笔记"
                    title="重命名 (F2)"
                    onClick={(event) => {
                      event.stopPropagation();
                      startRenameNote(note);
                    }}
                    className="flex h-4.5 w-4.5 items-center justify-center rounded-sm text-muted hover:bg-hover-strong hover:text-text"
                  >
                    <Pencil size={10} />
                  </button>
                  <button
                    type="button"
                    aria-label="新建子页面"
                    title="新建子页面"
                    onClick={(event) => {
                      event.stopPropagation();
                      handleCreateSubpage(note.folderId, note.id);
                    }}
                    className="flex h-4.5 w-4.5 items-center justify-center rounded-sm text-muted hover:bg-hover-strong hover:text-text"
                  >
                    <Plus size={11} />
                  </button>
                  <button
                    type="button"
                    aria-label="星标"
                    title={note.pinned ? "取消星标" : "星标置顶"}
                    onClick={(event) => {
                      event.stopPropagation();
                      onToggleNotePinned(note.id);
                    }}
                    className="flex h-4.5 w-4.5 items-center justify-center rounded-sm text-muted hover:bg-hover-strong hover:text-text"
                  >
                    <Star
                      size={11}
                      className={note.pinned ? "fill-amber-400 text-amber-400" : undefined}
                    />
                  </button>
                  <ConfirmDeleteButton
                    requireConfirm={hasContent}
                    ariaLabel={notesLabels().deleteNote}
                    confirmAriaLabel="确认删除笔记"
                    title={notesLabels().deleteNote}
                    iconSize={11}
                    buttonClassName="flex h-4.5 w-4.5 cursor-pointer items-center justify-center rounded-sm text-muted hover:bg-hover-strong hover:text-text"
                    onArmChange={(armed) =>
                      setArmedDeleteKey((cur) => (armed ? deleteKey : cur === deleteKey ? null : cur))
                    }
                    onDelete={() => onDeleteNote(note.id)}
                  />
                </div>
              </>
            )}
          </div>
          {snippet && !isEditing && (
            <div className="mt-0.5 truncate text-[10px] font-normal text-muted">
              {snippet}
            </div>
          )}
        </div>
        {hasKids && (
          <div className="orx-folio-collapse" data-open={expanded ? "true" : "false"}>
            <div className="orx-folio-collapse-inner">
              <div className="mt-0.5 flex flex-col gap-0.5 ps-3.5">
                {kids.map((child) => renderNoteTree(child, depth + 1, true))}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      {railCollapsed ? (
        <div className="flex w-10 shrink-0 flex-col items-center gap-1 border-e border-border-variant/70 bg-surface/30 py-2">
          <Tooltip side="end" content={notesLabels().appNotes}>
            <IconButton
              size="small"
              aria-label={notesLabels().appNotes}
              onClick={() => onSetRailCollapsed(false)}
            >
              <PanelLeftOpen size={15} />
            </IconButton>
          </Tooltip>
          <Tooltip side="end" content={notesLabels().newNote}>
            <IconButton
              size="small"
              aria-label={notesLabels().newNote}
              onClick={() => onNewNote(null)}
            >
              <Plus size={15} />
            </IconButton>
          </Tooltip>
        </div>
      ) : (
        <aside
          style={{ width: `${sidebarWidth}px` }}
          className="relative flex shrink-0 flex-col border-e border-border-variant/70 bg-surface/25 select-none"
        >
          {/* Draggable Sidebar Width Resizer */}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="拖拽调节笔记侧栏宽度"
            title="左右拖拽调节侧栏宽度 · 双击还原"
            onDoubleClick={() => {
              setSidebarWidth(212);
              try {
                localStorage.setItem(SIDEBAR_WIDTH_KEY, "212");
              } catch {
                // ignore
              }
            }}
            onPointerDown={(event) => {
              event.preventDefault();
              sidebarDragCleanupRef.current?.();
              const startX = event.clientX;
              const startW = sidebarWidth;
              let latest = startW;
              const onMove = (ev: PointerEvent) => {
                const raw = startW + (ev.clientX - startX);
                if (raw < 108) {
                  onSetRailCollapsed(true);
                  return;
                }
                latest = Math.round(Math.min(440, Math.max(156, raw)));
                setSidebarWidth(latest);
              };
              const cleanup = () => {
                window.removeEventListener("pointermove", onMove);
                window.removeEventListener("pointerup", onUp);
                window.removeEventListener("pointercancel", onUp);
                if (sidebarDragCleanupRef.current === cleanup) {
                  sidebarDragCleanupRef.current = null;
                }
              };
              const onUp = () => {
                cleanup();
                try {
                  localStorage.setItem(SIDEBAR_WIDTH_KEY, String(latest));
                } catch {
                  // ignore
                }
              };
              sidebarDragCleanupRef.current = cleanup;
              window.addEventListener("pointermove", onMove);
              window.addEventListener("pointerup", onUp);
              window.addEventListener("pointercancel", onUp);
            }}
            className="absolute inset-y-0 -end-1 z-20 w-2 cursor-col-resize transition-colors hover:bg-resizer-hover active:bg-border-strong"
          />

          <div className="flex h-9 shrink-0 items-center justify-between gap-1 px-2.5">
            <div className="flex min-w-0 items-center gap-1.5">
              <BookOpen size={13} className="shrink-0 text-subtext" />
              <span className="truncate text-xs font-semibold tracking-tight text-text">
                {notesLabels().appNotes}
              </span>
              <span className="font-mono text-[10.5px] text-muted">{notes.length}</span>
            </div>
            <div className="flex items-center gap-0.5 text-subtext">
              {onNewDatabase && (
                <Tooltip content="新建数据表（消融实验 / 文献 / Bug 看板）">
                  <IconButton
                    size="small"
                    aria-label="新建数据表"
                    onClick={() => onNewDatabase("experiments")}
                  >
                    <Table2 size={13} />
                  </IconButton>
                </Tooltip>
              )}
              <Tooltip content={notesLabels().newFolder}>
                <IconButton
                  size="small"
                  aria-label={notesLabels().newFolder}
                  onClick={handleCreateFolder}
                >
                  <FolderPlus size={13} />
                </IconButton>
              </Tooltip>
              <Tooltip content={notesLabels().newNote}>
                <IconButton
                  size="small"
                  aria-label={notesLabels().newNote}
                  onClick={() => onNewNote(null)}
                >
                  <Plus size={14} />
                </IconButton>
              </Tooltip>
              <Tooltip content="收起笔记侧栏">
                <IconButton
                  size="small"
                  aria-label="收起笔记侧栏"
                  onClick={() => onSetRailCollapsed(true)}
                >
                  <PanelLeftClose size={13} />
                </IconButton>
              </Tooltip>
            </div>
          </div>

          <div className="border-b border-border-variant/50 px-2.5 pb-2.5">
            <div className="flex h-7.5 items-center gap-1.5 rounded-lg border border-border-variant/80 bg-surface/40 px-2.5 transition-colors focus-within:border-border focus-within:bg-background">
              <Search size={12} className="shrink-0 text-muted/80" />
              <input
                spellCheck={false}
                value={query}
                onFocus={() => setSearchFocused(true)}
                onBlur={() => window.setTimeout(() => setSearchFocused(false), 160)}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索笔记..."
                aria-label="搜索笔记"
                className="orx-ghost-input min-w-0 flex-1 text-[11.5px] text-text placeholder:text-muted/70"
              />
              {query ? (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  className="flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded text-muted hover:text-text"
                  aria-label="Clear search"
                >
                  <X size={11} />
                </button>
              ) : (
                onOpenCommandPalette && (
                  <button
                    type="button"
                    onClick={onOpenCommandPalette}
                    title="打开全局命令面板与中文搜索 (Ctrl/Cmd+K)"
                    className="shrink-0 cursor-pointer rounded border border-border-variant/80 px-1 py-0.2 font-mono text-[9.5px] text-muted hover:border-border hover:text-text"
                  >
                    ⌘K
                  </button>
                )
              )}
            </div>

            {allTags.length > 0 && (searchFocused || Boolean(query.trim()) || Boolean(tagFilter)) && (
              <div className="mt-2 flex flex-wrap items-center gap-1">
                {allTags.map((tag) => {
                  const active = tagFilter === tag;
                  return (
                    <button
                      key={tag}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setTagFilter(active ? null : tag)}
                      className={`inline-flex h-[19px] cursor-pointer items-center gap-1 rounded-full border px-2 text-[10px] transition-colors ${
                        active
                          ? "border-text bg-text font-medium text-background"
                          : "border-border-variant/80 bg-surface/45 text-subtext hover:border-border hover:bg-surface hover:text-text"
                      }`}
                    >
                      <span
                        className={`h-1 w-1 rounded-full ${
                          active ? "bg-background/80" : "bg-subtext/55"
                        }`}
                      />
                      <span>{tag}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex flex-1 flex-col gap-1 overflow-y-auto px-2 pt-2 pb-3 [scrollbar-width:thin]">
            {/* Pinned / Favorites section */}
            {pinnedNotes.length > 0 && (
              <div className="mb-1 border-b border-border-variant/50 pb-2">
                <div className="flex items-center gap-1.5 px-2 py-1 text-[10px] font-medium tracking-wider text-muted uppercase">
                  <Star size={10} className="shrink-0 text-muted" />
                  <span>星标</span>
                </div>
                <div className="flex flex-col gap-0.5">
                  {pinnedNotes.map((n) => renderNoteTree(n, 0, true))}
                </div>
              </div>
            )}

            {/* Folders */}
            {folders.map((folder) => {
              const members = membersByFolder.get(folder.id) ?? [];
              const isEditing = editingFolderId === folder.id;
              const deleteKey = `folder:${folder.id}`;
              const isConfirmingDelete = armedDeleteKey === deleteKey;
              const isDragTarget = dragOverTarget === folder.id;
              const expanded = !folder.collapsed || isFiltering;
              const hasMembers = nonEmptyFolderSet.has(folder.id);

              return (
                <div
                  key={folder.id}
                  onDragOver={(event) => {
                    if (event.dataTransfer.types.includes(NOTE_DRAG_MIME)) {
                      event.preventDefault();
                      event.dataTransfer.dropEffect = "move";
                      if (dragOverTarget !== folder.id) setDragOverTarget(folder.id);
                    }
                  }}
                  onDragLeave={() => {
                    if (dragOverTarget === folder.id) setDragOverTarget(null);
                  }}
                  onDrop={(event) => {
                    setDragOverTarget(null);
                    setDraggingNoteId(null);
                    const noteId = event.dataTransfer.getData(NOTE_DRAG_MIME);
                    if (noteId) {
                      event.preventDefault();
                      onMoveNote(noteId, folder.id, null);
                    }
                  }}
                  className={`rounded-md transition-colors ${isDragTarget ? "bg-surface ring-1 ring-border" : ""}`}
                >
                  <div
                    onContextMenu={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      setContextMenu({
                        kind: "folder",
                        id: folder.id,
                        x: event.clientX,
                        y: event.clientY,
                      });
                    }}
                    className="group/nfolder relative flex h-7 items-center justify-between gap-1 rounded-md px-1.5 hover:bg-hover/40"
                  >
                    {isEditing ? (
                      <InlineRenameInput
                        initialValue={folder.name}
                        ariaLabel="编辑文件夹名称"
                        className="h-6 min-w-0 flex-1 rounded border border-border bg-background px-2 text-xs font-medium text-text outline-none select-text"
                        onCommit={(val) => commitRenameFolder(folder.id, val)}
                        onCancel={() => setEditingFolderId(null)}
                      />
                    ) : (
                      <>
                        <div className="flex min-w-0 flex-1 items-center gap-1">
                          <button
                            type="button"
                            aria-label={expanded ? "收起文件夹" : "展开文件夹"}
                            onClick={(event) => {
                              event.stopPropagation();
                              onToggleFolderCollapsed(folder.id);
                            }}
                            className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-muted hover:text-text"
                          >
                            <ToggleTriangle expanded={expanded} />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (folderClickTimerRef.current !== null) {
                                window.clearTimeout(folderClickTimerRef.current);
                              }
                              folderClickTimerRef.current = window.setTimeout(() => {
                                folderClickTimerRef.current = null;
                                onToggleFolderCollapsed(folder.id);
                              }, 180);
                            }}
                            onDoubleClick={(event) => {
                              event.stopPropagation();
                              if (folderClickTimerRef.current !== null) {
                                window.clearTimeout(folderClickTimerRef.current);
                                folderClickTimerRef.current = null;
                              }
                              startRenameFolder(folder);
                            }}
                            title="单击展开/收起，双击重命名"
                            className="flex min-w-0 flex-1 items-center gap-1.5 text-start text-[12px] font-medium text-text"
                          >
                            <span className="truncate">
                              {folder.name || notesLabels().untitledFolder}
                            </span>
                            {members.length > 0 && (
                              <span className="font-mono text-[10px] font-normal text-muted/65">
                                {members.length}
                              </span>
                            )}
                          </button>
                        </div>

                        <div
                          className={`absolute end-1 top-1/2 flex -translate-y-1/2 items-center gap-0.5 rounded bg-surface/95 ps-1 transition-opacity ${
                            isConfirmingDelete
                              ? "opacity-100"
                              : "pointer-events-none opacity-0 group-hover/nfolder:pointer-events-auto group-hover/nfolder:opacity-100"
                          }`}
                        >
                          <button
                            type="button"
                            aria-label="重命名文件夹"
                            title="重命名文件夹"
                            onClick={(event) => {
                              event.stopPropagation();
                              startRenameFolder(folder);
                            }}
                            className="flex h-5 w-5 items-center justify-center rounded-sm text-subtext hover:bg-hover-strong hover:text-text"
                          >
                            <Pencil size={11} />
                          </button>
                          <button
                            type="button"
                            aria-label={notesLabels().newNote}
                            title={notesLabels().newNote}
                            onClick={(event) => {
                              event.stopPropagation();
                              onNewNote(folder.id);
                            }}
                            className="flex h-5 w-5 items-center justify-center rounded-sm text-subtext hover:bg-hover-strong hover:text-text"
                          >
                            <Plus size={12} />
                          </button>
                          <ConfirmDeleteButton
                            requireConfirm={hasMembers}
                            ariaLabel={notesLabels().deleteFolder}
                            confirmAriaLabel="确认删除文件夹"
                            title={notesLabels().deleteFolder}
                            iconSize={11}
                            buttonClassName="flex h-5 w-5 cursor-pointer items-center justify-center rounded-sm text-subtext hover:bg-hover-strong hover:text-text"
                            onArmChange={(armed) =>
                              setArmedDeleteKey((cur) =>
                                armed ? deleteKey : cur === deleteKey ? null : cur,
                              )
                            }
                            onDelete={() => onDeleteFolder(folder.id)}
                          />
                        </div>
                      </>
                    )}
                  </div>
                  {members.length > 0 && (
                    <div className="orx-folio-collapse" data-open={expanded ? "true" : "false"}>
                      <div className="orx-folio-collapse-inner">
                        <div className="mt-0.5 flex flex-col gap-0.5 ps-3.5">
                          {members.map((n) => renderNoteTree(n, 0, true))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}

            {/* Ungrouped & nested pages */}
            <div
              className={`flex flex-1 flex-col gap-0.5 rounded-md pt-0.5 transition-colors ${
                dragOverTarget === "ungrouped" ? "bg-surface ring-1 ring-border" : ""
              }`}
              onDragOver={(event) => {
                if (event.dataTransfer.types.includes(NOTE_DRAG_MIME)) {
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                  if (dragOverTarget !== "ungrouped") setDragOverTarget("ungrouped");
                }
              }}
              onDragLeave={() => {
                if (dragOverTarget === "ungrouped") setDragOverTarget(null);
              }}
              onDrop={(event) => {
                setDragOverTarget(null);
                setDraggingNoteId(null);
                const noteId = event.dataTransfer.getData(NOTE_DRAG_MIME);
                if (noteId) {
                  event.preventDefault();
                  onMoveNote(noteId, null, null);
                }
              }}
            >
              {draggingCanMoveToRoot && (
                <div
                  className={`mx-1 mb-1 flex items-center justify-center gap-1.5 rounded-md border border-dashed px-2 py-2 text-[11px] transition-colors ${
                    dragOverTarget === "ungrouped"
                      ? "border-text/60 bg-panel text-text"
                      : "border-border text-subtext"
                  }`}
                >
                  <FolderOutput size={12} />
                  <span>松开移至根目录</span>
                </div>
              )}
              {folders.length > 0 && topLevelUngroupedNotes.length > 0 && (
                <div className="mt-1.5 px-2 pb-1 text-[10px] font-medium tracking-widest text-muted/80 uppercase">
                  文档
                </div>
              )}
              {topLevelUngroupedNotes.map((n) => renderNoteTree(n, 0, true))}
              {isFiltering && filteredNotes.length === 0 && (
                <div className="px-2 py-6 text-center text-xs text-muted">
                  没有匹配的笔记内容
                </div>
              )}
            </div>
          </div>

          {/* Wolai-style Soft-Delete Trash Footer Drawer */}
          {onSetTrashOpen && (
            <div className="shrink-0 border-t border-border-variant/60 bg-background/80 px-2 py-1.5">
              <div className="flex items-center justify-between gap-1">
                <button
                  type="button"
                  onClick={() => onSetTrashOpen(!trashOpen)}
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 text-[11px] text-subtext transition-colors hover:bg-surface hover:text-text"
                >
                  <Trash2 size={12} className="shrink-0 text-muted" />
                  <span className="truncate">回收站</span>
                  {trashedNotes.length > 0 && (
                    <span className="rounded-full bg-surface px-1.5 py-0.2 font-mono text-[10px] text-muted">
                      {trashedNotes.length}
                    </span>
                  )}
                </button>
                {trashOpen && trashedNotes.length > 0 && onEmptyTrash && (
                  <button
                    type="button"
                    onClick={onEmptyTrash}
                    className="shrink-0 cursor-pointer rounded px-1.5 py-0.5 text-[10px] text-rose-500 hover:bg-rose-500/10"
                  >
                    清空
                  </button>
                )}
              </div>

              {trashOpen && (
                <div className="mt-1.5 flex max-h-44 flex-col gap-1 overflow-y-auto [scrollbar-width:thin]">
                  {trashedNotes.length === 0 ? (
                    <div className="px-2 py-2.5 text-center text-[10.5px] text-muted">
                      回收站为空
                    </div>
                  ) : (
                    trashedNotes.map((tn) => (
                      <div
                        key={tn.id}
                        className="flex items-center gap-1 rounded-md border border-border-variant/60 bg-surface/35 px-2 py-1 text-[11px]"
                      >
                        <span className="min-w-0 flex-1 truncate text-subtext" title={tn.title || "未命名笔记"}>
                          {tn.title || "未命名笔记"}
                        </span>
                        {onRestoreNote && (
                          <button
                            type="button"
                            onClick={() => onRestoreNote(tn.id)}
                            title="还原笔记"
                            aria-label="还原笔记"
                            className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-subtext hover:bg-background hover:text-text"
                          >
                            <RotateCcw size={11} />
                          </button>
                        )}
                        {onPurgeNote && (
                          <button
                            type="button"
                            onClick={() => onPurgeNote(tn.id)}
                            title="永久删除"
                            aria-label="永久删除"
                            className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted hover:bg-rose-500/15 hover:text-rose-500"
                          >
                            <X size={11} />
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          )}
        </aside>
      )}

      {/* Compact Sidebar Right-Click Context Menu */}
      {contextMenu &&
        (() => {
          const menuLeft =
            typeof window !== "undefined"
              ? Math.min(contextMenu.x, window.innerWidth - 190)
              : contextMenu.x;
          const menuTop =
            typeof window !== "undefined"
              ? Math.min(contextMenu.y, window.innerHeight - 230)
              : contextMenu.y;
          const targetNote =
            contextMenu.kind === "note"
              ? (notes.find((n) => n.id === contextMenu.id) ?? null)
              : null;
          const targetFolder =
            contextMenu.kind === "folder"
              ? (folders.find((f) => f.id === contextMenu.id) ?? null)
              : null;
          if (!targetNote && !targetFolder) return null;
          return (
            <>
              <div
                className="fixed inset-0 z-40"
                onClick={() => setContextMenu(null)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  setContextMenu(null);
                }}
              />
              <div
                role="menu"
                style={{ left: `${menuLeft}px`, top: `${menuTop}px` }}
                className="fixed z-50 w-44 rounded-lg border border-border bg-background p-1 text-xs text-text shadow-xl"
              >
                {targetNote && (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => startRenameNote(targetNote)}
                      className="flex h-7 w-full items-center justify-between rounded-md px-2 hover:bg-surface"
                    >
                      <span className="flex items-center gap-2">
                        <Pencil size={12} className="text-subtext" />
                        重命名
                      </span>
                      <span className="font-mono text-[10px] text-muted">F2</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setContextMenu(null);
                        handleCreateSubpage(targetNote.folderId, targetNote.id);
                      }}
                      className="flex h-7 w-full items-center gap-2 rounded-md px-2 hover:bg-surface"
                    >
                      <FilePlus2 size={12} className="text-subtext" />
                      新建子页面
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setContextMenu(null);
                        onDuplicateNote(targetNote.id);
                      }}
                      className="flex h-7 w-full items-center gap-2 rounded-md px-2 hover:bg-surface"
                    >
                      <CopyPlus size={12} className="text-subtext" />
                      复制副本
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setContextMenu(null);
                        onToggleNotePinned(targetNote.id);
                      }}
                      className="flex h-7 w-full items-center gap-2 rounded-md px-2 hover:bg-surface"
                    >
                      <Star
                        size={12}
                        className={
                          targetNote.pinned ? "fill-amber-400 text-amber-400" : "text-subtext"
                        }
                      />
                      {targetNote.pinned ? "取消星标" : "星标置顶"}
                    </button>
                    {(targetNote.folderId || targetNote.parentId) && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setContextMenu(null);
                          onMoveNote(targetNote.id, null, null);
                        }}
                        className="flex h-7 w-full items-center gap-2 rounded-md px-2 hover:bg-surface"
                      >
                        <FolderOutput size={12} className="text-subtext" />
                        移至根目录
                      </button>
                    )}
                    <div className="my-1 border-t border-border-variant/70" />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setContextMenu(null);
                        onDeleteNote(targetNote.id);
                      }}
                      className="flex h-7 w-full items-center gap-2 rounded-md px-2 text-red-500 hover:bg-surface"
                    >
                      <Trash2 size={12} />
                      删除笔记
                    </button>
                  </>
                )}
                {targetFolder && (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => startRenameFolder(targetFolder)}
                      className="flex h-7 w-full items-center gap-2 rounded-md px-2 hover:bg-surface"
                    >
                      <Pencil size={12} className="text-subtext" />
                      重命名文件夹
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setContextMenu(null);
                        onNewNote(targetFolder.id);
                      }}
                      className="flex h-7 w-full items-center gap-2 rounded-md px-2 hover:bg-surface"
                    >
                      <Plus size={12} className="text-subtext" />
                      在此新建笔记
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setContextMenu(null);
                        onToggleFolderCollapsed(targetFolder.id);
                      }}
                      className="flex h-7 w-full items-center gap-2 rounded-md px-2 hover:bg-surface"
                    >
                      <FolderOpen size={12} className="text-subtext" />
                      {targetFolder.collapsed ? "展开文件夹" : "收起文件夹"}
                    </button>
                    <div className="my-1 border-t border-border-variant/70" />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setContextMenu(null);
                        onDeleteFolder(targetFolder.id);
                      }}
                      className="flex h-7 w-full items-center gap-2 rounded-md px-2 text-red-500 hover:bg-surface"
                    >
                      <Trash2 size={12} />
                      删除文件夹
                    </button>
                  </>
                )}
              </div>
            </>
          );
        })()}
    </>
  );
});
