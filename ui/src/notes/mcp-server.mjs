#!/usr/bin/env node
/**
 * OpenResearch Notes Component Repository MCP Server (stdio JSON-RPC 2.0, zero external deps).
 *
 * Lets any MCP-capable AI agent (Codex, Claude Code, OpenCode, Cursor, Antigravity)
 * create/update/delete sandboxed interactive Note Components and insert live instances
 * straight into OpenResearch Notes — with instant SSE hot-reload into open browser tabs.
 */
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import {
  buildPresetDatabaseConfig,
  NOTE_DATABASE_PRESETS,
  evaluateRowValues,
  queryDatabaseRows,
} from "./notesDatabase.ts";
import { searchNotesRanked } from "./notesSearch.ts";

const COMPONENT_ID_RE = /^[a-z0-9][a-z0-9_-]{1,48}$/;
const STATE_DIR =
  process.env.ORX_NOTES_STATE_DIR || join(homedir(), ".local", "share", "openresearch");
const STATE_FILE = join(STATE_DIR, "notion-notes-dev.json");
const ASSETS_DIR = join(STATE_DIR, "notes-assets");
const HISTORY_DIR = join(STATE_DIR, "notes-history");
const COMPONENTS_DIR =
  process.env.ORX_NOTES_COMPONENTS_DIR || join(STATE_DIR, "notes-components");
const SAFE_NOTE_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;

function isValidComponentId(id) {
  return typeof id === "string" && COMPONENT_ID_RE.test(id);
}

// The complete history of every note (see noteHistoryLog.mjs): what a write by this server leaves
// behind is one more save in it, named after the tool. Nothing here may fail the write itself.
const historyLogs = new Map(); // note id → its log, once opened
const historyTools = new Map(); // note id → the tool about to change it
let historyModule = null;
let historyQueue = Promise.resolve();
function historyLog(noteId) {
  historyModule ??= import("./noteHistoryLog.mjs").catch(() => null); // not installed: no history, the write goes through
  let opening = historyLogs.get(noteId);
  if (!opening) {
    mkdirSync(HISTORY_DIR, { recursive: true });
    opening = historyModule
      .then((m) => m && m.openNoteHistoryLog(join(HISTORY_DIR, `${noteId}.sqlite`)))
      .catch(() => {
        historyLogs.delete(noteId); // try again on the next write
        return null;
      });
    historyLogs.set(noteId, opening);
  }
  return opening;
}
/** Records the notes as they are now, one write at a time across processes; a note that is already
 *  recorded as it is gets no save. A write by a tool is named after the tool. */
function recordHistory(notes, source = "mcp") {
  historyQueue = historyQueue.then(async () => {
    for (const note of notes) {
      const noteId = String(note?.id ?? "");
      if (!SAFE_NOTE_ID_RE.test(noteId)) continue;
      const log = await historyLog(noteId);
      const tool = source === "mcp" ? historyTools.get(noteId) : undefined;
      await log?.record(note, tool ? { source, label: tool } : { source });
    }
  });
  return historyQueue;
}

function writeAtomic(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, content, "utf8");
  renameSync(tmp, filePath);
  if (filePath === STATE_FILE) {
    // What this write leaves behind goes into each changed note's complete history.
    let notes = null;
    try {
      notes = JSON.parse(content)?.notes;
    } catch {
      notes = null;
    }
    if (Array.isArray(notes)) {
      void recordHistory(notes)
        .then(() => historyTools.clear())
        .catch(() => {});
    }
  }
}

function readNotesState() {
  if (!statSync(STATE_FILE, { throwIfNoEntry: false })?.isFile()) {
    return { folders: [], notes: [] };
  }
  try {
    const parsed = JSON.parse(readFileSync(STATE_FILE, "utf8"));
    return {
      folders: Array.isArray(parsed?.folders) ? parsed.folders : [],
      notes: Array.isArray(parsed?.notes) ? parsed.notes : [],
    };
  } catch {
    return { folders: [], notes: [] };
  }
}

function stripTransientForHash(value) {
  if (Array.isArray(value)) return value.map(stripTransientForHash);
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (k === "heightPx" || k === "widthPx" || k === "collapsed" || k === "sideMapOpen") continue;
      out[k] = stripTransientForHash(v);
    }
    return out;
  }
  return value;
}

function hashNoteContent(title, blocks) {
  const payload = `${title}\0${JSON.stringify(stripTransientForHash(blocks))}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < payload.length; i += 1) {
    h ^= payload.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${(h >>> 0).toString(16).padStart(8, "0")}_${payload.length}`;
}

function countNoteBlocksAndChars(blocks) {
  let count = 0;
  const parts = [];
  const walk = (list) => {
    for (const b of list || []) {
      if (!b || typeof b !== "object") continue;
      count += 1;
      const t = mcpInlineText(b.content).trim();
      if (t) parts.push(t);
      if (Array.isArray(b.children) && b.children.length > 0) walk(b.children);
    }
  };
  walk(blocks);
  return { blocks: count, chars: parts.join("").replace(/\s+/g, "").length };
}

/**
 * Automatically back up a note's exact pre-MCP state into `notes-history/<noteId>.json`
 * BEFORE any MCP tool mutates `notion-notes-dev.json`, so concurrent user edits can NEVER be lost.
 */
