// Runs the note history log in a plain Node process for tests/noteHistoryLog.test.mjs: the log is
// Node only, and the test runner loads packages the way the browser does.
//   node tests/fixtures/noteHistoryLog.check.mjs <log file> <phase>   → one line of JSON
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { openNoteHistoryLog } from "../../src/notes/noteHistoryLog.mjs";

const [file, phase] = process.argv.slice(2);
const paragraph = (id, text) => ({ id, type: "paragraph", props: {}, content: [{ type: "text", text }], children: [] });
const plain = (v) => {
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, plain(v[k])]));
  return v;
};
const same = (a, b) => JSON.stringify(plain(a)) === JSON.stringify(plain(b));
const withoutSaveTime = ({ updatedAt: _updatedAt, ...page }) => page;
const saveTime = (i) => 1_700_000_000_000 + i * 1000;

/** A note's saves, oldest first, each one edit away from the one before. */
function buildSaves() {
  const saves = [];
  const first = { id: "note_t", title: "History test", tags: [], pinned: false, comments: [], blocks: [paragraph("p1", "")], updatedAt: 1 };
  const save = (mutate, source = "editor") => {
    const note = structuredClone(saves.at(-1)?.note ?? first);
    mutate(note);
    saves.push({ note, source });
  };
  save(() => {});
  for (const ch of "OpenResearch notes keep every change 每一次修改都会保留 👍!") save((n) => { n.blocks[0].content[0].text += ch; });
  save((n) => n.blocks.push(paragraph("p2", "")));
  for (const ch of "second paragraph") save((n) => { n.blocks[1].content[0].text += ch; });
  save((n) => n.blocks.unshift(n.blocks.pop()));
  save((n) => { n.title = "History test, renamed"; });
  save((n) => { n.tags = ["a", "b"]; n.pinned = true; });
  save((n) => n.comments.push({ id: "c1", blockId: "p2", text: "a review comment" }));
  save((n) => { n.blocks[1] = { id: "t1", type: "toggle", props: {}, content: [{ type: "text", text: "toggle" }], children: [paragraph("c1", "child")] }; });
  save((n) => { n.blocks[1].children[0].content[0].text += " typed"; });
  save((n) => { n.blocks[1].props.textColor = "red"; });
  save((n) => {
    n.blocks[0].content = [{ type: "text", text: "a " }, { type: "link", href: "https://example.com", content: [{ type: "text", text: "link" }] }, { type: "text", text: " b" }];
  });
  save((n) => n.blocks.splice(0, 1));
  save((n) => { n.blocks = [paragraph("q1", "whole page replaced")]; }, "mcp");
  // Blocks without an id, two blocks with one id, and an empty place: all must survive a round trip.
  const heading = (text) => ({ type: "heading", props: { level: 2 }, content: [{ type: "text", text }], children: [] });
  save((n) => { n.blocks = [heading("no id one"), heading("no id two")]; });
  save((n) => { n.blocks[0].content[0].text = "NO ID ONE"; n.blocks[1].content[0].text = "NO ID TWO"; });
  save((n) => { n.blocks.push({ ...paragraph("dup", "dup a"), props: undefined }, paragraph("dup", "dup b"), null); });
  save((n) => { n.blocks[2].content[0].text = "DUP A"; n.blocks[3].content[0].text = "DUP B"; });
  save((n) => { n.blocks = [null, ...n.blocks.slice(2).reverse(), heading("no id three")]; });
  return saves;
}

const OTHER_PROCESS_AT = 30; // this save comes from a process that opens the log, writes once and exits
const COMPACT_AT = 40;

