import type { NoteBlockLike } from "./notesStore";

export const BUG_PRIORITIES = [
  ["urgent", "紧急"],
  ["high", "高"],
  ["normal", "普通"],
  ["low", "低"],
] as const;

export type BugPriority = typeof BUG_PRIORITIES[number][0];

export const BUG_STATUSES = ["待处理", "进行中", "已修复", "已归档"] as const;

export type BugStatus = typeof BUG_STATUSES[number];

export function bugStatus(issue: BugIssue): BugStatus {
  return BUG_STATUSES.find((status) => status === issue.status) ?? "待处理";
}

export interface BugIssue {
  id: string;
  parentId?: string | null;
  title: string;
  report?: string;
  status?: string;
  priority?: BugPriority;
  notes?: string[];
  debug?: Record<string, string>;
  tags?: string[];
  evidence?: { src: string; caption?: string }[];
  bodyBlocks?: NoteBlockLike[];
  createdAt?: string;
}

export type UpdateTaskIssues = (issues: BugIssue[]) => BugIssue[];

function readTaskProps(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Older empty widgets have no serialized props.
  }
  return {};
}

function taskIssues(data: Record<string, unknown>): BugIssue[] {
  return Array.isArray(data.issues) ? data.issues as BugIssue[] : [];
}

export function updateTaskProps(raw: string, update: UpdateTaskIssues): string {
  const data = readTaskProps(raw);
  return JSON.stringify({ ...data, issues: update(taskIssues(data)) });
}

function taskBodiesByBlock(blocks: readonly NoteBlockLike[]) {
  const result = new Map<string, Map<string, NoteBlockLike[] | undefined>>();
  const visit = (entries: readonly NoteBlockLike[]) => {
    for (const block of entries) {
      if (block.id && block.type === "widget" && block.props?.componentId === "bug-ledger") {
        const data = readTaskProps(String(block.props.propsJson ?? ""));
        result.set(block.id, new Map(taskIssues(data).map((issue) => [issue.id, issue.bodyBlocks])));
      }
      if (block.children?.length) visit(block.children);
    }
  };
  visit(blocks);
  return result;
}

export function preservePendingTaskBodies(
  baseline: readonly NoteBlockLike[],
  local: readonly NoteBlockLike[],
  incoming: NoteBlockLike[],
): NoteBlockLike[] {
  const before = taskBodiesByBlock(baseline);
  const pending = taskBodiesByBlock(local);
  if (!pending.size) return incoming;

  function merge(blocks: NoteBlockLike[]): NoteBlockLike[] {
    let changed = false;
    const merged = blocks.map((block) => {
      const children = block.children?.length ? merge(block.children) : block.children;
      let props = block.props;
      if (block.id && block.type === "widget" && props?.componentId === "bug-ledger") {
        const original = before.get(block.id);
        const edited = pending.get(block.id);
        if (original && edited) {
          const data = readTaskProps(String(props.propsJson ?? ""));
          let bodyChanged = false;
          const issues = taskIssues(data).map((issue) => {
            const draft = edited.get(issue.id);
            if (!draft || !original.has(issue.id)) return issue;
            const serialized = JSON.stringify(draft);
            if (serialized === JSON.stringify(original.get(issue.id)) || serialized === JSON.stringify(issue.bodyBlocks)) {
              return issue;
            }
            bodyChanged = true;
            return { ...issue, bodyBlocks: draft };
          });
          if (bodyChanged) props = { ...props, propsJson: JSON.stringify({ ...data, issues }) };
        }
      }
      if (props === block.props && children === block.children) return block;
      changed = true;
      return { ...block, props, ...(children !== block.children ? { children } : {}) };
    });
    return changed ? merged : blocks;
  }
  return merge(incoming);
}

export const BUG_UNSET_PRIORITY = "unset" as const;

/**
 * Multiselect filters: OR within each category, AND across categories. An empty/absent
 * category constrains nothing, so unfiltered lists include archived tasks. In `tags`, a
 * `null` entry is the 无标签 (no-tags) sentinel and never collides with real tag strings.
 */
export interface BugFilters {
  statuses?: BugStatus[];
  priorities?: (BugPriority | typeof BUG_UNSET_PRIORITY)[];
  tags?: (string | null)[];
}

/**
 * Three-pane ledger widths as fractions of the grid. The body pane takes the rest,
 * so only the two draggable dividers need to be stored.
 */
export interface BugLayout {
  left: number;
  mid: number;
}

export const DEFAULT_BUG_LAYOUT: BugLayout = { left: 0.28, mid: 0.3 };

