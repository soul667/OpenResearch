import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PAPER_ASSISTANT_POSITION, DEFAULT_PAPER_LAYOUT, PAPER_LAYOUT_LIMITS, PAPER_SAVED_OUTPUT_LIMIT,
  PAPER_STATUSES, appendPaperNoteLines, appendPaperSavedOutput, buildPaperAssistantPrompt, buildPaperGroups,
  firstPaperIn, paperAssistantPositionKey, paperOverviewExcerpt, paperParagraphBlocks, paperStatus,
  parsePaperAssistantPosition, parsePaperInput, parsePaperLayout, preservePendingPaperBodies,
  resolvePaperColumnWidths, serializePaperAssistantPosition, updatePaperListProps,
} from "../src/notes/paperListModel.ts";

const folder = (id, parentId = null, extra = {}) => ({ id, parentId, kind: "folder", title: id, ...extra });
const paper = (id, parentId = null, extra = {}) => ({ id, parentId, kind: "paper", title: id, status: "待读", ...extra });

test("parsePaperInput normalizes bare ids and arXiv / alphaXiv links", () => {
  assert.deepEqual(parsePaperInput("2410.24221"), { title: "arXiv:2410.24221", paperId: "2410.24221" });
  assert.deepEqual(parsePaperInput("2410.24221v3"), { title: "arXiv:2410.24221", paperId: "2410.24221" });
  assert.deepEqual(parsePaperInput("arxiv:2410.24221"), { title: "arXiv:2410.24221", paperId: "2410.24221" });
  assert.deepEqual(parsePaperInput("https://arxiv.org/abs/2410.24221v2"), {
    title: "arXiv:2410.24221",
    paperId: "2410.24221",
    url: "https://arxiv.org/abs/2410.24221v2",
  });
  assert.deepEqual(parsePaperInput("https://www.alphaxiv.org/zh/overview/2410.24221"), {
    title: "arXiv:2410.24221",
    paperId: "2410.24221",
    url: "https://www.alphaxiv.org/zh/overview/2410.24221",
  });
});

test("parsePaperInput keeps surrounding text as the title and defaults to the raw text without an id", () => {
  assert.deepEqual(parsePaperInput("三维场景重建 — https://arxiv.org/abs/2410.24221v2"), {
    title: "三维场景重建",
    paperId: "2410.24221",
    url: "https://arxiv.org/abs/2410.24221v2",
  });
  assert.deepEqual(parsePaperInput("（2410.24221）几何代理重建"), {
    title: "几何代理重建",
    paperId: "2410.24221",
  });
  assert.deepEqual(parsePaperInput("  三维场景重建  "), { title: "三维场景重建" });
  assert.deepEqual(parsePaperInput(""), { title: "" });
});

test("statuses default to 待读 for missing and unknown values", () => {
  assert.deepEqual([...PAPER_STATUSES], ["待读", "在读", "已读", "已归档"]);
  assert.equal(paperStatus(paper("a")), "待读");
  assert.equal(paperStatus({ id: "b", title: "b", status: "在读" }), "在读");
  assert.equal(paperStatus({ id: "c", title: "c", status: "已废弃" }), "待读");
});

test("buildPaperGroups counts read papers over unbounded nesting", () => {
  const items = [
    folder("root"),
    folder("mid", "root"),
    folder("deep", "mid"),
    paper("read", "deep", { status: "已读" }),
    paper("todo", "mid"),
  ];
  const { groups, folderCounts } = buildPaperGroups(items, {});
  assert.equal(groups.length, 1);
  assert.equal(groups[0].root.id, "root");
  assert.equal(groups[0].descendants, 4);
  assert.equal(groups[0].paperCount, 2);
  assert.equal(groups[0].readCount, 1);
  assert.deepEqual(folderCounts.get("root"), { total: 2, read: 1 });
  assert.deepEqual(folderCounts.get("deep"), { total: 1, read: 1 });
  assert.deepEqual(folderCounts.get("todo"), { total: 1, read: 0 });
});

test("buildPaperGroups supports arbitrarily deep folder chains", () => {
  const items = [];
  for (let depth = 0; depth < 40; depth += 1) {
    items.push(folder(`f${depth}`, depth === 0 ? null : `f${depth - 1}`));
  }
  items.push(paper("leaf", "f39", { status: "已读" }));
  const { groups, folderCounts } = buildPaperGroups(items, {});
  assert.equal(groups.length, 1);
  assert.equal(groups[0].descendants, 40);
  assert.deepEqual(folderCounts.get("f0"), { total: 1, read: 1 });
  assert.deepEqual(folderCounts.get("f39"), { total: 1, read: 1 });
});

