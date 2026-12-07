import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { blockHasType, editorHasBlockWithType } from "@blocknote/core";
import { SideMenuExtension } from "@blocknote/core/extensions";
import {
  FormattingToolbar,
  getFormattingToolbarItems,
  SideMenu,
  useBlockNoteEditor,
  useComponentsContext,
  useEditorState,
  useExtensionState,
  usePortalElement,
  type FormattingToolbarProps,
  type SideMenuProps,
} from "@blocknote/react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  CheckSquare,
  ChevronRight,
  Code2,
  CopyPlus,
  CornerUpRight,
  FileText,
  Heading1,
  Heading2,
  Heading3,
  IndentDecrease,
  IndentIncrease,
  Link2,
  List,
  ListOrdered,
  MessageSquare,
  PaintRoller,
  Pilcrow,
  Quote,
  RefreshCw,
  Search,
  Sparkles,
  SquareArrowOutUpRight,
  Trash2,
} from "lucide-react";
import { IconButton, Tooltip } from "../components/ui";
import {
  countBlockWordsAndChars,
  getBlockTypeLabel,
  isTextConvertibleBlockType,
} from "./blockActionHelpers";
import { getBlockHierarchyInfo } from "./blockHierarchyHelpers";
import type { NoteBlockLike } from "./notesStore";

export interface BlockMenuNoteTarget {
  id: string;
  title: string;
  icon?: string | null;
}

export interface BlockMenuActionsContextValue {
  noteId: string;
  noteTitle: string;
  noteUpdatedAt: number;
  locked: boolean;
  otherNotes: readonly BlockMenuNoteTarget[];
  blockCommentCounts: ReadonlyMap<string, number>;
  onCopyBlockLink: (block: NoteBlockLike) => void;
  onOpenBlockTab?: (blockId?: string) => void;
  onDuplicateBlock: (block: NoteBlockLike) => void;
  onDeleteBlock: (block: NoteBlockLike) => void;
  onOpenBlockComment: (block: NoteBlockLike) => void;
  onCopyBlockToAi: (block: NoteBlockLike) => void;
  onMoveBlockHierarchy: (blockId: string, action: "up" | "down" | "indent" | "outdent") => void;
  onMoveBlockToNote: (block: NoteBlockLike, targetNoteId: string) => void;
  onAfterMutate: () => void;
}

export const BlockMenuActionsContext = createContext<BlockMenuActionsContextValue | null>(null);

function copyToAiLabel(count: number) {
  return count > 1 ? "复制选中区块给 AI" : "复制此块给 AI";
}

export function NotesBlockFormattingToolbar(props: FormattingToolbarProps) {
  const editor = useBlockNoteEditor();
  const ctx = useContext(BlockMenuActionsContext);
  const selectionCount = useEditorState({
    editor,
    selector: ({ editor }) => editor.getSelection()?.blocks.length ?? 0,
  });
  return (
    <FormattingToolbar {...props}>
      {getFormattingToolbarItems()}
      {ctx && selectionCount > 1 && (
        <Tooltip content="Copy to AI" interactive>
          <IconButton
            type="button"
            size="small"
            aria-label="Copy to AI"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              const first = editor.getSelection()?.blocks[0];
              if (first) ctx.onCopyBlockToAi(first as NoteBlockLike);
            }}
          >
            <Link2 size={14} aria-hidden="true" />
          </IconButton>
        </Tooltip>
      )}
    </FormattingToolbar>
  );
}


interface TurnIntoOption {
  id: string;
  label: string;
  keywords: string;
  icon: ReactNode;
  isActive: (block: NoteBlockLike) => boolean;
  apply: (editor: any, block: any) => void;
}

