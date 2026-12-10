import { createContext } from "react";
import type { HarnessId } from "../api";
import type { UpdateTaskIssues } from "./bugLedgerModel";
import type { UpdatePaperItems } from "./paperListModel";
import type { TabOpenIntent } from "../tabPreview";

export type NotesOpenFileHandler = (
  path: string,
  sessionId?: string,
  line?: number,
  exp?: string,
  ref?: string,
  intent?: TabOpenIntent,
) => void;

export type FloatingDockItem =
  | {
      id: string;
      kind: "widget";
      title: string;
      icon?: string;
      componentId: string;
      propsJson: string;
      sourceNoteId?: string;
      sourceBlockId?: string;
      onPatchProps?: (patch: Record<string, unknown>) => void;
    }
  | {
      id: string;
      kind: "chat";
      title: string;
      sessionId: string;
      projectId: string;
      sourceNoteId?: string;
      sourceBlockId?: string;
    }
  | {
      id: string;
      kind: "paper";
      title: string;
      paperId: string;
      url: string;
      pdfUrl?: string;
      authors?: string;
      sourceNoteId?: string;
      sourceBlockId?: string;
    }
  | {
      id: string;
      kind: "webclip";
      title: string;
      url: string;
      domainLabel: string;
      contentMarkdown: string;
      sourceNoteId?: string;
      sourceBlockId?: string;
    }
  | {
      id: string;
      kind: "media";
      title: string;
      mediaKind: "image" | "video" | "social";
      src: string;
      linkUrl?: string;
      platform?: string;
      summary?: string;
      sourceNoteId?: string;
      sourceBlockId?: string;
    };

export interface NotesEmbeddedBranch {
  sessionId: string;
  projectId: string;
  title: string;
}

export interface NotesHostContextValue {
  currentProjectId: string | null;
  currentSessionId: string | null;
  currentNoteId?: string | null;
  preferredHarness: HarnessId | null;
  preferredModel: string | null;
  onOpenSession?: (sessionId: string, projectId?: string) => void;
  onOpenFile?: NotesOpenFileHandler;
  onPinFloatingItem?: (item: FloatingDockItem) => void;
  floatingItemIds?: ReadonlySet<string>;
  publishEmbeddedBranch?: (noteId: string, branch: NotesEmbeddedBranch) => () => void;
  getEmbeddedBranch?: (noteId: string) => NotesEmbeddedBranch | undefined;
  onUpdateTaskIssues?: (blockId: string, update: UpdateTaskIssues) => void;
  onUpdatePaperItems?: (blockId: string, update: UpdatePaperItems) => void;
}

export const NotesHostContext = createContext<NotesHostContextValue>({
  currentProjectId: null,
  currentSessionId: null,
  currentNoteId: null,
  preferredHarness: null,
  preferredModel: null,
});

export interface SidebarFileTarget {
  path: string;
  sessionId?: string;
  line?: number;
  exp?: string;
  ref?: string;
}

export interface ResolvedSidebarFile {
  path: string;
  source: "repo" | "artifacts" | "abs";
  sessionId?: string;
}

/**
 * Resolve a raw file path (from a `file://` link in a note or a chat file chip)
 * into a `FileViewer` source + path tuple without leaving the Notes workspace.
 */
export function resolveSidebarFileTarget(
  rawPath: string,
  sessionId?: string,
  hasProject = true,
): ResolvedSidebarFile {
  const trimmed = rawPath.trim();
  if (trimmed.startsWith("artifacts/")) {
    const rel = trimmed.slice("artifacts/".length).replace(/^\/+/, "");
    return { path: rel || trimmed, source: hasProject ? "artifacts" : "abs", sessionId };
  }
  if (
    trimmed.startsWith("/") ||
    trimmed === "~" ||
    trimmed.startsWith("~/") ||
    /^[a-zA-Z]:[\\/]/.test(trimmed)
  ) {
    return { path: trimmed, source: "abs", sessionId };
  }
  return { path: trimmed, source: hasProject ? "repo" : "abs", sessionId };
}