function backupNoteBeforeMcpWrite(note, toolName) {
  try {
    const noteId = String(note?.id ?? "");
    if (!SAFE_NOTE_ID_RE.test(noteId)) return;
    historyTools.set(noteId, toolName);
    // The page as it is right before the tool changes it belongs in the complete history even when
    // no dev server is running to see the write; when it is already recorded this does nothing.
    void recordHistory([note], "external").catch(() => {});
    const blocks = Array.isArray(note?.blocks) ? note.blocks : [];
    if (blocks.length === 0) return;
    const title = typeof note?.title === "string" ? note.title : "";
    const contentHash = hashNoteContent(title, blocks);
    mkdirSync(HISTORY_DIR, { recursive: true });
    const fp = join(HISTORY_DIR, `${noteId}.json`);
    let existing = [];
    if (statSync(fp, { throwIfNoEntry: false })?.isFile()) {
      try {
        const parsed = JSON.parse(readFileSync(fp, "utf8"));
        if (Array.isArray(parsed)) existing = parsed;
      } catch {
        existing = [];
      }
    }
    if (existing[0]?.contentHash === contentHash) return;
    const stats = countNoteBlocksAndChars(blocks);
    const ts = Date.now();
    const snap = {
      id: `ver_${ts.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      noteId,
      ts,
      source: toolName === "replaceBlocks" ? "restore-backup" : "mcp",
      label: `MCP 修改前自动备份 (${toolName})`,
      title,
      blocks: JSON.parse(JSON.stringify(blocks)),
      chars: stats.chars,
      blockCount: stats.blocks,
      contentHash,
    };
    writeAtomic(fp, JSON.stringify([snap, ...existing].slice(0, 80), null, 2));
  } catch {
    // Never fail MCP write on backup error
  }
}

function listDiskComponents() {
  mkdirSync(COMPONENTS_DIR, { recursive: true });
  const out = [];
  for (const entry of readdirSync(COMPONENTS_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory() || !isValidComponentId(entry.name)) continue;
    const mPath = join(COMPONENTS_DIR, entry.name, "manifest.json");
    const cPath = join(COMPONENTS_DIR, entry.name, "widget.html");
    if (!statSync(mPath, { throwIfNoEntry: false })?.isFile()) continue;
    try {
      const manifest = JSON.parse(readFileSync(mPath, "utf8"));
      const code = statSync(cPath, { throwIfNoEntry: false })?.isFile()
        ? readFileSync(cPath, "utf8")
        : "";
      out.push({ manifest: { ...manifest, id: entry.name }, code });
    } catch {
      // Skip malformed entry
    }
  }
  out.sort((a, b) => (b.manifest.updatedAt ?? 0) - (a.manifest.updatedAt ?? 0));
  return out;
}

function getDiskComponent(id) {
  if (!isValidComponentId(id)) return null;
  const dir = join(COMPONENTS_DIR, id);
  const mPath = join(dir, "manifest.json");
  const cPath = join(dir, "widget.html");
  if (!statSync(mPath, { throwIfNoEntry: false })?.isFile()) return null;
  const manifest = JSON.parse(readFileSync(mPath, "utf8"));
  const code = statSync(cPath, { throwIfNoEntry: false })?.isFile()
    ? readFileSync(cPath, "utf8")
    : "";
  return { manifest: { ...manifest, id }, code };
}

const WIDGET_API_GUIDE = `# OpenResearch Notes Widget Authoring Guide

Every Note Component lives in \`${COMPONENTS_DIR}/<id>/\` with \`manifest.json\` + \`widget.html\`.
Widgets render inside a frameless, auto-resizing sandboxed iframe (\`sandbox="allow-scripts allow-modals"\`).

## Available CSS Theme Variables (auto-synced on Light/Dark theme switch)
- \`var(--bg)\`: page background
- \`var(--surface)\`: subtle card surface
- \`var(--panel)\`: hover / active surface
- \`var(--text)\`: primary text
- \`var(--subtext)\`: secondary text
- \`var(--muted)\`: subtle hints / captions
- \`var(--border)\`: hairline borders
- \`var(--accent)\`: primary accent color

## Runtime JS API (\`window.orxWidget\`)
- \`window.orxWidget.props\`: current instance props object (merged with \`defaultProps\`)
- \`window.orxWidget.theme\`: \`"dark"\` or \`"light"\`
- \`window.orxWidget.editable\`: boolean indicating if the note is unlocked
- \`window.orxWidget.onProps(fn)\`: subscribe to live prop updates
- \`window.orxWidget.onTheme(fn)\`: subscribe to theme switches
- \`window.orxWidget.setProps(patch)\`: persist a shallow prop update into the note block JSON
- \`window.orxWidget.toast(message, "info"|"success"|"error")\`: show a toast in OpenResearch

## Design Best Practices
1. Keep components self-contained (inline \`<style>\`, HTML, and \`<script>\` — zero external CDN calls).
2. Auto-height is automatic via \`ResizeObserver\`; avoid \`height: 100vh\` or fixed inner scrollbars.
3. Always style with CSS variables so both Dark and Light mode look crisp and native.
4. Keep top-right corner uncluttered (~110px) because hovering shows the floating action pill.
`;

/** Built-in native cards the warehouse exposes as `orx-notes://components/native/<id>` links. */
const NATIVE_COMPONENT_LINKS = {
  "chat-embed": {
    name: "嵌入对话 · 思维导图",
    blockType: "chatEmbed",
    sourceFile: "ui/src/notes/NotesChatEmbed.tsx",
    slashCommand: "chat",
  },
  "paper-card": {
    name: "文献阅读与精读卡",
    blockType: "paperCard",
    sourceFile: "ui/src/notes/NotesPaperCard.tsx",
    slashCommand: "paper",
  },
  "web-clip": {
    name: "网页 · 小红书 · 传输助手卡",
    blockType: "webClip",
    sourceFile: "ui/src/notes/NotesWebClip.tsx",
    slashCommand: "clip",
  },
  "math-block": {
    name: "LaTeX 块级公式",
    blockType: "math",
    sourceFile: "ui/src/notes/notesBlocks.tsx",
    slashCommand: "math",
  },
  "media-asset": {
    name: "图片 / 视频科研素材",
    blockType: "mediaAsset",
    sourceFile: "ui/src/notes/NotesMediaAsset.tsx",
    slashCommand: "media",
  },
};

function bumpPatchVersion(ver) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(ver || ""));
  if (!m) return "1.0.1";
  return `${m[1]}.${m[2]}.${Number(m[3]) + 1}`;
}

const TOOLS = [
  {
    name: "list_components",
    description:
      "List all installed components in the OpenResearch Notes Component Repository (manifests, slash commands, descriptions).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "get_component",
    description: "Get the full manifest and widget.html source code of a note component by id.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", description: "Component id (lowercase letters, digits, - or _)" } },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "create_or_update_component",
    description:
      "Create or update a reusable interactive HTML/CSS/JS note component in the local repository. Changes hot-reload live into open Notes tabs and the `/` slash menu.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Slug id matching /^[a-z0-9][a-z0-9_-]{1,48}$/" },
        name: { type: "string", description: "Display name in UI and slash menu" },
        icon: { type: "string", description: "Short emoji icon (e.g. 📊, 🧪, 🧭)" },
        description: { type: "string", description: "One-line description of what this component does" },
        slashCommand: { type: "string", description: "Optional short slash command without leading /" },
        defaultHeight: { type: "number", description: "Initial height hint in px (auto-resizes dynamically)" },
        defaultProps: { type: "object", description: "Default JSON props object for new instances" },
        propsSchema: { type: "object", description: "Optional schema metadata for props" },
        code: {
          type: "string",
          description:
            "Self-contained HTML/CSS/JS fragment using CSS vars (--bg/--surface/--text/--border/--accent) and window.orxWidget",
        },
      },
      required: ["id", "name", "description", "code"],
      additionalProperties: false,
    },
  },
  {
    name: "delete_component",
    description: "Delete a component from the local Notes Component Repository by id.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", description: "Component id to delete" } },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "list_notes",
    description: "List all notes in OpenResearch Notes (id, title, tags, blockCount, updatedAt).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "insert_component_into_note",
    description:
      "Insert a live instance of a registered component into a target note (defaults to the most recently updated note) and trigger live hot-reload.",
    inputSchema: {
      type: "object",
      properties: {
        noteId: {
          type: "string",
          description: "Optional target note id. Omit to insert into the most recently updated note.",
        },
        componentId: { type: "string", description: "Registered component id to insert" },
        props: {
          type: "object",
          description: "Optional instance props merged over the component defaultProps",
        },
      },
      required: ["componentId"],
      additionalProperties: false,
    },
  },
    {
      name: "append_note_markdown",
      description:
        "Append a plain paragraph or callout block into a target note (defaults to the most recently updated note).",
      inputSchema: {
        type: "object",
        properties: {
          noteId: { type: "string", description: "Optional target note id" },
          text: { type: "string", description: "Text content to append" },
          callout: {
            type: "boolean",
            description: "If true, insert as a highlighted callout block instead of a plain paragraph",
          },
          icon: { type: "string", description: "Optional emoji icon when callout=true" },
        },
        required: ["text"],
        additionalProperties: false,
      },
    },
    {
      name: "get_note",
      description:
        "Inspect a note or a single block subtree (via blockId or orx-note://<noteId>#<blockId> ref) in token-saving compact/pruned format with absolute asset paths.",
      inputSchema: {
        type: "object",
        properties: {
          noteId: { type: "string", description: "Optional note id or orx-note://<noteId>#<blockId> ref (defaults to most recently updated note)" },
          blockId: { type: "string", description: "Optional target block id to fetch only that block subtree" },
          format: {
            type: "string",
            enum: ["compact", "pruned", "raw"],
            description: "Output format: 'compact' (indented outline + assets, ~90% fewer tokens), 'pruned' (default-stripped JSON), or 'raw' (full JSON)",
          },
        },
        additionalProperties: false,
      },
    },
    {
      name: "update_note",
      description:
        "Update a note's title, tags, or blocks (prefer appendBlocks or upsertBlocks to preserve concurrent user edits; avoid replaceBlocks unless explicitly requested, and always inspect get_note immediately before writing).",
      inputSchema: {
        type: "object",
        properties: {
          noteId: { type: "string", description: "Target note id (defaults to most recently updated note)" },
          title: { type: "string", description: "Optional updated note title" },
          tags: { type: "array", items: { type: "string" }, description: "Optional updated tag list" },
          replaceBlocks: {
            type: "array",
            items: { type: "object" },
            description: "Full replacement BlockNote blocks array (WARNING: overwrites all blocks; pre-MCP backup is saved automatically, but prefer upsertBlocks or appendBlocks)",
          },
          upsertBlocks: {
            type: "array",
            items: { type: "object" },
            description: "Non-destructively update matching block ids in-place (anywhere in tree) and append new block ids at the end, preserving all other user blocks",
          },
          appendBlocks: {
            type: "array",
            items: { type: "object" },
            description: "Optional BlockNote blocks appended to the end of the note",
          },
        },
        additionalProperties: false,
      },
    },
    {
      name: "update_widget_in_note",
      description:
        "Iteratively update an EXISTING widget block instance in a note in-place (merge propsPatch, replaceProps, or switch componentId) with instant SSE hot-reload.",
      inputSchema: {
        type: "object",
        properties: {
          noteId: { type: "string", description: "Optional note id (defaults to most recently updated note)" },
          blockId: { type: "string", description: "Target widget block id (from get_note)" },
          componentId: { type: "string", description: "Optional new componentId to bind" },
          propsPatch: { type: "object", description: "Shallow object merged into existing widget props" },
          expectedPropsJson: { type: "string", description: "Optional current propsJson for a conditional update" },
          replaceProps: { type: "object", description: "Full replacement props object (if provided)" },
          caption: { type: "string", description: "Optional centered LaTeX figure caption for the widget" },
        },
        required: ["blockId"],
        additionalProperties: false,
      },
    },
    {
      name: "rollback_component",
      description:
        "Roll back a component's widget.html to its previous saved iteration snapshot (automatic version history) and trigger live SSE hot-reload.",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string", description: "Component id to roll back one step" },
        },
        required: ["id"],
        additionalProperties: false,
      },
    },
    {
      name: "clip_url_to_note",
      description:
        "Clip a Xiaohongshu share snippet, WeChat article, GitHub repo, or web URL as a collapsible preview+note+Ask-Agent card (`webClip`) into a note (defaults to `📥 收集箱` or specified noteId).",
      inputSchema: {
        type: "object",
        properties: {
          input: { type: "string", description: "Raw share text (e.g. Xiaohongshu口令) or http(s) URL" },
          title: { type: "string", description: "Optional override title" },
          summary: { type: "string", description: "Optional pre-extracted summary or markdown" },
          userNote: { type: "string", description: "Optional personal note to attach inside the card" },
          noteId: { type: "string", description: "Optional target noteId (omit to save into `📥 收集箱`)" },
        },
        required: ["input"],
        additionalProperties: false,
      },
    },
    {
      name: "notes_backlinks",
      description:
        "Inspect incoming backlinks, unlinked plain-text mentions, outgoing links, and unresolved links for a note (by noteId or title).",
      inputSchema: {
        type: "object",
        properties: {
          noteId: { type: "string", description: "Optional target note id" },
          title: { type: "string", description: "Optional target note title when noteId is omitted" },
        },
        additionalProperties: false,
      },
    },
    {
      name: "notes_graph_health",
      description:
        "Audit the whole notes knowledge graph: unresolved links, orphan notes (zero in/out links), deadend notes (zero outgoing links), and link counts.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
    },
    {
      name: "notes_tasks",
      description:
        "List checklist TODO items across all notes (or a single note), optionally filtered to unchecked items only.",
      inputSchema: {
        type: "object",
        properties: {
          noteId: { type: "string", description: "Optional note id filter" },
          onlyOpen: { type: "boolean", description: "If true, return only unchecked tasks" },
        },
        additionalProperties: false,
      },
    },
    {
      name: "notes_create",
      description:
        "Create a new note in OpenResearch Notes with title, optional folderId/parentId/tags/starter text, triggering instant SSE hot-reload.",
      inputSchema: {
        type: "object",
        properties: {
          title: { type: "string", description: "Note title" },
          folderId: { type: "string", description: "Optional folder id" },
          parentId: { type: "string", description: "Optional parent note id for sub-pages" },
          tags: { type: "array", items: { type: "string" }, description: "Optional tags" },
          text: { type: "string", description: "Optional initial paragraph text (supports [[Note]] links)" },
        },
        required: ["title"],
        additionalProperties: false,
      },
    },
    {
      name: "notes_append_under_heading",
      description:
        "Non-destructively append (or prepend) a block directly inside a matching heading or toggle section in a note (with automatic pre-write backup).",
      inputSchema: {
        type: "object",
        properties: {
          noteId: { type: "string", description: "Optional target note id (defaults to most recently updated note)" },
          heading: { type: "string", description: "Heading or toggle title substring to locate" },
          text: { type: "string", description: "Text content to insert" },
          bullet: { type: "boolean", description: "Insert as a bulletListItem instead of paragraph" },
          prepend: { type: "boolean", description: "If true, insert as first child instead of last child" },
        },
        required: ["heading", "text"],
        additionalProperties: false,
      },
    },
    {
      name: "notes_rename_or_move",
      description:
        "Rename a note or move it across folders/parent pages while keeping all noteLink references intact (with automatic pre-write backup).",
      inputSchema: {
        type: "object",
        properties: {
          noteId: { type: "string", description: "Target note id" },
          title: { type: "string", description: "Optional new title" },
          folderId: { type: ["string", "null"], description: "Optional target folder id (null for root)" },
          parentId: { type: ["string", "null"], description: "Optional parent note id (null for top-level)" },
        },
        required: ["noteId"],
        additionalProperties: false,
      },
    },
    {
      name: "notes_history",
      description:
        "List version history snapshots for a note and optionally compute a concise line diff between a saved snapshot and the live note.",
      inputSchema: {
        type: "object",
        properties: {
          noteId: { type: "string", description: "Optional target note id" },
          limit: { type: "number", description: "Max snapshots to return (default 10)" },
          diffWithVersionId: { type: "string", description: "Optional snapshot id to diff against live note" },
        },
        additionalProperties: false,
      },
    },
    {
      name: "notes_outline",
      description:
        "Token-minimal section outline (Wolai get_page_outline style): returns only headings & top-level toggles with blockId, childCount, and 1-line preview (~100 tokens even for huge notes).",
      inputSchema: {
        type: "object",
        properties: {
          noteId: { type: "string", description: "Target note id (defaults to most recently updated note)" },
          maxDepth: { type: "number", description: "Optional max nesting depth (default 3)" },
        },
        additionalProperties: false,
      },
    },
    {
      name: "notes_patch_block",
      description:
        "Surgically patch a single block in-place (Wolai patch_block_content style): replace substring without destroying inline styles/noteLinks, and/or toggle checklist checked state (pre-write backup saved automatically).",
      inputSchema: {
        type: "object",
        properties: {
          noteId: { type: "string", description: "Target note id or orx-note://<noteId>#<blockId> ref" },
          blockId: { type: "string", description: "Target block id (optional if encoded in noteId ref)" },
          oldText: { type: "string", description: "Substring to replace inside text spans (preserves bold/links)" },
          newText: { type: "string", description: "Replacement text for oldText" },
          replaceAll: { type: "boolean", description: "Replace all occurrences of oldText in the block (default false)" },
          checked: { type: "boolean", description: "Optional checked toggle for checkListItem blocks" },
        },
        additionalProperties: false,
      },
    },
    {
      name: "notes_move_section",
      description:
        "Move a block (and its nested children) before, after, or inside another block in the same note (with descendant cycle guard and pre-write backup).",
      inputSchema: {
        type: "object",
        properties: {
          noteId: { type: "string", description: "Target note id or orx-note://<noteId>#<blockId> ref" },
          blockId: { type: "string", description: "Source block id to move (optional if encoded in noteId ref)" },
          targetBlockId: { type: "string", description: "Destination anchor block id" },
          placement: {
            type: "string",
            enum: ["before", "after", "inside"],
            description: "Placement relative to targetBlockId (default 'after')",
          },
        },
        required: ["targetBlockId"],
        additionalProperties: false,
      },
    },
    {
      name: "notes_search",
      description:
        "CJK-aware ranked search across note titles, tags, database properties, and blocks with recency boost (returns matchedBlockId for direct jump).",
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string", description: "Search keywords (supports Chinese segmentation & multi-term queries)" },
          limit: { type: "number", description: "Max hits (default 20)" },
          tag: { type: "string", description: "Optional tag filter" },
          includeDeleted: { type: "boolean", description: "Include soft-deleted trashed notes (default false)" },
        },
        required: ["query"],
        additionalProperties: false,
      },
    },
    {
      name: "notes_create_database",
      description:
        "Create a new Row-as-Page database note (experiments / papers / bugs / debug presets).",
      inputSchema: {
        type: "object",
        properties: {
          title: { type: "string", description: "Database title" },
          preset: {
            type: "string",
            enum: Object.keys(NOTE_DATABASE_PRESETS),
            description: "Schema preset (default 'experiments')",
          },
          folderId: { type: "string", description: "Optional folder id" },
        },
        required: ["title"],
        additionalProperties: false,
      },
    },
    {
      name: "notes_query_database",
      description:
        "Query a database note with structured filter/sort/search and zero-eval formula evaluation. Returns ONLY {noteId, title, props} without block body tokens.",
      inputSchema: {
        type: "object",
        properties: {
          databaseId: { type: "string", description: "Target database note id" },
          viewId: { type: "string", description: "Optional view id" },
          filter: { type: "object", description: "Optional structured FilterExpr AST" },
          sorts: { type: "array", items: { type: "object" }, description: "Optional [{propertyId, direction}] sorts" },
          searchQuery: { type: "string", description: "Optional substring filter across row properties" },
          limit: { type: "number", description: "Max rows to return" },
        },
        required: ["databaseId"],
        additionalProperties: false,
      },
    },
    {
      name: "notes_create_row",
      description:
        "Create a new Row-as-Page note inside a database with structured property values.",
      inputSchema: {
        type: "object",
        properties: {
          databaseId: { type: "string", description: "Parent database note id" },
          title: { type: "string", description: "Row title (becomes the note title)" },
          props: { type: "object", description: "Property values keyed by propertyId" },
          text: { type: "string", description: "Optional initial body paragraph for the row page" },
        },
        required: ["databaseId", "title"],
        additionalProperties: false,
      },
    },
    {
      name: "notes_update_property",
      description:
        "Surgically update one or more structured database properties on a row note without touching its block tree (pre-write backup saved automatically).",
      inputSchema: {
        type: "object",
        properties: {
          noteId: { type: "string", description: "Target row note id" },
          propertyId: { type: "string", description: "Single property id to update (alternative to props object)" },
          value: { description: "Value for propertyId" },
          props: { type: "object", description: "Multiple property updates merged into note.props" },
        },
        required: ["noteId"],
        additionalProperties: false,
      },
    },
];

