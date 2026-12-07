import { useEffect, useMemo, useRef, useState } from "react";
import {
  Blocks,
  FilePlus2,
  FileText,
  History,
  Link2,
  Network,
  Palette,
  Search,
  Table2,
  Trash2,
} from "lucide-react";
import type { NoteDatabasePresetId } from "./notesDatabase";
import { searchNotesRanked } from "./notesSearch";
import type { KnowledgeNote } from "./notesStore";

interface PaletteItem {
  id: string;
  group: "notes" | "actions";
  title: string;
  subtitle?: string;
  badge?: string;
  icon: React.ReactNode;
  onSelect: () => void;
}

const MATCH_BADGE: Record<string, string> = {
  title: "标题",
  tag: "标签",
  prop: "属性",
  block: "正文",
  recent: "最近",
};

export function NotesCommandPalette({
  notes,
  trashedCount,
  onSelectNote,
  onNewNote,
  onNewDatabase,
  onOpenGraph,
  onToggleBacklinks,
  onOpenComponents,
  onOpenHistory,
  onCycleSurface,
  onOpenTrash,
  onClose,
}: {
  notes: readonly KnowledgeNote[];
  trashedCount: number;
  onSelectNote: (noteId: string, opts?: { blockId?: string }) => void;
  onNewNote: () => void;
  onNewDatabase: (preset: NoteDatabasePresetId) => void;
  onOpenGraph: () => void;
  onToggleBacklinks: () => void;
  onOpenComponents: () => void;
  onOpenHistory: () => void;
  onCycleSurface: () => void;
  onOpenTrash: () => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();
    const hits = searchNotesRanked(notes, query, { limit: 12 });
    const noteItems: PaletteItem[] = hits.map((h) => ({
      id: `note:${h.note.id}`,
      group: "notes",
      title: h.note.title || "未命名笔记",
      subtitle: h.snippet ?? undefined,
      badge: h.note.kind === "database" ? "数据表" : MATCH_BADGE[h.matchField] ?? "",
      icon:
        h.note.icon ? (
          <span className="text-sm leading-none">{h.note.icon}</span>
        ) : h.note.kind === "database" ? (
          <Table2 size={14} className="text-subtext" />
        ) : (
          <FileText size={14} className="text-subtext" />
        ),
      onSelect: () => {
        onSelectNote(h.note.id, h.matchedBlockId ? { blockId: h.matchedBlockId } : undefined);
        onClose();
      },
    }));

    const allActions: Array<PaletteItem & { keywords: string }> = [
      {
        id: "act:new-note",
        group: "actions",
        title: "新建空白笔记",
        subtitle: "创建一篇标准 BlockNote 笔记",
        badge: "命令",
        keywords: "new note 新建 笔记 页面",
        icon: <FilePlus2 size={14} className="text-subtext" />,
        onSelect: () => {
          onNewNote();
          onClose();
        },
      },
      {
        id: "act:new-db-exp",
        group: "actions",
        title: "新建数据表 · 消融实验表",
        subtitle: "含状态看板、主指标排序与自动增益公式列",
        badge: "数据表",
        keywords: "database db table 实验 消融 数据表 bases",
        icon: <Table2 size={14} className="text-subtext" />,
        onSelect: () => {
          onNewDatabase("experiments");
          onClose();
        },
      },
      {
        id: "act:new-db-papers",
        group: "actions",
        title: "新建数据表 · 论文精读表",
        subtitle: "行即论文精读页 · 阅读进度看板与启发度排序",
        badge: "数据表",
        keywords: "database paper 论文 文献 数据表",
        icon: <Table2 size={14} className="text-subtext" />,
        onSelect: () => {
          onNewDatabase("papers");
          onClose();
        },
      },
      {
        id: "act:new-db-debug",
        group: "actions",
        title: "新建数据表 · Debug 日志",
        subtitle: "记录现象、根因、修复和验证",
        badge: "数据表",
        keywords: "database debug bug 故障 调试 排查",
        icon: <Table2 size={14} className="text-subtext" />,
        onSelect: () => {
          onNewDatabase("debug");
          onClose();
        },
      },
      {
        id: "act:new-db-bugs",
        group: "actions",
        title: "新建数据表 · Bug 追踪板",
        subtitle: "默认状态看板（待修复 / 处理中 / 已修复）",
        badge: "数据表",
        keywords: "database bug 看板 追踪 问题",
        icon: <Table2 size={14} className="text-subtext" />,
        onSelect: () => {
          onNewDatabase("bugs");
          onClose();
        },
      },
      {
        id: "act:graph",
        group: "actions",
        title: "打开知识图谱",
        subtitle: "全局 / 局部 1~2 跳双链关系网",
        badge: "图谱",
        keywords: "graph 图谱 关系网 知识网络",
        icon: <Network size={14} className="text-subtext" />,
        onSelect: () => {
          onClose();
          onOpenGraph();
        },
      },
      {
        id: "act:backlinks",
        group: "actions",
        title: "切换右侧反向链接面板",
        subtitle: "查看反链、未链接提及与本页待建断链",
        badge: "双链",
        keywords: "backlinks 反链 双链 提及",
        icon: <Link2 size={14} className="text-subtext" />,
        onSelect: () => {
          onToggleBacklinks();
          onClose();
        },
      },
      {
        id: "act:components",
        group: "actions",
        title: "打开笔记组件仓库与性能 Bench",
        subtitle: "预览内置组件、MCP 组件与实时延迟/内存基准",
        badge: "组件",
        keywords: "widget component bench 组件 仓库 性能",
        icon: <Blocks size={14} className="text-subtext" />,
        onSelect: () => {
          onClose();
          onOpenComponents();
        },
      },
      {
        id: "act:history",
        group: "actions",
        title: "查看当前笔记版本历史",
        subtitle: "查看快照、行级 Diff 并一键恢复",
        badge: "历史",
        keywords: "history diff 版本 历史 恢复",
        icon: <History size={14} className="text-subtext" />,
        onSelect: () => {
          onClose();
          onOpenHistory();
        },
      },
      {
        id: "act:surface",
        group: "actions",
        title: "切换纸张配色",
        subtitle: "纯白学术纸 / 暖白宣纸 / 跟随暗色主题",
        badge: "外观",
        keywords: "theme surface 主题 纸张 暗色 配色",
        icon: <Palette size={14} className="text-subtext" />,
        onSelect: () => {
          onCycleSurface();
          onClose();
        },
      },
      {
        id: "act:trash",
        group: "actions",
        title: `打开回收站 (${trashedCount})`,
        subtitle: "恢复误删笔记或永久清理",
        badge: "回收站",
        keywords: "trash delete restore 回收站 恢复 删除",
        icon: <Trash2 size={14} className="text-subtext" />,
        onSelect: () => {
          onOpenTrash();
          onClose();
        },
      },
    ];

    const matchedActions = q
      ? allActions.filter((a) => `${a.title} ${a.subtitle ?? ""} ${a.keywords}`.toLowerCase().includes(q))
      : allActions.slice(0, 6);

    return [...noteItems, ...matchedActions];
  }, [
    notes,
    onClose,
    onCycleSurface,
    onNewDatabase,
    onNewNote,
    onOpenComponents,
    onOpenGraph,
    onOpenHistory,
    onOpenTrash,
    onSelectNote,
    onToggleBacklinks,
    query,
    trashedCount,
  ]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  const clampedIdx = Math.min(selectedIdx, Math.max(0, items.length - 1));

  return (
    <div
      role="dialog"
      aria-label="笔记命令面板与全文搜索"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/35 px-4 pt-[12vh] backdrop-blur-[1px]"
    >
      <div className="flex w-full max-w-xl flex-col overflow-hidden rounded-xl border border-border bg-background shadow-2xl">
        <div className="flex items-center gap-2 border-b border-border-variant px-3.5 py-2.5">
          <Search size={15} className="shrink-0 text-muted" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setSelectedIdx((i) => (items.length ? (i + 1) % items.length : 0));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSelectedIdx((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
              } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                items[clampedIdx]?.onSelect();
              }
            }}
            placeholder="搜索笔记标题、正文、属性，或输入命令（图谱 / 数据表 / 回收站）…"
            className="min-w-0 flex-1 bg-transparent text-sm text-text outline-none placeholder:text-muted"
          />
          <kbd className="rounded border border-border-variant px-1.5 py-0.5 font-mono text-[10px] text-muted">
            ESC
          </kbd>
        </div>

        <div className="max-h-[54vh] overflow-y-auto p-1.5 [scrollbar-width:thin]">
          {items.length === 0 ? (
            <div className="px-3 py-8 text-center text-xs text-muted">
              未找到匹配的笔记或命令
            </div>
          ) : (
            items.map((item, idx) => {
              const prevGroup = idx > 0 ? items[idx - 1].group : null;
              const active = idx === clampedIdx;
              return (
                <div key={item.id}>
                  {item.group !== prevGroup && (
                    <div className="px-2.5 pb-1 pt-2 text-[10px] font-medium text-muted">
                      {item.group === "notes"
                        ? query.trim()
                          ? "匹配笔记"
                          : "最近访问"
                        : "快捷命令"}
                    </div>
                  )}
                  <button
                    type="button"
                    onMouseEnter={() => setSelectedIdx(idx)}
                    onClick={item.onSelect}
                    className={`flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-start transition-colors ${
                      active ? "bg-surface text-text" : "text-subtext hover:bg-surface/60 hover:text-text"
                    }`}
                  >
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-background/80">
                      {item.icon}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-medium text-text">
                        {item.title}
                      </span>
                      {item.subtitle && (
                        <span className="block truncate text-[10.5px] text-muted">
                          {item.subtitle}
                        </span>
                      )}
                    </span>
                    {item.badge && (
                      <span className="shrink-0 rounded border border-border-variant px-1.5 py-0.5 text-[10px] text-muted">
                        {item.badge}
                      </span>
                    )}
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border-variant px-3 py-1.5 text-[10.5px] text-muted">
          <span>支持中文分词检索标题、正文与数据表属性</span>
          <span className="font-mono">↑↓ 选择 · ↵ 打开</span>
        </div>
      </div>
    </div>
  );
}
