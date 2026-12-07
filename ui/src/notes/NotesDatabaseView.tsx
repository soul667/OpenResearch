import { useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  ChevronRight,
  ExternalLink,
  Kanban,
  Plus,
  Search,
  Sigma,
  Table2,
  Trash2,
} from "lucide-react";
import {
  queryDatabaseRows,
  type EvaluatedDatabaseRow,
  type NoteDatabaseOption,
  type NoteDatabaseProperty,
  type NoteDatabaseSort,
} from "./notesDatabase";
import type { KnowledgeNote } from "./notesStore";

const OPTION_BADGE_STYLE: Record<string, string> = {
  gray: "bg-surface text-subtext border-border-variant",
  blue: "bg-blue-500/12 text-blue-600 dark:text-blue-400 border-blue-500/30",
  amber: "bg-amber-500/12 text-amber-600 dark:text-amber-400 border-amber-500/30",
  green: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 border-emerald-500/30",
  red: "bg-rose-500/12 text-rose-600 dark:text-rose-400 border-rose-500/30",
};

function optionClass(options: readonly NoteDatabaseOption[] | undefined, value: unknown): string {
  const s = String(value ?? "");
  const opt = options?.find((o) => o.name === s || o.id === s);
  return OPTION_BADGE_STYLE[opt?.color ?? "gray"] ?? OPTION_BADGE_STYLE.gray;
}