test("filters keep the ancestor path of deep matches and hide empty folders", () => {
  const items = [
    folder("root"),
    folder("mid", "root"),
    paper("deep", "mid", { status: "已读" }),
    paper("other", "root"),
    folder("empty", "root"),
    folder("lonely"),
  ];
  const all = buildPaperGroups(items, {});
  assert.equal(all.groups.length, 2);
  assert.equal(all.groups.find((group) => group.root.id === "root").visible.has("empty"), true);

  const read = buildPaperGroups(items, { statuses: ["已读"] });
  assert.equal(read.groups.length, 1);
  assert.deepEqual([...read.groups[0].matches], ["deep"]);
  assert.deepEqual([...read.groups[0].visible].sort(), ["deep", "mid", "root"]);
  assert.equal(read.groups[0].paperCount, 2);

  const tagged = buildPaperGroups(items, { tags: ["nope"] });
  assert.equal(tagged.groups.length, 0);
});

test("buildPaperGroups tolerates cycles and orphaned parents", () => {
  const cyclic = buildPaperGroups([folder("a", "b"), folder("b", "a")], {});
  assert.equal(cyclic.groups.length, 1);
  assert.equal(cyclic.groups[0].descendants, 1);

  const orphan = buildPaperGroups([paper("lost", "missing-parent")], {});
  assert.equal(orphan.groups.length, 1);
  assert.equal(orphan.groups[0].root.id, "lost");
});

test("firstPaperIn skips folders and returns the visible root when it is a paper", () => {
  const nested = buildPaperGroups([folder("root"), folder("mid", "root"), paper("leaf", "mid")], {});
  assert.equal(firstPaperIn(nested.groups[0], nested.groups[0].visible)?.id, "leaf");

  const flat = buildPaperGroups([paper("solo")], {});
  assert.equal(firstPaperIn(flat.groups[0], flat.groups[0].visible)?.id, "solo");
  assert.equal(firstPaperIn(undefined, new Set()), undefined);
});

test("parsePaperLayout falls back to defaults and clamps stored fractions", () => {
  assert.deepEqual(parsePaperLayout(""), DEFAULT_PAPER_LAYOUT);
  assert.deepEqual(parsePaperLayout(null), DEFAULT_PAPER_LAYOUT);
  assert.deepEqual(parsePaperLayout("{oops"), DEFAULT_PAPER_LAYOUT);
  assert.deepEqual(parsePaperLayout(JSON.stringify({ left: 0.9, mid: 0.05 })), { left: 0.6, mid: 0.1 });
  assert.deepEqual(parsePaperLayout(JSON.stringify({ left: 0.31, mid: 0.42 })), { left: 0.31, mid: 0.42 });
});

test("resolvePaperColumnWidths keeps every pane usable", () => {
  const wide = resolvePaperColumnWidths({ left: 0.24, mid: 0.3 }, 1000);
  assert.equal(wide.handlesPx, PAPER_LAYOUT_LIMITS.dividerPx * 2);
  assert.equal(wide.leftPx, 240);
  assert.equal(wide.midPx, 300);
  assert.equal(wide.rightPx, 990 - 540);

  const narrow = resolvePaperColumnWidths({ left: 0.5, mid: 0.4 }, 300);
  assert.ok(narrow.leftPx >= 0 && narrow.midPx >= 0 && narrow.rightPx >= 0);
  assert.equal(narrow.leftPx + narrow.midPx + narrow.rightPx, 290);

  const squeezed = resolvePaperColumnWidths({ left: 0.6, mid: 0.6 }, 1000);
  assert.ok(squeezed.rightPx >= PAPER_LAYOUT_LIMITS.minRightPx);
  assert.ok(squeezed.leftPx >= PAPER_LAYOUT_LIMITS.minLeftPx);
  assert.ok(squeezed.midPx >= PAPER_LAYOUT_LIMITS.minMidPx);
});