const TURN_INTO_OPTIONS: readonly TurnIntoOption[] = [
  {
    id: "paragraph",
    label: "正文",
    keywords: "paragraph text zhengwen 正文 段落 p",
    icon: <Pilcrow size={13} />,
    isActive: (b) => b.type === "paragraph",
    apply: (editor, block) => editor.updateBlock(block, { type: "paragraph", props: {} }),
  },
  {
    id: "h1",
    label: "标题 1",
    keywords: "h1 heading 1 标题 一级标题",
    icon: <Heading1 size={13} />,
    isActive: (b) => b.type === "heading" && Number(b.props?.level) === 1 && !b.props?.isToggleable,
    apply: (editor, block) =>
      editor.updateBlock(block, { type: "heading", props: { level: 1, isToggleable: false } }),
  },
  {
    id: "h2",
    label: "标题 2",
    keywords: "h2 heading 2 标题 二级标题",
    icon: <Heading2 size={13} />,
    isActive: (b) => b.type === "heading" && Number(b.props?.level) === 2 && !b.props?.isToggleable,
    apply: (editor, block) =>
      editor.updateBlock(block, { type: "heading", props: { level: 2, isToggleable: false } }),
  },
  {
    id: "h3",
    label: "标题 3",
    keywords: "h3 heading 3 标题 三级标题",
    icon: <Heading3 size={13} />,
    isActive: (b) => b.type === "heading" && Number(b.props?.level) === 3 && !b.props?.isToggleable,
    apply: (editor, block) =>
      editor.updateBlock(block, { type: "heading", props: { level: 3, isToggleable: false } }),
  },
  {
    id: "toggle",
    label: "折叠列表",
    keywords: "toggle collapse zhedie 折叠 折叠列表 折叠块",
    icon: <ChevronRight size={13} />,
    isActive: (b) => b.type === "toggleListItem",
    apply: (editor, block) => editor.updateBlock(block, { type: "toggleListItem", props: {} }),
  },
  {
    id: "toggle-h1",
    label: "折叠标题 1",
    keywords: "toggle h1 折叠标题 一级折叠",
    icon: <Heading1 size={13} />,
    isActive: (b) => b.type === "heading" && Number(b.props?.level) === 1 && Boolean(b.props?.isToggleable),
    apply: (editor, block) =>
      editor.updateBlock(block, { type: "heading", props: { level: 1, isToggleable: true } }),
  },
  {
    id: "toggle-h2",
    label: "折叠标题 2",
    keywords: "toggle h2 折叠标题 二级折叠",
    icon: <Heading2 size={13} />,
    isActive: (b) => b.type === "heading" && Number(b.props?.level) === 2 && Boolean(b.props?.isToggleable),
    apply: (editor, block) =>
      editor.updateBlock(block, { type: "heading", props: { level: 2, isToggleable: true } }),
  },
  {
    id: "toggle-h3",
    label: "折叠标题 3",
    keywords: "toggle h3 折叠标题 三级折叠",
    icon: <Heading3 size={13} />,
    isActive: (b) => b.type === "heading" && Number(b.props?.level) === 3 && Boolean(b.props?.isToggleable),
    apply: (editor, block) =>
      editor.updateBlock(block, { type: "heading", props: { level: 3, isToggleable: true } }),
  },
  {
    id: "todo",
    label: "待办清单",
    keywords: "todo check checklist task 待办 清单",
    icon: <CheckSquare size={13} />,
    isActive: (b) => b.type === "checkListItem",
    apply: (editor, block) => editor.updateBlock(block, { type: "checkListItem", props: {} }),
  },
  {
    id: "bullet",
    label: "无序列表",
    keywords: "bullet list ul 无序 列表",
    icon: <List size={13} />,
    isActive: (b) => b.type === "bulletListItem",
    apply: (editor, block) => editor.updateBlock(block, { type: "bulletListItem", props: {} }),
  },
  {
    id: "numbered",
    label: "有序列表",
    keywords: "numbered list ol 有序 列表",
    icon: <ListOrdered size={13} />,
    isActive: (b) => b.type === "numberedListItem",
    apply: (editor, block) => editor.updateBlock(block, { type: "numberedListItem", props: {} }),
  },
  {
    id: "quote",
    label: "引用",
    keywords: "quote blockquote 引用",
    icon: <Quote size={13} />,
    isActive: (b) => b.type === "quote",
    apply: (editor, block) => editor.updateBlock(block, { type: "quote", props: {} }),
  },
  {
    id: "callout",
    label: "提示框",
    keywords: "callout alert tip 提示 提示框",
    icon: <Sparkles size={13} />,
    isActive: (b) => b.type === "callout",
    apply: (editor, block) => editor.updateBlock(block, { type: "callout", props: { tone: "neutral" } }),
  },
  {
    id: "code",
    label: "代码块",
    keywords: "code codeblock 代码 代码块",
    icon: <Code2 size={13} />,
    isActive: (b) => b.type === "codeBlock",
    apply: (editor, block) => editor.updateBlock(block, { type: "codeBlock", props: {} }),
  },
];

interface ColorOption {
  id: string;
  label: string;
  keywords: string;
  textColor: string;
  bgColor: string;
}

