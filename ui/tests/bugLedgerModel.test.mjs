import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BUG_STATUSES, bugStatus, buildBugGroups, hasBugFilters, matchesBugFilters,
} from "../src/notes/bugLedgerModel.ts";

const issue = (id, parentId, extra = {}) => ({
  id,
  parentId,
  title: id,
  status: "待处理",
  ...extra,
});

test("descendants counts only child tasks", () => {
  const issues = [issue("root", null), ...["a", "b", "c", "d"].map((id) => issue(id, "root"))];
  const { groups } = buildBugGroups(issues, {});
  assert.equal(groups.length, 1);
  assert.equal(groups[0].descendants, 4);
});

test("fixed count excludes the root and priorities order unfixed tasks", () => {
  const issues = [
    issue("root", null, { priority: "low" }),
    issue("a", "root", { status: "已修复" }),
    issue("b", "root", { priority: "urgent" }),
  ];
  const { groups } = buildBugGroups(issues, {});
  assert.equal(groups[0].descendants, 2);
  assert.equal(groups[0].fixed, 1);
  assert.equal(groups[0].tree.children[0].issue.id, "b");
});

test("statuses are the Notion-style tags and unknown values default to todo", () => {
  assert.deepEqual([...BUG_STATUSES], ["待处理", "进行中", "已修复", "已归档"]);
  assert.equal(bugStatus({ id: "a", title: "a", status: "进行中" }), "进行中");
  assert.equal(bugStatus({ id: "b", title: "b", status: "已取消" }), "待处理");
  assert.equal(bugStatus({ id: "c", title: "c" }), "待处理");
});

test("archived tasks are visible by default and archived is an ordinary status filter", () => {
  const issues = [
    issue("root", null),
    issue("a", "root", { status: "已归档" }),
    issue("b", "root", { status: "已修复" }),
    issue("c", "root", { status: "进行中" }),
  ];
  const def = buildBugGroups(issues, {});
  assert.equal(def.groups[0].matches.has("a"), true);
  assert.equal(def.groups[0].matches.has("b"), true);
  assert.equal(def.groups[0].matches.has("c"), true);

  const archived = buildBugGroups(issues, { statuses: ["已归档"] });
  assert.equal(archived.groups[0].matches.has("a"), true);
  assert.equal(archived.groups[0].matches.has("b"), false);
  assert.equal(archived.groups[0].matches.has("c"), false);

  const openTasks = [issue("root", null), issue("a", "root", { status: "已归档" }), issue("c", "root", { status: "进行中" })];
  const open = buildBugGroups(openTasks, { statuses: ["待处理", "进行中"] });
  assert.equal(open.groups[0].fixed, 0);
  assert.equal(open.groups[0].matches.has("a"), false);
  assert.equal(open.groups[0].matches.has("c"), true);
});

test("statuses OR within the category", () => {
  const a = issue("a", null, { status: "待处理" });
  const b = issue("b", null, { status: "进行中" });
  const c = issue("c", null, { status: "已修复" });
  assert.equal(matchesBugFilters(a, { statuses: ["待处理", "进行中"] }), true);
  assert.equal(matchesBugFilters(b, { statuses: ["待处理", "进行中"] }), true);
  assert.equal(matchesBugFilters(c, { statuses: ["待处理", "进行中"] }), false);
});

test("priorities OR within the category with an unset choice", () => {
  const high = issue("a", null, { priority: "high" });
  const low = issue("b", null, { priority: "low" });
  const plain = issue("c", null);
  assert.equal(matchesBugFilters(high, { priorities: ["high", "low"] }), true);
  assert.equal(matchesBugFilters(low, { priorities: ["high", "low"] }), true);
  assert.equal(matchesBugFilters(plain, { priorities: ["high", "low"] }), false);
  assert.equal(matchesBugFilters(plain, { priorities: ["unset"] }), true);
  assert.equal(matchesBugFilters(high, { priorities: ["unset"] }), false);
});

