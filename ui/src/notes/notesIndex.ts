import type { KnowledgeNote, NoteBlockLike } from "./notesStore.ts";

export const INTERNAL_NOTE_URL_PREFIX = "orx-note://";

export interface ParsedWikiLink {
  target: string;
  anchor: string;
  display: string;
}

export interface NoteLinkRef {
  sourceNoteId: string;
  sourceTitle: string;
  sourceBlockId: string;
  targetNoteId: string | null;
  raw: string;
  anchor: string;
  display: string;
  context: string;
}

export interface BacklinkGroup {
  sourceNoteId: string;
  sourceTitle: string;
  folderId: string | null;
  count: number;
  refs: NoteLinkRef[];
}

export interface UnlinkedMention {
  sourceNoteId: string;
  sourceTitle: string;
  sourceBlockId: string;
  context: string;
}

export interface NoteTaskItem {
  noteId: string;
  noteTitle: string;
  blockId: string;
  text: string;
  checked: boolean;
}

export interface NoteIndexEntry {
  noteId: string;
  title: string;
  folderId: string | null;
  tags: string[];
  headings: Array<{ text: string; level: number; blockId: string }>;
  blocks: Record<string, { plainText: string; type: string }>;
  rawLinks: Array<{
    sourceBlockId: string;
    noteId: string;
    raw: string;
    anchor: string;
    display: string;
    context: string;
  }>;
  tasks: NoteTaskItem[];
  updatedAt: number;
  blocksRef: readonly NoteBlockLike[];
}

export interface NotesIndex {
  version: 1;
  generatedAt: number;
  entries: Record<string, NoteIndexEntry>;
  resolved: Record<string, Record<string, number>>;
  unresolved: Record<string, Record<string, number>>;
  backlinks: Record<string, BacklinkGroup[]>;
  outgoing: Record<string, NoteLinkRef[]>;
  orphans: string[];
  deadends: string[];
  tasks: NoteTaskItem[];
}

export interface NotesGraphNode {
  id: string;
  label: string;
  unresolved: boolean;
  degree: number;
  isCenter: boolean;
}

export interface NotesGraphEdge {
  id: string;
  source: string;
  target: string;
  weight: number;
  unresolved: boolean;
}

const WIKI_LINK_RE = /\[\[([^\[\]\n]+)\]\]/g;

/** Parse `Target#Anchor|Display` (Obsidian wikilink syntax). */
export function parseWikiLinkSpec(rawInner: string): ParsedWikiLink {
  const clean = rawInner.trim();
  const pipeIdx = clean.indexOf("|");
  const pathPart = (pipeIdx >= 0 ? clean.slice(0, pipeIdx) : clean).trim();
  const display = pipeIdx >= 0 ? clean.slice(pipeIdx + 1).trim() : "";
  const hashIdx = pathPart.indexOf("#");
  const target = (hashIdx >= 0 ? pathPart.slice(0, hashIdx) : pathPart).trim();
  const anchor = hashIdx >= 0 ? pathPart.slice(hashIdx + 1).trim() : "";
  return { target, anchor, display };
}

type NoteDestination = Pick<KnowledgeNote, "id" | "title" | "folderId">;

function noteLinkIdCandidate(trimmed: string): string {
  return trimmed.startsWith(INTERNAL_NOTE_URL_PREFIX)
    ? trimmed.slice(INTERNAL_NOTE_URL_PREFIX.length).trim()
    : trimmed;
}

function preferExactTitleMatch<T extends NoteDestination>(matches: readonly T[], sourceFolderId: string | null): T | null {
  let best: T | null = null;
  for (const match of matches) {
    const sameFolder = match.folderId === sourceFolderId;
    const bestSameFolder = best?.folderId === sourceFolderId;
    if (!best || (sameFolder === bestSameFolder ? match.id.localeCompare(best.id) < 0 : sameFolder)) {
      best = match;
    }
  }
  return best;
}

/**
 * Obsidian-inspired link destination resolver adapted to `KnowledgeNote`:
 * 1. Exact `noteId` match (with `orx-note://` stripped)
 * 2. Exact case-insensitive `title` match (preferring same `folderId`)
 * 3. Prefix/contains fallback when unambiguous (preferring same `folderId`)
 */
