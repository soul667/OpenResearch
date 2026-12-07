import assert from "node:assert/strict";
import { test } from "node:test";
import { groupNoteHistory, historyDayLabel, HISTORY_SESSION_GAP_MS } from "../src/notes/noteHistoryLogClient.ts";

const NOW = new Date(2026, 11, 6, 23, 0, 0).getTime(); // 6 December 2026, local time
const at = (day, hour, minute, second = 0) => new Date(2026, 11, day, hour, minute, second).getTime();
const entry = (index, ts, extra = {}) => ({ index, hash: String(index).padStart(64, "0"), ts, source: "editor", ...extra });

test("historyDayLabel names today, yesterday and older days in the same or another year", () => {
  assert.equal(historyDayLabel(NOW, NOW), "今天");
  assert.equal(historyDayLabel(at(5, 23, 59), NOW), "昨天");
  assert.equal(historyDayLabel(at(1, 8, 0), NOW), "12月1日");
  assert.equal(historyDayLabel(new Date(2025, 0, 2).getTime(), NOW), "2025年1月2日");
});

test("groupNoteHistory groups saves by day and into stretches of writing, newest first", () => {
  const newestFirst = [
    entry(9, at(6, 22, 41, 7), { source: "mcp", label: "append_note_markdown" }),
    entry(8, at(6, 22, 40, 50)),
    entry(7, at(6, 22, 30)),
    entry(6, at(6, 20, 0)),
    entry(5, at(6, 19, 58)),
    entry(4, at(5, 23, 59)),
    entry(3, at(5, 23, 55)),
    entry(2, at(1, 10, 0)),
  ];
  const days = groupNoteHistory(newestFirst, { now: NOW });
  assert.deepEqual(
    days.map((d) => [d.label, d.sessions.map((s) => s.entries.map((e) => e.index))]),
    [
      ["今天", [[9, 8], [7], [6, 5]]],
      ["昨天", [[4, 3]]],
      ["12月1日", [[2]]],
    ],
  );
  assert.equal(new Set(days.map((d) => d.key)).size, 3, "days have their own keys");
  assert.equal(groupNoteHistory([], { now: NOW }).length, 0);
});

test("saves belong to one stretch until they are further apart than the gap", () => {
  const t = at(6, 10, 0);
  const within = groupNoteHistory([entry(1, t), entry(0, t - HISTORY_SESSION_GAP_MS)], { now: NOW });
  const apart = groupNoteHistory([entry(1, t), entry(0, t - HISTORY_SESSION_GAP_MS - 1)], { now: NOW });
  assert.deepEqual(within[0].sessions.map((s) => s.entries.length), [2]);
  assert.deepEqual(apart[0].sessions.map((s) => s.entries.length), [1, 1]);
});

test("groupNoteHistory goes by the save's time, not by the order the saves were made in", () => {
  // The clock went back between two saves, so the later save carries the earlier time.
  const madeInOrder = [entry(2, at(6, 11, 0, 0)), entry(1, at(6, 10, 58, 0)), entry(0, at(6, 10, 59, 0))];
  const days = groupNoteHistory(madeInOrder, { now: NOW });
  // One stretch of writing, listed by time: 11:00, 10:59, 10:58 — which is not the order the saves were made in.
  assert.deepEqual(days[0].sessions.map((s) => s.entries.map((e) => e.index)), [[2, 0, 1]]);
});