test("tags OR within the category with an untagged choice", () => {
  const tagged = issue("a", null, { tags: ["x", "y"] });
  const other = issue("b", null, { tags: ["z"] });
  const plain = issue("c", null, { tags: [] });
  assert.equal(matchesBugFilters(tagged, { tags: ["x", "z"] }), true);
  assert.equal(matchesBugFilters(other, { tags: ["x", "z"] }), true);
  assert.equal(matchesBugFilters(tagged, { tags: ["z"] }), false);
  assert.equal(matchesBugFilters(plain, { tags: [null] }), true);
  assert.equal(matchesBugFilters(tagged, { tags: [null] }), false);
  assert.equal(matchesBugFilters(other, { tags: [null, "z"] }), true);
  assert.equal(matchesBugFilters(plain, { tags: ["x", "z"] }), false);
});

test("a real tag named untagged never collides with the no-tags sentinel", () => {
  const literal = issue("a", null, { tags: ["untagged"] });
  const plain = issue("b", null, { tags: [] });
  // The real tag only matches when it is explicitly selected.
  assert.equal(matchesBugFilters(literal, { tags: ["untagged"] }), true);
  assert.equal(matchesBugFilters(literal, { tags: [null] }), false);
  assert.equal(matchesBugFilters(plain, { tags: ["untagged"] }), false);
  // The no-tags sentinel only matches genuinely tagless tasks.
  assert.equal(matchesBugFilters(plain, { tags: [null] }), true);
  assert.equal(matchesBugFilters(literal, { tags: [null] }), false);
  // Mixed selection ORs the real tag with the sentinel.
  assert.equal(matchesBugFilters(literal, { tags: [null, "untagged"] }), true);
  assert.equal(matchesBugFilters(plain, { tags: [null, "untagged"] }), true);
  assert.equal(matchesBugFilters(issue("c", null, { tags: ["z"] }), { tags: [null, "untagged"] }), false);
});

test("filters AND across status, priority and tag categories", () => {
  const issues = [
    issue("root", null, { tags: ["x"], priority: "high" }),
    issue("a", "root", { tags: ["x"] }),
    issue("b", "root", { status: "已修复", priority: "low" }),
    issue("c", "root", { status: "已归档", tags: ["x"], priority: "high" }),
  ];
  const { groups } = buildBugGroups(issues, { statuses: ["待处理", "已归档"], tags: ["x"], priorities: ["high"] });
  assert.equal(groups.length, 1);
  assert.equal(groups[0].matches.has("root"), true);
  assert.equal(groups[0].matches.has("a"), false);
  assert.equal(groups[0].matches.has("b"), false);
  assert.equal(groups[0].matches.has("c"), true);
});

test("a selected status hides a task outside it but keeps parent visibility for matching children", () => {
  const issues = [
    issue("root", null, { status: "已归档" }),
    issue("a", "root", { status: "待处理" }),
  ];
  const { groups } = buildBugGroups(issues, { statuses: ["待处理"] });
  assert.equal(groups.length, 1);
  assert.equal(groups[0].matches.has("root"), false);
  assert.equal(groups[0].matches.has("a"), true);
  assert.equal(groups[0].visible.has("root"), true);
  assert.equal(groups[0].visible.has("a"), true);
});

test("stored statuses are preserved verbatim and unknown statuses default to 待处理", () => {
  const kept = issue("a", null, { status: "已归档" });
  assert.equal(matchesBugFilters(kept, { statuses: ["已归档"] }), true);
  assert.equal(matchesBugFilters(kept, {}), true);
  const unknown = issue("b", null, { status: "已取消" });
  assert.equal(matchesBugFilters(unknown, { statuses: ["待处理"] }), true);
  assert.equal(matchesBugFilters(unknown, { statuses: ["已归档"] }), false);
});

test("hasBugFilters only reports active multiselect categories", () => {
  assert.equal(hasBugFilters({}), false);
  assert.equal(hasBugFilters({ statuses: [], priorities: [], tags: [] }), false);
  assert.equal(hasBugFilters({ statuses: ["进行中"] }), true);
  assert.equal(hasBugFilters({ tags: ["x"] }), true);
  assert.equal(hasBugFilters({ tags: [null] }), true);
  assert.equal(hasBugFilters({ priorities: ["unset"] }), true);
});