import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const modulePaths = process.argv.slice(2);
if (modulePaths.length !== 2) throw Error("Pass the baseline and optimized notesIndex.ts paths");
const builders = await Promise.all(modulePaths.map(async (path) =>
  (await import(pathToFileURL(resolve(path)))).buildNotesIndex,
));
const count = 1500;
const title = (i) => `Synthetic research note ${String(i).padStart(4, "0")}`;
const allNotes = (linked) => Array.from({ length: count }, (_, i) => ({
  id: `note-${i}`, title: title(i), folderId: `folder-${i % 15}`, tags: ["synthetic"], updatedAt: 1,
  blocks: Array.from({ length: 20 }, (_, j) => ({
    id: `block-${i}-${j}`, type: "paragraph",
    content: [{ type: "text", text: `Synthetic paragraph ${i}/${j}. Observations for the fixture.` }],
  })).concat(linked && i % 3 === 0 ? [{
    id: `links-${i}`, type: "paragraph",
    content: [
      { type: "text", text: `[[${title((i + 13) % count)}]] [[${title((i + 189) % count).toUpperCase()}]]` },
      { type: "noteLink", props: { noteId: `note-${(i + 300) % count}`, raw: title((i + 300) % count) } },
      ...(i % 150 === 0 ? [{ type: "text", text: ` [[Missing fixture note ${i}]]` }] : []),
    ],
  }] : []),
}));
function edit(notes, step) {
  // Alternate two plain notes. Unedited arrays and note objects keep identity.
  const id = step % 2 + 1;
  const next = notes.slice();
  const note = next[id];
  const blocks = note.blocks.slice();
  blocks[0] = { ...blocks[0], content: [{ type: "text", text: `Synthetic edit ${step}` }] };
  next[id] = { ...note, blocks, updatedAt: step + 2 };
  return next;
}
const quantile = (values, p) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1];
function run(build, input, cold, iterations) {
  let notes = input;
  let index = cold ? null : build(input);
  const durations = [];
  for (let step = 0; step < iterations; step++) {
    if (!cold) notes = edit(notes, step);
    const start = performance.now();
    index = build(notes, cold ? null : index);
    durations.push(performance.now() - start);
  }
  assert.equal(Object.keys(index.entries).length, count);
  return durations;
}

console.log(process.version, `${count} notes, 20 plain paragraphs each, 0 or 1510 links`);
for (const linked of [true, false]) {
  const input = allNotes(linked);
  const comparable = ({ generatedAt, ...index }) => index;
  let notes = input;
  let indices = builders.map((build) => build(input));
  assert.deepEqual(...indices.map(comparable));
  for (let step = 0; step < 3; step++) {
    notes = edit(notes, step);
    indices = builders.map((build, i) => build(notes, indices[i]));
    assert.deepEqual(...indices.map(comparable));
  }
  for (const cold of [false, true]) {
    builders.forEach((build) => run(build, input, cold, 8));
    const times = [[], []];
    for (let round = 0; round < 6; round++) {
      for (const i of round % 2 === 0 ? [0, 1] : [1, 0]) {
        globalThis.gc?.();
        times[i].push(...run(builders[i], input, cold, cold ? 8 : 15));
      }
    }
    const data = times.map((samples) => [quantile(samples, 0.5), quantile(samples, 0.95)]);
    const format = (vals) => vals.map((ms) => ms.toFixed(2)).join(" / ");
    console.log(`${linked ? "mixed links" : "no links"}, ${cold ? "cold build" : "plain edits"}, n=${times[0].length}/variant`);
    console.log(`  p50 / p95 (ms): baseline ${format(data[0])}; optimized ${format(data[1])}; p50 speedup ${(data[0][0] / data[1][0]).toFixed(2)}x`);
  }
}
