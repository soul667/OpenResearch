import { loadChatAppearance, resolveChatAppearance } from "./chatAppearance";

export interface NoteComponentPropField {
  type: "string" | "number" | "boolean" | "json";
  label: string;
  description?: string;
}

export interface NoteComponentManifest {
  id: string;
  name: string;
  icon: string;
  description: string;
  slashCommand?: string;
  version: string;
  author?: string;
  defaultHeight?: number;
  propsSchema?: Record<string, NoteComponentPropField>;
  defaultProps: Record<string, unknown>;
  updatedAt: number;
}

export interface NoteComponentEntry {
  manifest: NoteComponentManifest;
  code: string;
}

export const COMPONENT_ID_RE = /^[a-z0-9][a-z0-9_-]{1,48}$/;

export function isValidComponentId(id: string): boolean {
  return COMPONENT_ID_RE.test(id);
}

export interface CoreNativeComponentMeta {
  id: "chat-embed" | "paper-reader";
  blockType: "chatEmbed" | "paperCard";
  name: string;
  icon: string;
  slashCommand: string;
  badge: string;
  description: string;
  keywords: readonly string[];
  defaultBlockProps: Record<string, string | number | boolean>;
}

/**
 * First-party built-in interactive capabilities shipped with every OpenResearch Notes workspace.
 * Surfaced at the top of the Component Warehouse, inline `/widget` picker, and MCP `list_components`.
 */
export const CORE_NATIVE_COMPONENTS: readonly CoreNativeComponentMeta[] = [
  {
    id: "chat-embed",
    blockType: "chatEmbed",
    name: "嵌入对话 · 思维导图",
    icon: "💬",
    slashCommand: "chat",
    badge: "默认组件",
    description:
      "将 OpenResearch 对话活页嵌入笔记，支持 2D 思维导图多级分叉、划线批注提问、悬浮助手与结论一键摘录",
    keywords: ["chat", "chatembed", "orx", "对话", "会话", "思维导图", "分叉", "默认"],
    defaultBlockProps: {
      sessionId: "",
      projectId: "",
      title: "",
      customTitle: "",
      collapsed: false,
      sideMapOpen: false,
      widthPx: 0,
      heightPx: 420,
      heightMode: "normal",
      ...resolveChatAppearance(),
    },
  },
  {
    id: "paper-reader",
    blockType: "paperCard",
    name: "文献阅读与精读卡",
    icon: "📚",
    slashCommand: "paper",
    badge: "默认组件",
    description:
      "绑定 arXiv / alphaXiv 论文，集成官方 AI 精读注释、个人 Markdown/KaTeX 批注沉淀与本地 OpenResearch 追问",
    keywords: ["paper", "papercard", "arxiv", "alphaxiv", "文献", "论文", "精读", "阅读", "默认"],
    defaultBlockProps: {
      paperId: "",
      title: "",
      authors: "",
      url: "",
      collapsed: false,
      activeTab: "digest",
      userNote: "",
      aiOverviewCache: "",
      aiOverviewSource: "",
      chatSessionId: "",
      chatProjectId: "",
      widthPx: 0,
      heightPx: 0,
    },
  },
];

/**
 * Display names for every built-in card the Component Warehouse exposes under
 * `native/<id>`. Kept in sync with `BUILTIN_NATIVE_COMPONENTS` in ComponentLibraryModal
 * without importing that lazily loaded modal into the editor.
 */
export const NATIVE_COMPONENT_TITLES: Readonly<Record<string, string>> = {
  "chat-embed": "嵌入对话 · 思维导图",
  "paper-card": "文献阅读与精读卡",
  "web-clip": "网页 · 小红书 · 传输助手卡",
  "math-block": "LaTeX 块级公式",
  "media-asset": "图片 / 视频科研素材",
};

export function buildCoreNativeBlock(
  componentId: string,
  overrideProps?: Record<string, unknown>,
): { type: "chatEmbed" | "paperCard"; props: Record<string, string | number | boolean> } | null {
  const normalized =
    componentId === "chatEmbed"
      ? "chat-embed"
      : componentId === "paperCard"
        ? "paper-reader"
        : componentId;
  const spec = CORE_NATIVE_COMPONENTS.find((c) => c.id === normalized);
  if (!spec) return null;
  const merged: Record<string, string | number | boolean> = { ...spec.defaultBlockProps };
  if (overrideProps && typeof overrideProps === "object" && !Array.isArray(overrideProps)) {
    for (const [key, val] of Object.entries(overrideProps)) {
      if (
        key in merged &&
        (typeof val === "string" || typeof val === "number" || typeof val === "boolean")
      ) {
        merged[key] = val;
      }
    }
  }
  if (spec.blockType === "chatEmbed") {
    Object.assign(merged, resolveChatAppearance({ ...loadChatAppearance(), ...overrideProps }));
  }
  return { type: spec.blockType, props: merged };
}