export const BUG_LAYOUT_LIMITS = {
  minLeftPx: 120,
  minMidPx: 132,
  minRightPx: 200,
  dividerPx: 5,
} as const;

export function parseBugLayout(raw: string | null | undefined): BugLayout {
  try {
    const parsed: unknown = JSON.parse(String(raw ?? ""));
    if (!parsed || typeof parsed !== "object") return { ...DEFAULT_BUG_LAYOUT };
    const left = Number((parsed as Record<string, unknown>).left);
    const mid = Number((parsed as Record<string, unknown>).mid);
    if (!Number.isFinite(left) || !Number.isFinite(mid)) return { ...DEFAULT_BUG_LAYOUT };
    return {
      left: Math.min(0.6, Math.max(0.1, left)),
      mid: Math.min(0.6, Math.max(0.1, mid)),
    };
  } catch {
    return { ...DEFAULT_BUG_LAYOUT };
  }
}

/** Resolve stored fractions into pixel widths, keeping every pane usable. */
export function resolveBugColumnWidths(layout: BugLayout, gridWidth: number): {
  leftPx: number;
  midPx: number;
  rightPx: number;
  handlesPx: number;
} {
  const total = Math.max(0, gridWidth);
  const handlesPx = BUG_LAYOUT_LIMITS.dividerPx * 2;
  const available = Math.max(0, total - handlesPx);
  const { minLeftPx, minMidPx, minRightPx } = BUG_LAYOUT_LIMITS;
  const minimum = minLeftPx + minMidPx + minRightPx;
  if (available < minimum) {
    const scale = minimum > 0 ? available / minimum : 0;
    const leftPx = Math.floor(minLeftPx * scale);
    const midPx = Math.floor(minMidPx * scale);
    return {
      leftPx,
      midPx,
      rightPx: available - leftPx - midPx,
      handlesPx,
    };
  }
  const leftPx = Math.min(Math.max(Math.round(layout.left * total), minLeftPx), available - minMidPx - minRightPx);
  const midPx = Math.min(Math.max(Math.round(layout.mid * total), minMidPx), available - leftPx - minRightPx);
  return { leftPx, midPx, rightPx: available - leftPx - midPx, handlesPx };
}

export function tagsFor(issue?: BugIssue): string[] {
  return Array.isArray(issue?.tags)
    ? [...new Set(issue.tags.filter((tag) => typeof tag === "string").map((tag) => tag.trim()).filter(Boolean))]
    : [];
}

export function bugPriority(issue: BugIssue): BugPriority | undefined {
  return BUG_PRIORITIES.find(([value]) => value === issue.priority)?.[0];
}

export function matchesBugFilters(issue: BugIssue, filters: BugFilters): boolean {
  const statuses = filters.statuses ?? [];
  if (statuses.length && !statuses.includes(bugStatus(issue))) return false;
  const priorities = filters.priorities ?? [];
  if (priorities.length && !priorities.includes(bugPriority(issue) ?? BUG_UNSET_PRIORITY)) return false;
  const tags = filters.tags ?? [];
  if (tags.length) {
    const issueTags = tagsFor(issue);
    const matched = issueTags.some((tag) => tags.includes(tag))
      || (tags.includes(null) && issueTags.length === 0);
    if (!matched) return false;
  }
  return true;
}

export function hasBugFilters(filters: BugFilters): boolean {
  return Boolean(filters.statuses?.length || filters.priorities?.length || filters.tags?.length);
}

function rank(issue: BugIssue) {
  if (issue.status === "已归档") return 100; // archived sinks below everything
  const priority = BUG_PRIORITIES.findIndex(([key]) => key === issue.priority);
  return (issue.status === "已修复" ? 50 : 0) + (priority < 0 ? 2 : priority);
}

export interface BugBranch {
  issue: BugIssue;
  children: BugBranch[];
}

