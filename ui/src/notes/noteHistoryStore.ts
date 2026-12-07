import type { KnowledgeNote, NoteBlockLike } from "./notesStore";

function inlineTextOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((item) => {
      if (!item || typeof item !== "object") return "";
      const obj = item as Record<string, unknown>;
      if (obj.type === "inlineMath" && obj.props && typeof (obj.props as Record<string, unknown>).latex === "string") {
        return String((obj.props as Record<string, unknown>).latex);
      }
      if (typeof obj.text === "string") return obj.text;
      if (Array.isArray(obj.content)) return inlineTextOf(obj.content);
      return "";
    })
    .join("");
}

function summarizeBlocks(blocks: readonly NoteBlockLike[]): { plainText: string; blocks: number; chars: number } {
  const lines: string[] = [];
  let count = 0;
  const walk = (list: readonly NoteBlockLike[]) => {
    for (const b of list) {
      if (!b || typeof b !== "object") continue;
      count += 1;
      if (b.type === "math" && typeof b.props?.latex === "string" && b.props.latex.trim()) {
        lines.push(b.props.latex.trim());
      } else if (b.type === "paperCard") {
        const s = [b.props?.title, b.props?.paperId, b.props?.userNote]
          .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
          .join(" ");
        if (s) lines.push(s);
      } else if (b.type === "mediaAsset") {
        const s = [b.props?.caption, b.props?.name]
          .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
          .join(" ");
        if (s) lines.push(s);
      } else if (b.type === "chatEmbed") {
        const s = String(b.props?.customTitle || b.props?.title || "").trim();
        if (s) lines.push(s);
      } else if (b.type === "widget") {
        const s = String(b.props?.componentId || "").trim();
        if (s) lines.push(s);
      } else {
        const t = inlineTextOf(b.content).trim();
        if (t) lines.push(t);
      }
      if (Array.isArray(b.children) && b.children.length > 0) walk(b.children);
    }
  };
  walk(blocks);
  const plainText = lines.join("\n");
  return { plainText, blocks: count, chars: plainText.replace(/\s+/g, "").length };
}

export type NoteVersionSource = "auto" | "manual" | "mcp" | "restore-backup";

export interface NoteVersionSnapshot {
  id: string;
  noteId: string;
  ts: number;
  source: NoteVersionSource;
  label?: string;
  title: string;
  blocks: NoteBlockLike[];
  chars: number;
  blockCount: number;
  contentHash: string;
}

export interface LineDiffRow {
  kind: "same" | "add" | "del";
  text: string;
}

const LOCAL_HISTORY_PREFIX = "openresearch-notes-history:";
export const MAX_NOTE_HISTORY_VERSIONS = 80;
export const AUTO_SNAPSHOT_MIN_INTERVAL_MS = 2 * 60 * 1000;

function stripTransientLayoutProps(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripTransientLayoutProps);
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === "heightPx" || k === "widthPx" || k === "collapsed" || k === "sideMapOpen") {
        continue;
      }
      out[k] = stripTransientLayoutProps(v);
    }
    return out;
  }
  return value;
}

/** Lightweight deterministic FNV-1a fingerprint for note title + blocks (ignoring transient resize/collapse UI state). */
export function computeNoteContentFingerprint(title: string, blocks: readonly NoteBlockLike[]): string {
  const normalized = stripTransientLayoutProps(blocks);
  const payload = `${title}\0${JSON.stringify(normalized)}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < payload.length; i += 1) {
    h ^= payload.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${(h >>> 0).toString(16).padStart(8, "0")}_${payload.length}`;
}

/**
 * Prune version list to `maxVersions` while always protecting `manual` and `restore-backup` milestones
 * so automatic or external snapshots never roll off user-saved checkpoints.
 */
export function pruneNoteHistoryVersions(
  versions: readonly NoteVersionSnapshot[],
  maxVersions = MAX_NOTE_HISTORY_VERSIONS,
): NoteVersionSnapshot[] {
  if (versions.length <= maxVersions) return [...versions];
  const protectedIds = new Set<string>();
  for (const v of versions) {
    if (v.source === "manual" || v.source === "restore-backup") {
      protectedIds.add(v.id);
    }
    if (protectedIds.size >= Math.floor(maxVersions / 2)) break;
  }
  const kept: NoteVersionSnapshot[] = [];
  for (const v of versions) {
    if (kept.length < maxVersions - protectedIds.size || protectedIds.has(v.id)) {
      kept.push(v);
      protectedIds.delete(v.id);
    }
    if (kept.length >= maxVersions) break;
  }
  return kept;
}

export function shouldCaptureAutoSnapshot(
  latest: Pick<NoteVersionSnapshot, "ts" | "contentHash" | "chars" | "blockCount"> | null,
  next: { ts: number; contentHash: string; chars: number; blockCount: number; source: NoteVersionSource },
): boolean {
  if (!latest) return true;
  if (latest.contentHash === next.contentHash) return false;
  if (next.source !== "auto") return true;
  if (next.ts - latest.ts >= AUTO_SNAPSHOT_MIN_INTERVAL_MS) return true;
  if (Math.abs(next.chars - latest.chars) >= 120) return true;
  if (Math.abs(next.blockCount - latest.blockCount) >= 2) return true;
  return false;
}

