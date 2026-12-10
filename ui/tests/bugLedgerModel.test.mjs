import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BUG_LAYOUT_LIMITS, BUG_STATUSES, DEFAULT_BUG_LAYOUT, bugStatus, buildBugGroups, hasBugFilters, matchesBugFilters, parseBugLayout, preservePendingTaskBodies, resolveBugColumnWidths,
  BUG_MINDMAP_HUB_ID, DEFAULT_BUG_VIEW_STATE, buildBugMindMapGraph, navigateBugMindMap, nextBugWorkflowStatus,
  parseBugViewState, serializeBugViewState, summarizeBugTags, toggleBugTagFilter,
} from "../src/notes/bugLedgerModel.ts";

const issue = (id, parentId, extra = {}) => ({
  id,
  parentId,
  title: id,
  status: "待处理",
  ...extra,
});

test("descendants counts only child tasks", () => {
  const issues = [issue("root", null), ...["a", "b", "c", "d"].map((id) => issue(id, "root"))];
  const { groups } = buildBugGroups(issues, {});
  assert.equal(groups.length, 1);
  assert.equal(groups[0].descendants, 4);
});

test("fixed count excludes the root and priorities order unfixed tasks", () => {
  const issues = [
    issue("root", null, { priority: "low" }),
    issue("a", "root", { status: "已修复" }),
    issue("b", "root", { priority: "urgent" }),
  ];
  const { groups } = buildBugGroups(issues, {});
  assert.equal(groups[0].descendants, 2);
  assert.equal(groups[0].fixed, 1);
  assert.equal(groups[0].tree.children[0].issue.id, "b");
});

test("statuses are the Notion-style tags and unknown values default to todo", () => {
  assert.deepEqual([...BUG_STATUSES], ["待处理", "进行中", "已修复", "已归档"]);
  assert.equal(bugStatus({ id: "a", title: "a", status: "进行中" }), "进行中");
  assert.equal(bugStatus({ id: "b", title: "b", status: "已取消" }), "待处理");
  assert.equal(bugStatus({ id: "c", title: "c" }), "待处理");
});

test("archived tasks are visible by default and archived is an ordinary status filter", () => {
  const issues = [
    issue("root", null),
    issue("a", "root", { status: "已归档" }),
    issue("b", "root", { status: "已修复" }),
    issue("c", "root", { status: "进行中" }),
  ];
  const def = buildBugGroups(issues, {});
  assert.equal(def.groups[0].matches.has("a"), true);
  assert.equal(def.groups[0].matches.has("b"), true);
  assert.equal(def.groups[0].matches.has("c"), true);

  const archived = buildBugGroups(issues, { statuses: ["已归档"] });
  assert.equal(archived.groups[0].matches.has("a"), true);
  assert.equal(archived.groups[0].matches.has("b"), false);
  assert.equal(archived.groups[0].matches.has("c"), false);

  const openTasks = [issue("root", null), issue("a", "root", { status: "已归档" }), issue("c", "root", { status: "进行中" })];
  const open = buildBugGroups(openTasks, { statuses: ["待处理", "进行中"] });
  assert.equal(open.groups[0].fixed, 0);
  assert.equal(open.groups[0].matches.has("a"), false);
  assert.equal(open.groups[0].matches.has("c"), true);
});

test("statuses OR within the category", () => {
  const a = issue("a", null, { status: "待处理" });
  const b = issue("b", null, { status: "进行中" });
  const c = issue("c", null, { status: "已修复" });
  assert.equal(matchesBugFilters(a, { statuses: ["待处理", "进行中"] }), true);
  assert.equal(matchesBugFilters(b, { statuses: ["待处理", "进行中"] }), true);
  assert.equal(matchesBugFilters(c, { statuses: ["待处理", "进行中"] }), false);
});

test("priorities OR within the category with an unset choice", () => {
  const high = issue("a", null, { priority: "high" });
  const low = issue("b", null, { priority: "low" });
  const plain = issue("c", null);
  assert.equal(matchesBugFilters(high, { priorities: ["high", "low"] }), true);
  assert.equal(matchesBugFilters(low, { priorities: ["high", "low"] }), true);
  assert.equal(matchesBugFilters(plain, { priorities: ["high", "low"] }), false);
  assert.equal(matchesBugFilters(plain, { priorities: ["unset"] }), true);
  assert.equal(matchesBugFilters(high, { priorities: ["unset"] }), false);
});