export function buildBugGroups(issues: BugIssue[], filters: BugFilters) {
  const byId = new Map(issues.map((issue) => [issue.id, issue]));
  const children = new Map<string, BugIssue[]>();
  for (const issue of byId.values()) {
    if (!issue.parentId || issue.parentId === issue.id || !byId.has(issue.parentId)) continue;
    const siblings = children.get(issue.parentId) ?? [];
    siblings.push(issue);
    children.set(issue.parentId, siblings);
  }
  const compare = (a: BugIssue, b: BugIssue) => rank(a) - rank(b);
  for (const siblings of children.values()) siblings.sort(compare);
  const visited = new Set<string>();
  const groups = [];
  const roots = [...byId.values()].filter((issue) => !issue.parentId || issue.parentId === issue.id || !byId.has(issue.parentId));
  for (const root of [...roots, ...byId.values()]) {
    if (visited.has(root.id)) continue;
    const tree: BugBranch = { issue: root, children: [] };
    const rows = [];
    const stack: { node: BugBranch; parent?: BugBranch }[] = [{ node: tree }];
    while (stack.length) {
      const { node, parent } = stack.pop()!;
      if (visited.has(node.issue.id)) continue;
      visited.add(node.issue.id);
      rows.push(node);
      parent?.children.push(node);
      for (const child of [...(children.get(node.issue.id) ?? [])].reverse()) {
        stack.push({ node: { issue: child, children: [] }, parent: node });
      }
    }
    const matches = new Set(rows.filter(({ issue }) => matchesBugFilters(issue, filters)).map(({ issue }) => issue.id));
    if (!matches.size) continue;
    const visible = new Set(matches);
    let fixed = 0;
    let order = rank(root);
    for (const node of [...rows].reverse()) {
      if (node.issue.id !== root.id && node.issue.status === "已修复") fixed++;
      order = Math.min(order, rank(node.issue));
      if (node.children.some((child) => visible.has(child.issue.id))) visible.add(node.issue.id);
    }
    groups.push({ root, tree, matches, visible, fixed, descendants: rows.length - 1, order });
  }
  groups.sort((a, b) => a.order - b.order);
  return { groups, byId };
}

export type BugViewMode = "list" | "mindmap";
export type BugMindMapScope = "all" | "focused";

export interface BugViewState {
  mode: BugViewMode;
  scope: BugMindMapScope;
  inspectorOpen: boolean;
  canvasPct: number;
  spotlightOpen: boolean;
}

export const DEFAULT_BUG_VIEW_STATE: BugViewState = {
  mode: "list",
  scope: "all",
  inspectorOpen: true,
  canvasPct: 0.62,
  spotlightOpen: false,
};

function normalizeBugViewState(state: Partial<Record<keyof BugViewState, unknown>>): BugViewState {
  const { mode, scope, inspectorOpen, canvasPct, spotlightOpen } = state;
  return {
    mode: mode === "list" || mode === "mindmap" ? mode : DEFAULT_BUG_VIEW_STATE.mode,
    scope: scope === "all" || scope === "focused" ? scope : DEFAULT_BUG_VIEW_STATE.scope,
    inspectorOpen: typeof inspectorOpen === "boolean" ? inspectorOpen : DEFAULT_BUG_VIEW_STATE.inspectorOpen,
    canvasPct: typeof canvasPct === "number" && Number.isFinite(canvasPct)
      ? Math.max(0.35, Math.min(0.82, canvasPct))
      : DEFAULT_BUG_VIEW_STATE.canvasPct,
    spotlightOpen: typeof spotlightOpen === "boolean" ? spotlightOpen : DEFAULT_BUG_VIEW_STATE.spotlightOpen,
  };
}

export function parseBugViewState(raw: string | null | undefined): BugViewState {
  return normalizeBugViewState(readTaskProps(raw ?? ""));
}

export function serializeBugViewState(state: Partial<BugViewState>): string {
  return JSON.stringify(normalizeBugViewState(state));
}

export interface BugTagCount {
  /** `null` represents the `无标签` sentinel, matching `BugFilters.tags`. */
  tag: string | null;
  label: string;
  count: number;
  openCount: number;
}

function isOpenBugStatus(status: BugStatus): boolean {
  return status === "待处理" || status === "进行中";
}

export function summarizeBugTags(issues: readonly BugIssue[]): BugTagCount[] {
  const counts = new Map<string, BugTagCount>();
  const untagged: BugTagCount = { tag: null, label: "无标签", count: 0, openCount: 0 };
  for (const issue of issues) {
    const tags = tagsFor(issue);
    const open = isOpenBugStatus(bugStatus(issue));
    if (!tags.length) {
      untagged.count++;
      if (open) untagged.openCount++;
    }
    for (const tag of tags) {
      const entry = counts.get(tag) ?? { tag, label: tag, count: 0, openCount: 0 };
      entry.count++;
      if (open) entry.openCount++;
      counts.set(tag, entry);
    }
  }
  const result = [...counts.values()].sort((a, b) => a.label.localeCompare(b.label));
  if (untagged.count) result.push(untagged);
  return result;
}

