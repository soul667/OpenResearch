import assert from "node:assert/strict";
import { test } from "node:test";
import { buildNotesIndex, resolveNoteLink } from "../src/notes/notesIndex.ts";

const paragraph = (id, content) => ({ id, type: "paragraph", content });
const note = (id, title, folderId, blocks = []) => ({ id, title, folderId, blocks, updatedAt: 1 });

test("graph keeps raw link precedence and updates other notes' refs after edits", () => {
  const source = note("source", "Source", "one", [
    paragraph("links", "See [[ SHARED ]] and [[Partial]] and [[Unknown]] and [[id-target]]"),
    paragraph("renamed", [
      { type: "noteLink", props: { noteId: "a-local", raw: "Shared" } },
      { type: "text", text: " and " },
      { type: "noteLink", props: { noteId: "missing-id", raw: " id-target ", display: "custom" } },
    ]),
  ]);
  let notes = [
    source,
    note("z-local", " shared ", "one"),
    note("a-local", "Shared", "one"),
    note("0-other", "SHARED", "two"),
    note("id-target", "Target Title", "two"),
    note("title-target", "id-target", "one"),
    note("partial-local", "Partial intro", "one"),
    note("partial-other", "More Partial", "two"),
  ];
  const targetIds = (index) => index.outgoing.source.map((ref) => ref.targetNoteId);
  let index = buildNotesIndex(notes);
  assert.deepEqual(targetIds(index), ["a-local", "partial-local", null, "id-target", "a-local", "id-target"]);
  assert.equal(resolveNoteLink(" SHARED ", notes, "one")?.id, "a-local");
  assert.deepEqual(index.unresolved.source, { Unknown: 1 });

  notes = notes.map((n) => {
    if (n.id === "a-local") return { ...n, title: "New title", updatedAt: 2 };
    if (n.id === "partial-other") return { ...n, folderId: "one", updatedAt: 2 };
    return n;
  });
  const previous = index;
  index = buildNotesIndex(notes, previous);
  assert.equal(index.entries.source, previous.entries.source);
  assert.deepEqual(targetIds(index), ["z-local", null, null, "id-target", "a-local", "id-target"]);
  assert.equal(index.outgoing.source[4].display, "New title");
  assert.equal(index.outgoing.source[4].context, "New title and custom");
  assert.equal(index.outgoing.source[5].display, "custom");
  assert.equal(index.backlinks["a-local"][0].count, 1);

  notes = notes.map((n) => n.id === "z-local" ? { ...n, deletedAt: 3 } : n);
  index = buildNotesIndex(notes, index);
  assert.equal(index.outgoing.source[0].targetNoteId, "0-other");
  notes = notes.map((n) => n.id === "z-local" ? { ...n, deletedAt: undefined } : n);
  index = buildNotesIndex(notes, index);
  assert.equal(index.outgoing.source[0].targetNoteId, "z-local");

  notes = notes.map((n) => n.id === "source"
    ? { ...n, blocks: [paragraph("edited", "Plain text replacement")], updatedAt: 4 }
    : n);
  index = buildNotesIndex(notes, index);
  assert.deepEqual(index.outgoing.source, []);
  assert.deepEqual(index.backlinks, {});
  assert.equal(index.entries.source.blocks.edited.plainText, "Plain text replacement");
});