test("tags OR within the category with an untagged choice", () => {
  const tagged = issue("a", null, { tags: ["x", "y"] });
  const other = issue("b", null, { tags: ["z"] });
  const plain = issue("c", null, { tags: [] });
  assert.equal(matchesBugFilters(tagged, { tags: ["x", "z"] }), true);
  assert.equal(matchesBugFilters(other, { tags: ["x", "z"] }), true);
  assert.equal(matchesBugFilters(tagged, { tags: ["z"] }), false);
  assert.equal(matchesBugFilters(plain, { tags: [null] }), true);
  assert.equal(matchesBugFilters(tagged, { tags: [null] }), false);
  assert.equal(matchesBugFilters(other, { tags: [null, "z"] }), true);
  assert.equal(matchesBugFilters(plain, { tags: ["x", "z"] }), false);
});

test("a real tag named untagged never collides with the no-tags sentinel", () => {
  const literal = issue("a", null, { tags: ["untagged"] });
  const plain = issue("b", null, { tags: [] });
  // The real tag only matches when it is explicitly selected.
  assert.equal(matchesBugFilters(literal, { tags: ["untagged"] }), true);
  assert.equal(matchesBugFilters(literal, { tags: [null] }), false);
  assert.equal(matchesBugFilters(plain, { tags: ["untagged"] }), false);
  // The no-tags sentinel only matches genuinely tagless tasks.
  assert.equal(matchesBugFilters(plain, { tags: [null] }), true);
  assert.equal(matchesBugFilters(literal, { tags: [null] }), false);
  // Mixed selection ORs the real tag with the sentinel.
  assert.equal(matchesBugFilters(literal, { tags: [null, "untagged"] }), true);
  assert.equal(matchesBugFilters(plain, { tags: [null, "untagged"] }), true);
  assert.equal(matchesBugFilters(issue("c", null, { tags: ["z"] }), { tags: [null, "untagged"] }), false);
});

test("filters AND across status, priority and tag categories", () => {
  const issues = [
    issue("root", null, { tags: ["x"], priority: "high" }),
    issue("a", "root", { tags: ["x"] }),
    issue("b", "root", { status: "已修复", priority: "low" }),
    issue("c", "root", { status: "已归档", tags: ["x"], priority: "high" }),
  ];
  const { groups } = buildBugGroups(issues, { statuses: ["待处理", "已归档"], tags: ["x"], priorities: ["high"] });
  assert.equal(groups.length, 1);
  assert.equal(groups[0].matches.has("root"), true);
  assert.equal(groups[0].matches.has("a"), false);
  assert.equal(groups[0].matches.has("b"), false);
  assert.equal(groups[0].matches.has("c"), true);
});

test("a selected status hides a task outside it but keeps parent visibility for matching children", () => {
  const issues = [
    issue("root", null, { status: "已归档" }),
    issue("a", "root", { status: "待处理" }),
  ];
  const { groups } = buildBugGroups(issues, { statuses: ["待处理"] });
  assert.equal(groups.length, 1);
  assert.equal(groups[0].matches.has("root"), false);
  assert.equal(groups[0].matches.has("a"), true);
  assert.equal(groups[0].visible.has("root"), true);
  assert.equal(groups[0].visible.has("a"), true);
});

test("stored statuses are preserved verbatim and unknown statuses default to 待处理", () => {
  const kept = issue("a", null, { status: "已归档" });
  assert.equal(matchesBugFilters(kept, { statuses: ["已归档"] }), true);
  assert.equal(matchesBugFilters(kept, {}), true);
  const unknown = issue("b", null, { status: "已取消" });
  assert.equal(matchesBugFilters(unknown, { statuses: ["待处理"] }), true);
  assert.equal(matchesBugFilters(unknown, { statuses: ["已归档"] }), false);
});

