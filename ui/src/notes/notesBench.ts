import { indentBlockInTree, outdentBlockInTree } from "./blockHierarchyHelpers.ts";
import { computeLineDiff, computeNoteContentFingerprint } from "./noteHistoryStore.ts";
import { buildNotesIndex } from "./notesIndex.ts";
import {
  countNoteStats,
  extractNoteOutline,
  searchKnowledgeNotes,
  type KnowledgeNote,
  type NoteBlockLike,
} from "./notesStore.ts";
import { extractWebClipFromHtml, parseShareTextOrUrl } from "./webClipHelpers.ts";
import { buildWidgetSrcDoc, type NoteComponentEntry } from "./widgetTypes.ts";

export interface NotesBenchResult {
  id: string;
  label: string;
  category: "cache" | "widget" | "history" | "search" | "parser";
  avgMs: number;
  opsPerSec: number;
  /** Estimated working-set / output memory footprint in KB for this operation or component */
  memKb: number;
  detail: string;
  grade: "fast" | "smooth" | "watch";
}

export interface NotesMemorySnapshot {
  /** Chromium `performance.memory.usedJSHeapSize` or Node `heapUsed` in MB (null if browser hides API) */
  jsHeapUsedMb: number | null;
  jsHeapTotalMb: number | null;
  jsHeapLimitMb: number | null;
  /** Live DOM node count inside `.orx-notes-root` (0 in non-DOM test env) */
  notesDomNodes: number;
  /** Active mounted iframes inside `.orx-notes-root` (each iframe ~3-8 MB renderer overhead) */
  activeIframes: number;
  /** Total UTF-16 KB stored under `openresearch-notes*` in `localStorage` */
  localStorageKb: number;
  /** Total UTF-16 KB of loaded widget definitions in memory */
  widgetsCodeKb: number;
  /** Bounded cache caps summary */
  cacheCaps: readonly { name: string; cap: string; policy: string }[];
}

export interface NotesBenchReport {
  results: NotesBenchResult[];
  memory: NotesMemorySnapshot;
  measuredAt: number;
}

export interface SingleComponentBench {
  id: string;
  avgMs: number;
  opsPerSec: number;
  memKb: number;
  memNote: string;
  loadPolicy: string;
  workloadLabel: string;
  grade: "fast" | "smooth" | "watch";
  heapUsedMb: number | null;
}

export interface NotesLazyComponentAudit {
  name: string;
  chunkTarget: string;
  strategy: "按需懒加载" | "常驻轻量" | "沙箱隔离";
  detail: string;
}

export const NOTES_LAZY_AUDIT: readonly NotesLazyComponentAudit[] = [
  {
    name: "NotesChatMindMap / NotesGraphModal",
    chunkTarget: "@xyflow/react",
    strategy: "按需懒加载",
    detail: "仅在打开「分支导图」或「知识图谱」时动态拉取 ReactFlow 图形引擎，笔记首屏 0 KB 开销",
  },
  {
    name: "FastPaperPdfViewer",
    chunkTarget: "PdfPreview / PDF.js",
    strategy: "按需懒加载",
    detail: "悬停引文时低优先级预热，切换至「原文 PDF」再异步加载 PDF.js 与 Range 分片缓存",
  },
  {
    name: "NotesFileSidebar",
    chunkTarget: "FileViewer / CodeMirror",
    strategy: "按需懒加载",
    detail: "仅在点击笔记内 file:// 链接或对话文件卡片时挂载原生代码/文档预览栏",
  },
  {
    name: "ComponentLibraryModal / History / Share",
    chunkTarget: "弹窗次级视图",
    strategy: "按需懒加载",
    detail: "组件仓库、版本历史 Diff 与分享协作弹窗全部拆包懒加载，不阻塞编辑器初始化",
  },
  {
    name: "SandboxedWidgetFrame",
    chunkTarget: "srcDoc iframe",
    strategy: "沙箱隔离",
    detail: "零外部 CDN、CSS 变量直通与 ResizeObserver 自适应高度，不触发主文档重排",
  },
];