const BLOCK_COLOR_OPTIONS: readonly ColorOption[] = [
  { id: "default", label: "默认", keywords: "default auto 默认 自动 恢复", textColor: "var(--notes-portal-text, var(--text))", bgColor: "transparent" },
  { id: "gray", label: "灰色", keywords: "gray grey 灰", textColor: "var(--bn-colors-highlights-gray-text, #787774)", bgColor: "var(--bn-colors-highlights-gray-background, rgba(120,119,116,0.14))" },
  { id: "brown", label: "棕色", keywords: "brown 棕", textColor: "var(--bn-colors-highlights-brown-text, #9f6b53)", bgColor: "var(--bn-colors-highlights-brown-background, rgba(159,107,83,0.15))" },
  { id: "red", label: "红色", keywords: "red 红", textColor: "var(--bn-colors-highlights-red-text, #d44c47)", bgColor: "var(--bn-colors-highlights-red-background, rgba(212,76,71,0.15))" },
  { id: "orange", label: "橙色", keywords: "orange 橙", textColor: "var(--bn-colors-highlights-orange-text, #d9730d)", bgColor: "var(--bn-colors-highlights-orange-background, rgba(217,115,13,0.15))" },
  { id: "yellow", label: "黄色", keywords: "yellow 黄", textColor: "var(--bn-colors-highlights-yellow-text, #cb912f)", bgColor: "var(--bn-colors-highlights-yellow-background, rgba(203,145,47,0.16))" },
  { id: "green", label: "绿色", keywords: "green 绿", textColor: "var(--bn-colors-highlights-green-text, #448361)", bgColor: "var(--bn-colors-highlights-green-background, rgba(68,131,97,0.15))" },
  { id: "blue", label: "蓝色", keywords: "blue 蓝", textColor: "var(--bn-colors-highlights-blue-text, #337ea9)", bgColor: "var(--bn-colors-highlights-blue-background, rgba(51,126,169,0.15))" },
  { id: "purple", label: "紫色", keywords: "purple 紫", textColor: "var(--bn-colors-highlights-purple-text, #9065b0)", bgColor: "var(--bn-colors-highlights-purple-background, rgba(144,101,176,0.15))" },
  { id: "pink", label: "粉色", keywords: "pink 粉", textColor: "var(--bn-colors-highlights-pink-text, #c14c8a)", bgColor: "var(--bn-colors-highlights-pink-background, rgba(193,76,138,0.15))" },
];

function ColorSwatch({
  kind,
  option,
}: {
  kind: "text" | "background";
  option: ColorOption;
}) {
  return (
    <span
      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded border text-[11px] font-semibold leading-none"
      style={{
        color: kind === "text" ? option.textColor : "var(--notes-portal-text, var(--text))",
        backgroundColor: kind === "background" ? option.bgColor : "transparent",
        borderColor: "var(--notes-portal-border, var(--border))",
      }}
    >
      A
    </span>
  );
}

