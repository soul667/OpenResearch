import { useEffect, useMemo, useRef, useState } from "react";
import katex from "katex";
import {
  Activity,
  BarChart3,
  Blocks,
  Bookmark,
  BookOpen,
  Check,
  Copy,
  Cpu,
  Eye,
  GitBranch,
  Image as ImageIcon,
  LayoutGrid,
  Link2,
  List,
  MessagesSquare,
  Pencil,
  Play,
  Plus,
  Puzzle,
  Search,
  Sigma,
  SlidersHorizontal,
  Sparkles,
  Table2,
  Terminal,
  Timer,
} from "lucide-react";
import { copyToClipboard } from "../clipboard";
import { Button, showAlert } from "../components/ui";
import { m } from "../paraglide/messages.js";
import { loadChatAppearance, resolveChatAppearance, saveChatAppearance, type ChatAppearance } from "./chatAppearance";
import {
  NOTES_LAZY_AUDIT,
  runFullNotesBenchReport,
  runSingleComponentBench,
  type NotesBenchReport,
  type SingleComponentBench,
} from "./notesBench";
import { ConfirmDeleteButton, NotesModal, NotesSegmentedTabs } from "./NotesUiPrimitives";
import { SandboxedWidgetFrame } from "./NotesWidgetBlock";
import { buildComponentLink, parseComponentLink } from "./blockActionHelpers";
import { deleteNoteComponent, saveNoteComponent, useNoteComponents } from "./widgetStore";
import { isValidComponentId, type NoteComponentEntry } from "./widgetTypes";

type CategoryId = "all" | "collab" | "literature" | "experiment" | "media";
type ViewMode = "grid" | "list";

interface BuiltinNativeDef {
  id: string;
  blockType: string;
  name: string;
  slashCommand: string;
  category: Exclude<CategoryId, "all">;
  description: string;
  sourceFile: string;
  defaultProps: Record<string, unknown>;
  specs: {
    architecture: string;
    perfStrategy: string;
    capabilities: readonly string[];
    shortcuts: string;
  };
}

const CATEGORY_TABS: readonly { id: CategoryId; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "collab", label: "对话协作" },
  { id: "literature", label: "文献收集" },
  { id: "experiment", label: "实验图表" },
  { id: "media", label: "媒体与扩展" },
];

const BUILTIN_NATIVE_COMPONENTS: readonly BuiltinNativeDef[] = [
  {
    id: "chat-embed",
    blockType: "chatEmbed",
    name: "嵌入对话 · 思维导图",
    slashCommand: "chat",
    category: "collab",
    description: "将 OpenResearch 对话嵌入笔记，支持二维分支导图、划线评论、结论摘录与独立调度副驾",
    sourceFile: "ui/src/notes/NotesChatEmbed.tsx",
    defaultProps: {
      sessionId: "",
      projectId: "",
      title: "",
      customTitle: "",
      collapsed: false,
      sideMapOpen: false,
      widthPx: 0,
      heightPx: 420,
      mainPanePct: 0,
      mapPanePct: 0,
      assistantX: 0.985,
      assistantY: 0.78,
      assistantNotes: "",
      assistantOutputs: "",
      assistantSessionId: "",
      assistantWide: false,
      assistantQueue: "",
      assistantAutoDispatch: false,
    },
    specs: {
      architecture: "FolioCapsule 折叠活页容器 + EmbeddedChatPane 流式会话 + ReactFlow 思维导图",
      perfStrategy: "导图引擎 (@xyflow/react) 按需懒加载；划选浮窗 Portal 挂载不触发编辑器重排",
      capabilities: [
        "实时流式 Markdown、思考折叠胶囊、工具调用摘要与原地停止",
        "默认极简缩进分支列表，支持一键切换横向贝塞尔思维导图",
        "划选 AI 回复即刻弹出「评论 / 侧边分支 / 摘录」，并支持跨页悬浮窗",
        "内嵌模型与推理强度切换、agy 用量/上下文环与一键压缩",
        "悬浮副驾拥有独立对话、模型与推理设置，按需同步主对话、导图、速记、收藏和队列上下文",
        "调度台支持预设、跨对话派发与新分支执行；待发队列可排序，也可在主对话空闲时自动派发",
      ],
      shortcuts: "输入 /chat 插入 · 拖拽左右/底边调尺寸 · 点击右上角全屏",
    },
  },
  {
    id: "paper-card",
    blockType: "paperCard",
    name: "文献阅读与精读卡",
    slashCommand: "paper",
    category: "literature",
    description: "绑定 arXiv / alphaXiv 论文，集成官方中文 AI 注释、PDF/全文原文、笔记与追问",
    sourceFile: "ui/src/notes/NotesPaperCard.tsx",
    defaultProps: {
      paperId: "2404.09526",
      title: "",
      zhTitle: "",
      authors: "",
      url: "",
      collapsed: false,
      activeTab: "ai",
      paperViewMode: "pdf",
      userNote: "",
      widthPx: 0,
      heightPx: 420,
    },
    specs: {
      architecture: "FolioCapsule 无框文献卡 + 本地 HTTP Range 分片 PDF 缓存 + alphaXiv 中文导读",
      perfStrategy: "悬停引文低优先级预热 PDF.js；PDF 原文与导图分支均按需懒加载，LRU 限制缓存体积",
      capabilities: [
        "四页签切换：精要四要素（中文导读）、论文原文（PDF / Markdown）、个人批注、问 OpenResearch",
        "8 线程 HTTP Range 加速拉取 arXiv PDF 至本地磁盘缓存，二次打开 <10ms",
        "自动挂载中文导读与论文原文上下文进行侧边追问与分支推演",
      ],
      shortcuts: "输入 /paper 或 @2404.09526 插入 · 悬停引文可一键右侧精读",
    },
  },
  {
    id: "web-clip",
    blockType: "webClip",
    name: "网页 · 小红书 · 传输助手卡",
    slashCommand: "clip",
    category: "literature",
    description: "一键沉淀小红书口令、公众号、GitHub 与本地微信文件，支持图集预览与追问",
    sourceFile: "ui/src/notes/NotesWebClip.tsx",
    defaultProps: {
      url: "",
      rawInput: "",
      wechatToken: "",
      sourceKind: "web",
      domainLabel: "",
      title: "",
      collapsed: false,
      activeTab: "preview",
      userNote: "",
      widthPx: 0,
      heightPx: 380,
    },
    specs: {
      architecture: "webClipHelpers 多平台口令解析 + /__notes/unfurl 服务端抓取 + 微信传输助手文件桥",
      perfStrategy: "粘贴瞬间正则识别口令零阻塞，多图轮播与问答分支按需渲染",
      capabilities: [
        "自动解包小红书分享口令、微信公众号、GitHub 仓库与本地传输助手文件",
        "支持多图预览、一键转存配图至「素材库」笔记以及内嵌 AI 追问",
      ],
      shortcuts: "直接粘贴小红书口令 / URL 自动转换，或输入 /clip 插入",
    },
  },
  {
    id: "math-block",
    blockType: "math",
    name: "LaTeX 块级公式",
    slashCommand: "math",
    category: "experiment",
    description: "Obsidian 风格实时预览公式块，支持命令补全与居中展示",
    sourceFile: "ui/src/notes/notesBlocks.tsx",
    defaultProps: {
      latex: "\\mathcal{L}(\\theta) = \\mathbb{E}_{x \\sim p}[\\log p_\\theta(x)]",
    },
    specs: {
      architecture: "KaTeX 同步渲染块 + latexCompletions 命令自动补全",
      perfStrategy: "仅在点击编辑时挂载公式编辑器，浏览态零额外 DOM 开销",
      capabilities: [
        "输入 $$ + 空格/回车即刻转换块级公式，支持行内 $...$ 与自动括号闭合",
        "提供常用学术符号与环境（align / matrix / frac）即时补全",
      ],
      shortcuts: "输入 /math 或 $$ 插入 · 点击公式进入源码实时预览",
    },
  },
  {
    id: "media-asset",
    blockType: "mediaAsset",
    name: "图片 / 视频科研素材",
    slashCommand: "media",
    category: "media",
    description: "支持拖拽/粘贴本地图片视频、对称调宽、学术图注与识图追问",
    sourceFile: "ui/src/notes/NotesMediaAsset.tsx",
    defaultProps: {
      kind: "image",
      src: "",
      name: "",
      caption: "图 1：实验对比结果",
      sourceLabel: "素材",
      widthPx: 0,
    },
    specs: {
      architecture: "/__notes/assets 本地原子持久化 + 对称调宽手柄 + LaTeX 自动编号图注",
      perfStrategy: "immutable 长效缓存资产文件，灯箱弹窗仅点击放大时挂载",
      capabilities: [
        "拖拽/粘贴本地图片、视频或社交卡片，自动写入本地资产目录不撑爆 JSON",
        "支持居中对称调宽、LaTeX Fig. 自动编号图注与一键识图提问",
      ],
      shortcuts: "直接粘贴/拖入图片视频，或输入 /media 插入",
    },
  },
];

