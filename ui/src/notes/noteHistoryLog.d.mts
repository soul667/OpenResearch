export interface NoteHistoryEntry {
  /** Counts from the first save ever, so it never changes. */
  index: number;
  /** Names this save: `pageAt(hash)` returns the note as it was right after it. */
  hash: string;
  /** Milliseconds, to the second. */
  ts: number;
  source: string;
  label?: string;
}

export interface NoteHistoryStats {
  /** The saves, whatever kind of row holds them. */
  changes: number;
  rows: number;
  fileBytes: number;
  unpackedRows: number;
  unpackedBytes: number;
  packedBytes: number;
}

export interface NoteHistoryLog {
  readonly file: string;
  /** Records the note as it was just written; a note that equals the last recorded one gets no row,
   *  or the label on its last save when `mark` is set. Resolves to the save's hash, or null. */
  record(
    note: unknown,
    options?: { ts?: number; source?: string; label?: string; mark?: boolean },
  ): { hash: string } | null;
  /** The saves newest first: the `limit` saves before the save number `before`, or the newest ones. */
  entries(options?: { before?: number; offset?: number; limit?: number }): { total: number; entries: NoteHistoryEntry[] };
  /** The note as it was right after the save named by `hash`, without its save time. */
  pageAt(hash: string): Record<string, unknown> | null;
  stats(): NoteHistoryStats;
  shouldCompact(): boolean;
  /** Folds every row into one; returns how long it took in milliseconds. */
  compact(): number;
  close(): void;
}

/** Opens the history of one note in `file`, creating it on first use. */
export function openNoteHistoryLog(
  file: string,
  options?: { readOnly?: boolean },
): Promise<NoteHistoryLog>;
