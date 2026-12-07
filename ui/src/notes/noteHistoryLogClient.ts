import type { NoteBlockLike } from "./notesStore";

/** One save in a note's complete history. `index` counts from the first save ever, so it never changes. */
export interface NoteHistoryEntry {
  index: number;
  hash: string;
  ts: number;
  source: string;
  label?: string;
}

export interface NoteHistoryStats {
  changes: number;
  rows: number;
  fileBytes: number;
  unpackedRows: number;
  unpackedBytes: number;
  packedBytes: number;
}

export interface NoteHistoryListing {
  total: number;
  entries: NoteHistoryEntry[];
  /** Null when the server keeps no complete history: the notes app still runs there. */
  stats: NoteHistoryStats | null;
}

/** A note as it was right after one save, without its save time. */
export interface NoteHistoryPage extends Record<string, unknown> {
  title?: string;
  blocks?: NoteBlockLike[];
}

const isJson = (res: Response) => (res.headers.get("content-type") ?? "").includes("application/json");

/**
 * The saves newest first: the newest `limit`, or the `limit` before the save number `before`. A page
 * asked for by save number is the same whatever saves come in meanwhile. Null when the server
 * cannot be reached or keeps no history.
 */
export async function fetchNoteHistoryLog(
  noteId: string,
  { before, limit = 100 }: { before?: number; limit?: number } = {},
): Promise<NoteHistoryListing | null> {
  try {
    const query = new URLSearchParams({ limit: String(limit) });
    if (before !== undefined) query.set("before", String(before));
    const res = await fetch(`/__notes/log/${encodeURIComponent(noteId)}?${query}`, { cache: "no-store" });
    if (!res.ok || !isJson(res)) return null;
    const data = (await res.json()) as Partial<NoteHistoryListing>;
    if (!Array.isArray(data.entries) || typeof data.total !== "number" || !data.stats) return null;
    return { total: data.total, entries: data.entries, stats: data.stats };
  } catch {
    return null;
  }
}

export async function fetchNoteHistoryPage(noteId: string, hash: string): Promise<NoteHistoryPage | null> {
  try {
    const res = await fetch(`/__notes/log/${encodeURIComponent(noteId)}/page/${encodeURIComponent(hash)}`, {
      cache: "no-store",
    });
    if (!res.ok || !isJson(res)) return null;
    return ((await res.json()) as { page?: NoteHistoryPage }).page ?? null;
  } catch {
    return null;
  }
}

/** Puts one save back as the note's content. The server backs up what is there first and tells open tabs. */
export async function restoreNoteHistoryPage(noteId: string, hash: string): Promise<void> {
  const res = await fetch(`/__notes/log/${encodeURIComponent(noteId)}/restore`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ hash }),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(data?.error || `恢复失败（${res.status}）`);
  }
}

/** Saves closer together than this belong to one stretch of writing. */
export const HISTORY_SESSION_GAP_MS = 5 * 60 * 1000;

export interface NoteHistorySession {
  key: string;
  /** Newest first. */
  entries: NoteHistoryEntry[];
}

export interface NoteHistoryDay {
  key: string;
  label: string;
  sessions: NoteHistorySession[];
}

function sameCalendarDay(a: number, b: number): boolean {
  const x = new Date(a);
  const y = new Date(b);
  return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate();
}

export function historyDayLabel(ts: number, now = Date.now()): string {
  const d = new Date(ts);
  const midnight = (t: number) => {
    const day = new Date(t);
    day.setHours(0, 0, 0, 0);
    return day.getTime();
  };
  const daysAgo = Math.round((midnight(now) - midnight(ts)) / 86_400_000);
  if (daysAgo === 0) return "今天";
  if (daysAgo === 1) return "昨天";
  const monthDay = `${d.getMonth() + 1}月${d.getDate()}日`;
  return d.getFullYear() === new Date(now).getFullYear() ? monthDay : `${d.getFullYear()}年${monthDay}`;
}

/**
 * Groups saves by day and into stretches of writing at most `gapMs` apart, newest first. The saves
 * are put in time order first: they come in the order they were made, which is the same thing
 * unless the clock moved.
 */
export function groupNoteHistory(
  entries: readonly NoteHistoryEntry[],
  { now = Date.now(), gapMs = HISTORY_SESSION_GAP_MS }: { now?: number; gapMs?: number } = {},
): NoteHistoryDay[] {
  const ordered = [...entries].sort((a, b) => b.ts - a.ts);
  const days: NoteHistoryDay[] = [];
  let session: NoteHistorySession | null = null;
  let previous: NoteHistoryEntry | null = null;
  for (const entry of ordered) {
    if (!previous || !sameCalendarDay(previous.ts, entry.ts)) {
      days.push({ key: `day-${entry.index}`, label: historyDayLabel(entry.ts, now), sessions: [] });
      session = null;
    } else if (previous.ts - entry.ts > gapMs) {
      session = null;
    }
    if (!session) {
      session = { key: `session-${entry.index}`, entries: [] };
      days[days.length - 1].sessions.push(session);
    }
    session.entries.push(entry);
    previous = entry;
  }
  return days;
}
