import { extractBlockShortPreview } from "./blockActionHelpers.ts";
import type { KnowledgeNote, NoteBlockLike } from "./notesStore.ts";

export interface RankedNoteSearchHit {
  note: KnowledgeNote;
  score: number;
  matchedBlockId: string | null;
  matchField: "title" | "tag" | "prop" | "block" | "recent";
  snippet: string | null;
}

const CJK_RUN_RE = /[\u4e00-\u9fff]+/g;
const LATIN_WORD_RE = /[a-z0-9_#-]+/gi;

let cachedZhSegmenter: Intl.Segmenter | null | undefined;
function getZhSegmenter(): Intl.Segmenter | null {
  if (cachedZhSegmenter !== undefined) return cachedZhSegmenter;
  try {
    cachedZhSegmenter =
      typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
        ? new Intl.Segmenter("zh-CN", { granularity: "word" })
        : null;
  } catch {
    cachedZhSegmenter = null;
  }
  return cachedZhSegmenter;
}

/**
 * CJK-aware search query tokenizer: uses `Intl.Segmenter("zh-CN")` when available
 * plus CJK bigrams & ASCII tokens so Chinese compound phrases match accurately.
 */
export function tokenizeSearchQuery(rawQuery: string): string[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return [];
  const tokens = new Set<string>();
  const seg = getZhSegmenter();
  if (seg) {
    for (const part of seg.segment(q)) {
      if (part.isWordLike) {
        const w = part.segment.trim();
        if (w) tokens.add(w);
      }
    }
  }
  for (const m of q.match(LATIN_WORD_RE) ?? []) {
    tokens.add(m);
  }
  for (const run of q.match(CJK_RUN_RE) ?? []) {
    if (run.length <= 2) {
      tokens.add(run);
    } else {
      for (let i = 0; i < run.length - 1; i += 1) {
        tokens.add(run.slice(i, i + 2));
      }
    }
  }
  return Array.from(tokens).filter(Boolean);
}

function collectBlockSnippets(
  blocks: readonly NoteBlockLike[],
  out: Array<{ blockId: string; text: string }>,
): void {
  for (const b of blocks) {
    if (!b || typeof b !== "object") continue;
    const text = extractBlockShortPreview(b, 180);
    if (text && b.id) out.push({ blockId: b.id, text });
    if (Array.isArray(b.children) && b.children.length > 0) {
      collectBlockSnippets(b.children, out);
    }
  }
}

/**
 * Ranked multi-field search with CJK tokenization, exact/prefix title boosting,
 * database property matching, recency decay, and exact `matchedBlockId` jump target.
 */
export function searchNotesRanked(
  notes: readonly KnowledgeNote[],
  rawQuery: string,
  opts?: {
    limit?: number;
    tagFilter?: string | null;
    includeDeleted?: boolean;
    now?: number;
  },
): RankedNoteSearchHit[] {
  const now = opts?.now ?? Date.now();
  const limit = opts?.limit ?? 30;
  const q = rawQuery.trim().toLowerCase();
  const tokens = tokenizeSearchQuery(q);
  const candidates = notes.filter((n) => {
    if (!opts?.includeDeleted && n.deletedAt) return false;
    if (opts?.tagFilter && !(n.tags ?? []).includes(opts.tagFilter)) return false;
    return true;
  });

  if (!q) {
    return [...candidates]
      .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.updatedAt - a.updatedAt)
      .slice(0, limit)
      .map((note) => ({
        note,
        score: note.pinned ? 2 : 1,
        matchedBlockId: null,
        matchField: "recent" as const,
        snippet: note.blocks[0] ? extractBlockShortPreview(note.blocks[0], 72) : null,
      }));
  }

  const hits: RankedNoteSearchHit[] = [];
  for (const note of candidates) {
    const titleLow = (note.title || "未命名笔记").toLowerCase();
    const tagsLow = (note.tags ?? []).map((t) => t.toLowerCase());
    const propText = note.props
      ? Object.values(note.props)
          .filter((v) => v !== null && v !== undefined && v !== "")
          .map(String)
          .join(" ")
          .toLowerCase()
      : "";

    let score = 0;
    let matchField: RankedNoteSearchHit["matchField"] = "block";
    let matchedBlockId: string | null = null;
    let snippet: string | null = null;

    // 1. Direct phrase match (highest weight)
    if (titleLow === q) {
      score += 120;
      matchField = "title";
    } else if (titleLow.startsWith(q)) {
      score += 85;
      matchField = "title";
    } else if (titleLow.includes(q)) {
      score += 60;
      matchField = "title";
    }

    if (tagsLow.some((t) => t.includes(q))) {
      score += 36;
      if (score <= 36) matchField = "tag";
      snippet = `#${(note.tags ?? []).join(" #")}`;
    }

    if (propText && propText.includes(q)) {
      score += 28;
      if (matchField === "block") matchField = "prop";
    }

    // 2. Block-level search (returns exact blockId for jump-to-block!)
    const blockSnippets: Array<{ blockId: string; text: string }> = [];
    collectBlockSnippets(note.blocks ?? [], blockSnippets);

    for (const bs of blockSnippets) {
      const low = bs.text.toLowerCase();
      if (low.includes(q)) {
        score += 34;
        if (!matchedBlockId) {
          matchedBlockId = bs.blockId;
          snippet = bs.text.slice(0, 120);
        }
        break;
      }
    }

    // 3. Multi-token CJK/ASCII partial coverage scoring
    if (tokens.length > 1) {
      let matchedTokens = 0;
      const joinedDoc = `${titleLow} ${tagsLow.join(" ")} ${propText} ${blockSnippets.map((b) => b.text.toLowerCase()).join(" ")}`;
      for (const tok of tokens) {
        if (titleLow.includes(tok)) {
          score += 14;
          matchedTokens += 1;
        } else if (joinedDoc.includes(tok)) {
          score += 6;
          matchedTokens += 1;
        }
      }
      if (matchedTokens === tokens.length) {
        score += 18;
      }
      if (!matchedBlockId && matchedTokens > 0) {
        const bestBlk = blockSnippets.find((b) =>
          tokens.some((tok) => b.text.toLowerCase().includes(tok)),
        );
        if (bestBlk) {
          matchedBlockId = bestBlk.blockId;
          snippet = bestBlk.text.slice(0, 120);
        }
      }
    }

    if (score <= 0) continue;

    // Recency boost (up to +10 for notes edited within 7 days) + pinned bonus
    const ageDays = Math.max(0, (now - (note.updatedAt || 0)) / 86_400_000);
    const recencyBoost = Math.max(0, 10 - ageDays * 1.2);
    score += recencyBoost + (note.pinned ? 4 : 0);

    hits.push({
      note,
      score,
      matchedBlockId,
      matchField,
      snippet: snippet ?? (blockSnippets[0]?.text.slice(0, 100) ?? null),
    });
  }

  hits.sort((a, b) => b.score - a.score || b.note.updatedAt - a.note.updatedAt);
  return hits.slice(0, limit);
}
