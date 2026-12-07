// The complete history of one note: every save is one row of an SQLite file and nothing is ever
// dropped, so any past save can be read back exactly. Node only: the dev server's bridge and the
// MCP server use it, the app in the browser never does.
//
// A row holds one Automerge change, which is what makes an old save readable again: load every row
// in ONE call and the document can be viewed at any change. Fed one row at a time each row takes
// longer than the one before (5,000 rows take 2.8 s); in one call 300,000 changes take 2.2 s.
//
// `compact()` folds every row into one compact row (far smaller; the old saves stay readable because
// the compact row still contains every change). It rewrites the whole file, so it belongs in an idle
// moment, not on every keystroke: `shouldCompact()` says when it is worth it.
//
// Automerge and node:sqlite are loaded when a log is first opened, so a checkout without the
// package still starts; its notes are saved as before, only the complete history is missing.
import { existsSync, statSync } from "node:fs";

// ------------------------------------------------------------------------------------------------
// The edits that turn one page into another. The server only receives the note's new JSON, nobody
// tells it which character changed, so the edits are worked out from the two pages: blocks are
// matched by id, as few blocks as possible are relocated, text is compared by common prefix/suffix.
//
//   { op: "text",   path, at, del, ins }   the string at `path`: replace `del` characters at `at`
//   { op: "insert", path, at, values }     the list at `path`: insert `values` at index `at`
//   { op: "delete", path, at, count }      the list at `path`: remove `count` items at index `at`
//   { op: "set",    path, key, value }     the object at `path`: assign `key`
//   { op: "unset",  path, key }            the object at `path`: delete `key`
//
// A `path` is a list of keys and indices from the page root, e.g. ["blocks", 2, "children", 0].
// ------------------------------------------------------------------------------------------------

const clone = (v) => structuredClone(v);
const getAt = (o, path) => path.reduce((acc, k) => acc[k], o);
const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isLowSurrogate = (c) => c >= 0xdc00 && c <= 0xdfff;
const isHighSurrogate = (c) => c >= 0xd800 && c <= 0xdbff;

/** Key-order-insensitive comparison of two JSON values. */
const normalize = (v) => {
  if (Array.isArray(v)) return v.map(normalize);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, normalize(v[k])]));
  return v;
};
const same = (a, b) => JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));

/** The one edit that turns `a` into `b`: [index, deleted, inserted]. A boundary never splits a surrogate pair. */
function textEdit(a, b) {
  let pre = 0;
  const max = Math.min(a.length, b.length);
  while (pre < max && a[pre] === b[pre]) pre += 1;
  if (pre > 0 && (isLowSurrogate(a.charCodeAt(pre)) || isLowSurrogate(b.charCodeAt(pre)))) pre -= 1;
  let suf = 0;
  while (suf < max - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf += 1;
  if (suf > 0 && (isHighSurrogate(a.charCodeAt(a.length - suf - 1)) || isHighSurrogate(b.charCodeAt(b.length - suf - 1)))) suf -= 1;
  return [pre, a.length - pre - suf, b.slice(pre, b.length - suf)];
}

/** Indices of a longest strictly increasing subsequence of `seq` (empty for an empty sequence). */
function longestIncreasing(seq) {
  const tails = []; // tails[n - 1]: index in seq of the smallest tail of an increasing subsequence of length n
  const prev = seq.map(() => -1);
  for (const [i, v] of seq.entries()) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (seq[tails[m]] >= v) hi = m;
      else lo = m + 1;
    }
    if (lo > 0) prev[i] = tails[lo - 1];
    tails[lo] = i;
  }
  const out = [];
  for (let i = tails[tails.length - 1]; i !== undefined && i !== -1; i = prev[i]) out.push(i);
  return out.reverse();
}

/** As JSON would have it: a value that is `undefined` becomes null, a key with it is left out. */
function storable(v) {
  if (v === undefined) return null;
  if (Array.isArray(v)) return v.map(storable);
  if (v && typeof v === "object") {
    const out = {};
    for (const [k, x] of Object.entries(v)) if (x !== undefined) out[k] = storable(x);
    return out;
  }
  return v;
}

/** Set, replace or drop the keys of an object. A key's value is atomic: props are small and rarely change. */
function planKeys(ops, path, was, now) {
  if (!isPlainObject(was) || !isPlainObject(now)) {
    if (same(was, now)) return;
    const parent = path.slice(0, -1);
    const key = path[path.length - 1];
    ops.push(now === undefined ? { op: "unset", path: parent, key } : { op: "set", path: parent, key, value: storable(now) });
    return;
  }
  for (const k of Object.keys(now)) if (!same(was[k], now[k])) ops.push({ op: "set", path, key: k, value: storable(now[k]) });
  for (const k of Object.keys(was)) if (!(k in now)) ops.push({ op: "unset", path, key: k });
}