test("updatePaperListProps rewrites items only", () => {
  const raw = JSON.stringify({ items: [{ id: "a", title: "A" }], context: { noteId: "note_1", blockId: "b1" } });
  const next = JSON.parse(updatePaperListProps(raw, (items) => [...items, { id: "b", title: "B" }]));
  assert.equal(next.items.length, 2);
  assert.deepEqual(next.context, { noteId: "note_1", blockId: "b1" });
  assert.deepEqual(JSON.parse(updatePaperListProps("", (items) => [...items, { id: "c" }])).items, [{ id: "c" }]);
});

test("preservePendingPaperBodies keeps locally typed reading notes during hot sync", () => {
  const baselineBody = [{ id: "b1", type: "paragraph", content: "旧内容" }];
  const draftBody = [...baselineBody, { id: "b2", type: "paragraph", content: "待保存的新内容" }];
  const widget = (bodyBlocks) => ({
    id: "w1",
    type: "widget",
    props: { componentId: "paper-list", propsJson: JSON.stringify({ items: [{ id: "p1", title: "paper", bodyBlocks }] }) },
  });
  const baseline = [widget(baselineBody)];
  const local = [widget(draftBody)];
  const incoming = [widget(baselineBody)];

  const merged = preservePendingPaperBodies(baseline, local, incoming);
  const items = JSON.parse(merged[0].props.propsJson).items;
  assert.deepEqual(items[0].bodyBlocks, draftBody);

  // Unrelated widgets and already-synced bodies pass through untouched.
  const untouched = preservePendingPaperBodies(baseline, baseline, incoming);
  assert.equal(untouched, incoming);
  const other = [{ id: "w1", type: "widget", props: { componentId: "bug-ledger", propsJson: "{}" } }];
  assert.deepEqual(preservePendingPaperBodies(other, other, other), other);
});

// --- Branch 2: multi-level folders, per-level read/total counters, deep filter paths ---

/** 根专题 → 一级文件夹 → 二级子文件夹 → 文献 → 文献延伸子分支 */
function deepTree() {
  return [
    folder("topic"),
    folder("lvl1", "topic", { title: "3D 几何代理" }),
    folder("lvl2", "lvl1", { title: "RGB-D 重建" }),
    paper("p1", "lvl2", { title: "ProxyRecon", paperId: "2410.24221", tags: ["重建"] }),
    paper("p1-abl", "p1", { title: "消融对比：无剪影门控" }),
    paper("p2", "lvl2", { title: "GaussianProxy", tags: ["重建"] }),
    paper("p3", "topic", { title: "灵巧操作综述", tags: ["操作"] }),
  ];
}

test("branch2: folderCounts tally every level of a nested folder/paper tree", () => {
  const { groups, folderCounts } = buildPaperGroups(deepTree(), {});
  assert.equal(groups.length, 1);
  assert.equal(groups[0].root.id, "topic");
  assert.equal(groups[0].descendants, 6);

  // Papers extend under a paper, so the paper branch counts as a leaf of the subtree.
  assert.deepEqual(folderCounts.get("lvl2"), { total: 3, read: 0 });
  assert.deepEqual(folderCounts.get("lvl1"), { total: 3, read: 0 });
  assert.deepEqual(folderCounts.get("topic"), { total: 4, read: 0 });
  assert.deepEqual(folderCounts.get("p1"), { total: 2, read: 0 });
  assert.deepEqual(folderCounts.get("p1-abl"), { total: 1, read: 0 });
  assert.equal(groups[0].paperCount, 4);
  assert.equal(groups[0].readCount, 0);
});

test("branch2: marking a deep paper 已读 moves read/total at every ancestor level", () => {
  const items = deepTree();
  items.find((item) => item.id === "p1-abl").status = "已读";
  const { groups, folderCounts } = buildPaperGroups(items, {});
  assert.deepEqual(folderCounts.get("p1-abl"), { total: 1, read: 1 });
  assert.deepEqual(folderCounts.get("p1"), { total: 2, read: 1 });
  assert.deepEqual(folderCounts.get("lvl2"), { total: 3, read: 1 });
  assert.deepEqual(folderCounts.get("lvl1"), { total: 3, read: 1 });
  assert.deepEqual(folderCounts.get("topic"), { total: 4, read: 1 });
  assert.equal(groups[0].readCount, 1);

  items.find((item) => item.id === "p2").status = "已读";
  const both = buildPaperGroups(items, {});
  assert.deepEqual(both.folderCounts.get("topic"), { total: 4, read: 2 });
  assert.equal(both.groups[0].readCount, 2);
});

