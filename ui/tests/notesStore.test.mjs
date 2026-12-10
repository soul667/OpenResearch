import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import {
  buildCompactCopy2AiText,
  DEFAULT_TOPBAR_ACTIONS,
  isCustomTopbarActions,
  removeTopbarAction,
  reorderTopbarActions,
} from "../src/notes/topbarConfig.ts";
import { resolveSidebarFileTarget } from "../src/notes/NotesContext.ts";
import { runFullNotesBenchReport, runSingleComponentBench } from "../src/notes/notesBench.ts";
import {
  buildKnowledgeGraph,
  buildNotesIndex,
  findUnlinkedMentions,
  parseWikiLinkSpec,
  resolveNoteLink,
} from "../src/notes/notesIndex.ts";
import {
  buildPresetDatabaseConfig,
  evaluateDatabaseFormula,
  queryDatabaseRows,
} from "../src/notes/notesDatabase.ts";
import { searchNotesRanked, tokenizeSearchQuery } from "../src/notes/notesSearch.ts";
import {
  emptyNotesTrash,
  getActiveNotes,
  getTrashedNotes,
  restoreKnowledgeNote,
  softDeleteKnowledgeNote,
} from "../src/notes/notesStore.ts";
import {
  computeLineDiff,
  computeNoteContentFingerprint,
  pruneNoteHistoryVersions,
  shouldCaptureAutoSnapshot,
} from "../src/notes/noteHistoryStore.ts";
import {
  buildCoreNativeBlock,
  buildWidgetSrcDoc,
  CORE_NATIVE_COMPONENTS,
  isValidComponentId,
  STARTER_COMPONENTS,
} from "../src/notes/widgetTypes.ts";
import {
  buildBlockCopy2AiText,
  buildBlockDeepLink,
  buildComponentLink,
  cloneBlockForDuplicate,
  countBlockWordsAndChars,
  extractBlockShortPreview,
  findBlockInTree,
  formatBlockSubtreeCompact,
  getBlockTypeLabel,
  parseComponentLink,
  parseInternalNoteLink,
  pruneBlockDefaults,
  resolveNoteAssetAbsPath,
} from "../src/notes/blockActionHelpers.ts";
import {
  getBlockHierarchyInfo,
  indentBlockInTree,
  moveBlockInTree,
  outdentBlockInTree,
} from "../src/notes/blockHierarchyHelpers.ts";
import {
  extractWebClipFromHtml,
  parseShareTextOrUrl,
  shouldAutoConvertPastedClip,
} from "../src/notes/webClipHelpers.ts";
import {
  applyLatexCompletion,
  autoCloseMathBrace,
  findLatexCompletions,
} from "../src/notes/latexCompletions.ts";
import {
  appendChatAssistantOutput,
  buildSideChatTree,
  CHAT_ASSISTANT_OUTPUT_LIMIT,
  CHAT_PANE_LIMITS,
  DEFAULT_CHAT_PANE_LAYOUT,
  extractLatestAssistantMarkdown,
  extractMessageAnnotations,
  extractOpenResearchChatRef,
  normalizeChatPaneLayout,
  parseChatAssistantOutputs,
  resolveChatPaneWidths,
  serializeChatAssistantOutputs,
} from "../src/notes/chatEmbedHelpers.ts";
import {
  alphaXivAbsUrl,
  appendMediaAssetToNotes,
  countNoteStats,
  createKnowledgeNote,
  createNoteFolder,
  deleteKnowledgeNote,
  deleteNoteFolder,
  duplicateKnowledgeNote,
  extractAlphaXivPaperId,
  extractBlocksPlainText,
  extractNoteOutline,
  exportNoteToLatex,
  buildNoteShareBundle,
  normalizeKnowledgeNote,
  rebasePendingNotes,
  parseNoteShareBundle,
  extractPaperAcademicDigest,
  buildSummaryNoteBlocks,
  buildFourElementsNoteBlocks,
  parseSocialShareInput,
  upgradeStandalonePaperParagraphs,
  MEDIA_ASSET_NOTE_ID,
  flushScheduledNotesSave,
  getNoteAncestors,
  loadKnowledgeNotes,
  renameNoteFolder,
  saveKnowledgeNotes,
  scheduleSaveKnowledgeNotes,
  searchKnowledgeNotes,
  toggleNoteFolderCollapsed,
  toggleNotePinned,
  updateKnowledgeNote,
} from "../src/notes/notesStore.ts";

test("createKnowledgeNote creates a note with a starter toggle block and updates cleanly", () => {
  const { notes, created } = createKnowledgeNote([], { id: "n1", title: "3DGS Notes", icon: "🧪", tags: ["3dgs"] });
  assert.equal(notes.length, 1);
  assert.equal(created.blocks[0].type, "toggleListItem");
  assert.equal(created.icon, "🧪");

  const updated = updateKnowledgeNote(notes, "n1", { title: "3DGS-MCMC Notes", fullWidth: true, fontStyle: "serif" });
  assert.equal(updated[0].title, "3DGS-MCMC Notes");
  assert.equal(updated[0].fullWidth, true);
  assert.equal(updated[0].fontStyle, "serif");

  const pinned = toggleNotePinned(updated, "n1");
  assert.equal(pinned[0].pinned, true);

  const dup = duplicateKnowledgeNote(pinned, "n1", "n2");
  assert.equal(dup.notes.length, 2);
  assert.equal(dup.created?.title, "3DGS-MCMC Notes（副本）");
  assert.equal(dup.created?.pinned, false);

  const afterDelete = deleteKnowledgeNote(dup.notes, "n1");
  assert.equal(afterDelete.length, 1);
});

test("nested sub-pages keep ancestors and reparent children when parent is deleted", () => {
  let { notes } = createKnowledgeNote([], { id: "root", title: "Root" });
  ({ notes } = createKnowledgeNote(notes, { id: "child", title: "Child", parentId: "root" }));
  ({ notes } = createKnowledgeNote(notes, { id: "grand", title: "Grand", parentId: "child" }));

  const ancestors = getNoteAncestors(notes, "grand");
  assert.deepEqual(ancestors.map((n) => n.id), ["root", "child"]);

  const afterDeleteChild = deleteKnowledgeNote(notes, "child");
  const grand = afterDeleteChild.find((n) => n.id === "grand");
  assert.equal(grand?.parentId, "root");
});

test("folder operations keep notes ungrouped when a folder is deleted", () => {
  let { folders, created: f1 } = createNoteFolder([], "Papers", "f1");
  folders = toggleNoteFolderCollapsed(folders, "f1");
  assert.equal(folders[0].collapsed, true);

  folders = renameNoteFolder(folders, "f1", "  CVPR Papers  ");
  assert.equal(folders[0].name, "CVPR Papers");

  const { notes } = createKnowledgeNote([], { id: "n1", title: "Note A", folderId: f1.id });
  const cleaned = deleteNoteFolder(folders, notes, "f1");
  assert.equal(cleaned.folders.length, 0);
  assert.equal(cleaned.notes[0].folderId, null);
});

test("full-text search, stats, and outline extract headings, callouts, and math blocks", () => {
  const blocks = [
    { id: "b1", type: "heading", props: { level: 1, isToggleable: true }, content: "Loss Design" },
    { id: "b2", type: "callout", props: { tone: "tip", icon: "💡" }, content: "Remember cosine schedule" },
    { id: "b3", type: "math", props: { latex: "\\mathcal{L}_{FM}" } },
    {
      id: "b4",
      type: "toggleListItem",
      content: "Hyperparams",
      children: [
        {
          id: "b5",
          type: "paragraph",
          content: [
            { type: "text", text: "lr=3e-4 with " },
            { type: "inlineMath", props: { latex: "\\alpha_t + \\beta_t" } },
          ],
        },
      ],
    },
  ];
  const text = extractBlocksPlainText(blocks);
  assert.ok(text.includes("cosine schedule"));
  assert.ok(text.includes("\\mathcal{L}_{FM}"));
  assert.ok(text.includes("\\alpha_t + \\beta_t"));
  assert.ok(text.includes("lr=3e-4"));

  const stats = countNoteStats(blocks);
  assert.equal(stats.blocks, 5);
  assert.ok(stats.chars > 20);

  const outline = extractNoteOutline(blocks);
  assert.equal(outline.length, 2);
  assert.equal(outline[0].title, "Loss Design");
  assert.equal(outline[1].title, "Hyperparams");

  const { notes } = createKnowledgeNote([], { id: "n1", title: "Training Log", tags: ["vla"], blocks });
  const hits = searchKnowledgeNotes(notes, "cosine");
  assert.equal(hits.length, 1);
  assert.ok(hits[0].snippet?.includes("cosine"));
  assert.equal(searchKnowledgeNotes(notes, "", "vla").length, 1);
  assert.equal(searchKnowledgeNotes(notes, "", "other").length, 0);
});

test("extractAlphaXivPaperId parses alphaXiv/arXiv URLs and bare IDs", () => {
  assert.equal(extractAlphaXivPaperId("https://www.alphaxiv.org/abs/2404.09526"), "2404.09526");
  assert.equal(extractAlphaXivPaperId("https://arxiv.org/pdf/2501.12345v2?foo=1"), "2501.12345v2");
  assert.equal(extractAlphaXivPaperId("2404.09526"), "2404.09526");
  assert.equal(extractAlphaXivPaperId("not a paper"), null);
  assert.equal(alphaXivAbsUrl("2501.12345v2"), "https://alphaxiv.org/abs/2501.12345");
});

test("findLatexCompletions and applyLatexCompletion place cursor inside braces", () => {
  const trigger = findLatexCompletions("x + \\fr", 7);
  assert.ok(trigger);
  assert.equal(trigger.items[0].command, "\\frac");
  const applied = applyLatexCompletion("x + \\fr", trigger, trigger.items[0]);
  assert.equal(applied.text, "x + \\frac{}{}");
  assert.equal(applied.cursor, 10); // right inside first `{}`
  assert.equal(findLatexCompletions("plain text", 10), null);
  assert.equal(findLatexCompletions("\\alpha + \\beta", "\\alpha + \\beta".length), null);

  const closed = autoCloseMathBrace("x_", "x_{", 3);
  assert.deepEqual(closed, { value: "x_{}", caret: 3 });
  assert.equal(autoCloseMathBrace("\\", "\\{", 2), null);
});