/** Inline items have no id, so they are compared by position; the text inside one is spliced. */
function planContent(ops, path, was, now) {
  if (same(was, now)) return;
  if (!Array.isArray(was) || !Array.isArray(now)) return planKeys(ops, path, was, now);
  const n = Math.min(was.length, now.length);
  for (let i = 0; i < n; i += 1) {
    const a = was[i];
    const b = now[i];
    if (same(a, b)) continue;
    if (isPlainObject(a) && isPlainObject(b) && typeof a.text === "string" && typeof b.text === "string") {
      const { text: _ta, ...restA } = a;
      const { text: _tb, ...restB } = b;
      const [at, del, ins] = textEdit(a.text, b.text);
      if (del || ins) ops.push({ op: "text", path: [...path, i, "text"], at, del, ins });
      planKeys(ops, [...path, i], restA, restB);
    } else planKeys(ops, [...path, i], a, b);
  }
  if (was.length > now.length) ops.push({ op: "delete", path, at: now.length, count: was.length - now.length });
  else if (now.length > was.length) ops.push({ op: "insert", path, at: was.length, values: storable(now.slice(was.length)) });
}

function planBlock(ops, path, was, now) {
  if (same(was, now)) return; // almost every block of almost every save: nothing to do
  if (!isPlainObject(was) || !isPlainObject(now)) return planKeys(ops, path, was, now);
  const { id: _ia, type: typeA, props: propsA, content: contentA, children: childrenA, ...restA } = was;
  const { id: _ib, type: typeB, props: propsB, content: contentB, children: childrenB, ...restB } = now;
  if (typeA !== typeB) ops.push({ op: "set", path, key: "type", value: typeB });
  planKeys(ops, [...path, "props"], propsA, propsB);
  planContent(ops, [...path, "content"], contentA, contentB);
  planBlocks(ops, [...path, "children"], childrenA, childrenB);
  planKeys(ops, path, restA, restB);
}

/** Edits that bring the block list at `path` from `was` to `now`. */
function planBlocks(ops, path, was, now) {
  if (same(was, now)) return;
  if (!Array.isArray(was) || !Array.isArray(now)) return planKeys(ops, path, was, now);
  const keep = new Set(now.map((b) => (isPlainObject(b) ? b.id : undefined)));
  // A block survives if its id is still wanted and it is the first with that id.
  const seen = new Set();
  const alive = was.map((b) => {
    const id = isPlainObject(b) ? b.id : undefined;
    const dup = seen.has(id);
    seen.add(id);
    return isPlainObject(b) && keep.has(id) && !dup;
  });
  const rest = was.filter((_, i) => alive[i]);
  const at = new Map(rest.map((b, k) => [b.id, k]));
  // Each surviving block is claimed once, by the first place in the new order that asks for it. A
  // later block with the same id (a pasted copy), or one without an id where another came first,
  // counts as a new block.
  const claimed = new Set();
  const target = now.map((b) => {
    const k = isPlainObject(b) ? (at.get(b.id) ?? -1) : -1; // for each place in the new order: the surviving block, or a new one
    if (k < 0 || claimed.has(k)) return -1;
    claimed.add(k);
    return k;
  });
  // Relocating a block stores a whole copy, so as few as possible move: the survivors already in
  // the right relative order stay, everything else is taken out and put back.
  const survivors = target.filter((k) => k >= 0);
  const inOrder = new Set(longestIncreasing(survivors).map((i) => survivors[i]));

  // Removals first, as runs, back to front, so the other indices stay valid.
  const removals = [];
  for (let i = 0; i < was.length; i += 1) {
    if (alive[i] && inOrder.has(at.get(was[i].id))) continue;
    const last = removals.at(-1);
    if (last && last.at + last.count === i) last.count += 1;
    else removals.push({ op: "delete", path, at: i, count: 1 });
  }
  ops.push(...removals.reverse());
  // Then the new and the relocated blocks, at their places, front to back.
  const additions = [];
  for (const [p, k] of target.entries()) {
    if (k >= 0 && inOrder.has(k)) continue;
    const last = additions.at(-1);
    if (last && last.at + last.values.length === p) last.values.push(storable(now[p]));
    else additions.push({ op: "insert", path, at: p, values: [storable(now[p])] });
  }
  ops.push(...additions);
  // What stayed now lines up with `now`; bring each of those blocks up to date.
  for (const [p, k] of target.entries()) if (k >= 0 && inOrder.has(k)) planBlock(ops, [...path, p], rest[k], now[p]);
}

/** The edits that turn page `was` into page `now`. `was` must be exactly what the log holds. */
function planPageEdits(was, now) {
  const { blocks: wasBlocks, ...wasRest } = was;
  const { blocks: nowBlocks, ...nowRest } = now;
  const ops = [];
  planKeys(ops, [], wasRest, nowRest); // everything outside the blocks is kept as a whole: tags, comments, ...
  planBlocks(ops, ["blocks"], wasBlocks, nowBlocks);
  return ops;
}