const NEW_WIDGET_TEMPLATE = `<style>
  .box { border: 1px solid var(--border); border-radius: 10px; background: var(--surface); padding: 14px 16px; }
  .hd { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; }
  .title { font-size: 13px; font-weight: 600; color: var(--text); }
  .pill { font-size: 11px; color: var(--accent); background: var(--bg); border: 1px solid var(--border); border-radius: 999px; padding: 2px 8px; }
  .body { font-size: 12px; color: var(--subtext); line-height: 1.6; }
  .btn { margin-top: 10px; font-size: 11px; color: var(--text); border: 1px solid var(--border); background: var(--bg); border-radius: 6px; padding: 4px 10px; cursor: pointer; }
</style>
<div class="box" id="app"></div>
<script>
  const app = document.getElementById("app");
  function render(p) {
    const count = Number(p.count) || 0;
    app.innerHTML = \`
      <div class="hd">
        <span class="title">\${p.title || "自定义科研卡片"}</span>
        <span class="pill">计数: \${count}</span>
      </div>
      <div class="body">\${p.summary || "由组件仓库驱动，支持 window.orxWidget.setProps 持久化数据。"}</div>
      \${window.orxWidget.editable ? '<button class="btn" id="inc">+1 记录进度</button>' : ''}
    \`;
    const btn = document.getElementById("inc");
    if (btn) btn.onclick = () => window.orxWidget.setProps({ count: count + 1 });
  }
  render(window.orxWidget.props);
  window.orxWidget.onProps(render);
</script>`;

const MCP_TOOLS_SUMMARY = [
  { name: "list_components", desc: "列出本地仓库全部组件与版本" },
  { name: "get_component", desc: "读取指定组件的 manifest 与源码" },
  { name: "create_or_update_component", desc: "创建或迭代更新组件（自动留存历史快照并热重载）" },
  { name: "rollback_component", desc: "一键回滚组件到上一版迭代快照" },
  { name: "delete_component", desc: "删除指定自定义组件" },
  { name: "list_notes", desc: "列出当前所有笔记 ID、标题与块数" },
  { name: "get_note", desc: "读取笔记结构与已挂载组件实例状态" },
  { name: "insert_component_into_note", desc: "将组件实例插入指定或最新笔记" },
  { name: "update_widget_in_note", desc: "就地迭代修改笔记内已有组件块的数据或绑定" },
  { name: "append_note_markdown", desc: "向笔记追加结论段落或提示框" },
] as const;

interface UnifiedWarehouseItem {
  key: string;
  kind: "native" | "widget";
  id: string;
  name: string;
  slashCommand: string;
  category: Exclude<CategoryId, "all">;
  description: string;
  badge: string;
  nativeDef?: BuiltinNativeDef;
  widgetEntry?: NoteComponentEntry;
}

interface EditorDraft {
  isNew: boolean;
  id: string;
  name: string;
  icon: string;
  slashCommand: string;
  description: string;
  defaultPropsText: string;
  code: string;
}

function renderMonochromeIcon(id: string) {
  switch (id) {
    case "chat-embed":
      return <MessagesSquare size={14} />;
    case "paper-card":
      return <BookOpen size={14} />;
    case "web-clip":
      return <Bookmark size={14} />;
    case "math-block":
      return <Sigma size={14} />;
    case "media-asset":
      return <ImageIcon size={14} />;
    case "bookmark-tabs":
      return <Bookmark size={14} />;
    case "metric-bar":
      return <BarChart3 size={14} />;
    case "paper-matrix":
      return <Table2 size={14} />;
    default:
      return <Puzzle size={14} />;
  }
}

function inferWidgetCategory(entry: NoteComponentEntry): Exclude<CategoryId, "all"> {
  const id = entry.manifest.id.toLowerCase();
  if (id.includes("metric") || id.includes("matrix") || id.includes("chart") || id.includes("ablation")) {
    return "experiment";
  }
  if (id.includes("paper") || id.includes("clip") || id.includes("cite") || id.includes("bookmark")) {
    return "literature";
  }
  if (id.includes("chat") || id.includes("branch")) {
    return "collab";
  }
  return "media";
}

function parseNativeProps(text: string): Record<string, unknown> {
  const value = JSON.parse(text || "{}");
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("默认数据必须是 JSON 对象 { ... }");
  }
  return value;
}

