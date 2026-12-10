import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  createReadStream,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  watch,
  writeFileSync,
} from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { homedir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin, ViteDevServer } from "vite";
import type { NoteHistoryLog } from "./noteHistoryLog.mjs";
import {
  computeNoteContentFingerprint,
  MAX_NOTE_HISTORY_VERSIONS,
  pruneNoteHistoryVersions,
  shouldCaptureAutoSnapshot,
  type NoteVersionSnapshot,
  type NoteVersionSource,
} from "./noteHistoryStore";
import { countNoteStats, type NoteBlockLike, type NotesStateRevision } from "./notesStore";
import { createMediaSemanticHost } from "./mediaSemanticHost";
import { readOpenCodeGoWindows } from "./openCodeGoQuota";
import {
  classifyUrlSource,
  extractWebClipFromHtml,
  parseShareTextOrUrl,
  type ExtractedWebClip,
} from "./webClipHelpers";
import { isValidComponentId, STARTER_COMPONENTS, type NoteComponentEntry } from "./widgetTypes";

function isSafePublicHttpUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    const h = u.hostname.toLowerCase();
    if (
      h === "localhost" ||
      h === "127.0.0.1" ||
      h === "0.0.0.0" ||
      h === "::1" ||
      h.endsWith(".local") ||
      /^10\./.test(h) ||
      /^192\.168\./.test(h) ||
      /^169\.254\./.test(h) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(h)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function findWeChatFileRoots(): string[] {
  const candidates = [
    process.env.ORX_WECHAT_FILES_DIR,
    join(homedir(), "文档", "xwechat_files"),
    join(homedir(), "Documents", "xwechat_files"),
  ].filter((x): x is string => Boolean(x));

  const msgFileDirs: string[] = [];
  for (const base of candidates) {
    if (!statSync(base, { throwIfNoEntry: false })?.isDirectory()) continue;
    try {
      for (const acc of readdirSync(base, { withFileTypes: true })) {
        if (!acc.isDirectory()) continue;
        const mf = join(base, acc.name, "msg", "file");
        if (statSync(mf, { throwIfNoEntry: false })?.isDirectory()) {
          msgFileDirs.push(realpathSync(mf));
        }
      }
    } catch {
      // ignore unreadable dirs
    }
  }
  return Array.from(new Set(msgFileDirs));
}

interface WeChatTransferredFileItem {
  name: string;
  relToken: string;
  ext: string;
  sizeBytes: number;
  updatedAt: number;
}

function listRecentWeChatFiles(limit = 24): {
  available: boolean;
  roots: string[];
  files: WeChatTransferredFileItem[];
} {
  const roots = findWeChatFileRoots();
  if (roots.length === 0) return { available: false, roots: [], files: [] };
  const items: WeChatTransferredFileItem[] = [];
  const walk = (rootIdx: number, dir: string, depth: number) => {
    if (depth > 3) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const full = join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(rootIdx, full, depth + 1);
      } else if (ent.isFile() && !ent.name.startsWith(".")) {
        try {
          const st = statSync(full);
          const rel = full.slice(roots[rootIdx].length).replace(/^\/+/, "");
          items.push({
            name: ent.name,
            relToken: `${rootIdx}:${rel}`,
            ext: extname(ent.name).toLowerCase(),
            sizeBytes: st.size,
            updatedAt: Math.round(st.mtimeMs),
          });
        } catch {
          // ignore
        }
      }
    }
  };
  roots.forEach((r, idx) => walk(idx, r, 0));
  items.sort((a, b) => b.updatedAt - a.updatedAt);
  return { available: true, roots, files: items.slice(0, limit) };
}

function resolveSafeWeChatFile(relToken: string): string | null {
  const roots = findWeChatFileRoots();
  const match = /^(\d+):(.+)$/.exec(relToken);
  if (!match) return null;
  const root = roots[Number(match[1])];
  if (!root) return null;
  try {
    const target = realpathSync(resolve(root, match[2]));
    if (target === root || !target.startsWith(`${root}/`)) return null;
    return target;
  } catch {
    return null;
  }
}

interface AlphaXivSummaryZh {
  summary?: string;
  originalProblem?: string[];
  solution?: string[];
  keyInsights?: string[];
  results?: string[];
}

function formatChineseOverviewMarkdown(ovZh: {
  title?: string;
  abstract?: string;
  summary?: AlphaXivSummaryZh | null;
  overview?: string | null;
}): string {
  const parts: string[] = [];
  const sum = ovZh.summary;
  if (sum?.summary?.trim()) {
    parts.push(`> **AI 核心导读** — ${sum.summary.trim()}`);
  }
  const sections: Array<[string, string[] | undefined]> = [
    ["研究问题", sum?.originalProblem],
    ["核心方法", sum?.solution],
    ["关键洞察", sum?.keyInsights],
    ["实验结果", sum?.results],
  ];
  const digestLines: string[] = [];
  for (const [label, arr] of sections) {
    if (Array.isArray(arr) && arr.length > 0) {
      digestLines.push(`**${label}**`);
      for (const item of arr.slice(0, 3)) {
        if (typeof item === "string" && item.trim()) {
          digestLines.push(`- ${item.trim()}`);
        }
      }
      digestLines.push("");
    }
  }
  if (digestLines.length > 0) {
    parts.push(digestLines.join("\n").trim());
  }
  if (ovZh.overview && ovZh.overview.trim()) {
    if (parts.length > 0) parts.push("---");
    parts.push(ovZh.overview.trim());
  } else if (parts.length === 0 && ovZh.abstract && /[\u4e00-\u9fff]/.test(ovZh.abstract)) {
    parts.push(`### 中文摘要\n\n${ovZh.abstract.trim()}`);
  }
  return parts.join("\n\n").trim();
}

function readRawBody(req: IncomingMessage, maxBytes = 25 * 1024 * 1024): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error("Asset payload too large (max 25MB)"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

const ASSET_MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
};

const ASSET_EXT_BY_MIME: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/svg+xml": ".svg",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "video/quicktime": ".mov",
};

function readBody(req: IncomingMessage, maxBytes = 10 * 1024 * 1024): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function ensureStarterComponents(componentsDir: string) {
  mkdirSync(componentsDir, { recursive: true });
  for (const item of STARTER_COMPONENTS) {
    const dir = join(componentsDir, item.manifest.id);
    if (statSync(join(dir, "manifest.json"), { throwIfNoEntry: false })?.isFile()) continue;
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "manifest.json"), JSON.stringify(item.manifest, null, 2), "utf8");
    writeFileSync(join(dir, "widget.html"), item.code, "utf8");
  }
}

function listDiskComponents(componentsDir: string): NoteComponentEntry[] {
  ensureStarterComponents(componentsDir);
  const out: NoteComponentEntry[] = [];
  for (const entry of readdirSync(componentsDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !isValidComponentId(entry.name)) continue;
    const mPath = join(componentsDir, entry.name, "manifest.json");
    const cPath = join(componentsDir, entry.name, "widget.html");
    if (!statSync(mPath, { throwIfNoEntry: false })?.isFile()) continue;
    try {
      const manifest = JSON.parse(readFileSync(mPath, "utf8"));
      const code = statSync(cPath, { throwIfNoEntry: false })?.isFile()
        ? readFileSync(cPath, "utf8")
        : "";
      out.push({ manifest: { ...manifest, id: entry.name }, code });
    } catch {
      // Skip corrupted manifest gracefully
    }
  }
  out.sort((a, b) => (b.manifest.updatedAt ?? 0) - (a.manifest.updatedAt ?? 0));
  return out;
}

/**
 * Isolated dev persistence & live component-registry bridge for Notion-aligned notes
 * on the test port (never writes to live orx.db). Watches disk so external MCP edits
 * hot-reload straight into open Notes tabs via `/__notes/events`.
 */
