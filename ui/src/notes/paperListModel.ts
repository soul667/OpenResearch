// Paper list model: the data layer behind the three-pane 「paper 列表」 widget.
//
// Covers, in order: priorities / statuses, the serialized item shape, props
// read-write helpers (with the pending-body merge used by hot sync), multiselect
// filters, persisted pane widths, `parsePaperInput` (arXiv / alphaXiv links),
// `buildPaperGroups` (unbounded folder tree + subtree counters) and the third-pane
// floating assistant helpers (dragged-position persistence, paragraph appends,
// saved-output list and the quick-ask prompt).
import { extractAlphaXivPaperId, type NoteBlockLike } from "./notesStore";

export type MakeId = () => string;

export const PAPER_PRIORITIES = [
  ["urgent", "紧急"],
  ["high", "高"],
  ["normal", "普通"],
  ["low", "低"],
] as const;

export type PaperPriority = typeof PAPER_PRIORITIES[number][0];

export const PAPER_UNSET_PRIORITY = "unset" as const;

export const PAPER_STATUSES = ["待读", "在读", "已读", "已归档"] as const;

export type PaperStatus = typeof PAPER_STATUSES[number];

export function paperStatus(item: PaperItem): PaperStatus {
  return PAPER_STATUSES.find((status) => status === item.status) ?? "待读";
}

/** A folder groups other nodes; a paper is a leaf that owns the reading view. */
export type PaperNodeKind = "folder" | "paper";

/** Which view the third pane shows for a paper: alphaXiv overview, PDF, or notes. */
export type PaperThirdTab = "alphaxiv" | "pdf" | "notes";

/** One captured answer from the right-pane assistant ("复制给 Agent" ⇒ 保存输出). */
export interface PaperSavedOutput {
  id: string;
  text: string;
  createdAt?: number;
}

export interface PaperItem {
  id: string;
  parentId?: string | null;
  kind?: PaperNodeKind;
  title: string;
  paperId?: string;
  url?: string;
  pdfUrl?: string;
  authors?: string;
  status?: string;
  priority?: PaperPriority;
  tags?: string[];
  activeView?: PaperThirdTab;
  overviewCache?: string;
  scratchpad?: string;
  savedOutputs?: PaperSavedOutput[];
  bodyBlocks?: NoteBlockLike[];
  createdAt?: string;
}

export type UpdatePaperItems = (items: PaperItem[]) => PaperItem[];