export function resolveNoteLink(
  rawTarget: string,
  notes: readonly Pick<KnowledgeNote, "id" | "title" | "folderId">[],
  sourceFolderId: string | null = null,
): Pick<KnowledgeNote, "id" | "title" | "folderId"> | null {
  const trimmed = rawTarget.trim();
  if (!trimmed) return null;

  const idCandidate = noteLinkIdCandidate(trimmed);

  const byId = notes.find((n) => n.id === idCandidate);
  if (byId) return byId;

  const targetLower = trimmed.toLowerCase();
  const exactMatch = preferExactTitleMatch(
    notes.filter((n) => (n.title || "").trim().toLowerCase() === targetLower),
    sourceFolderId,
  );
  if (exactMatch) return exactMatch;
  return resolvePartialTitle(targetLower, notes, sourceFolderId);
}

function resolvePartialTitle<T extends NoteDestination>(
  targetLower: string,
  notes: readonly T[],
  sourceFolderId: string | null,
): T | null {
  const suffixMatches = notes.filter((n) => {
    const t = (n.title || "").trim().toLowerCase();
    return t.length > 0 && (t.startsWith(targetLower) || t.endsWith(targetLower));
  });
  if (suffixMatches.length === 1) return suffixMatches[0];
  if (suffixMatches.length > 1) {
    const sameFolder = suffixMatches.filter((n) => n.folderId === sourceFolderId);
    if (sameFolder.length === 1) return sameFolder[0];
  }
  return null;
}

function extractInlineText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((item) => {
      if (!item || typeof item !== "object") return "";
      const obj = item as Record<string, unknown>;
      if (obj.type === "noteLink" && obj.props && typeof obj.props === "object") {
        const p = obj.props as Record<string, unknown>;
        return String(p.display || p.raw || p.noteId || "");
      }
      if (obj.type === "inlineMath" && obj.props && typeof obj.props === "object") {
        return String((obj.props as Record<string, unknown>).latex ?? "");
      }
      if (obj.type === "paperCitation" && obj.props && typeof obj.props === "object") {
        const p = obj.props as Record<string, unknown>;
        return String(p.title || p.paperId || "");
      }
      if (typeof obj.text === "string") return obj.text;
      if (Array.isArray(obj.content)) return extractInlineText(obj.content);
      return "";
    })
    .join("");
}

function buildNoteEntry(note: KnowledgeNote): NoteIndexEntry {
  const title = (note.title || "未命名笔记").trim();
  const headings: NoteIndexEntry["headings"] = [];
  const blocks: NoteIndexEntry["blocks"] = {};
  const rawLinks: NoteIndexEntry["rawLinks"] = [];
  const tasks: NoteTaskItem[] = [];

  const collectFromInline = (content: unknown, blockId: string, context: string) => {
    if (typeof content === "string") {
      WIKI_LINK_RE.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = WIKI_LINK_RE.exec(content)) !== null) {
        const parsed = parseWikiLinkSpec(match[1]);
        if (!parsed.target) continue;
        rawLinks.push({
          sourceBlockId: blockId,
          noteId: "",
          raw: parsed.target,
          anchor: parsed.anchor,
          display: parsed.display,
          context,
        });
      }
      return;
    }
    if (!Array.isArray(content)) return;
    for (const item of content) {
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      if (obj.type === "noteLink" && obj.props && typeof obj.props === "object") {
        const p = obj.props as Record<string, unknown>;
        const targetId = typeof p.noteId === "string" ? p.noteId.trim() : "";
        const raw = typeof p.raw === "string" ? p.raw.trim() : "";
        if (targetId || raw) {
          rawLinks.push({
            sourceBlockId: blockId,
            noteId: targetId,
            raw: raw || targetId,
            anchor: typeof p.anchor === "string" ? p.anchor.trim() : "",
            display: typeof p.display === "string" ? p.display.trim() : "",
            context,
          });
        }
      } else if (obj.type === "link" && typeof obj.href === "string") {
        const href = obj.href.trim();
        if (href.startsWith(INTERNAL_NOTE_URL_PREFIX)) {
          const targetId = href.slice(INTERNAL_NOTE_URL_PREFIX.length).trim();
          const label = extractInlineText(obj.content).replace(/^@+/, "").trim();
          if (targetId) {
            rawLinks.push({
              sourceBlockId: blockId,
              noteId: targetId,
              raw: label || targetId,
              anchor: "",
              display: label,
              context,
            });
          }
        }
      } else if (typeof obj.text === "string" && obj.text.includes("[[")) {
        collectFromInline(obj.text, blockId, context);
      } else if (Array.isArray(obj.content)) {
        collectFromInline(obj.content, blockId, context);
      }
    }
  };

  const walk = (list: readonly NoteBlockLike[]) => {
    for (const b of list) {
      if (!b || typeof b !== "object") continue;
      const blockId = String(b.id || "");
      const plainText = extractInlineText(b.content).trim();
      const context = plainText.slice(0, 140);
      if (blockId && plainText) {
        blocks[blockId] = { plainText, type: b.type ?? "paragraph" };
      }
      if (b.type === "heading" && plainText) {
        headings.push({
          text: plainText,
          level: Math.min(6, Math.max(1, Number(b.props?.level ?? 2))),
          blockId,
        });
      }
      if (b.type === "checkListItem" && plainText) {
        tasks.push({
          noteId: note.id,
          noteTitle: title,
          blockId,
          text: plainText,
          checked: Boolean(b.props?.checked),
        });
      }
      collectFromInline(b.content, blockId, context);
      if (Array.isArray(b.children) && b.children.length > 0) {
        walk(b.children);
      }
    }
  };

  walk(note.blocks ?? []);

  return {
    noteId: note.id,
    title,
    folderId: note.folderId ?? null,
    tags: Array.isArray(note.tags) ? [...note.tags] : [],
    headings,
    blocks,
    rawLinks,
    tasks,
    updatedAt: note.updatedAt ?? 0,
    blocksRef: note.blocks ?? [],
  };
}

