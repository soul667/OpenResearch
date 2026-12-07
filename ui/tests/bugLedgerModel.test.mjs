import { test } from "node:test";
import assert from "node:assert/strict";
import { BUG_STATUSES, bugStatus, buildBugGroups } from "../src/notes/bugLedgerModel.ts";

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

test("a task in progress counts as open and not fixed", () => {
  const issues = [issue("root", null), issue("a", "root", { status: "进行中" })];
  const open = buildBugGroups(issues, { status: "open" });
  assert.equal(open.groups[0].fixed, 0);
  assert.equal(open.groups[0].matches.has("a"), true);
  const fixed = buildBugGroups(issues, { status: "fixed" });
  assert.equal(fixed.groups.length, 0);
});

test("archived tasks stay out of the default list and appear only under the archived filter", () => {
  const issues = [
    issue("root", null),
    issue("a", "root", { status: "已归档" }),
    issue("b", "root", { status: "已修复" }),
  ];
  const def = buildBugGroups(issues, {});
  assert.equal(def.groups[0].matches.has("a"), false);
  assert.equal(def.groups[0].matches.has("b"), true);
  const archived = buildBugGroups(issues, { status: "archived" });
  assert.equal(archived.groups[0].matches.has("a"), true);
  assert.equal(archived.groups[0].matches.has("b"), false);
});

test("tag, status and priority filters compose", () => {
  const issues = [
    issue("root", null, { tags: ["x"], priority: "high" }),
    issue("a", "root", { tags: ["x"] }),
    issue("b", "root", { status: "已修复", priority: "low" }),
  ];
  const { groups } = buildBugGroups(issues, { tag: "x", priority: "high" });
  assert.equal(groups.length, 1);
  assert.equal(groups[0].matches.has("root"), true);
  assert.equal(groups[0].matches.has("a"), false);
  assert.equal(groups[0].matches.has("b"), false);
});
