import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const check = join(import.meta.dirname, "fixtures", "noteHistoryLog.check.mjs");

const mcpServer = join(import.meta.dirname, "../src/notes/mcp-server.mjs");
const CLI_CREATES = ["create", "Written by the command line", "--text", "first line"];

/** The log is Node only, so every phase runs in a plain Node process. */
const run = (file, phase) => {
  const child = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", check, file, phase], { encoding: "utf8" });
  assert.equal(child.status, 0, child.stderr);
  return JSON.parse(child.stdout);
};

test("note history log keeps every save exactly, across packs, two writers and another process", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "orx-note-history-log-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "note_t.sqlite");

  const written = run(file, "write");
  assert.ok(written.saves > 70, "the saves cover typing, new, moved and deleted blocks, a rename, tags, a comment and an AI replace");
  assert.deepEqual(written.unchanged, [null, null, null], "a page that equals the last recorded one gets no row, label or not");
  assert.equal(written.marked, true, "a label given for a page that is already recorded goes on that save");
  assert.equal(written.dueBefore, false, "a few dozen saves are not worth a pack");
  assert.equal(written.dueAfter, false);
  assert.equal(written.rowsAfterCompact, 1, "a pack folds every row into one");
  assert.equal(written.stats.changes, written.saves, "a pack keeps every save");

  const verified = run(file, "verify"); // another process, read-only
  assert.equal(verified.total, written.saves);
  assert.deepEqual(verified.wrong, [], "every page and every listing matches what was saved");
  assert.deepEqual(verified.unknown, [null, null, null], "an unknown save has no page");
  assert.deepEqual(verified.sixthAndSeventhNewest, [verified.total - 6, verified.total - 7]);
  assert.deepEqual(verified.older, [39, 38, 37, 36, 35, 34, 33, 32, 31, 30], "a page asked for by save number is the same whatever saves come in later");
  assert.deepEqual(verified.allNewest, [verified.total - 1, verified.total - 2, verified.total - 3]);
  assert.equal(verified.stats.changes, verified.total);
  assert.equal(verified.stats.rows, verified.total - 40 + 1, "one compact row and the saves made after it");
  assert.equal(verified.stats.unpackedRows, verified.stats.rows - 1);
  assert.ok(verified.stats.packedBytes > 0);
});

test("note history log packs when the rows since the last pack have grown large", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "orx-note-history-log-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const grown = run(join(dir, "note_g.sqlite"), "grow");
  assert.equal(grown.due, true, "2,601 saves are about 300 kB of rows");
  assert.equal(grown.before.unpackedRows, 2601);
  assert.equal(grown.after.rows, 1);
  assert.equal(grown.after.changes, 2601);
  assert.ok(grown.after.packedBytes < grown.before.unpackedBytes / 5, "a pack makes the file several times smaller");
  assert.equal(grown.dueAgain, false);
  assert.deepEqual(grown.texts, ["", "x2599"], "the first and the last save are both readable after the pack");
});

test("writes by the notes MCP server and the orx-note command line are saves in the history, named after the tool", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "orx-note-history-mcp-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { ...process.env, ORX_NOTES_STATE_DIR: dir, ORX_NOTES_COMPONENTS_DIR: join(dir, "comps") };
  const stateFile = join(dir, "notion-notes-dev.json");
  const textOf = (note) => note.blocks.map((b) => (b.content ?? []).map((item) => item.text ?? "").join("")).join("\n");
  const cli = (...args) => {
    const child = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", mcpServer, "--cli", ...args], { encoding: "utf8", env });
    assert.equal(child.status, 0, child.stderr);
    return child.stdout;
  };
  const inspect = async () => {
    // The command line records its last write before it exits, so the history is complete as soon as it returns.
    const note = JSON.parse(readFileSync(stateFile, "utf8")).notes[0];
    const history = run(join(dir, "notes-history", `${note.id}.sqlite`), "inspect");
    return { note, ...history };
  };

  // 1. the command line, with no dev server running
  cli(...CLI_CREATES);
  let history = await inspect();
  assert.equal(history.total, 1);
  assert.deepEqual([history.entries[0].source, history.entries[0].label ?? null], ["mcp", null], "a note the command line creates is the first save");
  cli("edit", `orx-note://${history.note.id}#${history.note.blocks[0].id}`, "--append", " and a second line");
  history = await inspect();
  assert.equal(history.total, 2);
  assert.deepEqual(
    history.entries.map((e) => [e.source, e.label ?? null]),
    [
      ["mcp", null],
      ["mcp", "cli_edit_block"],
    ],
    "the page before the edit was already recorded, the edit is a save named after the tool",
  );
  assert.equal(textOf(history.pages[1]), textOf(history.note), "the last save is the note as it was written");

  // 2. the MCP server over stdio, as AI agents use it
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", mcpServer], { env, stdio: ["pipe", "pipe", "pipe"] });
  t.after(() => child.kill());
  const pending = new Map();
  let buffer = "";
  child.stdout.on("data", (chunk) => {
    buffer += chunk.toString("utf8");
    let nl;
    while ((nl = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      const message = JSON.parse(line);
      pending.get(message.id)?.(message);
      pending.delete(message.id);
    }
  });
  let nextId = 1;
  const rpc = (method, params) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, resolve);
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      setTimeout(() => reject(new Error(`${method} did not answer`)), 15_000).unref();
    });
  await rpc("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "0" } });
  const noteId = JSON.parse(readFileSync(stateFile, "utf8")).notes[0].id;
  const appended = await rpc("tools/call", { name: "append_note_markdown", arguments: { noteId, text: "appended by an AI agent" } });
  assert.ok(!appended.error && !appended.result?.isError, JSON.stringify(appended));
  // The server answers the tool first and records the save right behind it.
  for (let i = 0; i < 40 && history.total < 3; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 150));
    history = await inspect();
  }
  assert.deepEqual(
    history.entries.map((e) => [e.source, e.label ?? null]),
    [
      ["mcp", null],
      ["mcp", "cli_edit_block"],
      ["mcp", "append_note_markdown"],
    ],
  );
  assert.equal(textOf(history.pages[2]), textOf(history.note));
});