/**
 * Incrementally build the whole-vault Notes knowledge index:
 * reuses unchanged note entries when `updatedAt`, `title`, `folderId`, and `blocks` reference match.
 */
export function buildNotesIndex(
  allNotes: readonly KnowledgeNote[],
  prevIndex?: NotesIndex | null,
): NotesIndex {
  const notes = allNotes.filter((n) => !n.deletedAt);
  const entries: Record<string, NoteIndexEntry> = {};
  const tasks: NoteTaskItem[] = [];

  for (const note of notes) {
    const prev = prevIndex?.entries[note.id];
    const reusable =
      prev &&
      prev.updatedAt === (note.updatedAt ?? 0) &&
      prev.title === (note.title || "未命名笔记").trim() &&
      prev.folderId === (note.folderId ?? null) &&
      prev.blocksRef === (note.blocks ?? []);
    const entry = reusable ? prev : buildNoteEntry(note);
    entries[note.id] = entry;
    if (entry.tasks.length > 0) tasks.push(...entry.tasks);
  }

  const noteStubs = notes.map((n) => ({
    id: n.id,
    title: n.title || "未命名笔记",
    folderId: n.folderId ?? null,
  }));
  const noteById = new Map(noteStubs.map((n) => [n.id, n]));

  // Reuse exact lookups across the graph, and rebuild them from current titles and folders.
  const firstNoteById = new Map<string, (typeof noteStubs)[number]>();
  const notesByTitle = new Map<string, typeof noteStubs>();
  const resolveRawLink = (raw: string, sourceFolderId: string | null) => {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (notesByTitle.size === 0) {
      for (const note of noteStubs) {
        if (!firstNoteById.has(note.id)) firstNoteById.set(note.id, note);
        const title = note.title.trim().toLowerCase();
        const matches = notesByTitle.get(title);
        if (matches) matches.push(note);
        else notesByTitle.set(title, [note]);
      }
    }
    const byId = firstNoteById.get(noteLinkIdCandidate(trimmed));
    if (byId) return byId;
    const title = trimmed.toLowerCase();
    const matches = notesByTitle.get(title);
    return matches ? preferExactTitleMatch(matches, sourceFolderId) : resolvePartialTitle(title, noteStubs, sourceFolderId);
  };

  const resolved: Record<string, Record<string, number>> = {};
  const unresolved: Record<string, Record<string, number>> = {};
  const outgoing: Record<string, NoteLinkRef[]> = {};
  const backlinkMap = new Map<string, Map<string, BacklinkGroup>>();
  const incomingCounts = new Map<string, number>();

  for (const note of notes) {
    const entry = entries[note.id];
    if (entry.rawLinks.length === 0) {
      outgoing[note.id] = [];
      continue;
    }
    const resMap: Record<string, number> = {};
    const unresMap: Record<string, number> = {};
    const outRefs: NoteLinkRef[] = [];

    // Map blockId -> live title rewrites for renamed noteLink targets in this note
    const liveBlockContexts = new Map<string, string>();
    const targets = entry.rawLinks.map((rl) => {
      const target = (rl.noteId ? noteById.get(rl.noteId) : null) ?? resolveRawLink(rl.raw, entry.folderId);
      if (target && rl.raw && target.title && rl.raw !== target.title && (!rl.display || rl.display === rl.raw)) {
        const cur = liveBlockContexts.get(rl.sourceBlockId) ?? rl.context;
        if (cur.includes(rl.raw)) {
          liveBlockContexts.set(rl.sourceBlockId, cur.split(rl.raw).join(target.title));
        }
      }
      return target;
    });

    for (const [index, rl] of entry.rawLinks.entries()) {
      const target = targets[index];

      const ref: NoteLinkRef = {
        sourceNoteId: note.id,
        sourceTitle: entry.title,
        sourceBlockId: rl.sourceBlockId,
        targetNoteId: target ? target.id : null,
        raw: rl.raw,
        anchor: rl.anchor,
        display: (rl.display && rl.display !== rl.raw ? rl.display : "") || (target ? target.title : rl.raw),
        context: liveBlockContexts.get(rl.sourceBlockId) ?? rl.context,
      };
      outRefs.push(ref);

      if (target) {
        resMap[target.id] = (resMap[target.id] ?? 0) + 1;
        if (target.id !== note.id) {
          incomingCounts.set(target.id, (incomingCounts.get(target.id) ?? 0) + 1);
        }
        let targetGroups = backlinkMap.get(target.id);
        if (!targetGroups) {
          targetGroups = new Map();
          backlinkMap.set(target.id, targetGroups);
        }
        let grp = targetGroups.get(note.id);
        if (!grp) {
          grp = {
            sourceNoteId: note.id,
            sourceTitle: entry.title,
            folderId: entry.folderId,
            count: 0,
            refs: [],
          };
          targetGroups.set(note.id, grp);
        }
        grp.count += 1;
        grp.refs.push(ref);
      } else {
        const key = rl.raw.trim();
        if (key) unresMap[key] = (unresMap[key] ?? 0) + 1;
      }
    }

    if (Object.keys(resMap).length > 0) resolved[note.id] = resMap;
    if (Object.keys(unresMap).length > 0) unresolved[note.id] = unresMap;
    outgoing[note.id] = outRefs;
  }

  const backlinks: Record<string, BacklinkGroup[]> = {};
  for (const [targetId, groupsMap] of backlinkMap) {
    backlinks[targetId] = Array.from(groupsMap.values()).sort((a, b) => b.count - a.count);
  }

  const orphans: string[] = [];
  const deadends: string[] = [];
  for (const note of notes) {
    const outTargets = Object.keys(resolved[note.id] ?? {}).filter((tid) => tid !== note.id);
    const inCount = incomingCounts.get(note.id) ?? 0;
    if (outTargets.length === 0) deadends.push(note.id);
    if (outTargets.length === 0 && inCount === 0) orphans.push(note.id);
  }

  return {
    version: 1,
    generatedAt: Date.now(),
    entries,
    resolved,
    unresolved,
    backlinks,
    outgoing,
    orphans,
    deadends,
    tasks,
  };
}