function NativeComponentPreview({
  componentId,
  propsText,
}: {
  componentId: string;
  propsText: string;
}) {
  const parsed = useMemo<Record<string, unknown>>(() => {
    try {
      return parseNativeProps(propsText);
    } catch {
      return {};
    }
  }, [propsText]);

  if (componentId === "math-block") {
    const latex = typeof parsed.latex === "string" && parsed.latex.trim()
      ? parsed.latex
      : "\\mathcal{L}(\\theta) = \\mathbb{E}_{x \\sim p}[\\log p_\\theta(x)]";
    const html = useMemo(() => {
      try {
        return katex.renderToString(latex, { displayMode: true, throwOnError: false });
      } catch {
        return "";
      }
    }, [latex]);
    return (
      <div className="flex min-h-20 items-center justify-center rounded-lg border border-border-variant/70 bg-background px-4 py-3 text-text">
        {html ? (
          <div className="overflow-x-auto" dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          <code className="font-mono text-xs text-subtext">{latex}</code>
        )}
      </div>
    );
  }

  if (componentId === "chat-embed") {
    const title = String(parsed.customTitle || parsed.title || "OpenResearch");
    const appearance = resolveChatAppearance(parsed);
    return (
      <div data-chat-theme={appearance.chatTheme} className="rounded-lg border border-border-variant/70 bg-background p-3">
        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5 font-medium text-text">
            <span className="text-2xs text-muted">▾</span>
            <span>{title}</span>
            <MessagesSquare size={11} className="text-muted" />
          </div>
          <div className="flex items-center gap-1.5 font-mono text-2xs text-muted">
            <span className="inline-flex items-center gap-0.5 rounded bg-surface px-1.5 py-0.5">
              <GitBranch size={9.5} /> 3 分支
            </span>
            <span>agy 9% · 348k/1M</span>
          </div>
        </div>
        <div className="ms-2 mt-2 border-s border-border-variant/80 ps-3">
          <div className="rounded-lg bg-surface/50 px-2.5 py-1.5 text-2xs leading-relaxed text-subtext">
            流式对话正文预览区 · 划选文字弹出「评论 / 侧边分支 / 摘录」，右侧可一键展开 4 种风格二维分支导图。
          </div>
          <div
            data-chat-composer-density={appearance.composerDensity}
            className="mt-1.5 flex items-center justify-between rounded-lg border border-border-variant/80 bg-surface/25 px-3 py-2 text-xs text-subtext data-[chat-composer-density=compact]:px-2 data-[chat-composer-density=compact]:py-1"
          >
            <span>继续追问，或在上方划选文字评论与分叉…</span>
            <span className="font-mono text-subtext">Gemini 4 · agy</span>
          </div>
        </div>
      </div>
    );
  }

  if (componentId === "paper-card") {
    const pid = String(parsed.paperId || "2404.09526");
    return (
      <div className="rounded-lg border border-border-variant/70 bg-background p-3">
        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5 font-medium text-text">
            <span className="text-2xs text-muted">▾</span>
            <span className="rounded bg-surface px-1.5 py-0.5 font-mono text-2xs text-subtext">
              arXiv:{pid}
            </span>
            <span className="truncate">文献精读折叠卡</span>
          </div>
          <div className="flex items-center gap-1 text-2xs text-muted">
            <span className="rounded bg-surface px-1.5 py-0.5 text-text">AI 导读</span>
            <span className="px-1">原文 PDF</span>
            <span className="px-1">我的笔记</span>
            <span className="px-1">问 AI</span>
          </div>
        </div>
        <div className="ms-2 mt-2 grid grid-cols-2 gap-1.5 border-s border-border-variant/80 ps-3 text-2xs">
          <div className="rounded bg-surface/45 px-2 py-1 text-subtext">
            <span className="font-medium text-text">研究问题</span> · 原位拆解论文核心动机
          </div>
          <div className="rounded bg-surface/45 px-2 py-1 text-subtext">
            <span className="font-medium text-text">核心方法</span> · 8 线程本地 PDF 秒开对照
          </div>
        </div>
      </div>
    );
  }

  if (componentId === "web-clip") {
    const label = String(parsed.domainLabel || "小红书 / 网页");
    return (
      <div className="rounded-lg border border-border-variant/70 bg-background p-3">
        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5 font-medium text-text">
            <span className="text-2xs text-muted">▾</span>
            <span className="rounded bg-surface px-1.5 py-0.5 text-2xs text-subtext">{label}</span>
            <span>小红书口令 / 网页 / 传输助手卡片</span>
          </div>
          <span className="text-2xs text-muted">预览 · 批注 · 问 AI</span>
        </div>
        <div className="ms-2 mt-2 border-s border-border-variant/80 ps-3 text-2xs text-subtext">
          粘贴小红书分享口令、公众号或 GitHub 链接即可自动解包标题、多图轮播与正文摘要，支持一键转存配图到素材库。
        </div>
      </div>
    );
  }

  const caption = String(parsed.caption || "图 1：实验对比结果");
  return (
    <div className="flex flex-col items-center gap-1.5 rounded-lg border border-border-variant/70 bg-background px-4 py-3">
      <div className="flex h-16 w-full max-w-xs items-center justify-center rounded-md border border-dashed border-border-variant bg-surface/35 text-2xs text-muted">
        <ImageIcon size={15} className="me-1.5" />
        <span>图片 / 视频科研素材画布（支持对称调宽与灯箱）</span>
      </div>
      <div className="text-2xs text-subtext">
        <span className="font-semibold text-text">Fig. 1.</span> {caption}
      </div>
    </div>
  );
}

function InlineComponentBenchCard({
  bench,
  onRerun,
}: {
  bench: SingleComponentBench;
  onRerun: () => void;
}) {
  return (
    <div className="rounded-xl border border-border-variant bg-surface/20 px-3 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-2xs font-medium text-text">
          <Activity size={12} className="text-subtext" />
          <span>组件实时性能 Bench（耗时 & 内存占用）</span>
          <span
            className={`rounded px-1.5 py-0.2 text-2xs ${
              bench.grade === "fast"
                ? "bg-accent-green-subtle text-accent-green"
                : bench.grade === "smooth"
                  ? "bg-accent-blue-subtle text-accent-blue"
                  : "bg-accent-amber-subtle text-accent-amber"
            }`}
          >
            {bench.grade === "fast" ? "极快" : bench.grade === "smooth" ? "流畅" : "需关注"}
          </span>
        </div>
        <button
          type="button"
          onClick={onRerun}
          className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border border-border-variant bg-background px-2 text-2xs text-subtext hover:border-border hover:text-text"
        >
          <Play size={10} />
          <span>重新测速</span>
        </button>
      </div>

      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
        <div className="rounded-lg border border-border-variant/60 bg-background/70 px-2.5 py-1.5">
          <div className="flex items-center gap-1 text-2xs text-muted">
            <Timer size={10} />
            <span>实测耗时 · {bench.workloadLabel}</span>
          </div>
          <div className="mt-0.5 flex items-baseline gap-2 font-mono tabular-nums">
            <span className="text-xs font-semibold text-text">{bench.avgMs.toFixed(4)} ms</span>
            <span className="text-2xs text-muted">{bench.opsPerSec.toLocaleString()} ops/s</span>
          </div>
        </div>

        <div className="rounded-lg border border-border-variant/60 bg-background/70 px-2.5 py-1.5">
          <div className="flex items-center gap-1 text-2xs text-muted">
            <Cpu size={10} />
            <span>内存占用</span>
          </div>
          <div className="mt-0.5 flex items-baseline gap-2 font-mono tabular-nums">
            <span className="text-xs font-semibold text-text">{bench.memKb.toFixed(1)} KB</span>
            {bench.heapUsedMb !== null && (
              <span className="text-2xs text-muted">Heap {bench.heapUsedMb} MB</span>
            )}
          </div>
          <div className="mt-0.5 truncate text-2xs text-muted" title={bench.memNote}>
            {bench.memNote}
          </div>
        </div>

        <div className="rounded-lg border border-border-variant/60 bg-background/70 px-2.5 py-1.5">
          <div className="text-2xs text-muted">加载与隔离策略</div>
          <div className="mt-0.5 text-2xs font-medium text-text">{bench.loadPolicy}</div>
        </div>
      </div>
    </div>
  );
}