function readPaperProps(raw: string): Record<string, unknown> {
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

function paperItems(data: Record<string, unknown>): PaperItem[] {
  return Array.isArray(data.items) ? data.items as PaperItem[] : [];
}

/** Rewrite the `items` array while preserving every other top-level prop (e.g. `context`). */
export function updatePaperListProps(raw: string, update: UpdatePaperItems): string {
  const data = readPaperProps(raw);
  return JSON.stringify({ ...data, items: update(paperItems(data)) });
}

function paperBodiesByBlock(blocks: readonly NoteBlockLike[]) {
  const result = new Map<string, Map<string, NoteBlockLike[] | undefined>>();
  const visit = (entries: readonly NoteBlockLike[]) => {
    for (const block of entries) {
      if (block.id && block.type === "widget" && block.props?.componentId === "paper-list") {
        const data = readPaperProps(String(block.props.propsJson ?? ""));
        result.set(block.id, new Map(paperItems(data).map((item) => [item.id, item.bodyBlocks])));
      }
      if (block.children?.length) visit(block.children);
    }
  };
  visit(blocks);
  return result;
}

/**
 * Hot-sync guard: an external (MCP/SSE) note update must not clobber reading notes that
 * were typed locally but not yet persisted. Mirrors `preservePendingTaskBodies`.
 */
export function preservePendingPaperBodies(
  baseline: readonly NoteBlockLike[],
  local: readonly NoteBlockLike[],
  incoming: NoteBlockLike[],
): NoteBlockLike[] {
  const before = paperBodiesByBlock(baseline);
  const pending = paperBodiesByBlock(local);
  if (!pending.size) return incoming;

  function merge(blocks: NoteBlockLike[]): NoteBlockLike[] {
    let changed = false;
    const merged = blocks.map((block) => {
      const children = block.children?.length ? merge(block.children) : block.children;
      let props = block.props;
      if (block.id && block.type === "widget" && props?.componentId === "paper-list") {
        const original = before.get(block.id);
        const edited = pending.get(block.id);
        if (original && edited) {
          const data = readPaperProps(String(props.propsJson ?? ""));
          let bodyChanged = false;
          const items = paperItems(data).map((item) => {
            const draft = edited.get(item.id);
            if (!draft || !original.has(item.id)) return item;
            const serialized = JSON.stringify(draft);
            if (serialized === JSON.stringify(original.get(item.id)) || serialized === JSON.stringify(item.bodyBlocks)) {
              return item;
            }
            bodyChanged = true;
            return { ...item, bodyBlocks: draft };
          });
          if (bodyChanged) props = { ...props, propsJson: JSON.stringify({ ...data, items }) };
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

/**
 * Multiselect filters: OR within each category, AND across categories. An empty/absent
 * category constrains nothing. In `tags`, `null` is the 无标签 (no-tags) sentinel.
 */
export interface PaperFilters {
  statuses?: PaperStatus[];
  priorities?: (PaperPriority | typeof PAPER_UNSET_PRIORITY)[];
  tags?: (string | null)[];
}

export function paperTagsFor(item?: PaperItem): string[] {
  return Array.isArray(item?.tags)
    ? [...new Set(item.tags.filter((tag) => typeof tag === "string").map((tag) => tag.trim()).filter(Boolean))]
    : [];
}

export function paperPriority(item: PaperItem): PaperPriority | undefined {
  return PAPER_PRIORITIES.find(([value]) => value === item.priority)?.[0];
}

export function matchesPaperFilters(item: PaperItem, filters: PaperFilters): boolean {
  const statuses = filters.statuses ?? [];
  if (statuses.length && !statuses.includes(paperStatus(item))) return false;
  const priorities = filters.priorities ?? [];
  if (priorities.length && !priorities.includes(paperPriority(item) ?? PAPER_UNSET_PRIORITY)) return false;
  const tags = filters.tags ?? [];
  if (tags.length) {
    const itemTags = paperTagsFor(item);
    const matched = itemTags.some((tag) => tags.includes(tag))
      || (tags.includes(null) && itemTags.length === 0);
    if (!matched) return false;
  }
  return true;
}

export function hasPaperFilters(filters: PaperFilters): boolean {
  return Boolean(filters.statuses?.length || filters.priorities?.length || filters.tags?.length);
}

/**
 * Three-pane widths as fractions of the grid. The third pane takes the rest, so only
 * the two draggable dividers need to be stored.
 */
export interface PaperLayout {
  left: number;
  mid: number;
}

export const DEFAULT_PAPER_LAYOUT: PaperLayout = { left: 0.24, mid: 0.3 };

export const PAPER_LAYOUT_LIMITS = {
  minLeftPx: 120,
  minMidPx: 148,
  minRightPx: 240,
  dividerPx: 5,
} as const;

export function parsePaperLayout(raw: string | null | undefined): PaperLayout {
  try {
    const parsed: unknown = JSON.parse(String(raw ?? ""));
    if (!parsed || typeof parsed !== "object") return { ...DEFAULT_PAPER_LAYOUT };
    const left = Number((parsed as Record<string, unknown>).left);
    const mid = Number((parsed as Record<string, unknown>).mid);
    if (!Number.isFinite(left) || !Number.isFinite(mid)) return { ...DEFAULT_PAPER_LAYOUT };
    return {
      left: Math.min(0.6, Math.max(0.1, left)),
      mid: Math.min(0.6, Math.max(0.1, mid)),
    };
  } catch {
    return { ...DEFAULT_PAPER_LAYOUT };
  }
}

/** Resolve stored fractions into pixel widths, keeping every pane usable. */
export function resolvePaperColumnWidths(layout: PaperLayout, gridWidth: number): {
  leftPx: number;
  midPx: number;
  rightPx: number;
  handlesPx: number;
} {
  const total = Math.max(0, gridWidth);
  const handlesPx = PAPER_LAYOUT_LIMITS.dividerPx * 2;
  const available = Math.max(0, total - handlesPx);
  const { minLeftPx, minMidPx, minRightPx } = PAPER_LAYOUT_LIMITS;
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

const PAPER_BARE_ID_RE = /^(?:arxiv:)?([0-9]{4}\.[0-9]{4,5}(?:v\d+)?|[a-z-]+\/\d{7}(?:v\d+)?)$/i;
const PAPER_LINK_ID_RE =
  /^https?:\/\/(?:www\.)?(?:alphaxiv\.org|arxiv\.org)(?:\/[a-z]{2,3})?\/(?:abs|pdf|html|overview)\/([0-9]{4}\.[0-9]{4,5}(?:v\d+)?|[a-z-]+\/\d{7}(?:v\d+)?)(?:[?#].*)?$/i;

function stripVersion(paperId: string): string {
  return paperId.replace(/v\d+$/i, "");
}

function trimToken(token: string): string {
  return token
    .replace(/^[（(\[<「『"'“]+/, "")
    .replace(/[)）\]>」』"'”，,。；;、.!?！？]+$/, "")
    .trim();
}

function paperIdFromToken(token: string): string | null {
  const cleaned = trimToken(token);
  if (!cleaned) return null;
  const link = PAPER_LINK_ID_RE.exec(cleaned);
  if (link) return link[1];
  const direct = extractAlphaXivPaperId(cleaned);
  if (direct) return direct;
  const bare = PAPER_BARE_ID_RE.exec(cleaned);
  return bare ? bare[1] : null;
}

function titleWithout(text: string, token: string): string {
  const index = text.indexOf(token);
  const rest = index < 0 ? text : `${text.slice(0, index)} ${text.slice(index + token.length)}`;
  return rest
    .replace(/\s+/g, " ")
    .replace(/^[\s\-—–:：|·,，;；（）()［］【】[\]<>]+/, "")
    .replace(/[\s\-—–:：|·,，;；（）()［］【】[\]<>]+$/, "")
    .trim();
}

// Last resort: an id embedded in prose, e.g. “见（2410.24221）的第三节”.
const PAPER_ID_IN_TEXT_RE = /(?:^|[^0-9a-z])((?:[0-9]{4}\.[0-9]{4,5})|(?:[a-z-]+\/\d{7}))(v\d+)?(?![0-9])/i;

/**
 * Recognize a pasted arXiv / alphaXiv link or bare id and split it from any surrounding
 * title text. `2410.24221`, `https://arxiv.org/abs/2410.24221v2` and
 * `https://www.alphaxiv.org/zh/overview/2410.24221` all normalize to `2410.24221`.
 */
export function parsePaperInput(raw: string): { title: string; paperId?: string; url?: string } {
  const text = String(raw ?? "").trim();
  if (!text) return { title: "" };

  // 1. A full URL anywhere in the text wins, so "标题 https://…/2410.24221v2" keeps its title.
  const urls = text.match(/https?:\/\/[^\s<>"'）)，,。；;]+/gi) ?? [];
  for (const candidate of urls) {
    const url = trimToken(candidate);
    const paperId = paperIdFromToken(url);
    if (!paperId) continue;
    const id = stripVersion(paperId);
    return { title: titleWithout(text, candidate) || `arXiv:${id}`, paperId: id, url };
  }

  // 2. A bare id or `arxiv:…` token surrounded by title words.
  for (const token of text.split(/\s+/)) {
    const paperId = paperIdFromToken(token);
    if (!paperId) continue;
    const id = stripVersion(paperId);
    return { title: titleWithout(text, token) || `arXiv:${id}`, paperId: id };
  }

  // 3. The whole input is an id wrapped in punctuation, e.g. “2410.24221”.
  const whole = paperIdFromToken(text);
  if (whole) {
    const id = stripVersion(whole);
    return { title: `arXiv:${id}`, paperId: id };
  }

  // 4. An id embedded in prose, e.g. “见（2410.24221）的第三节”.
  const embedded = PAPER_ID_IN_TEXT_RE.exec(text);
  if (embedded) {
    const id = stripVersion(embedded[1]);
    return { title: titleWithout(text, embedded[0].slice(1) + (embedded[2] ?? "")) || `arXiv:${id}`, paperId: id };
  }

  return { title: text };
}

function rank(item: PaperItem): number {
  if (paperStatus(item) === "已归档") return 100; // archived sinks below everything
  const priority = PAPER_PRIORITIES.findIndex(([key]) => key === item.priority);
  return (priority < 0 ? 2 : priority) + (item.kind === "folder" ? 0 : 6);
}

function compareItems(a: PaperItem, b: PaperItem): number {
  return rank(a) - rank(b) || a.title.localeCompare(b.title);
}

export interface PaperBranch {
  item: PaperItem;
  children: PaperBranch[];
}

export interface PaperGroup {
  root: PaperItem;
  tree: PaperBranch;
  /** Items that satisfy the filters (folders match only when nothing is filtered). */
  matches: Set<string>;
  /** Matches plus every ancestor on the path from the root, so hits stay reachable. */
  visible: Set<string>;
  /** 已读 papers inside this subtree. */
  readCount: number;
  /** Non-folder papers inside this subtree. */
  paperCount: number;
  descendants: number;
  order: number;
}

/**
 * Build the unbounded folder tree. Cycles and orphaned parents are tolerated: every item
 * is visited exactly once, and a node whose parent chain is broken becomes its own root.
 */
export function buildPaperGroups(items: PaperItem[], filters: PaperFilters) {
  const byId = new Map<string, PaperItem>();
  for (const item of items) {
    if (!item?.id || byId.has(item.id)) continue;
    byId.set(item.id, item);
  }

  const children = new Map<string, PaperItem[]>();
  for (const item of byId.values()) {
    if (!item.parentId || item.parentId === item.id || !byId.has(item.parentId)) continue;
    const siblings = children.get(item.parentId) ?? [];
    siblings.push(item);
    children.set(item.parentId, siblings);
  }
  for (const siblings of children.values()) siblings.sort(compareItems);

  const isRoot = (item: PaperItem) => !item.parentId || item.parentId === item.id || !byId.has(item.parentId);
  const roots = [...byId.values()].filter(isRoot).sort(compareItems);
  const filtering = hasPaperFilters(filters);
  // Folders are structural: they only match when nothing is filtered, otherwise they stay
  // visible through the ancestor path of a matching paper.
  const matchesNode = (item: PaperItem) => !filtering || (item.kind !== "folder" && matchesPaperFilters(item, filters));

  const visited = new Set<string>();
  const folderCounts = new Map<string, { total: number; read: number }>();
  const groups: PaperGroup[] = [];

  for (const root of [...roots, ...byId.values()]) {
    if (visited.has(root.id)) continue;
    const tree: PaperBranch = { item: root, children: [] };
    const nodes: PaperBranch[] = [];
    const stack: { node: PaperBranch; parent?: PaperBranch }[] = [{ node: tree }];
    while (stack.length) {
      const { node, parent } = stack.pop()!;
      if (visited.has(node.item.id)) continue;
      visited.add(node.item.id);
      nodes.push(node);
      parent?.children.push(node);
      for (const child of [...(children.get(node.item.id) ?? [])].reverse()) {
        stack.push({ node: { item: child, children: [] }, parent: node });
      }
    }

    // Post-order subtree counters: papers/read inside each node (folders excluded from the tally).
    for (let index = nodes.length - 1; index >= 0; index -= 1) {
      const node = nodes[index];
      let total = node.item.kind === "folder" ? 0 : 1;
      let read = node.item.kind !== "folder" && paperStatus(node.item) === "已读" ? 1 : 0;
      for (const child of node.children) {
        const counts = folderCounts.get(child.item.id);
        if (!counts) continue;
        total += counts.total;
        read += counts.read;
      }
      folderCounts.set(node.item.id, { total, read });
    }

    const matches = new Set(nodes.filter((node) => matchesNode(node.item)).map((node) => node.item.id));
    if (!matches.size) continue;

    const visible = new Set(matches);
    let order = rank(root);
    for (const node of [...nodes].reverse()) {
      order = Math.min(order, rank(node.item));
      if (node.children.some((child) => visible.has(child.item.id))) visible.add(node.item.id);
    }

    const counts = folderCounts.get(root.id) ?? { total: 0, read: 0 };
    groups.push({
      root,
      tree,
      matches,
      visible,
      readCount: counts.read,
      paperCount: counts.total,
      descendants: nodes.length - 1,
      order,
    });
  }

  groups.sort((a, b) => a.order - b.order || compareItems(a.root, b.root));
  return { groups, byId, folderCounts };
}

/**
 * First readable (non-folder) node in a group, used when the selection is a folder. When
 * `matches` is given (filtered view), a node that satisfies the filters wins over an
 * ancestor paper that is only visible because its descendant matched.
 */
export function firstPaperIn(
  group: PaperGroup | undefined,
  visible: Set<string>,
  matches?: Set<string>,
): PaperItem | undefined {
  if (!group) return undefined;
  const stack: PaperBranch[] = [group.tree];
  let fallback: PaperItem | undefined;
  while (stack.length) {
    const node = stack.shift()!;
    if (!visible.has(node.item.id)) continue;
    if (node.item.kind !== "folder") {
      if (!matches || matches.has(node.item.id)) return node.item;
      fallback ??= node.item;
    }
    stack.unshift(...node.children);
  }
  return fallback;
}

// ---------------------------------------------------------------------------
// Third-pane floating assistant (variant: "floating" FolioHoverAssistant)
// ---------------------------------------------------------------------------

/** Fraction of the trigger's available travel, measured inside the third-pane body. */
export interface PaperAssistantPosition {
  x: number;
  y: number;
}

/**
 * Bottom-right comfort zone: far enough from the top edge that the panel opens upward
 * without covering the PDF.js toolbar or the 「刷新导读」 button in the top-right corner.
 */
export const DEFAULT_PAPER_ASSISTANT_POSITION: PaperAssistantPosition = { x: 0.96, y: 0.88 };

/** How many saved outputs one paper keeps (newest first). */
export const PAPER_SAVED_OUTPUT_LIMIT = 20;

const clampPaperFraction = (value: number): number => Math.max(0, Math.min(1, value));

/**
 * Each paper list widget remembers its own ball position, so two widgets on one page (or
 * the same widget on another note) never fight over a shared coordinate.
 */
export function paperAssistantPositionKey(layoutScopeKey: string | null | undefined): string {
  return `orx:notes-paper-assistant-pos:${layoutScopeKey ?? "default"}`;
}

/** Tolerant read: anything unparsable or out of range falls back to the default corner. */
export function parsePaperAssistantPosition(raw: string | null | undefined): PaperAssistantPosition {
  try {
    const parsed: unknown = JSON.parse(String(raw ?? ""));
    if (!parsed || typeof parsed !== "object") return { ...DEFAULT_PAPER_ASSISTANT_POSITION };
    const x = Number((parsed as Record<string, unknown>).x);
    const y = Number((parsed as Record<string, unknown>).y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return { ...DEFAULT_PAPER_ASSISTANT_POSITION };
    return { x: clampPaperFraction(x), y: clampPaperFraction(y) };
  } catch {
    return { ...DEFAULT_PAPER_ASSISTANT_POSITION };
  }
}

export function serializePaperAssistantPosition(position: PaperAssistantPosition): string {
  return JSON.stringify({
    x: clampPaperFraction(Number(position?.x) || 0),
    y: clampPaperFraction(Number(position?.y) || 0),
  });
}

function blockText(block: NoteBlockLike): string {
  if (!Array.isArray(block.content)) return "";
  return (block.content as { text?: string }[]).map((part) => part?.text ?? "").join("");
}

/** A freshly created BlockNote paragraph carries a single empty text run (or none at all). */
export function isBlankPaperBlock(block: NoteBlockLike | undefined): boolean {
  if (!block) return false;
  if (block.type && block.type !== "paragraph") return false;
  if (block.children?.length) return false;
  return blockText(block).trim() === "";
}

/**
 * Non-empty lines of a plain-text/markdown snippet become standard BlockNote paragraphs.
 * Returns `null` when there is nothing worth inserting, so callers can skip the write.
 */
export function paperParagraphBlocks(text: string, makeId: MakeId): NoteBlockLike[] | null {
  const lines = String(text ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (!lines.length) return null;
  return lines.map((line) => ({
    id: makeId(),
    type: "paragraph",
    content: [{ type: "text", text: line, styles: {} }],
    children: [],
  }));
}

/**
 * Append paragraphs to a paper's reading notes. A body that still only holds the single
 * empty paragraph of a fresh editor is *replaced* rather than appended to, so the note
 * starts clean instead of sprouting a leading blank line.
 */
export function appendPaperNoteLines(
  blocks: readonly NoteBlockLike[] | undefined,
  text: string,
  makeId: MakeId,
): NoteBlockLike[] | null {
  const added = paperParagraphBlocks(text, makeId);
  if (!added) return null;
  const body = Array.isArray(blocks) ? blocks : [];
  if (body.length === 1 && isBlankPaperBlock(body[0])) return added;
  return [...body, ...added];
}

/**
 * Newest-first, text-deduped insertion for the 「收藏」 list. Returns `null` when the text is
 * empty or already collected, so the caller can show a precise alert.
 */
export function appendPaperSavedOutput(
  items: readonly PaperSavedOutput[] | undefined,
  text: string,
  makeId: MakeId,
  now: number = Date.now(),
): PaperSavedOutput[] | null {
  const cleaned = String(text ?? "").trim();
  if (!cleaned) return null;
  const existing = Array.isArray(items) ? items : [];
  if (existing.some((item) => String(item?.text ?? "").trim() === cleaned)) return null;
  return [{ id: makeId(), text: cleaned, createdAt: now }, ...existing]
    .slice(0, PAPER_SAVED_OUTPUT_LIMIT);
}

/** First readable paragraph of the official overview, used when the digest summary is thin. */
export function paperOverviewExcerpt(markdown: string | undefined, maxLen = 220): string {
  const plain = String(markdown ?? "")
    .replace(/^#+\s+.*$/gm, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`>#]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length <= maxLen) return plain;
  return `${plain.slice(0, maxLen).trim()}…`;
}

/**
 * The quick-ask prompt sent to the current chat: the paper identity plus a short digest
 * excerpt, so the agent can answer without re-reading the widget's props.
 */
export function buildPaperAssistantPrompt(input: {
  title: string;
  paperId?: string;
  summary?: string;
  question: string;
}): string {
  const question = String(input.question ?? "").trim();
  const summary = String(input.summary ?? "").replace(/\s+/g, " ").trim().slice(0, 180);
  const context = [
    `关于精读列表中的文献「${input.title}」：`,
    input.paperId ? `arXiv：${input.paperId}` : "",
    summary ? `导读节选：${summary}` : "",
  ].filter(Boolean);
  if (!question) return context.join("\n");
  return `${context.join("\n")}\n\n${question}`.trim();
}
