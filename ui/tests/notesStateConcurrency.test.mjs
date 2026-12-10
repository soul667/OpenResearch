import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createServer } from "vite";
import { notesDevBridge } from "../src/notes/devBridge.ts";
import {
  collectMediaAssetToNotes,
  fetchRemoteKnowledgeNotes,
  MEDIA_ASSET_NOTE_ID,
  rebasePendingNotes,
  syncRemoteKnowledgeNotes,
} from "../src/notes/notesStore.ts";

const block = (id, content) => ({ id, content, type: "paragraph" });
const note = (id, updatedAt, blocks, fields = {}) => ({ id, title: id, updatedAt, blocks, ...fields });
const contentOf = (notes, id) => notes.find((entry) => entry.id === id).blocks.map((entry) => entry.content);
const pending = (snapshot, notes, deletedNoteIds = []) => syncRemoteKnowledgeNotes(
  { folders: snapshot.folders, notes },
  { baselineNotes: snapshot.notes, revision: snapshot.revision, deletedNoteIds },
);

test("the dev bridge guards browser snapshots without losing edits during rebase", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "notes-state-test-"));
  const stateFile = join(dir, "notion-notes-dev.json");
  const setState = (...notes) => {
    writeFileSync(stateFile + ".fixture", JSON.stringify({ folders: [], notes }));
    renameSync(stateFile + ".fixture", stateFile);
  };
  const state = () => JSON.parse(readFileSync(stateFile, "utf8"));
  const a = note("a", 100, [block("a-local", "A0"), block("a-remote", "unchanged")]);
  const b = note("b", 100, [block("b-block", "B0")]);
  setState(a, b);

  const prevStateDir = process.env.ORX_NOTES_STATE_DIR;
  const prevComponentsDir = process.env.ORX_NOTES_COMPONENTS_DIR;
  process.env.ORX_NOTES_STATE_DIR = dir;
  process.env.ORX_NOTES_COMPONENTS_DIR = join(dir, "components");
  let bridge;
  try {
    bridge = notesDevBridge();
  } finally {
    if (prevStateDir === undefined) delete process.env.ORX_NOTES_STATE_DIR;
    else process.env.ORX_NOTES_STATE_DIR = prevStateDir;
    if (prevComponentsDir === undefined) delete process.env.ORX_NOTES_COMPONENTS_DIR;
    else process.env.ORX_NOTES_COMPONENTS_DIR = prevComponentsDir;
  }
  const server = await createServer({
    configFile: false, cacheDir: join(dir, "vite"), plugins: [bridge],
    optimizeDeps: { noDiscovery: true },
    server: { host: "127.0.0.1", watch: null, ws: false },
  });
  t.after(async () => {
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const listening = once(server.httpServer, "listening");
  void server.httpServer.listen(0, "127.0.0.1");
  await listening;
  const port = server.httpServer.address().port;
  const statuses = [];
  let beforePut;
  const httpFetch = (path, init) => new Promise((resolve, reject) => {
    if (init?.method === "PUT") beforePut?.();
    const req = request({ host: "127.0.0.1", port, path, method: init?.method, headers: init?.headers }, (res) => {
      if (init?.method === "PUT") statuses.push(res.statusCode);
      res.setEncoding("utf8");
      let body = "";
      res.on("data", (chunk) => { body += chunk; });
      res.on("end", () => resolve(new Response(body, { status: res.statusCode, headers: res.headers })));
      res.on("error", reject);
    });
    req.on("error", reject);
    req.end(init?.body);
  });
  t.mock.method(globalThis, "fetch", httpFetch);

  await t.test("newer browser clock cannot replace an equal-timestamp disk edit or drop an unseen note", async () => {
    setState(a, b);
    const base = await fetchRemoteKnowledgeNotes();
    const draft = { ...base.notes[0], updatedAt: 300, blocks: [block("a-local", "browser draft"), a.blocks[1]] };
    const external = note("a", 100, [a.blocks[0], block("a-remote", "external edit")]);
    const added = note("c", 200, [block("c-new", "unseen note")]);
    setState(external, b, added);
    const latest = state();
    const local = [draft, base.notes[1]];
    assert.equal((await pending(base, local)).status, "conflict");
    assert.equal(statuses.at(-1), 409);
    assert.deepEqual(state(), latest);
    const remote = await fetchRemoteKnowledgeNotes();
    const rebased = rebasePendingNotes(base.notes, local, remote.notes);
    assert.equal((await pending(remote, rebased)).status, "saved");
    assert.equal(statuses.at(-1), 200);
    assert.deepEqual(contentOf(state().notes, "a"), ["browser draft", "external edit"]);
    assert.deepEqual(contentOf(state().notes, "c"), ["unseen note"]);
  });

  await t.test("different-note browser edits and a new note survive a conflict and retry", async () => {
    setState(a, b);
    const [first, second] = await Promise.all([fetchRemoteKnowledgeNotes(), fetchRemoteKnowledgeNotes()]);
    const added = note("c", 300, [block("c-new", "created in first tab")]);
    assert.equal((await pending(first, [
      { ...first.notes[0], title: "first tab edited title", updatedAt: 200 },
      first.notes[1], added,
    ])).status, "saved");
    const local = [second.notes[0], {
      ...second.notes[1], pinned: true, updatedAt: 300, blocks: [block("b-block", "second tab edited body")],
    }];
    assert.equal((await pending(second, local)).status, "conflict");
    assert.equal(statuses.at(-1), 409);
    const remote = await fetchRemoteKnowledgeNotes();
    const rebased = rebasePendingNotes(second.notes, local, remote.notes);
    assert.equal((await pending(remote, rebased)).status, "saved");
    const saved = state().notes;
    assert.equal(saved[0].title, "first tab edited title");
    assert.equal(saved[1].pinned, true);
    assert.deepEqual(contentOf(saved, "b"), ["second tab edited body"]);
    assert.deepEqual(contentOf(saved, "c"), ["created in first tab"]);
  });

  await t.test("omitting an existing ID preserves it, while explicit deletion prevents resurrection", async () => {
    setState(a, { ...b, deletedAt: 100 });
    const base = await fetchRemoteKnowledgeNotes();
    assert.equal((await pending(base, [base.notes[0]])).status, "conflict");
    assert.deepEqual(state().notes.map((entry) => entry.id), ["a", "b"]);
    assert.equal((await pending(base, [base.notes[0]], ["b"])).status, "saved");
    assert.deepEqual(state().notes.map((entry) => entry.id), ["a"]);
    const stale = [base.notes[0], { ...base.notes[1], title: "stale copy", updatedAt: 300 }];
    assert.equal((await pending(base, stale)).status, "conflict");
    assert.deepEqual(state().notes.map((entry) => entry.id), ["a"]);
  });

  await t.test("media collection retries the append against current disk state", async () => {
    setState(a, b);
    beforePut = () => {
      beforePut = undefined;
      setState(a, b, note("c", 200, [block("c-new", "concurrent external note")]));
    };
    const result = await collectMediaAssetToNotes({ kind: "image", src: "/__notes/assets/example.png" });
    assert.equal(result.targetNote.id, MEDIA_ASSET_NOTE_ID);
    assert.deepEqual(statuses.slice(-2), [409, 200]);
    assert.deepEqual(contentOf(state().notes, "c"), ["concurrent external note"]);
    assert.equal(state().notes.find((entry) => entry.id === MEDIA_ASSET_NOTE_ID).blocks.at(-1).props.src,
      "/__notes/assets/example.png");
  });

  await t.test("legacy full snapshots keep the existing timestamp fallback", async () => {
    setState(note("a", 200, [block("a-local", "newer on disk")]), b, note("trashed", 90, [], { deletedAt: 90 }));
    const response = await httpFetch("/__notes/state", {
      method: "PUT",
      body: JSON.stringify({ folders: [], notes: [a] }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, mergedExternal: true });
    assert.deepEqual(contentOf(state().notes, "a"), ["newer on disk"]);
    assert.deepEqual(state().notes.map((entry) => entry.id), ["a", "b"]);
  });
});