test("branch2: a deep filter hit keeps every ancestor folder of the paper branch visible", () => {
  const byTag = buildPaperGroups(deepTree(), { tags: ["操作"] });
  assert.equal(byTag.groups.length, 1);
  assert.deepEqual([...byTag.groups[0].matches], ["p3"]);
  assert.deepEqual([...byTag.groups[0].visible].sort(), ["p3", "topic"]);
  // Counters stay subtree-wide even while filtering.
  assert.equal(byTag.groups[0].paperCount, 4);

  const byStatus = buildPaperGroups(
    deepTree().map((item) => (item.id === "p1-abl" ? { ...item, status: "已读" } : item)),
    { statuses: ["已读"] },
  );
  assert.deepEqual([...byStatus.groups[0].matches], ["p1-abl"]);
  assert.deepEqual([...byStatus.groups[0].visible].sort(), ["lvl1", "lvl2", "p1", "p1-abl", "topic"]);
  // The ancestor folders are reachable but not matched, so their rows stay read-only.
  assert.equal(byStatus.groups[0].matches.has("lvl2"), false);
  // Filtered fallback prefers the matching leaf; without `matches` it is the ancestor paper.
  assert.equal(firstPaperIn(byStatus.groups[0], byStatus.groups[0].visible, byStatus.groups[0].matches)?.id, "p1-abl");
  assert.equal(firstPaperIn(byStatus.groups[0], byStatus.groups[0].visible)?.id, "p1");
});

// ---------------------------------------------------------------------------
// Branch 4: third-pane floating assistant helpers
// ---------------------------------------------------------------------------

test("branch4: the assistant defaults to the bottom-right comfort zone", () => {
  assert.deepEqual(DEFAULT_PAPER_ASSISTANT_POSITION, { x: 0.96, y: 0.88 });
  assert.deepEqual(parsePaperAssistantPosition(null), { x: 0.96, y: 0.88 });
  assert.deepEqual(parsePaperAssistantPosition(""), { x: 0.96, y: 0.88 });
  assert.deepEqual(parsePaperAssistantPosition("not json"), { x: 0.96, y: 0.88 });
  assert.deepEqual(parsePaperAssistantPosition("[1,2]"), { x: 0.96, y: 0.88 });
  assert.deepEqual(parsePaperAssistantPosition('{"x":"a","y":0.5}'), { x: 0.96, y: 0.88 });
});

test("branch4: parsed assistant positions are clamped and survive a round trip", () => {
  assert.deepEqual(parsePaperAssistantPosition('{"x":0.2,"y":0.5}'), { x: 0.2, y: 0.5 });
  assert.deepEqual(parsePaperAssistantPosition('{"x":-3,"y":9}'), { x: 0, y: 1 });
  const position = { x: 0.31, y: 0.62 };
  assert.deepEqual(parsePaperAssistantPosition(serializePaperAssistantPosition(position)), position);
  // Out-of-range writes are clamped by the serializer itself.
  assert.deepEqual(JSON.parse(serializePaperAssistantPosition({ x: 4, y: -1 })), { x: 1, y: 0 });
});

test("branch4: each widget block keeps its own position key", () => {
  assert.equal(
    paperAssistantPositionKey('orx:notes-paper-layout:["note_a","block_a"]'),
    'orx:notes-paper-assistant-pos:orx:notes-paper-layout:["note_a","block_a"]',
  );
  assert.equal(paperAssistantPositionKey(null), "orx:notes-paper-assistant-pos:default");
  assert.equal(paperAssistantPositionKey(undefined), "orx:notes-paper-assistant-pos:default");
});

test("branch4: text lines become standard paragraph blocks", () => {
  let seeded = 0;
  const makeId = () => `id-${(seeded += 1)}`;
  assert.equal(paperParagraphBlocks("   \n\n", makeId), null);
  assert.deepEqual(paperParagraphBlocks("精读速记：复核 2px 剪影容差消融", makeId), [
    {
      id: "id-1",
      type: "paragraph",
      content: [{ type: "text", text: "精读速记：复核 2px 剪影容差消融", styles: {} }],
      children: [],
    },
  ]);
  const two = paperParagraphBlocks("第一行\n\n  第二行  ", makeId);
  assert.equal(two.length, 2);
  assert.equal(two[1].content[0].text, "第二行");
});

