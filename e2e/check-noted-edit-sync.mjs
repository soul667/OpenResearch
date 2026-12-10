// node e2e/check-noted-edit-sync.mjs http://127.0.0.1:4792
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";

const origin = new URL(process.argv[2] ?? "http://127.0.0.1:4792").origin;
const noteId = "note_edit_sync_fixture";
const url = origin + "/?notes=1&ref=" + encodeURIComponent("orx-note://" + noteId);
const original = "Fixture paragraph";
const added = " — saved in the other tab";
let state = {
  folders: [],
  notes: [{
    id: noteId, title: "Edit sync fixture", tags: [], updatedAt: Date.now(),
    blocks: [{ id: "paragraph", type: "paragraph", content: [{ type: "text", text: original }] }],
  }],
};
let holdSaves = false;
let failedSaves = 0;
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
try {
  const context = await browser.newContext();
  await context.routeWebSocket("**/*", () => {});
  await context.route("**/*", async (route) => {
    const request = route.request();
    const dest = new URL(request.url());
    if (dest.origin !== origin) return route.abort();
    if (dest.pathname === "/__notes/state") {
      if (request.method() === "GET") return route.fulfill({ json: state });
      assert.equal(request.method(), "PUT");
      if (holdSaves) {
        failedSaves++;
        return route.fulfill({ status: 503, json: { error: "Temporary test outage" } });
      }
      const { folders, notes } = request.postDataJSON();
      state = { folders, notes };
      return route.fulfill({ json: { ok: true } });
    }
    if (request.method() !== "GET") return route.fulfill({ json: { ok: true } });
    if (request.headers().accept === "text/event-stream" || dest.pathname.endsWith("/events")) {
      return route.fulfill({ contentType: "text/event-stream", body: "" });
    }
    const path = dest.pathname;
    if (path === "/_orx/runtime") return route.fulfill({ json: { kind: "local", version: "0.0.0" } });
    if (path === "/api/projects") return route.fulfill({ json: { projects: [{
      id: "fixture-project", name: "Fixture project", slug: "fixture-project",
      repoPath: "/tmp", artifactsDir: "/tmp", baselineBranch: "main", createdAt: 1, updatedAt: 1,
    }] } });
    if (path === "/api/settings/ui-state") return route.fulfill({ json: {
      workspace: null, onboardingCompleted: true, tourCompleted: true, preferredAgent: null,
      hiddenModels: [], hiddenAgents: [], favoriteModels: [], modelSectionOrder: [], collapsedModelSections: [],
    } });
    if (path.endsWith("/ui-state")) return route.fulfill({ json: { version: 1, tasks: {} } });
    if (path.endsWith("/sessions")) return route.fulfill({ json: { sessions: [] } });
    if (path.endsWith("/runs")) return route.fulfill({ json: { runs: [] } });
    if (path.endsWith("/experiments")) return route.fulfill({ json: { experiments: [] } });
    if (path === "/api/projects/activity") return route.fulfill({ json: { activity: [] } });
    if (path.startsWith("/api/") || path.startsWith("/_orx/")) {
      return route.fulfill({ status: 404, json: { error: "Outside this fixture" } });
    }
    return route.continue();
  });
  const idle = await context.newPage();
  await idle.goto(url, { waitUntil: "domcontentloaded" });
  await idle.getByText(original, { exact: true }).waitFor();
  const writer = await context.newPage();
  await writer.goto(url, { waitUntil: "domcontentloaded" });
  await writer.getByText(original, { exact: true }).click();
  await writer.keyboard.press("End");
  await writer.keyboard.insertText(added);
  const savedText = () => state.notes.find(n => n.id === noteId)?.blocks[0].content[0].text;
  await expect.poll(savedText).toBe(original + added);

  // The conflict fetch and the event stream can deliver snapshots in one render cycle.
  await idle.evaluate(snapshot => {
    for (let i = 0; i < 2; i++) {
      window.dispatchEvent(new CustomEvent("orx:notes-external-update", {
        detail: { ...structuredClone(snapshot), targetNoteId: "*" },
      }));
    }
  }, state);
  await idle.getByText(original + added, { exact: true }).waitFor({ timeout: 30000 });
  // Give the idle tab's debounced save a chance to undo the other tab's work.
  await idle.waitForTimeout(800);
  assert.equal(savedText(), original + added);
  await idle.goto(url, { waitUntil: "domcontentloaded" });
  await idle.getByText(original + added, { exact: true }).waitFor({ timeout: 30000 });
  console.log("PASS: idle tab, saved snapshot, and reopened note preserve the edit");

  holdSaves = true;
  await idle.getByText(original + added, { exact: true }).click();
  await idle.keyboard.press("End");
  await idle.keyboard.insertText(" recovered");
  await expect.poll(() => failedSaves).toBeGreaterThan(0);
  assert.equal(savedText(), original + added);
  holdSaves = false;
  await idle.goto(url, { waitUntil: "domcontentloaded" });
  const restored = original + added + " recovered";
  await idle.getByText(restored, { exact: true }).waitFor({ timeout: 30000 });
  await expect.poll(savedText).toBe(restored);
  console.log("PASS: reload after an unavailable save recovers and uploads the unsent draft");
} finally {
  await browser.close();
}