function DatabaseCell({
  prop,
  row,
  editable,
  onOpenNote,
  onPatchRow,
}: {
  prop: NoteDatabaseProperty;
  row: EvaluatedDatabaseRow;
  editable: boolean;
  onOpenNote: (noteId: string) => void;
  onPatchRow: (noteId: string, patch: { title?: string; props?: Record<string, unknown> }) => void;
}) {
  const val = row.values[prop.id];
  const err = row.formulaErrors[prop.id];

  if (prop.type === "title") {
    return (
      <div className="group/title flex items-center justify-between gap-1.5">
        <button
          type="button"
          onClick={() => onOpenNote(row.note.id)}
          className="min-w-0 flex-1 cursor-pointer truncate text-start text-xs font-medium text-text hover:underline"
        >
          {row.note.title || "未命名记录"}
        </button>
        <button
          type="button"
          onClick={() => onOpenNote(row.note.id)}
          title="打开整页笔记"
          className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 rounded border border-border-variant bg-background px-1.5 py-0.5 text-[10px] text-subtext opacity-0 transition-opacity group-hover/title:opacity-100 hover:border-border hover:text-text"
        >
          <span>打开</span>
          <ArrowUpRight size={10} />
        </button>
      </div>
    );
  }

  if (prop.type === "formula") {
    return (
      <span
        title={err ? `公式错误: ${err}` : `公式: ${prop.formula ?? ""}`}
        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[11px] ${
          err ? "bg-rose-500/10 text-rose-500" : "bg-surface/70 text-text"
        }`}
      >
        <Sigma size={10} className="shrink-0 text-muted" />
        <span>{err ? "ERR" : val === null || val === undefined ? "—" : String(val)}</span>
      </span>
    );
  }

  if (prop.type === "checkbox") {
    return (
      <input
        type="checkbox"
        disabled={!editable}
        checked={Boolean(val)}
        onChange={(e) => onPatchRow(row.note.id, { props: { [prop.id]: e.target.checked } })}
        className="h-3.5 w-3.5 cursor-pointer accent-current"
      />
    );
  }

  if (prop.type === "status" || prop.type === "select") {
    const options = prop.options ?? [];
    return (
      <select
        disabled={!editable}
        value={String(val ?? "")}
        onChange={(e) => onPatchRow(row.note.id, { props: { [prop.id]: e.target.value } })}
        className={`h-6 max-w-full cursor-pointer rounded-md border px-1.5 text-[11px] font-medium outline-none ${optionClass(
          options,
          val,
        )}`}
      >
        <option value="">未选择</option>
        {options.map((opt) => (
          <option key={opt.id} value={opt.name}>
            {opt.name}
          </option>
        ))}
      </select>
    );
  }

  if (prop.type === "number") {
    return (
      <input
        type="number"
        step="any"
        disabled={!editable}
        defaultValue={val === null || val === undefined ? "" : String(val)}
        key={`${row.note.id}_${prop.id}_${String(val ?? "")}`}
        onBlur={(e) => {
          const raw = e.target.value.trim();
          const next = raw === "" ? null : Number(raw);
          if (next !== val) {
            onPatchRow(row.note.id, { props: { [prop.id]: Number.isFinite(next) ? next : null } });
          }
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        }}
        className="h-6 w-full rounded bg-transparent px-1 font-mono text-xs text-text outline-none hover:bg-surface/60 focus:bg-surface"
      />
    );
  }

  if (prop.type === "date") {
    return (
      <input
        type="date"
        disabled={!editable}
        value={String(val ?? "")}
        onChange={(e) => onPatchRow(row.note.id, { props: { [prop.id]: e.target.value } })}
        className="h-6 w-full rounded bg-transparent px-1 font-mono text-[11px] text-subtext outline-none hover:bg-surface/60 focus:bg-surface"
      />
    );
  }

  if (prop.type === "url") {
    const href = String(val ?? "").trim();
    return (
      <div className="flex items-center gap-1">
        <input
          type="text"
          disabled={!editable}
          defaultValue={href}
          key={`${row.note.id}_${prop.id}_${href}`}
          placeholder="https://…"
          onBlur={(e) => {
            const next = e.target.value.trim();
            if (next !== href) onPatchRow(row.note.id, { props: { [prop.id]: next } });
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          }}
          className="h-6 min-w-0 flex-1 rounded bg-transparent px-1 text-[11px] text-subtext outline-none hover:bg-surface/60 focus:bg-surface focus:text-text"
        />
        {href && /^https?:\/\//i.test(href) && (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="shrink-0 text-muted hover:text-text"
            title={href}
          >
            <ExternalLink size={11} />
          </a>
        )}
      </div>
    );
  }

  const strVal = String(val ?? "");
  return (
    <input
      type="text"
      disabled={!editable}
      defaultValue={strVal}
      key={`${row.note.id}_${prop.id}_${strVal}`}
      onBlur={(e) => {
        const next = e.target.value;
        if (next !== strVal) onPatchRow(row.note.id, { props: { [prop.id]: next } });
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
      className="h-6 w-full rounded bg-transparent px-1 text-xs text-text outline-none hover:bg-surface/60 focus:bg-surface"
    />
  );
}

interface DatabaseViewProps {
  databaseNote: KnowledgeNote;
  allNotes: readonly KnowledgeNote[];
  editable?: boolean;
  compact?: boolean;
  onOpenNote: (noteId: string) => void;
  onCreateRow: (databaseId: string, initialProps?: Record<string, unknown>) => string;
  onPatchRow: (noteId: string, patch: { title?: string; props?: Record<string, unknown> }) => void;
  onTrashRow: (noteId: string) => void;
}

const DEBUG_DETAIL_FIELDS = [
  { id: "symptom", label: "现象", placeholder: "实际发生了什么？" },
  { id: "cause", label: "根因", placeholder: "排查确认了什么？" },
  { id: "resolution", label: "修复", placeholder: "改了什么？" },
  { id: "verification", label: "验证", placeholder: "如何确认修复有效？" },
] as const;

function DebugDatabaseView({
  databaseNote,
  allNotes,
  editable = true,
  onOpenNote,
  onCreateRow,
  onPatchRow,
}: DatabaseViewProps) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const statusProp = databaseNote.database?.properties.find((prop) => prop.id === "status");
  const statuses = statusProp?.options ?? [];
  const rows = useMemo(
    () => queryDatabaseRows(databaseNote, allNotes, {
      searchQuery: search,
      filter: status ? { op: "eq", propertyId: "status", value: status } : null,
    }),
    [databaseNote, allNotes, search, status],
  );

  return (
    <div className="overflow-hidden rounded-xl border border-border-variant bg-background">
      <div className="flex flex-wrap items-center gap-2 border-b border-border-variant bg-surface/40 p-3">
        <label className="flex min-w-36 flex-1 items-center gap-2 rounded-md border border-border-variant bg-background px-2.5 focus-within:border-focus">
          <Search size={14} className="shrink-0 text-subtext" aria-hidden="true" />
          <input
            type="search"
            aria-label="搜索 Debug 记录"
            placeholder="搜索问题、模块或排查内容"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="h-8 w-full !border-0 !bg-transparent !p-0 text-xs text-text !outline-none !shadow-none placeholder:text-muted"
          />
        </label>
        <select
          aria-label="按状态筛选"
          value={status}
          onChange={(event) => setStatus(event.target.value)}
          className="h-8 rounded-md border border-border-variant bg-background px-2 text-xs text-text"
        >
          <option value="">全部状态</option>
          {statuses.map((option) => <option key={option.id} value={option.name}>{option.name}</option>)}
        </select>
        {editable && (
          <button
            type="button"
            onClick={() => {
              const id = onCreateRow(databaseNote.id, { status: statuses[0]?.name ?? "" });
              setExpandedId(id);
              setEditingId(id);
              setSearch("");
              setStatus("");
            }}
            className="inline-flex h-8 items-center gap-1 rounded-md bg-text px-2.5 text-xs font-medium text-background hover:opacity-90 focus-visible:outline-focus"
          >
            <Plus size={14} aria-hidden="true" />
            新建记录
          </button>
        )}
      </div>

      {rows.length === 0 ? (
        <p role="status" className="px-4 py-8 text-center text-sm text-subtext">
          {search.trim() || status ? "没有匹配的记录" : "暂无 Debug 记录"}
        </p>
      ) : (
        <ul role="list" className="m-0 list-none divide-y divide-border-variant p-0">
          {rows.map((row) => {
            const expanded = expandedId === row.note.id;
            const editing = editable && editingId === row.note.id;
            const module = String(row.values.module ?? "");
            const currentStatus = String(row.values.status ?? "");
            const title = row.note.title || "未命名问题";
            return (
              <li key={row.note.id}>
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => {
                    setExpandedId(expanded ? null : row.note.id);
                    setEditingId(null);
                  }}
                  className="flex w-full items-start gap-2 px-3 py-3 text-start hover:bg-surface/50 focus-visible:outline-focus sm:px-4"
                >
                  <ChevronRight
                    size={16}
                    aria-hidden="true"
                    className={`mt-0.5 shrink-0 text-subtext transition-transform motion-reduce:transition-none ${expanded ? "rotate-90" : ""}`}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-sm font-semibold leading-5 text-text">{title}</span>
                    {module && <span className="mt-0.5 block break-words text-xs text-subtext">{module}</span>}
                  </span>
                  <span className={`shrink-0 rounded-full border px-2 py-0.5 text-xs ${optionClass(statuses, currentStatus)}`}>
                    {currentStatus || "未设置"}
                  </span>
                </button>
                {expanded && (
                  <div className="space-y-3 px-4 pb-4 sm:ps-9">
                    {editing && (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          key={row.note.title}
                          aria-label="问题标题"
                          placeholder="添加问题标题"
                          defaultValue={row.note.title}
                          onBlur={(event) => {
                            const value = event.target.value.trim();
                            if (value !== row.note.title) onPatchRow(row.note.id, { title: value });
                          }}
                          className="h-8 min-w-28 flex-[2] rounded-md border border-border-variant bg-background px-2 text-xs text-text"
                        />
                        <input
                          key={module}
                          aria-label="模块"
                          placeholder="添加模块"
                          defaultValue={module}
                          onBlur={(event) => {
                            const value = event.target.value.trim();
                            if (value !== module) onPatchRow(row.note.id, { props: { module: value } });
                          }}
                          className="h-8 min-w-0 flex-1 rounded-md border border-border-variant bg-background px-2 text-xs text-text"
                        />
                        <select
                          aria-label="记录状态"
                          value={currentStatus}
                          onChange={(event) => onPatchRow(row.note.id, { props: { status: event.target.value } })}
                          className="h-8 rounded-md border border-border-variant bg-background px-2 text-xs text-text"
                        >
                          <option value="">未设置</option>
                          {statuses.map((option) => <option key={option.id} value={option.name}>{option.name}</option>)}
                        </select>
                      </div>
                    )}
                    <div className="grid gap-2 sm:grid-cols-2">
                      {DEBUG_DETAIL_FIELDS.map(({ id, label, placeholder }) => {
                        const value = String(row.values[id] ?? "");
                        return (
                          <div key={id} className="min-w-0 rounded-lg bg-surface/55 p-3 focus-within:ring-1 focus-within:ring-focus">
                            <span className="block text-xs font-semibold text-text">{label}</span>
                            {editing ? (
                              <textarea
                                key={value}
                                aria-label={label}
                                defaultValue={value}
                                placeholder={placeholder}
                                rows={3}
                                onBlur={(event) => {
                                  const next = event.target.value.trim();
                                  if (next !== value) onPatchRow(row.note.id, { props: { [id]: next } });
                                }}
                                className="mt-1 block w-full resize-y !border-0 !bg-transparent !p-0 text-sm leading-relaxed text-text !outline-none !shadow-none placeholder:text-muted [field-sizing:content]"
                              />
                            ) : (
                              <span className="mt-1 block whitespace-pre-wrap break-words text-sm leading-relaxed text-text">{value || "—"}</span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {editable && (
                        <button
                          type="button"
                          onClick={() => setEditingId(editing ? null : row.note.id)}
                          className="min-h-8 rounded-md border border-border-variant px-2.5 text-xs text-text hover:bg-surface focus-visible:outline-focus"
                        >
                          {editing ? "完成编辑" : "编辑"}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onOpenNote(row.note.id)}
                        className="inline-flex min-h-8 items-center gap-1 px-1 text-xs font-medium text-subtext hover:text-text hover:underline focus-visible:outline-focus"
                      >
                        打开记录页 <ArrowUpRight size={13} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function NotesDatabaseView(props: DatabaseViewProps) {
  const config = props.databaseNote.database;
  const defaultView = config?.views.find((view) => view.id === config.defaultViewId) ?? config?.views[0];
  return defaultView?.type === "debug" ? <DebugDatabaseView {...props} /> : <StandardDatabaseView {...props} />;
}

function StandardDatabaseView({
  databaseNote,
  allNotes,
  editable = true,
  compact = false,
  onOpenNote,
  onCreateRow,
  onPatchRow,
  onTrashRow,
}: DatabaseViewProps) {
  const config = databaseNote.database;
  const defaultView =
    config?.views.find((v) => v.id === config.defaultViewId) ?? config?.views[0] ?? null;

  const [viewMode, setViewMode] = useState<"table" | "board">(defaultView?.type === "board" ? "board" : "table");
  const [searchQuery, setSearchQuery] = useState("");
  const [sortState, setSortState] = useState<NoteDatabaseSort | null>(
    defaultView?.sorts?.[0] ?? null,
  );

  const rows = useMemo(
    () =>
      queryDatabaseRows(databaseNote, allNotes, {
        sorts: sortState ? [sortState] : [],
        searchQuery,
      }),
    [allNotes, databaseNote, searchQuery, sortState],
  );

  const properties = config?.properties ?? [];

  const groupProp = useMemo(
    () =>
      properties.find((p) => p.id === defaultView?.groupByPropertyId) ??
      properties.find((p) => p.type === "status" || p.type === "select") ??
      null,
    [defaultView?.groupByPropertyId, properties],
  );

  if (!config) {
    return (
      <div className="rounded-lg border border-dashed border-border-variant p-4 text-xs text-muted">
        该数据表缺少 schema 配置。
      </div>
    );
  }

  return (
    <div className={`flex flex-col gap-2.5 ${compact ? "rounded-xl border border-border-variant bg-background/80 p-3" : ""}`}>
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {compact && (
            <button
              type="button"
              onClick={() => onOpenNote(databaseNote.id)}
              className="me-1 inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-text hover:underline"
            >
              <span>{databaseNote.icon || "📊"}</span>
              <span>{databaseNote.title || "数据表"}</span>
            </button>
          )}
          <div className="inline-flex items-center rounded-md border border-border-variant bg-surface/50 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setViewMode("table")}
              className={`inline-flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 transition-colors ${
                viewMode === "table" ? "bg-background font-medium text-text shadow-2xs" : "text-muted hover:text-text"
              }`}
            >
              <Table2 size={11} />
              <span>表格</span>
            </button>
            {groupProp && (
              <button
                type="button"
                onClick={() => setViewMode("board")}
                className={`inline-flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 transition-colors ${
                  viewMode === "board" ? "bg-background font-medium text-text shadow-2xs" : "text-muted hover:text-text"
                }`}
              >
                <Kanban size={11} />
                <span>看板</span>
              </button>
            )}
          </div>
          <span className="font-mono text-[10.5px] text-muted">{rows.length} 条记录</span>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="flex h-7 items-center gap-1 rounded-md border border-border-variant bg-background px-2">
            <Search size={11} className="text-muted" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="筛选…"
              className="w-28 bg-transparent text-[11px] text-text outline-none placeholder:text-muted"
            />
          </div>
          {editable && (
            <button
              type="button"
              onClick={() => onCreateRow(databaseNote.id)}
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md bg-text px-2.5 text-[11px] font-medium text-background transition-opacity hover:opacity-90"
            >
              <Plus size={12} />
              <span>新建行</span>
            </button>
          )}
        </div>
      </div>

      {/* Table View */}
      {viewMode === "table" || !groupProp ? (
        <div className="overflow-x-auto rounded-lg border border-border-variant">
          <table className="w-full border-collapse text-start">
            <thead>
              <tr className="border-b border-border-variant bg-surface/55">
                {properties.map((prop) => {
                  const activeSort = sortState?.propertyId === prop.id ? sortState.direction : null;
                  return (
                    <th
                      key={prop.id}
                      style={{ minWidth: prop.width ?? 130 }}
                      className="border-e border-border-variant/60 px-2.5 py-1.5 last:border-e-0"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setSortState((cur) => {
                            if (!cur || cur.propertyId !== prop.id) return { propertyId: prop.id, direction: "DESC" };
                            if (cur.direction === "DESC") return { propertyId: prop.id, direction: "ASC" };
                            return null;
                          })
                        }
                        className="flex w-full cursor-pointer items-center gap-1 text-start text-[11px] font-medium text-subtext hover:text-text"
                      >
                        <span className="truncate">{prop.name}</span>
                        {activeSort === "ASC" && <ArrowUp size={10} className="shrink-0" />}
                        {activeSort === "DESC" && <ArrowDown size={10} className="shrink-0" />}
                      </button>
                    </th>
                  );
                })}
                {editable && <th className="w-9 px-1.5 py-1.5" />}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={properties.length + (editable ? 1 : 0)}
                    className="px-4 py-7 text-center text-xs text-muted"
                  >
                    暂无记录 · 点击右上角「新建行」创建第一条行级笔记
                  </td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr
                    key={r.note.id}
                    className="border-b border-border-variant/60 last:border-b-0 hover:bg-surface/35"
                  >
                    {properties.map((prop) => (
                      <td
                        key={prop.id}
                        className="border-e border-border-variant/50 px-2 py-1.5 last:border-e-0"
                      >
                        <DatabaseCell
                          prop={prop}
                          row={r}
                          editable={editable}
                          onOpenNote={onOpenNote}
                          onPatchRow={onPatchRow}
                        />
                      </td>
                    ))}
                    {editable && (
                      <td className="px-1.5 py-1.5">
                        <button
                          type="button"
                          onClick={() => onTrashRow(r.note.id)}
                          title="移入回收站"
                          className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-muted opacity-40 transition-opacity hover:bg-surface hover:text-text hover:opacity-100"
                        >
                          <Trash2 size={11} />
                        </button>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : (
        /* Kanban Board View */
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {[...(groupProp.options ?? []), { id: "_none", name: "", color: "gray" }].map((opt) => {
            const colRows = rows.filter((r) => String(r.values[groupProp.id] ?? "") === opt.name);
            if (!opt.name && colRows.length === 0) return null;
            return (
              <div
                key={opt.id}
                className="flex flex-col gap-1.5 rounded-lg border border-border-variant bg-surface/35 p-2"
              >
                <div className="flex items-center justify-between px-1">
                  <span
                    className={`rounded border px-1.5 py-0.5 text-[10.5px] font-medium ${optionClass(
                      groupProp.options,
                      opt.name,
                    )}`}
                  >
                    {opt.name || "未分类"}
                  </span>
                  <span className="font-mono text-[10px] text-muted">{colRows.length}</span>
                </div>

                <div className="flex flex-col gap-1.5">
                  {colRows.map((r) => (
                    <div
                      key={r.note.id}
                      className="flex flex-col gap-1.5 rounded-md border border-border-variant bg-background p-2 shadow-2xs"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenNote(r.note.id)}
                        className="cursor-pointer truncate text-start text-xs font-medium text-text hover:underline"
                      >
                        {r.note.title || "未命名记录"}
                      </button>
                      <div className="flex flex-wrap gap-1 text-[10px]">
                        {properties
                          .filter((p) => p.type !== "title" && p.id !== groupProp.id)
                          .slice(0, 3)
                          .map((p) => {
                            const v = r.values[p.id];
                            if (v === null || v === undefined || v === "") return null;
                            return (
                              <span
                                key={p.id}
                                className="rounded bg-surface px-1.5 py-0.5 font-mono text-subtext"
                              >
                                {p.name}: {String(v)}
                              </span>
                            );
                          })}
                      </div>
                      {editable && groupProp.options && (
                        <select
                          value={String(r.values[groupProp.id] ?? "")}
                          onChange={(e) =>
                            onPatchRow(r.note.id, { props: { [groupProp.id]: e.target.value } })
                          }
                          className="h-5 w-full cursor-pointer rounded border border-border-variant bg-surface/50 px-1 text-[10px] text-subtext outline-none"
                        >
                          <option value="">移至未分类</option>
                          {groupProp.options.map((o) => (
                            <option key={o.id} value={o.name}>
                              → {o.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  ))}
                </div>

                {editable && (
                  <button
                    type="button"
                    onClick={() =>
                      onCreateRow(databaseNote.id, opt.name ? { [groupProp.id]: opt.name } : undefined)
                    }
                    className="mt-0.5 flex h-6 cursor-pointer items-center justify-center gap-1 rounded border border-dashed border-border-variant text-[10.5px] text-muted hover:border-border hover:text-text"
                  >
                    <Plus size={10} />
                    <span>新增</span>
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