/** Find plain-text mentions of `targetNote.title` in other notes that are NOT yet linked. */
export function findUnlinkedMentions(
  targetNote: Pick<KnowledgeNote, "id" | "title">,
  index: NotesIndex,
  limit = 40,
): UnlinkedMention[] {
  const needle = (targetNote.title || "").trim().toLowerCase();
  if (needle.length < 2) return [];
  const results: UnlinkedMention[] = [];

  for (const entry of Object.values(index.entries)) {
    if (entry.noteId === targetNote.id) continue;
    const linkedBlockIds = new Set(
      (index.outgoing[entry.noteId] ?? [])
        .filter((r) => r.targetNoteId === targetNote.id)
        .map((r) => r.sourceBlockId),
    );
    for (const [blockId, blk] of Object.entries(entry.blocks)) {
      if (linkedBlockIds.has(blockId)) continue;
      if (blk.plainText.toLowerCase().includes(needle)) {
        results.push({
          sourceNoteId: entry.noteId,
          sourceTitle: entry.title,
          sourceBlockId: blockId,
          context: blk.plainText.slice(0, 140),
        });
        if (results.length >= limit) return results;
      }
    }
  }
  return results;
}

/**
 * Build global or local-BFS knowledge graph nodes & edges directly from `NotesIndex`.
 * When `centerNoteId` is provided, traverses `depth` undirected hops from the active note.
 */
