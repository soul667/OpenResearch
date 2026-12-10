// Run against a local Noted build with its API backend available.
// node e2e/bench-noted-reader.mjs http://127.0.0.1:4793 [--check]
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";

const origin = new URL(process.argv[2] ?? "http://127.0.0.1:4793").origin;
const count = 8;
const paperId = (index) => "2501." + (10000 + index);
const blocks = Array.from({ length: count }, (_, index) => ({
  id: "reader-" + index,
  type: "widget",
  props: {
    componentId: "paper-list",
    heightPx: 560,
    propsJson: JSON.stringify({ items: [{
      id: "paper-" + index, kind: "paper", parentId: null,
      title: "Fixture " + index, paperId: paperId(index), activeView: "alphaxiv",
      createdAt: "2026-01-01T00:00:00Z",
    }] }),
  },
}));
const note = { id: "reader-benchmark", title: "Reader benchmark", fullWidth: true, tags: [], updatedAt: 1, blocks };
let state = { folders: [], notes: [note] };
const frames = [];
const overviews = [];
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
try {
  const context = await browser.newContext({ viewport: { width: 1220, height: 780 }, locale: "zh-CN" });
  await context.routeWebSocket("**/*", () => {});
  await context.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin === "https://www.alphaxiv.org") {
      frames.push(url.pathname);
      return route.fulfill({ contentType: "text/html", body: "<h1>Fixture reader</h1>" });
    }
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/__notes/state") {
      if (req.method() === "PUT") state = req.postDataJSON();
      return route.fulfill({ json: req.method() === "GET" ? state : { ok: true } });
    }
    if (req.method() !== "GET") return route.fulfill({ json: { ok: true } });
    if (url.pathname === "/__notes/components") return route.fulfill({ json: {} });
    if (url.pathname === "/__notes/paper-overview") {
      overviews.push(url.searchParams.get("id"));
      return route.fulfill({ json: { ok: true, markdown: "", zhTitle: "Fixture", source: "overview_zh" } });
    }
    if (req.headers().accept === "text/event-stream" || url.pathname.endsWith("/events")) {
      return route.fulfill({ contentType: "text/event-stream", body: "" });
    }
    return route.continue();
  });
  const page = await context.newPage();
  await page.goto(origin + "/?notes=1&ref=" + encodeURIComponent("orx-note://" + note.id), { waitUntil: "domcontentloaded" });
  const panes = page.locator("[data-paper-third-column]");
  await panes.nth(count - 1).waitFor({ state: "attached" });
  async function read(pane) {
    await pane.scrollIntoViewIfNeeded();
    await pane.frameLocator("[data-paper-alphaxiv-frame]").getByText("Fixture reader").waitFor({ state: "attached" });
  }
  await read(panes.first());
  const openedMs = Math.round(await page.evaluate(() => performance.now()));
  // Sample the first viewport after the same settling interval in both builds.
  await page.waitForTimeout(1000);
  const initialFrames = new Set(frames).size;
  const initialOverviews = new Set(overviews).size;
  const last = panes.nth(count - 1);
  await read(last);
  const beforeSwitch = frames.length;
  const start = performance.now();
  await last.getByRole("tab", { name: "笔记", exact: true }).click();
  await last.getByRole("tab", { name: "alphaXiv 摘要", exact: true }).click();
  await read(last);
  const switchMs = Math.round(performance.now() - start);
  assert.ok(frames.some((path) => path.endsWith("/" + paperId(count - 1))));
  assert.equal(frames.length, beforeSwitch);
  console.log(JSON.stringify({ count, initialFrames, initialOverviews, openedMs, switchMs }));
  if (process.argv.includes("--check")) {
    assert.ok(initialFrames > 0 && initialFrames < count);
    assert.ok(initialOverviews > 0 && initialOverviews < count);
  }
} finally {
  await browser.close();
}