/** Built-in starter research widgets automatically seeded into the component repository on first launch. */
export const STARTER_COMPONENTS: readonly NoteComponentEntry[] = [
  {
    manifest: {
      id: "metric-bar",
      name: "实验指标对比卡",
      icon: "📊",
      description: "交互式柱状对比卡（支持目标红线、相对基线增益、行内点击改数值）",
      slashCommand: "metric",
      version: "1.0.0",
      author: "builtin",
      defaultHeight: 220,
      defaultProps: {
        title: "RL 策略通过率对比 (%)",
        unit: "%",
        target: 78.1,
        targetLabel: "目标线 78.1%",
        items: [
          { label: "Baseline", value: 47.7, color: "#64748b" },
          { label: "Stage 1 PPO", value: 60.2, color: "#3b82f6" },
          { label: "Super-Expert", value: 79.7, color: "#10b981" },
        ],
      },
      updatedAt: 1733400000000,
    },
    code: `<style>
  .card { border: 1px solid var(--border); border-radius: 10px; background: var(--surface); padding: 14px 16px; }
  .head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 12px; }
  .title { font-size: 13px; font-weight: 600; color: var(--text); }
  .gain { font-size: 11px; font-family: ui-monospace, monospace; color: #10b981; background: rgba(16,185,129,.12); padding: 2px 7px; border-radius: 999px; }
  .rows { display: flex; flex-direction: column; gap: 9px; position: relative; }
  .row { display: grid; grid-template-columns: 108px 1fr 56px; align-items: center; gap: 10px; font-size: 12px; }
  .label { color: var(--subtext); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .track { position: relative; height: 22px; background: var(--bg); border: 1px solid var(--border); border-radius: 6px; overflow: hidden; }
  .bar { height: 100%; border-radius: 5px; transition: width .25s ease; }
  .target { position: absolute; top: 0; bottom: 0; border-left: 1.5px dashed #ef4444; pointer-events: none; }
  .val { font-family: ui-monospace, monospace; text-align: right; color: var(--text); font-weight: 600; cursor: pointer; border-radius: 4px; padding: 1px 4px; }
  .val:hover { background: var(--panel); }
  .foot { display: flex; align-items: center; justify-content: space-between; margin-top: 10px; font-size: 11px; color: var(--muted); }
  .btn { font-size: 11px; color: var(--subtext); border: 1px solid var(--border); background: var(--bg); border-radius: 5px; padding: 2px 8px; cursor: pointer; }
  .btn:hover { color: var(--text); }
</style>
<div class="card" id="app"></div>
<script>
  const app = document.getElementById("app");
  function render(p) {
    const items = Array.isArray(p.items) ? p.items : [];
    const unit = p.unit ?? "%";
    const maxVal = Math.max(100, p.target || 0, ...items.map(i => Number(i.value) || 0));
    const base = items[0] ? Number(items[0].value) || 0 : 0;
    const best = items.length ? Math.max(...items.map(i => Number(i.value) || 0)) : 0;
    const delta = best - base;
    const targetPct = p.target != null ? Math.min(100, Math.max(0, (Number(p.target) / maxVal) * 100)) : null;

    app.innerHTML = \`
      <div class="head">
        <span class="title">\${p.title || "实验指标对比"}</span>
        \${items.length >= 2 ? \`<span class="gain">\${delta >= 0 ? "+" : ""}\${delta.toFixed(1)}\${unit === "%" ? "pp" : unit}</span>\` : ""}
      </div>
      <div class="rows">
        \${items.map((item, idx) => {
          const pct = Math.min(100, Math.max(0, ((Number(item.value) || 0) / maxVal) * 100));
          return \`<div class="row">
            <span class="label" title="\${item.label}">\${item.label}</span>
            <div class="track">
              <div class="bar" style="width:\${pct}%;background:\${item.color || '#3b82f6'}"></div>
              \${targetPct !== null ? \`<div class="target" style="left:\${targetPct}%"></div>\` : ""}
            </div>
            <span class="val" data-idx="\${idx}" title="点击修改数值">\${item.value}\${unit}</span>
          </div>\`;
        }).join("")}
      </div>
      <div class="foot">
        <span>\${p.targetLabel ? "┄ " + p.targetLabel : "点击右侧数值可直接更新"}</span>
        \${window.orxWidget.editable ? '<button class="btn" id="add">+ 添加对照</button>' : ""}
      </div>\`;

    if (window.orxWidget.editable) {
      app.querySelectorAll(".val").forEach((el) => {
        el.onclick = () => {
          const idx = Number(el.dataset.idx);
          const next = prompt("输入新数值:", String(items[idx].value));
          if (next === null || isNaN(Number(next))) return;
          const copy = items.map((x, i) => i === idx ? { ...x, value: Number(next) } : x);
          window.orxWidget.setProps({ items: copy });
        };
      });
      const addBtn = document.getElementById("add");
      if (addBtn) addBtn.onclick = () => {
        const label = prompt("对照组名称:", "Exp " + (items.length + 1));
        if (!label) return;
        const val = Number(prompt("指标数值:", "70") || "0");
        window.orxWidget.setProps({ items: [...items, { label, value: isNaN(val) ? 0 : val, color: "#8b5cf6" }] });
      };
    }
  }
  render(window.orxWidget.props);
  window.orxWidget.onProps(render);
</script>`,
  },
  {
    manifest: {
      id: "paper-matrix",
      name: "方法/消融对比矩阵",
      icon: "🧪",
      description: "自动高亮每列最优指标、点击表头排序、支持一键新增消融实验行",
      slashCommand: "matrix",
      version: "1.0.0",
      author: "builtin",
      defaultHeight: 210,
      defaultProps: {
        title: "消融实验对比矩阵",
        columns: ["方法", "Success (%)", "FPS", "显存 (GB)"],
        higherIsBetter: [false, true, true, false],
        rows: [
          ["Baseline", 62.5, 48, 14.2],
          ["+ Flow Matching", 74.1, 61, 11.8],
          ["+ TOPP-RA Gate", 81.4, 59, 12.1],
        ],
      },
      updatedAt: 1733400000000,
    },
    code: `<style>
  .wrap { border: 1px solid var(--border); border-radius: 10px; background: var(--surface); overflow: hidden; }
  .bar { display: flex; align-items: center; justify-content: space-between; padding: 10px 14px; border-bottom: 1px solid var(--border); }
  .title { font-size: 13px; font-weight: 600; color: var(--text); }
  .btn { font-size: 11px; color: var(--subtext); border: 1px solid var(--border); background: var(--bg); border-radius: 5px; padding: 2px 8px; cursor: pointer; }
  .btn:hover { color: var(--text); }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td { padding: 7px 12px; text-align: left; border-bottom: 1px solid var(--border); }
  tr:last-child td { border-bottom: 0; }
  th { font-size: 11px; color: var(--muted); font-weight: 500; cursor: pointer; user-select: none; background: var(--bg); }
  th:hover { color: var(--text); }
  td { color: var(--subtext); font-variant-numeric: tabular-nums; }
  td:first-child { color: var(--text); font-weight: 500; }
  .best { color: #10b981; font-weight: 700; }
</style>
<div class="wrap" id="app"></div>
<script>
  const app = document.getElementById("app");
  let sortCol = -1, sortAsc = false;
  function render(p) {
    const cols = Array.isArray(p.columns) ? p.columns : [];
    const hib = Array.isArray(p.higherIsBetter) ? p.higherIsBetter : [];
    const rawRows = Array.isArray(p.rows) ? p.rows : [];
    const rows = [...rawRows];
    if (sortCol >= 0) {
      rows.sort((a, b) => {
        const va = Number(a[sortCol]), vb = Number(b[sortCol]);
        if (!isNaN(va) && !isNaN(vb)) return sortAsc ? va - vb : vb - va;
        return String(a[sortCol] ?? "").localeCompare(String(b[sortCol] ?? "")) * (sortAsc ? 1 : -1);
      });
    }
    const bestByCol = cols.map((_, ci) => {
      if (ci === 0) return null;
      const nums = rawRows.map(r => Number(r[ci])).filter(n => !isNaN(n));
      if (!nums.length) return null;
      return hib[ci] === false ? Math.min(...nums) : Math.max(...nums);
    });
    app.innerHTML = \`
      <div class="bar">
        <span class="title">\${p.title || "对比矩阵"}</span>
        \${window.orxWidget.editable ? '<button class="btn" id="addRow">+ 新增实验行</button>' : ""}
      </div>
      <table>
        <thead><tr>\${cols.map((c, ci) => \`<th data-col="\${ci}">\${c}\${sortCol === ci ? (sortAsc ? " ↑" : " ↓") : ""}</th>\`).join("")}</tr></thead>
        <tbody>
          \${rows.map(r => \`<tr>\${cols.map((_, ci) => {
            const v = r[ci] ?? "";
            const isBest = bestByCol[ci] !== null && Number(v) === bestByCol[ci];
            return \`<td class="\${isBest ? "best" : ""}">\${v}</td>\`;
          }).join("")}</tr>\`).join("")}
        </tbody>
      </table>\`;
    app.querySelectorAll("th").forEach((th) => {
      th.onclick = () => {
        const ci = Number(th.dataset.col);
        sortAsc = sortCol === ci ? !sortAsc : false;
        sortCol = ci;
        render(p);
      };
    });
    const addBtn = document.getElementById("addRow");
    if (addBtn) addBtn.onclick = () => {
      const name = prompt("实验名称:", "Variant " + (rawRows.length + 1));
      if (!name) return;
      const newRow = [name, ...cols.slice(1).map((c) => {
        const raw = prompt("输入 " + c + ":", "0") ?? "";
        return isNaN(Number(raw)) || raw === "" ? raw : Number(raw);
      })];
      window.orxWidget.setProps({ rows: [...rawRows, newRow] });
    };
  }
  render(window.orxWidget.props);
  window.orxWidget.onProps(render);
</script>`,
  },
  {
    manifest: {
      id: "bookmark-tabs",
      name: "浏览器收藏夹 · 标签组",
      icon: "🔖",
      description: "Arc / Chrome 风格分色标签组收藏夹（原生支持小红书口令/链接、B站、论文主页、GitHub 灵感归档）",
      slashCommand: "bookmarks",
      version: "1.0.0",
      author: "builtin",
      defaultHeight: 280,
      defaultProps: {
        title: "科研灵感与网页标签组",
        activeGroup: "all",
        viewMode: "grid",
        groups: [
          { id: "xhs", name: "小红书灵感", icon: "📕", color: "#ff2442" },
          { id: "papers", name: "论文 & 主页", icon: "📄", color: "#2563eb" },
          { id: "code", name: "代码 & 文档", icon: "💻", color: "#10b981" },
          { id: "video", name: "演示视频", icon: "🎬", color: "#8b5cf6" },
        ],
        items: [
          {
            id: "bm_1",
            groupId: "xhs",
            platform: "小红书",
            icon: "📕",
            title: "双臂灵巧手叠衣服真机实测 · 零倍速遥操作细节拆解",
            url: "https://www.xiaohongshu.com/explore",
            note: "手腕相机 FOV 与夹爪柔顺控制参数值得借鉴",
            pinned: true,
          },
          {
            id: "bm_2",
            groupId: "xhs",
            platform: "小红书",
            icon: "📕",
            title: "具身智能 Sim2Real 视觉域随机化踩坑总结",
            url: "https://www.xiaohongshu.com/explore",
            note: "高反光桌面深度补全与物理摩擦系数标定经验",
            pinned: false,
          },
          {
            id: "bm_3",
            groupId: "papers",
            platform: "Project",
            icon: "📄",
            title: "Diffusion Policy Project Page (Columbia / TRI)",
            url: "https://diffusion-policy.cs.columbia.edu/",
            note: "Receding-horizon action chunking + 真机评测视频集",
            pinned: true,
          },
          {
            id: "bm_4",
            groupId: "code",
            platform: "GitHub",
            icon: "🐙",
            title: "huggingface/lerobot · 具身策略训练与评测套件",
            url: "https://github.com/huggingface/lerobot",
            note: "统一数据集格式与 ACT / Diffusion 基线实现",
            pinned: false,
          },
          {
            id: "bm_5",
            groupId: "video",
            platform: "Bilibili",
            icon: "📺",
            title: "RSS / CoRL 具身操作高分 Oral 论文串讲合集",
            url: "https://www.bilibili.com/",
            note: "组会汇报参考动图与对比实验排布",
            pinned: false,
          },
        ],
      },
      updatedAt: 1733500000000,
    },
    code: `<style>
  .shell { border: 1px solid var(--border); border-radius: 10px; background: var(--surface); padding: 12px 14px; display: flex; flex-direction: column; gap: 10px; }
  .top { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
  .tabs { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; flex: 1; min-width: 0; }
  .tab { display: inline-flex; align-items: center; gap: 5px; height: 24px; padding: 0 9px; border-radius: 999px; border: 1px solid var(--border); background: var(--bg); color: var(--subtext); font-size: 11.5px; cursor: pointer; transition: all .14s ease; user-select: none; }
  .tab:hover { color: var(--text); border-color: var(--subtext); }
  .tab.active { background: var(--text); color: var(--bg); border-color: var(--text); font-weight: 600; }
  .dot { width: 6px; height: 6px; border-radius: 999px; flex-shrink: 0; }
  .cnt { font-size: 10px; opacity: 0.72; font-family: ui-monospace, monospace; }
  .tools { display: flex; align-items: center; gap: 5px; }
  .inp { height: 24px; border: 1px solid var(--border); border-radius: 6px; background: var(--bg); color: var(--text); padding: 0 8px; font-size: 11.5px; outline: none; width: 128px; }
  .inp:focus { border-color: var(--subtext); }
  .ibtn { height: 24px; padding: 0 8px; border-radius: 6px; border: 1px solid var(--border); background: var(--bg); color: var(--subtext); font-size: 11px; cursor: pointer; }
  .ibtn:hover { color: var(--text); background: var(--panel); }
  .addbar { display: flex; align-items: center; gap: 6px; background: var(--bg); border: 1px solid var(--border); border-radius: 8px; padding: 5px 7px; }
  .addbar input { flex: 1; min-width: 0; border: 0; background: transparent; color: var(--text); font-size: 11.5px; outline: none; }
  .addbar select { border: 1px solid var(--border); background: var(--surface); color: var(--text); border-radius: 5px; font-size: 11px; height: 22px; padding: 0 4px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(215px, 1fr)); gap: 8px; }
  .pills { display: flex; flex-wrap: wrap; gap: 6px; }
  .card { position: relative; display: flex; flex-direction: column; gap: 4px; padding: 9px 11px; border-radius: 8px; border: 1px solid var(--border); background: var(--bg); cursor: pointer; transition: border-color .14s ease, transform .12s ease; }
  .card:hover { border-color: var(--subtext); }
  .chd { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
  .badge { display: inline-flex; align-items: center; gap: 4px; font-size: 10px; padding: 1px 6px; border-radius: 999px; background: var(--surface); color: var(--subtext); border: 1px solid var(--border); }
  .badge.xhs { color: #e11d48; border-color: rgba(225,29,72,.28); background: rgba(225,29,72,.07); }
  .ctitle { font-size: 12px; font-weight: 600; color: var(--text); line-height: 1.38; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .cnote { font-size: 11px; color: var(--subtext); line-height: 1.4; display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical; overflow: hidden; }
  .curl { font-size: 10px; font-family: ui-monospace, monospace; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cact { display: flex; gap: 3px; opacity: 0; transition: opacity .12s ease; }
  .card:hover .cact, .pill:hover .cact { opacity: 1; }
  .mini { border: 0; background: transparent; color: var(--muted); cursor: pointer; font-size: 11px; padding: 1px 4px; border-radius: 4px; }
  .mini:hover { background: var(--panel); color: var(--text); }
  .pill { display: inline-flex; align-items: center; gap: 6px; max-width: 280px; height: 28px; padding: 0 9px; border-radius: 7px; border: 1px solid var(--border); background: var(--bg); cursor: pointer; font-size: 11.5px; color: var(--text); }
  .pill:hover { border-color: var(--subtext); }
  .pill .pt { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
  .empty { text-align: center; padding: 18px 8px; font-size: 11.5px; color: var(--muted); }
</style>
<div class="shell" id="app"></div>
<script>
  const app = document.getElementById("app");
  let searchQ = "";
  let addingOpen = false;

  function detectMeta(raw) {
    const m = /https?:\\/\\/[^\\s"'<>，。！？）】\\]]+/i.exec(raw);
    const url = m ? m[0].replace(/[.,;!?，。！？]+$/, "") : (raw.startsWith("www.") ? "https://" + raw : "");
    if (!url) return null;
    const low = url.toLowerCase();
    const bm = Array.from(raw.matchAll(/【([^】]+)】/g)).map(x => x[1].trim()).filter(t => t && t !== "小红书");
    let title = bm[0] || raw.replace(m ? m[0] : "", "").replace(/复制.*$/, "").replace(/^\\d+\\s+/, "").trim();
    if (!title) {
      try { title = new URL(url).hostname.replace(/^www\\./, ""); } catch { title = url; }
    }
    if (low.includes("xiaohongshu.com") || low.includes("xhslink.com")) return { url, title, platform: "小红书", icon: "📕", groupHint: "xhs" };
    if (low.includes("bilibili.com") || low.includes("b23.tv")) return { url, title, platform: "Bilibili", icon: "📺", groupHint: "video" };
    if (low.includes("github.com")) return { url, title, platform: "GitHub", icon: "🐙", groupHint: "code" };
    if (low.includes("arxiv.org") || low.includes("alphaxiv.org")) return { url, title, platform: "arXiv", icon: "📄", groupHint: "papers" };
    if (low.includes("youtube.com") || low.includes("youtu.be")) return { url, title, platform: "YouTube", icon: "▶️", groupHint: "video" };
    return { url, title, platform: "Web", icon: "🌐", groupHint: "" };
  }

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
  }

  function hostOf(u) {
    try { return new URL(u).hostname.replace(/^www\\./, ""); } catch { return u; }
  }

  function render(p) {
    const groups = Array.isArray(p.groups) ? p.groups : [];
    const items = Array.isArray(p.items) ? p.items : [];
    const activeGroup = p.activeGroup || "all";
    const viewMode = p.viewMode === "pills" ? "pills" : "grid";
    const q = searchQ.trim().toLowerCase();

    const visible = items.filter(it => {
      if (activeGroup !== "all" && it.groupId !== activeGroup) return false;
      if (!q) return true;
      return [it.title, it.note, it.platform, it.url].some(x => String(x || "").toLowerCase().includes(q));
    }).sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));

    app.innerHTML = \`
      <div class="top">
        <div class="tabs">
          <button class="tab \${activeGroup === 'all' ? 'active' : ''}" data-grp="all">
            <span>全部</span><span class="cnt">\${items.length}</span>
          </button>
          \${groups.map(g => {
            const c = items.filter(i => i.groupId === g.id).length;
            return \`<button class="tab \${activeGroup === g.id ? 'active' : ''}" data-grp="\${esc(g.id)}" title="双击可重命名分组">
              <span class="dot" style="background:\${esc(g.color || '#64748b')}"></span>
              <span>\${esc(g.name)}</span>
              <span class="cnt">\${c}</span>
            </button>\`;
          }).join("")}
          \${window.orxWidget.editable ? '<button class="ibtn" id="newGrp" title="新建标签分组">+ 组</button>' : ''}
        </div>
        <div class="tools">
          <input class="inp" id="searchInp" value="\${esc(searchQ)}" placeholder="筛选书签…" />
          <button class="ibtn" id="toggleView" title="切换卡片网格 / 紧凑标签云">\${viewMode === 'grid' ? '紧凑' : '卡片'}</button>
          \${window.orxWidget.editable ? \`<button class="ibtn" id="toggleAdd">\${addingOpen ? '收起' : '+ 收藏'}</button>\` : ''}
        </div>
      </div>
      \${addingOpen && window.orxWidget.editable ? \`
        <div class="addbar">
          <input id="pasteInp" placeholder="直接粘贴小红书分享口令、B站/GitHub/论文链接，回车自动归档…" />
          <select id="grpSel">
            \${groups.map(g => \`<option value="\${esc(g.id)}" \${(activeGroup !== 'all' ? activeGroup : 'xhs') === g.id ? 'selected' : ''}>\${esc(g.icon || '')} \${esc(g.name)}</option>\`).join("")}
          </select>
          <button class="ibtn" id="confirmAdd">添加</button>
        </div>\` : ''}
      \${visible.length === 0 ? '<div class="empty">当前标签组暂无书签 · 点击右上角「+ 收藏」粘贴小红书或网页链接</div>' : (
        viewMode === 'pills'
          ? \`<div class="pills">\${visible.map(it => \`
              <div class="pill" data-open="\${esc(it.url)}" title="\${esc(it.title)}\\n\${esc(it.note || it.url)}">
                <span>\${esc(it.icon || '🔖')}</span>
                <span class="pt">\${esc(it.title)}</span>
                \${window.orxWidget.editable ? \`<span class="cact"><button class="mini" data-del="\${esc(it.id)}" title="移除">×</button></span>\` : ''}
              </div>\`).join("")}</div>\`
          : \`<div class="grid">\${visible.map(it => \`
              <div class="card" data-open="\${esc(it.url)}">
                <div class="chd">
                  <span class="badge \${it.platform === '小红书' ? 'xhs' : ''}">\${esc(it.icon || '🔖')} \${esc(it.platform || hostOf(it.url))}</span>
                  <div class="cact">
                    \${window.orxWidget.editable ? \`
                      <button class="mini" data-pin="\${esc(it.id)}" title="置顶">\${it.pinned ? '★' : '☆'}</button>
                      <button class="mini" data-edit="\${esc(it.id)}" title="编辑标题/备注">✎</button>
                      <button class="mini" data-del="\${esc(it.id)}" title="删除">×</button>
                    \` : ''}
                  </div>
                </div>
                <div class="ctitle">\${esc(it.title)}</div>
                \${it.note ? \`<div class="cnote">\${esc(it.note)}</div>\` : ''}
                <div class="curl">↗ \${esc(hostOf(it.url))}</div>
              </div>\`).join("")}</div>\`
      )}
    \`;

    app.querySelectorAll("[data-grp]").forEach(btn => {
      btn.onclick = () => window.orxWidget.setProps({ activeGroup: btn.dataset.grp });
      btn.ondblclick = () => {
        if (!window.orxWidget.editable || btn.dataset.grp === "all") return;
        const g = groups.find(x => x.id === btn.dataset.grp);
        if (!g) return;
        const nextName = prompt("重命名标签组:", g.name);
        if (nextName && nextName.trim()) {
          window.orxWidget.setProps({ groups: groups.map(x => x.id === g.id ? { ...x, name: nextName.trim() } : x) });
        }
      };
    });

    const sInp = document.getElementById("searchInp");
    if (sInp) {
      sInp.oninput = (e) => {
        const pos = e.target.selectionStart;
        searchQ = e.target.value;
        render(window.orxWidget.props);
        const nextInp = document.getElementById("searchInp");
        if (nextInp) { nextInp.focus(); nextInp.setSelectionRange(pos, pos); }
      };
    }

    const tv = document.getElementById("toggleView");
    if (tv) tv.onclick = () => window.orxWidget.setProps({ viewMode: viewMode === "grid" ? "pills" : "grid" });

    const ta = document.getElementById("toggleAdd");
    if (ta) ta.onclick = () => {
      addingOpen = !addingOpen;
      render(window.orxWidget.props);
      const pInp = document.getElementById("pasteInp");
      if (pInp) pInp.focus();
    };

    const ng = document.getElementById("newGrp");
    if (ng) ng.onclick = () => {
      const name = prompt("新建标签组名称:", "新灵感组");
      if (!name || !name.trim()) return;
      const palette = ["#f59e0b", "#ec4899", "#06b6d4", "#6366f1", "#14b8a6"];
      const id = "grp_" + Math.random().toString(36).slice(2, 7);
      window.orxWidget.setProps({
        groups: [...groups, { id, name: name.trim(), icon: "🏷️", color: palette[groups.length % palette.length] }],
        activeGroup: id,
      });
    };

    const doAdd = () => {
      const pInp = document.getElementById("pasteInp");
      const sel = document.getElementById("grpSel");
      if (!pInp || !pInp.value.trim()) return;
      const raw = pInp.value.trim();
      const parsed = detectMeta(raw);
      if (!parsed) {
        window.orxWidget.toast("未识别到有效链接，请包含 http(s)://", "error");
        return;
      }
      const chosenGroup = (activeGroup === "all" && parsed.groupHint && groups.some(g => g.id === parsed.groupHint))
        ? parsed.groupHint
        : (sel ? sel.value : (groups[0]?.id || "xhs"));
      const nextItem = {
        id: "bm_" + Date.now().toString(36),
        groupId: chosenGroup,
        platform: parsed.platform,
        icon: parsed.icon,
        title: parsed.title,
        url: parsed.url,
        note: "",
        pinned: false,
      };
      addingOpen = false;
      window.orxWidget.setProps({ items: [nextItem, ...items] });
      window.orxWidget.toast("已收入标签组：" + parsed.title.slice(0, 24), "success");
    };

    const ca = document.getElementById("confirmAdd");
    if (ca) ca.onclick = doAdd;
    const pInp = document.getElementById("pasteInp");
    if (pInp) pInp.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); doAdd(); } };

    app.querySelectorAll("[data-open]").forEach(el => {
      el.onclick = (e) => {
        if (e.target.closest("button")) return;
        const u = el.dataset.open;
        if (u) window.orxWidget.openUrl(u);
      };
    });
    app.querySelectorAll("[data-del]").forEach(btn => {
      btn.onclick = (e) => {
        e.stopPropagation();
        window.orxWidget.setProps({ items: items.filter(x => x.id !== btn.dataset.del) });
      };
    });
    app.querySelectorAll("[data-pin]").forEach(btn => {
      btn.onclick = (e) => {
        e.stopPropagation();
        window.orxWidget.setProps({ items: items.map(x => x.id === btn.dataset.pin ? { ...x, pinned: !x.pinned } : x) });
      };
    });
    app.querySelectorAll("[data-edit]").forEach(btn => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const cur = items.find(x => x.id === btn.dataset.edit);
        if (!cur) return;
        const nextTitle = prompt("修改书签标题:", cur.title);
        if (nextTitle === null) return;
        const nextNote = prompt("修改一句话备注:", cur.note || "");
        window.orxWidget.setProps({
          items: items.map(x => x.id === cur.id ? { ...x, title: nextTitle.trim() || cur.title, note: nextNote ?? cur.note } : x),
        });
      };
    });
  }
  render(window.orxWidget.props);
  window.orxWidget.onProps(render);
</script>`,
  },
  {
    manifest: {
      id: "video-storyboard",
      name: "通用视频分镜与预演台",
      icon: "🎬",
      description: "通用视频分镜脚本、动态预演舞台与关键帧复盘组件（支持 16:9/3:4/9:16 多画幅、四套主题、逐项划除动效、分镜总表导出与关键帧卡片）",
      slashCommand: "storyboard",
      version: "1.1.0",
      author: "builtin",
      defaultHeight: 520,
      defaultProps: {
        title: "视频分镜脚本",
        stylePreset: "theme",
        aspectRatio: "16:9",
        viewMode: "stage",
        bpm: "96 BPM",
        shots: [
          {
            id: "01",
            act: "HOOK · 开场破题",
            layout: "minimal",
            durationSec: 5,
            headline: "一句话直击核心痛点或悬念",
            kicker: "OPENING",
            items: [],
            revealLine: "",
            mediaUrl: "",
            voiceover: "开场前 5 秒直接抛出观众最感同身受的问题或反常识结论。",
            subVoiceover: "Lead with the sharpest question or counter-intuitive hook.",
            camera: "全屏极简大字居中浮现，克制留白",
            audio: "清脆按键音效 + 低频节拍进入",
            status: "ok",
          },
          {
            id: "02",
            act: "CONTRAST · 痛点逐一划除",
            layout: "seq-strike",
            durationSec: 8,
            headline: "为什么传统方案行不通？",
            kicker: "LEGACY FRICTION",
            items: [
              "方案 A :: 流程割裂，多工具来回切换断层",
              "方案 B :: 模板臃肿，机械搬运消耗创造力",
              "方案 C :: 格式封闭，无法承载动态交互结果",
            ],
            revealLine: "真正需要的，是从零重构的一体化体验。",
            mediaUrl: "",
            voiceover: "逐条点出旧方案的核心症结并依次划除，顺势引出破局结论。",
            subVoiceover: "Expose each bottleneck and strike them out one by one.",
            camera: "痛点逐行浮现并由左向右横线划除，底部亮起核心洞察",
            audio: "三声干脆划除切帧音 → 清亮定格音",
            status: "warn",
          },
          {
            id: "03",
            act: "DEMO · 实机高光演示",
            layout: "showcase",
            durationSec: 12,
            headline: "核心工作流实机一镜到底",
            kicker: "LIVE WORKFLOW",
            items: ["实时交互响应", "上下文无缝流转", "结果原位沉淀"],
            revealLine: "",
            mediaUrl: "",
            voiceover: "直接用无剪辑实机操作说话，关键交互局部放大。",
            subVoiceover: "Show the real product flow with crisp micro-zooms.",
            camera: "实机录屏特写推镜，重点操作高亮聚焦",
            audio: "主律动鼓点推进",
            status: "ok",
          },
          {
            id: "04",
            act: "OUTRO · 极简收尾",
            layout: "minimal",
            durationSec: 5,
            headline: "一句话记住核心价值",
            kicker: "FINALE",
            items: [],
            revealLine: "立即体验 · 开源主页",
            mediaUrl: "",
            voiceover: "全部界面收束归一，品牌名与 Slogan 居中定格。",
            subVoiceover: "Close on a clean centered signature.",
            camera: "画面拉远归于极简，尾帧定格",
            audio: "配乐柔和收尾，尾音消散",
            status: "ok",
          },
        ],
      },
      updatedAt: 1733600000000,
    },
    code: `<style>
  .sb-shell {
    border: 1px solid var(--border);
    border-radius: 10px;
    background: var(--surface);
    color: var(--text);
    padding: 12px 14px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .topbar { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
  .proj-title { font-size: 13px; font-weight: 600; color: var(--text); display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
  .proj-meta { font-size: 10.5px; font-family: ui-monospace, monospace; color: var(--muted); }
  .bar-group { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
  .sel, .btn {
    height: 25px; padding: 0 8px; border-radius: 6px; border: 1px solid var(--border);
    background: var(--bg); color: var(--subtext); font-size: 11px; cursor: pointer; outline: none;
  }
  .btn:hover, .sel:hover { color: var(--text); border-color: var(--subtext); }
  .btn.pri { background: var(--text); color: var(--bg); border-color: var(--text); font-weight: 600; }
  .btn.pri:hover { opacity: 0.9; }
  .btn.active { background: var(--panel); color: var(--text); font-weight: 600; }

  .stage-outer { display: flex; justify-content: center; width: 100%; }
  .stage {
    position: relative; width: 100%; min-height: 296px; border-radius: 8px; overflow: hidden;
    display: flex; flex-direction: column; justify-content: space-between; padding: 14px 20px;
    border: 1px solid var(--border); transition: background .2s ease;
  }
  .stage.ratio-3-4 { max-width: 350px; min-height: 336px; }
  .stage.ratio-9-16 { max-width: 258px; min-height: 356px; }

  .stage.preset-obsidian {
    background: radial-gradient(circle at 50% 44%, #121111 0%, #060606 76%);
    color: #f4f4f5; border-color: #242426;
    font-family: "JetBrains Mono", "Berkeley Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  .stage.preset-paper {
    background: #ffffff; color: #161615; border-color: #dfdfd9;
    font-family: Georgia, "Source Han Serif SC", "Noto Serif SC", serif;
  }
  .stage.preset-cinema {
    background: linear-gradient(180deg, #000 0%, #000 8%, #0e131b 8%, #0e131b 92%, #000 92%, #000 100%);
    color: #f1f5f9; border-color: #1e293b;
  }
  .stage.preset-theme {
    background: var(--bg); color: var(--text); border-color: var(--border);
  }

  .hud { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 10px; opacity: 0.48; font-family: ui-monospace, monospace; letter-spacing: 0.06em; z-index: 2; }
  .center { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; gap: 12px; z-index: 2; padding: 8px 12px; }
  .kicker { font-size: 10px; letter-spacing: 0.16em; text-transform: uppercase; opacity: 0.45; font-family: ui-monospace, monospace; }
  .media-prev { max-height: 118px; max-width: 86%; border-radius: 6px; object-fit: contain; border: 1px solid rgba(128,128,128,.22); }
  .headline { font-size: 22px; font-weight: 650; line-height: 1.28; letter-spacing: -0.02em; animation: sbFade .32s cubic-bezier(.22,1,.36,1); }
  .preset-obsidian .cursor { display: inline-block; width: 9px; height: 20px; background: currentColor; vertical-align: -3px; margin-left: 6px; animation: sbBlink 1s steps(2) infinite; }

  /* Sequential Strike-Through Motion List (e.g. Obsidian -> Notion -> Wolai) */
  .strike-list { display: flex; flex-direction: column; gap: 7px; width: min(510px, 96%); text-align: left; margin-top: 2px; font-family: ui-sans-serif, system-ui, sans-serif; }
  .strike-row {
    position: relative; display: flex; align-items: baseline; gap: 8px; padding: 4px 2px;
    font-size: 12.5px; opacity: 0; animation: sbRowIn .28s ease forwards, sbRowDim .28s ease forwards;
  }
  .strike-name { font-weight: 650; white-space: nowrap; font-family: ui-monospace, monospace; }
  .strike-desc { opacity: 0.72; font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .strike-line {
    position: absolute; left: 0; top: 53%; height: 1.5px; width: 0%;
    background: #f87171; pointer-events: none;
    animation: sbStrikeSweep .38s cubic-bezier(.22,1,.36,1) forwards;
  }
  .reveal-line {
    margin-top: 4px; font-size: 13px; font-weight: 600; letter-spacing: 0.01em;
    opacity: 0; animation: sbFade .42s cubic-bezier(.22,1,.36,1) forwards;
  }

  /* Restrained Typographic Meta Flow (zero boxy ugly borders!) */
  .meta-flow {
    display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 6px 14px;
    font-size: 11.5px; opacity: 0.75; font-family: ui-sans-serif, system-ui, sans-serif;
    animation: sbFade .38s ease;
  }
  .meta-item { display: inline-flex; align-items: center; gap: 6px; }
  .meta-dot { width: 4px; height: 4px; border-radius: 999px; background: currentColor; opacity: 0.55; }

  .conv-grid {
    display: grid; grid-template-columns: repeat(2, minmax(140px, 220px)); gap: 6px 16px;
    text-align: left; font-size: 11.5px; opacity: 0.8; font-family: ui-sans-serif, system-ui, sans-serif;
  }
  .conv-cell { border-left: 1.5px solid rgba(128,128,128,.38); padding-left: 8px; animation: sbFade .36s ease both; }

  .subs { display: flex; flex-direction: column; align-items: center; gap: 2px; border-top: 1px solid rgba(128,128,128,.16); padding-top: 8px; z-index: 2; font-family: ui-sans-serif, system-ui, sans-serif; }
  .vo1 { font-size: 11.5px; line-height: 1.38; opacity: 0.92; }
  .vo2 { font-size: 10.5px; opacity: 0.52; line-height: 1.35; }
  .prog-track { position: absolute; left: 0; right: 0; bottom: 0; height: 2px; background: rgba(128,128,128,.15); }
  .prog-fill { height: 100%; background: currentColor; transition: width .12s linear; }

  .strip { display: grid; grid-template-columns: repeat(auto-fill, minmax(118px, 1fr)); gap: 5px; }
  .scard { padding: 6px 8px; border-radius: 6px; border: 1px solid var(--border); background: var(--bg); cursor: pointer; text-align: left; transition: border-color .14s ease; }
  .scard:hover { border-color: var(--subtext); }
  .scard.active { border-color: var(--text); box-shadow: inset 0 0 0 1px var(--text); }
  .sc-top { display: flex; justify-content: space-between; font-size: 10px; font-family: ui-monospace, monospace; color: var(--muted); }
  .sc-hl { margin-top: 3px; font-size: 11px; font-weight: 500; color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

  .kf-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(185px, 1fr)); gap: 8px; }
  .kf-card { border: 1px solid var(--border); border-radius: 8px; background: var(--bg); padding: 9px 11px; display: flex; flex-direction: column; gap: 4px; cursor: pointer; }
  .kf-card:hover { border-color: var(--subtext); }
  .kf-badge { font-size: 10px; padding: 1px 7px; border-radius: 999px; cursor: pointer; }
  .kf-badge.ok { color: #10b981; background: rgba(16,185,129,.12); }
  .kf-badge.warn { color: #f59e0b; background: rgba(245,158,11,.14); }

  .notes-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 7px; font-size: 11px; }
  .nbox { border: 1px solid var(--border); background: var(--bg); border-radius: 6px; padding: 6px 9px; color: var(--subtext); line-height: 1.45; }
  .nbox b { color: var(--text); }

  .ed-drawer { border: 1px solid var(--border); background: var(--bg); border-radius: 8px; padding: 10px; display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 7px; font-size: 11px; }
  .ed-drawer label { display: flex; flex-direction: column; gap: 3px; color: var(--subtext); }
  .ed-drawer label.full { grid-column: 1 / -1; }
  .ed-drawer label.half { grid-column: span 2; }
  .ed-drawer input, .ed-drawer select { height: 26px; border: 1px solid var(--border); border-radius: 5px; background: var(--surface); color: var(--text); padding: 0 7px; font-size: 11.5px; outline: none; }

  table { width: 100%; border-collapse: collapse; font-size: 11.5px; background: var(--bg); }
  th, td { padding: 7px 9px; border-bottom: 1px solid var(--border); text-align: left; vertical-align: top; line-height: 1.45; }
  th { font-size: 10.5px; color: var(--muted); background: var(--surface); font-weight: 600; }
  tr:last-child td { border-bottom: 0; }
  .mono { font-family: ui-monospace, monospace; font-size: 10.5px; color: var(--subtext); white-space: nowrap; }

  @keyframes sbBlink { 0%, 49% { opacity: 1; } 50%, 100% { opacity: 0; } }
  @keyframes sbFade { from { opacity: 0; transform: translateY(5px); } to { opacity: 1; transform: translateY(0); } }
  @keyframes sbRowIn { from { opacity: 0; transform: translateX(-6px); } to { opacity: 0.95; transform: translateX(0); } }
  @keyframes sbRowDim { to { opacity: 0.36; } }
  @keyframes sbStrikeSweep { from { width: 0%; } to { width: 100%; } }
  @media (max-width: 640px) { .notes-grid, .ed-drawer, .conv-grid { grid-template-columns: 1fr; } .headline { font-size: 17px; } }
</style>
<div class="sb-shell" id="app"></div>
<script>
  const app = document.getElementById("app");
  let idx = 0;
  let playing = false;
  let editingOpen = false;
  let animNonce = 0;
  let tickTimer = null;
  let elapsedMs = 0;

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
  }

  function fmtTime(sec) {
    const s = Math.max(0, Math.round(sec));
    return String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
  }

  function enrichSchedule(rawShots) {
    let acc = 0;
    return rawShots.map((sh, i) => {
      const dur = Math.max(1, Number(sh.durationSec ?? sh.dur ?? 5) || 5);
      const start = acc;
      acc += dur;
      const rawItems = Array.isArray(sh.items) ? sh.items : (Array.isArray(sh.tags) ? sh.tags : []);
      return {
        id: sh.id || String(i + 1).padStart(2, "0"),
        act: sh.act || sh.stage || ("SHOT " + (i + 1)),
        layout: ["minimal", "seq-strike", "converge", "showcase"].includes(sh.layout) ? sh.layout : (rawItems.length ? "showcase" : "minimal"),
        durationSec: dur,
        code: sh.time || (fmtTime(start) + "–" + fmtTime(acc)),
        kicker: sh.kicker || "",
        headline: sh.headline ?? sh.superEn ?? sh.stage ?? "",
        items: rawItems,
        revealLine: sh.revealLine || "",
        mediaUrl: sh.mediaUrl || "",
        voiceover: sh.voiceover ?? sh.subCn ?? sh.note ?? "",
        subVoiceover: sh.subVoiceover ?? sh.subEn ?? "",
        camera: sh.camera ?? sh.capture ?? "",
        audio: sh.audio ?? sh.sfx ?? "",
        status: sh.status === "warn" ? "warn" : "ok",
      };
    });
  }

  function stopTicker() {
    if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
  }

  function startTicker(shots) {
    stopTicker();
    if (!playing || !shots.length) return;
    const cur = shots[idx] || shots[0];
    const totalMs = cur.durationSec * 1000;
    tickTimer = setInterval(() => {
      elapsedMs += 100;
      const bar = document.getElementById("progFill");
      if (bar) bar.style.width = Math.min(100, (elapsedMs / totalMs) * 100) + "%";
      if (elapsedMs >= totalMs) {
        elapsedMs = 0;
        idx = (idx + 1) % shots.length;
        animNonce += 1;
        render(window.orxWidget.props);
      }
    }, 100);
  }

  function renderStageBody(cur) {
    const items = cur.items || [];
    if (cur.layout === "seq-strike" && items.length > 0) {
      const rowsHtml = items.map((raw, i) => {
        const parts = String(raw).split("::");
        const name = parts[0].replace(/^~\\s*/, "").trim();
        const desc = parts.slice(1).join("::").trim();
        const tIn = (i * 0.65).toFixed(2);
        const tStrike = (i * 0.65 + 0.42).toFixed(2);
        const tDim = (i * 0.65 + 0.68).toFixed(2);
        return \`
          <div class="strike-row" style="animation-delay:\${tIn}s, \${tDim}s">
            <span class="strike-name">× \${esc(name)}</span>
            \${desc ? \`<span class="strike-desc">— \${esc(desc)}</span>\` : ""}
            <span class="strike-line" style="animation-delay:\${tStrike}s"></span>
          </div>
        \`;
      }).join("");
      const revealDelay = (items.length * 0.65 + 0.55).toFixed(2);
      return \`
        <div class="strike-list" data-nonce="\${animNonce}">\${rowsHtml}</div>
        \${cur.revealLine ? \`<div class="reveal-line" style="animation-delay:\${revealDelay}s">✦ \${esc(cur.revealLine)}</div>\` : ""}
      \`;
    }
    if (cur.layout === "converge" && items.length > 0) {
      return \`
        <div class="conv-grid">
          \${items.map((it, i) => \`<div class="conv-cell" style="animation-delay:\${(i * 0.14).toFixed(2)}s">\${esc(String(it).replace(/^[~*]\\s*/, ""))}</div>\`).join("")}
        </div>
        \${cur.revealLine ? \`<div class="reveal-line" style="animation-delay:0.65s">→ \${esc(cur.revealLine)}</div>\` : ""}
      \`;
    }
    if (items.length > 0) {
      return \`
        <div class="meta-flow">
          \${items.map((it, i) => \`<span class="meta-item">\${i > 0 ? '<span class="meta-dot"></span>' : ''}<span>\${esc(String(it).replace(/^[~*]\\s*/, ""))}</span></span>\`).join("")}
        </div>
        \${cur.revealLine ? \`<div class="reveal-line" style="animation-delay:0.25s">\${esc(cur.revealLine)}</div>\` : ""}
      \`;
    }
    return cur.revealLine ? \`<div class="reveal-line" style="animation-delay:0.25s">\${esc(cur.revealLine)}</div>\` : "";
  }

  function buildMarkdownSheet(title, shots, totalSec) {
    const lines = [
      "# " + (title || "视频分镜脚本") + "（总时长 " + fmtTime(totalSec) + "）",
      "",
      "| 镜号 | 时间码 | 幕/景别 | 屏幕主字 & 旁白字幕 | 画面调度 & 音效 |",
      "| :--- | :--- | :--- | :--- | :--- |",
    ];
    shots.forEach(s => {
      lines.push(
        "| #" + s.id + " | " + s.code + " (" + s.durationSec + "s) | " + s.act + " | **" + s.headline + "**<br>" + s.voiceover + (s.subVoiceover ? "<br>_" + s.subVoiceover + "_" : "") + " | 🎥 " + s.camera + "<br>🎧 " + s.audio + " |"
      );
    });
    return lines.join("\\n");
  }

  function render(p) {
    const rawList = Array.isArray(p.shots) ? p.shots : [];
    const shots = enrichSchedule(rawList);
    const totalSec = shots.reduce((a, x) => a + x.durationSec, 0);
    if (idx >= shots.length) idx = Math.max(0, shots.length - 1);
    const cur = shots[idx] || { id: "01", act: "SHOT 01", layout: "minimal", durationSec: 5, code: "00:00–00:05", kicker: "", headline: "新建分镜", items: [], revealLine: "", mediaUrl: "", voiceover: "", subVoiceover: "", camera: "", audio: "", status: "ok" };
    const isLegacyKeyframe = rawList.length > 0 && rawList[0] && "stage" in rawList[0] && !("headline" in rawList[0]);
    const viewMode = p.viewMode || (isLegacyKeyframe ? "cards" : "stage");
    const preset = ["obsidian", "paper", "cinema", "theme"].includes(p.stylePreset) ? p.stylePreset : "theme";
    const ratio = ["16:9", "3:4", "9:16"].includes(p.aspectRatio) ? p.aspectRatio : "16:9";
    const ratioCls = ratio === "3:4" ? "ratio-3-4" : ratio === "9:16" ? "ratio-9-16" : "ratio-16-9";
    const isVideoMedia = /\\.(mp4|webm|mov)(?:[?#].*)?$/i.test(cur.mediaUrl || "");

    app.innerHTML = \`
      <div class="topbar">
        <div class="bar-group">
          <span class="proj-title" id="renameProj" title="点击修改分镜项目标题">🎬 \${esc(p.title || "视频分镜脚本")}</span>
          <span class="proj-meta">· \${shots.length} 镜 · \${fmtTime(totalSec)}\${p.bpm ? " · " + esc(p.bpm) : ""}</span>
        </div>
        <div class="bar-group">
          \${viewMode === "stage" ? \`
            <select class="sel" id="presetSel" title="切换视觉主题">
              <option value="theme" \${preset === "theme" ? "selected" : ""}>跟随纸张</option>
              <option value="obsidian" \${preset === "obsidian" ? "selected" : ""}>纯黑极简</option>
              <option value="paper" \${preset === "paper" ? "selected" : ""}>学术白底</option>
              <option value="cinema" \${preset === "cinema" ? "selected" : ""}>宽画幅电影</option>
            </select>
            <select class="sel" id="ratioSel" title="切换画幅比例">
              <option value="16:9" \${ratio === "16:9" ? "selected" : ""}>16:9</option>
              <option value="3:4" \${ratio === "3:4" ? "selected" : ""}>3:4</option>
              <option value="9:16" \${ratio === "9:16" ? "selected" : ""}>9:16</option>
            </select>
          \` : ""}
          <button class="btn \${viewMode === "stage" ? "active" : ""}" id="modeStage">预演舞台</button>
          <button class="btn \${viewMode === "table" ? "active" : ""}" id="modeTable">分镜总表</button>
          <button class="btn \${viewMode === "cards" ? "active" : ""}" id="modeCards">关键帧卡</button>
          <button class="btn" id="copyMd" title="复制 Markdown 分镜表">导出</button>
        </div>
      </div>

      \${viewMode === "cards" ? \`
        <div class="kf-grid">
          \${shots.map((s, i) => \`
            <div class="kf-card" data-jump-stage="\${i}">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <span class="mono">\${esc(s.code)}</span>
                <span class="kf-badge \${s.status}" data-toggle-status="\${i}">\${s.status === "warn" ? "需打磨" : "已就绪"}</span>
              </div>
              <div style="font-size:12px;font-weight:600;color:var(--text);">\${esc(s.headline || s.act)}</div>
              <div style="font-size:11px;color:var(--subtext);line-height:1.45;">\${esc(s.voiceover || s.camera || "")}</div>
            </div>
          \`).join("")}
        </div>
      \` : viewMode === "table" ? \`
        <div style="overflow-x:auto;border:1px solid var(--border);border-radius:8px;">
          <table>
            <thead>
              <tr><th>#</th><th>时间码</th><th>幕 / 动效</th><th>屏幕主字 & 旁白</th><th>运镜 & 音效</th>\${window.orxWidget.editable ? '<th>编辑</th>' : ''}</tr>
            </thead>
            <tbody>
              \${shots.map((s, i) => \`
                <tr>
                  <td class="mono">#\${esc(s.id)}</td>
                  <td class="mono">\${esc(s.code)}<br>(\${s.durationSec}s)</td>
                  <td><b>\${esc(s.act)}</b><br><span class="mono">\${esc(s.layout)}</span></td>
                  <td><b>\${esc(s.headline)}</b>\${s.items.length ? '<br><span style="font-size:10.5px;color:var(--muted)">' + esc(s.items.join(" / ")) + '</span>' : ''}<br><span style="color:var(--subtext)">\${esc(s.voiceover)}</span></td>
                  <td style="color:var(--subtext)">🎥 \${esc(s.camera || "—")}<br>🎧 \${esc(s.audio || "—")}</td>
                  \${window.orxWidget.editable ? \`<td class="mono"><button class="btn" data-jump-edit="\${i}">✎</button></td>\` : ''}
                </tr>
              \`).join("")}
            </tbody>
          </table>
        </div>
      \` : \`
        <div class="stage-outer">
          <div class="stage preset-\${preset} \${ratioCls}">
            <div class="hud">
              <span>\${esc(cur.act)}</span>
              <span>\${esc(cur.id)} / \${String(shots.length).padStart(2, "0")} &nbsp;·&nbsp; \${esc(cur.code)}</span>
            </div>
            <div class="center">
              \${cur.kicker ? \`<div class="kicker">\${esc(cur.kicker)}</div>\` : ""}
              \${cur.mediaUrl ? (isVideoMedia
                ? \`<video class="media-prev" src="\${esc(cur.mediaUrl)}" autoplay muted loop playsinline></video>\`
                : \`<img class="media-prev" src="\${esc(cur.mediaUrl)}" referrerpolicy="no-referrer" />\`
              ) : ""}
              <div class="headline">\${esc(cur.headline)}<span class="cursor"></span></div>
              \${renderStageBody(cur)}
            </div>
            <div class="subs">
              \${cur.voiceover ? \`<div class="vo1">\${esc(cur.voiceover)}</div>\` : ""}
              \${cur.subVoiceover ? \`<div class="vo2">\${esc(cur.subVoiceover)}</div>\` : ""}
            </div>
            <div class="prog-track"><div class="prog-fill" id="progFill" style="width:\${playing ? Math.min(100, (elapsedMs / (cur.durationSec * 1000)) * 100) : 0}%"></div></div>
          </div>
        </div>

        <div class="topbar">
          <div class="bar-group">
            <button class="btn pri" id="playBtn">\${playing ? "⏸ 暂停预演" : "▶ 连续预演"}</button>
            <button class="btn" id="replayBtn" title="重播当前镜头动效">↻ 重播本镜</button>
            <button class="btn" id="prevBtn">◀</button>
            <button class="btn" id="nextBtn">▶</button>
          </div>
          \${window.orxWidget.editable ? \`
            <div class="bar-group">
              <button class="btn \${editingOpen ? "active" : ""}" id="editToggle">✎ 编辑本镜</button>
              <button class="btn" id="addShot">+ 新增分镜</button>
              <button class="btn" id="moveLeft" title="前移">←</button>
              <button class="btn" id="moveRight" title="后移">→</button>
              \${shots.length > 1 ? '<button class="btn" id="delShot" title="删除本镜">×</button>' : ''}
            </div>
          \` : ""}
        </div>

        \${editingOpen && window.orxWidget.editable ? \`
          <div class="ed-drawer">
            <label>幕名 / 景别<input id="fAct" value="\${esc(cur.act)}" /></label>
            <label>画面动效模板
              <select id="fLayout">
                <option value="minimal" \${cur.layout === "minimal" ? "selected" : ""}>极简居中大字 (Minimal)</option>
                <option value="seq-strike" \${cur.layout === "seq-strike" ? "selected" : ""}>逐项痛点划除 (Sequential Strike)</option>
                <option value="converge" \${cur.layout === "converge" ? "selected" : ""}>多维收敛对比 (Convergence)</option>
                <option value="showcase" \${cur.layout === "showcase" ? "selected" : ""}>要点轻排版 (Clean Meta)</option>
              </select>
            </label>
            <label>时长 (秒)<input id="fDur" type="number" min="1" max="120" value="\${cur.durationSec}" /></label>
            <label class="half">屏幕主标题 (Headline)<input id="fHead" value="\${esc(cur.headline)}" /></label>
            <label>上方导引小字 (Kicker)<input id="fKick" value="\${esc(cur.kicker)}" placeholder="选填" /></label>
            <label class="full">条目列表 (用 | 分隔多条；逐项划除模式下用 名称 :: 痛点原因)<input id="fItems" value="\${esc(cur.items.join(" | "))}" placeholder="例：Obsidian :: 本地孤岛 | Notion :: 臃肿模板 | Wolai :: 封闭格式" /></label>
            <label class="half">底部亮起金句 (Reveal Line，选填)<input id="fRev" value="\${esc(cur.revealLine)}" placeholder="划除完毕后浮现的反转结论…" /></label>
            <label>参考图 / 视频 URL<input id="fMedia" value="\${esc(cur.mediaUrl)}" placeholder="选填" /></label>
            <label class="full">主旁白 / 中文字幕<input id="fVo1" value="\${esc(cur.voiceover)}" /></label>
            <label class="full">副字幕 / 英文对照<input id="fVo2" value="\${esc(cur.subVoiceover)}" /></label>
            <label class="half">🎥 画面调度 / 实机录屏说明<input id="fCam" value="\${esc(cur.camera)}" /></label>
            <label>🎧 配乐与音效卡点<input id="fAud" value="\${esc(cur.audio)}" /></label>
            <div class="bar-group" style="grid-column:1/-1;justify-content:flex-end;margin-top:2px;">
              <button class="btn" id="cancelEd">取消</button>
              <button class="btn pri" id="saveEd">保存本镜</button>
            </div>
          </div>
        \` : \`
          <div class="notes-grid">
            <div class="nbox"><b>🎥 画面与实拍调度：</b>\${esc(cur.camera || "暂无备注")}</div>
            <div class="nbox"><b>🎧 声音与节奏卡点：</b>\${esc(cur.audio || "暂无备注")}</div>
          </div>
        \`}

        <div class="strip">
          \${shots.map((s, i) => \`
            <button class="scard \${i === idx ? "active" : ""}" data-idx="\${i}">
              <div class="sc-top"><span>#\${esc(s.id)}</span><span>\${esc(s.code)}</span></div>
              <div class="sc-hl">\${esc(s.headline || s.act)}</div>
            </button>
          \`).join("")}
        </div>
      \`}
    \`;

    const saveShots = (nextShots) => {
      const renumbered = nextShots.map((x, i) => ({ ...x, id: String(i + 1).padStart(2, "0") }));
      window.orxWidget.setProps({ shots: renumbered });
    };

    const rp = document.getElementById("renameProj");
    if (rp && window.orxWidget.editable) {
      rp.onclick = () => {
        const next = prompt("视频分镜项目标题:", p.title || "视频分镜脚本");
        if (next && next.trim()) window.orxWidget.setProps({ title: next.trim() });
      };
    }
    const ps = document.getElementById("presetSel");
    if (ps) ps.onchange = (e) => window.orxWidget.setProps({ stylePreset: e.target.value });
    const rs = document.getElementById("ratioSel");
    if (rs) rs.onchange = (e) => window.orxWidget.setProps({ aspectRatio: e.target.value });
    document.getElementById("modeStage").onclick = () => window.orxWidget.setProps({ viewMode: "stage" });
    document.getElementById("modeTable").onclick = () => { playing = false; stopTicker(); window.orxWidget.setProps({ viewMode: "table" }); };
    document.getElementById("modeCards").onclick = () => { playing = false; stopTicker(); window.orxWidget.setProps({ viewMode: "cards" }); };
    document.getElementById("copyMd").onclick = async () => {
      const md = buildMarkdownSheet(p.title, shots, totalSec);
      try {
        await navigator.clipboard.writeText(md);
        window.orxWidget.toast("已复制完整 Markdown 分镜表", "success");
      } catch {
        window.orxWidget.toast("已生成分镜表（共 " + shots.length + " 镜）", "info");
      }
    };

    app.querySelectorAll("[data-jump-edit]").forEach(btn => {
      btn.onclick = () => {
        idx = Number(btn.dataset.jumpEdit);
        editingOpen = true;
        window.orxWidget.setProps({ viewMode: "stage" });
      };
    });
    app.querySelectorAll("[data-jump-stage]").forEach(el => {
      el.onclick = (e) => {
        if (e.target.closest("[data-toggle-status]")) return;
        idx = Number(el.dataset.jumpStage);
        window.orxWidget.setProps({ viewMode: "stage" });
      };
    });
    app.querySelectorAll("[data-toggle-status]").forEach(el => {
      el.onclick = (e) => {
        e.stopPropagation();
        if (!window.orxWidget.editable) return;
        const ti = Number(el.dataset.toggleStatus);
        saveShots(shots.map((x, i) => i === ti ? { ...x, status: x.status === "warn" ? "ok" : "warn" } : x));
      };
    });

    const pb = document.getElementById("playBtn");
    if (pb) pb.onclick = () => { playing = !playing; elapsedMs = 0; animNonce += 1; render(window.orxWidget.props); };
    const rpb = document.getElementById("replayBtn");
    if (rpb) rpb.onclick = () => { elapsedMs = 0; animNonce += 1; render(window.orxWidget.props); };
    const pv = document.getElementById("prevBtn");
    if (pv) pv.onclick = () => { playing = false; elapsedMs = 0; animNonce += 1; idx = (idx - 1 + shots.length) % shots.length; render(window.orxWidget.props); };
    const nx = document.getElementById("nextBtn");
    if (nx) nx.onclick = () => { playing = false; elapsedMs = 0; animNonce += 1; idx = (idx + 1) % shots.length; render(window.orxWidget.props); };

    app.querySelectorAll("[data-idx]").forEach(card => {
      card.onclick = () => { playing = false; elapsedMs = 0; animNonce += 1; idx = Number(card.dataset.idx); render(window.orxWidget.props); };
    });

    const et = document.getElementById("editToggle");
    if (et) et.onclick = () => { playing = false; editingOpen = !editingOpen; render(window.orxWidget.props); };

    const ce = document.getElementById("cancelEd");
    if (ce) ce.onclick = () => { editingOpen = false; render(window.orxWidget.props); };

    const se = document.getElementById("saveEd");
    if (se) se.onclick = () => {
      const updated = {
        ...cur,
        act: document.getElementById("fAct").value.trim() || cur.act,
        layout: document.getElementById("fLayout").value,
        durationSec: Math.max(1, Number(document.getElementById("fDur").value) || 5),
        kicker: document.getElementById("fKick").value.trim(),
        headline: document.getElementById("fHead").value.trim(),
        items: document.getElementById("fItems").value.split("|").map(s => s.trim()).filter(Boolean),
        revealLine: document.getElementById("fRev").value.trim(),
        mediaUrl: document.getElementById("fMedia").value.trim(),
        voiceover: document.getElementById("fVo1").value.trim(),
        subVoiceover: document.getElementById("fVo2").value.trim(),
        camera: document.getElementById("fCam").value.trim(),
        audio: document.getElementById("fAud").value.trim(),
      };
      editingOpen = false;
      animNonce += 1;
      saveShots(shots.map((x, i) => i === idx ? updated : x));
    };

    const ad = document.getElementById("addShot");
    if (ad) ad.onclick = () => {
      playing = false;
      const newShot = {
        id: String(shots.length + 1).padStart(2, "0"),
        act: "NEW SCENE",
        layout: "minimal",
        durationSec: 5,
        kicker: "",
        headline: "新分镜画面主标题",
        items: [],
        revealLine: "",
        mediaUrl: "",
        voiceover: "在此输入旁白或字幕…",
        subVoiceover: "",
        camera: "中景 / 实机特写推镜",
        audio: "环境节拍延续",
        status: "ok",
      };
      const copy = [...shots];
      copy.splice(idx + 1, 0, newShot);
      idx = idx + 1;
      editingOpen = true;
      saveShots(copy);
    };

    const ml = document.getElementById("moveLeft");
    if (ml) ml.onclick = () => {
      if (idx <= 0) return;
      const copy = [...shots];
      [copy[idx - 1], copy[idx]] = [copy[idx], copy[idx - 1]];
      idx -= 1;
      saveShots(copy);
    };

    const mr = document.getElementById("moveRight");
    if (mr) mr.onclick = () => {
      if (idx >= shots.length - 1) return;
      const copy = [...shots];
      [copy[idx + 1], copy[idx]] = [copy[idx], copy[idx + 1]];
      idx += 1;
      saveShots(copy);
    };

    const dl = document.getElementById("delShot");
    if (dl) dl.onclick = () => {
      if (shots.length <= 1) return;
      const copy = shots.filter((_, i) => i !== idx);
      if (idx >= copy.length) idx = copy.length - 1;
      saveShots(copy);
    };

    startTicker(shots);
  }

  render(window.orxWidget.props);
  window.orxWidget.onProps(render);
</script>`,
  },
  {
    manifest: {
      id: "paper-list",
      name: "paper 列表",
      icon: "📚",
      description: "三栏文献分组与精读列表：支持无限层级文件夹分组，右栏无缝切换 alphaXiv 摘要、PDF 与笔记。",
      slashCommand: "paper-list",
      version: "1.0.0",
      author: "builtin",
      defaultHeight: 420,
      defaultProps: { items: [] },
      updatedAt: 1733400000000,
    },
    // Static fallback sketch: inside Noted the native three-pane list renders instead.
    code: `<style>
  .paper-list { border: 1px solid var(--border); border-radius: 10px; background: var(--surface); overflow: hidden; }
  .head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 14px; border-bottom: 1px solid var(--border); }
  .title { font-size: 13px; font-weight: 600; color: var(--text); }
  .hint { font-size: 11px; color: var(--muted); }
  .grid { display: grid; grid-template-columns: 1fr 1fr 1.4fr; }
  .col { padding: 10px 12px; border-inline-end: 1px solid var(--border); min-width: 0; }
  .col:last-child { border-inline-end: 0; }
  .label { font-size: 11px; font-weight: 600; color: var(--subtext); margin-bottom: 6px; }
  .row { font-size: 12px; color: var(--text); padding: 3px 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .row.muted { color: var(--muted); }
</style>
<div class="paper-list">
  <div class="head">
    <span class="title">paper 列表</span>
    <span class="hint" id="count"></span>
  </div>
  <div class="grid">
    <div class="col"><div class="label">文献专题</div><div id="roots" class="row muted">暂无文献专题</div></div>
    <div class="col"><div class="label">文件夹与文献</div><div id="tree" class="row muted">在 Noted 中打开以浏览分类</div></div>
    <div class="col"><div class="label">文献详情</div><div class="row muted">alphaXiv 摘要 · PDF · 阅读笔记</div></div>
  </div>
</div>
<script>
  function render(props) {
    const items = Array.isArray(props.items) ? props.items : [];
    const roots = items.filter((item) => !item.parentId);
    document.getElementById("count").textContent = items.length ? items.length + " 篇文献" : "无限层级分组";
    const rootsEl = document.getElementById("roots");
    if (roots.length) {
      rootsEl.className = "row";
      rootsEl.textContent = roots.map((item) => item.title).join(" · ");
    }
  }
  render(window.orxWidget.props);
  window.orxWidget.onProps(render);
</script>`,
  },
];