test("hasBugFilters only reports active multiselect categories", () => {
  assert.equal(hasBugFilters({}), false);
  assert.equal(hasBugFilters({ statuses: [], priorities: [], tags: [] }), false);
  assert.equal(hasBugFilters({ statuses: ["进行中"] }), true);
  assert.equal(hasBugFilters({ tags: ["x"] }), true);
  assert.equal(hasBugFilters({ tags: [null] }), true);
  assert.equal(hasBugFilters({ priorities: ["unset"] }), true);
});
test("bug layout parses fractions and falls back for missing or corrupt storage", () => {
  assert.deepEqual(parseBugLayout(""), DEFAULT_BUG_LAYOUT);
  assert.deepEqual(parseBugLayout("not json"), DEFAULT_BUG_LAYOUT);
  assert.deepEqual(parseBugLayout(null), DEFAULT_BUG_LAYOUT);
  assert.deepEqual(parseBugLayout('{"left":0.34,"mid":0.22}'), { left: 0.34, mid: 0.22 });
  assert.deepEqual(parseBugLayout('{"left":0.01,"mid":0.99}'), { left: 0.1, mid: 0.6 });
  assert.deepEqual(parseBugLayout('{"left":"bad","mid":0.2}'), DEFAULT_BUG_LAYOUT);
});

test("bug layout resolves pixel widths and keeps all three panes usable", () => {
  const wide = resolveBugColumnWidths({ left: 0.28, mid: 0.3 }, 1200);
  assert.equal(wide.handlesPx, BUG_LAYOUT_LIMITS.dividerPx * 2);
  assert.equal(wide.leftPx + wide.midPx + wide.rightPx + wide.handlesPx, 1200);
  assert.equal(wide.leftPx, 336);
  assert.equal(wide.midPx, 360);
  assert.equal(wide.rightPx, 494);

  const clamped = resolveBugColumnWidths({ left: 0.01, mid: 0.01 }, 900);
  assert.equal(clamped.leftPx, BUG_LAYOUT_LIMITS.minLeftPx);
  assert.equal(clamped.midPx, BUG_LAYOUT_LIMITS.minMidPx);
  assert.equal(clamped.rightPx, 900 - 10 - 120 - 132);

  const narrow = resolveBugColumnWidths({ left: 0.4, mid: 0.4 }, 400);
  assert.equal(narrow.leftPx + narrow.midPx + narrow.rightPx + narrow.handlesPx, 400);
  assert.ok(narrow.leftPx >= 0 && narrow.midPx >= 0 && narrow.rightPx >= 0);
});

test("a remote task refresh keeps unsaved body text and merges other task changes", () => {
  const body = (text) => [{ id: "body", type: "paragraph", content: text }];
  const ledger = (issues) => ({
    id: "ledger", type: "widget", props: {
      componentId: "bug-ledger", propsJson: JSON.stringify({ issues }),
    },
  });
  const root = issue("root", null);
  const child = issue("child", "root", { bodyBlocks: body("before") });
  const baseline = [ledger([root, child])];
  const local = [ledger([root, { ...child, bodyBlocks: body("local typing") }])];
  const remoteRoot = { ...root, title: "Renamed remotely" };
  const remoteChild = { ...child, status: "进行中" };
  const incoming = [ledger([remoteRoot, remoteChild])];

  const merged = preservePendingTaskBodies(baseline, local, incoming);
  assert.deepEqual(merged, [ledger([remoteRoot, { ...remoteChild, bodyBlocks: body("local typing") }])]);
  assert.equal(preservePendingTaskBodies(local, local, incoming), incoming);
  const removed = [ledger([remoteRoot])];
  assert.equal(preservePendingTaskBodies(baseline, local, removed), removed);
});

test("view state defaults for missing, corrupt, and non-object storage", () => {
  for (const raw of [undefined, null, "", "{", "null", "[]", "true", '"mindmap"']) {
    const state = parseBugViewState(raw);
    assert.deepEqual(state, DEFAULT_BUG_VIEW_STATE);
    assert.notEqual(state, DEFAULT_BUG_VIEW_STATE);
  }
});