const CORE_NATIVE_MANIFESTS = [
  {
    id: "chat-embed",
    blockType: "chatEmbed",
    name: "嵌入对话 · 思维导图",
    icon: "💬",
    slashCommand: "chat",
    version: "builtin",
    author: "core",
    description:
      "内置默认组件：将 OpenResearch 对话活页嵌入笔记，支持 2D 思维导图多级分叉、划线批注提问、悬浮助手与结论摘录",
    defaultProps: {
      sessionId: "",
      projectId: "",
      title: "",
      customTitle: "",
      collapsed: false,
      sideMapOpen: false,
      widthPx: 0,
      heightPx: 420,
      heightMode: "normal",
    },
  },
  {
    id: "paper-reader",
    blockType: "paperCard",
    name: "文献阅读与精读卡",
    icon: "📚",
    slashCommand: "paper",
    version: "builtin",
    author: "core",
    description:
      "内置默认组件：绑定 arXiv / alphaXiv 论文，集成官方 AI 精读注释、个人 Markdown/KaTeX 批注沉淀与本地 OpenResearch 追问",
    defaultProps: {
      paperId: "",
      title: "",
      authors: "",
      url: "",
      collapsed: false,
      activeTab: "ai",
      userNote: "",
      aiOverviewCache: "",
      aiOverviewSource: "",
      chatSessionId: "",
      chatProjectId: "",
    },
  },
];

function findCoreNativeManifest(id) {
  const clean = String(id ?? "").trim();
  if (clean === "chatEmbed") return CORE_NATIVE_MANIFESTS[0];
  if (clean === "paperCard") return CORE_NATIVE_MANIFESTS[1];
  return CORE_NATIVE_MANIFESTS.find((c) => c.id === clean) ?? null;
}

function findTargetNote(notes, noteId, titleHint) {
  if (noteId) {
    return notes.find((n) => n.id === noteId) ?? null;
  }
  if (titleHint && typeof titleHint === "string" && titleHint.trim()) {
    const q = titleHint.trim().toLowerCase();
    const exact = notes.find((n) => String(n.title || "").trim().toLowerCase() === q);
    if (exact) return exact;
    const partial = notes.find((n) => String(n.title || "").trim().toLowerCase().includes(q));
    if (partial) return partial;
  }
  if (notes.length === 0) return null;
  return [...notes].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0];
}

const DEFAULT_BLOCK_PROPS = {
  backgroundColor: "default",
  textColor: "default",
  textAlignment: "left",
  linkUrl: "",
  platform: "",
  summary: "",
  caption: "",
  widthPx: 0,
  heightPx: 0,
};

function parseNoteRef(rawRef) {
  const s = String(rawRef || "").trim();
  if (!s) return { noteId: "", blockId: null };
  const body = s.startsWith("orx-note://") ? s.slice("orx-note://".length) : s;
  const hashIdx = body.indexOf("#");
  if (hashIdx === -1) return { noteId: body.trim(), blockId: null };
  return {
    noteId: body.slice(0, hashIdx).trim(),
    blockId: body.slice(hashIdx + 1).trim() || null,
  };
}

function resolveAssetDiskPath(src) {
  const raw = String(src || "").trim();
  if (raw.startsWith("/__notes/assets/")) {
    return join(ASSETS_DIR, raw.slice("/__notes/assets/".length));
  }
  return raw;
}

function pruneBlockDefaults(block) {
  if (!block || typeof block !== "object") return block;
  const out = {};
  if (block.id) out.id = block.id;
  if (block.type) out.type = block.type;
  if (block.props && typeof block.props === "object") {
    const cleanProps = {};
    for (const [k, v] of Object.entries(block.props)) {
      if (k in DEFAULT_BLOCK_PROPS && v === DEFAULT_BLOCK_PROPS[k]) continue;
      cleanProps[k] = v;
    }
    if (Object.keys(cleanProps).length > 0) out.props = cleanProps;
  }
  if (Array.isArray(block.content)) {
    const cleanContent = block.content.map((item) => {
      if (!item || typeof item !== "object") return item;
      const rec = { ...item };
      if (rec.styles && typeof rec.styles === "object" && !Array.isArray(rec.styles) && Object.keys(rec.styles).length === 0) {
        delete rec.styles;
      }
      return rec;
    });
    if (cleanContent.length > 0) out.content = cleanContent;
  } else if (typeof block.content === "string" && block.content.length > 0) {
    out.content = block.content;
  }
  if (Array.isArray(block.children) && block.children.length > 0) {
    out.children = block.children.map(pruneBlockDefaults);
  }
  return out;
}

function findBlockById(blocks, blockId) {
  for (const b of blocks || []) {
    if (b?.id === blockId) return b;
    if (Array.isArray(b?.children) && b.children.length > 0) {
      const hit = findBlockById(b.children, blockId);
      if (hit) return hit;
    }
  }
  return null;
}

function shortTagForBlock(b) {
  switch (b?.type) {
    case "paragraph":
      return "p";
    case "heading": {
      const lvl = Number(b.props?.level ?? 2) || 2;
      return b.props?.isToggleable ? `th${lvl}` : `h${lvl}`;
    }
    case "toggleListItem":
      return "toggle";
    case "bulletListItem":
      return "li";
    case "numberedListItem":
      return "ol";
    case "checkListItem":
      return b.props?.checked ? "todo:x" : "todo";
    case "quote":
      return "quote";
    case "callout":
      return "callout";
    case "codeBlock":
      return "code";
    case "math":
      return "math";
    case "mediaAsset":
      return b.props?.kind === "video" ? "video" : "img";
    case "paperCard":
      return "paper";
    case "chatEmbed":
      return "chat";
    case "webClip":
      return "clip";
    case "widget":
      return `widget:${b.props?.componentId || "custom"}`;
    default:
      return b?.type || "blk";
  }
}

function formatCompactBlocks(blocks, { includeIds = true, maxChars = 6000 } = {}) {
  const lines = [];
  const assets = [];
  let charCount = 0;
  let omitted = 0;

  const walk = (list, depth) => {
    for (const b of list || []) {
      if (!b || typeof b !== "object") continue;
      const indent = "  ".repeat(depth);
      const tag = shortTagForBlock(b);
      const idPart = includeIds && b.id ? `#${b.id}` : "";
      let body = mcpInlineText(b.content).replace(/\s+/g, " ").trim();
      if (b.type === "mediaAsset" && b.props?.src) {
        const abs = resolveAssetDiskPath(b.props.src);
        assets.push(abs);
        const cap = String(b.props.caption || "").trim();
        body = cap ? `${abs} (${cap})` : abs;
      } else if (!body && b.props) {
        if (b.type === "math") body = String(b.props.latex || "").trim();
        else if (b.type === "paperCard") body = `${b.props.paperId || ""} ${b.props.title || ""}`.trim();
        else if (b.type === "chatEmbed") body = String(b.props.title || b.props.sessionId || "").trim();
        else if (b.type === "webClip") body = `${b.props.title || ""} ${b.props.url || ""}`.trim();
        else if (b.type === "widget") body = String(b.props.caption || b.props.componentId || "").trim();
      }
      const hasKids = Array.isArray(b.children) && b.children.length > 0;
      if (!body && !hasKids) continue;
      const line = body ? `${indent}[${tag}${idPart}] ${body}` : `${indent}[${tag}${idPart}]`;
      if (charCount + line.length + 1 <= maxChars || lines.length === 0) {
        lines.push(line);
        charCount += line.length + 1;
      } else {
        omitted += 1;
        continue;
      }
      if (hasKids) walk(b.children, depth + 1);
    }
  };

  walk(blocks, 0);
  if (omitted > 0) lines.push(`… (+${omitted} more blocks)`);
  return { outline: lines.join("\n"), assets };
}

function insertChildBlock(parent, child, prepend = false) {
  const children = Array.isArray(parent.children) ? parent.children : [];
  const [placeholder] = children;
  if (
    (parent.type === "toggleListItem" || (parent.type === "heading" && parent.props?.isToggleable)) &&
    children.length === 1 &&
    placeholder.type === "paragraph" &&
    placeholder.id &&
    !placeholder.children?.length &&
    (!placeholder.content || (Array.isArray(placeholder.content) && placeholder.content.length === 0)) &&
    child.content[0].text.trim()
  ) {
    return [{ ...placeholder, type: child.type, content: child.content }];
  }
  return prepend ? [child, ...children] : [...children, child];
}