export function notesDevBridge(): Plugin {
  const baseDir =
    process.env.ORX_NOTES_STATE_DIR || join(homedir(), ".local", "share", "openresearch");
  const stateFile = join(baseDir, "notion-notes-dev.json");
  const assetsDir = join(baseDir, "notes-assets");
  const papersCacheDir = join(baseDir, "notes-papers");
  const historyDir = join(baseDir, "notes-history");
  const componentsDir =
    process.env.ORX_NOTES_COMPONENTS_DIR || join(baseDir, "notes-components");

  const SAFE_NOTE_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;

  const historyFilePath = (noteId: string) => join(historyDir, `${noteId}.json`);

  const readNoteHistoryFile = (noteId: string): NoteVersionSnapshot[] => {
    if (!SAFE_NOTE_ID_RE.test(noteId)) return [];
    const fp = historyFilePath(noteId);
    if (!statSync(fp, { throwIfNoEntry: false })?.isFile()) return [];
    try {
      const parsed = JSON.parse(readFileSync(fp, "utf8"));
      return Array.isArray(parsed) ? (parsed as NoteVersionSnapshot[]) : [];
    } catch {
      return [];
    }
  };

  const writeNoteHistoryFile = (noteId: string, versions: NoteVersionSnapshot[]) => {
    if (!SAFE_NOTE_ID_RE.test(noteId)) return;
    mkdirSync(historyDir, { recursive: true });
    const fp = historyFilePath(noteId);
    const tmp = `${fp}.tmp`;
    writeFileSync(
      tmp,
      JSON.stringify(pruneNoteHistoryVersions(versions, MAX_NOTE_HISTORY_VERSIONS), null, 2),
      "utf8",
    );
    renameSync(tmp, fp);
  };

  const maybeAppendNoteSnapshot = (
    note: { id?: string; title?: unknown; blocks?: unknown },
    source: NoteVersionSource,
    label?: string,
  ): NoteVersionSnapshot | null => {
    const noteId = typeof note?.id === "string" ? note.id : "";
    if (!SAFE_NOTE_ID_RE.test(noteId)) return null;
    const title = typeof note.title === "string" ? note.title : "";
    const blocks = Array.isArray(note.blocks) ? (note.blocks as NoteBlockLike[]) : [];
    const stats = countNoteStats(blocks);
    const ts = Date.now();
    const contentHash = computeNoteContentFingerprint(title, blocks);
    const existing = readNoteHistoryFile(noteId);
    const latest = existing[0] ?? null;

    if (
      source === "auto" &&
      !shouldCaptureAutoSnapshot(latest, {
        ts,
        contentHash,
        chars: stats.chars,
        blockCount: stats.blocks,
        source,
      })
    ) {
      return null;
    }
    if (source === "mcp" && latest && latest.contentHash === contentHash) {
      return null;
    }

    const snap: NoteVersionSnapshot = {
      id: `ver_${ts.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      noteId,
      ts,
      source,
      ...(label ? { label } : {}),
      title,
      blocks: JSON.parse(JSON.stringify(blocks)) as NoteBlockLike[],
      chars: stats.chars,
      blockCount: stats.blocks,
      contentHash,
    };
    writeNoteHistoryFile(noteId, [snap, ...existing]);
    return snap;
  };

  // The complete history of every note: one file per note under notes-history/, every save kept (see
  // noteHistoryLog.mjs). Nothing here may fail a save, so every call handles its own error.
  const PACK_IDLE_MS = 8_000;
  type NotesOnDisk = {
    folders?: unknown[];
    notes?: Array<{ id?: string; updatedAt?: number } & Record<string, unknown>>;
  } & Record<string, unknown>;
  const revisionOf = (value: unknown) =>
    createHash("sha256").update(JSON.stringify(value)).digest("hex");
  const stateRevision = (state: NotesOnDisk): NotesStateRevision => ({
    notes: Object.fromEntries((state.notes ?? []).flatMap((note) =>
      typeof note?.id === "string" ? [[note.id, revisionOf(note)]] : [])),
    folders: revisionOf(state.folders ?? []),
  });
  const readNotesStateFile = (): NotesOnDisk | null => {
    try {
      if (!statSync(stateFile, { throwIfNoEntry: false })?.isFile()) return null;
      return JSON.parse(readFileSync(stateFile, "utf8")) as NotesOnDisk;
    } catch {
      return null; // not there, or being replaced right now
    }
  };
  const noteLogFilePath = (noteId: string) => join(historyDir, `${noteId}.sqlite`);
  const noteLogs = new Map<string, Promise<NoteHistoryLog | null>>();
  const noteLogProblems = new Set<string>();
  let noteLogOpener: ((file: string) => Promise<NoteHistoryLog>) | null = null;
  /** Says once why the complete history is not being written; a save must go through all the same. */
  const noteLogProblem = (noteId: string, error: unknown) => {
    const reason = error instanceof Error ? error.message : String(error);
    if (noteLogProblems.has(reason)) return;
    noteLogProblems.add(reason);
    console.warn(`[notes] the complete history of ${noteId} is not being written: ${reason}`);
  };
  const openNoteLog = async (noteId: string): Promise<NoteHistoryLog> => {
    if (!noteLogOpener) ({ openNoteHistoryLog: noteLogOpener } = await import("./noteHistoryLog.mjs"));
    mkdirSync(historyDir, { recursive: true });
    return noteLogOpener(noteLogFilePath(noteId));
  };
  /** The note's history, opened on first use. Null when it cannot be opened. */
  const noteLog = (noteId: string): Promise<NoteHistoryLog | null> => {
    if (!SAFE_NOTE_ID_RE.test(noteId)) return Promise.resolve(null);
    let opening = noteLogs.get(noteId);
    if (!opening) {
      opening = openNoteLog(noteId).catch((error: unknown) => {
        noteLogProblem(noteId, error);
        noteLogs.delete(noteId); // try again on the next save
        return null;
      });
      noteLogs.set(noteId, opening);
    }
    return opening;
  };
  /** Records the note as it was just written. Resolves to the save's hash, or null when nothing was recorded.
   *  With `mark`, a label for a page that is already recorded is put on its save. */
  const recordNote = (note: { id?: unknown }, source: string, label?: string, mark = false): Promise<{ hash: string } | null> =>
    typeof note?.id === "string"
      ? noteLog(note.id)
          .then((log) => log?.record(note, { source, label, mark }) ?? null)
          .catch((error: unknown) => {
            noteLogProblem(note.id as string, error);
            return null;
          })
      : Promise.resolve(null);
  const packTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Packs the history once saving has paused: packing rewrites the whole file, so it waits for a quiet moment. */
  const packWhenIdle = (noteId: string) => {
    const pending = packTimers.get(noteId);
    if (pending) clearTimeout(pending);
    packTimers.set(
      noteId,
      setTimeout(() => {
        packTimers.delete(noteId);
        void noteLog(noteId)
          .then((log) => log?.shouldCompact() && log.compact())
          .catch((error: unknown) => noteLogProblem(noteId, error));
      }, PACK_IDLE_MS),
    );
  };
  /** Records every note on disk that differs from its last recorded save, as an outside change. Our own
   *  saves are recorded by the time this reads the file and are skipped; what it catches is a write by
   *  an AI tool or another program. */
  const recordOutsideChanges = async (label?: string) => {
    try {
      const disk = readNotesStateFile();
      if (!Array.isArray(disk?.notes)) return;
      for (const note of disk.notes) {
        const saved = await recordNote(note, "external", label);
        if (saved && typeof note.id === "string") packWhenIdle(note.id);
      }
    } catch {
      // the file is being replaced right now; the next change event reads it again
    }
  };

  const mcpServerPath = fileURLToPath(new URL("./mcp-server.mjs", import.meta.url));
  let lastSelfNotesWrite = 0;
  let lastSelfCompWrite = 0;
  function setBoundedCache<T>(cache: Map<string, T>, key: string, val: T, maxEntries: number) {
    if (cache.has(key)) {
      cache.delete(key);
    } else if (cache.size >= maxEntries) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(key, val);
  }

  const paperOverviewCache = new Map<
    string,
    {
      source: "overview_zh" | "pending_zh";
      zhTitle: string;
      markdown: string;
      pdfUrl: string;
      fetchedAt: number;
    }
  >();
  const paperFullTextCache = new Map<
    string,
    { fullTextMarkdown: string; pdfUrl: string; fetchedAt: number }
  >();
  const webClipCache = new Map<string, ExtractedWebClip>();
  const inFlightPdfDownloads = new Map<string, Promise<{ path: string; bytes: number }>>();
  const PAPER_ID_RE = /^(?:[0-9]{4}\.[0-9]{4,5}(?:v\d+)?|[a-z-]+\/\d{7}(?:v\d+)?)$/i;

  const prunePapersCache = (maxFiles = 45) => {
    try {
      const files = readdirSync(papersCacheDir)
        .filter((f) => f.endsWith(".pdf"))
        .map((f) => {
          const full = join(papersCacheDir, f);
          const st = statSync(full, { throwIfNoEntry: false });
          return st?.isFile() ? { full, mtimeMs: st.mtimeMs } : null;
        })
        .filter((x): x is { full: string; mtimeMs: number } => x !== null)
        .sort((a, b) => b.mtimeMs - a.mtimeMs);
      for (const stale of files.slice(maxFiles)) {
        rmSync(stale.full, { force: true });
      }
    } catch {
      // Best-effort cache pruning
    }
  };

  const ensurePaperPdfCached = (cleanId: string): Promise<{ path: string; bytes: number; cached: boolean }> => {
    mkdirSync(papersCacheDir, { recursive: true });
    const safeFile = `${cleanId.replace(/[^a-zA-Z0-9._-]/g, "__")}.pdf`;
    const destPath = join(papersCacheDir, safeFile);
    const existing = statSync(destPath, { throwIfNoEntry: false });
    if (existing?.isFile() && existing.size > 1024) {
      try {
        const now = new Date();
        utimesSync(destPath, now, now);
      } catch {
        // ignore
      }
      return Promise.resolve({ path: destPath, bytes: existing.size, cached: true });
    }

    const active = inFlightPdfDownloads.get(cleanId);
    if (active) {
      return active.then((r) => ({ ...r, cached: false }));
    }

    const mirrors = [
      `https://export.arxiv.org/pdf/${encodeURIComponent(cleanId)}`,
      `https://arxiv.org/pdf/${encodeURIComponent(cleanId)}`,
    ];
    const reqHeaders = {
      "user-agent": "OpenResearch-Notes/1.0",
      accept: "application/pdf,*/*",
    };

    const job = (async () => {
      let totalLen = 0;
      let supportsRange = false;
      for (const mUrl of mirrors) {
        try {
          const head = await fetch(mUrl, {
            method: "HEAD",
            redirect: "follow",
            headers: reqHeaders,
            signal: AbortSignal.timeout(5500),
          });
          if (head.ok) {
            totalLen = Number(head.headers.get("content-length") || 0);
            supportsRange = (head.headers.get("accept-ranges") || "").toLowerCase().includes("bytes");
            if (totalLen > 0) break;
          }
        } catch {
          // Try next mirror
        }
      }

      let finalBuf: Buffer | null = null;

      // Striped parallel HTTP Range download across export.arxiv.org + arxiv.org (~10-14x faster!)
      if (supportsRange && totalLen > 384 * 1024 && totalLen <= 90 * 1024 * 1024) {
        try {
          const partCount = Math.min(8, Math.max(3, Math.ceil(totalLen / (640 * 1024))));
          const chunkSize = Math.ceil(totalLen / partCount);
          const slices = await Promise.all(
            Array.from({ length: partCount }, async (_, idx) => {
              const start = idx * chunkSize;
              const end = Math.min(totalLen - 1, (idx + 1) * chunkSize - 1);
              const primary = mirrors[idx % mirrors.length];
              const backup = mirrors[(idx + 1) % mirrors.length];
              for (const targetUrl of [primary, backup]) {
                try {
                  const r = await fetch(targetUrl, {
                    redirect: "follow",
                    headers: { ...reqHeaders, Range: `bytes=${start}-${end}` },
                    signal: AbortSignal.timeout(20_000),
                  });
                  if (r.status === 206) {
                    const ab = await r.arrayBuffer();
                    if (ab.byteLength === end - start + 1) return Buffer.from(ab);
                  }
                } catch {
                  // Retry on backup mirror
                }
              }
              throw new Error("Range slice incomplete");
            }),
          );
          finalBuf = Buffer.concat(slices);
        } catch {
          finalBuf = null;
        }
      }

      // Clean single-stream fallback if Range probing/slicing was unsupported
      if (!finalBuf) {
        for (const mUrl of mirrors) {
          try {
            const r = await fetch(mUrl, {
              redirect: "follow",
              headers: reqHeaders,
              signal: AbortSignal.timeout(45_000),
            });
            if (r.ok) {
              finalBuf = Buffer.from(await r.arrayBuffer());
              break;
            }
          } catch {
            // Try next mirror
          }
        }
      }

      if (!finalBuf || finalBuf.length < 1024 || finalBuf.subarray(0, 5).toString("ascii") !== "%PDF-") {
        throw new Error("Upstream did not return a valid PDF document.");
      }

      const tmpPath = `${destPath}.${process.pid}.${Date.now()}.tmp`;
      writeFileSync(tmpPath, finalBuf);
      renameSync(tmpPath, destPath);
      prunePapersCache();
      return { path: destPath, bytes: finalBuf.length };
    })();

    inFlightPdfDownloads.set(cleanId, job);
    void job.finally(() => inFlightPdfDownloads.delete(cleanId)).catch(() => {});
    return job.then((r) => ({ ...r, cached: false }));
  };

  const sseClients = new Set<ServerResponse>();
  const broadcast = (event: "notes" | "components") => {
    const frame = `event: ${event}\ndata: ${JSON.stringify({ ts: Date.now() })}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(frame);
      } catch {
        sseClients.delete(res);
      }
    }
  };

  const bridge = {
    configureServer(server: Pick<ViteDevServer, "config" | "middlewares" | "httpServer">) {
      ensureStarterComponents(componentsDir);
      const semanticHost = createMediaSemanticHost(baseDir, stateFile);
      server.middlewares.use("/__notes/media-semantic", (req, res) => semanticHost.handle(req, res, readBody));
      const pruneSemanticIndex = () => {
        try {
          semanticHost.prune();
        } catch (error) {
          server.config.logger.warn(`Unable to prune local media search index: ${error}`);
        }
      };
      pruneSemanticIndex();
      let semanticPruneTimer: ReturnType<typeof setTimeout> | undefined;
      // A note may have been changed by an AI tool while no server was running: what is on disk now
      // belongs in its history all the same.
      void recordOutsideChanges("startup");

      // Watch notes & component registry directories so external MCP writes hot-reload live!
      let compTimer: ReturnType<typeof setTimeout> | null = null;
      let notesTimer: ReturnType<typeof setTimeout> | null = null;
      const watchers: Array<{ close: () => void }> = [];
      const onCompFsEvent = () => {
        if (Date.now() - lastSelfCompWrite < 500) return;
        if (compTimer) clearTimeout(compTimer);
        compTimer = setTimeout(() => broadcast("components"), 180);
      };
      try {
        watchers.push(watch(componentsDir, { recursive: true }, onCompFsEvent));
      } catch {
        try {
          watchers.push(watch(componentsDir, onCompFsEvent));
        } catch {
          // Ignore watch errors on unsupported filesystems
        }
      }
      try {
        mkdirSync(baseDir, { recursive: true });
        watchers.push(
          watch(baseDir, (_ev, filename) => {
            const isStateFile = !filename || filename.includes("notion-notes-dev.json");
            // An outside write can land right after one of ours, inside the quiet time below: record it now.
            if (isStateFile) {
              void recordOutsideChanges();
              clearTimeout(semanticPruneTimer);
              semanticPruneTimer = setTimeout(pruneSemanticIndex, 75);
            }
            if (!isStateFile || Date.now() - lastSelfNotesWrite < 700) return;
            if (notesTimer) clearTimeout(notesTimer);
            notesTimer = setTimeout(() => {
              // Capture an MCP history snapshot for any externally modified notes before broadcasting
              try {
                if (statSync(stateFile, { throwIfNoEntry: false })?.isFile()) {
                  const disk = JSON.parse(readFileSync(stateFile, "utf8")) as {
                    notes?: Array<{ id?: string; title?: unknown; blocks?: unknown }>;
                  };
                  if (Array.isArray(disk.notes)) {
                    for (const n of disk.notes) {
                      maybeAppendNoteSnapshot(n, "auto");
                    }
                  }
                }
              } catch {
                // Ignore history snapshot errors
              }
              broadcast("notes");
            }, 180);
          }),
        );
      } catch {
        // Ignore watch errors on unsupported filesystems
      }
      server.httpServer?.once("close", () => {
        clearTimeout(semanticPruneTimer);
        semanticHost.close();
        for (const w of watchers) {
          try {
            w.close();
          } catch {
            // ignore
          }
        }
        for (const timer of packTimers.values()) clearTimeout(timer);
        for (const opening of noteLogs.values()) {
          void opening.then((log) => log?.close()).catch(() => {});
        }
      });

      // Pasted / Dropped Note Media Assets (`POST /__notes/assets` & `GET /__notes/assets/:file`)
      server.middlewares.use("/__notes/assets", (req, res) => {
        const site = req.headers["sec-fetch-site"];
        if (site && site !== "same-origin" && site !== "none") {
          res.statusCode = 403;
          res.end("Forbidden");
          return;
        }
        const rawPath = (req.url ?? "/").split("?")[0].replace(/^\/+|\/+$/g, "");
        if (req.method === "GET" && rawPath) {
          const safeName = decodeURIComponent(rawPath);
          if (!/^[a-zA-Z0-9._-]+$/.test(safeName)) {
            res.statusCode = 400;
            res.end("Invalid asset name");
            return;
          }
          const fullPath = join(assetsDir, safeName);
          if (!statSync(fullPath, { throwIfNoEntry: false })?.isFile()) {
            res.statusCode = 404;
            res.end("Not found");
            return;
          }
          const ext = safeName.slice(safeName.lastIndexOf(".")).toLowerCase();
          res.setHeader("content-type", ASSET_MIME_BY_EXT[ext] || "application/octet-stream");
          res.setHeader("cache-control", "public, max-age=31536000, immutable");
          res.end(readFileSync(fullPath));
          return;
        }
        if (req.method === "POST" && !rawPath) {
          res.setHeader("content-type", "application/json; charset=utf-8");
          const mime = String(req.headers["content-type"] || "image/png").split(";")[0].trim().toLowerCase();
          const rawHeaderName = String(req.headers["x-filename"] || "").trim();
          const decodedName = rawHeaderName ? decodeURIComponent(rawHeaderName) : "";
          const headerExtMatch = /\.([a-z0-9]{2,5})$/i.exec(decodedName);
          const ext =
            ASSET_EXT_BY_MIME[mime] ||
            (headerExtMatch && ASSET_MIME_BY_EXT[`.${headerExtMatch[1].toLowerCase()}`]
              ? `.${headerExtMatch[1].toLowerCase()}`
              : ".png");
          readRawBody(req)
            .then((buf) => {
              if (buf.length === 0) {
                res.statusCode = 400;
                res.end(JSON.stringify({ error: "Empty file" }));
                return;
              }
              mkdirSync(assetsDir, { recursive: true });
              const fileName = `asset_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}${ext}`;
              writeFileSync(join(assetsDir, fileName), buf);
              res.end(JSON.stringify({ url: `/__notes/assets/${fileName}`, name: decodedName || fileName }));
            })
            .catch((error) => {
              res.statusCode = 400;
              res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
            });
          return;
        }
        res.statusCode = 405;
        res.end();
      });

      // Accelerated Paper PDF Cache & Byte-Range Proxy (`/__notes/paper-pdf?id=2404.09526[&warm=1]`)
      server.middlewares.use("/__notes/paper-pdf", (req, res) => {
        const site = req.headers["sec-fetch-site"];
        if (site && site !== "same-origin" && site !== "none") {
          res.statusCode = 403;
          res.end("Cross-origin access denied.");
          return;
        }
        if (req.method !== "GET" && req.method !== "HEAD") {
          res.statusCode = 405;
          res.end();
          return;
        }
        const parsedUrl = new URL(req.url ?? "/", "http://127.0.0.1");
        const rawId = (parsedUrl.searchParams.get("id") ?? "").trim();
        const warmOnly = parsedUrl.searchParams.get("warm") === "1";
        if (!PAPER_ID_RE.test(rawId)) {
          res.statusCode = 400;
          res.setHeader("content-type", "application/json; charset=utf-8");
          res.end(JSON.stringify({ error: "Invalid arXiv / alphaXiv paper id." }));
          return;
        }
        const cleanId = rawId.replace(/v\d+$/i, "");

        ensurePaperPdfCached(cleanId)
          .then(({ path: pdfPath, bytes, cached }) => {
            if (warmOnly) {
              res.setHeader("content-type", "application/json; charset=utf-8");
              res.end(JSON.stringify({ ok: true, paperId: cleanId, cached, bytes }));
              return;
            }
            res.setHeader("content-type", "application/pdf");
            res.setHeader(
              "content-disposition",
              `inline; filename="${encodeURIComponent(cleanId)}.pdf"`,
            );
            res.setHeader("accept-ranges", "bytes");
            res.setHeader("cache-control", "public, max-age=31536000, immutable");

            const rangeHeader = req.headers.range;
            if (rangeHeader && req.method === "GET") {
              const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
              if (m) {
                const start = m[1] ? Number(m[1]) : 0;
                const end = m[2] ? Math.min(bytes - 1, Number(m[2])) : bytes - 1;
                if (start >= 0 && start <= end && end < bytes) {
                  res.statusCode = 206;
                  res.setHeader("content-range", `bytes ${start}-${end}/${bytes}`);
                  res.setHeader("content-length", String(end - start + 1));
                  createReadStream(pdfPath, { start, end }).pipe(res);
                  return;
                }
              }
            }

            res.statusCode = 200;
            res.setHeader("content-length", String(bytes));
            if (req.method === "HEAD") {
              res.end();
              return;
            }
            createReadStream(pdfPath).pipe(res);
          })
          .catch((error) => {
            res.statusCode = 502;
            res.setHeader("content-type", "application/json; charset=utf-8");
            res.end(
              JSON.stringify({
                error: error instanceof Error ? error.message : String(error),
              }),
            );
          });
      });

      // DX Board already polls the local OpenCode Go account. Forward only quota windows.
      server.middlewares.use("/__notes/opencode-go-usage", async (req, res) => {
        res.setHeader("content-type", "application/json; charset=utf-8");
        res.setHeader("cache-control", "no-store");
        const site = req.headers["sec-fetch-site"];
        if (site && site !== "same-origin" && site !== "none") {
          res.statusCode = 403;
          res.end(JSON.stringify({ windows: [] }));
          return;
        }
        if (req.method !== "GET") {
          res.statusCode = 405;
          res.end(JSON.stringify({ windows: [] }));
          return;
        }

        try {
          const response = await fetch("http://127.0.0.1:9800/api/v1/quotas", {
            signal: AbortSignal.timeout(3_000),
            redirect: "error",
          });
          if (!response.ok) throw new Error("DX Board quota unavailable");
          res.end(JSON.stringify({ windows: readOpenCodeGoWindows(await response.json()) }));
        } catch {
          res.statusCode = 503;
          res.end(JSON.stringify({ windows: [] }));
        }
      });

      // Antigravity account quota via official `agy usage --json` CLI (`/__notes/antigravity-usage`)
      interface AgyQuotaBucket {
        id: string;
        name: string;
        window: string;
        remainingPercent: number;
        resetTime: string | null;
        description?: string;
      }
      interface AgyQuotaGroup {
        name: string;
        description: string;
        buckets: AgyQuotaBucket[];
      }
      interface AgyQuotaPayload {
        ok: boolean;
        fetchedAt: number;
        groups: AgyQuotaGroup[];
        error?: string;
      }

      const AGY_USAGE_TTL_MS = 60_000;
      const AGY_USAGE_STALE_MS = 5 * 60_000;
      let agyUsageCache: AgyQuotaPayload | null = null;
      let agyUsageInFlight: Promise<AgyQuotaPayload> | null = null;

      const parseAgyUsageJson = (stdout: string): AgyQuotaPayload => {
        const trimmed = stdout.trim();
        const jsonStart = trimmed.indexOf("{");
        const parsed = JSON.parse(jsonStart >= 0 ? trimmed.slice(jsonStart) : trimmed) as {
          command?: {
            data?: {
              groups?: Array<{
                name?: string;
                description?: string;
                buckets?: Array<{
                  id?: string;
                  name?: string;
                  description?: string;
                  window?: string;
                  remaining_fraction?: number;
                  reset_time?: string;
                }>;
              }>;
            };
          };
        };
        const rawGroups = parsed?.command?.data?.groups ?? [];
        const groups: AgyQuotaGroup[] = rawGroups.map((g) => {
          const buckets: AgyQuotaBucket[] = (g.buckets ?? []).map((b) => {
            const frac = Number(b.remaining_fraction ?? 0);
            const pct = Number.isFinite(frac)
              ? Math.round(Math.max(0, Math.min(1, frac)) * 1000) / 10
              : 0;
            const rt =
              typeof b.reset_time === "string" &&
              b.reset_time.length > 0 &&
              !b.reset_time.startsWith("1970-01-01")
                ? b.reset_time
                : null;
            return {
              id: String(b.id ?? ""),
              name: String(b.name ?? ""),
              window: String(b.window ?? ""),
              remainingPercent: pct,
              resetTime: rt,
              description: typeof b.description === "string" ? b.description : undefined,
            };
          });
          buckets.sort((a, b) => {
            const rank = (w: string) => (w === "5h" ? 0 : w === "weekly" ? 1 : 2);
            return rank(a.window) - rank(b.window);
          });
          return {
            name: String(g.name ?? ""),
            description: String(g.description ?? ""),
            buckets,
          };
        });
        return {
          ok: groups.length > 0,
          fetchedAt: Date.now(),
          groups,
        };
      };

      const runAgyUsageFetch = (): Promise<AgyQuotaPayload> => {
        if (agyUsageInFlight) return agyUsageInFlight;
        agyUsageInFlight = new Promise<AgyQuotaPayload>((resolveQuota) => {
          execFile(
            "agy",
            ["usage", "--json"],
            { timeout: 15_000, maxBuffer: 2 * 1024 * 1024 },
            (err, stdout, stderr) => {
              if (err) {
                resolveQuota({
                  ok: false,
                  fetchedAt: Date.now(),
                  groups: agyUsageCache?.groups ?? [],
                  error: String(stderr || err.message || "agy usage failed").trim().slice(0, 240),
                });
                return;
              }
              try {
                const payload = parseAgyUsageJson(stdout);
                if (payload.ok) agyUsageCache = payload;
                resolveQuota(payload);
              } catch (parseErr) {
                resolveQuota({
                  ok: false,
                  fetchedAt: Date.now(),
                  groups: agyUsageCache?.groups ?? [],
                  error:
                    parseErr instanceof Error
                      ? parseErr.message
                      : "Failed to parse agy usage JSON",
                });
              }
            },
          );
        }).finally(() => {
          agyUsageInFlight = null;
        });
        return agyUsageInFlight;
      };

      server.middlewares.use("/__notes/antigravity-usage", (req, res) => {
        res.setHeader("content-type", "application/json; charset=utf-8");
        const site = req.headers["sec-fetch-site"];
        if (site && site !== "same-origin" && site !== "none") {
          res.statusCode = 403;
          res.end(JSON.stringify({ ok: false, error: "Cross-origin access denied." }));
          return;
        }
        if (req.method !== "GET") {
          res.statusCode = 405;
          res.end(JSON.stringify({ ok: false, error: "Method not allowed" }));
          return;
        }
        const u = new URL(req.url ?? "/", "http://127.0.0.1");
        const forceRefresh = u.searchParams.get("refresh") === "1";
        const now = Date.now();
        if (!forceRefresh && agyUsageCache && agyUsageCache.ok) {
          const age = now - agyUsageCache.fetchedAt;
          if (age < AGY_USAGE_TTL_MS) {
            res.end(JSON.stringify(agyUsageCache));
            return;
          }
          if (age < AGY_USAGE_STALE_MS) {
            void runAgyUsageFetch();
            res.end(JSON.stringify(agyUsageCache));
            return;
          }
        }
        void runAgyUsageFetch().then((payload) => {
          res.end(JSON.stringify(payload));
        });
      });

      // WeChat File Transfer Assistant recent files (`/__notes/wechat-files` & `/__notes/wechat-file-raw`)
      server.middlewares.use("/__notes/wechat-files", (req, res) => {
        res.setHeader("content-type", "application/json; charset=utf-8");
        const site = req.headers["sec-fetch-site"];
        if (site && site !== "same-origin" && site !== "none") {
          res.statusCode = 403;
          res.end(JSON.stringify({ error: "Cross-origin access denied." }));
          return;
        }
        if (req.method !== "GET") {
          res.statusCode = 405;
          res.end(JSON.stringify({ error: "Method not allowed" }));
          return;
        }
        res.end(JSON.stringify(listRecentWeChatFiles(24)));
      });

      server.middlewares.use("/__notes/wechat-file-raw", (req, res) => {
        const site = req.headers["sec-fetch-site"];
        if (site && site !== "same-origin" && site !== "none") {
          res.statusCode = 403;
          res.end("Cross-origin access denied.");
          return;
        }
        const u = new URL(req.url ?? "/", "http://127.0.0.1");
        const token = u.searchParams.get("token") ?? "";
        const safePath = resolveSafeWeChatFile(token);
        if (!safePath) {
          res.statusCode = 404;
          res.end("File not found");
          return;
        }
        const ext = extname(safePath).toLowerCase();
        const mimeMap: Record<string, string> = {
          ".pdf": "application/pdf",
          ".html": "text/html; charset=utf-8",
          ".htm": "text/html; charset=utf-8",
          ".md": "text/markdown; charset=utf-8",
          ".txt": "text/plain; charset=utf-8",
          ".csv": "text/plain; charset=utf-8",
          ".json": "application/json; charset=utf-8",
          ".png": "image/png",
          ".jpg": "image/jpeg",
          ".jpeg": "image/jpeg",
          ".webp": "image/webp",
        };
        res.setHeader("content-type", mimeMap[ext] || "application/octet-stream");
        res.end(readFileSync(safePath));
      });

      // Web / Xiaohongshu / WeChat Article Metadata & Snapshot Extractor (`/__notes/web-clip`)
      server.middlewares.use("/__notes/web-clip", (req, res) => {
        res.setHeader("content-type", "application/json; charset=utf-8");
        const site = req.headers["sec-fetch-site"];
        if (site && site !== "same-origin" && site !== "none") {
          res.statusCode = 403;
          res.end(JSON.stringify({ error: "Cross-origin access denied." }));
          return;
        }
        void (async () => {
          try {
            let rawInput = "";
            let refresh = false;
            let wechatToken = "";
            if (req.method === "GET") {
              const u = new URL(req.url ?? "/", "http://127.0.0.1");
              rawInput = u.searchParams.get("input") ?? u.searchParams.get("url") ?? "";
              wechatToken = u.searchParams.get("wechatToken") ?? "";
              refresh = u.searchParams.get("refresh") === "1";
            } else if (req.method === "POST") {
              const body = JSON.parse(await readBody(req)) as {
                input?: string;
                wechatToken?: string;
                refresh?: boolean;
              };
              rawInput = String(body.input ?? "");
              wechatToken = String(body.wechatToken ?? "");
              refresh = Boolean(body.refresh);
            } else {
              res.statusCode = 405;
              res.end(JSON.stringify({ error: "Method not allowed" }));
              return;
            }

            if (wechatToken) {
              const safePath = resolveSafeWeChatFile(wechatToken);
              if (!safePath) {
                res.statusCode = 404;
                res.end(JSON.stringify({ error: "未找到对应的微信传输助手文件" }));
                return;
              }
              const st = statSync(safePath);
              const ext = extname(safePath).toLowerCase();
              const fileName = safePath.split("/").pop() || "file";
              const rawUrl = `/__notes/wechat-file-raw?token=${encodeURIComponent(wechatToken)}`;
              let contentMarkdown = `**微信文件传输助手本地文件** · \`${fileName}\` (${(st.size / 1024).toFixed(1)} KB)`;
              if ([".md", ".txt", ".csv", ".json"].includes(ext) && st.size <= 512 * 1024) {
                contentMarkdown = readFileSync(safePath, "utf8").slice(0, 18_000);
              } else if ([".html", ".htm"].includes(ext) && st.size <= 2 * 1024 * 1024) {
                const parsedHtml = extractWebClipFromHtml(readFileSync(safePath, "utf8"), rawUrl, {
                  hintTitle: fileName,
                });
                res.end(
                  JSON.stringify({
                    ok: true,
                    clip: {
                      ...parsedHtml,
                      url: rawUrl,
                      finalUrl: rawUrl,
                      sourceKind: "local-file",
                      domainLabel: "传输助手",
                      title: parsedHtml.title || fileName,
                    },
                  }),
                );
                return;
              }
              const images = [".png", ".jpg", ".jpeg", ".webp"].includes(ext) ? [rawUrl] : [];
              res.end(
                JSON.stringify({
                  ok: true,
                  clip: {
                    url: rawUrl,
                    finalUrl: rawUrl,
                    sourceKind: "local-file",
                    domainLabel: "传输助手",
                    title: fileName,
                    author: "",
                    summary: `${ext.replace(".", "").toUpperCase() || "FILE"} · ${(st.size / 1024).toFixed(1)} KB`,
                    contentMarkdown,
                    images,
                    fetchedAt: Date.now(),
                  } satisfies ExtractedWebClip,
                }),
              );
              return;
            }

            const parsed = parseShareTextOrUrl(rawInput);
            if (!parsed || !isSafePublicHttpUrl(parsed.url)) {
              res.statusCode = 400;
              res.end(JSON.stringify({ error: "未识别到合法的外网链接或小红书分享口令" }));
              return;
            }

            const cached = webClipCache.get(parsed.url);
            if (!refresh && cached && Date.now() - cached.fetchedAt < 15 * 60 * 1000) {
              res.end(JSON.stringify({ ok: true, clip: cached }));
              return;
            }

            let clip: ExtractedWebClip | null = null;
            try {
              const r = await fetch(parsed.url, {
                redirect: "follow",
                headers: {
                  "user-agent":
                    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
                  accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                  "accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
                },
                signal: AbortSignal.timeout(10_000),
              });
              const finalUrl = r.url && isSafePublicHttpUrl(r.url) ? r.url : parsed.url;
              const html = await r.text();
              clip = extractWebClipFromHtml(html, finalUrl, {
                hintTitle: parsed.hintTitle,
                hintBody: parsed.hintBody,
              });
            } catch {
              const { sourceKind, domainLabel } = classifyUrlSource(parsed.url);
              clip = {
                url: parsed.url,
                finalUrl: parsed.url,
                sourceKind,
                domainLabel,
                title: parsed.hintTitle || parsed.url,
                author: "",
                summary: parsed.hintBody,
                contentMarkdown: parsed.hintBody || `原链接：${parsed.url}`,
                images: [],
                fetchedAt: Date.now(),
              };
            }

            const ghMatch = /^https?:\/\/github\.com\/([^/]+)\/([^/?#]+)\/?$/i.exec(clip.finalUrl);
            if (ghMatch && clip.contentMarkdown.length < 400) {
              try {
                const rawMdRes = await fetch(
                  `https://raw.githubusercontent.com/${ghMatch[1]}/${ghMatch[2]}/HEAD/README.md`,
                  { signal: AbortSignal.timeout(5_000) },
                );
                if (rawMdRes.ok) {
                  const readme = (await rawMdRes.text()).trim().slice(0, 14_000);
                  if (readme) {
                    clip = {
                      ...clip,
                      contentMarkdown: clip.summary ? `${clip.summary}\n\n---\n\n${readme}` : readme,
                    };
                  }
                }
              } catch {
                // ignore README fetch error
              }
            }

            setBoundedCache(webClipCache, parsed.url, clip, 40);
            res.end(JSON.stringify({ ok: true, clip }));
          } catch (error) {
            res.statusCode = 500;
            res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
          }
        })();
      });

      // Proxy alphaXiv Official Chinese AI Overview (`overview/zh`) & Full Paper Original (`?fulltext=1`)
      server.middlewares.use("/__notes/paper-overview", (req, res) => {
        res.setHeader("content-type", "application/json; charset=utf-8");
        const site = req.headers["sec-fetch-site"];
        if (site && site !== "same-origin" && site !== "none") {
          res.statusCode = 403;
          res.end(JSON.stringify({ error: "Cross-origin access denied." }));
          return;
        }
        if (req.method !== "GET") {
          res.statusCode = 405;
          res.end(JSON.stringify({ error: "Method not allowed" }));
          return;
        }
        const parsedUrl = new URL(req.url ?? "/", "http://127.0.0.1");
        const rawId = (parsedUrl.searchParams.get("id") ?? "").trim();
        const refresh = parsedUrl.searchParams.get("refresh") === "1";
        const wantFullText = parsedUrl.searchParams.get("fulltext") === "1";
        if (!PAPER_ID_RE.test(rawId)) {
          res.statusCode = 400;
          res.end(JSON.stringify({ error: "Invalid arXiv / alphaXiv paper id." }));
          return;
        }
        const cleanId = rawId.replace(/v\d+$/i, "");
        const uaHeaders = {
          "user-agent": "OpenResearch-Notes/1.0",
          accept: "application/json, text/markdown, text/plain, */*",
        };

        void (async () => {
          try {
            if (wantFullText) {
              const cachedFt = paperFullTextCache.get(cleanId);
              if (!refresh && cachedFt && Date.now() - cachedFt.fetchedAt < 30 * 60 * 1000) {
                res.end(
                  JSON.stringify({
                    ok: true,
                    paperId: cleanId,
                    pdfUrl: cachedFt.pdfUrl,
                    fullTextMarkdown: cachedFt.fullTextMarkdown,
                  }),
                );
                return;
              }
              let pdfUrl = `https://pdfs.assets.alphaxiv.org/${encodeURIComponent(cleanId)}v1.pdf`;
              try {
                const metaRes = await fetch(
                  `https://api.alphaxiv.org/papers/v3/${encodeURIComponent(cleanId)}`,
                  { headers: uaHeaders, signal: AbortSignal.timeout(8_000) },
                );
                if (metaRes.ok) {
                  const meta = (await metaRes.json()) as { universalId?: string; versionLabel?: string };
                  const uid = meta.universalId || cleanId;
                  const vLabel = meta.versionLabel || "";
                  pdfUrl = `https://pdfs.assets.alphaxiv.org/${encodeURIComponent(uid + vLabel)}.pdf`;
                }
              } catch {
                pdfUrl = `https://arxiv.org/pdf/${encodeURIComponent(cleanId)}.pdf`;
              }

              let fullTextMarkdown = "";
              try {
                const ftRes = await fetch(
                  `https://www.alphaxiv.org/abs/${encodeURIComponent(cleanId)}.md`,
                  { headers: uaHeaders, signal: AbortSignal.timeout(12_000) },
                );
                if (ftRes.ok) {
                  fullTextMarkdown = (await ftRes.text()).trim();
                }
              } catch {
                // ignore
              }
              setBoundedCache(
                paperFullTextCache,
                cleanId,
                { fullTextMarkdown, pdfUrl, fetchedAt: Date.now() },
                25,
              );
              res.end(JSON.stringify({ ok: true, paperId: cleanId, pdfUrl, fullTextMarkdown }));
              return;
            }

            const cached = paperOverviewCache.get(cleanId);
            if (!refresh && cached && Date.now() - cached.fetchedAt < 15 * 60 * 1000) {
              res.end(
                JSON.stringify({
                  ok: true,
                  paperId: cleanId,
                  source: cached.source,
                  zhTitle: cached.zhTitle,
                  markdown: cached.markdown,
                  pdfUrl: cached.pdfUrl,
                  overviewUrl: `https://www.alphaxiv.org/zh/overview/${encodeURIComponent(cleanId)}`,
                  absUrl: `https://www.alphaxiv.org/zh/abs/${encodeURIComponent(cleanId)}`,
                }),
              );
              return;
            }

            const metaRes = await fetch(
              `https://api.alphaxiv.org/papers/v3/${encodeURIComponent(cleanId)}`,
              { headers: uaHeaders, signal: AbortSignal.timeout(10_000) },
            );
            if (!metaRes.ok) {
              throw new Error(`alphaXiv metadata HTTP ${metaRes.status}`);
            }
            const meta = (await metaRes.json()) as {
              versionId?: string;
              universalId?: string;
              versionLabel?: string;
            };
            const uid = meta.universalId || cleanId;
            const vLabel = meta.versionLabel || "";
            const pdfUrl = `https://pdfs.assets.alphaxiv.org/${encodeURIComponent(uid + vLabel)}.pdf`;

            let source: "overview_zh" | "pending_zh" = "pending_zh";
            let zhTitle = "";
            let markdown = "";
            if (meta.versionId) {
              const zhRes = await fetch(
                `https://api.alphaxiv.org/papers/v3/${encodeURIComponent(meta.versionId)}/overview/zh`,
                { headers: uaHeaders, signal: AbortSignal.timeout(12_000) },
              );
              if (zhRes.ok) {
                const ovZh = (await zhRes.json()) as {
                  title?: string;
                  abstract?: string;
                  summary?: AlphaXivSummaryZh | null;
                  overview?: string | null;
                };
                zhTitle = (ovZh.title || "").trim();
                markdown = formatChineseOverviewMarkdown(ovZh);
                if (markdown) source = "overview_zh";
              }
            }

            setBoundedCache(
              paperOverviewCache,
              cleanId,
              { source, zhTitle, markdown, pdfUrl, fetchedAt: Date.now() },
              40,
            );
            res.end(
              JSON.stringify({
                ok: true,
                paperId: cleanId,
                source,
                zhTitle,
                markdown,
                pdfUrl,
                overviewUrl: `https://www.alphaxiv.org/zh/overview/${encodeURIComponent(cleanId)}`,
                absUrl: `https://www.alphaxiv.org/zh/abs/${encodeURIComponent(cleanId)}`,
              }),
            );
          } catch (error) {
            res.statusCode = 502;
            res.end(
              JSON.stringify({
                error: error instanceof Error ? error.message : String(error),
                overviewUrl: `https://www.alphaxiv.org/zh/overview/${encodeURIComponent(cleanId)}`,
              }),
            );
          }
        })();
      });

      // Unfurl Social / Web Links (`/__notes/unfurl?url=...` — Xiaohongshu, Bilibili, GitHub, Web OG metadata)
      server.middlewares.use("/__notes/unfurl", (req, res) => {
        res.setHeader("content-type", "application/json; charset=utf-8");
        const site = req.headers["sec-fetch-site"];
        if (site && site !== "same-origin" && site !== "none") {
          res.statusCode = 403;
          res.end(JSON.stringify({ error: "Cross-origin access denied." }));
          return;
        }
        if (req.method !== "GET") {
          res.statusCode = 405;
          res.end(JSON.stringify({ error: "Method not allowed" }));
          return;
        }
        const parsed = new URL(req.url ?? "/", "http://127.0.0.1");
        const rawUrl = (parsed.searchParams.get("url") ?? "").trim();
        let target: URL;
        try {
          target = new URL(rawUrl);
          if (target.protocol !== "http:" && target.protocol !== "https:") {
            throw new Error("Only http/https URLs supported");
          }
          // Block private/loopback SSRF
          const host = target.hostname.toLowerCase();
          if (
            host === "localhost" ||
            host === "127.0.0.1" ||
            host === "0.0.0.0" ||
            host.startsWith("10.") ||
            host.startsWith("192.168.") ||
            host === "::1"
          ) {
            throw new Error("Local network URLs are not allowed");
          }
        } catch (err) {
          res.statusCode = 400;
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : "Invalid URL" }));
          return;
        }

        const extractMeta = (html: string, propName: string): string => {
          const re1 = new RegExp(
            `<meta[^>]+(?:property|name)=["']${propName}["'][^>]+content=["']([^"']+)["']`,
            "i",
          );
          const re2 = new RegExp(
            `<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${propName}["']`,
            "i",
          );
          const m = re1.exec(html) || re2.exec(html);
          return m ? m[1].replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim() : "";
        };

        void (async () => {
          try {
            const r = await fetch(target.toString(), {
              redirect: "follow",
              headers: {
                "user-agent":
                  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
                accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                "accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
              },
              signal: AbortSignal.timeout(6000),
            });
            const resolvedUrl = r.url || target.toString();
            const html = (await r.text()).slice(0, 140_000);
            const titleTag = /<title[^>]*>([^<]+)<\/title>/i.exec(html)?.[1]?.trim() ?? "";
            const title =
              extractMeta(html, "og:title") ||
              extractMeta(html, "twitter:title") ||
              titleTag.replace(/\s*-\s*小红书.*$/i, "").trim();
            const description =
              extractMeta(html, "og:description") ||
              extractMeta(html, "description") ||
              extractMeta(html, "twitter:description");
            const coverImage =
              extractMeta(html, "og:image") ||
              extractMeta(html, "twitter:image");
            res.end(
              JSON.stringify({
                ok: true,
                url: rawUrl,
                resolvedUrl,
                title,
                description,
                coverImage,
              }),
            );
          } catch (error) {
            res.end(
              JSON.stringify({
                ok: false,
                url: rawUrl,
                resolvedUrl: rawUrl,
                title: "",
                description: "",
                coverImage: "",
                error: error instanceof Error ? error.message : String(error),
              }),
            );
          }
        })();
      });

      // Older gallery tabs can still have preview requests in flight.
      for (const path of ["/__notes/favicon", "/__notes/frame-check", "/__notes/web-shot", "/__notes/warm-batch"]) {
        server.middlewares.use(path, (_req, res) => {
          res.statusCode = 410;
          res.end();
        });
      }

      // Live SSE stream for MCP-driven component & note updates
      server.middlewares.use("/__notes/events", (req, res) => {
        if (req.method !== "GET") {
          res.statusCode = 405;
          res.end();
          return;
        }
        res.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache, no-transform",
          connection: "keep-alive",
        });
        res.write(`event: ready\ndata: {}\n\n`);
        sseClients.add(res);
        const cleanup = () => sseClients.delete(res);
        req.on("close", cleanup);
        res.on("close", cleanup);
      });

      // Component Registry CRUD (`/__notes/components` & `/__notes/components/:id`)
      server.middlewares.use("/__notes/components", (req, res) => {
        res.setHeader("content-type", "application/json; charset=utf-8");
        const site = req.headers["sec-fetch-site"];
        if (site && site !== "same-origin" && site !== "none") {
          res.statusCode = 403;
          res.end(JSON.stringify({ error: "Cross-origin access denied." }));
          return;
        }
        const rawPath = (req.url ?? "/").split("?")[0].replace(/^\/+|\/+$/g, "");
        if (req.method === "GET" && !rawPath) {
          try {
            res.end(
              JSON.stringify({
                stateFile,
                componentsDir,
                mcpServerPath,
                components: listDiskComponents(componentsDir),
              }),
            );
          } catch (error) {
            res.statusCode = 500;
            res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
          }
          return;
        }
        if (req.method === "PUT" && rawPath) {
          const id = decodeURIComponent(rawPath);
          if (!isValidComponentId(id)) {
            res.statusCode = 400;
            res.end(JSON.stringify({ error: "Invalid component id (use lowercase letters, digits, - or _)." }));
            return;
          }
          readBody(req)
            .then((body) => {
              const parsed = JSON.parse(body) as NoteComponentEntry;
              const dir = join(componentsDir, id);
              mkdirSync(dir, { recursive: true });
              const manifest = {
                ...parsed.manifest,
                id,
                updatedAt: Date.now(),
              };
              lastSelfCompWrite = Date.now();
              writeFileSync(join(dir, "widget.html"), String(parsed.code ?? ""), "utf8");
              writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
              lastSelfCompWrite = Date.now();
              broadcast("components");
              res.end(JSON.stringify({ ok: true, component: { manifest, code: String(parsed.code ?? "") } }));
            })
            .catch((error) => {
              res.statusCode = 400;
              res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
            });
          return;
        }
        if (req.method === "DELETE" && rawPath) {
          const id = decodeURIComponent(rawPath);
          if (!isValidComponentId(id)) {
            res.statusCode = 400;
            res.end(JSON.stringify({ error: "Invalid component id." }));
            return;
          }
          try {
            lastSelfCompWrite = Date.now();
            rmSync(join(componentsDir, id), { recursive: true, force: true });
            lastSelfCompWrite = Date.now();
            broadcast("components");
            res.end(JSON.stringify({ ok: true }));
          } catch (error) {
            res.statusCode = 500;
            res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
          }
          return;
        }
        res.statusCode = 405;
        res.end(JSON.stringify({ error: "Method not allowed" }));
      });

      // Note Version History API (`GET/POST /__notes/history/:noteId`, `DELETE /__notes/history/:noteId/:versionId`)
      server.middlewares.use("/__notes/history", (req, res) => {
        res.setHeader("content-type", "application/json; charset=utf-8");
        const site = req.headers["sec-fetch-site"];
        if (site && site !== "same-origin" && site !== "none") {
          res.statusCode = 403;
          res.end(JSON.stringify({ error: "Cross-origin access denied." }));
          return;
        }
        const segments = (req.url ?? "/")
          .split("?")[0]
          .replace(/^\/+|\/+$/g, "")
          .split("/")
          .filter(Boolean)
          .map((s) => decodeURIComponent(s));
        const noteId = segments[0] ?? "";
        const versionId = segments[1] ?? "";
        if (!SAFE_NOTE_ID_RE.test(noteId)) {
          res.statusCode = 400;
          res.end(JSON.stringify({ error: "Invalid note id." }));
          return;
        }

        if (req.method === "GET" && !versionId) {
          res.end(JSON.stringify({ noteId, versions: readNoteHistoryFile(noteId) }));
          return;
        }

        if (req.method === "POST" && !versionId) {
          readBody(req)
            .then((body) => {
              const { source: requested, label: requestedLabel, ...content } = JSON.parse(body) as {
                title?: string;
                blocks?: NoteBlockLike[];
                source?: NoteVersionSource;
                label?: string;
              } & Record<string, unknown>;
              const src: NoteVersionSource =
                requested === "manual" || requested === "mcp" || requested === "restore-backup"
                  ? requested
                  : "manual";
              const label = requestedLabel?.trim() || undefined;
              // The complete history keeps the whole note. The request carries what the editor has now;
              // whatever it leaves out comes from the note on disk.
              const page = { id: noteId, ...readNotesStateFile()?.notes?.find((n) => n.id === noteId), ...content };
              const snap = maybeAppendNoteSnapshot(
                { id: noteId, title: content.title ?? "", blocks: content.blocks ?? [] },
                src,
                label,
              );
              // Only a name the user gives is put on the page's last save; a plain backup must not rename it.
              void recordNote(page, src, label, src === "manual").then((saved) => {
                if (saved) packWhenIdle(noteId);
              });
              res.end(JSON.stringify({ ok: true, version: snap, versions: readNoteHistoryFile(noteId) }));
            })
            .catch((error) => {
              res.statusCode = 400;
              res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
            });
          return;
        }

        if (req.method === "DELETE" && versionId) {
          const next = readNoteHistoryFile(noteId).filter((v) => v.id !== versionId);
          writeNoteHistoryFile(noteId, next);
          res.end(JSON.stringify({ ok: true, versions: next }));
          return;
        }

        res.statusCode = 405;
        res.end(JSON.stringify({ error: "Method not allowed" }));
      });

      // Complete history API (`/__notes/log`). `GET /:noteId` lists the saves newest first (`offset`,
      // `limit`); `GET /:noteId/page/:hash` is the note right after one save; `POST /:noteId/restore`
      // puts one save back as the note's content, after a backup goes into the version history;
      // `POST /:noteId/compact` packs the history file.
      server.middlewares.use("/__notes/log", (req, res) => {
        res.setHeader("content-type", "application/json; charset=utf-8");
        const site = req.headers["sec-fetch-site"];
        if (site && site !== "same-origin" && site !== "none") {
          res.statusCode = 403;
          res.end(JSON.stringify({ error: "Cross-origin access denied." }));
          return;
        }
        const [noteId = "", action = "", hash = ""] = (req.url ?? "/")
          .split("?")[0]
          .replace(/^\/+|\/+$/g, "")
          .split("/")
          .filter(Boolean)
          .map((s) => decodeURIComponent(s));
        if (!SAFE_NOTE_ID_RE.test(noteId)) {
          res.statusCode = 400;
          res.end(JSON.stringify({ error: "Invalid note id." }));
          return;
        }
        const query = new URL(req.url ?? "/", "http://localhost").searchParams;
        // `before` is a save number: the page is the same whatever saves come in meanwhile.
        const before = query.has("before") ? Number(query.get("before")) || undefined : undefined;
        const offset = Math.max(0, Number(query.get("offset")) || 0);
        const limit = Math.min(1000, Math.max(1, Number(query.get("limit")) || 100));

        void (async () => {
          if (req.method === "GET" && !action) {
            const log = await noteLog(noteId);
            const listed = log?.entries({ before, offset, limit }) ?? { total: 0, entries: [] };
            res.end(JSON.stringify({ noteId, ...listed, stats: log?.stats() ?? null }));
            return;
          }
          if (req.method === "GET" && action === "page") {
            const page = (await noteLog(noteId))?.pageAt(hash) ?? null;
            res.statusCode = page ? 200 : 404;
            res.end(JSON.stringify(page ? { page } : { error: "No such save." }));
            return;
          }
          if (req.method === "POST" && action === "restore") {
            const { hash: wanted } = JSON.parse(await readBody(req)) as { hash?: string };
            const page = (await noteLog(noteId))?.pageAt(wanted ?? "");
            if (!page || typeof page.title !== "string" || !Array.isArray(page.blocks)) {
              res.statusCode = 404;
              res.end(JSON.stringify({ error: "No such save." }));
              return;
            }
            const disk = readNotesStateFile();
            const notes = disk?.notes;
            const target = notes?.find((n) => n.id === noteId);
            if (!disk || !notes || !target) {
              res.statusCode = 404;
              res.end(JSON.stringify({ error: "No such note." }));
              return;
            }
            maybeAppendNoteSnapshot(target, "restore-backup", "恢复前自动备份");
            const restored = { ...target, title: page.title, blocks: page.blocks, updatedAt: Date.now() };
            const tmp = `${stateFile}.tmp`;
            lastSelfNotesWrite = Date.now();
            writeFileSync(tmp, JSON.stringify({ ...disk, notes: notes.map((n) => (n.id === noteId ? restored : n)) }, null, 2), "utf8");
            renameSync(tmp, stateFile);
            lastSelfNotesWrite = Date.now();
            void recordNote(restored, "restore").then((saved) => {
              if (saved) packWhenIdle(noteId);
            });
            broadcast("notes");
            res.end(JSON.stringify({ ok: true }));
            return;
          }
          if (req.method === "POST" && action === "compact") {
            const log = await noteLog(noteId);
            if (!log) {
              res.statusCode = 503;
              res.end(JSON.stringify({ error: "The complete history is not available." }));
              return;
            }
            const ms = log.compact();
            res.end(JSON.stringify({ ok: true, ms, stats: log.stats() }));
            return;
          }
          res.statusCode = 405;
          res.end(JSON.stringify({ error: "Method not allowed" }));
        })().catch((error: unknown) => {
          res.statusCode = 500;
          res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
        });
      });

      // Notes State Bridge (`/__notes/state`)
      server.middlewares.use("/__notes/state", (req, res) => {
        res.setHeader("content-type", "application/json; charset=utf-8");
        const site = req.headers["sec-fetch-site"];
        if (site && site !== "same-origin" && site !== "none") {
          res.statusCode = 403;
          res.end(JSON.stringify({ error: "Cross-origin access denied." }));
          return;
        }
        if (req.method === "GET") {
          try {
            const exists = Boolean(statSync(stateFile, { throwIfNoEntry: false })?.isFile());
            const disk = exists ? JSON.parse(readFileSync(stateFile, "utf8")) as NotesOnDisk : { folders: [], notes: [] };
            res.end(JSON.stringify({ ...disk, exists, revision: stateRevision(disk) }));
          } catch (error) {
            res.statusCode = 500;
            res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
          }
          return;
        }
        if (req.method === "PUT") {
          readBody(req)
            .then((body) => {
              const { baseline, updatedNoteIds, deletedNoteIds, ...incoming } = JSON.parse(body) as NotesOnDisk & {
                baseline?: NotesStateRevision;
                updatedNoteIds?: string[];
                deletedNoteIds?: string[];
              };
              let parsed = incoming as NotesOnDisk;
              mkdirSync(dirname(stateFile), { recursive: true });
              let mergedExternal = false;
              let revision: NotesStateRevision | undefined;
              if (baseline !== undefined) {
                if (!baseline || !baseline.notes || typeof baseline.notes !== "object" ||
                    typeof baseline.folders !== "string" || !Array.isArray(parsed.notes) ||
                    !Array.isArray(parsed.folders) ||
                    !Array.isArray(updatedNoteIds) || !updatedNoteIds.every((id) => typeof id === "string") ||
                    !Array.isArray(deletedNoteIds) || !deletedNoteIds.every((id) => typeof id === "string")) {
                  throw new Error("Invalid notes save baseline.");
                }
                const disk = statSync(stateFile, { throwIfNoEntry: false })?.isFile()
                  ? JSON.parse(readFileSync(stateFile, "utf8")) as NotesOnDisk : { folders: [], notes: [] };
                const diskRevision = stateRevision(disk);
                const diskById = new Map((disk.notes ?? []).map((note) => [note.id, note]));
                const incomingById = new Map(parsed.notes.map((note) => [note?.id, note]));
                const updated = new Set(updatedNoteIds);
                const deleted = new Set(deletedNoteIds);
                if (incomingById.size !== parsed.notes.length ||
                    parsed.notes.some((note) => typeof note?.id !== "string" || !note.id ||
                      (!Object.hasOwn(baseline.notes, note.id) && !diskById.has(note.id) && !updated.has(note.id))) ||
                    updatedNoteIds.some((id) => !incomingById.has(id) || deleted.has(id)) ||
                    deletedNoteIds.some((id) => incomingById.has(id) || !Object.hasOwn(baseline.notes, id))) {
                  throw new Error("Invalid note update or deletion.");
                }
                const stale = new Set([...Object.keys(diskRevision.notes), ...Object.keys(baseline.notes)]
                  .filter((id) => diskRevision.notes[id] !== baseline.notes[id] ||
                    (diskById.has(id) && !incomingById.has(id) && !deleted.has(id))));
                // A rejected snapshot writes nothing, so the browser can rebase the whole draft against GET.
                if (stale.size > 0 || diskRevision.folders !== baseline.folders) {
                  for (const id of stale) {
                    const draft = updated.has(id) && incomingById.get(id);
                    if (!draft) continue;
                    const saved = diskById.get(id);
                    if (saved) void recordNote(saved, "external");
                    void recordNote(draft, "editor", "unsaved");
                  }
                  res.statusCode = 409;
                  res.end(JSON.stringify({ error: "Notes changed since the browser loaded them." }));
                  return;
                }
                parsed = {
                  ...disk,
                  folders: parsed.folders,
                  notes: parsed.notes.flatMap((note) => {
                    if (updated.has(note.id!)) return [note];
                    const saved = diskById.get(note.id);
                    return saved ? [saved] : [];
                  }),
                };
                revision = stateRevision(parsed);
              } else if (
                Array.isArray(parsed.notes) &&
                statSync(stateFile, { throwIfNoEntry: false })?.isFile()
              ) {
                try {
                  const disk = JSON.parse(readFileSync(stateFile, "utf8")) as {
                    notes?: Array<{ id?: string; updatedAt?: number } & Record<string, unknown>>;
                  };
                  if (Array.isArray(disk.notes)) {
                    const diskById = new Map(
                      disk.notes.filter((n) => typeof n?.id === "string").map((n) => [n.id!, n]),
                    );
                    parsed.notes = parsed.notes.map((inc) => {
                      const d = inc?.id ? diskById.get(inc.id) : undefined;
                      if (d && (d.updatedAt ?? 0) > (inc.updatedAt ?? 0)) {
                        mergedExternal = true;
                        // The disk is ahead (an AI tool wrote in the meantime) and what the browser has will
                        // not be saved. Keep it in the complete history all the same, behind the disk's version.
                        void recordNote(d, "external");
                        void recordNote(inc, "editor", "unsaved");
                        return d;
                      }
                      return inc;
                    });
                    // Older clients can omit notes created elsewhere. They only purge notes from Trash.
                    const sentIds = new Set(parsed.notes.map((note) => note.id));
                    for (const saved of diskById.values()) {
                      if (!saved.deletedAt && !sentIds.has(saved.id)) {
                        parsed.notes.push(saved);
                        mergedExternal = true;
                      }
                    }
                  }
                } catch {
                  // Ignore unreadable previous state
                }
              }

              const tmp = `${stateFile}.tmp`;
              lastSelfNotesWrite = Date.now();
              writeFileSync(tmp, JSON.stringify(parsed, null, 2), "utf8");
              renameSync(tmp, stateFile);
              lastSelfNotesWrite = Date.now();

              // Throttled automatic version snapshots per note (every >=2 min or significant edit)
              if (Array.isArray(parsed.notes)) {
                try {
                  for (const n of parsed.notes) {
                    maybeAppendNoteSnapshot(n, "auto");
                  }
                } catch {
                  // Never block state save on history error
                }
                // Every change goes into the complete history as well; a note that did not change is skipped.
                for (const n of parsed.notes) {
                  void recordNote(n, "editor").then((saved) => {
                    if (saved && typeof n.id === "string") packWhenIdle(n.id);
                  });
                }
              }

              if (mergedExternal) broadcast("notes");
              res.end(JSON.stringify({ ok: true, mergedExternal, revision }));
            })
            .catch((error) => {
              res.statusCode = 400;
              res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
            });
          return;
        }
        res.statusCode = 405;
        res.end(JSON.stringify({ error: "Method not allowed" }));
      });
    },
  };
  return {
    name: "notes-dev-bridge",
    apply: "serve",
    ...bridge,
    // An explicitly isolated preview can serve its own notes alongside the built UI.
    configurePreviewServer: process.env.ORX_NOTES_STATE_DIR ? bridge.configureServer : undefined,
  };
}