test("view state validates fields independently without coercion", () => {
  assert.deepEqual(parseBugViewState('{"mode":"timeline","scope":"focused","inspectorOpen":0,"canvasPct":"0.5","spotlightOpen":"true"}'), {
    ...DEFAULT_BUG_VIEW_STATE, scope: "focused",
  });
  assert.deepEqual(parseBugViewState('{"mode":"mindmap","scope":"invalid","canvasPct":1e999,"inspectorOpen":false,"spotlightOpen":true}'), {
    ...DEFAULT_BUG_VIEW_STATE, mode: "mindmap", inspectorOpen: false, spotlightOpen: true,
  });
});

test("view state clamps canvas proportions and serializes normalized partial state", () => {
  assert.equal(parseBugViewState('{"canvasPct":0}').canvasPct, 0.35);
  assert.equal(parseBugViewState('{"canvasPct":1}').canvasPct, 0.82);
  assert.deepEqual(JSON.parse(serializeBugViewState({ mode: "mindmap", canvasPct: 1 })), {
    ...DEFAULT_BUG_VIEW_STATE, mode: "mindmap", canvasPct: 0.82,
  });
  assert.equal(JSON.parse(serializeBugViewState({ canvasPct: NaN })).canvasPct, 0.62);
  const state = { mode: "mindmap", scope: "focused", inspectorOpen: false, canvasPct: 0.54, spotlightOpen: true };
  assert.deepEqual(parseBugViewState(serializeBugViewState(state)), state);
});

test("tag summaries normalize and deduplicate tags per issue, in locale order", () => {
  assert.deepEqual(summarizeBugTags([
    issue("a", null, { tags: [" zebra", "alpha", "alpha ", "", 42] }),
    issue("b", null, { tags: ["alpha"], status: "进行中" }),
    issue("c", null, { tags: ["zebra"], status: "已修复" }),
    issue("d", null, { tags: ["alpha"], status: "已归档" }),
    issue("e", null, { tags: ["Alpha"], status: "unknown" }),
  ]), [
    { tag: "alpha", label: "alpha", count: 3, openCount: 2 },
    { tag: "zebra", label: "zebra", count: 2, openCount: 1 },
    { tag: "Alpha", label: "Alpha", count: 1, openCount: 1 },
  ].sort((a, b) => a.tag.localeCompare(b.tag)));
});

test("tag summaries append genuine tagless tasks separately from literal untagged", () => {
  assert.deepEqual(summarizeBugTags([
    issue("literal", null, { tags: ["untagged"] }),
    issue("plain", null),
    issue("whitespace", null, { tags: ["  "], status: "已归档" }),
  ]), [
    { tag: "untagged", label: "untagged", count: 1, openCount: 1 },
    { tag: null, label: "无标签", count: 2, openCount: 1 },
  ]);
  assert.deepEqual(summarizeBugTags([]), []);
});

test("tag toggles preserve other filter categories and the original selection", () => {
  const filters = Object.freeze({ statuses: ["进行中"], priorities: ["high"], tags: Object.freeze(["x"]) });
  const next = toggleBugTagFilter(filters, "y");
  assert.deepEqual(next.tags, ["x", "y"]);
  assert.deepEqual(filters.tags, ["x"]);
  assert.equal(next.statuses, filters.statuses);
  assert.equal(next.priorities, filters.priorities);
  assert.deepEqual(toggleBugTagFilter(next, "x").tags, ["y"]);
});

test("tag toggles never conflate null and the real untagged tag", () => {
  const both = toggleBugTagFilter(toggleBugTagFilter({}, null), "untagged");
  assert.deepEqual(both.tags, [null, "untagged"]);
  assert.deepEqual(toggleBugTagFilter(both, "untagged").tags, [null]);
  const literal = toggleBugTagFilter(both, null);
  assert.deepEqual(literal.tags, ["untagged"]);
  assert.equal(hasBugFilters(toggleBugTagFilter(literal, "untagged")), false);
});

test("workflow cycles the three active states and restarts archived or unknown tasks", () => {
  assert.deepEqual([...BUG_STATUSES, "unknown", undefined].map(nextBugWorkflowStatus), [
    "进行中", "已修复", "待处理", "待处理", "待处理", "待处理",
  ]);
});

