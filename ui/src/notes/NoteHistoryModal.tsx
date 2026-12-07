import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bookmark,
  BookmarkPlus,
  Bot,
  Camera,
  ChevronDown,
  ChevronsDown,
  Clock,
  CloudOff,
  CopyPlus,
  Diff,
  Eye,
  HardDrive,
  History,
  Loader2,
  type LucideIcon,
  Pencil,
  Power,
  RotateCcw,
  Trash2,
  Undo2,
} from "lucide-react";
import { Button, showAlert } from "../components/ui";
import {
  fetchNoteHistoryLog,
  fetchNoteHistoryPage,
  groupNoteHistory,
  restoreNoteHistoryPage,
  type NoteHistoryEntry,
  type NoteHistoryListing,
} from "./noteHistoryLogClient";
import {
  computeLineDiff,
  createNoteVersionSnapshot,
  deleteNoteVersionSnapshot,
  fetchNoteHistory,
  noteSnapshotPlainText,
  type NoteVersionSnapshot,
} from "./noteHistoryStore";
import { countNoteStats, type KnowledgeNote, type NoteBlockLike } from "./notesStore";
import { NotesModal, NotesSegmentedTabs } from "./NotesUiPrimitives";

const CURRENT = "__current__";
const LOG_PAGE = 200;
/** What the dev server calls a browser page that was not saved because the disk was ahead of it. */
const UNSAVED_LABEL = "unsaved";
/** What the dev server calls the page as it found it when it started. */
const STARTUP_LABEL = "startup";

