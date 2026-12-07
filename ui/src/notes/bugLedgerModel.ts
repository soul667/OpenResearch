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

export function updateTaskProps(raw: string, update: UpdateTaskIssues): string {
  let data: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      data = parsed as Record<string, unknown>;
    }
  } catch {
    // Older empty widgets have no serialized props.
  }
  const issues = Array.isArray(data.issues) ? data.issues as BugIssue[] : [];
  return JSON.stringify({ ...data, issues: update(issues) });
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