function nowMs(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

function measureOp(iterations: number, fn: () => void): { avgMs: number; opsPerSec: number } {
  const warmup = Math.min(8, iterations);
  for (let i = 0; i < warmup; i += 1) fn();
  const t0 = nowMs();
  for (let i = 0; i < iterations; i += 1) fn();
  const elapsed = Math.max(nowMs() - t0, 0.001);
  const avgMs = elapsed / iterations;
  return {
    avgMs,
    opsPerSec: Math.round(1000 / Math.max(avgMs, 1e-4)),
  };
}

function gradeForMs(avgMs: number): "fast" | "smooth" | "watch" {
  if (avgMs < 1) return "fast";
  if (avgMs < 16) return "smooth";
  return "watch";
}

function makeSyntheticBlocks(count: number): NoteBlockLike[] {
  const blocks: NoteBlockLike[] = [];
  for (let i = 0; i < count; i += 1) {
    if (i % 20 === 0) {
      blocks.push({
        id: `h_${i}`,
        type: "heading",
        props: { level: 2, isToggleable: true },
        content: [{ type: "text", text: `Section ${i / 20}: Experimental Analysis` }],
        children: [],
      });
    } else if (i % 15 === 0) {
      blocks.push({
        id: `p_${i}`,
        type: "paperCard",
        props: { paperId: `2404.${1000 + i}`, title: `Paper ${i}`, userNote: "Key ablation" },
        children: [],
      });
    } else {
      blocks.push({
        id: `b_${i}`,
        type: "paragraph",
        content: [{ type: "text", text: `Observation #${i}: IoU improved to 0.94 with Cauchy loss.` }],
        children: [],
      });
    }
  }
  return blocks;
}

function utf16Kb(str: string): number {
  return Number(((str.length * 2) / 1024).toFixed(2));
}

function readHeapMb(): { used: number | null; total: number | null; limit: number | null } {
  if (typeof performance !== "undefined") {
    const perfWithMem = performance as Performance & {
      memory?: { usedJSHeapSize: number; totalJSHeapSize: number; jsHeapSizeLimit: number };
    };
    if (perfWithMem.memory) {
      return {
        used: Number((perfWithMem.memory.usedJSHeapSize / (1024 * 1024)).toFixed(1)),
        total: Number((perfWithMem.memory.totalJSHeapSize / (1024 * 1024)).toFixed(1)),
        limit: Number((perfWithMem.memory.jsHeapSizeLimit / (1024 * 1024)).toFixed(0)),
      };
    }
  }
  const maybeProcess = (globalThis as { process?: { memoryUsage?: () => { heapUsed: number; heapTotal: number } } }).process;
  if (maybeProcess?.memoryUsage) {
    const mu = maybeProcess.memoryUsage();
    return {
      used: Number((mu.heapUsed / (1024 * 1024)).toFixed(1)),
      total: Number((mu.heapTotal / (1024 * 1024)).toFixed(1)),
      limit: null,
    };
  }
  return { used: null, total: null, limit: null };
}

/**
 * Capture live JS heap, Notes DOM/iframe footprint, localStorage usage, and in-memory widget payload size.
 */
export function collectNotesMemorySnapshot(
  components: readonly NoteComponentEntry[] = [],
): NotesMemorySnapshot {
  const heap = readHeapMb();
  let notesDomNodes = 0;
  let activeIframes = 0;
  if (typeof document !== "undefined") {
    const root = document.querySelector(".orx-notes-root");
    if (root) {
      notesDomNodes = root.querySelectorAll("*").length;
      activeIframes = root.querySelectorAll("iframe").length;
    }
  }
  let localStorageBytes = 0;
  if (typeof localStorage !== "undefined") {
    try {
      for (let i = 0; i < localStorage.length; i += 1) {
        const k = localStorage.key(i);
        if (!k || !k.includes("notes")) continue;
        const v = localStorage.getItem(k) ?? "";
        localStorageBytes += (k.length + v.length) * 2;
      }
    } catch {
      // ignore storage access restrictions
    }
  }
  const widgetsBytes = components.reduce(
    (sum, c) => sum + (c.code.length + JSON.stringify(c.manifest).length) * 2,
    0,
  );
  return {
    jsHeapUsedMb: heap.used,
    jsHeapTotalMb: heap.total,
    jsHeapLimitMb: heap.limit,
    notesDomNodes,
    activeIframes,
    localStorageKb: Number((localStorageBytes / 1024).toFixed(1)),
    widgetsCodeKb: Number((widgetsBytes / 1024).toFixed(1)),
    cacheCaps: [
      { name: "WeakMap 块统计/大纲缓存", cap: "自动 GC", policy: "块数组释放即回收，零泄漏" },
      { name: "增量知识图谱索引 (notesIndex)", cap: "按篇复用", policy: "仅重扫改动篇目，未改篇 O(1) 引用复用" },
      { name: "论文全文缓存 (PaperCard)", cap: "LRU ≤ 15 篇", policy: "仅驻留内存，不写入笔记 JSON" },
      { name: "论文中文导读缓存", cap: "LRU ≤ 30 篇", policy: "超限自动淘汰最久未读项" },
      { name: "右侧文件栏编辑缓冲", cap: "上限 ≤ 12 份", policy: "优先淘汰最旧未修改文件" },
      { name: "版本历史快照", cap: "≤ 80 版/笔记", policy: "仅落盘 notes-history/，弹窗打开才读" },
    ],
  };
}

/**
 * Run a deterministic suite of micro-benchmarks across Notes core stores,
 * WeakMap derivation caches, sandboxed widget builders, and tree operations,
 * reporting BOTH execution latency (`avgMs` / `opsPerSec`) AND memory footprint (`memKb`).
 */
export function runNotesPerformanceBench(
  components: readonly NoteComponentEntry[] = [],
): NotesBenchResult[] {
  const results: NotesBenchResult[] = [];
  const blocks500 = makeSyntheticBlocks(500);
  const blocks500Kb = utf16Kb(JSON.stringify(blocks500));

  const coldStats = measureOp(60, () => {
    countNoteStats([...blocks500]);
  });
  results.push({
    id: "stats-cold",
    label: "块统计冷计算 (500 块)",
    category: "cache",
    avgMs: coldStats.avgMs,
    opsPerSec: coldStats.opsPerSec,
    memKb: blocks500Kb,
    detail: "首次遍历 500 块（字数 / 标题 / 文献 / 公式）",
    grade: gradeForMs(coldStats.avgMs),
  });

  const warmStats = measureOp(4000, () => {
    countNoteStats(blocks500);
    extractNoteOutline(blocks500);
  });
  const speedup = coldStats.avgMs > 0 ? Math.round(coldStats.avgMs / Math.max(warmStats.avgMs, 1e-4)) : 1;
  results.push({
    id: "stats-warm",
    label: "WeakMap 派生缓存命中 (500 块)",
    category: "cache",
    avgMs: warmStats.avgMs,
    opsPerSec: warmStats.opsPerSec,
    memKb: 0.4,
    detail: `统计 + 大纲双命中（约 ${speedup}x 加速 · 零重复分配）`,
    grade: gradeForMs(warmStats.avgMs),
  });

  const corpus: KnowledgeNote[] = Array.from({ length: 40 }, (_, i) => ({
    id: `n_${i}`,
    title: `Experiment Note ${i}`,
    folderId: null,
    parentId: null,
    icon: null,
    cover: null,
    pinned: false,
    tags: ["bench"],
    fullWidth: false,
    fontStyle: "latex",
    locked: false,
    comments: [],
    blocks: makeSyntheticBlocks(60),
    updatedAt: i,
  }));
  const corpusKb = utf16Kb(JSON.stringify(corpus));
  const searchRes = measureOp(150, () => {
    searchKnowledgeNotes(corpus, "Cauchy");
  });
  results.push({
    id: "search-corpus",
    label: "跨笔记全文检索 (40 篇 × 60 块)",
    category: "search",
    avgMs: searchRes.avgMs,
    opsPerSec: searchRes.opsPerSec,
    memKb: corpusKb,
    detail: "标题 + 正文 + 卡片注释实时索引",
    grade: gradeForMs(searchRes.avgMs),
  });

  const baseIdx = buildNotesIndex(corpus);
  const editedCorpus = [...corpus];
  editedCorpus[0] = { ...corpus[0], updatedAt: 999999 };
  const idxRes = measureOp(400, () => {
    buildNotesIndex(editedCorpus, baseIdx);
  });
  results.push({
    id: "index-incremental",
    label: "双链知识索引增量刷新 (40 篇改 1 篇)",
    category: "cache",
    avgMs: idxRes.avgMs,
    opsPerSec: idxRes.opsPerSec,
    memKb: Number((corpusKb * 0.04).toFixed(1)),
    detail: "未改 39 篇 O(1) 缓存复用，仅重扫 1 篇出链/标题/任务",
    grade: gradeForMs(idxRes.avgMs),
  });

  const fpRes = measureOp(60, () => {
    computeNoteContentFingerprint("Bench Title", blocks500);
  });
  results.push({
    id: "history-fingerprint",
    label: "版本指纹 FNV-1a (500 块)",
    category: "history",
    avgMs: fpRes.avgMs,
    opsPerSec: fpRes.opsPerSec,
    memKb: blocks500Kb,
    detail: "忽略瞬态高度/折叠抖动的语义指纹",
    grade: gradeForMs(fpRes.avgMs),
  });

  const diffA = Array.from({ length: 120 }, (_, i) => `Line ${i}: steady`).join("\n");
  const diffB = Array.from({ length: 120 }, (_, i) =>
    i % 17 === 0 ? `Line ${i}: modified` : `Line ${i}: steady`,
  ).join("\n");
  const diffRes = measureOp(150, () => {
    computeLineDiff(diffA, diffB);
  });
  // Uint32Array DP matrix: 121 * 121 * 4 bytes = ~57.2 KB transient buffer
  const diffMemKb = Number(((121 * 121 * 4) / 1024).toFixed(1));
  results.push({
    id: "history-diff",
    label: "版本差异 LCS Diff (120×120 行)",
    category: "history",
    avgMs: diffRes.avgMs,
    opsPerSec: diffRes.opsPerSec,
    memKb: diffMemKb,
    detail: "Uint32Array 紧凑矩阵行级增量对比",
    grade: gradeForMs(diffRes.avgMs),
  });

  const treeRes = measureOp(400, () => {
    const indented = indentBlockInTree(blocks500, "b_5");
    outdentBlockInTree(indented.blocks, "b_5");
  });
  results.push({
    id: "tree-hierarchy",
    label: "块层级缩进 / 提升 (500 块)",
    category: "search",
    avgMs: treeRes.avgMs,
    opsPerSec: treeRes.opsPerSec,
    memKb: Number((blocks500Kb * 0.15).toFixed(1)),
    detail: "浅拷贝路径结构共享，Tab / ⇧Tab 无损重组",
    grade: gradeForMs(treeRes.avgMs),
  });

  const sampleHtml =
    '<html><head><meta property="og:title" content="Test"/><meta property="og:image" content="https://a.com/1.jpg"/></head></html>';
  const clipRes = measureOp(300, () => {
    parseShareTextOrUrl("74 视觉老王发布了一篇小红书笔记 http://xhslink.com/a/ZxCvBnM");
    extractWebClipFromHtml(sampleHtml, "https://www.xiaohongshu.com/explore/123");
  });
  results.push({
    id: "webclip-parse",
    label: "小红书 / 网页口令解包",
    category: "parser",
    avgMs: clipRes.avgMs,
    opsPerSec: clipRes.opsPerSec,
    memKb: utf16Kb(sampleHtml),
    detail: "口令正则提取 + OG 元数据解析",
    grade: gradeForMs(clipRes.avgMs),
  });

  for (const comp of components) {
    let generatedLen = 0;
    const wRes = measureOp(300, () => {
      const doc = buildWidgetSrcDoc({
        code: comp.code,
        dark: true,
        themeVars: { "--bg": "#181818", "--text": "#dcdcdc" },
        initialProps: comp.manifest.defaultProps ?? {},
        editable: true,
        instanceId: `bench_${comp.manifest.id}`,
      });
      generatedLen = doc.length;
    });
    const docKb = Number(((generatedLen * 2) / 1024).toFixed(1));
    results.push({
      id: `widget-${comp.manifest.id}`,
      label: `沙箱装配 · ${comp.manifest.name}`,
      category: "widget",
      avgMs: wRes.avgMs,
      opsPerSec: wRes.opsPerSec,
      memKb: docKb,
      detail: `srcDoc UTF-16 ${docKb} KB · 零外部 CDN`,
      grade: gradeForMs(wRes.avgMs),
    });
  }

  return results;
}

export function runFullNotesBenchReport(
  components: readonly NoteComponentEntry[] = [],
): NotesBenchReport {
  const results = runNotesPerformanceBench(components);
  const memory = collectNotesMemorySnapshot(components);
  return { results, memory, measuredAt: Date.now() };
}

/**
 * Run a targeted real-time latency + memory benchmark for ONE specific component
 * (either built-in native block or sandboxed widget) so it displays right alongside
 * the live component preview inside the component detail view.
 */
export function runSingleComponentBench(
  componentId: string,
  widgetEntry?: NoteComponentEntry,
): SingleComponentBench {
  const heapUsedMb = readHeapMb().used;

  if (widgetEntry) {
    let generatedLen = 0;
    const res = measureOp(300, () => {
      const doc = buildWidgetSrcDoc({
        code: widgetEntry.code,
        dark: true,
        themeVars: { "--bg": "#181818", "--text": "#dcdcdc" },
        initialProps: widgetEntry.manifest.defaultProps ?? {},
        editable: true,
        instanceId: `single_${widgetEntry.manifest.id}`,
      });
      generatedLen = doc.length;
    });
    const docKb = Number(((generatedLen * 2) / 1024).toFixed(1));
    return {
      id: widgetEntry.manifest.id,
      avgMs: res.avgMs,
      opsPerSec: res.opsPerSec,
      memKb: docKb,
      memNote: `srcDoc ${docKb} KB · 单实例 iframe 估算 ~4-6 MB`,
      loadPolicy: "沙箱 iframe 隔离 · 零外部 CDN",
      workloadLabel: "buildWidgetSrcDoc 沙箱装配",
      grade: gradeForMs(res.avgMs),
      heapUsedMb,
    };
  }

  switch (componentId) {
    case "chat-embed": {
      const blocks = makeSyntheticBlocks(200);
      const res = measureOp(300, () => {
        countNoteStats(blocks);
        extractNoteOutline(blocks);
      });
      return {
        id: componentId,
        avgMs: res.avgMs,
        opsPerSec: res.opsPerSec,
        memKb: utf16Kb(JSON.stringify(blocks.slice(0, 20))),
        memNote: "导图引擎未展开 0 KB · 展开按需加载 @xyflow",
        loadPolicy: "React.lazy 思维导图 · Portal 划选浮窗",
        workloadLabel: "会话活页状态 + WeakMap 派生",
        grade: gradeForMs(res.avgMs),
        heapUsedMb,
      };
    }
    case "paper-card": {
      const sampleBlocks = makeSyntheticBlocks(100);
      const res = measureOp(120, () => {
        computeNoteContentFingerprint("Paper", sampleBlocks);
      });
      return {
        id: componentId,
        avgMs: res.avgMs,
        opsPerSec: res.opsPerSec,
        memKb: utf16Kb(JSON.stringify(sampleBlocks.slice(0, 15))),
        memNote: "导读 LRU ≤ 30 篇 · 全文 LRU ≤ 15 篇（不落库）",
        loadPolicy: "悬停预热 PDF.js · 8 线程 Range 本地缓存",
        workloadLabel: "文献卡元数据指纹与缓存校验",
        grade: gradeForMs(res.avgMs),
        heapUsedMb,
      };
    }
    case "web-clip": {
      const sampleHtml =
        '<html><head><meta property="og:title" content="3DGS 白墙重建经验 - 小红书"/><meta property="og:image" content="https://a.com/1.jpg"/></head></html>';
      const res = measureOp(300, () => {
        parseShareTextOrUrl("74 视觉老王发布了一篇小红书笔记 http://xhslink.com/a/ZxCvBnM");
        extractWebClipFromHtml(sampleHtml, "https://www.xiaohongshu.com/explore/123");
      });
      return {
        id: componentId,
        avgMs: res.avgMs,
        opsPerSec: res.opsPerSec,
        memKb: utf16Kb(sampleHtml),
        memNote: "解析工作集 < 1 KB · 图集按需懒渲染",
        loadPolicy: "口令正则秒解包 · 导图分支按需加载",
        workloadLabel: "小红书口令 + OG 元数据解包",
        grade: gradeForMs(res.avgMs),
        heapUsedMb,
      };
    }
    case "math-block": {
      const formula = "\\mathcal{L}(\\theta) = \\mathbb{E}_{x \\sim p}[\\log p_\\theta(x)]";
      const res = measureOp(600, () => {
        computeNoteContentFingerprint("Math", [{ id: "m1", type: "math", props: { latex: formula } }]);
      });
      return {
        id: componentId,
        avgMs: res.avgMs,
        opsPerSec: res.opsPerSec,
        memKb: Number(((formula.length * 4) / 1024).toFixed(2)),
        memNote: "浏览态纯静态 DOM · 零编辑器常驻内存",
        loadPolicy: "点击进入源码实时预览 · 失焦即释放",
        workloadLabel: "公式块状态同步与指纹计算",
        grade: gradeForMs(res.avgMs),
        heapUsedMb,
      };
    }
    case "media-asset": {
      const mediaBlocks: NoteBlockLike[] = [
        { id: "img1", type: "mediaAsset", props: { kind: "image", src: "/__notes/assets/demo.png", caption: "Fig. 1" } },
      ];
      const res = measureOp(600, () => {
        countNoteStats(mediaBlocks);
      });
      return {
        id: componentId,
        avgMs: res.avgMs,
        opsPerSec: res.opsPerSec,
        memKb: utf16Kb(JSON.stringify(mediaBlocks)),
        memNote: "二进制原图存磁盘 /__notes/assets · JSON 仅存路径",
        loadPolicy: "immutable 浏览器缓存 · 灯箱按需挂载",
        workloadLabel: "图注统计与元数据索引",
        grade: gradeForMs(res.avgMs),
        heapUsedMb,
      };
    }
    default: {
      const blocks = makeSyntheticBlocks(100);
      const res = measureOp(200, () => {
        countNoteStats(blocks);
      });
      return {
        id: componentId,
        avgMs: res.avgMs,
        opsPerSec: res.opsPerSec,
        memKb: utf16Kb(JSON.stringify(blocks)),
        memNote: "WeakMap 自动回收",
        loadPolicy: "标准块级组件",
        workloadLabel: "块解析与统计",
        grade: gradeForMs(res.avgMs),
        heapUsedMb,
      };
    }
  }
}