/** Build a themed, auto-resizing, sandboxed HTML document for rendering an AI/user component inside BlockNote. */
export function buildWidgetSrcDoc(opts: {
  code: string;
  dark: boolean;
  themeVars: Record<string, string>;
  initialProps: Record<string, unknown>;
  editable: boolean;
  instanceId: string;
}): string {
  const safeJson = (v: unknown) => JSON.stringify(v).replace(/<\/script>/gi, "<\\/script>");
  const cssVarDecls = Object.entries(opts.themeVars)
    .map(([k, v]) => `${k}: ${v};`)
    .join(" ");
  return `<!DOCTYPE html>
<html data-theme="${opts.dark ? "dark" : "light"}">
<head>
<meta charset="utf-8" />
<style>
  :root { ${cssVarDecls} color-scheme: ${opts.dark ? "dark" : "light"}; }
  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0; background: transparent; color: var(--text);
    font-family: ui-sans-serif, system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif;
    overflow: hidden;
  }
  #orx-widget-root { padding: 2px; }
  .orx-widget-err {
    border: 1px solid rgba(239,68,68,.45); background: rgba(239,68,68,.08); color: #ef4444;
    border-radius: 8px; padding: 8px 10px; font-size: 12px; font-family: ui-monospace, monospace;
  }
</style>
<script>
  (function () {
    const INSTANCE_ID = ${safeJson(opts.instanceId)};
    let currentProps = ${safeJson(opts.initialProps)};
    let currentTheme = ${safeJson(opts.dark ? "dark" : "light")};
    const propListeners = [];
    const themeListeners = [];
    window.orxWidget = {
      get props() { return currentProps; },
      get theme() { return currentTheme; },
      editable: ${opts.editable ? "true" : "false"},
      onProps(fn) { if (typeof fn === "function") propListeners.push(fn); },
      onTheme(fn) { if (typeof fn === "function") themeListeners.push(fn); },
      setProps(patch) {
        if (!patch || typeof patch !== "object") return;
        currentProps = { ...currentProps, ...patch };
        propListeners.forEach((fn) => { try { fn(currentProps); } catch (e) {} });
        parent.postMessage({ type: "orx-widget-set-props", instanceId: INSTANCE_ID, patch }, "*");
      },
      toast(message, kind) {
        parent.postMessage({ type: "orx-widget-toast", instanceId: INSTANCE_ID, message: String(message), kind: kind || "info" }, "*");
      },
      openUrl(url) {
        if (typeof url === "string" && /^https?:\\/\\//i.test(url)) {
          parent.postMessage({ type: "orx-widget-open-url", instanceId: INSTANCE_ID, url }, "*");
        }
      },
    };
    document.addEventListener("click", (ev) => {
      const a = ev.target && ev.target.closest ? ev.target.closest("a[href]") : null;
      if (a && /^https?:\\/\\//i.test(a.href)) {
        ev.preventDefault();
        window.orxWidget.openUrl(a.href);
      }
    });
    window.addEventListener("message", (ev) => {
      const msg = ev.data;
      if (!msg || msg.instanceId !== INSTANCE_ID) return;
      if (msg.type === "orx-widget-props" && msg.props) {
        currentProps = msg.props;
        propListeners.forEach((fn) => { try { fn(currentProps); } catch (e) {} });
      } else if (msg.type === "orx-widget-theme" && msg.vars) {
        currentTheme = msg.dark ? "dark" : "light";
        document.documentElement.setAttribute("data-theme", currentTheme);
        document.documentElement.style.colorScheme = currentTheme;
        for (const [k, v] of Object.entries(msg.vars)) {
          document.documentElement.style.setProperty(k, v);
        }
        themeListeners.forEach((fn) => { try { fn(currentTheme); } catch (e) {} });
      }
    });
    window.onerror = function (msg) {
      const root = document.getElementById("orx-widget-root");
      if (root) {
        const div = document.createElement("div");
        div.className = "orx-widget-err";
        div.textContent = "组件运行报错: " + msg;
        root.appendChild(div);
      }
    };
    function reportHeight() {
      const root = document.getElementById("orx-widget-root");
      const h = Math.ceil((root ? root.scrollHeight : document.body.scrollHeight) + 2);
      parent.postMessage({ type: "orx-widget-resize", instanceId: INSTANCE_ID, height: h }, "*");
    }
    window.addEventListener("DOMContentLoaded", () => {
      reportHeight();
      if (typeof ResizeObserver !== "undefined") {
        let rafId = 0;
        const ro = new ResizeObserver(() => {
          if (rafId) cancelAnimationFrame(rafId);
          rafId = requestAnimationFrame(reportHeight);
        });
        ro.observe(document.getElementById("orx-widget-root") || document.body);
      }
      setTimeout(reportHeight, 120);
    });
  })();
</script>
</head>
<body>
<div id="orx-widget-root">${opts.code}</div>
</body>
</html>`;
}