const nodeById = (graph, id) => graph.nodes.find((node) => node.id === id);
const stats = (totalVisibleTasks, matchedTasks, openTasks, inProgressTasks, fixedTasks) => ({
  totalVisibleTasks, matchedTasks, openTasks, inProgressTasks, fixedTasks,
});

const mindMapIssues = () => [
  issue("one", null, { status: "已修复" }),
  issue("branch", "one", { status: "已修复" }),
  issue("done", "one", { status: "已修复" }),
  issue("todo", "branch", { tags: [" alpha ", "alpha"], priority: "high" }),
  issue("doing", "branch", { status: "进行中", tags: ["beta"], priority: "high" }),
  issue("two", null, { status: "已归档" }),
  issue("other", "two", { status: "已修复" }),
];

test("empty and fully filtered mind maps clear focus and stats", () => {
  const empty = { nodes: [], edges: [], focusedRootId: null, stats: stats(0, 0, 0, 0, 0) };
  assert.deepEqual(buildBugMindMapGraph([], {}, { focusedRootId: "missing" }), empty);
  assert.deepEqual(buildBugMindMapGraph(mindMapIssues(), { tags: ["missing"] }), empty);
});

test("a single visible root starts at depth zero, without a hub", () => {
  const root = issue("root", "missing-parent", { status: "unknown" });
  const graph = buildBugMindMapGraph([root], {});
  assert.deepEqual(nodeById(graph, "root"), {
    id: "root", kind: "task", rootId: "root", parentId: null, depth: 0, x: 0, y: 46,
    title: "root", status: "待处理", priority: undefined, tags: [], matched: true, onOpenPath: true,
    totalSubtreeCount: 0, fixedSubtreeCount: 0, visibleChildCount: 0, hiddenDescendantCount: 0, folded: false, issue: root,
  });
  assert.equal(graph.focusedRootId, "root");
  assert.equal(graph.nodes.length, 1);
  assert.deepEqual(graph.edges, []);
});

test("all scope preserves list root order and places a hub between root centers", () => {
  const graph = buildBugMindMapGraph(mindMapIssues(), {}, { focusedRootId: "two" });
  const hub = nodeById(graph, BUG_MINDMAP_HUB_ID);
  const roots = graph.nodes.filter((node) => node.parentId === hub.id);
  assert.deepEqual(roots.map(({ id, depth, x, y }) => [id, depth, x, y]), [["one", 1, 276, 161], ["two", 1, 276, 354]]);
  assert.deepEqual([hub.title, hub.depth, hub.x, hub.y], ["任务总图", 0, 0, (161 + 354) / 2]);
  assert.equal(graph.focusedRootId, "two");
  assert.equal(hub.totalSubtreeCount, 7);
  assert.equal(hub.fixedSubtreeCount, 4);
  assert.equal(hub.onOpenPath, true);
  assert.deepEqual(graph.edges.filter(({ source }) => source === hub.id), [
    { id: `e-${hub.id}-one`, source: hub.id, target: "one", rootId: "one", onOpenPath: true, targetMatched: true, targetStatus: "已修复" },
    { id: `e-${hub.id}-two`, source: hub.id, target: "two", rootId: "two", onOpenPath: false, targetMatched: true, targetStatus: "已归档" },
  ]);
});

test("focused scope includes only the requested root tree and its own stats", () => {
  const graph = buildBugMindMapGraph(mindMapIssues(), {}, { scope: "focused", focusedRootId: "two" });
  assert.deepEqual(graph.nodes.map(({ id, depth, x }) => [id, depth, x]), [["two", 0, 0], ["other", 1, 276]]);
  assert.equal(graph.focusedRootId, "two");
  assert.deepEqual(graph.stats, stats(2, 2, 0, 0, 1));
});

test("focus falls back to the first list group when the requested root is filtered out", () => {
  const graph = buildBugMindMapGraph(mindMapIssues(), { tags: ["alpha"] }, { scope: "focused", focusedRootId: "two" });
  assert.equal(graph.focusedRootId, "one");
  assert.deepEqual(graph.nodes.map(({ id }) => id), ["one", "branch", "todo"]);
  assert.equal(graph.nodes[0].depth, 0);
});