function editSingleBlockInNote({ ref, noteId: rawNoteId, blockId: rawBlockId, text, append, remove, bullet }) {
  const parsed = parseNoteRef(ref || rawNoteId || "");
  const noteId = parsed.noteId || rawNoteId || "";
  const blockId = rawBlockId || parsed.blockId;
  if (!blockId) throw new Error("Missing target blockId (pass orx-note://<noteId>#<blockId>)");
  const state = readNotesState();
  const target = findTargetNote(state.notes, noteId);
  if (!target) throw new Error(noteId ? `Note not found: ${noteId}` : "No notes exist yet.");
  const existing = findBlockById(target.blocks, blockId);
  if (!existing) throw new Error(`Block not found in ${target.id}: ${blockId}`);

  backupNoteBeforeMcpWrite(target, "cli_edit_block");
  const now = Date.now();
  let createdBlockId = null;

  const transform = (list) => {
    const out = [];
    for (const b of list || []) {
      if (b?.id === blockId) {
        if (remove) continue;
        if (typeof append === "string") {
          const child = {
            id: `cli_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
            type: bullet ? "bulletListItem" : "paragraph",
            content: [{ type: "text", text: append, styles: {} }],
            children: [],
          };
          const children = insertChildBlock(b, child);
          createdBlockId = children[children.length - 1].id;
          out.push({ ...b, children });
          continue;
        }
        if (typeof text === "string") {
          out.push({
            ...b,
            content: text ? [{ type: "text", text, styles: {} }] : [],
          });
          continue;
        }
      }
      if (Array.isArray(b?.children) && b.children.length > 0) {
        out.push({ ...b, children: transform(b.children) });
      } else {
        out.push(b);
      }
    }
    return out;
  };

  const nextBlocks = transform(target.blocks);
  const nextNotes = state.notes.map((n) =>
    n.id === target.id ? { ...n, blocks: nextBlocks, updatedAt: now } : n,
  );
  writeAtomic(STATE_FILE, JSON.stringify({ folders: state.folders, notes: nextNotes }, null, 2));
  return {
    ok: true,
    noteId: target.id,
    blockId: createdBlockId || blockId,
    action: remove ? "deleted" : typeof append === "string" ? "appended_child" : "updated_text",
  };
}

function mcpInlineText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((item) => {
      if (!item || typeof item !== "object") return "";
      if (item.type === "noteLink" && item.props) {
        return String(item.props.display || item.props.raw || item.props.noteId || "");
      }
      if (item.type === "inlineMath" && item.props) return String(item.props.latex || "");
      if (typeof item.text === "string") return item.text;
      if (Array.isArray(item.content)) return mcpInlineText(item.content);
      return "";
    })
    .join("");
}

function resolveNoteInList(rawTarget, notes, sourceFolderId = null) {
  const trimmed = String(rawTarget || "").trim();
  if (!trimmed) return null;
  const idCand = trimmed.startsWith("orx-note://") ? trimmed.slice("orx-note://".length).trim() : trimmed;
  const byId = notes.find((n) => n.id === idCand);
  if (byId) return byId;
  const low = trimmed.toLowerCase();
  const exact = notes.filter((n) => String(n.title || "").trim().toLowerCase() === low);
  if (exact.length > 0) {
    exact.sort((a, b) => ((a.folderId ?? null) === sourceFolderId ? 0 : 1) - ((b.folderId ?? null) === sourceFolderId ? 0 : 1));
    return exact[0];
  }
  return null;
}

function buildMcpKnowledgeIndex(notes) {
  const WIKI_RE = /\[\[([^\[\]\n]+)\]\]/g;
  const resolved = {};
  const unresolved = {};
  const backlinks = {};
  const outgoing = {};
  const tasks = [];
  const plainByNote = {};
  const incomingCounts = new Map();

  for (const note of notes) {
    const noteTitle = String(note.title || "未命名笔记").trim();
    const resMap = {};
    const unresMap = {};
    const outList = [];
    const blockTexts = [];

    const collectLinks = (content, blockId, ctx) => {
      if (typeof content === "string") {
        WIKI_RE.lastIndex = 0;
        let m;
        while ((m = WIKI_RE.exec(content)) !== null) {
          const clean = m[1].trim();
          const pathPart = clean.split("|")[0].trim();
          const targetRaw = pathPart.split("#")[0].trim();
          if (!targetRaw) continue;
          recordLink(blockId, "", targetRaw, ctx);
        }
        return;
      }
      if (!Array.isArray(content)) return;
      for (const item of content) {
        if (!item || typeof item !== "object") continue;
        if (item.type === "noteLink" && item.props) {
          recordLink(blockId, String(item.props.noteId || ""), String(item.props.raw || item.props.noteId || ""), ctx);
        } else if (item.type === "link" && typeof item.href === "string" && item.href.startsWith("orx-note://")) {
          const tid = item.href.slice("orx-note://".length).trim();
          recordLink(blockId, tid, mcpInlineText(item.content).replace(/^@+/, "").trim() || tid, ctx);
        } else if (typeof item.text === "string" && item.text.includes("[[")) {
          collectLinks(item.text, blockId, ctx);
        } else if (Array.isArray(item.content)) {
          collectLinks(item.content, blockId, ctx);
        }
      }
    };

    const recordLink = (blockId, explicitId, raw, ctx) => {
      const target =
        (explicitId ? notes.find((n) => n.id === explicitId) : null) ??
        resolveNoteInList(raw, notes, note.folderId ?? null);
      const ref = {
        sourceNoteId: note.id,
        sourceTitle: noteTitle,
        sourceBlockId: blockId,
        targetNoteId: target ? target.id : null,
        raw,
        context: ctx,
      };
      outList.push(ref);
      if (target) {
        resMap[target.id] = (resMap[target.id] ?? 0) + 1;
        if (target.id !== note.id) incomingCounts.set(target.id, (incomingCounts.get(target.id) ?? 0) + 1);
        if (!backlinks[target.id]) backlinks[target.id] = [];
        backlinks[target.id].push(ref);
      } else if (raw) {
        unresMap[raw] = (unresMap[raw] ?? 0) + 1;
      }
    };

    const walk = (list) => {
      for (const b of list || []) {
        if (!b || typeof b !== "object") continue;
        const txt = mcpInlineText(b.content).trim();
        if (txt) blockTexts.push({ blockId: String(b.id || ""), text: txt });
        if (b.type === "checkListItem" && txt) {
          tasks.push({
            noteId: note.id,
            noteTitle,
            blockId: String(b.id || ""),
            text: txt,
            checked: Boolean(b.props?.checked),
          });
        }
        collectLinks(b.content, String(b.id || ""), txt.slice(0, 140));
        if (Array.isArray(b.children) && b.children.length > 0) walk(b.children);
      }
    };
    walk(note.blocks);

    plainByNote[note.id] = blockTexts;
    outgoing[note.id] = outList;
    if (Object.keys(resMap).length > 0) resolved[note.id] = resMap;
    if (Object.keys(unresMap).length > 0) unresolved[note.id] = unresMap;
  }

  const orphans = [];
  const deadends = [];
  for (const n of notes) {
    const outTargets = Object.keys(resolved[n.id] ?? {}).filter((tid) => tid !== n.id);
    const inCount = incomingCounts.get(n.id) ?? 0;
    if (outTargets.length === 0) deadends.push({ id: n.id, title: n.title || "未命名笔记" });
    if (outTargets.length === 0 && inCount === 0) orphans.push({ id: n.id, title: n.title || "未命名笔记" });
  }
  return { resolved, unresolved, backlinks, outgoing, tasks, orphans, deadends, plainByNote };
}

function runTool(name, args = {}) {
  switch (name) {
    case "list_components": {
      const diskList = listDiskComponents().map((c) => c.manifest);
      const list = [...CORE_NATIVE_MANIFESTS, ...diskList];
      return {
        componentsDir: COMPONENTS_DIR,
        count: list.length,
        components: list,
      };
    }
    case "get_component": {
      const core = findCoreNativeManifest(args.id);
      if (core) {
        return { manifest: core, nativeBlock: true };
      }
      const comp = getDiskComponent(args.id);
      if (!comp) throw new Error(`Component not found: ${args.id}`);
      return comp;
    }
    case "create_or_update_component": {
      const id = String(args.id ?? "").trim().toLowerCase();
      if (findCoreNativeManifest(id)) {
        throw new Error(`Reserved core component id: ${id}`);
      }
      if (!isValidComponentId(id)) {
        throw new Error("Invalid component id: must match /^[a-z0-9][a-z0-9_-]{1,48}$/");
      }
      if (!args.name || typeof args.name !== "string") {
        throw new Error("Missing required string: name");
      }
      if (typeof args.code !== "string" || !args.code.trim()) {
        throw new Error("Missing required non-empty string: code");
      }
      const existing = getDiskComponent(id);
      const manifest = {
        id,
        name: args.name.trim(),
        icon: typeof args.icon === "string" && args.icon.trim() ? args.icon.trim() : existing?.manifest.icon || "🧩",
        description: String(args.description ?? existing?.manifest.description ?? "").trim(),
        slashCommand: String(args.slashCommand ?? existing?.manifest.slashCommand ?? id)
          .trim()
          .replace(/^\/+/, ""),
        version: existing ? bumpPatchVersion(existing.manifest.version) : "1.0.0",
        author: "mcp",
        defaultHeight:
          typeof args.defaultHeight === "number" && args.defaultHeight > 0
            ? Math.round(args.defaultHeight)
            : existing?.manifest.defaultHeight || 180,
        ...(args.propsSchema && typeof args.propsSchema === "object" ? { propsSchema: args.propsSchema } : {}),
        defaultProps:
          args.defaultProps && typeof args.defaultProps === "object" && !Array.isArray(args.defaultProps)
            ? args.defaultProps
            : existing?.manifest.defaultProps ?? {},
        updatedAt: Date.now(),
      };
      const dir = join(COMPONENTS_DIR, id);
      mkdirSync(dir, { recursive: true });
      // Archive previous code snapshot so iterative AI edits are always safely reversible
      if (existing && existing.code && existing.code !== args.code) {
        const verDir = join(dir, "versions");
        mkdirSync(verDir, { recursive: true });
        writeAtomic(join(verDir, `${Date.now()}_${existing.manifest.version || "1.0.0"}.html`), existing.code);
        const snaps = readdirSync(verDir).sort();
        while (snaps.length > 10) {
          const oldest = snaps.shift();
          if (oldest) rmSync(join(verDir, oldest), { force: true });
        }
      }
      // Write widget.html first, then manifest.json atomically so watchers always see complete files
      writeAtomic(join(dir, "widget.html"), args.code);
      writeAtomic(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2));
      return {
        ok: true,
        action: existing ? "updated" : "created",
        version: manifest.version,
        path: dir,
        manifest,
      };
    }
    case "delete_component": {
      const id = String(args.id ?? "").trim();
      if (findCoreNativeManifest(id)) {
        throw new Error(`Cannot delete built-in core component: ${id}`);
      }
      if (!isValidComponentId(id)) throw new Error(`Invalid component id: ${id}`);
      const dir = join(COMPONENTS_DIR, id);
      if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
        throw new Error(`Component not found: ${id}`);
      }
      rmSync(dir, { recursive: true, force: true });
      return { ok: true, deletedId: id };
    }
    case "list_notes": {
      const state = readNotesState();
      const filtered = args.includeDeleted ? state.notes : state.notes.filter((n) => !n.deletedAt);
      return {
        stateFile: STATE_FILE,
        count: filtered.length,
        trashedCount: state.notes.filter((n) => Boolean(n.deletedAt)).length,
        notes: filtered.map((n) => ({
          id: n.id,
          title: n.title || "未命名笔记",
          ...(n.kind === "database" ? { kind: "database" } : {}),
          ...(n.databaseId ? { databaseId: n.databaseId } : {}),
          ...(n.deletedAt ? { deletedAt: n.deletedAt } : {}),
          tags: Array.isArray(n.tags) ? n.tags : [],
          blockCount: Array.isArray(n.blocks) ? n.blocks.length : 0,
          updatedAt: n.updatedAt ?? 0,
        })),
      };
    }
    case "insert_component_into_note": {
      const compId = String(args.componentId ?? "").trim();
      const core = findCoreNativeManifest(compId);
      const comp = core ? null : getDiskComponent(compId);
      if (!core && !comp) throw new Error(`Component not found in repository: ${compId}`);
      const state = readNotesState();
      const target = findTargetNote(state.notes, args.noteId);
      if (!target) {
        throw new Error(args.noteId ? `Note not found: ${args.noteId}` : "No notes exist yet.");
      }
      backupNoteBeforeMcpWrite(target, "insert_component_into_note");
      const now = Date.now();
      let block;
      if (core) {
        const mergedNative = { ...core.defaultProps };
        if (args.props && typeof args.props === "object" && !Array.isArray(args.props)) {
          for (const [k, v] of Object.entries(args.props)) {
            if (
              k in mergedNative &&
              (typeof v === "string" || typeof v === "number" || typeof v === "boolean")
            ) {
              mergedNative[k] = v;
            }
          }
        }
        block = {
          id: `${core.blockType}_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
          type: core.blockType,
          props: mergedNative,
        };
      } else {
        const mergedProps = {
          ...(comp.manifest.defaultProps ?? {}),
          ...(args.props && typeof args.props === "object" && !Array.isArray(args.props) ? args.props : {}),
        };
        block = {
          id: `widget_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
          type: "widget",
          props: {
            componentId: compId,
            propsJson: JSON.stringify(mergedProps),
            heightPx: 0,
          },
        };
      }
      const nextNotes = state.notes.map((n) =>
        n.id === target.id
          ? { ...n, blocks: [...(Array.isArray(n.blocks) ? n.blocks : []), block], updatedAt: now }
          : n,
      );
      writeAtomic(STATE_FILE, JSON.stringify({ folders: state.folders, notes: nextNotes }, null, 2));
      return {
        ok: true,
        noteId: target.id,
        noteTitle: target.title || "未命名笔记",
        blockId: block.id,
        componentId: compId,
      };
    }
    case "append_note_markdown": {
      const text = String(args.text ?? "").trim();
      if (!text) throw new Error("Missing non-empty string: text");
      const state = readNotesState();
      const target = findTargetNote(state.notes, args.noteId);
      if (!target) {
        throw new Error(args.noteId ? `Note not found: ${args.noteId}` : "No notes exist yet.");
      }
      backupNoteBeforeMcpWrite(target, "append_note_markdown");
      const now = Date.now();
      const block = args.callout
        ? {
            id: `mcp_callout_${now.toString(36)}`,
            type: "callout",
            props: { tone: "tip", icon: typeof args.icon === "string" && args.icon ? args.icon : "✨" },
            content: [{ type: "text", text, styles: {} }],
          }
        : {
            id: `mcp_p_${now.toString(36)}`,
            type: "paragraph",
            content: [{ type: "text", text, styles: {} }],
          };
      const nextNotes = state.notes.map((n) =>
        n.id === target.id
          ? { ...n, blocks: [...(Array.isArray(n.blocks) ? n.blocks : []), block], updatedAt: now }
          : n,
      );
      writeAtomic(STATE_FILE, JSON.stringify({ folders: state.folders, notes: nextNotes }, null, 2));
      return { ok: true, noteId: target.id, blockId: block.id };
    }
    case "get_note": {
      const parsedRef = parseNoteRef(args.noteId || "");
      const targetNoteId = parsedRef.noteId || undefined;
      const targetBlockId = args.blockId || parsedRef.blockId || null;
      const state = readNotesState();
      const target = findTargetNote(state.notes, targetNoteId);
      if (!target) throw new Error(targetNoteId ? `Note not found: ${targetNoteId}` : "No notes exist yet.");

      const fmt = args.format || (targetBlockId ? "compact" : "pruned");
      if (targetBlockId) {
        const blk = findBlockById(target.blocks, targetBlockId);
        if (!blk) throw new Error(`Block not found in ${target.id}: ${targetBlockId}`);
        if (fmt === "raw") {
          return { id: target.id, title: target.title || "未命名笔记", blockId: targetBlockId, block: blk };
        }
        const compact = formatCompactBlocks([blk], { includeIds: args.includeIds !== false });
        if (fmt === "pruned") {
          return {
            id: target.id,
            title: target.title || "未命名笔记",
            blockId: targetBlockId,
            assets: compact.assets,
            block: pruneBlockDefaults(blk),
          };
        }
        return {
          id: target.id,
          title: target.title || "未命名笔记",
          blockId: targetBlockId,
          outline: compact.outline,
          assets: compact.assets,
        };
      }

      const widgets = [];
      const collectWidgets = (blocks) => {
        for (const b of blocks || []) {
          if (b?.type === "widget") {
            let parsedProps = {};
            try {
              parsedProps = JSON.parse(b.props?.propsJson || "{}");
            } catch {
              // ignore
            }
            widgets.push({
              blockId: b.id,
              componentId: b.props?.componentId || "",
              caption: b.props?.caption || "",
              props: parsedProps,
            });
          }
          if (Array.isArray(b?.children)) collectWidgets(b.children);
        }
      };
      collectWidgets(target.blocks);
      if (fmt === "compact") {
        const compact = formatCompactBlocks(target.blocks || [], { includeIds: args.includeIds !== false });
        return {
          id: target.id,
          title: target.title || "未命名笔记",
          tags: target.tags || [],
          widgets,
          outline: compact.outline,
          assets: compact.assets,
        };
      }
      const outBlocks =
        fmt === "raw"
          ? target.blocks || []
          : (target.blocks || []).map(pruneBlockDefaults);
      return {
        id: target.id,
        title: target.title || "未命名笔记",
        tags: target.tags || [],
        widgets,
        blocks: outBlocks,
      };
    }
    case "update_note": {
      const state = readNotesState();
      const target = findTargetNote(state.notes, args.noteId);
      if (!target) throw new Error(args.noteId ? `Note not found: ${args.noteId}` : "No notes exist yet.");
      backupNoteBeforeMcpWrite(target, Array.isArray(args.replaceBlocks) ? "replaceBlocks" : "update_note");
      const now = Date.now();
      const applyUpsert = (curTree, incoming) => {
        const byId = new Map();
        for (const item of incoming) {
          if (item && typeof item.id === "string") byId.set(item.id, item);
        }
        const matched = new Set();
        const walk = (nodes) =>
          (nodes || []).map((node) => {
            if (node && typeof node.id === "string" && byId.has(node.id)) {
              matched.add(node.id);
              return byId.get(node.id);
            }
            if (Array.isArray(node?.children) && node.children.length > 0) {
              return { ...node, children: walk(node.children) };
            }
            return node;
          });
        const nextTree = walk(curTree);
        const remaining = incoming.filter((item) => !item?.id || !matched.has(item.id));
        return [...nextTree, ...remaining];
      };
      const nextNotes = state.notes.map((n) => {
        if (n.id !== target.id) return n;
        const curBlocks = Array.isArray(n.blocks) ? n.blocks : [];
        const nextBlocks = Array.isArray(args.replaceBlocks)
          ? args.replaceBlocks
          : Array.isArray(args.upsertBlocks)
            ? applyUpsert(curBlocks, args.upsertBlocks)
            : Array.isArray(args.appendBlocks)
              ? [...curBlocks, ...args.appendBlocks]
              : curBlocks;
        return {
          ...n,
          ...(typeof args.title === "string" ? { title: args.title } : {}),
          ...(Array.isArray(args.tags) ? { tags: args.tags.map(String) } : {}),
          blocks: nextBlocks,
          updatedAt: now,
        };
      });
      writeAtomic(STATE_FILE, JSON.stringify({ folders: state.folders, notes: nextNotes }, null, 2));
      const updated = nextNotes.find((n) => n.id === target.id);
      return {
        ok: true,
        noteId: target.id,
        title: updated?.title || "未命名笔记",
        blockCount: updated?.blocks?.length ?? 0,
      };
    }
    case "update_widget_in_note": {
      const state = readNotesState();
      const target = findTargetNote(state.notes, args.noteId);
      if (!target) throw new Error(args.noteId ? `Note not found: ${args.noteId}` : "No notes exist yet.");
      if (typeof args.expectedPropsJson === "string" && (target.locked || target.deletedAt)) {
        throw new Error("Note is locked or in the trash.");
      }
      let updatedBlock = null;
      const patchWalk = (blocks) =>
        (blocks || []).map((b) => {
          if (b?.id === args.blockId && b?.type === "widget") {
            if (typeof args.expectedPropsJson === "string" && b.props?.propsJson !== args.expectedPropsJson) {
              throw new Error("WIDGET_PROPS_CHANGED");
            }
            let curProps = {};
            try {
              curProps = JSON.parse(b.props?.propsJson || "{}");
            } catch {
              // ignore
            }
            const nextProps =
              args.replaceProps && typeof args.replaceProps === "object"
                ? args.replaceProps
                : {
                    ...curProps,
                    ...(args.propsPatch && typeof args.propsPatch === "object" ? args.propsPatch : {}),
                  };
            updatedBlock = {
              ...b,
              props: {
                ...b.props,
                ...(typeof args.componentId === "string" && args.componentId ? { componentId: args.componentId } : {}),
                ...(typeof args.caption === "string" ? { caption: args.caption } : {}),
                propsJson: JSON.stringify(nextProps),
              },
            };
            return updatedBlock;
          }
          if (Array.isArray(b?.children) && b.children.length > 0) {
            return { ...b, children: patchWalk(b.children) };
          }
          return b;
        });
      const nextBlocks = patchWalk(target.blocks);
      if (!updatedBlock) {
        throw new Error(`Widget block not found: ${args.blockId}`);
      }
      backupNoteBeforeMcpWrite(target, "update_widget_in_note");
      const now = Date.now();
      const nextNotes = state.notes.map((n) =>
        n.id === target.id ? { ...n, blocks: nextBlocks, updatedAt: now } : n,
      );
      writeAtomic(STATE_FILE, JSON.stringify({ folders: state.folders, notes: nextNotes }, null, 2));
      return { ok: true, noteId: target.id, blockId: args.blockId, updatedProps: JSON.parse(updatedBlock.props.propsJson) };
    }
    case "rollback_component": {
      const id = String(args.id ?? "").trim();
      const existing = getDiskComponent(id);
      if (!existing) throw new Error(`Component not found: ${id}`);
      const verDir = join(COMPONENTS_DIR, id, "versions");
      if (!statSync(verDir, { throwIfNoEntry: false })?.isDirectory()) {
        throw new Error(`No previous version snapshots found for: ${id}`);
      }
      const snaps = readdirSync(verDir).sort();
      const latestSnap = snaps.pop();
      if (!latestSnap) throw new Error(`No previous version snapshots found for: ${id}`);
      const restoredCode = readFileSync(join(verDir, latestSnap), "utf8");
      rmSync(join(verDir, latestSnap), { force: true });
      const nextManifest = {
        ...existing.manifest,
        version: bumpPatchVersion(existing.manifest.version),
        updatedAt: Date.now(),
      };
      writeAtomic(join(COMPONENTS_DIR, id, "widget.html"), restoredCode);
      writeAtomic(join(COMPONENTS_DIR, id, "manifest.json"), JSON.stringify(nextManifest, null, 2));
      return { ok: true, id, restoredFrom: latestSnap, version: nextManifest.version };
    }
    case "clip_url_to_note": {
      const raw = String(args.input ?? "").trim();
      const urlMatch = /https?:\/\/[^\s"'<>，。！？；：、）》】]+/i.exec(raw);
      if (!urlMatch) throw new Error("No valid http(s) URL found in input");
      const cleanUrl = urlMatch[0].replace(/[.,;:!?，。！？；：、）》】]+$/, "");
      let host = "网页";
      let sourceKind = "web";
      try {
        const h = new URL(cleanUrl).hostname.toLowerCase().replace(/^www\./, "");
        host = h;
        if (h.includes("xiaohongshu") || h.includes("xhslink")) {
          sourceKind = "xiaohongshu";
          host = "小红书";
        } else if (h.includes("weixin.qq.com")) {
          sourceKind = "wechat";
          host = "公众号";
        } else if (h === "github.com") {
          sourceKind = "github";
          host = "GitHub";
        } else if (h.includes("zhihu.com")) {
          sourceKind = "zhihu";
          host = "知乎";
        }
      } catch {
        // ignore
      }
      const state = readNotesState();
      const now = Date.now();
      const block = {
        id: `clip_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        type: "webClip",
        props: {
          url: cleanUrl,
          sourceKind,
          domainLabel: host,
          title: typeof args.title === "string" && args.title.trim() ? args.title.trim() : "",
          author: "",
          summary: typeof args.summary === "string" ? args.summary : "",
          contentCache: typeof args.summary === "string" ? args.summary : "",
          imagesJson: "[]",
          collapsed: false,
          activeTab: "preview",
          userNote: typeof args.userNote === "string" ? args.userNote : "",
          chatSessionId: "",
          chatProjectId: "",
        },
      };
      let targetId = args.noteId || "note_web_clips";
      const existing = state.notes.find((n) => n.id === targetId);
      let nextNotes;
      if (existing) {
        backupNoteBeforeMcpWrite(existing, "clip_url_to_note");
        nextNotes = state.notes.map((n) =>
          n.id === existing.id
            ? { ...n, blocks: [...(Array.isArray(n.blocks) ? n.blocks : []), block], updatedAt: now }
            : n,
        );
      } else {
        const inbox = {
          id: "note_web_clips",
          title: "收集箱（小红书 / 网页 / 传输助手）",
          folderId: null,
          parentId: null,
          icon: null,
          cover: null,
          pinned: false,
          tags: ["收集箱"],
          fullWidth: false,
          fontStyle: "latex",
          locked: false,
          comments: [],
          blocks: [block],
          updatedAt: now,
        };
        targetId = inbox.id;
        nextNotes = [inbox, ...state.notes];
      }
      writeAtomic(STATE_FILE, JSON.stringify({ folders: state.folders, notes: nextNotes }, null, 2));
      return { ok: true, noteId: targetId, blockId: block.id, url: cleanUrl, sourceKind };
    }
    case "notes_backlinks": {
      const state = readNotesState();
      const target = findTargetNote(state.notes, args.noteId, args.title);
      if (!target) throw new Error(args.noteId ? `Note not found: ${args.noteId}` : "No notes exist yet.");
      const idx = buildMcpKnowledgeIndex(state.notes);
      const needle = String(target.title || "").trim().toLowerCase();
      const unlinkedMentions = [];
      if (needle.length >= 2) {
        for (const other of state.notes) {
          if (other.id === target.id) continue;
          const linkedBlocks = new Set(
            (idx.outgoing[other.id] ?? [])
              .filter((r) => r.targetNoteId === target.id)
              .map((r) => r.sourceBlockId),
          );
          for (const b of idx.plainByNote[other.id] ?? []) {
            if (!linkedBlocks.has(b.blockId) && b.text.toLowerCase().includes(needle)) {
              unlinkedMentions.push({
                sourceNoteId: other.id,
                sourceTitle: other.title || "未命名笔记",
                sourceBlockId: b.blockId,
                context: b.text.slice(0, 140),
              });
            }
          }
        }
      }
      return {
        noteId: target.id,
        title: target.title || "未命名笔记",
        backlinks: idx.backlinks[target.id] ?? [],
        unlinkedMentions,
        outgoing: idx.outgoing[target.id] ?? [],
        unresolved: idx.unresolved[target.id] ?? {},
      };
    }
    case "notes_graph_health": {
      const state = readNotesState();
      const idx = buildMcpKnowledgeIndex(state.notes);
      return {
        noteCount: state.notes.length,
        resolvedLinks: idx.resolved,
        unresolvedLinks: idx.unresolved,
        orphans: idx.orphans,
        deadends: idx.deadends,
        openTaskCount: idx.tasks.filter((t) => !t.checked).length,
      };
    }
    case "notes_tasks": {
      const state = readNotesState();
      const idx = buildMcpKnowledgeIndex(state.notes);
      let list = idx.tasks;
      if (args.noteId) list = list.filter((t) => t.noteId === args.noteId);
      if (args.onlyOpen) list = list.filter((t) => !t.checked);
      return { count: list.length, tasks: list };
    }
    case "notes_create": {
      const title = String(args.title ?? "").trim();
      if (!title) throw new Error("Missing non-empty string: title");
      const state = readNotesState();
      const now = Date.now();
      const id = `note_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const blocks =
        typeof args.text === "string" && args.text.trim()
          ? [
              {
                id: `blk_${now.toString(36)}_1`,
                type: "paragraph",
                content: [{ type: "text", text: args.text.trim(), styles: {} }],
                children: [],
              },
            ]
          : [];
      const created = {
        id,
        title,
        folderId: typeof args.folderId === "string" && args.folderId.trim() ? args.folderId.trim() : null,
        parentId: typeof args.parentId === "string" && args.parentId.trim() ? args.parentId.trim() : null,
        icon: null,
        cover: null,
        pinned: false,
        tags: Array.isArray(args.tags) ? args.tags.map(String) : [],
        fullWidth: false,
        fontStyle: "latex",
        locked: false,
        comments: [],
        blocks,
        updatedAt: now,
      };
      const nextNotes = [created, ...state.notes];
      writeAtomic(STATE_FILE, JSON.stringify({ folders: state.folders, notes: nextNotes }, null, 2));
      return { ok: true, noteId: id, title, blockCount: blocks.length };
    }
    case "notes_append_under_heading": {
      const headingNeedle = String(args.heading ?? "").trim().toLowerCase();
      const text = String(args.text ?? "").trim();
      if (!headingNeedle) throw new Error("Missing non-empty string: heading");
      if (!text) throw new Error("Missing non-empty string: text");
      const state = readNotesState();
      const target = findTargetNote(state.notes, args.noteId);
      if (!target) throw new Error(args.noteId ? `Note not found: ${args.noteId}` : "No notes exist yet.");
      backupNoteBeforeMcpWrite(target, "notes_append_under_heading");
      const now = Date.now();
      const newBlock = {
        id: `mcp_h_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        type: args.bullet ? "bulletListItem" : "paragraph",
        content: [{ type: "text", text, styles: {} }],
        children: [],
      };
      let matchedHeadingId = null;
      const walk = (list) => {
        const src = Array.isArray(list) ? list : [];
        const out = [];
        for (let i = 0; i < src.length; i += 1) {
          const b = src[i];
          if (!matchedHeadingId && (b?.type === "heading" || b?.type === "toggleListItem")) {
            const label = mcpInlineText(b.content).trim().toLowerCase();
            if (label.includes(headingNeedle)) {
              matchedHeadingId = b.id;
              const isContainer = b.type === "toggleListItem" || Boolean(b.props?.isToggleable);
              if (isContainer) {
                const children = insertChildBlock(b, newBlock, args.prepend);
                newBlock.id = children[args.prepend ? 0 : children.length - 1].id;
                out.push({ ...b, children });
                continue;
              }
              // Regular non-toggle heading: insert as sibling right after heading (prepend)
              // or right before the next equal/higher-level heading (append to section).
              const headingLevel = Number(b.props?.level ?? 2);
              out.push(b);
              if (args.prepend) {
                out.push(newBlock);
                continue;
              }
              let j = i + 1;
              while (j < src.length) {
                const next = src[j];
                if (next?.type === "heading" && Number(next.props?.level ?? 2) <= headingLevel) {
                  break;
                }
                out.push(next);
                j += 1;
              }
              out.push(newBlock);
              i = j - 1;
              continue;
            }
          }
          if (Array.isArray(b?.children) && b.children.length > 0) {
            out.push({ ...b, children: walk(b.children) });
          } else {
            out.push(b);
          }
        }
        return out;
      };
      const nextBlocks = walk(target.blocks);
      if (!matchedHeadingId) {
        throw new Error(`Heading or toggle not found matching: ${args.heading}`);
      }
      const nextNotes = state.notes.map((n) =>
        n.id === target.id ? { ...n, blocks: nextBlocks, updatedAt: now } : n,
      );
      writeAtomic(STATE_FILE, JSON.stringify({ folders: state.folders, notes: nextNotes }, null, 2));
      return { ok: true, noteId: target.id, matchedHeadingId, blockId: newBlock.id };
    }
    case "notes_rename_or_move": {
      const state = readNotesState();
      const target = findTargetNote(state.notes, args.noteId);
      if (!target) throw new Error(`Note not found: ${args.noteId}`);
      if (typeof args.parentId === "string" && args.parentId) {
        if (args.parentId === target.id) {
          throw new Error("Cannot set a note as its own parent.");
        }
        const byId = new Map(state.notes.map((n) => [n.id, n]));
        let cur = byId.get(args.parentId);
        let guard = 0;
        while (cur && guard < 128) {
          if (cur.parentId === target.id) {
            throw new Error("Cannot move note under one of its own descendants.");
          }
          cur = cur.parentId ? byId.get(cur.parentId) : null;
          guard += 1;
        }
      }
      backupNoteBeforeMcpWrite(target, "notes_rename_or_move");
      const now = Date.now();
      const nextNotes = state.notes.map((n) =>
        n.id === target.id
          ? {
              ...n,
              ...(typeof args.title === "string" && args.title.trim() ? { title: args.title.trim() } : {}),
              ...(args.folderId !== undefined ? { folderId: args.folderId } : {}),
              ...(args.parentId !== undefined ? { parentId: args.parentId } : {}),
              updatedAt: now,
            }
          : n,
      );
      writeAtomic(STATE_FILE, JSON.stringify({ folders: state.folders, notes: nextNotes }, null, 2));
      const updated = nextNotes.find((n) => n.id === target.id);
      return {
        ok: true,
        noteId: target.id,
        title: updated?.title || "",
        folderId: updated?.folderId ?? null,
        parentId: updated?.parentId ?? null,
      };
    }
    case "notes_history": {
      const state = readNotesState();
      const target = findTargetNote(state.notes, args.noteId);
      if (!target) throw new Error(args.noteId ? `Note not found: ${args.noteId}` : "No notes exist yet.");
      const fp = join(HISTORY_DIR, `${target.id}.json`);
      let versions = [];
      if (statSync(fp, { throwIfNoEntry: false })?.isFile()) {
        try {
          const parsed = JSON.parse(readFileSync(fp, "utf8"));
          if (Array.isArray(parsed)) versions = parsed;
        } catch {
          versions = [];
        }
      }
      const limit = Math.max(1, Math.min(50, Number(args.limit) || 10));
      const summary = versions.slice(0, limit).map((v) => ({
        id: v.id,
        ts: v.ts,
        source: v.source,
        label: v.label || "",
        title: v.title || "",
        blockCount: v.blockCount ?? 0,
        chars: v.chars ?? 0,
      }));
      let diff = null;
      if (args.diffWithVersionId) {
        const snap = versions.find((v) => v.id === args.diffWithVersionId);
        if (!snap) throw new Error(`Snapshot not found: ${args.diffWithVersionId}`);
        const flattenLines = (blocks) => {
          const out = [];
          const walk = (list) => {
            for (const b of list || []) {
              const t = mcpInlineText(b?.content).trim();
              if (t) out.push(t);
              if (Array.isArray(b?.children)) walk(b.children);
            }
          };
          walk(blocks);
          return out;
        };
        const oldLines = new Set(flattenLines(snap.blocks));
        const newLines = flattenLines(target.blocks);
        const newSet = new Set(newLines);
        diff = {
          versionId: snap.id,
          added: newLines.filter((l) => !oldLines.has(l)).slice(0, 40),
          removed: [...oldLines].filter((l) => !newSet.has(l)).slice(0, 40),
        };
      }
      return { noteId: target.id, totalVersions: versions.length, versions: summary, ...(diff ? { diff } : {}) };
    }
    case "notes_outline": {
      const parsedRef = parseNoteRef(args.noteId || "");
      const state = readNotesState();
      const target = findTargetNote(state.notes.filter((n) => !n.deletedAt), parsedRef.noteId || undefined);
      if (!target) throw new Error(parsedRef.noteId ? `Note not found: ${parsedRef.noteId}` : "No notes exist yet.");
      const maxDepth = Math.max(1, Math.min(6, Number(args.maxDepth) || 3));
      const sections = [];
      const countDesc = (kids) =>
        (kids || []).reduce((acc, c) => acc + 1 + countDesc(c?.children), 0);
      const walk = (list, depth) => {
        for (const b of list || []) {
          if (!b || typeof b !== "object") continue;
          const isSec =
            b.type === "heading" ||
            b.type === "toggleListItem" ||
            b.type === "widget" ||
            b.type === "paperCard" ||
            b.type === "chatEmbed";
          if (isSec) {
            const label =
              mcpInlineText(b.content).trim() ||
              String(b.props?.caption || b.props?.title || b.props?.componentId || b.type);
            sections.push({
              blockId: b.id || "",
              type: shortTagForBlock(b),
              depth,
              childCount: countDesc(b.children),
              preview: label.slice(0, 96),
            });
          }
          if (depth + 1 < maxDepth && Array.isArray(b.children) && b.children.length > 0) {
            walk(b.children, depth + 1);
          }
        }
      };
      walk(target.blocks || [], 0);
      return {
        noteId: target.id,
        title: target.title || "未命名笔记",
        sectionCount: sections.length,
        sections,
      };
    }
    case "notes_patch_block": {
      const parsedRef = parseNoteRef(args.noteId || "");
      const noteId = parsedRef.noteId || undefined;
      const blockId = args.blockId || parsedRef.blockId;
      if (!blockId) throw new Error("Missing blockId (pass blockId or orx-note://<noteId>#<blockId>)");
      const state = readNotesState();
      const target = findTargetNote(state.notes, noteId);
      if (!target) throw new Error(noteId ? `Note not found: ${noteId}` : "No notes exist yet.");
      const existing = findBlockById(target.blocks, blockId);
      if (!existing) throw new Error(`Block not found in ${target.id}: ${blockId}`);

      const hasReplace = typeof args.oldText === "string" && args.oldText.length > 0;
      const hasChecked = typeof args.checked === "boolean";
      if (!hasReplace && !hasChecked) {
        throw new Error("Provide oldText+newText and/or checked boolean");
      }

      backupNoteBeforeMcpWrite(target, "notes_patch_block");
      let replacements = 0;
      const newText = String(args.newText ?? "");
      const patchInline = (content) => {
        if (!hasReplace) return content;
        if (typeof content === "string") {
          if (args.replaceAll) {
            const parts = content.split(args.oldText);
            if (parts.length > 1) {
              replacements += parts.length - 1;
              return parts.join(newText);
            }
            return content;
          }
          const idx = content.indexOf(args.oldText);
          if (idx !== -1) {
            replacements += 1;
            return content.slice(0, idx) + newText + content.slice(idx + args.oldText.length);
          }
          return content;
        }
        if (!Array.isArray(content)) return content;
        return content.map((item) => {
          if (!item || typeof item !== "object") return item;
          if (!args.replaceAll && replacements > 0) return item;
          if (item.type === "text" && typeof item.text === "string") {
            const nextTxt = patchInline(item.text);
            return nextTxt === item.text ? item : { ...item, text: nextTxt };
          }
          if (Array.isArray(item.content)) {
            return { ...item, content: patchInline(item.content) };
          }
          return item;
        });
      };

      const walk = (list) =>
        (list || []).map((b) => {
          if (b?.id === blockId) {
            const nextContent = hasReplace ? patchInline(b.content) : b.content;
            const nextProps = hasChecked ? { ...(b.props || {}), checked: args.checked } : b.props;
            return { ...b, content: nextContent, ...(nextProps ? { props: nextProps } : {}) };
          }
          if (Array.isArray(b?.children) && b.children.length > 0) {
            return { ...b, children: walk(b.children) };
          }
          return b;
        });

      const nextBlocks = walk(target.blocks);
      if (hasReplace && replacements === 0) {
        throw new Error(`Substring not found in block ${blockId}: ${args.oldText}`);
      }
      const now = Date.now();
      const nextNotes = state.notes.map((n) =>
        n.id === target.id ? { ...n, blocks: nextBlocks, updatedAt: now } : n,
      );
      writeAtomic(STATE_FILE, JSON.stringify({ folders: state.folders, notes: nextNotes }, null, 2));
      return {
        ok: true,
        noteId: target.id,
        blockId,
        replacements,
        ...(hasChecked ? { checked: args.checked } : {}),
      };
    }
    case "notes_move_section": {
      const parsedRef = parseNoteRef(args.noteId || "");
      const noteId = parsedRef.noteId || undefined;
      const blockId = args.blockId || parsedRef.blockId;
      const targetBlockId = String(args.targetBlockId || "").trim();
      const placement = args.placement === "before" || args.placement === "inside" ? args.placement : "after";
      if (!blockId) throw new Error("Missing blockId");
      if (!targetBlockId) throw new Error("Missing targetBlockId");
      if (blockId === targetBlockId) throw new Error("Cannot move a block relative to itself");

      const state = readNotesState();
      const target = findTargetNote(state.notes, noteId);
      if (!target) throw new Error(noteId ? `Note not found: ${noteId}` : "No notes exist yet.");

      const moving = findBlockById(target.blocks, blockId);
      if (!moving) throw new Error(`Source block not found: ${blockId}`);
      if (findBlockById(moving.children, targetBlockId)) {
        throw new Error("Cannot move a block inside one of its own descendants");
      }
      if (!findBlockById(target.blocks, targetBlockId)) {
        throw new Error(`Target block not found: ${targetBlockId}`);
      }

      backupNoteBeforeMcpWrite(target, "notes_move_section");
      const removeFromTree = (list) => {
        const out = [];
        for (const b of list || []) {
          if (b?.id === blockId) continue;
          if (Array.isArray(b?.children) && b.children.length > 0) {
            out.push({ ...b, children: removeFromTree(b.children) });
          } else {
            out.push(b);
          }
        }
        return out;
      };
      let inserted = false;
      const insertIntoTree = (list) => {
        const out = [];
        for (const b of list || []) {
          if (!inserted && b?.id === targetBlockId) {
            inserted = true;
            if (placement === "before") {
              out.push(moving, b);
            } else if (placement === "inside") {
              const kids = Array.isArray(b.children) ? b.children : [];
              out.push({ ...b, children: [...kids, moving] });
            } else {
              out.push(b, moving);
            }
            continue;
          }
          if (Array.isArray(b?.children) && b.children.length > 0) {
            out.push({ ...b, children: insertIntoTree(b.children) });
          } else {
            out.push(b);
          }
        }
        return out;
      };

      const stripped = removeFromTree(target.blocks);
      const nextBlocks = insertIntoTree(stripped);
      if (!inserted) throw new Error(`Failed to place block relative to ${targetBlockId}`);
      const now = Date.now();
      const nextNotes = state.notes.map((n) =>
        n.id === target.id ? { ...n, blocks: nextBlocks, updatedAt: now } : n,
      );
      writeAtomic(STATE_FILE, JSON.stringify({ folders: state.folders, notes: nextNotes }, null, 2));
      return { ok: true, noteId: target.id, blockId, targetBlockId, placement };
    }
    case "notes_search": {
      const q = String(args.query || "").trim();
      const state = readNotesState();
      const hits = searchNotesRanked(state.notes, q, {
        limit: Number(args.limit) || 20,
        tagFilter: typeof args.tag === "string" && args.tag.trim() ? args.tag.trim() : null,
        includeDeleted: Boolean(args.includeDeleted),
      });
      return {
        query: q,
        count: hits.length,
        hits: hits.map((h) => ({
          noteId: h.note.id,
          title: h.note.title || "未命名笔记",
          ref: h.matchedBlockId ? `orx-note://${h.note.id}#${h.matchedBlockId}` : `orx-note://${h.note.id}`,
          score: Number(h.score.toFixed(1)),
          matchField: h.matchField,
          snippet: h.snippet,
        })),
      };
    }
    case "notes_create_database": {
      const title = String(args.title || "").trim();
      if (!title) throw new Error("Missing non-empty string: title");
      const preset = Object.hasOwn(NOTE_DATABASE_PRESETS, args.preset) ? args.preset : "experiments";
      const state = readNotesState();
      const now = Date.now();
      const id = `db_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const database = buildPresetDatabaseConfig(preset);
      const created = {
        id,
        title,
        kind: "database",
        database,
        folderId: typeof args.folderId === "string" && args.folderId.trim() ? args.folderId.trim() : null,
        parentId: null,
        icon: NOTE_DATABASE_PRESETS[preset].icon,
        cover: null,
        pinned: false,
        tags: [],
        fullWidth: true,
        fontStyle: "latex",
        locked: false,
        comments: [],
        blocks: [],
        updatedAt: now,
      };
      const nextNotes = [created, ...state.notes];
      writeAtomic(STATE_FILE, JSON.stringify({ folders: state.folders, notes: nextNotes }, null, 2));
      return {
        ok: true,
        databaseId: id,
        title,
        preset,
        properties: database.properties.map((p) => ({ id: p.id, name: p.name, type: p.type })),
      };
    }
    case "notes_query_database": {
      const dbId = parseNoteRef(args.databaseId || "").noteId;
      if (!dbId) throw new Error("Missing databaseId");
      const state = readNotesState();
      const dbNote = state.notes.find((n) => n.id === dbId && !n.deletedAt);
      if (!dbNote || !dbNote.database) throw new Error(`Database not found: ${dbId}`);
      const rows = queryDatabaseRows(dbNote, state.notes, {
        viewId: args.viewId || null,
        filter: args.filter,
        sorts: Array.isArray(args.sorts) ? args.sorts : undefined,
        searchQuery: args.searchQuery || "",
        limit: args.limit ? Number(args.limit) : undefined,
      });
      return {
        databaseId: dbNote.id,
        title: dbNote.title || "未命名数据表",
        properties: dbNote.database.properties.map((p) => ({ id: p.id, name: p.name, type: p.type })),
        count: rows.length,
        rows: rows.map((r) => ({
          noteId: r.note.id,
          title: r.note.title || "未命名记录",
          props: r.values,
          ...(Object.keys(r.formulaErrors).length > 0 ? { formulaErrors: r.formulaErrors } : {}),
        })),
      };
    }
    case "notes_create_row": {
      const dbId = parseNoteRef(args.databaseId || "").noteId;
      const title = String(args.title || "").trim();
      if (!dbId) throw new Error("Missing databaseId");
      if (!title) throw new Error("Missing non-empty string: title");
      const state = readNotesState();
      const dbNote = state.notes.find((n) => n.id === dbId && !n.deletedAt);
      if (!dbNote || !dbNote.database) throw new Error(`Database not found: ${dbId}`);
      const now = Date.now();
      const id = `note_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const blocks =
        typeof args.text === "string" && args.text.trim()
          ? [{ id: `blk_${now.toString(36)}_1`, type: "paragraph", content: [{ type: "text", text: args.text.trim() }] }]
          : [];
      const rowNote = {
        id,
        title,
        databaseId: dbId,
        props: args.props && typeof args.props === "object" ? { ...args.props } : {},
        folderId: dbNote.folderId ?? null,
        parentId: dbId,
        icon: null,
        cover: null,
        pinned: false,
        tags: [],
        fullWidth: false,
        fontStyle: "latex",
        locked: false,
        comments: [],
        blocks,
        updatedAt: now,
      };
      const nextNotes = [rowNote, ...state.notes];
      writeAtomic(STATE_FILE, JSON.stringify({ folders: state.folders, notes: nextNotes }, null, 2));
      const evaluated = evaluateRowValues(rowNote, dbNote.database);
      return { ok: true, noteId: id, databaseId: dbId, title, props: evaluated.values };
    }
    case "notes_update_property": {
      const noteId = parseNoteRef(args.noteId || "").noteId;
      if (!noteId) throw new Error("Missing noteId");
      const state = readNotesState();
      const target = state.notes.find((n) => n.id === noteId);
      if (!target) throw new Error(`Note not found: ${noteId}`);
      const patchProps = {};
      if (args.props && typeof args.props === "object") Object.assign(patchProps, args.props);
      if (typeof args.propertyId === "string" && args.propertyId.trim()) {
        patchProps[args.propertyId.trim()] = args.value;
      }
      if (Object.keys(patchProps).length === 0) throw new Error("Provide propertyId+value or props object");
      backupNoteBeforeMcpWrite(target, "notes_update_property");
      const now = Date.now();
      const mergedProps = { ...(target.props || {}), ...patchProps };
      const nextNotes = state.notes.map((n) =>
        n.id === target.id ? { ...n, props: mergedProps, updatedAt: now } : n,
      );
      writeAtomic(STATE_FILE, JSON.stringify({ folders: state.folders, notes: nextNotes }, null, 2));
      const parentDb = target.databaseId
        ? state.notes.find((n) => n.id === target.databaseId && n.database)
        : null;
      const evaluated = parentDb?.database
        ? evaluateRowValues({ ...target, props: mergedProps }, parentDb.database).values
        : mergedProps;
      return { ok: true, noteId: target.id, props: evaluated };
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

let useContentLengthFraming = false;

function sendMessage(payload) {
  const json = JSON.stringify(payload);
  if (useContentLengthFraming) {
    const bytes = Buffer.byteLength(json, "utf8");
    process.stdout.write(`Content-Length: ${bytes}\r\n\r\n${json}`);
  } else {
    process.stdout.write(`${json}\n`);
  }
}

function handleRequest(msg) {
  if (!msg || typeof msg !== "object") return;
  const { id, method, params } = msg;
  const hasId = id !== undefined && id !== null;

  try {
    switch (method) {
      case "initialize": {
        if (hasId) {
          sendMessage({
            jsonrpc: "2.0",
            id,
            result: {
              protocolVersion: params?.protocolVersion || "2024-11-05",
              capabilities: { tools: {}, resources: {} },
              serverInfo: { name: "openresearch-notes", version: "1.0.0" },
            },
          });
        }
        return;
      }
      case "notifications/initialized":
      case "notifications/cancelled":
        return;
      case "ping":
        if (hasId) sendMessage({ jsonrpc: "2.0", id, result: {} });
        return;
      case "tools/list":
        if (hasId) sendMessage({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
        return;
      case "tools/call": {
        const toolName = params?.name;
        const toolArgs = params?.arguments ?? {};
        try {
          const result = runTool(toolName, toolArgs);
          if (hasId) {
            sendMessage({
              jsonrpc: "2.0",
              id,
              result: {
                content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
              },
            });
          }
        } catch (err) {
          if (hasId) {
            sendMessage({
              jsonrpc: "2.0",
              id,
              result: {
                isError: true,
                content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
              },
            });
          }
        }
        return;
      }
      case "resources/list":
        if (hasId) {
          sendMessage({
            jsonrpc: "2.0",
            id,
            result: {
              resources: [
                {
                  uri: "orx-notes://components",
                  name: "Notes Component Registry",
                  description: "Current list of registered note components on disk",
                  mimeType: "application/json",
                },
                {
                  uri: "orx-notes://widget-api-guide",
                  name: "Notes Widget Authoring Guide",
                  description: "CSS theme variables and window.orxWidget runtime API guide for authoring widgets",
                  mimeType: "text/markdown",
                },
                ...Object.entries(NATIVE_COMPONENT_LINKS).map(([id, info]) => ({
                  uri: `orx-notes://components/native/${id}`,
                  name: info.name,
                  description: `Built-in native ${info.blockType} component`,
                  mimeType: "application/json",
                })),
                ...listDiskComponents().map((c) => ({
                  uri: `orx-notes://components/widget/${c.manifest.id}`,
                  name: c.manifest.name,
                  description: c.manifest.description || "Custom note component",
                  mimeType: "application/json",
                })),
              ],
            },
          });
        }
        return;
      case "resources/read": {
        const uri = params?.uri;
        if (uri === "orx-notes://components") {
          const list = listDiskComponents().map((c) => c.manifest);
          if (hasId) {
            sendMessage({
              jsonrpc: "2.0",
              id,
              result: {
                contents: [
                  {
                    uri,
                    mimeType: "application/json",
                    text: JSON.stringify({ componentsDir: COMPONENTS_DIR, components: list }, null, 2),
                  },
                ],
              },
            });
          }
          return;
        }
        if (uri === "orx-notes://widget-api-guide") {
          if (hasId) {
            sendMessage({
              jsonrpc: "2.0",
              id,
              result: {
                contents: [{ uri, mimeType: "text/markdown", text: WIDGET_API_GUIDE }],
              },
            });
          }
          return;
        }
        {
          // Component links copied from the warehouse: orx-notes://components/<kind>/<id>
          const match = /^orx-notes:\/\/components\/(native|widget)\/([a-z0-9][a-z0-9_-]{1,48})$/.exec(
            String(uri ?? ""),
          );
          if (match) {
            const [, kind, id] = match;
            const payload =
              kind === "widget"
                ? (() => {
                    const entry = getDiskComponent(id);
                    return entry ? { kind, ...entry } : null;
                  })()
                : NATIVE_COMPONENT_LINKS[id]
                  ? { kind, id, ...NATIVE_COMPONENT_LINKS[id] }
                  : null;
            if (hasId) {
              if (payload) {
                sendMessage({
                  jsonrpc: "2.0",
                  id,
                  result: {
                    contents: [
                      {
                        uri,
                        mimeType: "application/json",
                        text: JSON.stringify(payload, null, 2),
                      },
                    ],
                  },
                });
              } else {
                sendMessage({
                  jsonrpc: "2.0",
                  id,
                  error: { code: -32602, message: `Unknown component link: ${uri}` },
                });
              }
            }
            return;
          }
        }
        if (hasId) {
          sendMessage({
            jsonrpc: "2.0",
            id,
            error: { code: -32602, message: `Unknown resource URI: ${uri}` },
          });
        }
        return;
      }
      default:
        if (hasId) {
          sendMessage({
            jsonrpc: "2.0",
            id,
            error: { code: -32601, message: `Method not found: ${method}` },
          });
        }
    }
  } catch (err) {
    if (hasId) {
      sendMessage({
        jsonrpc: "2.0",
        id,
        error: { code: -32603, message: err instanceof Error ? err.message : String(err) },
      });
    }
  }
}

// Dual-framing stdio parser: supports both standard newline-delimited JSON-RPC and Content-Length framing
let buf = Buffer.alloc(0);

function drainBuffer() {
  while (buf.length > 0) {
    // Skip leading CR/LF/spaces for newline framing
    let start = 0;
    while (start < buf.length && (buf[start] === 0x0a || buf[start] === 0x0d || buf[start] === 0x20 || buf[start] === 0x09)) {
      start += 1;
    }
    if (start > 0) buf = buf.subarray(start);
    if (buf.length === 0) return;

    const head = buf.subarray(0, 16).toString("ascii");
    if (head.startsWith("Content-Length:")) {
      useContentLengthFraming = true;
      const sep = buf.indexOf("\r\n\r\n");
      if (sep === -1) return;
      const headers = buf.subarray(0, sep).toString("ascii");
      const match = /Content-Length:\s*(\d+)/i.exec(headers);
      if (!match) {
        buf = buf.subarray(sep + 4);
        continue;
      }
      const len = Number(match[1]);
      const bodyStart = sep + 4;
      if (buf.length < bodyStart + len) return;
      const raw = buf.subarray(bodyStart, bodyStart + len).toString("utf8");
      buf = buf.subarray(bodyStart + len);
      try {
        handleRequest(JSON.parse(raw));
      } catch (err) {
        process.stderr.write(`[orx-notes-mcp] parse error: ${err}\n`);
      }
    } else {
      const nl = buf.indexOf(0x0a);
      if (nl === -1) return;
      const line = buf.subarray(0, nl).toString("utf8").trim();
      buf = buf.subarray(nl + 1);
      if (!line) continue;
      try {
        handleRequest(JSON.parse(line));
      } catch (err) {
        process.stderr.write(`[orx-notes-mcp] parse error: ${err}\n`);
      }
    }
  }
}

const CLI_HELP = `orx-note — OpenResearch Notes Token-Saving CLI

Usage:
  orx-note ls
  orx-note outline <noteId> [--depth N] [--json]
  orx-note read <orx-note://noteId#blockId | noteId> [--pruned|--raw|--no-ids|--json|--max-chars N]
  orx-note search <query> [--limit N] [--json]
  orx-note patch <orx-note://noteId#blockId> [--replace <old> --with <new> [--all]] [--check|--uncheck]
  orx-note move <orx-note://noteId#blockId> --target <targetBlockId> [--placement before|after|inside]
  orx-note edit <orx-note://noteId#blockId> (--text <str> | --append <str> | --delete) [--bullet]
  orx-note edit <noteId> --under <heading> --text <str> [--bullet] [--prepend]
  orx-note db create --title <str> [--preset experiments|papers|bugs|debug]
  orx-note db query <databaseId> [--q <str>] [--sort prop:desc] [--limit N] [--json]
  orx-note db add <databaseId> --title <str> [--prop k=v ...]
  orx-note db set <noteId> --prop k=v ...
  orx-note backlinks <noteId>
  orx-note health | tasks [--open] [--note <noteId>]
  orx-note create --title <str> [--text <str>] [--folder <folderId>]
  orx-note rm <noteId> [--forever] | restore <noteId> | trash
  orx-note history <noteId> [--diff <versionId>] [--limit N]`;

function parsePropPairs(rawList) {
  const out = {};
  for (const raw of rawList || []) {
    const eq = String(raw).indexOf("=");
    if (eq <= 0) continue;
    const k = raw.slice(0, eq).trim();
    const vRaw = raw.slice(eq + 1).trim();
    if (vRaw === "true") out[k] = true;
    else if (vRaw === "false") out[k] = false;
    else if (vRaw !== "" && /^-?\d+(?:\.\d+)?$/.test(vRaw)) out[k] = Number(vRaw);
    else out[k] = vRaw;
  }
  return out;
}

function runCli(argv) {
  const args = [...argv];
  const flags = {};
  const multiProps = [];
  const pos = [];
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === "-h" || a === "--help") {
      flags.help = true;
    } else if (a.startsWith("--")) {
      const key = a.slice(2);
      if (
        [
          "raw",
          "pruned",
          "json",
          "open",
          "bullet",
          "prepend",
          "delete",
          "no-ids",
          "all",
          "check",
          "uncheck",
          "forever",
        ].includes(key)
      ) {
        flags[key] = true;
      } else if (i + 1 < args.length) {
        if (key === "prop") multiProps.push(args[i + 1]);
        else flags[key] = args[i + 1];
        i += 1;
      }
    } else {
      pos.push(a);
    }
  }

  const cmd = pos[0];
  if (!cmd || flags.help) {
    process.stdout.write(`${CLI_HELP}\n`);
    return 0;
  }

  try {
    switch (cmd) {
      case "ls":
      case "list": {
        const res = runTool("list_notes", {});
        if (flags.json) {
          process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
          return 0;
        }
        for (const n of res.notes) {
          process.stdout.write(`${n.id}  [${n.blockCount} blk]  ${n.title}\n`);
        }
        return 0;
      }
      case "read": {
        const refArg = pos[1] || "";
        const format = flags.raw ? "raw" : flags.pruned ? "pruned" : "compact";
        const res = runTool("get_note", {
          noteId: refArg,
          format,
          includeIds: !flags["no-ids"],
        });
        if (flags.json || format !== "compact") {
          process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
          return 0;
        }
        const maxChars = flags["max-chars"] ? Number(flags["max-chars"]) : 6000;
        let outline = res.outline || "";
        if (maxChars > 0 && outline.length > maxChars) {
          outline = `${outline.slice(0, maxChars)}\n… (truncated at ${maxChars} chars)`;
        }
        const header = res.blockId
          ? `# ${res.title} (${res.id}#${res.blockId})`
          : `# ${res.title} (${res.id})`;
        process.stdout.write(`${header}\n${outline}\n`);
        return 0;
      }
      case "outline": {
        const res = runTool("notes_outline", {
          noteId: pos[1] || undefined,
          maxDepth: flags.depth ? Number(flags.depth) : 3,
        });
        if (flags.json) {
          process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
          return 0;
        }
        process.stdout.write(`# Outline: ${res.title} (${res.noteId}) [${res.sectionCount} sections]\n`);
        for (const s of res.sections) {
          const pad = "  ".repeat(s.depth);
          const kids = s.childCount > 0 ? ` (+${s.childCount})` : "";
          process.stdout.write(`${pad}[${s.type}#${s.blockId}] ${s.preview}${kids}\n`);
        }
        return 0;
      }
      case "patch": {
        const res = runTool("notes_patch_block", {
          noteId: pos[1] || "",
          oldText: flags.replace,
          newText: flags.with ?? "",
          replaceAll: Boolean(flags.all),
          ...(flags.check ? { checked: true } : flags.uncheck ? { checked: false } : {}),
        });
        process.stdout.write(`${JSON.stringify(res)}\n`);
        return 0;
      }
      case "move": {
        const res = runTool("notes_move_section", {
          noteId: pos[1] || "",
          targetBlockId: flags.target || "",
          placement: flags.placement || "after",
        });
        process.stdout.write(`${JSON.stringify(res)}\n`);
        return 0;
      }
      case "db": {
        const sub = pos[1];
        if (sub === "create") {
          const res = runTool("notes_create_database", {
            title: flags.title || pos.slice(2).join(" "),
            preset: flags.preset || "experiments",
            folderId: flags.folder || undefined,
          });
          process.stdout.write(`${JSON.stringify(res)}\n`);
          return 0;
        }
        if (sub === "query") {
          const sorts = flags.sort
            ? String(flags.sort)
                .split(",")
                .map((s) => {
                  const [propertyId, dir] = s.split(":");
                  return { propertyId: propertyId.trim(), direction: dir?.toUpperCase() === "ASC" ? "ASC" : "DESC" };
                })
                .filter((s) => s.propertyId)
            : undefined;
          const res = runTool("notes_query_database", {
            databaseId: pos[2] || "",
            searchQuery: flags.q || "",
            sorts,
            limit: flags.limit ? Number(flags.limit) : undefined,
          });
          if (flags.json) {
            process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
            return 0;
          }
          process.stdout.write(`# DB: ${res.title} (${res.databaseId}) [${res.count} rows]\n`);
          for (const r of res.rows) {
            const cols = Object.entries(r.props)
              .filter(([k, v]) => k !== "title" && v !== null && v !== undefined && v !== "")
              .map(([k, v]) => `${k}=${v}`)
              .join(" | ");
            process.stdout.write(`${r.noteId}  ${r.title}${cols ? `  :: ${cols}` : ""}\n`);
          }
          return 0;
        }
        if (sub === "add") {
          const res = runTool("notes_create_row", {
            databaseId: pos[2] || "",
            title: flags.title || pos.slice(3).join(" "),
            props: parsePropPairs(multiProps),
            text: flags.text || "",
          });
          process.stdout.write(`${JSON.stringify(res)}\n`);
          return 0;
        }
        if (sub === "set") {
          const res = runTool("notes_update_property", {
            noteId: pos[2] || "",
            props: parsePropPairs(multiProps),
          });
          process.stdout.write(`${JSON.stringify(res)}\n`);
          return 0;
        }
        throw new Error(`Unknown db subcommand: ${sub || "(none)"} (expected create|query|add|set)`);
      }
      case "search": {
        const query = pos.slice(1).join(" ").trim();
        if (!query) throw new Error("Missing search query");
        const res = runTool("notes_search", {
          query,
          limit: flags.limit ? Number(flags.limit) : 25,
        });
        if (flags.json) {
          process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
        } else if (res.hits.length === 0) {
          process.stdout.write("No matches.\n");
        } else {
          for (const h of res.hits) {
            process.stdout.write(`${h.ref}  [${h.title}]  ${h.snippet || ""}\n`);
          }
        }
        return 0;
      }
      case "backlinks": {
        const parsed = parseNoteRef(pos[1] || "");
        const res = runTool("notes_backlinks", { noteId: parsed.noteId || undefined });
        if (flags.json) {
          process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
          return 0;
        }
        process.stdout.write(`# Backlinks: ${res.title} (${res.noteId})\n`);
        process.stdout.write(`backlinks (${res.backlinks.length}):\n`);
        for (const bl of res.backlinks) {
          process.stdout.write(`  <- orx-note://${bl.sourceNoteId}#${bl.sourceBlockId} [${bl.sourceTitle}] ${bl.context}\n`);
        }
        if (res.unlinkedMentions.length > 0) {
          process.stdout.write(`unlinked (${res.unlinkedMentions.length}):\n`);
          for (const u of res.unlinkedMentions) {
            process.stdout.write(`  ~ orx-note://${u.sourceNoteId}#${u.sourceBlockId} [${u.sourceTitle}] ${u.context}\n`);
          }
        }
        const unresEntries = Object.entries(res.unresolved || {});
        if (unresEntries.length > 0) {
          process.stdout.write(`unresolved: ${unresEntries.map(([k, v]) => `${k}(${v})`).join(", ")}\n`);
        }
        return 0;
      }
      case "health": {
        const res = runTool("notes_graph_health", {});
        process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
        return 0;
      }
      case "tasks": {
        const res = runTool("notes_tasks", {
          onlyOpen: Boolean(flags.open),
          noteId: flags.note || undefined,
        });
        if (flags.json) {
          process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
          return 0;
        }
        for (const t of res.tasks) {
          process.stdout.write(`[${t.checked ? "x" : " "}] orx-note://${t.noteId}#${t.blockId} [${t.noteTitle}] ${t.text}\n`);
        }
        if (res.tasks.length === 0) process.stdout.write("No tasks.\n");
        return 0;
      }
      case "create": {
        const res = runTool("notes_create", {
          title: flags.title || pos.slice(1).join(" "),
          text: flags.text || "",
          folderId: flags.folder || undefined,
        });
        process.stdout.write(`${JSON.stringify(res)}\n`);
        return 0;
      }
      case "rm":
      case "delete": {
        const parsed = parseNoteRef(pos[1] || "");
        if (!parsed.noteId) throw new Error("Missing noteId to delete");
        const state = readNotesState();
        const target = state.notes.find((n) => n.id === parsed.noteId);
        if (!target) throw new Error(`Note not found: ${parsed.noteId}`);
        backupNoteBeforeMcpWrite(target, flags.forever ? "cli_purge_note" : "cli_trash_note");
        const nextNotes = flags.forever
          ? state.notes.filter((n) => n.id !== parsed.noteId)
          : state.notes.map((n) =>
              n.id === parsed.noteId ? { ...n, deletedAt: Date.now(), pinned: false } : n,
            );
        writeAtomic(STATE_FILE, JSON.stringify({ folders: state.folders, notes: nextNotes }, null, 2));
        process.stdout.write(
          `${JSON.stringify({ ok: true, deletedNoteId: parsed.noteId, permanent: Boolean(flags.forever) })}\n`,
        );
        return 0;
      }
      case "restore": {
        const parsed = parseNoteRef(pos[1] || "");
        if (!parsed.noteId) throw new Error("Missing noteId to restore");
        const state = readNotesState();
        const target = state.notes.find((n) => n.id === parsed.noteId);
        if (!target) throw new Error(`Note not found: ${parsed.noteId}`);
        const nextNotes = state.notes.map((n) => {
          if (n.id !== parsed.noteId) return n;
          const copy = { ...n };
          delete copy.deletedAt;
          return { ...copy, updatedAt: Date.now() };
        });
        writeAtomic(STATE_FILE, JSON.stringify({ folders: state.folders, notes: nextNotes }, null, 2));
        process.stdout.write(`${JSON.stringify({ ok: true, restoredNoteId: parsed.noteId })}\n`);
        return 0;
      }
      case "trash": {
        const res = runTool("list_notes", { includeDeleted: true });
        const trashed = res.notes.filter((n) => Boolean(n.deletedAt));
        if (flags.json) {
          process.stdout.write(`${JSON.stringify({ count: trashed.length, notes: trashed }, null, 2)}\n`);
          return 0;
        }
        if (trashed.length === 0) {
          process.stdout.write("Trash is empty.\n");
          return 0;
        }
        for (const n of trashed) {
          process.stdout.write(`${n.id}  [trashed]  ${n.title}\n`);
        }
        return 0;
      }
      case "edit": {
        const refArg = pos[1] || "";
        if (flags.under) {
          const parsed = parseNoteRef(refArg);
          const res = runTool("notes_append_under_heading", {
            noteId: parsed.noteId || undefined,
            heading: flags.under,
            text: flags.text || flags.append || "",
            bullet: Boolean(flags.bullet),
            prepend: Boolean(flags.prepend),
          });
          process.stdout.write(`${JSON.stringify(res)}\n`);
          return 0;
        }
        const res = editSingleBlockInNote({
          ref: refArg,
          text: flags.text,
          append: flags.append,
          remove: Boolean(flags.delete),
          bullet: Boolean(flags.bullet),
        });
        process.stdout.write(`${JSON.stringify(res)}\n`);
        return 0;
      }
      case "history": {
        const parsed = parseNoteRef(pos[1] || "");
        const res = runTool("notes_history", {
          noteId: parsed.noteId || undefined,
          diffWithVersionId: flags.diff || undefined,
          limit: flags.limit ? Number(flags.limit) : 10,
        });
        if (flags.json || flags.diff) {
          process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
          return 0;
        }
        for (const v of res.versions) {
          process.stdout.write(`${v.id}  ${new Date(v.ts).toISOString()}  [${v.source}]  ${v.blockCount}blk  ${v.label || v.title}\n`);
        }
        return 0;
      }
      default:
        throw new Error(`Unknown command: ${cmd} (run --help)`);
    }
  } catch (err) {
    process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  }
}

if (process.argv[2] === "--cli") {
  const code = runCli(process.argv.slice(3));
  // A write is in the complete history only once recordHistory has run, so do not exit before it.
  historyQueue.then(() => process.exit(code));
} else {
  process.stdin.on("data", (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    drainBuffer();
  });

  process.stdin.on("end", () => {
    if (buf.length > 0) {
      const rest = buf.toString("utf8").trim();
      if (rest.startsWith("{")) {
        try {
          handleRequest(JSON.parse(rest));
        } catch {
          // ignore trailing partial frame
        }
      }
    }
  });
}