test("extractOpenResearchChatRef and extractLatestAssistantMarkdown handle embedded chats", () => {
  const fromUrl = extractOpenResearchChatRef(
    "http://127.0.0.1:4792/projects/960cae07-388f-4c0e-beff-dc203b38cc49/tasks/chat_ec90c33f-5736-4571-983b-f9480c1023a4",
  );
  assert.deepEqual(fromUrl, {
    projectId: "960cae07-388f-4c0e-beff-dc203b38cc49",
    sessionId: "chat_ec90c33f-5736-4571-983b-f9480c1023a4",
  });
  assert.deepEqual(extractOpenResearchChatRef("chat_14531797-af9b-4068-b2ee-bfada8c04d5a"), {
    projectId: null,
    sessionId: "chat_14531797-af9b-4068-b2ee-bfada8c04d5a",
  });
  assert.equal(extractOpenResearchChatRef("not-a-chat"), null);

  const md = extractLatestAssistantMarkdown([
    { id: "1", role: "user", parts: [{ type: "text", text: "Hi" }] },
    { id: "2", role: "assistant", parts: [{ type: "text", text: "First answer" }] },
    { id: "3", role: "assistant", parts: [{ type: "tool", tool: "Read" }] },
  ]);
  assert.equal(md, "First answer");

  const outline = extractNoteOutline([
    { id: "c1", type: "chatEmbed", props: { sessionId: "chat_abc", title: "Proxy Recon 实验排查", customTitle: "核心收敛排查记录" } },
  ]);
  assert.equal(outline.length, 1);
  assert.equal(outline[0].kind, "chat");
  assert.equal(outline[0].title, "核心收敛排查记录");

  const anns = extractMessageAnnotations([
    { id: "a1", type: "annotation", text: "选中了公式片段" },
    { id: "t1", type: "text", text: "这里为什么发散？" },
  ]);
  assert.deepEqual(anns, [{ id: "a1", text: "选中了公式片段" }]);

  const tree = buildSideChatTree(
    [
      { id: "root", projectId: "p1", title: "Root", updatedAt: 100 },
      { id: "c1", projectId: "p1", title: "Child 1", sideParentSessionId: "root", updatedAt: 200 },
      { id: "c2", projectId: "p1", title: "Child 2", sideParentSessionId: "root", updatedAt: 300 },
      { id: "gc1", projectId: "p1", title: "Grandchild 1", sideParentSessionId: "c1", updatedAt: 400 },
      { id: "arch", projectId: "p1", title: "Archived", sideParentSessionId: "root", archived: true, updatedAt: 500 },
    ],
    "root",
  );
  assert.equal(tree.totalCount, 3);
  assert.equal(tree.roots.length, 2);
  assert.equal(tree.roots[0].session.id, "c2");
  assert.equal(tree.roots[1].session.id, "c1");
  assert.equal(tree.roots[1].children.length, 1);
  assert.equal(tree.roots[1].children[0].session.id, "gc1");
  assert.equal(tree.roots[1].children[0].depth, 1);
});

test("appendMediaAssetToNotes creates asset inbox, avoids duplicates, and indexes captions", () => {
  const first = appendMediaAssetToNotes([], {
    kind: "video",
    src: "/api/projects/p1/files?path=rollout.mp4",
    name: "rollout.mp4",
    caption: "Scene 1 240Hz 成功轨迹",
  });
  assert.equal(first.duplicate, false);
  assert.equal(first.targetNote.id, MEDIA_ASSET_NOTE_ID);
  assert.equal(first.notes.length, 1);
  assert.ok(first.targetNote.blocks.some((b) => b.type === "mediaAsset" && b.props?.kind === "video"));

  const dup = appendMediaAssetToNotes(first.notes, {
    kind: "video",
    src: "/api/projects/p1/files?path=rollout.mp4",
    name: "rollout.mp4",
  });
  assert.equal(dup.duplicate, true);
  assert.equal(dup.targetNote.blocks.length, first.targetNote.blocks.length);

  const img = appendMediaAssetToNotes(first.notes, {
    kind: "image",
    src: "/api/projects/p1/files?path=loss.png",
    name: "loss.png",
    caption: "收敛曲线对比",
  });
  assert.equal(img.duplicate, false);
  assert.equal(img.targetNote.blocks.length, first.targetNote.blocks.length + 1);

  const found = searchKnowledgeNotes(img.notes, "240Hz");
  assert.equal(found.length, 1);
  assert.equal(found[0].note.id, MEDIA_ASSET_NOTE_ID);
});

test("widgetTypes validates component ids and builds themed sandboxed srcDoc", () => {
  assert.equal(isValidComponentId("metric-bar"), true);
  assert.equal(isValidComponentId("exp_tracker_2"), true);
  assert.equal(isValidComponentId("../evil"), false);
  assert.equal(isValidComponentId("UpperCase"), false);
  assert.equal(STARTER_COMPONENTS.length >= 2, true);

  const doc = buildWidgetSrcDoc({
    code: "<div>ok</div>",
    dark: true,
    themeVars: { "--bg": "#111", "--text": "#eee" },
    initialProps: { title: "Demo </script> safe" },
    editable: true,
    instanceId: "inst-1",
  });
  assert.ok(doc.includes('data-theme="dark"'));
  assert.ok(doc.includes("window.orxWidget"));
  assert.ok(doc.includes("<\\/script>"));
});