function formatSnapshotClock(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const hhmm = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (sameDay) return `今天 ${hhmm}`;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hhmm}`;
}

function clock(ts: number, withSeconds = false): string {
  return new Date(ts).toLocaleTimeString(
    [],
    withSeconds ? { hour: "2-digit", minute: "2-digit", second: "2-digit" } : { hour: "2-digit", minute: "2-digit" },
  );
}

/** Who made a save, and the name the user gave it, if any. */
function sourceLabel(source: string, label?: string): string {
  const kind: Record<string, string> = {
    manual: "手动存档",
    mcp: "AI 工具写入",
    "restore-backup": "恢复前备份",
    restore: "恢复",
    external: label === STARTUP_LABEL ? "启动时的内容" : "其它程序写入",
    editor: label === UNSAVED_LABEL ? "浏览器里没存上的一版" : "编辑器保存",
    auto: "自动快照",
  };
  const what = kind[source] ?? "自动快照";
  const name = shownLabel({ label });
  if (!name || name === what) return what;
  return source === "mcp" ? `AI 工具 · ${name}` : `${name} · ${what}`;
}

/** An icon stands for who made the save; the words are in the tooltip. */
function SourceIcon({ source, label }: { source: string; label?: string }) {
  let Icon: LucideIcon = Pencil;
  if (source === "editor" && label === UNSAVED_LABEL) Icon = CloudOff;
  else if (source === "mcp") Icon = Bot;
  else if (source === "external") Icon = label === STARTUP_LABEL ? Power : HardDrive;
  else if (source === "manual") Icon = Bookmark;
  else if (source === "restore") Icon = RotateCcw;
  else if (source === "restore-backup") Icon = Undo2;
  else if (source === "auto") Icon = Camera;
  return (
    <span title={sourceLabel(source, label)} className="flex shrink-0 items-center text-muted">
      <Icon size={11} />
    </span>
  );
}

/** The label shown next to a save. The two labels the server uses as markers are explained by their icon. */
function shownLabel(entry: { label?: string }): string | undefined {
  return entry.label === UNSAVED_LABEL || entry.label === STARTUP_LABEL ? undefined : entry.label;
}

const rowClass = (active: boolean): string =>
  `flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-start transition-colors ${
    active ? "bg-panel text-text" : "text-subtext hover:bg-surface hover:text-text"
  }`;

function extractInlinePreview(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((item) => {
      if (!item || typeof item !== "object") return "";
      const obj = item as Record<string, unknown>;
      if (obj.type === "inlineMath" && obj.props && typeof (obj.props as Record<string, unknown>).latex === "string") {
        return `$${String((obj.props as Record<string, unknown>).latex)}$`;
      }
      if (typeof obj.text === "string") return obj.text;
      if (Array.isArray(obj.content)) return extractInlinePreview(obj.content);
      return "";
    })
    .join("");
}

function SnapshotBlocksPreview({ blocks }: { blocks: readonly NoteBlockLike[] }) {
  const renderList = (list: readonly NoteBlockLike[], depth = 0): React.ReactNode =>
    list.map((b, idx) => {
      if (!b || typeof b !== "object") return null;
      const key = `${b.id || idx}_${depth}`;
      const text = extractInlinePreview(b.content).trim();
      const children =
        Array.isArray(b.children) && b.children.length > 0 ? (
          <div className="mt-1 border-s border-border-variant ps-3">{renderList(b.children, depth + 1)}</div>
        ) : null;

      if (b.type === "heading") {
        const lvl = Number(b.props?.level ?? 2);
        return (
          <div key={key} className="mt-3 mb-1">
            <div
              className={`font-semibold text-text ${
                lvl === 1 ? "text-base" : lvl === 2 ? "text-[14px]" : "text-[13px]"
              }`}
            >
              {text || "（空标题）"}
            </div>
            {children}
          </div>
        );
      }
      if (b.type === "math") {
        return (
          <div
            key={key}
            className="my-1.5 rounded border border-border-variant bg-surface/40 px-2.5 py-1.5 font-mono text-[11.5px] text-text"
          >
            {`$$ ${String(b.props?.latex ?? "")} $$`}
          </div>
        );
      }
      if (b.type === "codeBlock") {
        return (
          <pre
            key={key}
            className="my-1.5 overflow-x-auto rounded border border-border-variant bg-surface/55 p-2 font-mono text-[11px] text-subtext"
          >
            {text}
          </pre>
        );
      }
      if (b.type === "callout") {
        return (
          <div
            key={key}
            className="my-1.5 flex items-start gap-2 rounded border border-border-variant bg-surface/45 px-2.5 py-1.5 text-xs text-text"
          >
            <span>{String(b.props?.icon ?? "§")}</span>
            <div className="min-w-0 flex-1">{text}</div>
          </div>
        );
      }
      if (b.type === "paperCard") {
        return (
          <div
            key={key}
            className="my-1.5 rounded border border-border-variant bg-surface/35 px-2.5 py-1.5 text-xs text-text"
          >
            <span className="font-medium">{String(b.props?.title || b.props?.paperId || "文献卡片")}</span>
            {typeof b.props?.userNote === "string" && b.props.userNote.trim() && (
              <div className="mt-1 whitespace-pre-wrap text-[11px] text-subtext">
                {b.props.userNote.trim().slice(0, 220)}
              </div>
            )}
          </div>
        );
      }
      if (b.type === "mediaAsset") {
        return (
          <div key={key} className="my-1 text-[11px] text-muted">
            [{b.props?.kind === "video" ? "视频" : "图片"}] {String(b.props?.caption || b.props?.name || "")}
          </div>
        );
      }
      if (b.type === "chatEmbed") {
        return (
          <div key={key} className="my-1 text-[11px] text-muted">
            [嵌入对话] {String(b.props?.customTitle || b.props?.title || b.props?.sessionId || "")}
          </div>
        );
      }
      if (b.type === "widget") {
        return (
          <div key={key} className="my-1 text-[11px] text-muted">
            [交互组件] {String(b.props?.componentId || "")}
          </div>
        );
      }
      if (!text && !children) return null;
      return (
        <div key={key} className="my-1 text-[12.5px] leading-relaxed text-text">
          {b.type === "toggleListItem" && <span className="me-1 text-muted">▸</span>}
          {b.type === "checkListItem" && (
            <span className="me-1 font-mono text-muted">{b.props?.checked ? "[x]" : "[ ]"}</span>
          )}
          <span>{text}</span>
          {children}
        </div>
      );
    });

  return <div className="flex flex-col">{renderList(blocks)}</div>;
}

/**
 * Note Version History. It lists the note's complete history, every save grouped by day and by
 * stretch of writing, where the server keeps one; where it does not, the 80-version snapshot list
 * stands in. The selected save is previewed or diffed against the live note. Restoring always
 * backs up the live content first, and a name can be put on the current content.
 */
export function NoteHistoryModal({
  note,
  liveBlocks,
  onClose,
  onRestoreVersion,
  onForkVersionAsNewNote,
}: {
  note: KnowledgeNote;
  liveBlocks: NoteBlockLike[];
  onClose: () => void;
  onRestoreVersion: (snapshot: NoteVersionSnapshot) => Promise<void>;
  onForkVersionAsNewNote: (snapshot: NoteVersionSnapshot) => void;
}) {
  /** Null until the server has answered whether it keeps the complete history. */
  const [hasLog, setHasLog] = useState<boolean | null>(null);
  const [logEntries, setLogEntries] = useState<NoteHistoryEntry[]>([]);
  const [logTotal, setLogTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [pageLoading, setPageLoading] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [versions, setVersions] = useState<NoteVersionSnapshot[]>([]);
  const [selectedId, setSelectedId] = useState<string>(CURRENT);
  const [selectedVersion, setSelectedVersion] = useState<NoteVersionSnapshot | null>(null);
  const [viewMode, setViewMode] = useState<"preview" | "diff">("preview");
  const [checkpointLabel, setCheckpointLabel] = useState("");
  const [savingSnap, setSavingSnap] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const pageRequest = useRef(0);
  const listRef = useRef<HTMLDivElement | null>(null);
  const loadingMoreRef = useRef(false);

  const liveStats = useMemo(() => countNoteStats(liveBlocks), [liveBlocks]);
  const days = useMemo(() => groupNoteHistory(logEntries), [logEntries]);
  const selectedIsLogged = selectedId !== CURRENT && logEntries.some((e) => e.hash === selectedId);

  const showCurrent = useCallback(() => {
    setSelectedId(CURRENT);
    setSelectedVersion(null);
  }, []);

  const selectLogged = useCallback(
    async (entry: NoteHistoryEntry) => {
      const request = (pageRequest.current += 1);
      setSelectedId(entry.hash);
      setPageLoading(true);
      try {
        const page = await fetchNoteHistoryPage(note.id, entry.hash);
        if (request !== pageRequest.current) return; // a later click has taken over
        if (!page) {
          showCurrent();
          showAlert("读不到这次保存的内容", "error");
          return;
        }
        const blocks = Array.isArray(page.blocks) ? page.blocks : [];
        const stats = countNoteStats(blocks);
        setSelectedVersion({
          id: entry.hash,
          noteId: note.id,
          ts: entry.ts,
          source: entry.source as NoteVersionSnapshot["source"],
          label: entry.label,
          title: typeof page.title === "string" ? page.title : "",
          blocks,
          chars: stats.chars,
          blockCount: stats.blocks,
          contentHash: entry.hash,
        });
      } finally {
        if (request === pageRequest.current) setPageLoading(false);
      }
    },
    [note.id, showCurrent],
  );

  const load = useCallback(async (): Promise<NoteHistoryListing | null> => {
    setLoading(true);
    try {
      const listing = await fetchNoteHistoryLog(note.id, { limit: LOG_PAGE });
      setHasLog(listing !== null);
      showCurrent();
      setExpanded(new Set());
      if (listing) {
        setLogEntries(listing.entries);
        setLogTotal(listing.total);
      } else {
        // No complete history on this server: the 80-version list stands in.
        setVersions(await fetchNoteHistory(note.id));
      }
      return listing;
    } finally {
      setLoading(false);
    }
  }, [note.id, showCurrent]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || logEntries.length === 0 || logEntries.length >= logTotal) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      // Paging by save number: saves that come in meanwhile are appended and shift nothing.
      const before = Math.min(...logEntries.map((e) => e.index));
      const more = await fetchNoteHistoryLog(note.id, { before, limit: LOG_PAGE });
      if (!more) return;
      setLogEntries((cur) => {
        const known = new Set(cur.map((e) => e.hash));
        return [...cur, ...more.entries.filter((e) => !known.has(e.hash))];
      });
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [logEntries, logTotal, note.id]);

  /** Older saves are fetched as the list is scrolled to its end, and until it fills the panel. */
  const fillList = useCallback(() => {
    const list = listRef.current;
    if (!list || list.scrollHeight - list.scrollTop - list.clientHeight > 160) return;
    void loadMore();
  }, [loadMore]);

  useEffect(() => {
    fillList();
  }, [fillList]);

  const livePlainText = useMemo(
    () => noteSnapshotPlainText(note.title, liveBlocks),
    [liveBlocks, note.title],
  );

  const diffRows = useMemo(
    () => (selectedVersion ? computeLineDiff(noteSnapshotPlainText(selectedVersion.title, selectedVersion.blocks), livePlainText) : []),
    [livePlainText, selectedVersion],
  );

  const diffStats = useMemo(() => {
    let added = 0;
    let removed = 0;
    for (const r of diffRows) {
      if (r.kind === "add") added += 1;
      else if (r.kind === "del") removed += 1;
    }
    return { added, removed };
  }, [diffRows]);

  const handleSaveCheckpoint = async () => {
    setSavingSnap(true);
    try {
      const live = { id: note.id, title: note.title, blocks: liveBlocks };
      const label = checkpointLabel.trim() || "手动存档";
      setCheckpointLabel("");
      if (hasLog) {
        // A name for the save that holds the live content; content not recorded yet becomes a save.
        await createNoteVersionSnapshot(live, { source: "manual", label });
        const listing = await load();
        if (listing?.entries[0]) await selectLogged(listing.entries[0]);
        showAlert("已为当前内容命名", "success");
        return;
      }
      const created = await createNoteVersionSnapshot(live, { source: "manual", label });
      const refreshed = await fetchNoteHistory(note.id);
      const next = refreshed.length > 0 ? refreshed : [created, ...versions];
      setVersions(next);
      setSelectedId(created.id);
      setSelectedVersion(created);
      showAlert("已保存当前版本快照", "success");
    } catch (err) {
      showAlert(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSavingSnap(false);
    }
  };

  const handleDeleteSnapshot = async (versionId: string) => {
    const next = await deleteNoteVersionSnapshot(note.id, versionId);
    setVersions(next);
    if (selectedId === versionId) {
      setSelectedId(next[0]?.id ?? CURRENT);
      setSelectedVersion(next[0] ?? null);
    }
  };

  const handleRestore = async () => {
    if (!selectedVersion || restoring) return;
    setRestoring(true);
    try {
      // Always back up the live version before restoring so recovery is 100% reversible
      await createNoteVersionSnapshot(
        { id: note.id, title: note.title, blocks: liveBlocks },
        { source: "restore-backup", label: "恢复前自动备份" },
      );
      // A save of the complete history is put back by the server, which records the restore and
      // tells the open tabs; a snapshot of the 80-version list goes through the editor as before.
      if (selectedIsLogged) await restoreNoteHistoryPage(note.id, selectedVersion.id);
      else await onRestoreVersion(selectedVersion);
      onClose();
      showAlert(`已恢复至 ${formatSnapshotClock(selectedVersion.ts)} 版本`, "success");
    } catch (err) {
      showAlert(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setRestoring(false);
    }
  };

  const toggleSession = (key: string) =>
    setExpanded((cur) => {
      const next = new Set(cur);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <NotesModal
      ariaLabel="版本历史"
      icon={<History size={15} className="text-subtext" />}
      title="版本历史"
      maxWidthClass="max-w-4xl"
      onClose={onClose}
      headerCenter={
        <NotesSegmentedTabs
          size="xs"
          value={viewMode}
          onChange={setViewMode}
          items={[
            { id: "preview", label: "内容预览", icon: <Eye size={11} /> },
            { id: "diff", label: "差异对比", icon: <Diff size={11} /> },
          ]}
        />
      }
      footer={
        selectedVersion ? (
          <div className="flex w-full items-center justify-between gap-2">
            <span className="text-[11px] text-muted">
              恢复前会自动备份当前内容，可随时切回
            </span>
            <div className="flex items-center gap-2">
              <Button
                size="small"
                variant="ghost"
                onClick={() => {
                  onForkVersionAsNewNote(selectedVersion);
                  onClose();
                }}
              >
                <CopyPlus size={12} />
                <span>复制为新笔记</span>
              </Button>
              <Button
                size="small"
                variant="primary"
                disabled={restoring}
                onClick={() => void handleRestore()}
              >
                {restoring ? <Loader2 size={12} className="animate-spin" /> : <RotateCcw size={12} />}
                <span>恢复此版本</span>
              </Button>
            </div>
          </div>
        ) : undefined
      }
    >
      <div className="grid h-[62vh] min-h-80 grid-cols-1 gap-3 md:grid-cols-[1fr_248px]">
        {/* Left: the selected save as blocks, or line by line against the live note */}
        <div className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-border-variant bg-surface/20">
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border-variant/70 bg-surface/40 px-3.5 py-2 text-xs">
            <div className="min-w-0">
              <div className="truncate font-semibold text-text">
                {selectedVersion ? selectedVersion.title || "未命名笔记" : note.title || "未命名笔记"}
              </div>
              <div className="mt-0.5 flex items-center gap-2 text-[10.5px] text-muted">
                <span>
                  {selectedVersion
                    ? `${formatSnapshotClock(selectedVersion.ts)} · ${sourceLabel(selectedVersion.source, selectedVersion.label)}`
                    : "当前正在编辑的实时版本"}
                </span>
                <span>·</span>
                <span>
                  {selectedVersion
                    ? `${selectedVersion.blockCount} 块 · ${selectedVersion.chars} 字`
                    : `${liveStats.blocks} 块 · ${liveStats.chars} 字`}
                </span>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2 font-mono text-[10.5px]">
              {pageLoading && <Loader2 size={12} className="animate-spin text-muted" />}
              {viewMode === "diff" && selectedVersion && (
                <>
                  <span className="text-ink-green">+{diffStats.added}</span>
                  <span className="text-ink-red">-{diffStats.removed}</span>
                </>
              )}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 [scrollbar-width:thin]">
            {viewMode === "preview" || !selectedVersion ? (
              <SnapshotBlocksPreview blocks={selectedVersion ? selectedVersion.blocks : liveBlocks} />
            ) : diffRows.length === 0 ? (
              <div className="py-10 text-center text-xs text-muted">这一版与当前版本文本内容完全一致</div>
            ) : (
              <div className="flex flex-col font-mono text-[11.5px] leading-relaxed">
                {diffRows.map((row, idx) => (
                  <div
                    key={idx}
                    className={`whitespace-pre-wrap break-words rounded-xs px-2 py-0.5 ${
                      row.kind === "add"
                        ? "bg-diff-insert-code text-ink-green"
                        : row.kind === "del"
                          ? "bg-diff-delete-code text-ink-red line-through opacity-85"
                          : "text-subtext"
                    }`}
                  >
                    <span className="me-2 inline-block w-3 select-none opacity-65">
                      {row.kind === "add" ? "+" : row.kind === "del" ? "-" : " "}
                    </span>
                    {row.text || " "}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right: every save, newest first, by day and by stretch of writing */}
        <div className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-border-variant bg-surface/15">
          <div className="flex shrink-0 items-center gap-1 border-b border-border-variant/70 p-2">
            <input
              value={checkpointLabel}
              onChange={(e) => setCheckpointLabel(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void handleSaveCheckpoint();
                }
              }}
              placeholder="给当前内容起个名字..."
              className="orx-ghost-input h-6.5 min-w-0 flex-1 rounded border border-border-variant bg-background px-2 text-[11.5px] text-text placeholder:text-muted"
            />
            <button
              type="button"
              disabled={savingSnap}
              onClick={() => void handleSaveCheckpoint()}
              title={hasLog ? "为当前内容命名，方便以后找到" : "立即保存当前版本快照"}
              className="inline-flex h-6.5 shrink-0 cursor-pointer items-center gap-1 rounded bg-text px-2 text-[11px] font-medium text-background hover:opacity-90 disabled:opacity-45"
            >
              {savingSnap ? <Loader2 size={11} className="animate-spin" /> : <BookmarkPlus size={11} />}
              <span>存档</span>
            </button>
          </div>

          <div ref={listRef} onScroll={fillList} className="min-h-0 flex-1 overflow-y-auto p-1.5 [scrollbar-width:thin]">
            <button type="button" onClick={showCurrent} className={`mb-1 ${rowClass(selectedId === CURRENT)}`}>
              <span className="flex shrink-0 items-center">
                <span className="h-1.5 w-1.5 rounded-full bg-accent-green" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-1 text-xs font-medium">
                  <span>当前版本</span>
                  <span className="font-mono text-[10px] text-muted">{liveStats.chars} 字</span>
                </div>
                <div className="text-[10px] text-muted">实时编辑中</div>
              </div>
            </button>

            {hasLog === null ? (
              <div className="flex items-center justify-center gap-1.5 py-8 text-xs text-muted">
                <Loader2 size={12} className="animate-spin" />
                <span>读取历史...</span>
              </div>
            ) : !hasLog ? (
              <>
                {loading ? (
                  <div className="flex items-center justify-center gap-1.5 py-8 text-xs text-muted">
                    <Loader2 size={12} className="animate-spin" />
                    <span>读取快照...</span>
                  </div>
                ) : versions.length === 0 ? (
                  <div className="px-2 py-8 text-center text-[11px] leading-relaxed text-muted">
                    这台服务器没有完整历史，只有 80 版快照。编辑时每 2 分钟或大幅改动会自动存档，也可点击上方「存档」随时保存里程碑。
                  </div>
                ) : (
                  <div className="flex flex-col gap-0.5">
                    {versions.map((ver) => {
                      const active = selectedId === ver.id;
                      const delta = ver.chars - liveStats.chars;
                      return (
                        <div
                          key={ver.id}
                          onClick={() => {
                            setSelectedId(ver.id);
                            setSelectedVersion(ver);
                          }}
                          className={`group/ver flex cursor-pointer items-start justify-between gap-1 rounded-md px-2.5 py-2 transition-colors ${
                            active ? "bg-panel text-text" : "text-subtext hover:bg-surface hover:text-text"
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-text">
                              <Clock size={10} className="shrink-0 text-muted" />
                              <span className="truncate">{formatSnapshotClock(ver.ts)}</span>
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-muted">
                              <span className="rounded border border-border-variant bg-background px-1 py-0.2">
                                {ver.label || sourceLabel(ver.source)}
                              </span>
                              <span className="font-mono">
                                {ver.chars} 字{delta !== 0 ? ` (${delta > 0 ? `+${delta}` : delta})` : ""}
                              </span>
                            </div>
                          </div>
                          <button
                            type="button"
                            title="删除此快照"
                            aria-label="删除此快照"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleDeleteSnapshot(ver.id);
                            }}
                            className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted opacity-0 transition-opacity group-hover/ver:opacity-100 hover:bg-background hover:text-text"
                          >
                            <Trash2 size={10} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            ) : logEntries.length === 0 ? (
              !loading && (
                <div className="px-2 py-8 text-center text-[11px] leading-relaxed text-muted">
                  还没有保存记录。之后的每一次保存都会留在这里，不会删除。
                </div>
              )
            ) : (
              <>
                <div className="px-2.5 pb-1 pt-2 text-[10px] text-muted">全部历史 · 共 {logTotal} 次保存</div>
                {days.map((day) => (
                  <div key={day.key}>
                    <div className="px-2.5 pb-1 pt-2 text-[10px] font-medium tracking-wide text-muted">{day.label}</div>
                    {day.sessions.map((session) => {
                      const newest = session.entries[0];
                      const earliest = session.entries[session.entries.length - 1];
                      if (session.entries.length === 1) {
                        const label = shownLabel(newest);
                        return (
                          <button
                            key={session.key}
                            type="button"
                            onClick={() => void selectLogged(newest)}
                            title={sourceLabel(newest.source, newest.label)}
                            className={rowClass(selectedId === newest.hash)}
                          >
                            <SourceIcon source={newest.source} label={newest.label} />
                            <span className="font-mono text-[11px] tabular-nums">{clock(newest.ts)}</span>
                            <span className="min-w-0 flex-1 truncate text-[10.5px] text-muted">{label ?? ""}</span>
                          </button>
                        );
                      }
                      // A stretch of writing: one line until it is opened.
                      const open =
                        expanded.has(session.key) || session.entries.some((e) => e.hash === selectedId);
                      const named = session.entries.find((e) => shownLabel(e));
                      const span =
                        clock(earliest.ts) === clock(newest.ts)
                          ? clock(newest.ts)
                          : `${clock(earliest.ts)}–${clock(newest.ts)}`; // from the first save of the stretch to the last
                      return (
                        <div key={session.key}>
                          <button
                            type="button"
                            onClick={() => toggleSession(session.key)}
                            title={sourceLabel(newest.source, newest.label)}
                            className={rowClass(false)}
                          >
                            <SourceIcon source={newest.source} label={newest.label} />
                            <span className="font-mono text-[11px] tabular-nums">{span}</span>
                            <span className="min-w-0 flex-1 truncate text-[10.5px] text-muted">
                              {named ? `${shownLabel(named)} · ${session.entries.length} 次` : `${session.entries.length} 次保存`}
                            </span>
                            <ChevronDown
                              size={11}
                              className={`shrink-0 text-muted transition-transform ${open ? "" : "-rotate-90"}`}
                            />
                          </button>
                          {open && (
                            <div className="ms-3 border-s border-border-variant/60 ps-1.5">
                              {session.entries.map((entry) => (
                                <button
                                  key={entry.hash}
                                  type="button"
                                  onClick={() => void selectLogged(entry)}
                                  title={sourceLabel(entry.source, entry.label)}
                                  className={rowClass(selectedId === entry.hash)}
                                >
                                  <SourceIcon source={entry.source} label={entry.label} />
                                  <span className="font-mono text-[10.5px] tabular-nums text-muted">
                                    {clock(entry.ts, true)}
                                  </span>
                                  <span className="min-w-0 flex-1 truncate text-[10.5px]">{shownLabel(entry) ?? ""}</span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ))}
                {logEntries.length < logTotal && (
                  <button
                    type="button"
                    disabled={loadingMore}
                    onClick={() => void loadMore()}
                    className="mt-1 flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-[10.5px] text-muted hover:bg-surface hover:text-text"
                  >
                    {loadingMore ? <Loader2 size={11} className="animate-spin" /> : <ChevronsDown size={11} />}
                    <span>{loadingMore ? "读取更早的保存..." : `更早的 ${logTotal - logEntries.length} 次保存`}</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </NotesModal>
  );
}