test("graph visibility and match flags mirror list filters, including unmatched ancestor paths", () => {
  const issues = mindMapIssues();
  const filters = { statuses: ["进行中", "待处理"], tags: ["alpha", null], priorities: ["high"] };
  const { groups: [group] } = buildBugGroups(issues, filters);
  const graph = buildBugMindMapGraph(issues, filters);
  assert.deepEqual(new Set(graph.nodes.map(({ id }) => id)), group.visible);
  assert.deepEqual(new Set(graph.nodes.filter(({ matched }) => matched).map(({ id }) => id)), group.matches);
  const task = nodeById(graph, "todo");
  assert.deepEqual([task.tags, task.priority, task.issue], [["alpha"], "high", issues.find(({ id }) => id === "todo")]);
  assert.deepEqual(graph.edges, [
    { id: "e-one-branch", source: "one", target: "branch", rootId: "one", onOpenPath: true, targetMatched: false, targetStatus: "已修复" },
    { id: "e-branch-todo", source: "branch", target: "todo", rootId: "one", onOpenPath: true, targetMatched: true, targetStatus: "待处理" },
  ]);
  assert.deepEqual(graph.stats, stats(3, 1, 1, 0, 2));
});

test("subtree progress counts unfiltered descendants and excludes the task itself", () => {
  const graph = buildBugMindMapGraph(mindMapIssues(), { tags: ["alpha"] });
  const progress = ({ totalSubtreeCount, fixedSubtreeCount }) => [totalSubtreeCount, fixedSubtreeCount];
  assert.deepEqual(progress(nodeById(graph, "one")), [4, 2]);
  assert.deepEqual(progress(nodeById(graph, "branch")), [2, 0]);
  assert.deepEqual(progress(nodeById(graph, "todo")), [0, 0]);
});

test("open paths exclude hidden-by-filter tasks and include open descendants of closed tasks", () => {
  const issues = mindMapIssues();
  const graph = buildBugMindMapGraph(issues, {});
  assert.equal(nodeById(graph, "one").onOpenPath, true);
  assert.equal(nodeById(graph, "done").onOpenPath, false);
  const fixedOnly = buildBugMindMapGraph(issues, { statuses: ["已修复"] });
  assert.ok(fixedOnly.nodes.every(({ onOpenPath }) => !onOpenPath));
  const hub = nodeById(fixedOnly, BUG_MINDMAP_HUB_ID);
  assert.deepEqual([hub.totalSubtreeCount, hub.fixedSubtreeCount], [5, 4]);
});

test("folding omits descendant nodes and edges but preserves visible counts, stats and open paths", () => {
  const issues = mindMapIssues();
  const graph = buildBugMindMapGraph(issues, {}, { foldedIds: new Set(["one", "branch", "other"]) });
  const one = nodeById(graph, "one");
  assert.deepEqual([one.folded, one.visibleChildCount, one.hiddenDescendantCount, one.onOpenPath], [true, 2, 4, true]);
  assert.equal(one.y, 46);
  assert.equal(nodeById(graph, "other").folded, false);
  assert.deepEqual(graph.nodes.map(({ id }) => id), [BUG_MINDMAP_HUB_ID, "one", "two", "other"]);
  assert.deepEqual(graph.edges.map(({ target }) => target), ["one", "two", "other"]);
  assert.deepEqual(graph.stats, stats(7, 7, 2, 1, 4));
  assert.deepEqual(graph.stats, buildBugMindMapGraph(issues, {}).stats);
  assert.equal(nodeById(graph, BUG_MINDMAP_HUB_ID).onOpenPath, true);
});