/**
 * Clean LCS line-level diff between an older snapshot's plain text and the current note's plain text.
 * Falls back to a compact sequential diff on huge documents (>400 lines) to stay instantaneous.
 */
export function computeLineDiff(oldText: string, newText: string): LineDiffRow[] {
  const a = oldText ? oldText.split("\n") : [];
  const b = newText ? newText.split("\n") : [];
  if (a.length === 0 && b.length === 0) return [];

  if (a.length * b.length > 160_000) {
    const out: LineDiffRow[] = [];
    const maxLen = Math.max(a.length, b.length);
    for (let i = 0; i < maxLen; i += 1) {
      if (a[i] === b[i]) {
        out.push({ kind: "same", text: a[i] });
      } else {
        if (i < a.length) out.push({ kind: "del", text: a[i] });
        if (i < b.length) out.push({ kind: "add", text: b[i] });
      }
    }
    return out;
  }

  const m = a.length;
  const n = b.length;
  const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) dp[i][j] = dp[i + 1][j + 1] + 1;
      else dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
    }
  }

  const out: LineDiffRow[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push({ kind: "same", text: a[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ kind: "del", text: a[i] });
      i += 1;
    } else {
      out.push({ kind: "add", text: b[j] });
      j += 1;
    }
  }
  while (i < m) out.push({ kind: "del", text: a[i++] });
  while (j < n) out.push({ kind: "add", text: b[j++] });
  return out;
}

export function noteSnapshotPlainText(title: string, blocks: readonly NoteBlockLike[]): string {
  const body = summarizeBlocks(blocks).plainText;
  const cleanTitle = title.trim();
  return cleanTitle ? `# ${cleanTitle}\n${body}` : body;
}

function readLocalHistory(noteId: string): NoteVersionSnapshot[] {
  try {
    const raw = localStorage.getItem(`${LOCAL_HISTORY_PREFIX}${noteId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as NoteVersionSnapshot[]) : [];
  } catch {
    return [];
  }
}

function writeLocalHistory(noteId: string, versions: readonly NoteVersionSnapshot[]): void {
  try {
    localStorage.setItem(
      `${LOCAL_HISTORY_PREFIX}${noteId}`,
      JSON.stringify(pruneNoteHistoryVersions(versions, MAX_NOTE_HISTORY_VERSIONS)),
    );
  } catch {
    // Ignore quota errors
  }
}

export async function fetchNoteHistory(noteId: string): Promise<NoteVersionSnapshot[]> {
  try {
    const res = await fetch(`/__notes/history/${encodeURIComponent(noteId)}`, { cache: "no-store" });
    if (res.ok && (res.headers.get("content-type") ?? "").includes("application/json")) {
      const data = (await res.json()) as { versions?: NoteVersionSnapshot[] };
      if (Array.isArray(data.versions)) {
        writeLocalHistory(noteId, data.versions);
        return data.versions;
      }
    }
  } catch {
    // Fall back to localStorage
  }
  return readLocalHistory(noteId);
}

export async function createNoteVersionSnapshot(
  note: Pick<KnowledgeNote, "id" | "title" | "blocks">,
  opts: { source?: NoteVersionSource; label?: string } = {},
): Promise<NoteVersionSnapshot> {
  const source: NoteVersionSource = opts.source ?? "manual";
  const label = opts.label?.trim() || undefined;
  const stats = summarizeBlocks(note.blocks);
  const ts = Date.now();
  const clonedBlocks = JSON.parse(JSON.stringify(note.blocks)) as NoteBlockLike[];
  const localSnap: NoteVersionSnapshot = {
    id: `ver_${ts.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    noteId: note.id,
    ts,
    source,
    label,
    title: note.title,
    blocks: clonedBlocks,
    chars: stats.chars,
    blockCount: stats.blocks,
    contentHash: computeNoteContentFingerprint(note.title, clonedBlocks),
  };

  try {
    const res = await fetch(`/__notes/history/${encodeURIComponent(note.id)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: note.title,
        blocks: clonedBlocks,
        source,
        label,
      }),
    });
    if (res.ok && (res.headers.get("content-type") ?? "").includes("application/json")) {
      const data = (await res.json()) as { version?: NoteVersionSnapshot; versions?: NoteVersionSnapshot[] };
      if (Array.isArray(data.versions)) {
        writeLocalHistory(note.id, data.versions);
      }
      if (data.version) return data.version;
    }
  } catch {
    // Offline fallback below
  }

  const prev = readLocalHistory(note.id);
  writeLocalHistory(note.id, [localSnap, ...prev]);
  return localSnap;
}

export async function deleteNoteVersionSnapshot(noteId: string, versionId: string): Promise<NoteVersionSnapshot[]> {
  try {
    const res = await fetch(
      `/__notes/history/${encodeURIComponent(noteId)}/${encodeURIComponent(versionId)}`,
      { method: "DELETE" },
    );
    if (res.ok && (res.headers.get("content-type") ?? "").includes("application/json")) {
      const data = (await res.json()) as { versions?: NoteVersionSnapshot[] };
      if (Array.isArray(data.versions)) {
        writeLocalHistory(noteId, data.versions);
        return data.versions;
      }
    }
  } catch {
    // Offline fallback below
  }
  const next = readLocalHistory(noteId).filter((v) => v.id !== versionId);
  writeLocalHistory(noteId, next);
  return next;
}