/** Applies the edits to the Automerge document, inside `A.change`. */
function applyEdits(d, ops) {
  for (const o of ops) {
    switch (o.op) {
      case "text":
        A.splice(d, o.path, o.at, o.del, o.ins);
        break;
      case "insert":
        A.insertAt(getAt(d, o.path), o.at, ...o.values.map(clone));
        break;
      case "delete":
        A.deleteAt(getAt(d, o.path), o.at, o.count);
        break;
      case "set":
        getAt(d, o.path)[o.key] = clone(o.value);
        break;
      case "unset":
        delete getAt(d, o.path)[o.key];
        break;
      default:
        throw new Error(`unknown edit ${o.op}`);
    }
  }
}

// ------------------------------------------------------------------------------------------------
// The log
// ------------------------------------------------------------------------------------------------

/** Pack once the rows since the last pack are this large: about 2,000 single-character saves. */
const PACK_THRESHOLD_BYTES = 256 * 1024;
const LABEL_SEPARATOR = " | ";

let A = null;
let sqlite = null;
/** Both are loaded on first use, see the top of the file. */
async function loadDependencies() {
  A ??= await import("@automerge/automerge");
  sqlite ??= await import("node:sqlite");
}

/** What the log keeps of a note: everything but the save time, which changes with every save. */
function pageOf(note) {
  if (!isPlainObject(note) || !Array.isArray(note.blocks)) return null;
  const page = {};
  for (const [k, v] of Object.entries(note)) if (k !== "updatedAt" && v !== undefined) page[k] = v;
  return page;
}

/** Run `body` as one transaction; a failed save leaves no row behind. */
function transaction(db, body) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const out = body();
    db.exec("COMMIT");
    return out;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/** Automerge materializes strings as String objects; the app only ever sees plain JSON. */
function toPlain(v) {
  if (v === null || typeof v !== "object") return v;
  if (A.isImmutableString(v) || A.isRawString(v) || v instanceof String) return String(v);
  if (Array.isArray(v)) return v.map(toPlain);
  return Object.fromEntries(Object.keys(v).map((k) => [k, toPlain(v[k])]));
}

const splitMessage = (message) => {
  const at = message?.indexOf(LABEL_SEPARATOR) ?? -1;
  return at === -1 ? { source: message ?? "", label: undefined } : { source: message.slice(0, at), label: message.slice(at + LABEL_SEPARATOR.length) };
};

/**
 * Opens the history of one note in `file`, creating it on first use. Each change carries the time
 * of its save (to the second) and a source such as "editor", "mcp", "external", "restore", with an
 * optional label; those are what the history lists.
 */
