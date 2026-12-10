export interface ChatPartLike {
  id?: string;
  type?: string;
  text?: string;
  tool?: string;
  name?: string;
  state?: {
    status?: string;
    title?: string;
    error?: string;
    output?: string;
  };
  prompt?: {
    kind?: string;
    resolved?: boolean;
    question?: string;
  };
}

export interface ChatMessageLike {
  id: string;
  role: "user" | "assistant";
  parts: readonly ChatPartLike[];
  createdAt?: number;
  completedAt?: number | null;
}

export interface ParsedOpenResearchChatRef {
  sessionId: string;
  projectId: string | null;
}

/**
 * Parse an OpenResearch task URL (`/projects/<pid>/tasks/<sid>`) or bare `chat_<id>`
 * identifier into `{ sessionId, projectId }`.
 */
export function extractOpenResearchChatRef(raw: string): ParsedOpenResearchChatRef | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const urlMatch = trimmed.match(/\/projects\/([^/?#\s]+)\/tasks\/(chat_[a-zA-Z0-9_-]+)/);
  if (urlMatch) {
    return {
      projectId: decodeURIComponent(urlMatch[1]),
      sessionId: urlMatch[2],
    };
  }

  const bareMatch = trimmed.match(/^(chat_[a-zA-Z0-9_-]{6,})$/);
  if (bareMatch) {
    return {
      projectId: null,
      sessionId: bareMatch[1],
    };
  }

  return null;
}

/** Join all non-empty `text` parts of a chat message into clean Markdown. */
export function extractMessageText(parts: readonly ChatPartLike[]): string {
  const chunks: string[] = [];
  for (const part of parts) {
    if (part.type === "text" && typeof part.text === "string" && part.text.trim()) {
      chunks.push(part.text.trim());
    }
  }
  return chunks.join("\n\n");
}

/** Extract sent text-selection annotations (`part.type === "annotation"`) attached to a user message. */
export function extractMessageAnnotations(parts: readonly ChatPartLike[]): { id: string; text: string }[] {
  const out: { id: string; text: string }[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    if (part.type === "annotation" && typeof part.text === "string" && part.text.trim()) {
      out.push({ id: part.id || `ann_${i}`, text: part.text.trim() });
    }
  }
  return out;
}

/** Return the Markdown text of the latest assistant message that has prose content. */
export function extractLatestAssistantMarkdown(
  messages: readonly ChatMessageLike[],
): string | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg.role !== "assistant") continue;
    const text = extractMessageText(msg.parts);
    if (text) return text;
  }
  return null;
}