test("branch4: appending to notes replaces a lone blank paragraph", () => {
  const makeId = () => "new-block";
  const fresh = [{ id: "blank", type: "paragraph", content: [] }];
  const replaced = appendPaperNoteLines(fresh, "精读速记", makeId);
  assert.equal(replaced.length, 1);
  assert.equal(replaced[0].id, "new-block");
  assert.equal(replaced[0].content[0].text, "精读速记");

  // An empty-string text run counts as blank too.
  const blankText = [{ id: "blank", type: "paragraph", content: [{ type: "text", text: "  ", styles: {} }] }];
  assert.deepEqual(appendPaperNoteLines(blankText, "新段落", makeId).map((b) => b.id), ["new-block"]);

  // A body with real content keeps everything and appends.
  const real = [
    { id: "kept", type: "paragraph", content: [{ type: "text", text: "已有笔记", styles: {} }] },
    { id: "kept-2", type: "bulletListItem", content: [{ type: "text", text: "已有要点", styles: {} }] },
  ];
  const appended = appendPaperNoteLines(real, "追加行", makeId);
  assert.deepEqual(appended.map((b) => b.id), ["kept", "kept-2", "new-block"]);
  assert.equal(appended[0].content[0].text, "已有笔记");

  // Nothing to insert: no write at all.
  assert.equal(appendPaperNoteLines(real, "\n  \n", makeId), null);
  assert.equal(appendPaperNoteLines(undefined, "首个段落", makeId).length, 1);
});

test("branch4: saved outputs are newest-first, deduped and capped", () => {
  let seeded = 0;
  const makeId = () => `out-${(seeded += 1)}`;
  assert.equal(appendPaperSavedOutput([], "   ", makeId), null);

  const first = appendPaperSavedOutput([], "摘要 A", makeId, 1000);
  assert.deepEqual(first, [{ id: "out-1", text: "摘要 A", createdAt: 1000 }]);

  // The same text (even with surrounding whitespace) is never collected twice.
  assert.equal(appendPaperSavedOutput(first, " 摘要 A ", makeId, 2000), null);

  const second = appendPaperSavedOutput(first, "摘要 B", makeId, 2000);
  assert.deepEqual(second.map((entry) => entry.text), ["摘要 B", "摘要 A"]);
  assert.equal(second[0].createdAt, 2000);

  let filled = [];
  for (let index = 0; index < PAPER_SAVED_OUTPUT_LIMIT + 5; index += 1) {
    filled = appendPaperSavedOutput(filled, `摘要 ${index}`, makeId, index);
  }
  assert.equal(filled.length, PAPER_SAVED_OUTPUT_LIMIT);
  assert.equal(filled[0].text, `摘要 ${PAPER_SAVED_OUTPUT_LIMIT + 4}`);
  assert.equal(appendPaperSavedOutput(undefined, "无列表", makeId, 1).length, 1);
});

test("branch4: the overview excerpt strips markdown and caps its length", () => {
  assert.equal(paperOverviewExcerpt(""), "");
  assert.equal(
    paperOverviewExcerpt("## 摘要\n\n本文提出 **三栏** 方法，见 [原文](https://example.com)。"),
    "本文提出 三栏 方法，见 原文。",
  );
  assert.equal(paperOverviewExcerpt("字".repeat(400), 10), `${"字".repeat(10)}…`);
});

test("branch4: the quick-ask prompt carries the paper identity and the question", () => {
  const prompt = buildPaperAssistantPrompt({
    title: "ProxyRecon",
    paperId: "2410.24221",
    summary: "本文提出三栏方法。",
    question: "这篇的消融实验可信吗？",
  });
  assert.equal(
    prompt,
    "关于精读列表中的文献「ProxyRecon」：\narXiv：2410.24221\n导读节选：本文提出三栏方法。\n\n这篇的消融实验可信吗？",
  );
  // Unbound paper / no digest: the prompt degrades to title + question.
  assert.equal(
    buildPaperAssistantPrompt({ title: "Silhouette Gating", question: "值不值得读？" }),
    "关于精读列表中的文献「Silhouette Gating」：\n\n值不值得读？",
  );
  assert.equal(buildPaperAssistantPrompt({ title: "Only title", question: "  " }), "关于精读列表中的文献「Only title」：");
});