if (phase === "write") {
  const saves = buildSaves();
  const a = await openNoteHistoryLog(file);
  const b = await openNoteHistoryLog(file); // a second server on the same file
  const hashes = [];
  let dueBefore = null;
  let rowsAfterCompact = null;
  for (const [i, { note, source }] of saves.entries()) {
    if (i === OTHER_PROCESS_AT) {
      // The other process writes while `a` and `b` stay open; `a` must pick up its row before its next save.
      const child = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", import.meta.filename, file, "external"], { encoding: "utf8" });
      if (child.status !== 0) throw new Error(child.stderr);
      hashes.push(JSON.parse(child.stdout).hash);
      continue;
    }
    if (i === 20) dueBefore = a.shouldCompact(); // twenty single-character saves are far too few to be worth a pack
    if (i === COMPACT_AT) {
      a.compact();
      rowsAfterCompact = a.stats().rows;
    }
    const options = { ts: saveTime(i), source, ...(source === "mcp" ? { label: "update_note" } : {}) };
    hashes.push((i % 2 === 0 ? a : b).record(note, options).hash);
  }
  const latest = saves.at(-1).note;
  // The same page twice more, the second time with a new save time: nothing to record.
  const unchanged = [a.record(latest), a.record({ ...latest, updatedAt: 99 }), a.record(latest, { source: "external", label: "startup" })];
  // Nothing new to save, and no name asked for: a plain label changes nothing.
  // Nothing new to save, but a name for the save that holds this page.
  const marked = a.record(latest, { source: "manual", label: "kept by hand", mark: true }).hash;
  const stats = a.stats();
  const dueAfter = a.shouldCompact();
  a.close();
  b.close();
  writeFileSync(`${file}.hashes.json`, JSON.stringify(hashes));
  console.log(JSON.stringify({ saves: saves.length, unchanged, marked: marked === hashes.at(-1), dueBefore, dueAfter, rowsAfterCompact, stats }));
} else if (phase === "external") {
  const log = await openNoteHistoryLog(file);
  const hash = log.record(buildSaves()[OTHER_PROCESS_AT].note, { ts: saveTime(OTHER_PROCESS_AT), source: "external" }).hash;
  log.close();
  console.log(JSON.stringify({ hash }));
} else if (phase === "grow") {
  const log = await openNoteHistoryLog(file);
  let note = { id: "note_g", title: "g", blocks: [paragraph("p", "")], updatedAt: 1 };
  const first = log.record(note);
  for (let i = 0; i < 2600; i += 1) {
    note = structuredClone(note);
    note.blocks[0].content[0].text = `${i}`.padStart(5, "x");
    log.record(note);
  }
  const due = log.shouldCompact();
  const before = log.stats();
  log.compact();
  const after = log.stats();
  const dueAgain = log.shouldCompact();
  // The first save and the last one are both still readable after the pack.
  const texts = [first, log.entries({ limit: 1 }).entries[0]].map((entry) => log.pageAt(entry.hash)?.blocks[0].content[0].text);
  log.close();
  console.log(JSON.stringify({ due, before, after, dueAgain, texts }));
} else if (phase === "verify") {
  const saves = buildSaves();
  const hashes = JSON.parse(readFileSync(`${file}.hashes.json`, "utf8"));
  const log = await openNoteHistoryLog(file, { readOnly: true });
  const { total, entries } = log.entries({ limit: 1000 });
  const wrong = [];
  for (const [i, { note, source }] of saves.entries()) {
    const entry = entries[total - 1 - i];
    if (!same(log.pageAt(entry.hash), withoutSaveTime(note))) wrong.push(`page ${i}`);
    const listed = [entry.hash, entry.index, entry.ts, entry.source, entry.label ?? null];
    const from = i === OTHER_PROCESS_AT ? "external" : source;
    const label = i === saves.length - 1 ? "kept by hand" : from === "mcp" ? "update_note" : null;
    const expected = [hashes[i], i, saveTime(i), from, label];
    if (JSON.stringify(listed) !== JSON.stringify(expected)) wrong.push(`entry ${i}: ${JSON.stringify(listed)} != ${JSON.stringify(expected)}`);
  }
  const sixthAndSeventhNewest = log.entries({ offset: 5, limit: 2 }).entries.map((e) => e.index);
  // Asked for by save number, as the history window does when it is scrolled: the ten saves before number 40.
  const older = log.entries({ before: 40, limit: 10 }).entries.map((e) => e.index);
  const allNewest = log.entries({ limit: 3 }).entries.map((e) => e.index);
  const result = {
    total,
    wrong,
    unknown: [log.pageAt("0".repeat(64)), log.pageAt("junk"), log.pageAt(`${hashes[0]}0`)],
    sixthAndSeventhNewest,
    older,
    allNewest,
    stats: log.stats(),
  };
  log.close();
  console.log(JSON.stringify(result));
} else if (phase === "inspect") {
  // What a history holds, oldest first, for tests that write notes through other programs.
  const log = await openNoteHistoryLog(file, { readOnly: true });
  const { total, entries } = log.entries({ limit: 1000 });
  const oldestFirst = [...entries].reverse();
  const pages = [];
  for (const e of oldestFirst) pages.push(log.pageAt(e.hash));
  log.close();
  console.log(JSON.stringify({ total, entries: oldestFirst, pages }));
} else {
  throw new Error(`unknown phase ${phase}`);
}