export function formatCompactChatTime(ts?: number): string {
  if (!ts) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "刚刚";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m 前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h 前`;
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export interface SideChatSessionLike {
  id: string;
  projectId: string;
  title?: string | null;
  sideParentSessionId?: string | null;
  archived?: boolean;
  busy?: boolean;
  harness?: string | null;
  updatedAt?: number;
}

export interface SideChatTreeNode<T extends SideChatSessionLike = SideChatSessionLike> {
  session: T;
  depth: number;
  children: SideChatTreeNode<T>[];
}

/**
 * Build a recursive mind-map tree of side chats rooted at `rootSessionId`,
 * sorted newest-first at each level with cycle protection.
 */
export function buildSideChatTree<T extends SideChatSessionLike>(
  sessions: readonly T[],
  rootSessionId: string,
): { roots: SideChatTreeNode<T>[]; totalCount: number } {
  if (!rootSessionId) return { roots: [], totalCount: 0 };
  const byParent = new Map<string, T[]>();
  for (const s of sessions) {
    if (s.archived || !s.sideParentSessionId) continue;
    const list = byParent.get(s.sideParentSessionId) ?? [];
    list.push(s);
    byParent.set(s.sideParentSessionId, list);
  }
  for (const list of byParent.values()) {
    list.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  }

  const visited = new Set<string>([rootSessionId]);
  let totalCount = 0;

  const buildLevel = (parentId: string, depth: number): SideChatTreeNode<T>[] => {
    const kids = byParent.get(parentId) ?? [];
    const out: SideChatTreeNode<T>[] = [];
    for (const child of kids) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      totalCount += 1;
      out.push({
        session: child,
        depth,
        children: buildLevel(child.id, depth + 1),
      });
    }
    return out;
  };

  return { roots: buildLevel(rootSessionId, 0), totalCount };
}

export const CHAT_PANE_LIMITS = {
  minMainPx: 220,
  minMapPx: 200,
  minSidePx: 180,
  dividerPx: 5,
} as const;

export const DEFAULT_CHAT_PANE_LAYOUT = { main: 0.45, map: 0.3 } as const;

/** Stored percentages: 0 means "use the default", corrupt values snap back to it. */
export function normalizeChatPaneLayout(mainPct: unknown, mapPct: unknown): { main: number; map: number } {
  const main = Number(mainPct);
  const map = Number(mapPct);
  if (!Number.isFinite(main) || !Number.isFinite(map) || main <= 0 || map <= 0) {
    return { ...DEFAULT_CHAT_PANE_LAYOUT };
  }
  return {
    main: Math.min(0.7, Math.max(0.1, main)),
    map: Math.min(0.7, Math.max(0.1, map)),
  };
}

/**
 * Resolve the main / branch-map / branch-conversation widths for the chat embed.
 * The side conversation (when present) takes the remainder; the branch map takes
 * the remainder when no side conversation is selected.
 */
export function resolveChatPaneWidths(
  layout: { main: number; map: number },
  gridWidth: number,
  hasMap: boolean,
  hasSide: boolean,
): { mainPx: number; mapPx: number; sidePx: number; handlesPx: number } {
  const total = Math.max(0, gridWidth);
  const { dividerPx, minMainPx, minMapPx, minSidePx } = CHAT_PANE_LIMITS;
  const handlesPx = dividerPx * ((hasMap ? 1 : 0) + (hasSide ? 1 : 0));
  const available = Math.max(0, total - handlesPx);
  if (!hasMap) return { mainPx: available, mapPx: 0, sidePx: 0, handlesPx };

  const minimum = minMainPx + minMapPx + (hasSide ? minSidePx : 0);
  if (available < minimum) {
    const scale = minimum > 0 ? available / minimum : 0;
    const mainPx = Math.floor(minMainPx * scale);
    const mapPx = Math.floor(minMapPx * scale);
    return {
      mainPx,
      mapPx,
      sidePx: hasSide ? available - mainPx - mapPx : 0,
      handlesPx,
    };
  }

  const mainPx = Math.min(
    Math.max(Math.round(layout.main * total), minMainPx),
    available - minMapPx - (hasSide ? minSidePx : 0),
  );
  const mapPx = hasSide
    ? Math.min(
        Math.max(Math.round(layout.map * total), minMapPx),
        available - mainPx - minSidePx,
      )
    : Math.max(0, available - mainPx);
  return {
    mainPx,
    mapPx,
    sidePx: hasSide ? available - mainPx - mapPx : 0,
    handlesPx,
  };
}

export interface ChatAssistantOutput {
  id: string;
  text: string;
  createdAt: number;
}

export const CHAT_ASSISTANT_OUTPUT_LIMIT = 20;

/** Parse the per-chat saved-output list, dropping corrupt or empty entries. */
export function parseChatAssistantOutputs(raw: unknown): ChatAssistantOutput[] {
  let parsed: unknown = raw;
  if (typeof raw === "string") {
    if (!raw.trim()) return [];
    try {
      parsed = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  const items: ChatAssistantOutput[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const text = typeof record.text === "string" ? record.text.trim() : "";
    if (!text) continue;
    const createdAt = Number(record.createdAt);
    items.push({
      id: typeof record.id === "string" && record.id ? record.id : `out-${items.length}`,
      text,
      createdAt: Number.isFinite(createdAt) ? createdAt : 0,
    });
    if (items.length >= CHAT_ASSISTANT_OUTPUT_LIMIT) break;
  }
  return items;
}

export function serializeChatAssistantOutputs(items: readonly ChatAssistantOutput[]): string {
  return JSON.stringify(items.slice(0, CHAT_ASSISTANT_OUTPUT_LIMIT));
}

/** Prepend a saved reply, ignoring an identical newest entry and capping the list. */
export function appendChatAssistantOutput(
  raw: unknown,
  text: string,
  now = Date.now(),
): string {
  const existing = parseChatAssistantOutputs(raw);
  const clean = text.trim();
  if (!clean || existing[0]?.text === clean) return serializeChatAssistantOutputs(existing);
  const id = `out-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  return serializeChatAssistantOutputs([
    { id, text: clean, createdAt: now },
    ...existing,
  ]);
}