test("notes MCP server handles initialize, CRUD components, insert into note, and cleanup over stdio", async () => {
  const dir = mkdtempSync(join(tmpdir(), "orx-notes-mcp-test-"));
  const compDir = join(dir, "components");
  const stateFile = join(dir, "notion-notes-dev.json");
  writeFileSync(
    stateFile,
    JSON.stringify({
      folders: [],
      notes: [
        {
          id: "note_test_1",
          title: "MCP Target Note",
          folderId: null,
          parentId: null,
          blocks: [],
          updatedAt: Date.now(),
        },
      ],
    }),
    "utf8",
  );

  const mcpPath = fileURLToPath(new URL("../src/notes/mcp-server.mjs", import.meta.url));
  const child = spawn(process.execPath, [mcpPath], {
    env: {
      ...process.env,
      ORX_NOTES_STATE_DIR: dir,
      ORX_NOTES_COMPONENTS_DIR: compDir,
    },
    stdio: ["pipe", "pipe", "pipe"],
  });

  const pending = new Map();
  let stdoutBuf = "";
  child.stdout.on("data", (chunk) => {
    stdoutBuf += chunk.toString("utf8");
    let nl;
    while ((nl = stdoutBuf.indexOf("\n")) !== -1) {
      const line = stdoutBuf.slice(0, nl).trim();
      stdoutBuf = stdoutBuf.slice(nl + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      const resolve = pending.get(msg.id);
      if (resolve) {
        pending.delete(msg.id);
        resolve(msg);
      }
    }
  });

  let reqId = 1;
  const rpc = (method, params) =>
    new Promise((resolve, reject) => {
      const id = reqId++;
      const timer = setTimeout(() => reject(new Error(`RPC timeout: ${method}`)), 5000);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });

  try {
    const init = await rpc("initialize", { protocolVersion: "2024-11-05" });
    assert.equal(init.result.serverInfo.name, "openresearch-notes");

    const tools = await rpc("tools/list", {});
    assert.equal(tools.result.tools.length, 27);

    const guide = await rpc("resources/read", { uri: "orx-notes://widget-api-guide" });
    assert.ok(guide.result.contents[0].text.includes("window.orxWidget"));

    const created = await rpc("tools/call", {
      name: "create_or_update_component",
      arguments: {
        id: "qa-radar",
        name: "消融雷达卡片",
        icon: "🧭",
        description: "MCP 自动生成的测试组件",
        slashCommand: "radar",
        defaultProps: { title: "Radar Demo", score: 92 },
        code: "<div id='r'></div><script>document.getElementById('r').textContent=window.orxWidget.props.title;</script>",
      },
    });
    const createdBody = JSON.parse(created.result.content[0].text);
    assert.equal(createdBody.ok, true);
    assert.equal(createdBody.action, "created");

    const fetched = await rpc("tools/call", { name: "get_component", arguments: { id: "qa-radar" } });
    const fetchedBody = JSON.parse(fetched.result.content[0].text);
    assert.equal(fetchedBody.manifest.name, "消融雷达卡片");
    assert.ok(fetchedBody.code.includes("window.orxWidget"));

    const inserted = await rpc("tools/call", {
      name: "insert_component_into_note",
      arguments: { noteId: "note_test_1", componentId: "qa-radar", props: { score: 99 } },
    });
    const insertedBody = JSON.parse(inserted.result.content[0].text);
    assert.equal(insertedBody.ok, true);
    assert.equal(insertedBody.noteId, "note_test_1");

    // Iterative MCP refinement: update code (v1.0.1 + snapshot) -> update_widget_in_note -> get_note -> rollback_component
    const updatedComp = await rpc("tools/call", {
      name: "create_or_update_component",
      arguments: {
        id: "qa-radar",
        name: "消融雷达卡片",
        description: "v2 iterative update",
        code: "<div id='r2'>v2</div>",
      },
    });
    assert.equal(JSON.parse(updatedComp.result.content[0].text).version, "1.0.1");

    const updatedWidget = await rpc("tools/call", {
      name: "update_widget_in_note",
      arguments: {
        noteId: "note_test_1",
        blockId: insertedBody.blockId,
        propsPatch: { score: 100, note: "iterated" },
        caption: "消融实验得分对比",
      },
    });
    assert.equal(JSON.parse(updatedWidget.result.content[0].text).updatedProps.score, 100);

    const noteInspection = await rpc("tools/call", {
      name: "get_note",
      arguments: { noteId: "note_test_1" },
    });
    const inspected = JSON.parse(noteInspection.result.content[0].text);
    assert.equal(inspected.widgets.length, 1);
    assert.equal(inspected.widgets[0].caption, "消融实验得分对比");

    const rolledBack = await rpc("tools/call", {
      name: "rollback_component",
      arguments: { id: "qa-radar" },
    });
    assert.equal(JSON.parse(rolledBack.result.content[0].text).ok, true);
    const afterRollback = await rpc("tools/call", { name: "get_component", arguments: { id: "qa-radar" } });
    assert.ok(JSON.parse(afterRollback.result.content[0].text).code.includes("window.orxWidget.props.title"));

    const listedComps = await rpc("tools/call", { name: "list_components", arguments: {} });
    const listedCompsBody = JSON.parse(listedComps.result.content[0].text);
    assert.ok(listedCompsBody.components.some((c) => c.id === "chat-embed" && c.author === "core"));
    assert.ok(listedCompsBody.components.some((c) => c.id === "paper-reader" && c.author === "core"));

    const insertedPaper = await rpc("tools/call", {
      name: "insert_component_into_note",
      arguments: {
        noteId: "note_test_1",
        componentId: "paper-reader",
        props: { paperId: "2404.09526", title: "Diffusion Policy" },
      },
    });
    assert.equal(JSON.parse(insertedPaper.result.content[0].text).ok, true);

    const persisted = JSON.parse(readFileSync(stateFile, "utf8"));
    assert.equal(persisted.notes[0].blocks.length, 2);
    assert.equal(persisted.notes[0].blocks[1].type, "paperCard");
    assert.equal(persisted.notes[0].blocks[1].props.paperId, "2404.09526");
    assert.equal(persisted.notes[0].blocks[0].type, "widget");
    assert.equal(persisted.notes[0].blocks[0].props.componentId, "qa-radar");
    assert.equal(JSON.parse(persisted.notes[0].blocks[0].props.propsJson).score, 100);

    // P1 Knowledge MCP tools end-to-end over stdio JSON-RPC
    const createdNote = await rpc("tools/call", {
      name: "notes_create",
      arguments: {
        title: "Ablation Plan",
        tags: ["exp"],
        text: "Links to [[MCP Target Note]] and [[Missing Idea]]",
      },
    });
    const createdNoteBody = JSON.parse(createdNote.result.content[0].text);
    assert.equal(createdNoteBody.ok, true);

    const addedSection = await rpc("tools/call", {
      name: "update_note",
      arguments: {
        noteId: createdNoteBody.noteId,
        appendBlocks: [
          {
            id: "sec_todo",
            type: "heading",
            props: { level: 2, isToggleable: true },
            content: [{ type: "text", text: "实验清单", styles: {} }],
            children: [
              {
                id: "t_1",
                type: "checkListItem",
                props: { checked: false },
                content: [{ type: "text", text: "跑完 100 轨迹评估", styles: {} }],
                children: [],
              },
            ],
          },
        ],
      },
    });
    assert.equal(JSON.parse(addedSection.result.content[0].text).ok, true);

    const underHeading = await rpc("tools/call", {
      name: "notes_append_under_heading",
      arguments: {
        noteId: createdNoteBody.noteId,
        heading: "实验清单",
        text: "已补充消融基线对比",
        bullet: true,
      },
    });
    const underHeadingBody = JSON.parse(underHeading.result.content[0].text);
    assert.equal(underHeadingBody.ok, true);
    assert.equal(underHeadingBody.matchedHeadingId, "sec_todo");

    const blRes = await rpc("tools/call", {
      name: "notes_backlinks",
      arguments: { noteId: "note_test_1" },
    });
    const blBody = JSON.parse(blRes.result.content[0].text);
    assert.equal(blBody.backlinks.length, 1);
    assert.equal(blBody.backlinks[0].sourceNoteId, createdNoteBody.noteId);

    const healthRes = await rpc("tools/call", { name: "notes_graph_health", arguments: {} });
    const healthBody = JSON.parse(healthRes.result.content[0].text);
    assert.equal(healthBody.noteCount, 2);
    assert.equal(healthBody.openTaskCount, 1);
    assert.equal(healthBody.unresolvedLinks[createdNoteBody.noteId]["Missing Idea"], 1);

    const tasksRes = await rpc("tools/call", {
      name: "notes_tasks",
      arguments: { onlyOpen: true },
    });
    const tasksBody = JSON.parse(tasksRes.result.content[0].text);
    assert.equal(tasksBody.count, 1);
    assert.equal(tasksBody.tasks[0].text, "跑完 100 轨迹评估");

    const renamedRes = await rpc("tools/call", {
      name: "notes_rename_or_move",
      arguments: { noteId: createdNoteBody.noteId, title: "Ablation Plan v2", folderId: "folder_exp" },
    });
    const renamedBody = JSON.parse(renamedRes.result.content[0].text);
    assert.equal(renamedBody.title, "Ablation Plan v2");
    assert.equal(renamedBody.folderId, "folder_exp");

    // Cycle guard: setting a note as its own parent must be rejected cleanly
    const cycleRes = await rpc("tools/call", {
      name: "notes_rename_or_move",
      arguments: { noteId: createdNoteBody.noteId, parentId: createdNoteBody.noteId },
    });
    assert.equal(cycleRes.result.isError, true);

    // Regular (non-toggle) heading append must insert as sibling before next heading, not nested inside children
    const regularHeadingSetup = await rpc("tools/call", {
      name: "update_note",
      arguments: {
        noteId: createdNoteBody.noteId,
        appendBlocks: [
          { id: "h_reg_1", type: "heading", props: { level: 2, isToggleable: false }, content: [{ type: "text", text: "普通二级标题" }], children: [] },
          { id: "p_reg_body", type: "paragraph", content: [{ type: "text", text: "已有段落" }], children: [] },
          { id: "h_reg_2", type: "heading", props: { level: 2, isToggleable: false }, content: [{ type: "text", text: "下一章节" }], children: [] },
        ],
      },
    });
    assert.equal(JSON.parse(regularHeadingSetup.result.content[0].text).ok, true);
    const regAppendRes = await rpc("tools/call", {
      name: "notes_append_under_heading",
      arguments: { noteId: createdNoteBody.noteId, heading: "普通二级标题", text: "追加到章节末尾" },
    });
    const regAppendBody = JSON.parse(regAppendRes.result.content[0].text);
    assert.equal(regAppendBody.ok, true);
    const afterRegAppend = JSON.parse(readFileSync(stateFile, "utf8"));
    const createdAfterReg = afterRegAppend.notes.find((n) => n.id === createdNoteBody.noteId);
    const regIds = createdAfterReg.blocks.map((b) => b.id);
    assert.ok(regIds.indexOf(regAppendBody.blockId) === regIds.indexOf("p_reg_body") + 1);
    assert.ok(regIds.indexOf("h_reg_2") === regIds.indexOf(regAppendBody.blockId) + 1);

    const histRes = await rpc("tools/call", {
      name: "notes_history",
      arguments: { noteId: createdNoteBody.noteId },
    });
    const histBody = JSON.parse(histRes.result.content[0].text);
    assert.ok(histBody.totalVersions >= 1, "pre-MCP automatic backups should populate notes_history");
    const diffRes = await rpc("tools/call", {
      name: "notes_history",
      arguments: { noteId: createdNoteBody.noteId, diffWithVersionId: histBody.versions[0].id },
    });
    const diffBody = JSON.parse(diffRes.result.content[0].text);
    assert.ok(diffBody.diff && Array.isArray(diffBody.diff.added));

    const updatedNoteRes = await rpc("tools/call", {
      name: "update_note",
      arguments: {
        noteId: "note_test_1",
        title: "AI 协同更新后的标题",
        tags: ["mcp-edited"],
      },
    });
    assert.equal(JSON.parse(updatedNoteRes.result.content[0].text).title, "AI 协同更新后的标题");

    const listed = await rpc("tools/call", { name: "list_notes", arguments: {} });
    const listedBody = JSON.parse(listed.result.content[0].text);
    const listedMain = listedBody.notes.find((n) => n.id === "note_test_1");
    assert.ok(listedMain);
    assert.equal(listedMain.blockCount, 2);
    assert.equal(listedMain.title, "AI 协同更新后的标题");

    // A full `replaceBlocks` overwrite must never lose what was on the page: the exact pre-write
    // state is versioned first, so it can be restored from the history dialog.
    const replaced = await rpc("tools/call", {
      name: "update_note",
      arguments: {
        noteId: "note_test_1",
        replaceBlocks: [{ id: "p_ai", type: "paragraph", content: [{ type: "text", text: "AI rewrote the page" }] }],
      },
    });
    assert.equal(JSON.parse(replaced.result.content[0].text).ok, true);
    const afterReplace = JSON.parse(readFileSync(stateFile, "utf8"));
    const mainAfterReplace = afterReplace.notes.find((n) => n.id === "note_test_1");
    assert.equal(mainAfterReplace.blocks.length, 1);
    assert.equal(mainAfterReplace.blocks[0].id, "p_ai");

    const history = JSON.parse(readFileSync(join(dir, "notes-history", "note_test_1.json"), "utf8"));
    const preWrite = history.find((v) => v.source === "restore-backup" && v.blockCount === 2);
    assert.ok(preWrite, "replaceBlocks must version the pre-write page first");
    assert.ok(preWrite.blocks.some((b) => b.type === "widget" && b.props.componentId === "qa-radar"));
    assert.ok(preWrite.blocks.some((b) => b.type === "paperCard" && b.props.paperId === "2404.09526"));

    // `upsertBlocks` is the non-destructive path: matching ids update in place, the rest survives.
    const upserted = await rpc("tools/call", {
      name: "update_note",
      arguments: {
        noteId: "note_test_1",
        upsertBlocks: [
          { id: "p_ai", type: "paragraph", content: [{ type: "text", text: "AI updated one block" }] },
          { id: "p_extra", type: "paragraph", content: [{ type: "text", text: "AI appended one block" }] },
        ],
      },
    });
    assert.equal(JSON.parse(upserted.result.content[0].text).ok, true);
    const afterUpsert = JSON.parse(readFileSync(stateFile, "utf8"));
    const mainAfterUpsert = afterUpsert.notes.find((n) => n.id === "note_test_1");
    assert.deepEqual(
      mainAfterUpsert.blocks.map((b) => b.id),
      ["p_ai", "p_extra"],
    );

    const deleted = await rpc("tools/call", { name: "delete_component", arguments: { id: "qa-radar" } });
    assert.equal(JSON.parse(deleted.result.content[0].text).ok, true);

    const clipped = await rpc("tools/call", {
      name: "clip_url_to_note",
      arguments: {
        noteId: "note_test_1",
        input: "74 某博主发布了一篇小红书笔记 😆 abc 😆 http://xhslink.com/a/Demo123，复制本条信息打开小红书",
        title: "3DGS 室内重建参数调优笔记",
        userNote: "学习率衰减与 densify 阈值值得复现",
      },
    });
    const clippedBody = JSON.parse(clipped.result.content[0].text);
    assert.equal(clippedBody.ok, true);
    assert.equal(clippedBody.sourceKind, "xiaohongshu");
  } finally {
    child.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("paperCard blocks are indexed in search, outline, and LaTeX export", () => {
  const blocks = [
    {
      id: "p1",
      type: "paperCard",
      props: {
        paperId: "2303.04137",
        title: "Diffusion Policy: Visuomotor Policy Learning via Action Diffusion",
        authors: "Cheng Chi et al.",
        url: "https://www.alphaxiv.org/abs/2303.04137",
        collapsed: true,
        activeTab: "ai",
        userNote: "沉淀结论：Receding-horizon action chunking 显著降低抖动。",
      },
    },
  ];
  const plain = extractBlocksPlainText(blocks);
  assert.ok(plain.includes("Diffusion Policy"));
  assert.ok(plain.includes("Receding-horizon"));

  const outline = extractNoteOutline(blocks);
  assert.equal(outline.length, 1);
  assert.equal(outline[0].kind, "paper");
  assert.ok(outline[0].title.includes("Diffusion Policy"));

  const { notes } = createKnowledgeNote([], { id: "n_p", title: "Literature", blocks });
  assert.equal(searchKnowledgeNotes(notes, "抖动").length, 1);

  const tex = exportNoteToLatex(notes[0]);
  assert.ok(tex.includes("\\subsection{Diffusion Policy"));
  assert.ok(tex.includes("Receding-horizon"));
});

test("buildNoteShareBundle, parseNoteShareBundle, and exportNoteToLatex support academic collaboration", () => {
  const { created } = createKnowledgeNote([], {
    id: "n_latex",
    title: "Super-Expert RL Ablations",
    tags: ["rl", "ablation"],
    blocks: [
      { id: "h1", type: "heading", props: { level: 1 }, content: "Method" },
      { id: "m1", type: "math", props: { latex: "J(\\pi) = \\mathbb{E}[R]" } },
      { id: "f1", type: "mediaAsset", props: { kind: "image", src: "/plot.png", name: "plot.png", caption: "Pass rate gain" } },
      { id: "w1", type: "widget", props: { componentId: "metric-bar", propsJson: "{}" } },
    ],
  });
  const withComment = {
    ...created,
    comments: [{ id: "c1", author: "Alice", text: "Check seed variance", createdAt: 1000 }],
  };
  const bundle = buildNoteShareBundle(withComment, [
    { manifest: { id: "metric-bar", name: "Metric" }, code: "<div>m</div>" },
    { manifest: { id: "unused-comp", name: "Unused" }, code: "<div>u</div>" },
  ]);
  assert.equal(bundle.components.length, 1);
  assert.equal(bundle.components[0].manifest.id, "metric-bar");

  const parsed = parseNoteShareBundle(JSON.stringify(bundle));
  assert.equal(parsed.note.title, "Super-Expert RL Ablations");
  assert.equal(parsed.note.comments?.length, 1);
  assert.notEqual(parsed.note.id, "n_latex");

  const tex = exportNoteToLatex(withComment);
  assert.ok(tex.includes("\\documentclass"));
  assert.ok(tex.includes("\\section{Method}"));
  assert.ok(tex.includes("J(\\pi) = \\mathbb{E}[R]"));
  assert.ok(tex.includes("\\caption{Pass rate gain}"));
  assert.ok(tex.includes("Check seed variance"));
});

test("paperCitation inline badge, AI summary, and 4-element academic digest work end-to-end", () => {
  const md = [
    "# Overview",
    "SoL-Pi recursively scales auto-research loops for efficient agent harness optimization.",
    "## Motivation & Problem",
    "However, existing agent harnesses suffer from manual prompt tuning bottlenecks and fragile multi-step coordination.",
    "## Method",
    "We propose a recursive self-improving loop that synthesizes, benchmarks, and prunes harness topologies.",
    "## Experimental Results",
    "SoL-Pi outperforms strong baselines by +18.4% pass rate across 6 agentic benchmarks.",
  ].join("\n");

  const paper = {
    paperId: "2503.12345",
    title: "SoL-Pi: Recursively Scaling Auto-Research Loops",
    url: "https://alphaxiv.org/abs/2503.12345",
  };
  const digest = extractPaperAcademicDigest(md, paper.title);
  assert.ok(digest.summary.includes("SoL-Pi"));
  assert.ok(digest.problem.includes("bottlenecks"));
  assert.ok(digest.method.includes("recursive"));
  assert.ok(digest.results.includes("18.4%"));

  const sumBlocks = buildSummaryNoteBlocks(paper, digest.summary);
  assert.equal(sumBlocks.length, 1);
  assert.equal(sumBlocks[0].type, "callout");

  const fourBlocks = buildFourElementsNoteBlocks(paper, digest);
  assert.equal(fourBlocks.length, 1);
  assert.equal(fourBlocks[0].type, "toggleListItem");
  assert.equal(fourBlocks[0].children?.length, 4);

  const { notes } = createKnowledgeNote([], {
    id: "n_cite",
    title: "Citation Check",
    blocks: [
      {
        id: "p_cite",
        type: "paragraph",
        content: [
          { type: "text", text: "See ", styles: {} },
          { type: "paperCitation", props: paper },
        ],
      },
      ...fourBlocks,
    ],
  });
  assert.equal(searchKnowledgeNotes(notes, "2503.12345").length, 1);
  assert.equal(searchKnowledgeNotes(notes, "18.4%").length, 1);
  const tex = exportNoteToLatex(notes[0]);
  assert.ok(tex.includes("\\href{https://alphaxiv.org/abs/2503.12345}{[2503.12345]"));
});

test("blockHierarchyHelpers indents, outdents, and moves custom blocks cleanly", () => {
  const initial = [
    { id: "c1", type: "chatEmbed", props: { collapsed: true }, children: [] },
    { id: "w1", type: "widget", props: { componentId: "metric-bar" }, children: [] },
    { id: "w2", type: "widget", props: { componentId: "bookmark-tabs" }, children: [] },
  ];
  const info0 = getBlockHierarchyInfo(initial, "w1");
  assert.equal(info0?.depth, 0);
  assert.equal(info0?.canIndent, true);
  assert.equal(info0?.canOutdent, false);

  const indented = indentBlockInTree(initial, "w1");
  assert.equal(indented.changed, true);
  assert.equal(indented.blocks[0].props?.collapsed, false);
  assert.equal(indented.blocks[0].children?.length, 1);
  assert.equal(getBlockHierarchyInfo(indented.blocks, "w1")?.depth, 1);
  assert.equal(getBlockHierarchyInfo(indented.blocks, "w1")?.canOutdent, true);

  const outdented = outdentBlockInTree(indented.blocks, "w1");
  assert.equal(outdented.changed, true);
  assert.equal(outdented.blocks.length, 3);
  assert.equal(outdented.blocks[1].id, "w1");

  const movedDown = moveBlockInTree(outdented.blocks, "w1", "down");
  assert.equal(movedDown.blocks[2].id, "w1");
});

test("parseSocialShareInput, upgradeStandalonePaperParagraphs, and bookmark-tabs starter work", () => {
  const xhs = parseSocialShareInput(
    "62 【双臂灵巧手叠衣服真机实测！丝滑无倍速】 😆 http://xhslink.com/a/xyz987 复制本条信息，打开【小红书】App查看精彩内容！",
  );
  assert.equal(xhs?.platform, "xiaohongshu");
  assert.equal(xhs?.platformLabel, "小红书");
  assert.ok(xhs?.extractedTitle.includes("双臂灵巧手叠衣服真机实测"));
  assert.equal(xhs?.url, "http://xhslink.com/a/xyz987");

  const bili = parseSocialShareInput("【Diffusion Policy 真机串讲】 https://www.bilibili.com/video/BV1xx411c7mD");
  assert.equal(bili?.platform, "bilibili");
  assert.ok(bili?.embedVideoUrl?.includes("BV1xx411c7mD"));

  const upgraded = upgradeStandalonePaperParagraphs([
    {
      id: "legacy_sol",
      type: "paragraph",
      content: [
        {
          type: "link",
          href: "https://www.alphaxiv.org/abs/2609.20519",
          content: [{ type: "text", text: "@SoL-Pi: Recursively Scaling Auto-Research Loops", styles: {} }],
        },
        { type: "text", text: " ", styles: {} },
      ],
      children: [],
    },
  ]);
  assert.equal(upgraded.changed, true);
  assert.equal(upgraded.blocks[0].type, "paperCard");
  assert.equal(upgraded.blocks[0].props?.paperId, "2609.20519");

  const bmComp = STARTER_COMPONENTS.find((c) => c.manifest.id === "bookmark-tabs");
  assert.ok(bmComp);
  const srcDoc = buildWidgetSrcDoc({
    code: bmComp.code,
    dark: false,
    themeVars: { "--bg": "#fff", "--surface": "#f6f6f4", "--text": "#111", "--border": "#ddd" },
    initialProps: bmComp.manifest.defaultProps,
    editable: true,
    instanceId: "bm_test",
  });
  assert.ok(srcDoc.includes("orx-widget-open-url"));
});

test("WeakMap block derivation cache and debounced localStorage persistence stay consistent", async () => {
  const blocks = [
    { id: "h1", type: "heading", props: { level: 2 }, content: "Cached Section" },
    { id: "p1", type: "paragraph", content: " Diffusion Policy achieves stable visuomotor control " },
  ];
  const { notes } = createKnowledgeNote([], { id: "n_cache", title: "Perf Cache", blocks });

  // First & second calls hit WeakMap without diverging
  const outline1 = extractNoteOutline(notes[0].blocks);
  const outline2 = extractNoteOutline(notes[0].blocks);
  assert.strictEqual(outline1, outline2);
  assert.deepEqual(countNoteStats(notes[0].blocks), countNoteStats(notes[0].blocks));
  assert.equal(searchKnowledgeNotes(notes, "visuomotor").length, 1);

  // Updating blocks creates a new array reference -> fresh derivation immediately
  const updated = updateKnowledgeNote(notes, "n_cache", {
    blocks: [{ id: "p2", type: "paragraph", content: "Flow Matching policy replaces DDPM" }],
  });
  assert.equal(searchKnowledgeNotes(updated, "visuomotor").length, 0);
  assert.equal(searchKnowledgeNotes(updated, "Flow Matching").length, 1);

  // Verify debounced localStorage save & flush semantics
  const store = new Map();
  // happy-dom (tests/register.mjs) exposes localStorage as a getter, so redefine the property.
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    writable: true,
    value: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
  });
  try {
    scheduleSaveKnowledgeNotes(updated, 5000);
    assert.equal(store.size, 0, "debounced save should not write synchronously");
    flushScheduledNotesSave();
    assert.equal(loadKnowledgeNotes()[0].id, "n_cache");
    assert.ok(extractBlocksPlainText(loadKnowledgeNotes()[0].blocks).includes("Flow Matching"));

    // Immediate saveKnowledgeNotes cancels any pending older scheduled snapshot
    const newer = updateKnowledgeNote(updated, "n_cache", { title: "Immediate Wins" });
    scheduleSaveKnowledgeNotes(updated, 5000);
    saveKnowledgeNotes(newer);
    flushScheduledNotesSave();
    assert.equal(loadKnowledgeNotes()[0].title, "Immediate Wins");
  } finally {
    if (prevStorage) Object.defineProperty(globalThis, "localStorage", prevStorage);
    else delete globalThis.localStorage;
  }

  // Verify built-in default core components (`chat-embed` & `paper-reader`)
  assert.equal(CORE_NATIVE_COMPONENTS.length, 2);
  const chatBlk = buildCoreNativeBlock("chat-embed", { sessionId: "chat_123", sideMapOpen: true });
  assert.equal(chatBlk?.type, "chatEmbed");
  assert.equal(chatBlk?.props.sessionId, "chat_123");
  assert.equal(chatBlk?.props.sideMapOpen, true);
  const paperBlk = buildCoreNativeBlock("paper-reader", { paperId: "2501.00001" });
  assert.equal(paperBlk?.type, "paperCard");
  assert.equal(paperBlk?.props.paperId, "2501.00001");
});

test("noteHistoryStore fingerprints, auto-snapshot throttling, line diff, and smallText work accurately", () => {
  const { notes } = createKnowledgeNote([], { id: "n_hist", title: "Title" });
  const toggled = updateKnowledgeNote(notes, "n_hist", { smallText: true, fullWidth: true });
  assert.equal(toggled[0].smallText, true);
  assert.equal(toggled[0].fullWidth, true);

  const b1 = [{ id: "a", type: "paragraph", content: "Line 1" }];
  const b2 = [{ id: "a", type: "paragraph", content: "Line 1" }, { id: "b", type: "paragraph", content: "Line 2" }];
  const h1 = computeNoteContentFingerprint("Title", b1);
  const h1Same = computeNoteContentFingerprint("Title", b1);
  const h2 = computeNoteContentFingerprint("Title", b2);
  assert.equal(h1, h1Same);
  assert.notEqual(h1, h2);

  assert.equal(
    shouldCaptureAutoSnapshot(null, { ts: 1000, contentHash: h1, chars: 6, blockCount: 1, source: "auto" }),
    true,
  );
  assert.equal(
    shouldCaptureAutoSnapshot(
      { ts: 1000, contentHash: h1, chars: 6, blockCount: 1 },
      { ts: 999_000, contentHash: h1, chars: 6, blockCount: 1, source: "auto" },
    ),
    false,
  );
  assert.equal(
    shouldCaptureAutoSnapshot(
      { ts: 1000, contentHash: h1, chars: 6, blockCount: 1 },
      { ts: 10_000, contentHash: h2, chars: 12, blockCount: 2, source: "auto" },
    ),
    false,
  );
  assert.equal(
    shouldCaptureAutoSnapshot(
      { ts: 1000, contentHash: h1, chars: 6, blockCount: 1 },
      { ts: 10_000, contentHash: h2, chars: 12, blockCount: 2, source: "manual" },
    ),
    true,
  );
  assert.equal(
    shouldCaptureAutoSnapshot(
      { ts: 1000, contentHash: h1, chars: 6, blockCount: 1 },
      { ts: 1000 + 130_000, contentHash: h2, chars: 12, blockCount: 2, source: "auto" },
    ),
    true,
  );

  const diff = computeLineDiff("alpha\nbeta\ngamma", "alpha\nbeta2\ngamma\ndelta");
  assert.ok(diff.some((r) => r.kind === "same" && r.text === "alpha"));
  assert.ok(diff.some((r) => r.kind === "del" && r.text === "beta"));
  assert.ok(diff.some((r) => r.kind === "add" && r.text === "beta2"));
  assert.ok(diff.some((r) => r.kind === "add" && r.text === "delta"));

  // ResizeObserver heightPx / collapsed UI toggles must NOT alter content fingerprint or spam snapshots
  const w1 = [{ id: "w1", type: "widget", props: { componentId: "video-storyboard", heightPx: 412, collapsed: false } }];
  const w2 = [{ id: "w1", type: "widget", props: { componentId: "video-storyboard", heightPx: 413, collapsed: true } }];
  assert.equal(computeNoteContentFingerprint("Title", w1), computeNoteContentFingerprint("Title", w2));

  // Manual & restore-backup milestones stay protected when auto snapshots roll over maxVersions
  const pruned = pruneNoteHistoryVersions(
    [
      { id: "a1", noteId: "n1", ts: 4, source: "auto", title: "T", blocks: [], chars: 1, blockCount: 1, contentHash: "1" },
      { id: "a2", noteId: "n1", ts: 3, source: "auto", title: "T", blocks: [], chars: 1, blockCount: 1, contentHash: "2" },
      { id: "a3", noteId: "n1", ts: 2, source: "auto", title: "T", blocks: [], chars: 1, blockCount: 1, contentHash: "3" },
      { id: "m1", noteId: "n1", ts: 1, source: "restore-backup", label: "Protected", title: "T", blocks: [], chars: 1, blockCount: 1, contentHash: "4" },
    ],
    3,
  );
  assert.equal(pruned.length, 3);
  assert.equal(pruned.some((v) => v.id === "m1"), true);
});

test("topbarConfig drag reorder, pin from menu, remove, and compact Copy2AI output work", () => {
  const base = [...DEFAULT_TOPBAR_ACTIONS];
  assert.equal(isCustomTopbarActions(base), false);

  // Reorder existing item
  const reordered = reorderTopbarActions(base, "fullWidth", "copy2ai", "before");
  assert.equal(reordered[0], "fullWidth");
  assert.equal(reordered[1], "copy2ai");
  assert.equal(isCustomTopbarActions(reordered), true);

  // Drag new action from `⋯` menu into topbar
  const pinned = reorderTopbarActions(reordered, "history", "copy2ai", "after");
  assert.equal(pinned[2], "history");
  assert.equal(pinned.length, base.length + 1);

  // Drag topbar action out to remove
  const removed = removeTopbarAction(pinned, "webClip");
  assert.equal(removed.includes("webClip"), false);

  // Compact Copy2AI payload stays 3-4 lines with zero bloated prose
  const compact = buildCompactCopy2AiText({
    title: "Test Note",
    noteId: "note_123",
    notesStateFile: "/tmp/notes.json",
    mcpServerPath: "/tmp/mcp-server.mjs",
    mountedRefs: ["widget:w1(metric-bar)"],
  });
  const lines = compact.split("\n");
  assert.equal(lines.length, 4);
  assert.ok(lines[0].includes("note_123"));
  assert.ok(lines[2].includes("mcp-server.mjs"));
  assert.ok(lines[3].includes("widget:w1(metric-bar)"));
});

test("webClipHelpers parses Xiaohongshu share口令, WeChat/GitHub URLs, and multi-image HTML", () => {
  const xhs = parseShareTextOrUrl(
    "74 视觉老王发布了一篇小红书笔记，快来看吧！ 😆 K9pL2 😆 【3DGS 室内无纹理白墙重建技巧 - 小红书】 http://xhslink.com/a/ZxCvBnM，复制本条信息，打开【小红书】App查看精彩内容！",
  );
  assert.ok(xhs);
  assert.equal(xhs.sourceKind, "xiaohongshu");
  assert.equal(xhs.domainLabel, "小红书");
  assert.equal(xhs.url, "http://xhslink.com/a/ZxCvBnM");
  assert.equal(xhs.hintTitle, "3DGS 室内无纹理白墙重建技巧");

  assert.equal(
    shouldAutoConvertPastedClip(
      "74 某人发布了一篇小红书笔记 http://xhslink.com/a/ZxCvBnM，复制本条信息",
    ),
    true,
  );
  assert.equal(shouldAutoConvertPastedClip("https://github.com/facebookresearch/sam2"), true);
  assert.equal(shouldAutoConvertPastedClip("https://arxiv.org/abs/2404.09526"), false);
  assert.equal(shouldAutoConvertPastedClip("普通多行段落第一行\n普通多行段落第二行\n普通多行段落第三行"), false);

  const extracted = extractWebClipFromHtml(
    `<html><head>
      <meta property="og:title" content="3DGS 白墙重建经验 - 小红书" />
      <meta property="og:description" content="引入深度正则与法向约束后 PSNR 提升 2.4dB" />
      <meta name="og:image" content="http://sns-webpic-qc.xhscdn.com/pic1.jpg" />
      <meta name="og:image" content="https://sns-webpic-qc.xhscdn.com/pic2.jpg" />
    </head><body></body></html>`,
    "https://www.xiaohongshu.com/explore/66abcdef",
  );
  assert.equal(extracted.sourceKind, "xiaohongshu");
  assert.equal(extracted.title, "3DGS 白墙重建经验");
  assert.equal(extracted.images.length, 2);
  assert.equal(extracted.images[0], "https://sns-webpic-qc.xhscdn.com/pic1.jpg");
  assert.ok(extracted.contentMarkdown.includes("PSNR 提升 2.4dB"));

  const genericLanding = extractWebClipFromHtml(
    `<html><head><title>小红书 - 你的生活兴趣社区</title></head><body></body></html>`,
    "https://www.xiaohongshu.com/explore/login",
    { hintTitle: "3DGS 室内白墙重建调参经验" },
  );
  assert.equal(genericLanding.title, "3DGS 室内白墙重建调参经验");

  const sbComp = STARTER_COMPONENTS.find((c) => c.manifest.id === "video-storyboard");
  assert.ok(sbComp, "video-storyboard should be a universal built-in starter component");
  assert.equal(sbComp.manifest.slashCommand, "storyboard");
  assert.ok(!sbComp.code.includes("2303.04137"), "universal storyboard widget code must not hardcode single-project strings");

  // NotesFileSidebar target resolution
  assert.deepEqual(resolveSidebarFileTarget("/home/axgu/a.py", "s1", true), {
    path: "/home/axgu/a.py",
    source: "abs",
    sessionId: "s1",
  });
  assert.deepEqual(resolveSidebarFileTarget("artifacts/report.md", "s1", true), {
    path: "report.md",
    source: "artifacts",
    sessionId: "s1",
  });
  assert.deepEqual(resolveSidebarFileTarget("src/main.ts", "s1", true), {
    path: "src/main.ts",
    source: "repo",
    sessionId: "s1",
  });
  assert.deepEqual(resolveSidebarFileTarget("src/main.ts", "s1", false), {
    path: "src/main.ts",
    source: "abs",
    sessionId: "s1",
  });

  // Live performance & memory bench suite runs cleanly across all starter components
  const benchReport = runFullNotesBenchReport(STARTER_COMPONENTS);
  assert.ok(benchReport.results.length >= 7 + STARTER_COMPONENTS.length);
  assert.ok(
    benchReport.results.every(
      (r) => Number.isFinite(r.avgMs) && r.opsPerSec > 0 && Number.isFinite(r.memKb) && r.memKb >= 0,
    ),
  );
  assert.ok(benchReport.memory.widgetsCodeKb > 0);
  assert.ok(benchReport.memory.cacheCaps.length >= 4);

  const chatBench = runSingleComponentBench("chat-embed");
  assert.ok(Number.isFinite(chatBench.avgMs) && chatBench.memKb >= 0);
  const sbBench = runSingleComponentBench(sbComp.manifest.id, sbComp);
  assert.ok(Number.isFinite(sbBench.avgMs) && sbBench.memKb > 0);
});

test("notesIndex resolves noteLink / orx-note / wikilinks incrementally with backlinks, unlinked mentions, tasks, and local BFS graph", () => {
  assert.deepEqual(parseWikiLinkSpec("RL 笔记#实验|RL"), {
    target: "RL 笔记",
    anchor: "实验",
    display: "RL",
  });

  const notes = [
    {
      id: "n_a",
      title: "主实验总览",
      folderId: "f1",
      updatedAt: 100,
      tags: ["exp"],
      blocks: [
        {
          id: "b_a1",
          type: "paragraph",
          content: [
            { type: "text", text: "参考 " },
            { type: "noteLink", props: { noteId: "n_b", raw: "奖励设计", anchor: "", display: "奖励设计" } },
            { type: "text", text: " 以及 [[待办草稿]]" },
          ],
          children: [],
        },
        {
          id: "b_a2",
          type: "checkListItem",
          props: { checked: false },
          content: [{ type: "text", text: "补充消融表" }],
          children: [],
        },
      ],
    },
    {
      id: "n_b",
      title: "奖励设计",
      folderId: "f1",
      updatedAt: 100,
      tags: [],
      blocks: [
        {
          id: "b_b1",
          type: "paragraph",
          content: [{ type: "text", text: "这里提到了 主实验总览 但还没加链接" }],
          children: [],
        },
      ],
    },
    {
      id: "n_c",
      title: "奖励设计",
      folderId: "f2",
      updatedAt: 100,
      tags: [],
      blocks: [],
    },
  ];

  // Same-folder priority tie-breaker
  const resolvedSameFolder = resolveNoteLink("奖励设计", notes, "f1");
  assert.equal(resolvedSameFolder?.id, "n_b");

  const idx1 = buildNotesIndex(notes);
  assert.equal(idx1.resolved["n_a"]["n_b"], 1);
  assert.equal(idx1.unresolved["n_a"]["待办草稿"], 1);
  assert.equal(idx1.backlinks["n_b"].length, 1);
  assert.equal(idx1.backlinks["n_b"][0].sourceNoteId, "n_a");
  assert.deepEqual(idx1.orphans, ["n_c"]);
  assert.equal(idx1.tasks.length, 1);
  assert.equal(idx1.tasks[0].checked, false);

  // Incremental reuse keeps exact same NoteIndexEntry reference for untouched notes
  const idx2 = buildNotesIndex(notes, idx1);
  assert.equal(idx2.entries["n_a"], idx1.entries["n_a"]);
  assert.equal(idx2.entries["n_b"], idx1.entries["n_b"]);

  // Unlinked mention detection
  const mentions = findUnlinkedMentions(notes[0], idx1);
  assert.equal(mentions.length, 1);
  assert.equal(mentions[0].sourceNoteId, "n_b");

  // Local 1-hop BFS graph around n_a includes n_b + unresolved node, excludes orphan n_c
  const localGraph = buildKnowledgeGraph(idx1, { centerNoteId: "n_a", depth: 1, includeUnresolved: true });
  assert.ok(localGraph.nodes.some((n) => n.id === "n_a" && n.isCenter));
  assert.ok(localGraph.nodes.some((n) => n.id === "n_b"));
  assert.ok(localGraph.nodes.some((n) => n.unresolved && n.label === "待办草稿"));
  assert.equal(localGraph.nodes.some((n) => n.id === "n_c"), false);

  // Full-text search and LaTeX export must preserve inline noteLink chips
  const searchHits = searchKnowledgeNotes(notes, "奖励设计");
  assert.ok(searchHits.some((h) => h.note.id === "n_a"), "searchKnowledgeNotes must index noteLink chip labels");
  const latexOut = exportNoteToLatex(notes[0]);
  assert.ok(latexOut.includes("奖励设计"), "exportNoteToLatex must include noteLink label");
});

test("Notion block action helpers: deep links, recursive duplicate clone, labels, comments & Copy-Block-to-AI", () => {
  // 1. Deep block links (`orx-note://<noteId>#<blockId>`)
  const link = buildBlockDeepLink("note_alpha", "blk_42");
  assert.equal(link, "orx-note://note_alpha#blk_42");
  assert.deepEqual(parseInternalNoteLink(link), { noteId: "note_alpha", blockId: "blk_42" });
  assert.deepEqual(parseInternalNoteLink("orx-note://note_alpha"), { noteId: "note_alpha", blockId: null });
  assert.equal(parseInternalNoteLink("https://example.com"), null);
  assert.equal(parseInternalNoteLink("orx-note://"), null);

  // 1b. Component warehouse links (`orx-notes://components/<kind>/<id>`)
  assert.equal(buildComponentLink("native", "chat-embed"), "orx-notes://components/native/chat-embed");
  assert.equal(buildComponentLink("widget", "metric-bar"), "orx-notes://components/widget/metric-bar");
  assert.deepEqual(parseComponentLink("orx-notes://components/native/chat-embed"), {
    kind: "native",
    id: "chat-embed",
  });
  assert.deepEqual(parseComponentLink("orx-notes://components/widget/metric-bar"), {
    kind: "widget",
    id: "metric-bar",
  });
  assert.equal(parseComponentLink("orx-notes://components/chat-embed"), null);
  assert.equal(parseComponentLink("orx-notes://components/native/Chat_Embed"), null);
  assert.equal(parseComponentLink("orx-notes://components/widget/"), null);
  assert.equal(parseComponentLink("orx-note://note_alpha"), null);

  // 2. Recursive duplicate clone strips every nested `id` while preserving props/content/children
  const original = {
    id: "blk_parent",
    type: "heading",
    props: { level: 2, isToggleable: true, textColor: "purple" },
    content: [{ type: "text", text: "A6000实战" }],
    children: [
      {
        id: "blk_child_1",
        type: "paragraph",
        props: { backgroundColor: "yellow" },
        content: [{ type: "text", text: "吞吐 159.22 tok/s" }],
        children: [
          {
            id: "blk_grandchild",
            type: "checkListItem",
            props: { checked: true },
            content: [{ type: "text", text: "开启内置 MTP" }],
            children: [],
          },
        ],
      },
    ],
  };

  const cloned = cloneBlockForDuplicate(original);
  assert.equal("id" in cloned, false);
  assert.equal("id" in cloned.children[0], false);
  assert.equal("id" in cloned.children[0].children[0], false);
  assert.equal(cloned.props.textColor, "purple");
  assert.equal(cloned.children[0].props.backgroundColor, "yellow");
  // Mutating clone must never affect original
  cloned.props.textColor = "red";
  assert.equal(original.props.textColor, "purple");

  // 3. Labels, previews, word/char stats, tree lookup & surgical Copy-Block-to-AI
  assert.equal(getBlockTypeLabel(original), "折叠标题 2");
  assert.equal(getBlockTypeLabel({ type: "toggleListItem" }), "折叠列表");
  assert.equal(getBlockTypeLabel({ type: "paperCard" }), "文献卡");
  assert.equal(extractBlockShortPreview(original), "A6000实战");
  assert.equal(findBlockInTree([original], "blk_grandchild")?.type, "checkListItem");

  const stats = countBlockWordsAndChars(original);
  assert.ok(stats.chars >= 15);
  assert.ok(stats.words >= 5);

  const aiSnippet = buildBlockCopy2AiText({
    noteTitle: "Qwen 实战记录",
    noteId: "note_qwen",
    block: original,
    notesStateFile: "/tmp/notes-state.json",
  });
  assert.ok(aiSnippet.includes("noteId=note_qwen"));
  assert.ok(aiSnippet.includes("blockId=blk_parent"));
  assert.ok(aiSnippet.includes("A6000实战"));

  // 4. Block-level comments persist `blockId` and `blockPreview` cleanly through normalization & share bundle
  const normalized = normalizeKnowledgeNote({
    id: "note_cmt",
    title: "审阅笔记",
    folderId: null,
    blocks: [original],
    comments: [
      {
        id: "cmt_1",
        author: "导师",
        text: "这里补一下双卡显存占用对比",
        createdAt: 1700000000000,
        resolved: false,
        blockId: "blk_parent",
        blockPreview: "A6000实战",
      },
    ],
    updatedAt: 1700000000000,
  });
  assert.equal(normalized?.comments?.length, 1);
  assert.equal(normalized?.comments?.[0].blockId, "blk_parent");
  assert.equal(normalized?.comments?.[0].blockPreview, "A6000实战");

  const bundle = buildNoteShareBundle(normalized, []);
  const roundtripped = parseNoteShareBundle(JSON.stringify(bundle));
  assert.equal(roundtripped.note.comments?.[0].blockId, "blk_parent");
  assert.equal(roundtripped.note.comments?.[0].blockPreview, "A6000实战");
});

test("pruneBlockDefaults, upgraded Block Copy2AI, and orx-note --cli read/edit work end-to-end", async () => {
  // 1. Default prop pruning strips BlockNote boilerplate while keeping custom formatting & media src
  const verboseBlock = {
    id: "blk_bug",
    type: "toggleListItem",
    props: { backgroundColor: "default", textColor: "default", textAlignment: "left" },
    content: [{ type: "text", text: "bug", styles: {} }],
    children: [
      {
        id: "blk_p",
        type: "paragraph",
        props: { backgroundColor: "default", textColor: "red", textAlignment: "left" },
        content: [{ type: "text", text: "默认列表，导图可选", styles: { bold: true } }],
        children: [],
      },
      {
        id: "blk_img",
        type: "mediaAsset",
        props: {
          kind: "image",
          src: "/__notes/assets/asset_demo_1.png",
          linkUrl: "",
          platform: "",
          summary: "",
          caption: "",
          widthPx: 0,
        },
        children: [],
      },
    ],
  };

  const pruned = pruneBlockDefaults(verboseBlock);
  assert.equal(pruned.props, undefined, "all-default props object should be omitted");
  assert.equal(pruned.content[0].styles, undefined, "empty styles {} should be omitted");
  assert.deepEqual(pruned.children[0].props, { textColor: "red" }, "non-default textColor must survive");
  assert.deepEqual(pruned.children[0].content[0].styles, { bold: true }, "non-empty bold style must survive");
  assert.equal(pruned.children[0].children, undefined, "empty children [] should be omitted");
  assert.deepEqual(pruned.children[1].props, { kind: "image", src: "/__notes/assets/asset_demo_1.png" });

  // 2. Upgraded Block Copy2AI includes recursive subtree + resolved absolute disk path + CLI command
  assert.equal(
    resolveNoteAssetAbsPath("/__notes/assets/asset_demo_1.png", "/tmp/orx/notion-notes-dev.json"),
    "/tmp/orx/notes-assets/asset_demo_1.png",
  );
  const compactOutline = formatBlockSubtreeCompact(verboseBlock, {
    notesStateFile: "/tmp/orx/notion-notes-dev.json",
  });
  assert.ok(compactOutline.includes("[toggle] bug"));
  assert.ok(compactOutline.includes("[p] 默认列表，导图可选"));
  assert.ok(compactOutline.includes("[img] /tmp/orx/notes-assets/asset_demo_1.png"));

  const copyPayload = buildBlockCopy2AiText({
    noteTitle: "openresearch note",
    noteId: "note_demo",
    block: verboseBlock,
    notesStateFile: "/tmp/orx/notion-notes-dev.json",
  });
  assert.ok(copyPayload.includes("Ref: orx-note://note_demo#blk_bug"));
  assert.ok(copyPayload.includes("/tmp/orx/notes-assets/asset_demo_1.png"));
  assert.ok(copyPayload.includes("CLI: orx-note read orx-note://note_demo#blk_bug"));

  // 3. Direct CLI (`mcp-server.mjs --cli`) read / ls / search / edit / backlinks / history in isolated dir
  const dir = mkdtempSync(join(tmpdir(), "orx-notes-cli-test-"));
  const stateFile = join(dir, "notion-notes-dev.json");
  const serverPath = fileURLToPath(new URL("../src/notes/mcp-server.mjs", import.meta.url));
  writeFileSync(
    stateFile,
    JSON.stringify({
      folders: [],
      notes: [
        {
          id: "note_cli_1",
          title: "CLI 测试笔记",
          folderId: null,
          parentId: null,
          tags: [],
          blocks: [verboseBlock],
          updatedAt: Date.now(),
        },
      ],
    }),
  );

  const runCliCmd = (cliArgs) =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [serverPath, "--cli", ...cliArgs], {
        env: { ...process.env, ORX_NOTES_STATE_DIR: dir, ORX_NOTES_COMPONENTS_DIR: join(dir, "comps") },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let out = "";
      let err = "";
      child.stdout.on("data", (d) => (out += d.toString("utf8")));
      child.stderr.on("data", (d) => (err += d.toString("utf8")));
      child.on("close", (code) => resolve({ code, out, err }));
      child.on("error", reject);
    });

  try {
    const lsRes = await runCliCmd(["ls"]);
    assert.equal(lsRes.code, 0);
    assert.ok(lsRes.out.includes("note_cli_1") && lsRes.out.includes("CLI 测试笔记"));

    const readCompact = await runCliCmd(["read", "orx-note://note_cli_1#blk_bug"]);
    assert.equal(readCompact.code, 0);
    assert.ok(readCompact.out.includes("[toggle#blk_bug] bug"));
    assert.ok(readCompact.out.includes(`${join(dir, "notes-assets", "asset_demo_1.png")}`));

    const readRaw = await runCliCmd(["read", "orx-note://note_cli_1#blk_bug", "--raw"]);
    const readPruned = await runCliCmd(["read", "orx-note://note_cli_1#blk_bug", "--pruned"]);
    assert.ok(readCompact.out.length < readPruned.out.length && readPruned.out.length < readRaw.out.length);

    // Wolai-style outline + surgical patch (preserving bold style!) BEFORE full-text edit
    const outlineRes = await runCliCmd(["outline", "note_cli_1"]);
    assert.equal(outlineRes.code, 0);
    assert.ok(outlineRes.out.includes("[toggle#blk_bug] bug"));

    const patchRes = await runCliCmd([
      "patch",
      "orx-note://note_cli_1#blk_p",
      "--replace",
      "默认列表",
      "--with",
      "默认极简列表",
    ]);
    assert.equal(patchRes.code, 0);
    assert.equal(JSON.parse(patchRes.out).replacements, 1);
    const stateAfterPatch = JSON.parse(readFileSync(stateFile, "utf8"));
    const patchedP = stateAfterPatch.notes[0].blocks[0].children[0];
    assert.ok(patchedP.content[0].text.includes("默认极简列表"));
    assert.deepEqual(patchedP.content[0].styles, { bold: true }, "patch must preserve inline bold styles");

    // Surgical single-block edit (`专门改一个`) updates only blk_p, preserves children/siblings, and writes backup
    const editRes = await runCliCmd(["edit", "orx-note://note_cli_1#blk_p", "--text", "已改为默认列表"]);
    assert.equal(editRes.code, 0);
    assert.equal(JSON.parse(editRes.out).action, "updated_text");

    const afterEdit = await runCliCmd(["read", "orx-note://note_cli_1#blk_bug"]);
    assert.ok(afterEdit.out.includes("已改为默认列表"));
    assert.ok(afterEdit.out.includes("asset_demo_1.png"), "sibling image block must stay intact");

    // Append child under target block
    const appendRes = await runCliCmd(["edit", "orx-note://note_cli_1#blk_bug", "--append", "验证通过", "--bullet"]);
    assert.equal(appendRes.code, 0);
    const searchRes = await runCliCmd(["search", "验证通过"]);
    assert.equal(searchRes.code, 0);
    assert.ok(searchRes.out.includes("orx-note://note_cli_1#"));

    // Automatic pre-edit backup must exist in history
    const histRes = await runCliCmd(["history", "note_cli_1"]);
    assert.equal(histRes.code, 0);
    assert.ok(histRes.out.includes("cli_edit_block"));

    // Create + soft-delete rm + trash + restore + permanent rm --forever roundtrip
    const createdCli = await runCliCmd(["create", "--title", "QA_Temp_Fixture", "--text", "hello"]);
    assert.equal(createdCli.code, 0);
    const createdId = JSON.parse(createdCli.out).noteId;
    const rmCli = await runCliCmd(["rm", createdId]);
    assert.equal(rmCli.code, 0);
    assert.equal(JSON.parse(rmCli.out).deletedNoteId, createdId);
    assert.equal(JSON.parse(rmCli.out).permanent, false);
    const lsAfterRm = await runCliCmd(["ls"]);
    assert.equal(lsAfterRm.out.includes(createdId), false);
    const trashRes = await runCliCmd(["trash"]);
    assert.equal(trashRes.code, 0);
    assert.ok(trashRes.out.includes(createdId));
    const restoreRes = await runCliCmd(["restore", createdId]);
    assert.equal(restoreRes.code, 0);
    const lsAfterRestore = await runCliCmd(["ls"]);
    assert.ok(lsAfterRestore.out.includes(createdId));
    const purgeRes = await runCliCmd(["rm", createdId, "--forever"]);
    assert.equal(purgeRes.code, 0);
    assert.equal(JSON.parse(purgeRes.out).permanent, true);

    const moveRes = await runCliCmd([
      "move",
      "orx-note://note_cli_1#blk_img",
      "--target",
      "blk_p",
      "--placement",
      "before",
    ]);
    assert.equal(moveRes.code, 0);
    const stateAfterMove = JSON.parse(readFileSync(stateFile, "utf8"));
    assert.equal(stateAfterMove.notes[0].blocks[0].children[0].id, "blk_img");

    // Row-as-Page Database CLI + zero-eval formula column (`gain = round(metric - baseline, 3)`)
    const dbCreate = await runCliCmd(["db", "create", "--title", "消融总表", "--preset", "experiments"]);
    assert.equal(dbCreate.code, 0);
    const dbId = JSON.parse(dbCreate.out).databaseId;
    const rowAdd = await runCliCmd([
      "db",
      "add",
      dbId,
      "--title",
      "Cauchy-v2",
      "--prop",
      "status=已完成",
      "--prop",
      "baseline=0.812",
      "--prop",
      "metric=0.947",
    ]);
    assert.equal(rowAdd.code, 0);
    const rowBody = JSON.parse(rowAdd.out);
    assert.equal(rowBody.props.gain, 0.135);

    const rowSet = await runCliCmd(["db", "set", rowBody.noteId, "--prop", "metric=0.962"]);
    assert.equal(rowSet.code, 0);
    assert.equal(JSON.parse(rowSet.out).props.gain, 0.15);

    const dbQuery = await runCliCmd(["db", "query", dbId, "--json"]);
    assert.equal(dbQuery.code, 0);
    const queried = JSON.parse(dbQuery.out);
    assert.equal(queried.count, 1);
    assert.equal(queried.rows[0].props.gain, 0.15);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("notesSearch CJK ranking, Soft-Delete Trash, and notesDatabase Pratt formula engine work cleanly", () => {
  // 1. Safe Pratt formula evaluator (zero eval)
  assert.equal(evaluateDatabaseFormula('round(prop("a") - prop("b"), 2)', (k) => (k === "a" ? 0.945 : 0.812)).value, 0.13);
  assert.equal(evaluateDatabaseFormula('if(prop("x") >= 90, "SOTA", "WIP")', () => 94).value, "SOTA");
  assert.equal(evaluateDatabaseFormula("10 / 0", () => 0).value, null);
  assert.ok(evaluateDatabaseFormula("unknownFn(1)", () => 0).error);

  // 2. Row-as-Page database filtering & sorting
  const dbCfg = buildPresetDatabaseConfig("experiments");
  const dbNote = {
    id: "db_1",
    title: "实验记录表",
    kind: "database",
    database: dbCfg,
    folderId: null,
    blocks: [],
    updatedAt: 100,
  };
  const r1 = { id: "r1", title: "Run A", databaseId: "db_1", props: { status: "已完成", baseline: 0.8, metric: 0.88 }, folderId: null, blocks: [], updatedAt: 101 };
  const r2 = { id: "r2", title: "Run B", databaseId: "db_1", props: { status: "运行中", baseline: 0.8, metric: 0.95 }, folderId: null, blocks: [], updatedAt: 102 };
  const rowsAll = queryDatabaseRows(dbNote, [dbNote, r1, r2]);
  assert.deepEqual(rowsAll.map((r) => r.note.id), ["r2", "r1"]);
  assert.equal(rowsAll[0].values.gain, 0.15);
  const rowsDone = queryDatabaseRows(dbNote, [dbNote, r1, r2], {
    filter: { op: "eq", propertyId: "status", value: "已完成" },
  });
  assert.deepEqual(rowsDone.map((r) => r.note.id), ["r1"]);

  // 3. Soft-delete trash & restore
  const afterTrash = softDeleteKnowledgeNote([dbNote, r1, r2], "r2", 999);
  assert.equal(getActiveNotes(afterTrash).length, 2);
  assert.equal(getTrashedNotes(afterTrash).length, 1);
  assert.equal(queryDatabaseRows(dbNote, afterTrash).length, 1, "trashed rows must be hidden from database queries");
  const afterRestore = restoreKnowledgeNote(afterTrash, "r2");
  assert.equal(getTrashedNotes(afterRestore).length, 0);
  assert.equal(emptyNotesTrash(afterTrash).length, 2);

  // 4. CJK tokenization & ranked search across props + blocks
  const toks = tokenizeSearchQuery("量化加速 实战");
  assert.ok(toks.length >= 2);
  const hits = searchNotesRanked(
    [
      {
        id: "n_zh",
        title: "Qwen4 量化加速",
        folderId: null,
        tags: ["gpu"],
        props: { gpu: "A6000-48G" },
        blocks: [{ id: "b1", type: "paragraph", content: [{ type: "text", text: "实战吞吐提升 2.3x" }] }],
        updatedAt: Date.now(),
      },
    ],
    "量化 实战",
  );
  assert.equal(hits.length, 1);
  assert.equal(hits[0].matchedBlockId, "b1");
});

test("chat pane layout normalizes stored percentages and resolves resizable columns", () => {
  assert.deepEqual(normalizeChatPaneLayout(0, 0), DEFAULT_CHAT_PANE_LAYOUT);
  assert.deepEqual(normalizeChatPaneLayout(undefined, undefined), DEFAULT_CHAT_PANE_LAYOUT);
  assert.deepEqual(normalizeChatPaneLayout(0.5, 0.3), { main: 0.5, map: 0.3 });
  assert.deepEqual(normalizeChatPaneLayout(0.01, 0.99), { main: 0.1, map: 0.7 });

  const full = resolveChatPaneWidths({ main: 0.45, map: 0.3 }, 1200, false, false);
  assert.equal(full.mainPx, 1200);
  assert.equal(full.mapPx, 0);
  assert.equal(full.handlesPx, 0);

  const two = resolveChatPaneWidths({ main: 0.5, map: 0.3 }, 1000, true, false);
  assert.equal(two.handlesPx, CHAT_PANE_LIMITS.dividerPx);
  assert.equal(two.mainPx + two.mapPx + two.handlesPx, 1000);
  assert.equal(two.mainPx, 500);
  assert.equal(two.mapPx, 495);

  const three = resolveChatPaneWidths({ main: 0.4, map: 0.3 }, 1200, true, true);
  assert.equal(three.handlesPx, CHAT_PANE_LIMITS.dividerPx * 2);
  assert.equal(three.mainPx, 480);
  assert.equal(three.mapPx, 360);
  assert.equal(three.mainPx + three.mapPx + three.sidePx + three.handlesPx, 1200);

  const narrow = resolveChatPaneWidths({ main: 0.5, map: 0.4 }, 600, true, true);
  assert.equal(narrow.mainPx + narrow.mapPx + narrow.sidePx + narrow.handlesPx, 600);
  assert.ok(narrow.sidePx >= 0);
});

test("chat assistant saved outputs parse, dedupe the newest reply, and cap the list", () => {
  assert.deepEqual(parseChatAssistantOutputs(""), []);
  assert.deepEqual(parseChatAssistantOutputs("not json"), []);
  assert.deepEqual(
    parseChatAssistantOutputs('[{"id":"a","text":" 结论一 ","createdAt":1},{"id":"b","text":"","createdAt":2}]'),
    [{ id: "a", text: "结论一", createdAt: 1 }],
  );
  assert.deepEqual(parseChatAssistantOutputs('[{"text":"x"}]'), [{ id: "out-0", text: "x", createdAt: 0 }]);

  const first = appendChatAssistantOutput("", "结论 A", 1000);
  assert.deepEqual(parseChatAssistantOutputs(first), [{ id: parseChatAssistantOutputs(first)[0].id, text: "结论 A", createdAt: 1000 }]);
  const same = appendChatAssistantOutput(first, "结论 A", 2000);
  assert.equal(same, first);
  const second = appendChatAssistantOutput(first, "结论 B", 3000);
  assert.deepEqual(parseChatAssistantOutputs(second).map((item) => item.text), ["结论 B", "结论 A"]);

  const many = Array.from({ length: CHAT_ASSISTANT_OUTPUT_LIMIT + 3 }, (_, i) => ({
    id: `i${i}`,
    text: `t${i}`,
    createdAt: i,
  }));
  assert.equal(parseChatAssistantOutputs(serializeChatAssistantOutputs(many)).length, CHAT_ASSISTANT_OUTPUT_LIMIT);
});

test("an incoming snapshot preserves local note creation and a new task list", () => {
  const paragraph = (id, content) => ({ id, type: "paragraph", content });
  const first = paragraph("first", "Before");
  const second = paragraph("second", "Original");
  const { created: baseline } = createKnowledgeNote([], {
    id: "existing", title: "Original title", blocks: [first, second],
  });
  const taskList = {
    id: "new-task-list", type: "widget",
    props: { componentId: "bug-ledger", propsJson: "{}" },
  };
  const { created: newNote } = createKnowledgeNote([], { id: "new", title: "New draft" });
  const local = { ...baseline, blocks: [first, taskList, second] };
  const remoteSecond = paragraph("second", "Remote edit");
  const remote = { ...baseline, title: "Remote title", blocks: [first, remoteSecond] };
  const merged = rebasePendingNotes([baseline], [newNote, local], [remote]);
  assert.equal(merged[0], newNote);
  assert.equal(merged[1].title, "Remote title");
  assert.deepEqual(merged[1].blocks, [first, taskList, remoteSecond]);
  const deleted = [newNote];
  assert.equal(rebasePendingNotes([baseline, newNote], [local, newNote], deleted), deleted);
});

test("incoming edits preserve pending text inside the same toggle or nested child", () => {
  const text = (value) => [{ type: "text", text: value, styles: {} }];
  const toggle = (heading, child) => ({
    id: "toggle",
    type: "toggleListItem",
    content: text(heading),
    children: [
      { id: "child", type: "paragraph", content: text(child) },
      { id: "attachment", type: "image", props: { url: "/photo.png" } },
    ],
  });
  const { created: base } = createKnowledgeNote([], {
    id: "note", title: "Original", blocks: [toggle("Heading", "Child")],
  });
  const local = { ...base, blocks: [toggle("Heading local", "My child")] };
  const incoming = { ...base, title: "Remote", blocks: [toggle("Remote Heading", "Their child")] };
  const [merged] = rebasePendingNotes([base], [local], [incoming]);
  assert.equal(merged.title, incoming.title);
  assert.equal(merged.blocks[0].content[0].text, "Remote Heading local");
  assert.equal(merged.blocks[0].children[0].content[0].text, "My child");
  assert.deepEqual(merged.blocks[0].children[1], local.blocks[0].children[1]);
  assert.ok(merged.updatedAt > incoming.updatedAt);
});

test("a refresh cannot delete a paragraph being edited, and remote moves keep unique IDs", () => {
  const para = (id, content) => ({ id, type: "paragraph", content });
  const parent = (children) => ({ id: "parent", type: "toggleListItem", content: "Section", children });
  const untouched = para("untouched", "Remove this");
  const moved = para("moved", "Move this elsewhere");
  const { created: base } = createKnowledgeNote([], {
    id: "note", title: "Note", blocks: [parent([para("draft", "Text"), moved]), untouched],
  });
  const draft = { ...base, blocks: [parent([para("draft", "Text being typed"), moved]), untouched] };
  const disk = { ...base, blocks: [moved] };
  const [result] = rebasePendingNotes([base], [draft], [disk]);
  assert.deepEqual(result.blocks, [parent([para("draft", "Text being typed")]), moved]);
});