export function buildKnowledgeGraph(
  index: NotesIndex,
  opts: { centerNoteId?: string | null; depth?: number; includeUnresolved?: boolean } = {},
): { nodes: NotesGraphNode[]; edges: NotesGraphEdge[] } {
  const includeUnresolved = opts.includeUnresolved ?? true;
  const allNoteIds = Object.keys(index.entries);
  const undirectedAdj = new Map<string, Set<string>>();

  const addAdj = (a: string, b: string) => {
    if (a === b) return;
    if (!undirectedAdj.has(a)) undirectedAdj.set(a, new Set());
    if (!undirectedAdj.has(b)) undirectedAdj.set(b, new Set());
    undirectedAdj.get(a)!.add(b);
    undirectedAdj.get(b)!.add(a);
  };

  for (const [src, targets] of Object.entries(index.resolved)) {
    for (const dst of Object.keys(targets)) {
      addAdj(src, dst);
    }
  }

  let visibleIds: Set<string>;
  if (opts.centerNoteId && index.entries[opts.centerNoteId]) {
    const maxDepth = Math.max(1, Math.min(3, opts.depth ?? 1));
    visibleIds = new Set([opts.centerNoteId]);
    let frontier = [opts.centerNoteId];
    for (let d = 0; d < maxDepth; d += 1) {
      const next: string[] = [];
      for (const cur of frontier) {
        for (const nb of undirectedAdj.get(cur) ?? []) {
          if (!visibleIds.has(nb)) {
            visibleIds.add(nb);
            next.push(nb);
          }
        }
      }
      frontier = next;
    }
  } else {
    visibleIds = new Set(allNoteIds);
  }

  const edges: NotesGraphEdge[] = [];
  const degreeMap = new Map<string, number>();
  const unresolvedNodes = new Map<string, string>();

  for (const src of visibleIds) {
    const res = index.resolved[src] ?? {};
    for (const [dst, weight] of Object.entries(res)) {
      if (src === dst || !visibleIds.has(dst)) continue;
      edges.push({ id: `${src}->${dst}`, source: src, target: dst, weight, unresolved: false });
      degreeMap.set(src, (degreeMap.get(src) ?? 0) + 1);
      degreeMap.set(dst, (degreeMap.get(dst) ?? 0) + 1);
    }
    if (includeUnresolved) {
      const unres = index.unresolved[src] ?? {};
      for (const [raw, weight] of Object.entries(unres)) {
        const uid = `unresolved:${raw.toLowerCase()}`;
        unresolvedNodes.set(uid, raw);
        edges.push({ id: `${src}->${uid}`, source: src, target: uid, weight, unresolved: true });
        degreeMap.set(src, (degreeMap.get(src) ?? 0) + 1);
        degreeMap.set(uid, (degreeMap.get(uid) ?? 0) + 1);
      }
    }
  }

  const nodes: NotesGraphNode[] = [];
  for (const nid of visibleIds) {
    const entry = index.entries[nid];
    if (!entry) continue;
    nodes.push({
      id: nid,
      label: entry.title,
      unresolved: false,
      degree: degreeMap.get(nid) ?? 0,
      isCenter: nid === opts.centerNoteId,
    });
  }
  for (const [uid, raw] of unresolvedNodes) {
    nodes.push({
      id: uid,
      label: raw,
      unresolved: true,
      degree: degreeMap.get(uid) ?? 1,
      isCenter: false,
    });
  }

  return { nodes, edges };
}