export function toggleBugTagFilter(filters: BugFilters, tag: string | null): BugFilters {
  const tags = filters.tags ?? [];
  return { ...filters, tags: tags.includes(tag) ? tags.filter((entry) => entry !== tag) : [...tags, tag] };
}

export function nextBugWorkflowStatus(status?: string): BugStatus {
  if (status === "待处理") return "进行中";
  if (status === "进行中") return "已修复";
  return "待处理";
}

export const BUG_MINDMAP_HUB_ID = "__bug_mindmap_hub__";

export interface BugMindMapNodeSpec {
  id: string;
  kind: "hub" | "task";
  rootId: string | null;
  parentId: string | null;
  depth: number;
  x: number;
  y: number;
  title: string;
  status: BugStatus;
  priority?: BugPriority;
  tags: string[];
  matched: boolean;
  onOpenPath: boolean;
  totalSubtreeCount: number;
  fixedSubtreeCount: number;
  visibleChildCount: number;
  hiddenDescendantCount: number;
  folded: boolean;
  issue?: BugIssue;
}

export interface BugMindMapEdgeSpec {
  id: string;
  source: string;
  target: string;
  rootId: string;
  onOpenPath: boolean;
  targetMatched: boolean;
  targetStatus: BugStatus;
}

export interface BuildBugMindMapOptions {
  scope?: BugMindMapScope;
  focusedRootId?: string | null;
  foldedIds?: ReadonlySet<string>;
  filtering?: boolean;
  xGap?: number;
  nodeSlotHeight?: number;
  groupGap?: number;
}

export interface BugMindMapGraph {
  nodes: BugMindMapNodeSpec[];
  edges: BugMindMapEdgeSpec[];
  focusedRootId: string | null;
  stats: {
    totalVisibleTasks: number;
    matchedTasks: number;
    openTasks: number;
    inProgressTasks: number;
    fixedTasks: number;
  };
}

interface BugMindMapSubtree {
  total: number;
  fixed: number;
  visible: number;
  onOpenPath: boolean;
}