test("filtering opens folded paths by default and allows explicit overrides", () => {
  const issues = mindMapIssues();
  const foldedIds = new Set(["one", "branch"]);
  const filters = { tags: ["alpha"] };
  const expanded = buildBugMindMapGraph(issues, filters, { foldedIds });
  assert.ok(expanded.nodes.every(({ folded }) => !folded));
  const forcedFold = buildBugMindMapGraph(issues, filters, { foldedIds, filtering: false });
  assert.equal(forcedFold.nodes.length, 1);
  assert.equal(forcedFold.nodes[0].hiddenDescendantCount, 2);
  assert.deepEqual(forcedFold.stats, expanded.stats);
  const forcedOpen = buildBugMindMapGraph(issues, {}, { foldedIds, filtering: true });
  assert.ok(forcedOpen.nodes.every(({ folded }) => !folded));
});

test("tidy layout centers expanded parents and respects custom spacing without collisions", () => {
  const graph = buildBugMindMapGraph(mindMapIssues(), {}, { xGap: 100, nodeSlotHeight: 20, groupGap: 10 });
  assert.deepEqual(graph.nodes.filter(({ kind }) => kind === "task").map(({ id, x, y }) => [id, x, y]), [
    ["one", 100, 35], ["branch", 200, 20], ["todo", 300, 10], ["doing", 300, 30],
    ["done", 200, 50], ["two", 100, 80], ["other", 200, 80],
  ]);
  for (const a of graph.nodes) {
    for (const b of graph.nodes) {
      if (a !== b && a.depth === b.depth) assert.ok(Math.abs(a.y - b.y) >= 20);
    }
  }
});

test("deep task trees are laid out without recursion or losing descendants", () => {
  const issues = Array.from({ length: 12_000 }, (_, i) => issue(String(i), i === 0 ? null : String(i - 1)));
  const graph = buildBugMindMapGraph(issues, {});
  assert.equal(graph.nodes[0].totalSubtreeCount, 11_999);
  assert.equal(graph.nodes.at(-1).depth, 11_999);
  assert.equal(graph.edges.length, 11_999);
});

test("left navigation follows emitted parent links and stops at the hub", () => {
  const graph = buildBugMindMapGraph(mindMapIssues(), {});
  assert.equal(navigateBugMindMap(graph, "todo", "left"), "branch");
  assert.equal(navigateBugMindMap(graph, "one", "left"), BUG_MINDMAP_HUB_ID);
  assert.equal(navigateBugMindMap(graph, BUG_MINDMAP_HUB_ID, "left"), BUG_MINDMAP_HUB_ID);
  const focused = buildBugMindMapGraph(mindMapIssues(), {}, { scope: "focused" });
  assert.equal(navigateBugMindMap(focused, "one", "left"), "one");
});

test("right navigation picks the uppermost child, even if nodes are reordered", () => {
  const graph = buildBugMindMapGraph(mindMapIssues(), {});
  graph.nodes.reverse();
  assert.equal(navigateBugMindMap(graph, BUG_MINDMAP_HUB_ID, "right"), "one");
  assert.equal(navigateBugMindMap(graph, "one", "right"), "branch");
  assert.equal(navigateBugMindMap(graph, "todo", "right"), "todo");
});

test("vertical navigation uses y order among siblings, then crosses branches at the same depth", () => {
  const graph = buildBugMindMapGraph(mindMapIssues(), {});
  graph.nodes.reverse();
  assert.equal(navigateBugMindMap(graph, "one", "down"), "two");
  assert.equal(navigateBugMindMap(graph, "branch", "down"), "done");
  assert.equal(navigateBugMindMap(graph, "done", "down"), "other");
  assert.equal(navigateBugMindMap(graph, "other", "up"), "done");
  assert.equal(navigateBugMindMap(graph, "todo", "up"), "todo");
  assert.equal(navigateBugMindMap(graph, "doing", "down"), "doing");
});

test("navigation handles empty graphs, stale selection and folded children", () => {
  assert.equal(navigateBugMindMap(buildBugMindMapGraph([], {}), null, "right"), null);
  const graph = buildBugMindMapGraph(mindMapIssues(), {}, { foldedIds: new Set(["one"]) });
  assert.equal(navigateBugMindMap(graph, "todo", "right"), "one");
  assert.equal(navigateBugMindMap(graph, undefined, "down"), "two");
  assert.equal(navigateBugMindMap(graph, "one", "right"), "one");
});
