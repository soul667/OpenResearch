import { normalizeKnowledgeNote, type KnowledgeNote } from "./notesStore";
import { pruneBlockDefaults } from "./blockActionHelpers";

type PendingNoteEdit = { baseline: KnowledgeNote | null; draft: KnowledgeNote };
export type PendingNoteEdits = Map<string, PendingNoteEdit>;

const STORAGE_KEY = "openresearch-pending-note-edits-v1";

export function loadPendingNoteEdits(): PendingNoteEdits {
  const edits: PendingNoteEdits = new Map();
  try {
    const data: unknown = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "[]");
    if (!Array.isArray(data)) return edits;
    for (const entry of data) {
      const draft = normalizeKnowledgeNote(entry?.draft);
      const baseline = entry?.baseline === null ? null : normalizeKnowledgeNote(entry?.baseline);
      if (draft && (entry?.baseline === null || baseline?.id === draft.id)) {
        edits.set(draft.id, { draft, baseline });
      }
    }
  } catch {
    // Private browsing and storage quota can disable tab-local recovery.
  }
  return edits;
}

export function storePendingNoteEdits(edits: PendingNoteEdits): void {
  try {
    if (edits.size === 0) {
      sessionStorage.removeItem(STORAGE_KEY);
      return;
    }
    const compact = (note: KnowledgeNote) => ({ ...note, blocks: note.blocks.map(pruneBlockDefaults) });
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(edits.values(), ({ baseline, draft }) => ({
      baseline: baseline && compact(baseline),
      draft: compact(draft),
    }))));
  } catch {
    // The live draft stays in memory while the tab is open.
  }
}

export function restorePendingNoteEdits(
  edits: PendingNoteEdits,
  baseline: readonly KnowledgeNote[],
  local: readonly KnowledgeNote[],
): { baseline: readonly KnowledgeNote[]; local: readonly KnowledgeNote[] } {
  if (edits.size === 0) return { baseline, local };
  return {
    baseline: [
      ...baseline.filter((note) => !edits.has(note.id)),
      ...Array.from(edits.values()).flatMap((edit) => edit.baseline ? [edit.baseline] : []),
    ],
    local: [
      ...local.filter((note) => !edits.has(note.id)),
      ...Array.from(edits.values(), (edit) => edit.draft),
    ],
  };
}
