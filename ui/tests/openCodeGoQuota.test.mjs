import assert from "node:assert/strict";
import test from "node:test";
import { isOpenCodeGoModel, readOpenCodeGoWindows } from "../src/notes/openCodeGoQuota.ts";

test("Go quota matches provider-qualified ACP and OpenCode selections", () => {
  assert.ok(isOpenCodeGoModel("acp:registry-id", "opencode-go\\deepseek-v4.1-flash"));
  assert.ok(isOpenCodeGoModel("opencode", "opencode-go/step-5"));
  assert.ok(!isOpenCodeGoModel("acp:registry-id", "openrouter/deepseek-v4.1-flash"));
  assert.ok(!isOpenCodeGoModel("opencode", "opencode/step-5"));
  assert.ok(!isOpenCodeGoModel("codex", "opencode-go/step-5"));
});

test("Go quota normalizes known windows, preserving an exhausted window", () => {
  const resetsAt = "2026-12-09T10:27:35.000Z";
  const account = {
    id: "opencode", plan: "Go", status: "ok", extras: [{ value: "Private label" }],
    windows: [
      { id: "monthly", percentRemaining: 82, resetsAt: "invalid" },
      { id: "weekly", percentRemaining: -1 },
      { id: "rolling", percentRemaining: 0, resetsAt },
    ],
  };
  assert.deepEqual(readOpenCodeGoWindows([account]), [
    { id: "rolling", remainingPercent: 0, resetTime: resetsAt },
    { id: "monthly", remainingPercent: 82, resetTime: null },
  ]);
  assert.deepEqual(readOpenCodeGoWindows([{ ...account, status: "stale" }]), []);
});
