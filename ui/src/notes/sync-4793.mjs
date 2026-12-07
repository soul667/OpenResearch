#!/usr/bin/env node
/**
 * One-way manual sync from active dev worktree (4792: OpenResearch-notes)
 * into stable daily-use worktree (4793: OpenResearch-notes-webclip).
 * Usage: node ui/src/notes/sync-4793.mjs
 */
import { cpSync, copyFileSync, existsSync, rmSync } from "node:fs";
import { resolve } from "node:path";

const SRC_ROOT = resolve(import.meta.dirname, "../../..");
const DST_ROOT = "/home/axgu/project/OpenResearch-notes-webclip";

if (!existsSync(DST_ROOT)) {
  console.error(`Target worktree not found: ${DST_ROOT}`);
  process.exit(1);
}

rmSync(`${DST_ROOT}/ui/src/notes`, { recursive: true, force: true });
cpSync(`${SRC_ROOT}/ui/src/notes`, `${DST_ROOT}/ui/src/notes`, { recursive: true });
copyFileSync(`${SRC_ROOT}/ui/tests/notesStore.test.mjs`, `${DST_ROOT}/ui/tests/notesStore.test.mjs`);

console.log(`Synced 4792 (${SRC_ROOT}) -> 4793 (${DST_ROOT}) cleanly.`);