export async function openNoteHistoryLog(file, { readOnly = false } = {}) {
  await loadDependencies();
  const { DatabaseSync } = sqlite;
  const db = new DatabaseSync(file, { readOnly });
  if (!readOnly) {
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 3000;
      CREATE TABLE IF NOT EXISTS changes (
        seq INTEGER PRIMARY KEY,
        ts INTEGER NOT NULL,
        source TEXT NOT NULL,
        kind INTEGER NOT NULL DEFAULT 0,
        change BLOB NOT NULL
      );
      CREATE TABLE IF NOT EXISTS marks (
        hash TEXT PRIMARY KEY,
        label TEXT NOT NULL
      )
    `);
  }
  const lastSeq = () => db.prepare("SELECT MAX(seq) AS seq FROM changes").get().seq ?? 0;
  const insert = readOnly ? null : db.prepare("INSERT INTO changes (ts, source, kind, change) VALUES (?, ?, ?, ?)");
  /** Every row up to `at`, in one call. */
  const rebuild = (at) => {
    const chunks = db.prepare("SELECT change FROM changes WHERE seq <= ? ORDER BY seq").all(at).map((row) => row.change);
    return chunks.length ? A.loadIncremental(A.init(), Buffer.concat(chunks)) : A.init();
  };
  const fileBytes = () => (existsSync(file) ? statSync(file).size : 0) + (existsSync(`${file}-wal`) ? statSync(`${file}-wal`).size : 0);
  /** How many rows of each kind there are and how large: kind 0 is one save, kind 1 the compact row. */
  const stored = () => {
    const rows = db.prepare("SELECT kind, COUNT(*) AS n, SUM(LENGTH(change)) AS bytes FROM changes GROUP BY kind").all();
    const by = (kind) => rows.find((r) => r.kind === kind) ?? { n: 0, bytes: 0 };
    return { rows: by(0).n + by(1).n, unpackedRows: by(0).n, unpackedBytes: by(0).bytes, packedBytes: by(1).bytes };
  };
  /** Labels that were put on a save after the fact, by save. */
  const marks = () => {
    try {
      return new Map(db.prepare("SELECT hash, label FROM marks").all().map((m) => [m.hash, m.label]));
    } catch {
      return new Map(); // a read-only log whose file was made before there were labels
    }
  };

  let seq = lastSeq();
  let doc = rebuild(seq);
  let was = toPlain(A.toJS(doc));
  let metaCache = null;
  let lastJson = null; // the last page as it was handed in, for the saves that change nothing
  /** Another process may have written in the meantime: pick up its rows before adding ours. */
  const catchUp = () => {
    const latest = lastSeq();
    if (latest === seq) return;
    seq = latest;
    doc = rebuild(seq);
    was = toPlain(A.toJS(doc));
    metaCache = null;
    lastJson = null;
  };
  const meta = () => (metaCache ??= A.getChangesMetaSince(doc, []));

  return {
    file,

    /**
     * Records one save: the note as it was just written, with its source and an optional label.
     * Returns the hash that names the save in the history, or null when nothing was recorded: a
     * note that equals the last recorded one gets no row, unless `mark` is set, in which case the
     * label is put on that last save instead (a name for a save the user wants to find again).
     */
    record(note, { ts, source = "editor", label, mark = false } = {}) {
      const next = pageOf(note);
      if (!next || readOnly) return null;
      const message = label ? `${source}${LABEL_SEPARATOR}${label}` : source;
      const time = Math.floor((ts ?? Date.now()) / 1000);
      const json = JSON.stringify(next);
      let hash = null;
      transaction(db, () => {
        catchUp();
        const ops = json === lastJson ? [] : planPageEdits(was, next);
        lastJson = json;
        if (!ops.length) {
          const latest = mark && label ? meta().at(-1) : null;
          if (latest) {
            db.prepare("INSERT OR REPLACE INTO marks (hash, label) VALUES (?, ?)").run(String(latest.hash), label);
            hash = String(latest.hash);
          }
          return;
        }
        doc = A.change(doc, { time, message }, (d) => applyEdits(d, ops));
        insert.run(time * 1000, source, 0, A.getLastLocalChange(doc));
        seq = lastSeq();
        was = clone(next);
        // Every change is made on top of the latest one, so the new change is the only head.
        const heads = A.getHeads(doc);
        hash = String(heads.length === 1 ? heads[0] : meta().at(-1).hash);
        if (metaCache) metaCache.push({ hash, time, message });
      });
      return hash === null ? null : { hash };
    },

    /** The saves newest first: the `limit` saves before the save number `before`, or the newest
     * `limit` ones. `index` counts from the first save ever, so a page stays the same when new
     * saves come in. */
    entries({ before, offset = 0, limit = 100 } = {}) {
      const all = meta();
      const total = all.length;
      const end = Math.max(0, Math.min(before ?? total, total) - offset);
      const from = Math.max(0, end - limit);
      const slice = all.slice(from, end).reverse();
      const labels = marks();
      return {
        total,
        entries: slice.map((m, i) => {
          const hash = String(m.hash);
          const { source, label } = splitMessage(m.message);
          return { index: end - i - 1, hash, ts: m.time * 1000, source, label: labels.get(hash) ?? label }; // a name the user gave shows first
        }),
      };
    },

    /** The note as it was right after the save named by `hash`, or null if there is no such save. */
    pageAt(hash) {
      if (!/^[0-9a-f]{64}$/.test(hash) || A.getMissingDeps(doc, [hash]).length > 0) return null;
      try {
        return toPlain(A.toJS(A.view(doc, [hash])));
      } catch {
        return null;
      }
    },

    /** How much is stored: `changes` counts the saves whatever kind of row holds them. */
    stats: () => ({ changes: meta().length, fileBytes: fileBytes(), ...stored() }),

    /** Whether the rows added since the last pack have grown as large as a pack is worth. */
    shouldCompact: () => {
      const { unpackedBytes, packedBytes } = stored();
      return unpackedBytes >= Math.max(PACK_THRESHOLD_BYTES, packedBytes);
    },

    /** Folds every row into one compact row. Every save stays readable; it is the whole-history rewrite. */
    compact() {
      if (readOnly) throw new Error("the log is read-only");
      const t0 = performance.now();
      transaction(db, () => {
        catchUp(); // never fold away rows that another process has added since this one loaded
        db.prepare("DELETE FROM changes").run();
        insert.run(Date.now(), "compact", 1, A.save(doc));
      });
      try {
        db.exec("VACUUM");
        db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); // hands the space back to the disk
      } catch {
        // The rows are folded; only the reclaiming failed, for instance because another process is reading.
      }
      seq = lastSeq();
      return performance.now() - t0;
    },

    close: () => db.close(),
  };
}