function formatCompactTimestamp(ts: number): string {
  try {
    const d = new Date(ts);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    const hh = String(d.getHours()).padStart(2, "0");
    const min = String(d.getMinutes()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
  } catch {
    return "";
  }
}

interface FlatSearchAction {
  id: string;
  label: string;
  hint?: string;
  icon: ReactNode;
  danger?: boolean;
  keywords: string;
  onSelect: () => void;
}

/**
 * Notion-grade `⋮⋮` Drag Handle Action Menu:
 * - Search box (`搜索操作...`) with live filtering across all actions, turn-into types, colors, and moves
 * - `转换成 >`, `颜色 >` (zero overlapping checkmark!), `拷贝区块链接`, `创建副本`, `移动到 >`, `删除`, `评论`, `复制此块给 AI`
 */
export function NotionDragHandleMenu() {
  const Components = useComponentsContext()!;
  const portalElement = usePortalElement();
  const editor = useBlockNoteEditor<any, any, any>();
  const ctx = useContext(BlockMenuActionsContext);

  const block = useExtensionState(SideMenuExtension, {
    editor,
    selector: (state) => state?.block,
  }) as (NoteBlockLike & { id: string; type: string; props?: Record<string, any> }) | undefined;

  const [query, setQuery] = useState("");
  const filteredListRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setQuery("");
  }, [block?.id]);

  const supportsTextColor = Boolean(
    block &&
      blockHasType(block as any, editor, block.type, { textColor: "string" }) &&
      editorHasBlockWithType(editor, block.type, { textColor: "string" }),
  );
  const supportsBgColor = Boolean(
    block &&
      blockHasType(block as any, editor, block.type, { backgroundColor: "string" }) &&
      editorHasBlockWithType(editor, block.type, { backgroundColor: "string" }),
  );

  const locked = Boolean(ctx?.locked);
  const canTurnInto = !locked && isTextConvertibleBlockType(block?.type);
  const canColor = !locked && (supportsTextColor || supportsBgColor);

  const hierarchyInfo = useMemo(() => {
    if (!block?.id) return null;
    return getBlockHierarchyInfo(editor.document as unknown as NoteBlockLike[], block.id);
  }, [block?.id, editor.document]);

  const blockStats = useMemo(() => countBlockWordsAndChars(block), [block]);
  const commentCount = block?.id ? (ctx?.blockCommentCounts.get(block.id) ?? 0) : 0;

  const currentTextColor = String(block?.props?.textColor ?? "default");
  const currentBgColor = String(block?.props?.backgroundColor ?? "default");

  const applyTurnInto = (opt: TurnIntoOption) => {
    if (!block || locked) return;
    opt.apply(editor, block);
    ctx?.onAfterMutate();
  };

  const applyTextColor = (color: string) => {
    if (!block || locked) return;
    editor.updateBlock(block, { type: block.type, props: { textColor: color } });
    ctx?.onAfterMutate();
  };

  const applyBgColor = (color: string) => {
    if (!block || locked) return;
    editor.updateBlock(block, { props: { backgroundColor: color } });
    ctx?.onAfterMutate();
  };

  const selectionCount = useEditorState({
    editor,
    selector: ({ editor }) => {
      const selection = editor.getSelection()?.blocks;
      return selection?.some((selected) => selected.id === block?.id) ? selection.length : 1;
    },
  });
  const aiLabel = copyToAiLabel(selectionCount);
  const trimmedQuery = query.trim().toLowerCase();

  const flatFilteredActions = useMemo<FlatSearchAction[]>(() => {
    if (!trimmedQuery || !block || !ctx) return [];
    const list: FlatSearchAction[] = [
      ...(ctx.onOpenBlockTab ? [{
        id: "open-tab",
        label: "在独立标签页打开",
        icon: <SquareArrowOutUpRight size={13} />,
        keywords: "open tab preview 标签 独立 打开 预览",
        onSelect: () => ctx.onOpenBlockTab?.(block.id),
      }] : []),
      {
        id: "copy-link",
        label: "拷贝区块链接",
        hint: "Alt+⇧+L",
        icon: <Link2 size={13} />,
        keywords: "copy link block 拷贝 区块 链接 deep",
        onSelect: () => ctx.onCopyBlockLink(block),
      },
      ...(!locked
        ? [
            {
              id: "duplicate",
              label: "创建副本",
              hint: "Ctrl+D",
              icon: <CopyPlus size={13} />,
              keywords: "duplicate clone copy 创建 副本 复制 克隆",
              onSelect: () => ctx.onDuplicateBlock(block),
            },
            {
              id: "delete",
              label: "删除",
              hint: "Del",
              icon: <Trash2 size={13} />,
              danger: true,
              keywords: "delete remove del 删除 移除",
              onSelect: () => ctx.onDeleteBlock(block),
            },
          ]
        : []),
      {
        id: "comment",
        label: commentCount > 0 ? `评论 (${commentCount})` : "评论",
        hint: "Ctrl+⇧+Alt+X",
        icon: <MessageSquare size={13} />,
        keywords: "comment review 评论 批注 讨论",
        onSelect: () => ctx.onOpenBlockComment(block),
      },
      {
        id: "copy-ai",
        label: aiLabel,
        hint: "MCP",
        icon: <Link2 size={13} />,
        keywords: "ai mcp copy2ai 复制 块 给ai",
        onSelect: () => ctx.onCopyBlockToAi(block),
      },
    ];

    if (!locked && hierarchyInfo) {
      if (hierarchyInfo.canMoveUp) {
        list.push({
          id: "move-up",
          label: "移动到 · 上移",
          hint: "↑",
          icon: <ArrowUp size={13} />,
          keywords: "move up 上移 移动",
          onSelect: () => ctx.onMoveBlockHierarchy(block.id, "up"),
        });
      }
      if (hierarchyInfo.canMoveDown) {
        list.push({
          id: "move-down",
          label: "移动到 · 下移",
          hint: "↓",
          icon: <ArrowDown size={13} />,
          keywords: "move down 下移 移动",
          onSelect: () => ctx.onMoveBlockHierarchy(block.id, "down"),
        });
      }
      if (hierarchyInfo.canIndent) {
        list.push({
          id: "move-indent",
          label: "移动到 · 缩进为子级",
          hint: "Tab",
          icon: <IndentIncrease size={13} />,
          keywords: "indent nest 子级 缩进 移动",
          onSelect: () => ctx.onMoveBlockHierarchy(block.id, "indent"),
        });
      }
      if (hierarchyInfo.canOutdent) {
        list.push({
          id: "move-outdent",
          label: "移动到 · 升级到外层",
          hint: "⇧Tab",
          icon: <IndentDecrease size={13} />,
          keywords: "outdent unnest 外层 升级 移动",
          onSelect: () => ctx.onMoveBlockHierarchy(block.id, "outdent"),
        });
      }
    }

    if (canTurnInto) {
      for (const opt of TURN_INTO_OPTIONS) {
        list.push({
          id: `turn-${opt.id}`,
          label: `转换成 · ${opt.label}`,
          icon: opt.icon,
          keywords: `turn into 转换 ${opt.label} ${opt.keywords}`,
          onSelect: () => applyTurnInto(opt),
        });
      }
    }

    if (canColor) {
      if (supportsTextColor) {
        for (const c of BLOCK_COLOR_OPTIONS) {
          list.push({
            id: `tc-${c.id}`,
            label: `文字颜色 · ${c.label}`,
            icon: <ColorSwatch kind="text" option={c} />,
            keywords: `color text 文字 颜色 字体 ${c.label} ${c.keywords}`,
            onSelect: () => applyTextColor(c.id),
          });
        }
      }
      if (supportsBgColor) {
        for (const c of BLOCK_COLOR_OPTIONS) {
          list.push({
            id: `bg-${c.id}`,
            label: `背景色 · ${c.label}`,
            icon: <ColorSwatch kind="background" option={c} />,
            keywords: `color background bg highlight 背景 高亮 颜色 ${c.label} ${c.keywords}`,
            onSelect: () => applyBgColor(c.id),
          });
        }
      }
    }

    if (!locked) {
      for (const target of ctx.otherNotes.slice(0, 12)) {
        const title = target.title.trim() || "未命名笔记";
        list.push({
          id: `move-note-${target.id}`,
          label: `移至「${title}」`,
          icon: <CornerUpRight size={13} />,
          keywords: `move note 移动到 笔记 ${title}`,
          onSelect: () => ctx.onMoveBlockToNote(block, target.id),
        });
      }
    }

    return list.filter(
      (item) =>
        item.label.toLowerCase().includes(trimmedQuery) ||
        item.keywords.toLowerCase().includes(trimmedQuery),
    );
  }, [
    aiLabel,
    block,
    canColor,
    canTurnInto,
    commentCount,
    ctx,
    hierarchyInfo,
    locked,
    supportsBgColor,
    supportsTextColor,
    trimmedQuery,
  ]);

  if (!block || !ctx) {
    return null;
  }

  return (
    <Components.Generic.Menu.Dropdown className="bn-menu-dropdown bn-drag-handle-menu orx-notion-block-menu">
      {/* Top Search Box (`搜索操作...`) */}
      <div
        className="px-1.5 pt-1 pb-1.5"
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="flex h-7 items-center gap-1.5 rounded-md border border-border-variant bg-surface/45 px-2 focus-within:border-border">
          <Search size={12} className="shrink-0 text-muted" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") return;
              e.stopPropagation();
              if (e.key === "Enter" && flatFilteredActions.length > 0) {
                e.preventDefault();
                const firstItem = filteredListRef.current?.querySelector<HTMLElement>(
                  '[data-slot="dropdown-menu-item"]',
                );
                if (firstItem) {
                  firstItem.click();
                } else {
                  flatFilteredActions[0].onSelect();
                }
              }
            }}
            placeholder="搜索操作..."
            className="orx-ghost-input w-full text-[12px] text-text placeholder:text-muted"
          />
        </div>
      </div>

      {/* Block Type Caption */}
      <div className="px-2.5 pb-1 text-[11px] font-medium text-muted">
        {getBlockTypeLabel(block)}
      </div>

      {trimmedQuery ? (
        <div ref={filteredListRef} className="max-h-72 overflow-y-auto">
          {flatFilteredActions.length === 0 ? (
            <div className="px-2.5 py-4 text-center text-[11.5px] text-muted">未找到匹配操作</div>
          ) : (
            flatFilteredActions.map((item) => (
              <Components.Generic.Menu.Item
                key={item.id}
                className={`bn-menu-item orx-notion-menu-row ${item.danger ? "orx-notion-menu-danger" : ""}`}
                onClick={item.onSelect}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span className="inline-flex shrink-0 items-center justify-center opacity-75">
                    {item.icon}
                  </span>
                  <span className="truncate">{item.label}</span>
                </span>
                {item.hint && (
                  <span className="ml-3 shrink-0 font-mono text-[10px] text-muted">{item.hint}</span>
                )}
              </Components.Generic.Menu.Item>
            ))
          )}
        </div>
      ) : (
        <>
          {/* 转换成 > */}
          {canTurnInto && (
            <Components.Generic.Menu.Root position="right" sub={true} portalElement={portalElement}>
              <Components.Generic.Menu.Trigger sub={true}>
                <Components.Generic.Menu.Item className="bn-menu-item orx-notion-menu-row" subTrigger={true}>
                  <span className="flex items-center gap-2">
                    <RefreshCw size={13} className="shrink-0 opacity-75" />
                    <span>转换成</span>
                  </span>
                </Components.Generic.Menu.Item>
              </Components.Generic.Menu.Trigger>
              <Components.Generic.Menu.Dropdown
                sub={true}
                className="bn-menu-dropdown orx-notion-sub-menu"
              >
                <div className="max-h-80 overflow-y-auto">
                  {TURN_INTO_OPTIONS.map((opt) => {
                    const active = opt.isActive(block);
                    return (
                      <Components.Generic.Menu.Item
                        key={opt.id}
                        className="bn-menu-item orx-notion-menu-row"
                        onClick={() => applyTurnInto(opt)}
                      >
                        <span className="flex items-center gap-2">
                          <span className="inline-flex shrink-0 items-center justify-center opacity-75">
                            {opt.icon}
                          </span>
                          <span>{opt.label}</span>
                        </span>
                        {active && <Check size={13} className="ml-3 shrink-0 opacity-85" />}
                      </Components.Generic.Menu.Item>
                    );
                  })}
                </div>
              </Components.Generic.Menu.Dropdown>
            </Components.Generic.Menu.Root>
          )}

          {/* 颜色 > (Clean Notion Swatches — Zero Checkmark Overlap!) */}
          {canColor && (
            <Components.Generic.Menu.Root position="right" sub={true} portalElement={portalElement}>
              <Components.Generic.Menu.Trigger sub={true}>
                <Components.Generic.Menu.Item className="bn-menu-item orx-notion-menu-row" subTrigger={true}>
                  <span className="flex items-center gap-2">
                    <PaintRoller size={13} className="shrink-0 opacity-75" />
                    <span>颜色</span>
                  </span>
                </Components.Generic.Menu.Item>
              </Components.Generic.Menu.Trigger>
              <Components.Generic.Menu.Dropdown
                sub={true}
                className="bn-menu-dropdown orx-notion-sub-menu orx-notion-color-menu"
              >
                <div className="max-h-[420px] overflow-y-auto">
                  {supportsTextColor && (
                    <>
                      <div className="px-2 pt-1 pb-0.5 text-[10.5px] font-medium text-muted">文本颜色</div>
                      {BLOCK_COLOR_OPTIONS.map((opt) => (
                        <Components.Generic.Menu.Item
                          key={`text-${opt.id}`}
                          className="bn-menu-item orx-notion-menu-row"
                          onClick={() => applyTextColor(opt.id)}
                        >
                          <span className="flex items-center gap-2">
                            <ColorSwatch kind="text" option={opt} />
                            <span>{opt.label}</span>
                          </span>
                          {currentTextColor === opt.id && (
                            <Check size={13} className="ml-3 shrink-0 opacity-85" />
                          )}
                        </Components.Generic.Menu.Item>
                      ))}
                    </>
                  )}
                  {supportsTextColor && supportsBgColor && (
                    <div className="my-1 h-px bg-border-variant/70" />
                  )}
                  {supportsBgColor && (
                    <>
                      <div className="px-2 pt-1 pb-0.5 text-[10.5px] font-medium text-muted">背景色</div>
                      {BLOCK_COLOR_OPTIONS.map((opt) => (
                        <Components.Generic.Menu.Item
                          key={`bg-${opt.id}`}
                          className="bn-menu-item orx-notion-menu-row"
                          onClick={() => applyBgColor(opt.id)}
                        >
                          <span className="flex items-center gap-2">
                            <ColorSwatch kind="background" option={opt} />
                            <span>{opt.label}</span>
                          </span>
                          {currentBgColor === opt.id && (
                            <Check size={13} className="ml-3 shrink-0 opacity-85" />
                          )}
                        </Components.Generic.Menu.Item>
                      ))}
                    </>
                  )}
                </div>
              </Components.Generic.Menu.Dropdown>
            </Components.Generic.Menu.Root>
          )}

          {(canTurnInto || canColor) && <div className="my-1 h-px bg-border-variant/70" />}

          {ctx.onOpenBlockTab && (
            <Components.Generic.Menu.Item
              className="bn-menu-item orx-notion-menu-row"
              onClick={() => ctx.onOpenBlockTab?.(block.id)}
            >
              <span className="flex items-center gap-2">
                <SquareArrowOutUpRight size={13} className="shrink-0 opacity-75" />
                <span>在独立标签页打开</span>
              </span>
            </Components.Generic.Menu.Item>
          )}

          {/* RED BOX 1: 拷贝区块链接 */}
          <Components.Generic.Menu.Item
            className="bn-menu-item orx-notion-menu-row"
            onClick={() => ctx.onCopyBlockLink(block)}
          >
            <span className="flex items-center gap-2">
              <Link2 size={13} className="shrink-0 opacity-75" />
              <span>拷贝区块链接</span>
            </span>
            <span className="ml-3 shrink-0 font-mono text-[10px] text-muted">Alt+⇧+L</span>
          </Components.Generic.Menu.Item>

          {/* RED BOX 2: 创建副本 */}
          {!locked && (
            <Components.Generic.Menu.Item
              className="bn-menu-item orx-notion-menu-row"
              onClick={() => ctx.onDuplicateBlock(block)}
            >
              <span className="flex items-center gap-2">
                <CopyPlus size={13} className="shrink-0 opacity-75" />
                <span>创建副本</span>
              </span>
              <span className="ml-3 shrink-0 font-mono text-[10px] text-muted">Ctrl+D</span>
            </Components.Generic.Menu.Item>
          )}

          {/* 移动到 > (Hierarchy + Cross-Note Move) */}
          {!locked && (
            <Components.Generic.Menu.Root position="right" sub={true} portalElement={portalElement}>
              <Components.Generic.Menu.Trigger sub={true}>
                <Components.Generic.Menu.Item className="bn-menu-item orx-notion-menu-row" subTrigger={true}>
                  <span className="flex items-center gap-2">
                    <CornerUpRight size={13} className="shrink-0 opacity-75" />
                    <span>移动到</span>
                  </span>
                </Components.Generic.Menu.Item>
              </Components.Generic.Menu.Trigger>
              <Components.Generic.Menu.Dropdown
                sub={true}
                className="bn-menu-dropdown orx-notion-sub-menu"
              >
                <div className="max-h-72 overflow-y-auto">
                  <div className="px-2 pt-1 pb-0.5 text-[10.5px] font-medium text-muted">当前笔记层级</div>
                  <Components.Generic.Menu.Item
                    className="bn-menu-item orx-notion-menu-row"
                    disabled={!hierarchyInfo?.canMoveUp}
                    onClick={() => ctx.onMoveBlockHierarchy(block.id, "up")}
                  >
                    <span className="flex items-center gap-2">
                      <ArrowUp size={13} className="shrink-0 opacity-75" />
                      <span>上移</span>
                    </span>
                    <span className="ml-3 shrink-0 font-mono text-[10px] text-muted">↑</span>
                  </Components.Generic.Menu.Item>
                  <Components.Generic.Menu.Item
                    className="bn-menu-item orx-notion-menu-row"
                    disabled={!hierarchyInfo?.canMoveDown}
                    onClick={() => ctx.onMoveBlockHierarchy(block.id, "down")}
                  >
                    <span className="flex items-center gap-2">
                      <ArrowDown size={13} className="shrink-0 opacity-75" />
                      <span>下移</span>
                    </span>
                    <span className="ml-3 shrink-0 font-mono text-[10px] text-muted">↓</span>
                  </Components.Generic.Menu.Item>
                  <Components.Generic.Menu.Item
                    className="bn-menu-item orx-notion-menu-row"
                    disabled={!hierarchyInfo?.canIndent}
                    onClick={() => ctx.onMoveBlockHierarchy(block.id, "indent")}
                  >
                    <span className="flex items-center gap-2">
                      <IndentIncrease size={13} className="shrink-0 opacity-75" />
                      <span>缩进为子级</span>
                    </span>
                    <span className="ml-3 shrink-0 font-mono text-[10px] text-muted">Tab</span>
                  </Components.Generic.Menu.Item>
                  <Components.Generic.Menu.Item
                    className="bn-menu-item orx-notion-menu-row"
                    disabled={!hierarchyInfo?.canOutdent}
                    onClick={() => ctx.onMoveBlockHierarchy(block.id, "outdent")}
                  >
                    <span className="flex items-center gap-2">
                      <IndentDecrease size={13} className="shrink-0 opacity-75" />
                      <span>升级到外层</span>
                    </span>
                    <span className="ml-3 shrink-0 font-mono text-[10px] text-muted">⇧Tab</span>
                  </Components.Generic.Menu.Item>

                  {ctx.otherNotes.length > 0 && (
                    <>
                      <div className="my-1 h-px bg-border-variant/70" />
                      <div className="px-2 pt-1 pb-0.5 text-[10.5px] font-medium text-muted">移至其他笔记</div>
                      {ctx.otherNotes.slice(0, 10).map((target) => (
                        <Components.Generic.Menu.Item
                          key={target.id}
                          className="bn-menu-item orx-notion-menu-row"
                          onClick={() => ctx.onMoveBlockToNote(block, target.id)}
                        >
                          <span className="flex min-w-0 max-w-[180px] items-center gap-1.5">
                            {target.icon ? (
                              <span className="shrink-0 text-xs">{target.icon}</span>
                            ) : (
                              <FileText size={12} className="shrink-0 opacity-70" />
                            )}
                            <span className="truncate">{target.title.trim() || "未命名笔记"}</span>
                          </span>
                        </Components.Generic.Menu.Item>
                      ))}
                    </>
                  )}
                </div>
              </Components.Generic.Menu.Dropdown>
            </Components.Generic.Menu.Root>
          )}

          {/* RED BOX 3: 删除 */}
          {!locked && (
            <Components.Generic.Menu.Item
              className="bn-menu-item orx-notion-menu-row orx-notion-menu-danger"
              onClick={() => ctx.onDeleteBlock(block)}
            >
              <span className="flex items-center gap-2">
                <Trash2 size={13} className="shrink-0" />
                <span>删除</span>
              </span>
              <span className="ml-3 shrink-0 font-mono text-[10px] opacity-70">Del</span>
            </Components.Generic.Menu.Item>
          )}

          <div className="my-1 h-px bg-border-variant/70" />

          {/* RED BOX 4: 评论 */}
          <Components.Generic.Menu.Item
            className="bn-menu-item orx-notion-menu-row"
            onClick={() => ctx.onOpenBlockComment(block)}
          >
            <span className="flex items-center gap-2">
              <MessageSquare size={13} className="shrink-0 opacity-75" />
              <span>评论</span>
              {commentCount > 0 && (
                <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-surface px-1 font-mono text-[10px] text-subtext">
                  {commentCount}
                </span>
              )}
            </span>
            <span className="ml-3 shrink-0 font-mono text-[10px] text-muted">Ctrl+⇧+Alt+X</span>
          </Components.Generic.Menu.Item>

          {/* Surgical Block AI Context */}
          <Components.Generic.Menu.Item
            className="bn-menu-item orx-notion-menu-row"
            onClick={() => ctx.onCopyBlockToAi(block)}
          >
            <span className="flex items-center gap-2">
              <Link2 size={13} className="shrink-0 opacity-75" />
              <span>{aiLabel}</span>
            </span>
            <span className="ml-3 shrink-0 font-mono text-[10px] text-muted">MCP</span>
          </Components.Generic.Menu.Item>

          {/* Subtle Notion-style Footer Metadata */}
          <div className="mt-1 border-t border-border-variant/70 px-2.5 pt-1.5 pb-1 text-[10.5px] leading-snug text-muted">
            <div>上次编辑 · {formatCompactTimestamp(ctx.noteUpdatedAt)}</div>
            <div className="mt-0.5 flex items-center justify-between gap-2 font-mono text-[10px] opacity-85">
              <span>{blockStats.chars} 字符</span>
              <span>#{block.id.slice(0, 8)}</span>
            </div>
          </div>
        </>
      )}
    </Components.Generic.Menu.Dropdown>
  );
}

/** SideMenu wrapper that preserves native `+` add-block & `⋮⋮` drag-and-drop while mounting NotionDragHandleMenu. */
export function NotionSideMenu(props: SideMenuProps) {
  return <SideMenu {...props} dragHandleMenu={NotionDragHandleMenu} />;
}