export function buildBugMindMapGraph(
  issues: BugIssue[],
  filters: BugFilters,
  options?: BuildBugMindMapOptions,
): BugMindMapGraph {
  const { groups } = buildBugGroups(issues, filters);
  const focusGroup = groups.find(({ root }) => root.id === options?.focusedRootId) ?? groups[0];
  const graph: BugMindMapGraph = {
    nodes: [],
    edges: [],
    focusedRootId: focusGroup?.root.id ?? null,
    stats: { totalVisibleTasks: 0, matchedTasks: 0, openTasks: 0, inProgressTasks: 0, fixedTasks: 0 },
  };
  if (!focusGroup) return graph;

  const activeGroups = options?.scope === "focused" ? [focusGroup] : groups;
  const useHub = activeGroups.length > 1;
  const filtering = options?.filtering ?? hasBugFilters(filters);
  const xGap = options?.xGap ?? 276;
  const nodeSlotHeight = options?.nodeSlotHeight ?? 92;
  const groupGap = options?.groupGap ?? 32;
  const { nodes, edges, stats } = graph;
  const roots: BugMindMapNodeSpec[] = [];
  let cursorY = 0;

  for (const { root, tree, visible, matches } of activeGroups) {
    // Aggregate bottom-up over the full tree. Graph stats count all filter-visible
    // tasks in the active scope before folding, so collapsing branches cannot change them.
    const branches = [tree];
    for (const branch of branches) {
      for (const child of branch.children) branches.push(child);
    }
    const subtrees = new Map<BugBranch, BugMindMapSubtree>();
    for (let i = branches.length - 1; i >= 0; i--) {
      const branch = branches[i];
      const status = bugStatus(branch.issue);
      const isVisible = visible.has(branch.issue.id);
      const open = isOpenBugStatus(status);
      const subtree: BugMindMapSubtree = {
        total: 1, fixed: Number(status === "已修复"), visible: Number(isVisible), onOpenPath: isVisible && open,
      };
      for (const child of branch.children) {
        const childSubtree = subtrees.get(child)!;
        subtree.total += childSubtree.total;
        subtree.fixed += childSubtree.fixed;
        subtree.visible += childSubtree.visible;
        subtree.onOpenPath ||= childSubtree.onOpenPath;
      }
      subtrees.set(branch, subtree);
      if (isVisible) {
        stats.totalVisibleTasks++;
        if (matches.has(branch.issue.id)) stats.matchedTasks++;
        if (open) stats.openTasks++;
        if (status === "进行中") stats.inProgressTasks++;
        if (status === "已修复") stats.fixedTasks++;
      }
    }

    // Emit in tree order, assigning each parent's center after laying out its children.
    // An explicit stack keeps deeply nested task lists off the JS call stack.
    function enter(branch: BugBranch, parentId: string | null, depth: number) {
      const { issue } = branch;
      const status = bugStatus(issue);
      const subtree = subtrees.get(branch)!;
      const visibleChildren = branch.children.filter((child) => visible.has(child.issue.id));
      const folded = Boolean(!filtering && options?.foldedIds?.has(issue.id) && visibleChildren.length);
      const node: BugMindMapNodeSpec = {
        id: issue.id, kind: "task", rootId: root.id, parentId, depth,
        x: depth * xGap, y: 0, title: issue.title, status, priority: bugPriority(issue), tags: tagsFor(issue),
        matched: matches.has(issue.id), onOpenPath: subtree.onOpenPath,
        totalSubtreeCount: subtree.total - 1,
        fixedSubtreeCount: subtree.fixed - Number(status === "已修复"),
        visibleChildCount: visibleChildren.length,
        hiddenDescendantCount: folded ? subtree.visible - 1 : 0,
        folded, issue,
      };
      nodes.push(node);
      if (parentId !== null) {
        edges.push({
          id: `e-${parentId}-${node.id}`, source: parentId, target: node.id, rootId: root.id,
          onOpenPath: node.onOpenPath, targetMatched: node.matched, targetStatus: status,
        });
      }
      return { node, children: folded ? [] : visibleChildren, nextChild: 0, firstY: 0, lastY: 0 };
    }

    if (roots.length) cursorY += groupGap;
    const rootFrame = enter(tree, useHub ? BUG_MINDMAP_HUB_ID : null, useHub ? 1 : 0);
    const stack = [rootFrame];
    while (stack.length) {
      const frame = stack[stack.length - 1];
      if (frame.nextChild < frame.children.length) {
        stack.push(enter(frame.children[frame.nextChild++], frame.node.id, frame.node.depth + 1));
        continue;
      }
      if (frame.children.length) {
        frame.node.y = (frame.firstY + frame.lastY) / 2;
        cursorY = Math.max(cursorY, frame.node.y + nodeSlotHeight / 2);
      } else {
        frame.node.y = cursorY + nodeSlotHeight / 2;
        cursorY += nodeSlotHeight;
      }
      stack.pop();
      const parent = stack[stack.length - 1];
      if (parent) {
        if (parent.nextChild === 1) parent.firstY = frame.node.y;
        parent.lastY = frame.node.y;
      }
    }
    roots.push(rootFrame.node);
  }

  if (useHub) {
    nodes.unshift({
      id: BUG_MINDMAP_HUB_ID, kind: "hub", rootId: null, parentId: null,
      depth: 0, x: 0, y: (roots[0].y + roots[roots.length - 1].y) / 2,
      title: "任务总图", status: "待处理", tags: [], matched: false,
      onOpenPath: roots.some((root) => root.onOpenPath),
      totalSubtreeCount: stats.totalVisibleTasks, fixedSubtreeCount: stats.fixedTasks,
      visibleChildCount: roots.length, hiddenDescendantCount: 0, folded: false,
    });
  }
  return graph;
}

export function navigateBugMindMap(
  graph: BugMindMapGraph,
  currentId: string | null | undefined,
  direction: "left" | "right" | "up" | "down",
): string | null {
  const { nodes } = graph;
  const node = nodes.find(({ id }) => id === currentId) ?? nodes.find(({ kind }) => kind === "task") ?? nodes[0];
  if (!node) return null;
  if (direction === "left") return nodes.find(({ id }) => id === node.parentId)?.id ?? node.id;
  const byY = (a: BugMindMapNodeSpec, b: BugMindMapNodeSpec) => a.y - b.y;
  if (direction === "right") return nodes.filter(({ parentId }) => parentId === node.id).sort(byY)[0]?.id ?? node.id;

  const step = direction === "up" ? -1 : 1;
  function adjacent(peers: BugMindMapNodeSpec[]) {
    peers.sort(byY);
    return peers[peers.indexOf(node) + step];
  }
  // Prefer siblings. At the end of a sibling run, continue at the same depth across branches.
  return (node.parentId === null ? undefined : adjacent(nodes.filter((peer) => peer.parentId === node.parentId)))?.id
    ?? adjacent(nodes.filter((peer) => peer.depth === node.depth))?.id
    ?? node.id;
}
