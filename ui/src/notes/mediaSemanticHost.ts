import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { extractMediaGalleryItems } from "./mediaGalleryModel";
import type { NoteBlockLike } from "./notesStore";

const MODEL_ID = "tencent/WeMM-Embedding-2B";
const DIM = 256;
const BATCH_SIZE = 8;
const MIN_SIMILARITY = 0.60;
const MODEL_DIR = "models--tencent--WeMM-Embedding-2B";
const WORKER_FILE = fileURLToPath(new URL("./mediaSemanticWorker.py", import.meta.url));
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i;
const CREDENTIAL = /\b(?:sk-[\w-]{12,}|gh[pousr]_[\w]{20,}|AKIA[A-Z0-9]{16}|Bearer\s+[\w.+/~=-]{12,}|(?:api_?key|secret|token|password|passwd|access_key|client_secret)\s*[:=]\s*["']?[\w.+/~=-]{8,})\b|-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|https?:\/\/[^/\s:@]+:[^/\s@]+@/i;
const INLINE_URL = /(?:https?:\/\/|file:\/\/|www\.)[^\s<>]+|\b(?:[\w-]+\.)+[a-z]{2,}[/?#][^\s<>]*/gi;
const PRIVATE_LINK = /[?&](?:access[_-]?token|auth|api[_-]?key|token|password|signature|x-amz-[^=&#]+)=/i;

type DiskNote = { id: string; title: string; updatedAt: number; deletedAt?: number; blocks: NoteBlockLike[] };
type Entry = { id: string; text: string; hash: string };
type VectorRow = { block_id: string; hash: string; vector: Uint8Array };
type WorkerReply = { vectors?: string[]; error?: string };

class SearchError extends Error {
  constructor(readonly code: string, readonly status = 503) {
    super(code);
  }
}

function clipConfig() {
  try {
    return JSON.parse(readFileSync(join(process.env.DX_CLIP_CONFIG_DIR || join(homedir(), ".config/dx-clip"), "settings.json"), "utf8")) as {
      wemm_cache_dir?: string;
      wemm_python?: string;
    };
  } catch {
    return {};
  }
}

function findModel() {
  const clip = clipConfig();
  const explicit = process.env.ORX_NOTES_WEMM_SNAPSHOT;
  const cacheRoots = [
    clip.wemm_cache_dir,
    process.env.DX_CLIP_MODEL_CACHE,
    process.env.HF_HUB_CACHE,
    join(process.env.HF_HOME || join(homedir(), ".cache/huggingface"), "hub"),
    join(homedir(), ".local/share/dx-clip/models"),
    join("/media", basename(homedir()), "Data/dx-clip-models"),
  ];
  const candidates = explicit ? [explicit] : cacheRoots.flatMap((root) => {
    if (!root) return [];
    return [join(root, MODEL_DIR), join(root, "hub", MODEL_DIR)].flatMap((modelRoot) => {
      const ref = join(modelRoot, "refs/main");
      if (!existsSync(ref)) return [];
      const revision = readFileSync(ref, "utf8").trim();
      return /^[a-f\d]{40}$/.test(revision) ? [join(modelRoot, "snapshots", revision)] : [];
    });
  });
  for (const candidate of candidates) {
    if (!existsSync(join(candidate, "config.json")) || !existsSync(join(candidate, "model.safetensors"))) continue;
    const snapshot = realpathSync(candidate);
    const config = readFileSync(join(snapshot, "config.json"));
    if (!String(config).includes("WeMM")) continue;
    const fingerprint = createHash("sha256").update(config);
    for (const name of readdirSync(snapshot, { recursive: true, encoding: "utf8" }).sort()) {
      const file = realpathSync(join(snapshot, name));
      const { size, mtimeMs } = statSync(file);
      fingerprint.update(JSON.stringify([name, file, size, mtimeMs]));
    }
    const modelFingerprint = fingerprint.digest("hex");
    const pythonCandidates = [
      process.env.ORX_NOTES_WEMM_PYTHON, clip.wemm_python, process.env.DX_CLIP_WEMM_PYTHON,
      join(homedir(), "miniconda3/envs/vllm-qwen3vl/bin/python"),
    ];
    const python = pythonCandidates.find((path) => path && existsSync(path)) || "python3";
    return { python, snapshot, key: `${MODEL_ID}:${basename(snapshot)}:${modelFingerprint}:text-v1:${DIM}` };
  }
  throw new SearchError("missing");
}

function readNotes(stateFile: string): DiskNote[] {
  const state = JSON.parse(readFileSync(stateFile, "utf8"));
  if (!Array.isArray(state.notes)) throw new SearchError("unavailable");
  return state.notes;
}

function searchableNote(note: DiskNote) {
  return !note.deletedAt && Array.isArray(note.blocks) &&
    (note.id === "note_media_assets" || note.title?.trim() === "收藏" || note.title?.includes("素材库"));
}

function entriesFor(note: DiskNote): Entry[] {
  return extractMediaGalleryItems(note.blocks).flatMap(({ id, caption, name, summary, tags, linkUrl, block }) => {
    const props = block.props ?? {};
    const fields = [...new Set([caption, name, summary, ...tags].filter(Boolean))];
    const sensitive = props.sensitive === true || props.isSensitive === true ||
      props.isSecret === true || props.is_secret === true;
    if (sensitive || CREDENTIAL.test(linkUrl) || PRIVATE_LINK.test(linkUrl) ||
        fields.some((field) => CREDENTIAL.test(field) || PRIVATE_LINK.test(field))) return [];
    const text = fields.map((field) => field.replace(INLINE_URL, "").trim()).filter(Boolean).join("\n").slice(0, 2048);
    return text ? [{ id, text, hash: createHash("sha256").update(text).digest("hex") }] : [];
  });
}

function score(a: Buffer, b: Buffer) {
  let dot = 0;
  for (let i = 0; i < DIM * 4; i += 4) dot += a.readFloatLE(i) * b.readFloatLE(i);
  return dot;
}

export function createMediaSemanticHost(baseDir: string, stateFile: string) {
  const dbPath = join(baseDir, "media-semantic.sqlite");
  let database: DatabaseSync | undefined;
  let child: ChildProcessWithoutNullStreams | undefined;
  let childKey: string | undefined;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let queue: Promise<unknown> = Promise.resolve();

  function db() {
    if (database) return database;
    mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
    const index = new DatabaseSync(dbPath);
    chmodSync(dbPath, 0o600);
    index.exec(`
      PRAGMA busy_timeout = 2000;
      PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS chunks (
        note_id TEXT NOT NULL, block_id TEXT NOT NULL, model TEXT NOT NULL,
        hash TEXT NOT NULL, vector BLOB NOT NULL,
        PRIMARY KEY (note_id, block_id, model)
      );
    `);
    database = index;
    return index;
  }

  function stop() {
    clearTimeout(idle);
    child?.kill("SIGKILL");
    child = undefined;
    childKey = undefined;
  }

  function openWorker(model: ReturnType<typeof findModel>) {
    clearTimeout(idle);
    if (child && childKey === model.key) return child;
    stop();
    const worker = spawn(model.python, ["-I", WORKER_FILE, model.snapshot], {
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        PATH: process.env.PATH, HOME: homedir(), XDG_CACHE_HOME: process.env.XDG_CACHE_HOME,
        LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH, CUDA_VISIBLE_DEVICES: process.env.CUDA_VISIBLE_DEVICES,
      },
    });
    worker.on("error", () => { if (child === worker) stop(); });
    worker.stdin.on("error", () => { if (child === worker) stop(); });
    worker.on("exit", () => { if (child === worker) stop(); });
    worker.stderr.resume();
    child = worker;
    childKey = model.key;
    return worker;
  }

  async function encode(model: ReturnType<typeof findModel>, texts: string[], signal: AbortSignal) {
    if (signal.aborted) throw new SearchError("timeout");
    try {
      const worker = openWorker(model);
      const result = await new Promise<WorkerReply>((done, reject) => {
        const lines = createInterface({ input: worker.stdout });
        const timeout = setTimeout(abort, 45_000);
        function finish(error?: SearchError, value?: WorkerReply) {
          clearTimeout(timeout);
          signal.removeEventListener("abort", abort);
          worker.off("close", closed);
          lines.close();
          if (error) reject(error);
          else done(value!);
        }
        function abort() {
          stop();
          finish(new SearchError("timeout"));
        }
        const closed = () => finish(new SearchError("incompatible"));
        worker.once("close", closed);
        signal.addEventListener("abort", abort, { once: true });
        lines.once("line", (line) => {
          try {
            finish(undefined, JSON.parse(line));
          } catch {
            stop();
            finish(new SearchError("incompatible"));
          }
        });
        worker.stdin.write(JSON.stringify(texts) + "\n");
      });
      if (result.error) {
        stop();
        throw new SearchError(result.error);
      }
      const vectors = result.vectors?.map((value) => Buffer.from(value, "base64"));
      if (!vectors || vectors.length !== texts.length || vectors.some((value) =>
        value.length !== DIM * 4 || Math.abs(score(value, value) - 1) > 0.01 || !Number.isFinite(score(value, value))
      )) {
        stop();
        throw new SearchError("incompatible");
      }
      return vectors;
    } finally {
      if (child) {
        idle = setTimeout(stop, 60_000);
        idle.unref();
      }
    }
  }

  function prune() {
    if (!database && !existsSync(dbPath)) return;
    const index = db();
    const rows = index.prepare("SELECT note_id, block_id, model, hash FROM chunks").all() as
      { note_id: string; block_id: string; model: string; hash: string }[];
    if (!rows.length) return;
    const indexedNotes = new Set(rows.map(({ note_id }) => note_id));
    const current = new Map(readNotes(stateFile).filter((note) => indexedNotes.has(note.id) && searchableNote(note))
      .map((note) => [note.id, new Map(entriesFor(note).map((entry) => [entry.id, entry.hash]))]));
    const remove = index.prepare("DELETE FROM chunks WHERE note_id = ? AND block_id = ? AND model = ? AND hash = ?");
    for (const row of rows) {
      if (current.get(row.note_id)?.get(row.block_id) !== row.hash) {
        remove.run(row.note_id, row.block_id, row.model, row.hash);
      }
    }
  }

  async function run(payload: Record<string, unknown>, signal: AbortSignal) {
    if (!payload || typeof payload !== "object") throw new SearchError("invalid", 400);
    const { noteId, revision, action } = payload;
    if (typeof noteId !== "string" || !/^[\w-]{1,80}$/.test(noteId) ||
        (action !== "index" && action !== "search" && action !== "clear")) throw new SearchError("invalid", 400);
    if (action === "clear") {
      if (database || existsSync(dbPath)) {
        db().prepare("DELETE FROM chunks WHERE note_id = ?").run(noteId);
      }
      return {};
    }
    const currentNote = () => {
      const note = readNotes(stateFile).find((entry) => entry.id === noteId && searchableNote(entry));
      if (!note || note.updatedAt !== revision) throw new SearchError("stale", 409);
      return note;
    };
    const note = currentNote();
    const entries = entriesFor(note);
    const model = findModel();
    const index = db();
    // Never reuse equal-dimensional vectors from a different model or embedding recipe.
    index.prepare("DELETE FROM chunks WHERE note_id = ? AND model <> ?").run(noteId, model.key);
    const existing = new Map((index.prepare("SELECT block_id, hash, vector FROM chunks WHERE note_id = ? AND model = ?")
      .all(noteId, model.key) as VectorRow[]).map((row) => [row.block_id, row]));
    const pending = entries.filter((entry) => existing.get(entry.id)?.hash !== entry.hash);
    if (action === "index") {
      if (!pending.length) return { indexed: entries.length, total: entries.length };
      const batch = pending.slice(0, BATCH_SIZE);
      const vectors = await encode(model, batch.map((entry) => entry.text), signal);
      currentNote();
      if (signal.aborted) throw new SearchError("timeout");
      const save = index.prepare(`INSERT INTO chunks VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(note_id, block_id, model) DO UPDATE SET hash=excluded.hash, vector=excluded.vector`);
      index.exec("BEGIN");
      try {
        batch.forEach((entry, position) => save.run(noteId, entry.id, model.key, entry.hash, vectors[position]));
        index.exec("COMMIT");
      } catch (error) {
        index.exec("ROLLBACK");
        throw error;
      }
      return { indexed: entries.length - pending.length + batch.length, total: entries.length };
    }
    if (pending.length) throw new SearchError("unindexed", 409);
    const query = typeof payload.query === "string" ? payload.query.trim().slice(0, 512) : "";
    if (!query || CREDENTIAL.test(query) || PRIVATE_LINK.test(query)) return { hits: [] };
    const text = query.replace(INLINE_URL, "").trim();
    if (!text || !entries.length) return { hits: [] };
    const [queryVector] = await encode(model, [text], signal);
    currentNote();
    const hits = entries.map(({ id }) => ({
      id, similarity: score(queryVector, Buffer.from(existing.get(id)!.vector)),
    })).filter((hit) => hit.similarity >= MIN_SIMILARITY)
      .sort((a, b) => b.similarity - a.similarity);
    return { hits: hits.map(({ id }) => id) };
  }

  function handle(req: IncomingMessage, res: ServerResponse, readBody: (req: IncomingMessage, limit: number) => Promise<string>) {
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.setHeader("cache-control", "no-store");
    const host = req.headers.host;
    const origin = req.headers.origin;
    const direct = host && LOCAL_HOST.test(host) &&
      ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? "") &&
      !Object.keys(req.headers).some((key) => key === "forwarded" || key.startsWith("x-forwarded-")) &&
      origin === `http://${host}` && (!req.headers["sec-fetch-site"] || req.headers["sec-fetch-site"] === "same-origin");
    if (!direct || req.method !== "POST") {
      res.statusCode = 403;
      res.end(JSON.stringify({ error: "unavailable" }));
      return;
    }
    const cancel = new AbortController();
    res.once("close", () => cancel.abort());
    void (async () => {
      try {
        const payload = JSON.parse(await readBody(req, 4096));
        const job = queue.then(() => {
          if (cancel.signal.aborted) throw new SearchError("timeout");
          return run(payload, cancel.signal);
        });
        queue = job.catch(() => {});
        const result = await job;
        if (!res.destroyed) res.end(JSON.stringify(result));
      } catch (error) {
        if (res.destroyed) return;
        res.statusCode = error instanceof SearchError ? error.status : 500;
        res.end(JSON.stringify({ error: error instanceof SearchError ? error.code : "unavailable" }));
      }
    })();
  }

  return { handle, prune, close: () => { stop(); database?.close(); } };
}