export function ComponentLibraryModal({
  onClose,
  onInsertComponent,
  onInsertBuiltinBlock,
  focusLink = null,
}: {
  onClose: () => void;
  onInsertComponent: (componentId: string, defaultProps: Record<string, unknown>) => void;
  onInsertBuiltinBlock?: (blockType: string, props: Record<string, unknown>) => void;
  /** A copied `orx-notes://components/<kind>/<id>` link to open straight away. */
  focusLink?: string | null;
}) {
  const { components, componentsDir, mcpServerPath, sseConnected } = useNoteComponents();
  const [tab, setTab] = useState<"warehouse" | "bench" | "mcp">("warehouse");
  const [benchReport, setBenchReport] = useState<NotesBenchReport | null>(null);
  const [benchRunning, setBenchRunning] = useState(false);
  const [singleBenchTick, setSingleBenchTick] = useState(0);
  const [viewMode, setViewMode] = useState<ViewMode>("list");
  const [category, setCategory] = useState<CategoryId>("all");
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<EditorDraft | null>(null);
  const [inspectingNative, setInspectingNative] = useState<{
    def: BuiltinNativeDef;
    propsText: string;
  } | null>(null);
  const [debouncedCode, setDebouncedCode] = useState("");
  const [codeRevision, setCodeRevision] = useState(0);
  const [editorErr, setEditorErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!editing) return;
    const t = window.setTimeout(() => {
      setDebouncedCode(editing.code);
      setCodeRevision((r) => r + 1);
    }, 240);
    return () => window.clearTimeout(t);
  }, [editing?.code, Boolean(editing)]);

  const unifiedItems = useMemo<UnifiedWarehouseItem[]>(() => {
    const natives: UnifiedWarehouseItem[] = BUILTIN_NATIVE_COMPONENTS.map((def) => ({
      key: `native:${def.id}`,
      kind: "native",
      id: def.id,
      name: def.name,
      slashCommand: def.slashCommand,
      category: def.category,
      description: def.description,
      badge: "内置",
      nativeDef: def,
    }));
    const widgets: UnifiedWarehouseItem[] = components.map((c) => ({
      key: `widget:${c.manifest.id}`,
      kind: "widget",
      id: c.manifest.id,
      name: c.manifest.name,
      slashCommand: c.manifest.slashCommand || c.manifest.id,
      category: inferWidgetCategory(c),
      description: c.manifest.description,
      badge:
        c.manifest.author === "mcp"
          ? `MCP v${c.manifest.version}`
          : c.manifest.author === "builtin"
            ? "预设"
            : `v${c.manifest.version}`,
      widgetEntry: c,
    }));
    return [...natives, ...widgets];
  }, [components]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return unifiedItems.filter((item) => {
      if (category !== "all" && item.category !== category) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q) ||
        item.slashCommand.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q)
      );
    });
  }, [category, search, unifiedItems]);

  const mcpConfigJson = useMemo(
    () =>
      JSON.stringify(
        {
          mcpServers: {
            "openresearch-notes": {
              command: "node",
              args: [mcpServerPath],
            },
          },
        },
        null,
        2,
      ),
    [mcpServerPath],
  );

  const exampleAiPrompt =
    "请使用 openresearch-notes MCP，先读取 orx-notes://widget-api-guide，然后帮我开发一个交互式「实验进度看板」组件（id: exp-tracker，支持新增实验与点击切换状态），创建完成后直接插入到我当前最新的笔记中。";

  const handleCopy = async (key: string, text: string) => {
    await copyToClipboard(text);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1500);
  };

  const openNewDraft = () => {
    setEditorErr(null);
    setInspectingNative(null);
    setEditing({
      isNew: true,
      id: `custom-widget-${Math.random().toString(36).slice(2, 6)}`,
      name: "自定义科研卡片",
      icon: "🧩",
      slashCommand: "card",
      description: "支持交互状态持久化的自定义笔记组件",
      defaultPropsText: JSON.stringify(
        { title: "自定义科研卡片", summary: "支持随主题自动适配与数据持久化。", count: 1 },
        null,
        2,
      ),
      code: NEW_WIDGET_TEMPLATE,
    });
    setDebouncedCode(NEW_WIDGET_TEMPLATE);
    setCodeRevision((r) => r + 1);
  };

  const openEditDraft = (entry: NoteComponentEntry) => {
    setEditorErr(null);
    setInspectingNative(null);
    setEditing({
      isNew: false,
      id: entry.manifest.id,
      name: entry.manifest.name,
      icon: entry.manifest.icon || "🧩",
      slashCommand: entry.manifest.slashCommand || entry.manifest.id,
      description: entry.manifest.description || "",
      defaultPropsText: JSON.stringify(entry.manifest.defaultProps ?? {}, null, 2),
      code: entry.code,
    });
    setDebouncedCode(entry.code);
    setCodeRevision((r) => r + 1);
  };

  const previewProps = useMemo<Record<string, unknown>>(() => {
    if (!editing) return {};
    try {
      const p = JSON.parse(editing.defaultPropsText || "{}");
      if (p && typeof p === "object" && !Array.isArray(p)) return p as Record<string, unknown>;
    } catch {
      // ignore
    }
    return {};
  }, [editing?.defaultPropsText, Boolean(editing)]);

  const previewEntry = useMemo<NoteComponentEntry | null>(() => {
    if (!editing) return null;
    return {
      manifest: {
        id: editing.id || "preview",
        name: editing.name || "预览",
        icon: editing.icon || "🧩",
        description: editing.description,
        slashCommand: editing.slashCommand,
        version: "1.0.0",
        author: "user",
        defaultHeight: 150,
        defaultProps: previewProps,
        updatedAt: codeRevision,
      },
      code: debouncedCode,
    };
  }, [codeRevision, debouncedCode, Boolean(editing)]);

  const activeNativeBench = useMemo<SingleComponentBench | null>(() => {
    if (!inspectingNative) return null;
    void singleBenchTick;
    return runSingleComponentBench(inspectingNative.def.id);
  }, [inspectingNative?.def.id, singleBenchTick]);

  const activeWidgetBench = useMemo<SingleComponentBench | null>(() => {
    if (!previewEntry) return null;
    void singleBenchTick;
    return runSingleComponentBench(previewEntry.manifest.id, previewEntry);
  }, [previewEntry, singleBenchTick]);

  const handleSaveDraft = async () => {
    if (!editing) return;
    const cleanId = editing.id.trim().toLowerCase();
    if (!isValidComponentId(cleanId)) {
      setEditorErr("组件 ID 仅支持小写字母、数字、- 和 _（长度 2~49）");
      return;
    }
    if (!editing.name.trim()) {
      setEditorErr("请填写组件名称");
      return;
    }
    let parsedProps: Record<string, unknown>;
    try {
      const p = JSON.parse(editing.defaultPropsText || "{}");
      if (!p || typeof p !== "object" || Array.isArray(p)) {
        setEditorErr("默认数据必须是 JSON 对象 { ... }");
        return;
      }
      parsedProps = p as Record<string, unknown>;
    } catch (err) {
      setEditorErr(`默认数据 JSON 语法错误：${err instanceof Error ? err.message : String(err)}`);
      return;
    }

    setSaving(true);
    setEditorErr(null);
    try {
      await saveNoteComponent({
        manifest: {
          id: cleanId,
          name: editing.name.trim(),
          icon: editing.icon.trim() || "🧩",
          description: editing.description.trim() || "自定义笔记组件",
          slashCommand: editing.slashCommand.trim().replace(/^\/+/, "") || cleanId,
          version: "1.0.0",
          author: "user",
          defaultHeight: 180,
          defaultProps: parsedProps,
          updatedAt: Date.now(),
        },
        code: editing.code,
      });
      setEditing(null);
      showAlert(`组件「${editing.name.trim()}」已保存到本地仓库`, "success");
    } catch (err) {
      setEditorErr(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteNoteComponent(id);
      showAlert(`已移除组件 ${id}`, "info");
    } catch (err) {
      showAlert(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const chatAppearance = useMemo(() => {
    if (inspectingNative?.def.id !== "chat-embed") return null;
    try {
      return resolveChatAppearance(parseNativeProps(inspectingNative.propsText));
    } catch {
      return null;
    }
  }, [inspectingNative]);

  const updateChatAppearance = (patch: Partial<ChatAppearance>) => {
    if (!inspectingNative) return;
    const next = { ...parseNativeProps(inspectingNative.propsText), ...patch };
    setInspectingNative({ ...inspectingNative, propsText: JSON.stringify(next, null, 2) });
    setEditorErr(null);
  };

  const nativeDefaults = (def: BuiltinNativeDef) =>
    def.id === "chat-embed" ? { ...def.defaultProps, ...loadChatAppearance() } : def.defaultProps;

  const handleInsertItem = (item: UnifiedWarehouseItem) => {
    if (item.kind === "native" && item.nativeDef) {
      onInsertBuiltinBlock?.(item.nativeDef.blockType, nativeDefaults(item.nativeDef));
      onClose();
      return;
    }
    if (item.widgetEntry) {
      onInsertComponent(item.widgetEntry.manifest.id, item.widgetEntry.manifest.defaultProps ?? {});
      onClose();
    }
  };

  const handleOpenSource = (item: UnifiedWarehouseItem) => {
    if (item.kind === "native" && item.nativeDef) {
      setEditorErr(null);
      setInspectingNative({
        def: item.nativeDef,
        propsText: JSON.stringify(nativeDefaults(item.nativeDef), null, 2),
      });
      return;
    }
    if (item.widgetEntry) {
      openEditDraft(item.widgetEntry);
    }
  };

  const componentLinkFor = (item: UnifiedWarehouseItem) =>
    buildComponentLink(item.kind === "native" ? "native" : "widget", item.id);

  const handleCopyLink = async (item: UnifiedWarehouseItem) => {
    const key = `link:${item.key}`;
    if (!(await copyToClipboard(componentLinkFor(item), `已复制「${item.name}」组件链接`))) return;
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1500);
  };

  // Opened from a pasted `orx-notes://components/...` link: jump straight to that component.
  const openedFocusRef = useRef<string | null>(null);
  useEffect(() => {
    if (!focusLink || openedFocusRef.current === focusLink) return;
    const parsed = parseComponentLink(focusLink);
    if (!parsed) return;
    const item = unifiedItems.find(
      (entry) => entry.kind === parsed.kind && entry.id === parsed.id,
    );
    if (!item) return;
    openedFocusRef.current = focusLink;
    setTab("warehouse");
    handleOpenSource(item);
  }, [focusLink, unifiedItems]);

  const runLiveBench = () => {
    setBenchRunning(true);
    window.requestAnimationFrame(() => {
      try {
        setBenchReport(runFullNotesBenchReport(components));
      } finally {
        setBenchRunning(false);
      }
    });
  };

  useEffect(() => {
    if (tab === "bench" && benchReport === null && !benchRunning) {
      runLiveBench();
    }
  }, [tab]);

  return (
    <NotesModal
      ariaLabel="笔记组件仓库"
      closeAriaLabel="关闭组件仓库"
      maxWidthClass="max-w-3xl"
      icon={<Blocks size={15} className="text-subtext" />}
      title="笔记组件仓库"
      onClose={onClose}
      headerCenter={
        <NotesSegmentedTabs
          size="xs"
          value={tab}
          onChange={(next) => {
            setTab(next);
            setEditing(null);
            setInspectingNative(null);
          }}
          items={[
            { id: "warehouse", label: `组件库 (${unifiedItems.length})` },
            { id: "bench", label: "性能 Bench", icon: <Activity size={11} /> },
            { id: "mcp", label: "AI / MCP 接入", icon: <Sparkles size={11} /> },
          ]}
        />
      }
      headerRight={
        <span
          className="hidden items-center gap-1 rounded-full border border-border-variant px-2 py-0.5 text-2xs text-muted sm:inline-flex"
          title="监听本地组件仓库目录，AI 通过 MCP 写入后自动热更新"
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${sseConnected ? "bg-accent-green" : "bg-muted"}`}
          />
          <span>{sseConnected ? "热重载" : "本地"}</span>
        </span>
      }
    >
      {tab === "warehouse" && !editing && !inspectingNative && (
        <div className="flex flex-col gap-2.5">
          {/* Minimalist Search + View Toggle + Monochrome Create */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex h-8 min-w-48 flex-1 items-center gap-1.5 rounded-lg border border-border-variant bg-surface/35 px-2.5 focus-within:border-border">
              <Search size={13} className="shrink-0 text-muted" />
              <input
                spellCheck={false}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜索组件、/指令或描述…"
                className="orx-ghost-input min-w-0 flex-1 text-xs text-text placeholder:text-muted/70"
              />
            </div>

            <div
              role="group"
              aria-label="切换视图"
              className="inline-flex h-8 items-center rounded-lg border border-border-variant bg-surface/35 p-0.5"
            >
              <button
                type="button"
                onClick={() => setViewMode("list")}
                title="列表视图"
                aria-label="列表视图"
                aria-pressed={viewMode === "list"}
                className={`flex h-7 w-7 cursor-pointer items-center justify-center rounded-md transition-colors ${
                  viewMode === "list" ? "bg-background text-text shadow-2xs" : "text-muted hover:text-text"
                }`}
              >
                <List size={13} />
              </button>
              <button
                type="button"
                onClick={() => setViewMode("grid")}
                title="卡片视图"
                aria-label="卡片视图"
                aria-pressed={viewMode === "grid"}
                className={`flex h-7 w-7 cursor-pointer items-center justify-center rounded-md transition-colors ${
                  viewMode === "grid" ? "bg-background text-text shadow-2xs" : "text-muted hover:text-text"
                }`}
              >
                <LayoutGrid size={13} />
              </button>
            </div>

            <button
              type="button"
              onClick={openNewDraft}
              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-text px-3 text-xs font-medium text-background transition-opacity hover:opacity-90"
            >
              <Plus size={13} />
              <span>新建组件</span>
            </button>
          </div>

          {/* Category Filter Strip */}
          <div className="flex flex-wrap items-center gap-1">
            {CATEGORY_TABS.map((cat) => {
              const active = category === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategory(cat.id)}
                  className={`h-6.5 cursor-pointer rounded-md px-2.5 text-2xs transition-colors ${
                    active
                      ? "bg-surface font-medium text-text"
                      : "text-muted hover:bg-surface/50 hover:text-text"
                  }`}
                >
                  {cat.label}
                </button>
              );
            })}
          </div>

          {filtered.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border py-10 text-center text-xs text-muted">
              暂无匹配组件，可点击右上角「新建组件」或切到「AI / MCP 接入」由 AI 自动生成。
            </div>
          ) : viewMode === "list" ? (
            /* Minimalist List View */
            <div className="divide-y divide-border-variant/60 rounded-xl border border-border-variant bg-surface/20">
              {filtered.map((item) => (
                <div
                  key={item.key}
                  data-warehouse-component-id={item.id}
                  className="flex items-center justify-between gap-3 px-3 py-2.5 transition-colors hover:bg-surface/45"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border-variant bg-background text-subtext">
                      {renderMonochromeIcon(item.id)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-xs font-medium text-text">{item.name}</span>
                        <code className="shrink-0 font-mono text-2xs text-muted">
                          /{item.slashCommand}
                        </code>
                        <span className="hidden shrink-0 rounded border border-border-variant/80 px-1.5 py-0.2 font-mono text-2xs text-muted sm:inline">
                          {item.badge}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-2xs text-subtext">{item.description}</p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void handleCopyLink(item)}
                      aria-label={`复制组件链接：${item.name}`}
                      title="复制组件链接，粘贴进笔记或发给 Agent"
                      className="flex h-6.5 w-6.5 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-surface hover:text-text"
                    >
                      {copiedKey === `link:${item.key}` ? <Check size={12.5} /> : <Link2 size={12.5} />}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOpenSource(item)}
                      title="查看组件详细规格、性能策略与默认参数"
                      className="inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-md border border-border-variant bg-background px-2 text-2xs text-subtext hover:border-border hover:text-text"
                    >
                      <SlidersHorizontal size={11} />
                      <span>详情</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleInsertItem(item)}
                      className="inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-md bg-text px-2.5 text-2xs font-medium text-background transition-opacity hover:opacity-90"
                    >
                      <Plus size={11.5} />
                      <span>插入</span>
                    </button>
                    {item.kind === "widget" && (
                      <ConfirmDeleteButton
                        onDelete={() => void handleDelete(item.id)}
                        ariaLabel={`删除组件 ${item.id}`}
                        title="删除此组件"
                        iconSize={12}
                        buttonClassName="flex h-6.5 w-6.5 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-surface hover:text-accent-red"
                      />
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            /* Minimalist Card Grid View */
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {filtered.map((item) => (
                <div
                  key={item.key}
                  data-warehouse-component-id={item.id}
                  className="flex flex-col justify-between gap-2.5 rounded-xl border border-border-variant bg-surface/20 p-3 transition-colors hover:border-border"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border-variant bg-background text-subtext">
                          {renderMonochromeIcon(item.id)}
                        </span>
                        <div className="min-w-0">
                          <div className="truncate text-xs font-medium text-text">{item.name}</div>
                          <div className="flex items-center gap-1.5 text-2xs text-muted">
                            <code className="font-mono">/{item.slashCommand}</code>
                            <span>·</span>
                            <span className="truncate font-mono">{item.id}</span>
                          </div>
                        </div>
                      </div>
                      <span className="shrink-0 rounded border border-border-variant/80 px-1.5 py-0.5 font-mono text-2xs text-muted">
                        {item.badge}
                      </span>
                    </div>
                    <p className="mt-2 line-clamp-2 text-2xs leading-relaxed text-subtext">
                      {item.description}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-1.5 border-t border-border-variant/50 pt-2">
                    <button
                      type="button"
                      onClick={() => handleInsertItem(item)}
                      className="inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-md bg-text px-2.5 text-2xs font-medium text-background transition-opacity hover:opacity-90"
                    >
                      <Plus size={11.5} />
                      <span>插入到笔记</span>
                    </button>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => void handleCopyLink(item)}
                        aria-label={`复制组件链接：${item.name}`}
                        title="复制组件链接，粘贴进笔记或发给 Agent"
                        className="flex h-6.5 w-6.5 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-surface hover:text-text"
                      >
                        {copiedKey === `link:${item.key}` ? <Check size={12.5} /> : <Link2 size={12.5} />}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenSource(item)}
                        title="查看组件详细规格、性能策略与默认参数"
                        className="inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-md border border-border-variant bg-background px-2 text-2xs text-subtext hover:border-border hover:text-text"
                      >
                        <SlidersHorizontal size={11} />
                        <span>详情</span>
                      </button>
                      {item.kind === "widget" && (
                        <ConfirmDeleteButton
                          onDelete={() => void handleDelete(item.id)}
                          ariaLabel={`删除组件 ${item.id}`}
                          title="删除此组件"
                          iconSize={12}
                          buttonClassName="flex h-6.5 w-6.5 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-surface hover:text-accent-red"
                        />
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Inspect Built-in Native Component: Unified Live Preview + Latency/Memory Bench + Detailed Specs + Default Params */}
      {tab === "warehouse" && inspectingNative && (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-medium text-text">
              <SlidersHorizontal size={14} className="text-subtext" />
              <span>
                {inspectingNative.def.name} ·{" "}
                <code className="font-mono text-2xs text-muted">
                  /{inspectingNative.def.slashCommand}
                </code>
              </span>
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() =>
                  void copyToClipboard(
                    buildComponentLink("native", inspectingNative.def.id),
                    `已复制「${inspectingNative.def.name}」组件链接`,
                  )
                }
                className="inline-flex cursor-pointer items-center gap-1 rounded border border-border-variant bg-background px-2 py-1 text-2xs text-subtext hover:border-border hover:text-text"
              >
                <Link2 size={11} />
                复制链接
              </button>
              <button
                type="button"
                onClick={() => setInspectingNative(null)}
                className="cursor-pointer rounded px-2 py-1 text-xs text-subtext hover:bg-surface hover:text-text"
              >
                返回组件库
              </button>
            </div>
          </div>

          {/* 1. Live Visual Preview */}
          <div className="rounded-xl border border-border-variant bg-surface/20 p-2.5">
            <div className="mb-1.5 flex items-center gap-1 text-2xs font-medium text-muted">
              <Eye size={11} />
              <span>实时组件预览</span>
            </div>
            <NativeComponentPreview
              componentId={inspectingNative.def.id}
              propsText={inspectingNative.propsText}
            />
          </div>

          {inspectingNative.def.id === "chat-embed" && (
            <div className="flex flex-wrap items-end gap-3 rounded-lg border border-border p-3 text-xs">
              <label className="flex flex-col gap-1 text-subtext">
                {m.notes_chat_input_density()}
                <select
                  aria-label={m.notes_chat_input_density()}
                  className="rounded-md border border-border bg-background px-2 py-1 text-text"
                  value={chatAppearance?.composerDensity ?? "standard"}
                  disabled={!chatAppearance}
                  onChange={(event) => updateChatAppearance({
                    composerDensity: resolveChatAppearance({ composerDensity: event.target.value }).composerDensity,
                  })}
                >
                  <option value="standard">{m.notes_chat_density_standard()}</option>
                  <option value="compact">{m.notes_chat_density_compact()}</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-subtext">
                {m.settings_theme_heading()}
                <select
                  aria-label={m.settings_theme_heading()}
                  className="rounded-md border border-border bg-background px-2 py-1 text-text"
                  value={chatAppearance?.chatTheme ?? "inherit"}
                  disabled={!chatAppearance}
                  onChange={(event) => updateChatAppearance({
                    chatTheme: resolveChatAppearance({ chatTheme: event.target.value }).chatTheme,
                  })}
                >
                  <option value="inherit">{m.notes_chat_theme_inherit()}</option>
                  <option value="paper">{m.settings_theme_light()}</option>
                  <option value="warm">{m.notes_chat_theme_warm()}</option>
                  <option value="dark">{m.settings_theme_dark()}</option>
                </select>
              </label>
              <Button
                size="small"
                disabled={!chatAppearance}
                onClick={() => {
                  if (!chatAppearance) return;
                  try {
                    saveChatAppearance(chatAppearance);
                    setEditorErr(null);
                    showAlert(m.settings_saved(), "success");
                  } catch (error) {
                    showAlert(error instanceof Error ? error.message : String(error), "error");
                  }
                }}
              >
                {m.notes_chat_save_appearance()}
              </Button>
            </div>
          )}

          {/* 2. Per-Component Real-Time Latency & Memory Bench */}
          {activeNativeBench && (
            <InlineComponentBenchCard
              bench={activeNativeBench}
              onRerun={() => setSingleBenchTick((t) => t + 1)}
            />
          )}

          {/* 3. Detailed Specs + Editable Default Params */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-5">
            <div className="flex flex-col gap-2.5 rounded-xl border border-border-variant bg-surface/20 p-3 sm:col-span-3">
              <div>
                <div className="text-2xs font-medium text-muted">架构实现</div>
                <div className="mt-0.5 text-xs leading-relaxed text-text">
                  {inspectingNative.def.specs.architecture}
                </div>
              </div>
              <div>
                <div className="text-2xs font-medium text-muted">性能与按需加载策略</div>
                <div className="mt-0.5 text-xs leading-relaxed text-subtext">
                  {inspectingNative.def.specs.perfStrategy}
                </div>
              </div>
              <div>
                <div className="text-2xs font-medium text-muted">核心能力</div>
                <div className="mt-1 flex flex-col gap-1">
                  {inspectingNative.def.specs.capabilities.map((cap, idx) => (
                    <div key={idx} className="text-xs leading-relaxed text-text/90">
                      · {cap}
                    </div>
                  ))}
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-variant/60 pt-2 text-2xs text-muted">
                <span>{inspectingNative.def.specs.shortcuts}</span>
                <code className="font-mono">{inspectingNative.def.sourceFile}</code>
              </div>
            </div>

            <label className="flex flex-col gap-1 text-2xs text-subtext sm:col-span-2">
              <span>默认参数 JSON（实时联动上方预览）</span>
              <textarea
                rows={10}
                spellCheck={false}
                value={inspectingNative.propsText}
                onChange={(e) =>
                  setInspectingNative({ ...inspectingNative, propsText: e.target.value })
                }
                className="w-full flex-1 resize-y rounded-xl border border-border-variant bg-background p-2.5 font-mono text-2xs leading-relaxed text-text"
              />
            </label>
          </div>

          {editorErr && <div className="text-xs text-accent-red">{editorErr}</div>}

          <div className="flex items-center justify-end gap-2">
            <Button size="small" variant="ghost" onClick={() => setInspectingNative(null)}>
              返回
            </Button>
            <button
              type="button"
              onClick={() => {
                try {
                  const parsed = parseNativeProps(inspectingNative.propsText);
                  const blockProps = inspectingNative.def.id === "chat-embed"
                    ? { ...parsed, ...resolveChatAppearance(parsed) }
                    : parsed;
                  onInsertBuiltinBlock?.(inspectingNative.def.blockType, blockProps);
                  onClose();
                } catch (err) {
                  setEditorErr(
                    `默认数据 JSON 语法错误：${err instanceof Error ? err.message : String(err)}`,
                  );
                }
              }}
              className="inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-lg bg-text px-3 text-xs font-medium text-background transition-opacity hover:opacity-90"
            >
              <Plus size={13} />
              <span>以当前默认数据插入</span>
            </button>
          </div>
        </div>
      )}

      {/* Create / Edit Widget View with Live Sandboxed Preview */}
      {tab === "warehouse" && editing && (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-text">
              <Pencil size={13} className="text-subtext" />
              <span>{editing.isNew ? "新建笔记组件" : `编辑组件：${editing.id}`}</span>
            </span>
            <div className="flex items-center gap-1">
              {!editing.isNew && editing.id.trim() && (
                <button
                  type="button"
                  onClick={() =>
                    void copyToClipboard(
                      buildComponentLink("widget", editing.id.trim()),
                      `已复制「${editing.name.trim() || editing.id.trim()}」组件链接`,
                    )
                  }
                  className="inline-flex cursor-pointer items-center gap-1 rounded border border-border-variant bg-background px-2 py-1 text-2xs text-subtext hover:border-border hover:text-text"
                >
                  <Link2 size={11} />
                  复制链接
                </button>
              )}
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="cursor-pointer rounded px-2 py-1 text-xs text-subtext hover:bg-surface hover:text-text"
              >
                返回列表
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <label className="flex flex-col gap-1 text-2xs text-subtext">
              <span>组件 ID</span>
              <input
                spellCheck={false}
                value={editing.id}
                disabled={!editing.isNew}
                onChange={(e) => setEditing({ ...editing, id: e.target.value })}
                className="h-7.5 rounded-md border border-border-variant bg-background px-2 font-mono text-xs text-text disabled:opacity-60"
              />
            </label>
            <label className="flex flex-col gap-1 text-2xs text-subtext">
              <span>名称</span>
              <input
                spellCheck={false}
                value={editing.name}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                className="h-7.5 rounded-md border border-border-variant bg-background px-2 text-xs text-text"
              />
            </label>
            <label className="flex flex-col gap-1 text-2xs text-subtext">
              <span>斜杠指令 (/)</span>
              <input
                spellCheck={false}
                value={editing.slashCommand}
                onChange={(e) => setEditing({ ...editing, slashCommand: e.target.value })}
                className="h-7.5 rounded-md border border-border-variant bg-background px-2 font-mono text-xs text-text"
              />
            </label>
            <label className="flex flex-col gap-1 text-2xs text-subtext">
              <span>简介</span>
              <input
                spellCheck={false}
                value={editing.description}
                onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                className="h-7.5 rounded-md border border-border-variant bg-background px-2 text-xs text-text"
              />
            </label>
          </div>

          {previewEntry && (
            <div className="rounded-xl border border-border-variant bg-surface/25 p-2.5">
              <div className="mb-1.5 flex items-center gap-1 text-2xs font-medium text-muted">
                <Eye size={11} />
                <span>实时沙盒预览</span>
              </div>
              <SandboxedWidgetFrame
                entry={previewEntry}
                propsObj={previewProps}
                editable={false}
                minHeight={72}
              />
            </div>
          )}

          {activeWidgetBench && (
            <InlineComponentBenchCard
              bench={activeWidgetBench}
              onRerun={() => setSingleBenchTick((t) => t + 1)}
            />
          )}

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <label className="flex flex-col gap-1 text-2xs text-subtext">
              <span>默认数据 (defaultProps JSON)</span>
              <textarea
                rows={10}
                spellCheck={false}
                value={editing.defaultPropsText}
                onChange={(e) => setEditing({ ...editing, defaultPropsText: e.target.value })}
                className="w-full resize-y rounded-md border border-border-variant bg-background p-2 font-mono text-2xs leading-relaxed text-text"
              />
            </label>
            <label className="flex flex-col gap-1 text-2xs text-subtext sm:col-span-2">
              <span>组件源码 (widget.html — 支持 HTML / CSS / JS 与 window.orxWidget)</span>
              <textarea
                rows={10}
                spellCheck={false}
                value={editing.code}
                onChange={(e) => setEditing({ ...editing, code: e.target.value })}
                className="w-full resize-y rounded-md border border-border-variant bg-background p-2 font-mono text-2xs leading-relaxed text-text"
              />
            </label>
          </div>

          {editorErr && <div className="text-xs text-accent-red">{editorErr}</div>}

          <div className="flex items-center justify-end gap-2">
            <Button size="small" variant="ghost" onClick={() => setEditing(null)}>
              取消
            </Button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveDraft()}
              className="inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-lg bg-text px-3 text-xs font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              <Check size={13} />
              <span>{saving ? "保存中..." : "保存到组件仓库"}</span>
            </button>
          </div>
        </div>
      )}

      {/* Live Component Performance & Memory Bench Tab */}
      {tab === "bench" && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-variant bg-surface/25 px-3.5 py-2.5">
            <div>
              <div className="text-xs font-medium text-text">
                实时耗时与内存占用基准 · Notes Latency & Memory Bench
              </div>
              <div className="mt-0.5 text-2xs text-subtext">
                双维度实时观测：各核心模块操作耗时（ms）+ JS 堆内存 / 活跃 iframe / DOM / 缓存体积占用
              </div>
            </div>
            <button
              type="button"
              disabled={benchRunning}
              onClick={runLiveBench}
              className="inline-flex h-7.5 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-text px-3 text-xs font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              <Play size={11.5} />
              <span>{benchRunning ? "测速中…" : "重新采样"}</span>
            </button>
          </div>

          {benchReport && (
            <>
              {/* Dimension 1: Live Memory Footprint Cards */}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="rounded-xl border border-border-variant bg-surface/15 px-3 py-2">
                  <div className="text-2xs text-muted">JS 堆内存 (Heap)</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-text">
                    {benchReport.memory.jsHeapUsedMb !== null
                      ? `${benchReport.memory.jsHeapUsedMb} MB`
                      : "受浏览器隐私保护"}
                  </div>
                  <div className="text-2xs text-muted">
                    {benchReport.memory.jsHeapTotalMb !== null
                      ? `已分配 ${benchReport.memory.jsHeapTotalMb} MB`
                      : "仅 Chromium 暴露"}
                  </div>
                </div>
                <div className="rounded-xl border border-border-variant bg-surface/15 px-3 py-2">
                  <div className="text-2xs text-muted">活跃沙箱 iframe</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-text">
                    {benchReport.memory.activeIframes} 个
                  </div>
                  <div className="text-2xs text-muted">
                    估算渲染进程 ~{benchReport.memory.activeIframes * 5} MB
                  </div>
                </div>
                <div className="rounded-xl border border-border-variant bg-surface/15 px-3 py-2">
                  <div className="text-2xs text-muted">笔记 DOM 节点</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-text">
                    {benchReport.memory.notesDomNodes.toLocaleString()}
                  </div>
                  <div className="text-2xs text-muted">
                    组件库驻留 {benchReport.memory.widgetsCodeKb} KB
                  </div>
                </div>
                <div className="rounded-xl border border-border-variant bg-surface/15 px-3 py-2">
                  <div className="text-2xs text-muted">本地缓存体积</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-text">
                    {benchReport.memory.localStorageKb} KB
                  </div>
                  <div className="text-2xs text-muted">localStorage (notes*)</div>
                </div>
              </div>

              {/* Dimension 2: Latency + Working-Set Memory per Benchmark */}
              <div className="divide-y divide-border-variant/60 rounded-xl border border-border-variant bg-surface/15">
                <div className="flex items-center justify-between px-3.5 py-1.5 text-2xs font-medium text-muted">
                  <span>测速项</span>
                  <div className="flex items-center gap-3 font-mono">
                    <span className="w-20 text-end">耗时</span>
                    <span className="w-20 text-end">内存/负载</span>
                    <span className="w-12 text-end">评级</span>
                  </div>
                </div>
                {benchReport.results.map((row) => (
                  <div
                    key={row.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-text">{row.label}</div>
                      <div className="text-2xs text-muted">{row.detail}</div>
                    </div>
                    <div className="flex shrink-0 items-center gap-3 font-mono text-2xs tabular-nums">
                      <span className="w-20 text-end text-text">{row.avgMs.toFixed(4)} ms</span>
                      <span className="w-20 text-end text-subtext">{row.memKb.toFixed(1)} KB</span>
                      <span
                        className={`w-12 rounded py-0.5 text-center text-2xs ${
                          row.grade === "fast"
                            ? "bg-accent-green-subtle text-accent-green"
                            : row.grade === "smooth"
                              ? "bg-accent-blue-subtle text-accent-blue"
                              : "bg-accent-amber-subtle text-accent-amber"
                        }`}
                      >
                        {row.grade === "fast" ? "极快" : row.grade === "smooth" ? "流畅" : "需关注"}
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              {/* Bounded Memory Caches Audit */}
              <div className="rounded-xl border border-border-variant bg-surface/15 p-3">
                <div className="mb-2 text-2xs font-medium text-subtext">
                  内存上限与防泄漏保护策略
                </div>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {benchReport.memory.cacheCaps.map((cap) => (
                    <div
                      key={cap.name}
                      className="flex items-center justify-between gap-2 rounded-lg border border-border-variant/60 bg-background/60 px-2.5 py-1.5 text-2xs"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium text-text">{cap.name}</div>
                        <div className="truncate text-2xs text-muted">{cap.policy}</div>
                      </div>
                      <span className="shrink-0 rounded border border-border-variant px-1.5 py-0.5 font-mono text-2xs text-subtext">
                        {cap.cap}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}

          <div className="rounded-xl border border-border-variant bg-surface/15 p-3">
            <div className="mb-2 text-2xs font-medium text-subtext">
              重型组件按需拆包与隔离清单（首屏零阻塞）
            </div>
            <div className="flex flex-col gap-1.5">
              {NOTES_LAZY_AUDIT.map((item) => (
                <div
                  key={item.name}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-variant/60 bg-background/60 px-2.5 py-1.5 text-2xs"
                >
                  <div className="min-w-0 flex-1">
                    <span className="font-mono font-medium text-text">{item.name}</span>
                    <span className="mx-1.5 text-muted">→</span>
                    <code className="font-mono text-subtext">{item.chunkTarget}</code>
                    <div className="mt-0.5 text-2xs text-muted">{item.detail}</div>
                  </div>
                  <span className="shrink-0 rounded border border-border-variant px-1.5 py-0.5 text-2xs text-subtext">
                    {item.strategy}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* AI / MCP Integration Tab */}
      {tab === "mcp" && (
        <div className="flex flex-col gap-3 text-xs">
          <div className="rounded-xl border border-border-variant bg-surface/30 p-3.5">
            <div className="flex items-center gap-1.5 font-medium text-text">
              <Sparkles size={14} className="text-subtext" />
              <span>让 AI 代理直接开发并热重载笔记组件</span>
            </div>
            <p className="mt-1 leading-relaxed text-subtext">
              接入下方本地 stdio MCP Server 后，AI 可直接读写本机组件仓库并实时热更新至斜杠菜单（
              <code className="font-mono text-text">/</code>）。
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-2xs text-muted">
              <span>本地仓库目录：</span>
              <code className="rounded bg-background px-1.5 py-0.5 font-mono text-text">
                {componentsDir}
              </code>
            </div>
          </div>

          <div className="rounded-xl border border-border-variant bg-surface/20 p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="flex items-center gap-1.5 font-medium text-text">
                <Terminal size={13} className="text-subtext" />
                <span>MCP 配置 JSON</span>
              </span>
              <button
                type="button"
                onClick={() => void handleCopy("mcp-config", mcpConfigJson)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-2xs font-medium text-text hover:bg-surface"
              >
                {copiedKey === "mcp-config" ? <Check size={12} /> : <Copy size={12} />}
                <span>{copiedKey === "mcp-config" ? "已复制" : "复制"}</span>
              </button>
            </div>
            <pre className="overflow-x-auto rounded-lg border border-border-variant bg-background p-2.5 font-mono text-2xs leading-relaxed text-text">
              {mcpConfigJson}
            </pre>
          </div>

          <div className="rounded-xl border border-border-variant bg-surface/20 p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-medium text-text">示例提示词</span>
              <button
                type="button"
                onClick={() => void handleCopy("prompt", exampleAiPrompt)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-2xs text-subtext hover:text-text"
              >
                {copiedKey === "prompt" ? <Check size={12} /> : <Copy size={12} />}
                <span>{copiedKey === "prompt" ? "已复制" : "复制"}</span>
              </button>
            </div>
            <p className="rounded-lg border border-border-variant bg-background p-2.5 leading-relaxed text-subtext">
              {exampleAiPrompt}
            </p>
          </div>

          <div className="rounded-xl border border-border-variant bg-surface/20 p-3">
            <div className="mb-2 font-medium text-text">MCP 工具清单 ({MCP_TOOLS_SUMMARY.length})</div>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {MCP_TOOLS_SUMMARY.map((t) => (
                <div
                  key={t.name}
                  className="flex flex-col rounded-lg border border-border-variant/70 bg-background/70 px-2.5 py-1.5"
                >
                  <code className="font-mono text-2xs font-medium text-text">{t.name}</code>
                  <span className="text-2xs text-subtext">{t.desc}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </NotesModal>
  );
}
