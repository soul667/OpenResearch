import { lazy, Suspense, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { filterSuggestionItems } from "@blocknote/core";
import { SuggestionMenu, VALID_LINK_PROTOCOLS } from "@blocknote/core/extensions";
import { zh as blockNoteZh } from "@blocknote/core/locales";
import {
  FormattingToolbarController,
  SideMenuController,
  SuggestionMenuController,
  useCreateBlockNote,
  type DefaultReactSuggestionItem,
} from "@blocknote/react";
import { BlockNoteView } from "@blocknote/shadcn";
import "@blocknote/shadcn/style.css";
import "./notes.css";
import {
  ArrowLeft,
  Blocks,
  BookmarkPlus,
  BookOpen,
  CaseLower,
  Check,
  ChevronRight,
  ChevronsDownUp,
  Copy,
  CopyPlus,
  Download,
  FileDown,
  FilePlus2,
  FileText,
  Folder,
  GripVertical,
  History,
  Image,
  Link2,
  ListTree,
  Lock,
  MessagesSquare,
  MoreHorizontal,
  Moon,
  MoveHorizontal,
  Network,
  PictureInPicture2,
  Plus,
  RotateCcw,
  Search,
  Share2,
  Smile,
  Sparkles,
  Star,
  Sun,
  Trash2,
  Unlock,
  Upload,
  X,
} from "lucide-react";
import type { AlphaXivPaper, HarnessId } from "../api";
import { copyToClipboard } from "../clipboard";
import { LitSourceLogo } from "../components/LitSourceLogo";
import { Button, IconButton, showAlert, Tooltip } from "../components/ui";
import { useMachines } from "../machineSelection";
import { m } from "../paraglide/messages.js";
import { useWorkspace } from "../workspace";
import { CopyAiPromptDialog } from "./CopyAiPromptDialog";
import { appendCopyAiPrompt, loadCopyAiPrompt, saveCopyAiPrompt } from "./copyAiPrompt";
import { WorkspaceDomContext } from "../WorkspaceDom";
import { notesLabels } from "./labels";
import {
  buildBlockCopy2AiText,
  buildBlockDeepLink,
  cloneBlockForDuplicate,
  COMPONENT_LINK_PREFIX,
  extractBlockShortPreview,
  findBlockInTree,
  parseComponentLink,
  parseInternalNoteLink,
  pruneBlockDefaults,
  releaseNoteCardSelection,
} from "./blockActionHelpers";
import { updateTaskProps, type UpdateTaskIssues } from "./bugLedgerModel";
import { updatePaperListProps, type UpdatePaperItems } from "./paperListModel";
import { applyBlockHierarchyAction } from "./blockHierarchyHelpers";
import { BlockCommentsOverlay, type ActiveBlockCommentTarget } from "./BlockCommentsOverlay";
import {
  BlockMenuActionsContext,
  NotesBlockFormattingToolbar,
  NotionSideMenu,
  type BlockMenuActionsContextValue,
} from "./NotionDragHandleMenu";
const LazyComponentLibraryModal = lazy(() =>
  import("./ComponentLibraryModal").then((mod) => ({ default: mod.ComponentLibraryModal })),
);
const LazyNoteHistoryModal = lazy(() =>
  import("./NoteHistoryModal").then((mod) => ({ default: mod.NoteHistoryModal })),
);
import type { NoteVersionSnapshot } from "./noteHistoryStore";
import {
  NotesHostContext,
  type FloatingDockItem,
  type NotesHostContextValue,
  type NotesOpenFileHandler,
  type SidebarFileTarget,
  type NotesEmbeddedBranch,
} from "./NotesContext";
import { NotesFloatingDock } from "./NotesFloatingDock";
const LazyNotesFileSidebar = lazy(() =>
  import("./NotesFileSidebar").then((mod) => ({ default: mod.NotesFileSidebar })),
);
const LazyNotesGraphModal = lazy(() =>
  import("./NotesGraphModal").then((mod) => ({ default: mod.NotesGraphModal })),
);
const LazyNotesCommandPalette = lazy(() =>
  import("./NotesCommandPalette").then((mod) => ({ default: mod.NotesCommandPalette })),
);
const LazyNotesDatabaseView = lazy(() =>
  import("./NotesDatabaseView").then((mod) => ({ default: mod.NotesDatabaseView })),
);
import { MediaGalleryView } from "./MediaGalleryView";
import { NotesBacklinksPanel } from "./NotesBacklinksPanel";
import { NotesSidebar } from "./NotesSidebar";
import {
  buildPresetDatabaseConfig,
  NOTE_DATABASE_PRESETS,
  type NoteDatabasePresetId,
} from "./notesDatabase";
import {
  buildNotesIndex,
  parseWikiLinkSpec,
  resolveNoteLink,
  type NotesIndex,
} from "./notesIndex";
import { NotesModal } from "./NotesUiPrimitives";
import {
  buildFourElementsNoteBlocks,
  buildSummaryNoteBlocks,
  extractPaperAcademicDigest,
  fetchPaperOverviewCached,
  NotesCitationContext,
  PaperHoverPopover,
  PaperReaderSidebar,
  type CitedPaperInfo,
  type PaperHoverTarget,
} from "./PaperCitationSystem";
const LazyShareReviewModal = lazy(() =>
  import("./ShareReviewModal").then((mod) => ({ default: mod.ShareReviewModal })),
);
import {
  buildCompactCopy2AiText,
  DEFAULT_TOPBAR_ACTIONS,
  isCustomTopbarActions,
  isValidTopbarActionId,
  loadTopbarActions,
  removeTopbarAction,
  reorderTopbarActions,
  saveTopbarActions,
  type NotesTopbarActionId,
} from "./topbarConfig";
import { parseShareTextOrUrl, shouldAutoConvertPastedClip } from "./webClipHelpers";
import { useNoteComponents } from "./widgetStore";
import { buildCoreNativeBlock, NATIVE_COMPONENT_TITLES } from "./widgetTypes";
import {
  CompactMentionMenu,
  CompactSlashMenu,
  getNotesSlashMenuItems,
  NoteLinkContext,
  notesSchema,
} from "./notesBlocks";
import {
  alphaXivAbsUrl,
  countNoteStats,
  createKnowledgeNote,
  createNoteFolder,
  deleteKnowledgeNote,
  deleteNoteFolder,
  duplicateKnowledgeNote,
  emptyNotesTrash,
  extractAlphaXivPaperId,
  extractNoteOutline,
  fetchRemoteKnowledgeNotes,
  flushScheduledNotesSave,
  getActiveNotes,
  getNoteAncestors,
  getTrashedNotes,
  loadActiveNoteId,
  loadKnowledgeNotes,
  loadNoteFolders,
  loadNotesSurfaceTheme,
  MEDIA_ASSET_NOTE_ID,
  NOTE_COVER_THEMES,
  NOTE_ICON_PRESETS,
  NOTES_EXTERNAL_UPDATE_EVENT,
  parseSocialShareInput,
  detectSocialPlatform,
  renameNoteFolder,
  restoreKnowledgeNote,
  saveActiveNoteId,
  saveKnowledgeNotes,
  saveNoteFolders,
  saveNotesSurfaceTheme,
  scheduleSaveKnowledgeNotes,
  softDeleteKnowledgeNote,
  syncRemoteKnowledgeNotes,
  rebasePendingNotes,
  toggleNoteFolderCollapsed,
  toggleNotePinned,
  updateKnowledgeNote,
  upgradeStandalonePaperParagraphs,
  uploadNoteMediaFile,
  type KnowledgeNote,
  type NoteBlockLike,
  type NoteCoverTheme,
  type NoteFolder,
  type NoteFontStyle,
  type NotesExternalUpdateDetail,
  type NotesStateRevision,
  type NotesSurfaceTheme,
} from "./notesStore";
import { loadPendingNoteEdits, restorePendingNoteEdits, storePendingNoteEdits } from "./pendingNoteEdits";

const TOPBAR_DRAG_MIME = "application/x-orx-notes-topbar-action";
const INTERNAL_NOTE_URL_PREFIX = "orx-note://";

function isValidNotesLink(href: string): boolean {
  if (/^orx-note:\/\/[\w-]+(?:#[\w-]+)?$/.test(href)) return true;
  if (parseComponentLink(href)) return true;
  try {
    return VALID_LINK_PROTOCOLS.includes(new URL(href, window.location.href).protocol.slice(0, -1));
  } catch {
    return false;
  }
}

/**
 * Card blocks are interactive islands inside the editor. ProseMirror must not handle events that
 * start in them: a click on the node selects it, and typing over a selected node replaces the
 * whole card. The `.bn-block-content[...]` wrappers also cover the few px of padding around each
 * card, which are otherwise an easy stray click target right next to the text.
 */
const NOTES_CARD_ISLAND_SELECTOR = [
  ".orx-chat-embed",
  ".orx-media-asset",
  ".orx-widget-block",
  ".orx-paper-card",
  ".orx-web-clip",
  '.bn-block-content[data-content-type="chatEmbed"]',
  '.bn-block-content[data-content-type="mediaAsset"]',
  '.bn-block-content[data-content-type="paperCard"]',
  '.bn-block-content[data-content-type="webClip"]',
  '.bn-block-content[data-content-type="widget"]',
].join(", ");

function canonicalPaperKey(urlOrId: string): string {
  const id = extractAlphaXivPaperId(urlOrId);
  if (id) return `arxiv:${id.replace(/v\d+$/i, "").toLowerCase()}`;
  return urlOrId.trim().toLowerCase();
}

function titleMatchScore(title: string, queryLower: string): number {
  if (!queryLower) return 0;
  const t = title.toLowerCase();
  if (t === queryLower) return 100;
  if (t.startsWith(queryLower)) return 85;
  if (t.includes(queryLower)) return 70;
  const tokens = queryLower.split(/\s+/).filter((tok) => tok.length >= 2);
  if (tokens.length === 0) return 0;
  let matched = 0;
  for (const tok of tokens) {
    if (t.includes(tok)) matched += 1;
  }
  if (matched === tokens.length) return 55;
  if (matched > 0) return Math.round((matched / tokens.length) * 35);
  return 0;
}

function useDocumentDarkMode(): boolean {
  const [dark, setDark] = useState(() =>
    typeof document !== "undefined" &&
    (document.documentElement.classList.contains("dark") ||
      document.documentElement.getAttribute("data-theme") === "dark"),
  );

  useEffect(() => {
    if (typeof document === "undefined") return;
    const target = document.documentElement;
    const sync = () => {
      setDark(
        target.classList.contains("dark") ||
          target.getAttribute("data-theme") === "dark",
      );
    };
    const observer = new MutationObserver(sync);
    observer.observe(target, { attributes: true, attributeFilter: ["class", "data-theme"] });
    return () => observer.disconnect();
  }, []);

  return dark;
}

function formatSavedTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 15) return "刚刚保存";
  if (diffSec < 60) return `${diffSec}s 前`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m 前`;
  return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function NotionSwitch({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ${
        checked ? "bg-accent-blue" : "bg-border"
      }`}
    >
      <span
        className={`inline-block h-3 w-3 rounded-full bg-white shadow-2xs transition-transform ${
          checked ? "translate-x-3.5" : "translate-x-0.5"
        }`}
      />
    </span>
  );
}

function formatFullEditTimestamp(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fontClassFor(style?: NoteFontStyle): string {
  const s = style ?? "latex";
  if (s === "latex") return "orx-notes-font-latex";
  if (s === "serif") return "orx-notes-font-serif";
  return "";
}

interface TaskIssueWriter {
  noteId: string;
  takePendingBlocks: () => NoteBlockLike[] | null;
  update: (blockId: string, update: UpdateTaskIssues | UpdatePaperItems) => void;
}

const LIST_WIDGET_COMPONENTS = new Set(["bug-ledger", "paper-list"]);

function isListWidget(componentId: unknown): boolean {
  return typeof componentId === "string" && LIST_WIDGET_COMPONENTS.has(componentId);
}

function serializeListProps(componentId: unknown, propsJson: string, update: UpdateTaskIssues | UpdatePaperItems): string {
  if (componentId === "paper-list") return updatePaperListProps(propsJson, update as UpdatePaperItems);
  return updateTaskProps(propsJson, update as UpdateTaskIssues);
}

function NoteEditorCanvas({
  note,
  externalRevision = 0,
  allNotes,
  notesIndex,
  folderName,
  ancestors,
  dark,
  surfaceTheme,
  onCycleSurfaceTheme,
  onSelectNote,
  onOpenBlockTab,
  pendingJump,
  onClearPendingJump,
  onCreateNoteFromLink,
  onNewSubpage,
  onDuplicateNote,
  onDeleteNote,
  onImportNote,
  onMoveBlockToNote,
  onPatchNote,
  onFlushDraft,
  taskWriterRef,
  onCreateDatabaseRow,
  onPatchRowNote,
  tocOpen,
  onSetTocOpen,
  rightPanelTab,
  onSetRightPanelTab,
  graphModalOpen,
  onSetGraphModalOpen,
  componentLibOpen,
  onSetComponentLibOpen,
  componentFocusLink,
  onOpenComponentLink,
  historyModalOpen,
  onSetHistoryModalOpen,
}: {
  note: KnowledgeNote;
  externalRevision?: number;
  allNotes: readonly KnowledgeNote[];
  notesIndex: NotesIndex;
  folderName: string | null;
  ancestors: readonly KnowledgeNote[];
  dark: boolean;
  surfaceTheme: NotesSurfaceTheme;
  onCycleSurfaceTheme: () => void;
  onSelectNote: (id: string, opts?: { blockId?: string; anchor?: string }) => void;
  onOpenBlockTab?: (target: OpenNoteBlockTab) => void;
  pendingJump?: { blockId?: string; anchor?: string } | null;
  onClearPendingJump?: () => void;
  onCreateNoteFromLink: (title: string) => void;
  onNewSubpage: (parentId: string) => void;
  onDuplicateNote: (id: string) => void;
  onDeleteNote: (id: string) => void;
  onImportNote: (imported: KnowledgeNote) => void;
  onMoveBlockToNote: (block: NoteBlockLike, targetNoteId: string) => void;
  onPatchNote: (
    patch: Partial<
      Pick<
        KnowledgeNote,
        "title" | "icon" | "cover" | "pinned" | "tags" | "fullWidth" | "smallText" | "fontStyle" | "locked" | "comments" | "blocks"
      >
    >,
  ) => void;
  onFlushDraft: () => void;
  taskWriterRef: React.RefObject<TaskIssueWriter | null>;
  onCreateDatabaseRow?: (databaseId: string, initialProps?: Record<string, unknown>) => string;
  onPatchRowNote?: (noteId: string, patch: { title?: string; props?: Record<string, unknown> }) => void;
  tocOpen: boolean;
  onSetTocOpen: (open: boolean) => void;
  rightPanelTab: "toc" | "backlinks";
  onSetRightPanelTab: (tab: "toc" | "backlinks") => void;
  graphModalOpen: boolean;
  onSetGraphModalOpen: (open: boolean) => void;
  componentLibOpen: boolean;
  onSetComponentLibOpen: (open: boolean) => void;
  componentFocusLink?: string | null;
  onOpenComponentLink?: (link: string) => void;
  historyModalOpen: boolean;
  onSetHistoryModalOpen: (open: boolean) => void;
}) {
  const setTocOpen = onSetTocOpen;
  const setRightPanelTab = onSetRightPanelTab;
  const setGraphModalOpen = onSetGraphModalOpen;
  const setComponentLibOpen = onSetComponentLibOpen;
  const setHistoryModalOpen = onSetHistoryModalOpen;
  const [copied, setCopied] = useState(false);
  const [copiedAi, setCopiedAi] = useState(false);
  const { dialogs } = useWorkspace();
  const [pageMenuOpen, setPageMenuOpen] = useState(false);
  const [pageMenuQuery, setPageMenuQuery] = useState("");
  const [pageSubmenu, setPageSubmenu] = useState<"none" | "appearance" | "more">("none");
  const [topbarActions, setTopbarActions] = useState<NotesTopbarActionId[]>(() => loadTopbarActions());
  const [draggingAction, setDraggingAction] = useState<{ id: NotesTopbarActionId; fromBar: boolean } | null>(null);
  const [topbarDropHint, setTopbarDropHint] = useState<{
    targetId: NotesTopbarActionId | null;
    position: "before" | "after";
  } | null>(null);
  const [menuRemoveHover, setMenuRemoveHover] = useState(false);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [coverPickerOpen, setCoverPickerOpen] = useState(false);
  const [addingTag, setAddingTag] = useState(false);
  const [tagDraft, setTagDraft] = useState("");
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importMdDraft, setImportMdDraft] = useState("");
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [activeCommentBlock, setActiveCommentBlock] = useState<ActiveBlockCommentTarget | null>(null);
  const [socialQuickInput, setSocialQuickInput] = useState("");
  const [socialSubmitting, setSocialSubmitting] = useState(false);
  const [mediaViewMode, setMediaViewMode] = useState<"gallery" | "document">("gallery");
  const isMediaCollectionNote =
    note.id === MEDIA_ASSET_NOTE_ID ||
    note.title.includes("素材库") ||
    note.title.trim() === "收藏";
  const skipProseMirrorForGallery = isMediaCollectionNote && mediaViewMode === "gallery";
  const [sidebarPaper, setSidebarPaper] = useState<CitedPaperInfo | null>(null);
  const host = useContext(NotesHostContext);
  const [hoverPaper, setHoverPaper] = useState<PaperHoverTarget | null>(null);
  const hoverHideTimerRef = useRef<number | null>(null);
  const {
    components: customComponents,
    stateFile: notesStateFile,
    mcpServerPath,
  } = useNoteComponents();
  const editorContainerRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [note.title, note.fullWidth, note.smallText]);

  const owner = useMachines().owner;
  const libCacheRef = useRef<{ ts: number; papers: AlphaXivPaper[] } | null>(null);
  const mentionAbortRef = useRef<AbortController | null>(null);
  const lastMentionItemsRef = useRef<DefaultReactSuggestionItem[]>([]);

  useEffect(() => {
    return () => {
      mentionAbortRef.current?.abort();
      if (hoverHideTimerRef.current !== null) {
        window.clearTimeout(hoverHideTimerRef.current);
      }
    };
  }, []);

  const normalizedInitialBlocks = useMemo(
    () =>
      skipProseMirrorForGallery
        ? []
        : upgradeStandalonePaperParagraphs(note.blocks).blocks,
    [note.blocks, skipProseMirrorForGallery],
  );

  const editor = useCreateBlockNote(
    {
      schema: notesSchema,
      dictionary: blockNoteZh,
      links: { isValidLink: isValidNotesLink },
      initialContent:
        normalizedInitialBlocks.length > 0 ? (normalizedInitialBlocks as never) : undefined,
      uploadFile: async (file: File) => (await uploadNoteMediaFile(file)).url,
      _tiptapOptions: {
        editorProps: {
          attributes: {
            spellcheck: "false",
          },
          handleDOMEvents: {
            mousedown: (_v, e) => Boolean((e.target as HTMLElement | null)?.closest?.(NOTES_CARD_ISLAND_SELECTOR)),
            mouseup: (_v, e) => Boolean((e.target as HTMLElement | null)?.closest?.(NOTES_CARD_ISLAND_SELECTOR)),
            click: (_v, e) => Boolean((e.target as HTMLElement | null)?.closest?.(NOTES_CARD_ISLAND_SELECTOR)),
            dblclick: (_v, e) => Boolean((e.target as HTMLElement | null)?.closest?.(NOTES_CARD_ISLAND_SELECTOR)),
            keydown: (_v, e) => Boolean((e.target as HTMLElement | null)?.closest?.(NOTES_CARD_ISLAND_SELECTOR)),
            keyup: (_v, e) => Boolean((e.target as HTMLElement | null)?.closest?.(NOTES_CARD_ISLAND_SELECTOR)),
            copy: (_v, e) => Boolean((e.target as HTMLElement | null)?.closest?.(NOTES_CARD_ISLAND_SELECTOR)),
            cut: (_v, e) => Boolean((e.target as HTMLElement | null)?.closest?.(NOTES_CARD_ISLAND_SELECTOR)),
            paste: (_v, e) => Boolean((e.target as HTMLElement | null)?.closest?.(NOTES_CARD_ISLAND_SELECTOR)),
            dragstart: (_v, e) => {
              if ((e.target as HTMLElement | null)?.closest?.(NOTES_CARD_ISLAND_SELECTOR)) {
                e.preventDefault();
                return true;
              }
              return false;
            },
            drop: (_v, e) => {
              if ((e.target as HTMLElement | null)?.closest?.(NOTES_CARD_ISLAND_SELECTOR)) {
                e.preventDefault();
                return true;
              }
              return false;
            },
          },
        },
      },
    },
    [note.id],
  );

  const stats = useMemo(() => countNoteStats(note.blocks), [note.blocks]);
  const outline = useMemo(() => extractNoteOutline(note.blocks), [note.blocks]);

  const blockSyncTimerRef = useRef<number | null>(null);
  const onPatchNoteRef = useRef(onPatchNote);
  onPatchNoteRef.current = onPatchNote;
  const lastAppliedExternalRevRef = useRef(externalRevision);
  const applyingExternalRef = useRef(false);

  const syncBlocks = useCallback(() => {
    if (blockSyncTimerRef.current !== null) {
      window.clearTimeout(blockSyncTimerRef.current);
      blockSyncTimerRef.current = null;
    }
    onPatchNoteRef.current({ blocks: editor.document as unknown as NoteBlockLike[] });
  }, [editor]);

  useEffect(() => {
    taskWriterRef.current = {
      noteId: note.id,
      takePendingBlocks: () => {
        if (blockSyncTimerRef.current === null) return null;
        window.clearTimeout(blockSyncTimerRef.current);
        blockSyncTimerRef.current = null;
        return editor.document as unknown as NoteBlockLike[];
      },
      update: (blockId, update) => {
        if (note.locked) return;
        const current = editor.getBlock(blockId);
        if (!current || current.type !== "widget" || !isListWidget(current.props.componentId)) return;
        editor.updateBlock(current, {
          props: { propsJson: serializeListProps(current.props.componentId, current.props.propsJson, update) },
        });
        syncBlocks();
      },
    };
    return () => { taskWriterRef.current = null; };
  }, [editor, note.id, note.locked, syncBlocks, taskWriterRef]);

  const flushPendingBlockSync = useCallback(() => {
    if (blockSyncTimerRef.current !== null) {
      window.clearTimeout(blockSyncTimerRef.current);
      blockSyncTimerRef.current = null;
      onPatchNoteRef.current({ blocks: editor.document as unknown as NoteBlockLike[] });
    }
  }, [editor]);

  const scheduleSyncBlocks = useCallback(() => {
    if (blockSyncTimerRef.current !== null) {
      window.clearTimeout(blockSyncTimerRef.current);
    }
    blockSyncTimerRef.current = window.setTimeout(() => {
      blockSyncTimerRef.current = null;
      onPatchNoteRef.current({ blocks: editor.document as unknown as NoteBlockLike[] });
    }, 200);
  }, [editor]);

  useLayoutEffect(() => {
    const flushDraft = () => {
      flushPendingBlockSync();
      onFlushDraft();
    };
    window.addEventListener("pagehide", flushDraft);
    return () => {
      window.removeEventListener("pagehide", flushDraft);
      flushDraft();
    };
  }, [flushPendingBlockSync, onFlushDraft]);

  // Zero-remount hot sync when external MCP/SSE updates the active note's blocks
  useEffect(() => {
    if (skipProseMirrorForGallery) {
      lastAppliedExternalRevRef.current = externalRevision;
      return;
    }
    if (externalRevision === lastAppliedExternalRevRef.current) return;
    lastAppliedExternalRevRef.current = externalRevision;
    if (blockSyncTimerRef.current !== null) {
      window.clearTimeout(blockSyncTimerRef.current);
      blockSyncTimerRef.current = null;
    }
    applyingExternalRef.current = true;
    try {
      const upgraded = upgradeStandalonePaperParagraphs(note.blocks).blocks;
      const nextBlocks = upgraded.length > 0 ? upgraded : [{ type: "paragraph" }];
      const taskPropsUpdates: Array<{ id: string; propsJson: string }> = [];
      const withoutTaskProps = (block: NoteBlockLike, incoming: boolean): NoteBlockLike => {
        let props = block.props;
        if (block.id && block.type === "widget" && props && isListWidget(props.componentId)) {
          const { propsJson, ...rest } = props;
          if (incoming && typeof propsJson === "string") taskPropsUpdates.push({ id: block.id, propsJson });
          props = rest;
        }
        return { ...block, props, children: block.children?.map((child) => withoutTaskProps(child, incoming)) };
      };
      const current = editor.document as unknown as NoteBlockLike[];
      const shape = (blocks: readonly NoteBlockLike[], incoming: boolean) =>
        JSON.stringify(blocks.map((block) => pruneBlockDefaults(withoutTaskProps(block, incoming))));
      if (shape(current, false) === shape(nextBlocks, true)) {
        for (const update of taskPropsUpdates) {
          const block = editor.getBlock(update.id);
          if (block?.type === "widget" && block.props.propsJson !== update.propsJson) {
            editor.updateBlock(block, { props: { propsJson: update.propsJson } });
          }
        }
      } else {
        editor.replaceBlocks(editor.document, nextBlocks as never);
      }
    } finally {
      window.queueMicrotask(() => {
        applyingExternalRef.current = false;
      });
    }
  }, [editor, externalRevision, note.blocks]);

  const convertTrailingWikiLinkAtCursor = useCallback(
    (appendTrailingSpace = false): boolean => {
      if (note.locked) return false;
      const pos = editor.getTextCursorPosition();
      if (!pos?.block || pos.block.type === "codeBlock") return false;
      const tt = editor._tiptapEditor;
      const { selection } = tt.state;
      if (!selection.empty) return false;
      const $from = selection.$from;
      const before = $from.parent.textBetween(0, $from.parentOffset, "\0", "\0");
      const wikiMatch = before.match(/(?:\[\[([^\[\]\n\0]+)\]\]|【【([^【】\n\0]+)】】)$/);
      if (!wikiMatch) return false;
      const rawSpec = wikiMatch[1] ?? wikiMatch[2] ?? "";
      const parsedWiki = parseWikiLinkSpec(rawSpec);
      if (!parsedWiki.target) return false;

      const spanLen = wikiMatch[0].length;
      const from = selection.from;
      const dest = resolveNoteLink(parsedWiki.target, allNotes, note.folderId ?? null);
      editor.getExtension(SuggestionMenu)?.closeMenu();
      const nodes: Array<Record<string, unknown>> = [
        {
          type: "noteLink",
          attrs: {
            noteId: dest?.id ?? "",
            raw: parsedWiki.target,
            anchor: parsedWiki.anchor,
            display: parsedWiki.display,
          },
        },
      ];
      if (appendTrailingSpace) {
        nodes.push({ type: "text", text: " " });
      }
      tt.chain()
        .focus()
        .insertContentAt({ from: from - spanLen, to: from }, nodes)
        .run();
      syncBlocks();
      return true;
    },
    [allNotes, editor, note.folderId, note.locked, syncBlocks],
  );

  const handleEditorChange = useCallback(() => {
    if (applyingExternalRef.current) return;
    if (!note.locked) {
      if (convertTrailingWikiLinkAtCursor(false)) {
        return;
      }
      const pos = editor.getTextCursorPosition();
      if (pos?.block && pos.block.type !== "codeBlock") {
        const tt = editor._tiptapEditor;
        const { selection } = tt.state;
        if (selection.empty) {
          const $from = selection.$from;
          const before = $from.parent.textBetween(0, $from.parentOffset, "\0", "\0");
          // Obsidian Live Preview: auto-convert completed `$expr$` immediately after closing `$` is typed
          const inlineMatch = before.match(/(?:^|[^\\$])\$([^\s$\0](?:[^$\n\0]*?[^\s$\0])?)\$$/);
          if (inlineMatch) {
            const latex = inlineMatch[1];
            const spanLen = latex.length + 2; // opening `$` + latex + closing `$`
            const from = selection.from;
            tt.chain()
              .focus()
              .insertContentAt(
                { from: from - spanLen, to: from },
                { type: "inlineMath", attrs: { latex } },
              )
              .run();
            syncBlocks();
            return;
          }
        }
      }
    }
    scheduleSyncBlocks();
  }, [convertTrailingWikiLinkAtCursor, editor, note.locked, scheduleSyncBlocks, syncBlocks]);

  const insertLinkMention = useCallback(
    (label: string, url: string) => {
      const cleanLabel = label.trim() || url;
      editor.insertInlineContent([
        {
          type: "link",
          href: url,
          content: [{ type: "text", text: `@${cleanLabel}`, styles: {} }],
        },
        { type: "text", text: " ", styles: {} },
      ]);
      syncBlocks();
    },
    [editor, syncBlocks],
  );

  const insertPaperCitation = useCallback(
    (opts: { paperId: string; title: string; authors?: string; url: string }) => {
      const cleanId = opts.paperId.replace(/v\d+$/i, "").trim();
      const cardBlock = {
        type: "paperCard" as const,
        props: {
          paperId: cleanId,
          title: opts.title.trim() || `arXiv:${cleanId}`,
          authors: (opts.authors || "").trim(),
          url: opts.url.trim() || (cleanId ? alphaXivAbsUrl(cleanId) : ""),
          collapsed: true,
          activeTab: "digest" as const,
          userNote: "",
          aiOverviewCache: "",
          aiOverviewSource: "",
          chatSessionId: "",
          chatProjectId: "",
          widthPx: 0,
          heightPx: 0,
        },
      };
      const cur = editor.getTextCursorPosition()?.block;
      const curPlain =
        cur && Array.isArray(cur.content)
          ? cur.content
              .map((it) => ("text" in it && typeof it.text === "string" ? it.text : ""))
              .join("")
              .trim()
          : "";
      if (cur && cur.type === "paragraph" && (!curPlain || /^[@＠][^\s]*$/.test(curPlain))) {
        editor.updateBlock(cur, cardBlock as never);
      } else if (cur) {
        editor.insertBlocks([cardBlock as never], cur, "after");
      } else {
        const last = editor.document[editor.document.length - 1];
        if (last) editor.insertBlocks([cardBlock as never], last, "after");
      }
      syncBlocks();
    },
    [editor, syncBlocks],
  );

  const insertBlocksBelowAnchor = useCallback(
    (blocks: NoteBlockLike[], anchorBlockId?: string | null) => {
      const targetAnchor =
        (anchorBlockId ? editor.getBlock(anchorBlockId) : undefined) ??
        editor.getTextCursorPosition()?.block ??
        editor.document[editor.document.length - 1];
      if (!targetAnchor) return;
      editor.insertBlocks(blocks as never, targetAnchor, "after");
      syncBlocks();
    },
    [editor, syncBlocks],
  );

  const showPaperHover = useCallback((target: PaperHoverTarget) => {
    if (hoverHideTimerRef.current !== null) {
      window.clearTimeout(hoverHideTimerRef.current);
      hoverHideTimerRef.current = null;
    }
    setHoverPaper(target);
  }, []);

  const scheduleHidePaperHover = useCallback(() => {
    if (hoverHideTimerRef.current !== null) {
      window.clearTimeout(hoverHideTimerRef.current);
    }
    hoverHideTimerRef.current = window.setTimeout(() => {
      hoverHideTimerRef.current = null;
      setHoverPaper(null);
    }, 220);
  }, []);

  const openPaperInSidebar = useCallback((paper: CitedPaperInfo) => {
    setHoverPaper(null);
    setSidebarPaper(paper);
  }, []);

  const handleInsertPaperSummary = useCallback(
    async (paper: CitedPaperInfo) => {
      setHoverPaper(null);
      let md = "";
      if (paper.paperId) {
        try {
          const res = await fetchPaperOverviewCached(paper.paperId);
          md = res.markdown || "";
        } catch {
          // Graceful fallback digest if offline
        }
      }
      const digest = extractPaperAcademicDigest(md, paper.title);
      insertBlocksBelowAnchor(buildSummaryNoteBlocks(paper, digest.summary), paper.anchorBlockId);
      showAlert("已插入论文 AI 摘要块", "success");
    },
    [insertBlocksBelowAnchor],
  );

  const handleInsertPaperFourElements = useCallback(
    async (paper: CitedPaperInfo) => {
      setHoverPaper(null);
      let md = "";
      if (paper.paperId) {
        try {
          const res = await fetchPaperOverviewCached(paper.paperId);
          md = res.markdown || "";
        } catch {
          // Graceful fallback digest if offline
        }
      }
      const digest = extractPaperAcademicDigest(md, paper.title);
      insertBlocksBelowAnchor(buildFourElementsNoteBlocks(paper, digest), paper.anchorBlockId);
      showAlert("已插入「任务 · 问题 · 方法 · 结果」结构化摘要", "success");
    },
    [insertBlocksBelowAnchor],
  );

  const citationCtxValue = useMemo(
    () => ({ openPaperInSidebar, showPaperHover, scheduleHidePaperHover }),
    [openPaperInSidebar, scheduleHidePaperHover, showPaperHover],
  );

  const insertBlockAfterCursor = useCallback(
    (block: Record<string, unknown>) => {
      const cursor = editor.getTextCursorPosition();
      const anchor = cursor?.block ?? editor.document[editor.document.length - 1];
      if (!anchor) return;
      const inserted = editor.insertBlocks([block as never], anchor, "after");
      if (inserted[0]) {
        try {
          editor.setTextCursorPosition(inserted[0], "end");
          editor.focus();
        } catch {
          // Non-text blocks (e.g. math) focus their own input
        }
      }
      syncBlocks();
    },
    [editor, syncBlocks],
  );

  const handleInsertWidgetBlock = useCallback(
    (componentId: string, defaultProps: Record<string, unknown>) => {
      const nativeBlock = buildCoreNativeBlock(componentId, defaultProps);
      if (nativeBlock) {
        insertBlockAfterCursor(nativeBlock);
        return;
      }
      insertBlockAfterCursor({
        type: "widget",
        props: {
          componentId,
          propsJson: JSON.stringify(defaultProps ?? {}),
          heightPx: 0,
        },
      });
    },
    [insertBlockAfterCursor],
  );

  const handleToggleAllToggles = useCallback(
    (forceCollapse?: boolean) => {
      const root = editorContainerRef.current;
      if (!root) return;
      const buttons = Array.from(
        root.querySelectorAll<HTMLButtonElement>(".bn-toggle-button"),
      );
      if (buttons.length === 0) return;
      const isButtonOpen = (btn: HTMLButtonElement) => {
        const wrapper = btn.closest("[data-show-children]");
        return wrapper
          ? wrapper.getAttribute("data-show-children") === "true"
          : btn.getAttribute("aria-expanded") !== "false";
      };
      const anyClosed = buttons.some((btn) => !isButtonOpen(btn));
      const nextCollapse = forceCollapse ?? !anyClosed;
      for (const btn of buttons) {
        const open = isButtonOpen(btn);
        if (nextCollapse && open) btn.click();
        else if (!nextCollapse && !open) btn.click();
      }
    },
    [],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.altKey && event.key.toLowerCase() === "t") {
        event.preventDefault();
        handleToggleAllToggles();
        return;
      }
      if (event.key === "Escape") {
        setPageMenuOpen(false);
        setPageMenuQuery("");
        setPageSubmenu("none");
        setHistoryModalOpen(false);
        setIconPickerOpen(false);
        setCoverPickerOpen(false);
        setImportModalOpen(false);
        setComponentLibOpen(false);
        setShareModalOpen(false);
        setActiveCommentBlock(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleToggleAllToggles]);

  const getMentionItems = useCallback(
    async (query: string): Promise<DefaultReactSuggestionItem[]> => {
      mentionAbortRef.current?.abort();
      const controller = new AbortController();
      mentionAbortRef.current = controller;
      const { signal } = controller;

      const trimmed = query.trim();
      const qLower = trimmed.toLowerCase();
      const paperId = extractAlphaXivPaperId(trimmed);

      // Debounce remote queries while typing so rapid keystrokes never storm the backend
      if (trimmed.length >= 1) {
        const delayMs = paperId ? 120 : 160;
        await new Promise<void>((resolve) => {
          const timer = window.setTimeout(resolve, delayMs);
          signal.addEventListener(
            "abort",
            () => {
              window.clearTimeout(timer);
              resolve();
            },
            { once: true },
          );
        });
        if (signal.aborted) return lastMentionItemsRef.current;
      }

      const items: DefaultReactSuggestionItem[] = [];
      const seenKeys = new Set<string>();

      // 1. Direct arXiv / alphaXiv ID or URL: pre-resolve title so Enter inserts synchronously
      if (paperId) {
        let resolvedTitle: string | null = null;
        let resolvedId = paperId;
        try {
          const resolved = await owner.api.resolvePaper(paperId, signal);
          if (signal.aborted) return lastMentionItemsRef.current;
          if (resolved.title?.trim()) resolvedTitle = resolved.title.trim();
          if (resolved.paperId) resolvedId = resolved.paperId;
        } catch {
          if (signal.aborted) return lastMentionItemsRef.current;
        }
        const targetUrl = alphaXivAbsUrl(resolvedId);
        seenKeys.add(canonicalPaperKey(targetUrl));
        items.push({
          title: resolvedTitle ?? `引用 arXiv:${paperId}`,
          badge: resolvedId,
          subtext: resolvedTitle ? "alphaXiv 论文解析 · 回车插入" : "自动插入可点击 alphaXiv 链接",
          group: "alphaXiv 论文",
          icon: <Link2 size={14} className="text-subtext" />,
          onItemClick: () => {
            editor.focus();
            insertPaperCitation({
              paperId: resolvedId,
              title: resolvedTitle ?? `arXiv:${resolvedId}`,
              url: targetUrl,
            });
          },
        });
      }

      // 2. Fetch alphaXiv library (cached 30s for empty query) & paper search in parallel
      const fetchLibrary = async (): Promise<AlphaXivPaper[]> => {
        if (!trimmed && libCacheRef.current && Date.now() - libCacheRef.current.ts < 30_000) {
          return libCacheRef.current.papers;
        }
        try {
          const page = await owner.api.getAlphaXivPapers(null, null, trimmed || undefined, signal);
          if (!trimmed && !signal.aborted) {
            libCacheRef.current = { ts: Date.now(), papers: page.papers };
          }
          return page.papers;
        } catch {
          return [];
        }
      };

      const fetchSearch = async () => {
        if (trimmed.length < 2 || paperId) return [];
        try {
          return await owner.api.searchPapers(trimmed, signal);
        } catch {
          return [];
        }
      };

      const [libPapers, searchHits] = await Promise.all([fetchLibrary(), fetchSearch()]);
      if (signal.aborted) return lastMentionItemsRef.current;

      // 3. Build internal note mentions (@page, Notion-style backlinks)
      const noteLimit = trimmed ? 4 : 3;
      const noteItems: DefaultReactSuggestionItem[] = allNotes
        .filter((n) => n.id !== note.id)
        .filter((n) => !qLower || (n.title || "未命名笔记").toLowerCase().includes(qLower))
        .slice(0, noteLimit)
        .map((target) => {
          const title = target.title.trim() || notesLabels().untitled;
          return {
            title,
            subtext: "站内笔记互链 · 点击跳转",
            group: "笔记",
            icon: target.icon ? (
              <span className="text-sm">{target.icon}</span>
            ) : (
              <FileText size={13} className="text-subtext" />
            ),
            onItemClick: () => {
              editor.focus();
              editor.insertInlineContent([
                {
                  type: "noteLink",
                  props: { noteId: target.id, raw: title, anchor: "", display: "" },
                },
                " ",
              ]);
              syncBlocks();
            },
          };
        });

      const makeLibraryItem = (paper: AlphaXivPaper): DefaultReactSuggestionItem => {
        const pid = extractAlphaXivPaperId(paper.url);
        const authorSummary = paper.authors.slice(0, 2).join(", ");
        return {
          title: paper.title,
          badge: pid ? pid.replace(/v\d+$/i, "") : undefined,
          subtext: authorSummary ? `${authorSummary} · alphaXiv 文献库` : "alphaXiv 文献库",
          group: "文献库",
          icon: (
            <LitSourceLogo
              source="alphaxiv"
              decorative
              framed={false}
              className="size-3.5 text-subtext [&_svg_*]:fill-current"
            />
          ),
          onItemClick: () =>
            insertPaperCitation({
              paperId: pid ?? "",
              title: paper.title,
              authors: authorSummary,
              url: paper.url,
            }),
        };
      };

      const makeSearchItem = (hit: { paperId: string; title: string; snippet?: string | null }): DefaultReactSuggestionItem => {
        const url = alphaXivAbsUrl(hit.paperId);
        return {
          title: hit.title,
          badge: hit.paperId.replace(/v\d+$/i, ""),
          subtext: `arXiv:${hit.paperId}${hit.snippet ? ` · ${hit.snippet}` : ""}`,
          group: "检索",
          icon: <Sparkles size={13} className="text-subtext" />,
          onItemClick: () =>
            insertPaperCitation({
              paperId: hit.paperId,
              title: hit.title,
              url,
            }),
        };
      };

      if (!trimmed) {
        // Empty `@`: show user's saved library + notes immediately
        for (const paper of libPapers.slice(0, 5)) {
          const key = canonicalPaperKey(paper.url);
          if (seenKeys.has(key)) continue;
          seenKeys.add(key);
          items.push(makeLibraryItem(paper));
        }
        items.push(...noteItems);
      } else {
        // Non-empty query: rank title-matching papers FIRST (so `@diffusion` puts Diffusion Policy #1)
        type ScoredPaper = { key: string; score: number; item: DefaultReactSuggestionItem };
        const strongMatches: ScoredPaper[] = [];
        const restSearch: DefaultReactSuggestionItem[] = [];
        const restLib: DefaultReactSuggestionItem[] = [];

        for (const paper of libPapers.slice(0, 8)) {
          const key = canonicalPaperKey(paper.url);
          if (seenKeys.has(key)) continue;
          seenKeys.add(key);
          const score = titleMatchScore(paper.title, qLower);
          const item = makeLibraryItem(paper);
          if (score >= 35) strongMatches.push({ key, score: score + 3, item });
          else restLib.push(item);
        }

        for (const hit of searchHits.slice(0, 6)) {
          const url = alphaXivAbsUrl(hit.paperId);
          const key = canonicalPaperKey(url);
          if (seenKeys.has(key)) continue;
          seenKeys.add(key);
          const score = titleMatchScore(hit.title, qLower);
          const item = makeSearchItem(hit);
          if (score >= 35) strongMatches.push({ key, score, item });
          else restSearch.push(item);
        }

        strongMatches.sort((a, b) => b.score - a.score);
        items.push(...strongMatches.slice(0, 6).map((s) => s.item));
        items.push(...noteItems);
        items.push(...restSearch.slice(0, 4));
        items.push(...restLib.slice(0, 3));
      }

      if (items.length === 0) {
        items.push({
          title: "输入笔记标题、论文关键词，或粘贴 arXiv ID",
          subtext: "支持引用站内笔记、alphaXiv 文献库或 2401.12345",
          group: "提示",
          icon: <Link2 size={13} className="text-muted" />,
          onItemClick: () => {},
        });
      }

      lastMentionItemsRef.current = items;
      return items;
    },
    [allNotes, editor, note.id, insertLinkMention, insertPaperCitation, owner.api],
  );

  // Obsidian-style `[[` / `【【` instant WikiLink autocomplete menu
  const getWikiLinkItems = useCallback(
    async (query: string): Promise<DefaultReactSuggestionItem[]> => {
      const cleanQuery = query.replace(/(?:\]\]|】】)+$/, "").trim();
      const parsed = parseWikiLinkSpec(cleanQuery);
      const qTarget = parsed.target.toLowerCase();
      const qAnchor = parsed.anchor.toLowerCase();
      const items: DefaultReactSuggestionItem[] = [];

      const insertChip = (props: { noteId: string; raw: string; anchor: string; display: string }) => {
        editor.focus();
        editor.insertInlineContent([{ type: "noteLink", props }, " "]);
        syncBlocks();
      };

      // If user typed `Note#Heading`, offer matching headings inside that note
      if (cleanQuery.includes("#")) {
        const targetNote = parsed.target
          ? resolveNoteLink(parsed.target, allNotes, note.folderId ?? null)
          : note;
        if (targetNote) {
          const headings = notesIndex.entries[targetNote.id]?.headings ?? [];
          for (const h of headings) {
            if (qAnchor && !h.text.toLowerCase().includes(qAnchor)) continue;
            const title = targetNote.title.trim() || notesLabels().untitled;
            items.push({
              title: `${title}#${h.text}`,
              subtext: `跳转到 H${h.level} 标题锚点`,
              group: "标题锚点",
              icon: <Link2 size={13} className="text-subtext" />,
              onItemClick: () =>
                insertChip({
                  noteId: targetNote.id,
                  raw: title,
                  anchor: h.text,
                  display: parsed.display,
                }),
            });
          }
        }
      }

      // Matching notes (sorted: exact/prefix first, then substring)
      const matchedNotes = allNotes
        .filter((n) => n.id !== note.id || cleanQuery.includes("#"))
        .filter((n) => !qTarget || (n.title || notesLabels().untitled).toLowerCase().includes(qTarget))
        .slice(0, 8);

      for (const target of matchedNotes) {
        const title = target.title.trim() || notesLabels().untitled;
        items.push({
          title,
          subtext: "建立双向链接 · 点击跳转",
          group: "已有笔记",
          icon: target.icon ? (
            <span className="text-sm">{target.icon}</span>
          ) : (
            <FileText size={13} className="text-subtext" />
          ),
          onItemClick: () =>
            insertChip({
              noteId: target.id,
              raw: title,
              anchor: parsed.anchor,
              display: parsed.display,
            }),
        });
      }

      // Always offer creating an unresolved WikiLink chip when query doesn't exactly match an existing note
      if (parsed.target) {
        const exactMatch = resolveNoteLink(parsed.target, allNotes, note.folderId ?? null);
        if (!exactMatch) {
          items.push({
            title: `链接「${parsed.target}${parsed.anchor ? `#${parsed.anchor}` : ""}」`,
            subtext: "插入待建断链芯片 · 点击即可新建同名笔记",
            group: "新建双链",
            icon: <FilePlus2 size={13} className="text-amber-500" />,
            onItemClick: () =>
              insertChip({
                noteId: "",
                raw: parsed.target,
                anchor: parsed.anchor,
                display: parsed.display,
              }),
          });
        }
      }

      if (items.length === 0) {
        items.push({
          title: "输入笔记标题建立双链（支持 #标题 |别名）",
          subtext: "输入 ]] 自动转为双链芯片，或直接回车选择",
          group: "双链提示",
          icon: <Link2 size={13} className="text-muted" />,
          onItemClick: () => {},
        });
      }

      return items;
    },
    [allNotes, editor, note, notesIndex.entries, syncBlocks],
  );

  const exportMarkdownText = useCallback(async () => {
    flushPendingBlockSync();
    const md = await editor.blocksToMarkdownLossy(editor.document);
    return note.title.trim() ? `# ${note.title.trim()}\n\n${md}` : md;
  }, [editor, flushPendingBlockSync, note.title]);

  const handleCopyMarkdown = async () => {
    try {
      const full = await exportMarkdownText();
      if (!(await copyToClipboard(full))) return;
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch (error) {
      showAlert(error instanceof Error ? error.message : String(error), "error");
    }
  };

  const handleCopy2Ai = async () => {
    try {
      flushPendingBlockSync();
      const noteTitle = note.title.trim() || notesLabels().untitled;
      const mountedRefs: string[] = [];
      const walkMounted = (blocks: readonly NoteBlockLike[]) => {
        for (const b of blocks) {
          if (b.type === "widget") {
            mountedRefs.push(`widget:${b.id}(${String(b.props?.componentId ?? "")})`);
          } else if (b.type === "paperCard") {
            mountedRefs.push(`paper:${b.id}(${String(b.props?.paperId ?? "")})`);
          } else if (b.type === "chatEmbed") {
            mountedRefs.push(`chat:${b.id}(${String(b.props?.sessionId ?? "")})`);
          }
          if (b.children?.length) walkMounted(b.children);
        }
      };
      walkMounted(editor.document as unknown as NoteBlockLike[]);

      const payload = buildCompactCopy2AiText({
        title: noteTitle,
        noteId: note.id,
        notesStateFile,
        mcpServerPath,
        mountedRefs,
      });

      if (!(await copyToClipboard(appendCopyAiPrompt(payload), "已复制 AI 上下文"))) return;
      setCopiedAi(true);
      window.setTimeout(() => setCopiedAi(false), 1600);
    } catch (error) {
      showAlert(error instanceof Error ? error.message : String(error), "error");
    }
  };

  const handleDownloadMarkdown = async () => {
    try {
      const full = await exportMarkdownText();
      const blob = new Blob([full], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const safeName = (note.title.trim() || "note").replace(/[\\/:*?"<>|]/g, "_");
      a.download = `${safeName}.md`;
      a.click();
      URL.revokeObjectURL(url);
      showAlert(`已导出 ${safeName}.md`, "success");
    } catch (error) {
      showAlert(error instanceof Error ? error.message : String(error), "error");
    }
  };

  const handleImportMarkdown = async () => {
    const raw = importMdDraft.trim();
    if (!raw) return;
    try {
      const parsed = await editor.tryParseMarkdownToBlocks(raw);
      if (parsed.length > 0) {
        const anchor = editor.document[editor.document.length - 1];
        if (anchor) {
          editor.insertBlocks(parsed as never, anchor, "after");
        }
        syncBlocks();
        showAlert(`已导入 ${parsed.length} 个块到当前笔记`, "success");
      }
      setImportMdDraft("");
      setImportModalOpen(false);
    } catch (error) {
      showAlert(error instanceof Error ? error.message : String(error), "error");
    }
  };

  const handleAddTag = () => {
    const cleaned = tagDraft.trim().replace(/^#/, "");
    if (cleaned) {
      const nextTags = Array.from(new Set([...(note.tags ?? []), cleaned]));
      onPatchNote({ tags: nextTags });
    }
    setTagDraft("");
    setAddingTag(false);
  };

  const jumpToBlock = useCallback((blockId: string) => {
    const el = editorContainerRef.current?.querySelector<HTMLElement>(
      `[data-id="${CSS.escape(blockId)}"]`,
    );
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.classList.add("orx-note-jump-flash");
      window.setTimeout(() => el.classList.remove("orx-note-jump-flash"), 900);
    }
  }, []);

  const handleCopyBlockLink = useCallback(
    (block: NoteBlockLike) => {
      if (!block?.id) return;
      const selection = editor.getSelection()?.blocks;
      const ids = selection?.some((selected) => selected.id === block.id)
        ? [...new Set(selection.map((selected) => selected.id))]
        : [block.id];
      const links = ids.map((id) => buildBlockDeepLink(note.id, id));
      void copyToClipboard(links.join("\n"));
    },
    [editor, note.id],
  );

  const handleDuplicateBlock = useCallback(
    (block: NoteBlockLike) => {
      if (note.locked || !block?.id) return;
      const selectedBlocks = editor.getSelection()?.blocks;
      const targets =
        selectedBlocks && selectedBlocks.some((b) => b.id === block.id)
          ? (selectedBlocks as unknown as NoteBlockLike[])
          : [block];
      const anchor = targets[targets.length - 1];
      const clones = targets.map(cloneBlockForDuplicate);
      editor.insertBlocks(clones as never, anchor as never, "after");
      syncBlocks();
    },
    [editor, note.locked, syncBlocks],
  );

  const handleDeleteBlock = useCallback(
    (block: NoteBlockLike) => {
      if (note.locked || !block?.id) return;
      const selectedBlocks = editor.getSelection()?.blocks;
      const targets =
        selectedBlocks && selectedBlocks.some((b) => b.id === block.id)
          ? selectedBlocks
          : [block];
      editor.removeBlocks(targets as never);
      syncBlocks();
    },
    [editor, note.locked, syncBlocks],
  );

  const handleOpenBlockComment = useCallback((block: NoteBlockLike) => {
    if (!block?.id) return;
    setActiveCommentBlock({
      blockId: block.id,
      preview: extractBlockShortPreview(block, 72),
    });
  }, []);

  const handleCopyBlockToAi = useCallback(
    (block: NoteBlockLike) => {
      const selection = editor.getSelection()?.blocks;
      const blocks = selection?.some((selected) => selected.id === block.id)
        ? [...new Map(selection.map((selected) => [selected.id, selected])).values()]
        : [block];
      const payload = blocks.map((selected) => buildBlockCopy2AiText({
        noteTitle: note.title,
        noteId: note.id,
        block: selected as NoteBlockLike,
        notesStateFile,
        mcpServerPath,
      })).join("\n\n");
      void copyToClipboard(appendCopyAiPrompt(payload), blocks.length > 1
        ? `已复制 ${blocks.length} 个区块的 AI 上下文`
        : "已复制此块 AI 上下文");
    },
    [editor, mcpServerPath, note.id, note.title, notesStateFile],
  );

  const handleMoveBlockHierarchy = useCallback(
    (blockId: string, action: "up" | "down" | "indent" | "outdent") => {
      if (note.locked) return;
      if (applyBlockHierarchyAction(editor as never, blockId, action)) {
        syncBlocks();
      }
    },
    [editor, note.locked, syncBlocks],
  );

  const handleMoveBlockToAnotherNote = useCallback(
    (block: NoteBlockLike, targetNoteId: string) => {
      if (note.locked || !block?.id || targetNoteId === note.id) return;
      const clone = cloneBlockForDuplicate(block);
      onMoveBlockToNote(clone, targetNoteId);
      editor.removeBlocks([block] as never);
      syncBlocks();
    },
    [editor, note.id, note.locked, onMoveBlockToNote, syncBlocks],
  );

  const blockCommentCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of note.comments ?? []) {
      if (!c.blockId || c.resolved) continue;
      counts.set(c.blockId, (counts.get(c.blockId) ?? 0) + 1);
    }
    return counts;
  }, [note.comments]);

  const otherNoteTargets = useMemo(
    () =>
      allNotes
        .filter((n) => n.id !== note.id)
        .map((n) => ({ id: n.id, title: n.title, icon: n.icon })),
    [allNotes, note.id],
  );

  const blockMenuCtxValue = useMemo<BlockMenuActionsContextValue>(
    () => ({
      noteId: note.id,
      noteTitle: note.title,
      noteUpdatedAt: note.updatedAt,
      locked: Boolean(note.locked),
      otherNotes: otherNoteTargets,
      blockCommentCounts,
      onCopyBlockLink: handleCopyBlockLink,
      onOpenBlockTab: onOpenBlockTab ? (blockId) => {
        const block = blockId ? editor.getBlock(blockId) : undefined;
        if (!block) return;
        flushPendingBlockSync();
        onOpenBlockTab({ noteId: note.id, blockId: block.id, label: extractBlockShortPreview(block, 42) });
      } : undefined,
      onDuplicateBlock: handleDuplicateBlock,
      onDeleteBlock: handleDeleteBlock,
      onOpenBlockComment: handleOpenBlockComment,
      onCopyBlockToAi: handleCopyBlockToAi,
      onMoveBlockHierarchy: handleMoveBlockHierarchy,
      onMoveBlockToNote: handleMoveBlockToAnotherNote,
      onAfterMutate: syncBlocks,
    }),
    [
      blockCommentCounts,
      editor,
      flushPendingBlockSync,
      onOpenBlockTab,
      handleCopyBlockLink,
      handleCopyBlockToAi,
      handleDeleteBlock,
      handleDuplicateBlock,
      handleMoveBlockHierarchy,
      handleMoveBlockToAnotherNote,
      handleOpenBlockComment,
      note.id,
      note.locked,
      note.title,
      note.updatedAt,
      otherNoteTargets,
      syncBlocks,
    ],
  );

  useEffect(() => {
    if (!pendingJump) return;
    let targetBlockId = pendingJump.blockId;
    if (!targetBlockId && pendingJump.anchor) {
      const needle = pendingJump.anchor.trim().toLowerCase();
      const entry = notesIndex.entries[note.id];
      const exact = entry?.headings.find((h) => h.text.trim().toLowerCase() === needle);
      const partial = exact ?? entry?.headings.find((h) => h.text.trim().toLowerCase().includes(needle));
      targetBlockId = partial?.blockId;
    }
    if (targetBlockId) {
      const id = targetBlockId;
      const timer = window.setTimeout(() => {
        jumpToBlock(id);
        onClearPendingJump?.();
      }, 120);
      return () => window.clearTimeout(timer);
    }
    onClearPendingJump?.();
  }, [jumpToBlock, note.id, notesIndex.entries, onClearPendingJump, pendingJump]);

  const noteLinkCtxValue = useMemo(
    () => ({
      notes: allNotes,
      currentFolderId: note.folderId ?? null,
      onOpenNote: (targetId: string, opts?: { blockId?: string; anchor?: string }) => {
        if (targetId === note.id && (opts?.blockId || opts?.anchor)) {
          let blkId = opts.blockId;
          if (!blkId && opts.anchor) {
            const needle = opts.anchor.trim().toLowerCase();
            const entry = notesIndex.entries[note.id];
            blkId =
              entry?.headings.find((h) => h.text.trim().toLowerCase() === needle)?.blockId ??
              entry?.headings.find((h) => h.text.trim().toLowerCase().includes(needle))?.blockId;
          }
          if (blkId) jumpToBlock(blkId);
          return;
        }
        onSelectNote(targetId, opts);
      },
      onCreateNoteFromLink,
    }),
    [allNotes, jumpToBlock, note.folderId, note.id, notesIndex.entries, onCreateNoteFromLink, onSelectNote],
  );

  const handleRestoreVersionSnapshot = useCallback(
    async (snap: NoteVersionSnapshot) => {
      if (blockSyncTimerRef.current !== null) {
        window.clearTimeout(blockSyncTimerRef.current);
        blockSyncTimerRef.current = null;
      }
      const nextBlocks =
        snap.blocks.length > 0
          ? (JSON.parse(JSON.stringify(snap.blocks)) as NoteBlockLike[])
          : [{ type: "paragraph" }];
      applyingExternalRef.current = true;
      try {
        editor.replaceBlocks(editor.document, nextBlocks as never);
      } finally {
        window.queueMicrotask(() => {
          applyingExternalRef.current = false;
        });
      }
      onPatchNote({ title: snap.title, blocks: nextBlocks });
    },
    [editor, onPatchNote],
  );

  const handleForkVersionAsNewNote = useCallback(
    (snap: NoteVersionSnapshot) => {
      const d = new Date(snap.ts);
      const tag = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
      const forked: KnowledgeNote = {
        ...note,
        id: `note_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        title: `${(snap.title || note.title || "未命名笔记").trim()}（${tag} 历史副本）`,
        pinned: false,
        locked: false,
        blocks: JSON.parse(JSON.stringify(snap.blocks)) as NoteBlockLike[],
        updatedAt: Date.now(),
      };
      onImportNote(forked);
      showAlert("已从历史快照创建新笔记副本", "success");
    },
    [note, onImportNote],
  );

  const coverDef = note.cover ? NOTE_COVER_THEMES[note.cover] : null;
  const menuFilter = pageMenuQuery.trim().toLowerCase();
  const matchesMenu = (keywords: string) =>
    !menuFilter || keywords.toLowerCase().includes(menuFilter);
  const closePageMenu = () => {
    setPageMenuOpen(false);
    setPageMenuQuery("");
    setPageSubmenu("none");
  };

  const updateTopbarActions = useCallback((next: NotesTopbarActionId[]) => {
    setTopbarActions(next);
    saveTopbarActions(next);
  }, []);

  const readDraggedActionId = (dt: DataTransfer): NotesTopbarActionId | null => {
    const raw = dt.getData(TOPBAR_DRAG_MIME) || draggingAction?.id || "";
    return isValidTopbarActionId(raw) ? raw : null;
  };

  const makeMenuDragHandlers = (id: NotesTopbarActionId) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent<HTMLElement>) => {
      e.dataTransfer.setData(TOPBAR_DRAG_MIME, id);
      e.dataTransfer.effectAllowed = "move";
      setDraggingAction({ id, fromBar: false });
    },
    onDragEnd: () => {
      setDraggingAction(null);
      setTopbarDropHint(null);
      setMenuRemoveHover(false);
    },
  });

  const handleInsertWebClipBlock = () =>
    insertBlockAfterCursor({
      type: "webClip",
      props: {
        url: "",
        rawInput: "",
        wechatToken: "",
        sourceKind: "web",
        domainLabel: "",
        title: "",
        author: "",
        summary: "",
        contentCache: "",
        imagesJson: "[]",
        collapsed: false,
        activeTab: "preview",
        userNote: "",
        chatSessionId: "",
        chatProjectId: "",
        widthPx: 0,
        heightPx: 380,
      },
    });

  const renderTopbarActionButton = (id: NotesTopbarActionId): React.ReactNode => {
    switch (id) {
      case "copy2ai":
        return (
          <Tooltip content={copiedAi ? "已复制 AI 上下文" : "Copy2AI：复制笔记位置、MCP 与附加提示词"}>
            <IconButton
              size="small"
              active={copiedAi}
              aria-label="Copy2AI"
              onClick={() => void handleCopy2Ai()}
            >
              {copiedAi ? <Check size={14} /> : <Link2 size={14} />}
            </IconButton>
          </Tooltip>
        );
      case "webClip":
        if (note.locked) return null;
        return (
          <Tooltip content="收集小红书 / 网页 / 传输助手文件 (/clip)">
            <IconButton size="small" aria-label="收集网页或小红书" onClick={handleInsertWebClipBlock}>
              <BookmarkPlus size={14} />
            </IconButton>
          </Tooltip>
        );
      case "components":
        if (note.locked) return null;
        return (
          <Tooltip content="组件仓库 & AI MCP (/widget)">
            <IconButton
              size="small"
              active={componentLibOpen}
              aria-label="组件仓库"
              onClick={() => setComponentLibOpen(true)}
            >
              <Blocks size={14} />
            </IconButton>
          </Tooltip>
        );
      case "fullWidth":
        return (
          <Tooltip content={note.fullWidth ? "切换为标准学术栏宽" : "切换为全宽页面"}>
            <IconButton
              size="small"
              active={Boolean(note.fullWidth)}
              aria-label="切换全宽页面"
              onClick={() => onPatchNote({ fullWidth: !note.fullWidth })}
            >
              <MoveHorizontal size={14} />
            </IconButton>
          </Tooltip>
        );
      case "surfaceTheme":
        return (
          <Tooltip
            content={
              surfaceTheme === "paper"
                ? "纸张配色：纯白学术纸（点击切换暖白宣纸）"
                : surfaceTheme === "warm"
                  ? "纸张配色：暖白宣纸（点击切换跟随暗色）"
                  : "纸张配色：跟随外观（点击切换纯白学术纸）"
            }
          >
            <IconButton size="small" aria-label="切换纸张配色" onClick={onCycleSurfaceTheme}>
              {surfaceTheme === "paper" ? (
                <Sun size={14} />
              ) : surfaceTheme === "warm" ? (
                <BookOpen size={14} />
              ) : (
                <Moon size={14} />
              )}
            </IconButton>
          </Tooltip>
        );
      case "share":
        return (
          <Tooltip content="协作 · 审阅批注 · 导出 LaTeX / 协作包">
            <div className="relative inline-flex">
              <IconButton
                size="small"
                active={shareModalOpen}
                aria-label="协作与导出"
                onClick={() => {
                  flushPendingBlockSync();
                  setShareModalOpen(true);
                }}
              >
                <Share2 size={14} />
              </IconButton>
              {(note.comments?.length ?? 0) > 0 && (
                <span className="pointer-events-none absolute -end-0.5 -top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-text px-1 font-mono text-[9px] text-background">
                  {note.comments!.length}
                </span>
              )}
            </div>
          </Tooltip>
        );
      case "history":
        return (
          <Tooltip content="版本历史（快照 / Diff / 恢复）">
            <IconButton
              size="small"
              active={historyModalOpen}
              aria-label="版本历史"
              onClick={() => {
                flushPendingBlockSync();
                setHistoryModalOpen(true);
              }}
            >
              <History size={14} />
            </IconButton>
          </Tooltip>
        );
      case "toc":
        return (
          <Tooltip content={tocOpen && rightPanelTab === "toc" ? "隐藏目录" : "显示页面大纲"}>
            <IconButton
              size="small"
              active={tocOpen && rightPanelTab === "toc"}
              aria-label="目录"
              onClick={() => {
                if (tocOpen && rightPanelTab === "toc") setTocOpen(false);
                else {
                  setRightPanelTab("toc");
                  setTocOpen(true);
                }
              }}
            >
              <ListTree size={14} />
            </IconButton>
          </Tooltip>
        );
      case "backlinks": {
        const blCount = (notesIndex.backlinks[note.id] ?? []).length;
        return (
          <Tooltip content={`反向链接与未链接提及 (${blCount})`}>
            <div className="relative inline-flex">
              <IconButton
                size="small"
                active={tocOpen && rightPanelTab === "backlinks"}
                aria-label="反向链接"
                onClick={() => {
                  if (tocOpen && rightPanelTab === "backlinks") setTocOpen(false);
                  else {
                    setRightPanelTab("backlinks");
                    setTocOpen(true);
                  }
                }}
              >
                <Link2 size={14} />
              </IconButton>
              {blCount > 0 && (
                <span className="pointer-events-none absolute -end-0.5 -top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-text px-1 font-mono text-[9px] text-background">
                  {blCount}
                </span>
              )}
            </div>
          </Tooltip>
        );
      }
      case "graph":
        return (
          <Tooltip content="笔记知识关系图谱（全局 / 局部）">
            <IconButton
              size="small"
              active={graphModalOpen}
              aria-label="知识图谱"
              onClick={() => setGraphModalOpen(true)}
            >
              <Network size={14} />
            </IconButton>
          </Tooltip>
        );
      case "smallText":
        return (
          <Tooltip content={note.smallText ? "恢复标准字号" : "切换为小字号"}>
            <IconButton
              size="small"
              active={Boolean(note.smallText)}
              aria-label="小字号"
              onClick={() => onPatchNote({ smallText: !note.smallText })}
            >
              <CaseLower size={14} />
            </IconButton>
          </Tooltip>
        );
      case "cover":
        return (
          <Tooltip content={note.cover ? "移除页眉横幅" : "添加页眉横幅"}>
            <IconButton
              size="small"
              active={Boolean(note.cover)}
              aria-label="页眉横幅"
              onClick={() => onPatchNote({ cover: note.cover ? null : "mist" })}
            >
              <Image size={14} />
            </IconButton>
          </Tooltip>
        );
      case "copyMd":
        return (
          <Tooltip content={copied ? "已复制 Markdown" : "拷贝页面内容 (Markdown)"}>
            <IconButton size="small" active={copied} aria-label="拷贝页面内容" onClick={() => void handleCopyMarkdown()}>
              {copied ? <Check size={14} /> : <Copy size={14} />}
            </IconButton>
          </Tooltip>
        );
      case "duplicate":
        return (
          <Tooltip content="创建页面副本 (Ctrl+D)">
            <IconButton size="small" aria-label="创建副本" onClick={() => onDuplicateNote(note.id)}>
              <CopyPlus size={14} />
            </IconButton>
          </Tooltip>
        );
      case "toggleAll":
        return (
          <Tooltip content="全部折叠 / 展开 (Ctrl+Alt+T)">
            <IconButton size="small" aria-label="全部折叠展开" onClick={() => handleToggleAllToggles()}>
              <ChevronsDownUp size={14} />
            </IconButton>
          </Tooltip>
        );
      case "pin":
        return (
          <Tooltip content={note.pinned ? "取消星标置顶" : "星标置顶"}>
            <IconButton
              size="small"
              active={Boolean(note.pinned)}
              aria-label="星标置顶"
              onClick={() => onPatchNote({ pinned: !note.pinned })}
            >
              <Star size={14} className={note.pinned ? "fill-current" : undefined} />
            </IconButton>
          </Tooltip>
        );
      case "lock":
        return (
          <Tooltip content={note.locked ? "解锁页面" : "锁定页面"}>
            <IconButton
              size="small"
              active={Boolean(note.locked)}
              aria-label="锁定页面"
              onClick={() => onPatchNote({ locked: !note.locked })}
            >
              {note.locked ? <Lock size={14} /> : <Unlock size={14} />}
            </IconButton>
          </Tooltip>
        );
      default:
        return null;
    }
  };

  const effectiveFont: "latex" | "sans" | "serif" =
    note.fontStyle === "sans" || note.fontStyle === "mono"
      ? "sans"
      : note.fontStyle === "serif"
        ? "serif"
        : "latex";

  return (
    <div
      className={`flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background ${fontClassFor(note.fontStyle)} ${
        note.smallText ? "orx-notes-small-text" : ""
      }`}
    >
      {/* Top Notion Breadcrumb & Action Bar */}
      <div className="relative flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border-variant/70 px-3">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden text-xs text-muted">
          <span className="shrink-0 font-medium text-subtext">{notesLabels().appNotes}</span>
          {folderName && (
            <>
              <span className="shrink-0">/</span>
              <span className="max-w-24 truncate text-subtext">{folderName}</span>
            </>
          )}
          {ancestors.map((anc) => (
            <span key={anc.id} className="flex min-w-0 shrink items-center gap-1.5 overflow-hidden">
              <span className="shrink-0">/</span>
              <button
                type="button"
                onClick={() => onSelectNote(anc.id)}
                className="max-w-28 truncate rounded px-1 py-0.5 text-subtext hover:bg-surface hover:text-text"
              >
                {anc.icon ? `${anc.icon} ` : ""}
                {anc.title.trim() || notesLabels().untitled}
              </button>
            </span>
          ))}
          <span className="hidden shrink-0 text-border lg:inline">·</span>
          <span className="hidden truncate text-[11px] text-muted lg:inline">
            {formatSavedTime(note.updatedAt)} · {stats.chars} 字
          </span>
          {note.locked && <Lock size={11} className="shrink-0 text-muted" />}
        </div>

        {/* Customizable Draggable Minimalist Academic Top Bar */}
        <div className="flex shrink-0 items-center gap-0.5">
          <div
            aria-label="自定义顶栏操作区"
            onDragOver={(e) => {
              if (!e.dataTransfer.types.includes(TOPBAR_DRAG_MIME) && !draggingAction) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              if (e.target === e.currentTarget) {
                setTopbarDropHint({ targetId: null, position: "after" });
              }
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setTopbarDropHint(null);
              }
            }}
            onDrop={(e) => {
              const draggedId = readDraggedActionId(e.dataTransfer);
              if (!draggedId) return;
              e.preventDefault();
              e.stopPropagation();
              const next = reorderTopbarActions(
                topbarActions,
                draggedId,
                topbarDropHint?.targetId ?? null,
                topbarDropHint?.position ?? "after",
              );
              updateTopbarActions(next);
              setDraggingAction(null);
              setTopbarDropHint(null);
            }}
            className={`relative z-40 flex items-center gap-0.5 rounded-md px-0.5 py-0.5 transition-all ${
              draggingAction
                ? "min-w-10 bg-surface/65 ring-1 ring-dashed ring-accent-blue/55"
                : ""
            }`}
          >
            {topbarActions.map((actionId) => {
              const node = renderTopbarActionButton(actionId);
              if (!node) return null;
              const isDropBefore =
                topbarDropHint?.targetId === actionId && topbarDropHint.position === "before";
              const isDropAfter =
                topbarDropHint?.targetId === actionId && topbarDropHint.position === "after";
              const isDraggingThis = draggingAction?.id === actionId;
              return (
                <div
                  key={actionId}
                  data-topbar-action={actionId}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData(TOPBAR_DRAG_MIME, actionId);
                    e.dataTransfer.effectAllowed = "move";
                    setDraggingAction({ id: actionId, fromBar: true });
                  }}
                  onDragOver={(e) => {
                    if (!e.dataTransfer.types.includes(TOPBAR_DRAG_MIME) && !draggingAction) return;
                    e.preventDefault();
                    e.stopPropagation();
                    e.dataTransfer.dropEffect = "move";
                    const rect = e.currentTarget.getBoundingClientRect();
                    const pos = e.clientX < rect.left + rect.width / 2 ? "before" : "after";
                    if (topbarDropHint?.targetId !== actionId || topbarDropHint.position !== pos) {
                      setTopbarDropHint({ targetId: actionId, position: pos });
                    }
                  }}
                  onDrop={(e) => {
                    const draggedId = readDraggedActionId(e.dataTransfer);
                    if (!draggedId) return;
                    e.preventDefault();
                    e.stopPropagation();
                    const rect = e.currentTarget.getBoundingClientRect();
                    const pos = e.clientX < rect.left + rect.width / 2 ? "before" : "after";
                    updateTopbarActions(reorderTopbarActions(topbarActions, draggedId, actionId, pos));
                    setDraggingAction(null);
                    setTopbarDropHint(null);
                  }}
                  onDragEnd={() => {
                    setDraggingAction(null);
                    setTopbarDropHint(null);
                    setMenuRemoveHover(false);
                  }}
                  className={`relative inline-flex cursor-grab items-center active:cursor-grabbing ${
                    isDraggingThis ? "opacity-35" : ""
                  }`}
                >
                  {isDropBefore && (
                    <span className="pointer-events-none absolute -start-0.5 top-1 bottom-1 z-50 w-0.5 rounded-full bg-accent-blue" />
                  )}
                  {node}
                  {isDropAfter && (
                    <span className="pointer-events-none absolute -end-0.5 top-1 bottom-1 z-50 w-0.5 rounded-full bg-accent-blue" />
                  )}
                </div>
              );
            })}
            {draggingAction && topbarActions.length === 0 && (
              <span className="px-2 text-[10px] text-subtext">松开放置到顶栏</span>
            )}
          </div>

          <div className="relative">
            <Tooltip content="外观布局、版本历史与更多操作">
              <IconButton
                size="small"
                active={pageMenuOpen}
                aria-label="页面设置"
                onClick={() => {
                  if (pageMenuOpen) {
                    closePageMenu();
                  } else {
                    setPageMenuQuery("");
                    setPageSubmenu("none");
                    setPageMenuOpen(true);
                  }
                }}
              >
                <MoreHorizontal size={15} />
              </IconButton>
            </Tooltip>

            {pageMenuOpen && (
              <>
                <div
                  className="fixed inset-0 z-30"
                  onClick={closePageMenu}
                  onDragOver={(e) => {
                    if (draggingAction) e.preventDefault();
                  }}
                />
                <div
                  role="menu"
                  aria-label="页面操作菜单"
                  onDragOver={(e) => {
                    if (!draggingAction?.fromBar) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    if (!menuRemoveHover) setMenuRemoveHover(true);
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                      setMenuRemoveHover(false);
                    }
                  }}
                  onDrop={(e) => {
                    if (!draggingAction?.fromBar) return;
                    const draggedId = readDraggedActionId(e.dataTransfer);
                    if (!draggedId) return;
                    e.preventDefault();
                    e.stopPropagation();
                    updateTopbarActions(removeTopbarAction(topbarActions, draggedId));
                    setDraggingAction(null);
                    setTopbarDropHint(null);
                    setMenuRemoveHover(false);
                  }}
                  className={`absolute end-0 top-8 z-40 w-64 rounded-xl border bg-background p-1.5 text-xs text-text shadow-xl transition-colors ${
                    menuRemoveHover ? "border-accent-blue ring-1 ring-accent-blue/40" : "border-border"
                  }`}
                >
                  {draggingAction?.fromBar && (
                    <div className="mb-1.5 rounded-lg border border-dashed border-accent-blue/60 bg-surface/75 px-2 py-1.5 text-center text-[11px] font-medium text-text">
                      松开将此按钮移出顶部栏
                    </div>
                  )}
                  {/* Notion-style Search Operations Bar */}
                  <div className="mb-1.5 flex h-7.5 items-center gap-1.5 rounded-lg border border-border-variant bg-surface/55 px-2 focus-within:border-border">
                    <Search size={12} className="shrink-0 text-muted" />
                    <input
                      autoFocus
                      value={pageMenuQuery}
                      onChange={(e) => setPageMenuQuery(e.target.value)}
                      placeholder="搜索操作..."
                      aria-label="搜索页面操作"
                      className="orx-ghost-input min-w-0 flex-1 text-xs text-text placeholder:text-muted"
                    />
                    {pageMenuQuery && (
                      <button
                        type="button"
                        onClick={() => setPageMenuQuery("")}
                        className="cursor-pointer text-muted hover:text-text"
                      >
                        <X size={11} />
                      </button>
                    )}
                  </div>

                  {/* 3-Column Academic Font Selector (`等宽` removed!) + Direct Appearance Switches (`小字号` & `全宽`) */}
                  {matchesMenu("字体 样式 学术排版 latex 默认 现代 衬线 font style") && (
                    <div className="px-1 pt-0.5 pb-1.5" onMouseEnter={() => setPageSubmenu("none")}>
                      <div className="mb-1.5 px-1 text-[11px] font-medium text-muted">字体样式</div>
                      <div className="grid grid-cols-3 gap-1">
                        {(
                          [
                            { id: "latex", label: "LaTeX", sample: "∑" },
                            { id: "sans", label: "默认", sample: "Ag" },
                            { id: "serif", label: "衬线体", sample: "Ag" },
                          ] as const
                        ).map((f) => {
                          const active = effectiveFont === f.id;
                          return (
                            <button
                              key={f.id}
                              type="button"
                              onClick={() => onPatchNote({ fontStyle: f.id })}
                              className={`flex cursor-pointer flex-col items-center rounded-lg border py-1.5 transition-colors ${
                                active
                                  ? "border-accent-blue bg-surface text-accent-blue"
                                  : "border-transparent text-subtext hover:bg-surface/70 hover:text-text"
                              }`}
                            >
                              <span
                                className={`text-sm font-semibold leading-tight ${
                                  f.id === "latex" || f.id === "serif" ? "font-serif" : ""
                                }`}
                              >
                                {f.sample}
                              </span>
                              <span className="mt-0.5 text-[10px]">{f.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {matchesMenu("外观 小字号 全宽 目录 横幅 small text full width toc cover appearance") && (
                    <div
                      className="border-t border-border-variant/70 pt-1.5 pb-1"
                      onMouseEnter={() => setPageSubmenu("none")}
                    >
                      <div className="mb-1 px-2 text-[11px] font-medium text-muted">外观</div>
                      <div className="flex flex-col gap-0.5">
                        {matchesMenu("外观 小字号 字号 small text font size") && (
                          <button
                            type="button"
                            role="switch"
                            aria-checked={Boolean(note.smallText)}
                            title="点击切换 · 拖到顶栏可固定"
                            {...makeMenuDragHandlers("smallText")}
                            onClick={() => onPatchNote({ smallText: !note.smallText })}
                            className="group/mrow flex h-8 w-full cursor-pointer items-center justify-between rounded-md px-1.5 text-text hover:bg-surface"
                          >
                            <span className="flex items-center gap-1.5">
                              <GripVertical size={11} className="shrink-0 text-muted/60 opacity-0 transition-opacity group-hover/mrow:opacity-100" />
                              <CaseLower size={13} className="text-subtext" />
                              <span>小字号</span>
                            </span>
                            <NotionSwitch checked={Boolean(note.smallText)} />
                          </button>
                        )}

                        {matchesMenu("外观 全宽 页面宽度 full width") && (
                          <button
                            type="button"
                            role="switch"
                            aria-checked={Boolean(note.fullWidth)}
                            title="点击切换 · 拖到顶栏可固定"
                            {...makeMenuDragHandlers("fullWidth")}
                            onClick={() => onPatchNote({ fullWidth: !note.fullWidth })}
                            className="group/mrow flex h-8 w-full cursor-pointer items-center justify-between rounded-md px-1.5 text-text hover:bg-surface"
                          >
                            <span className="flex items-center gap-1.5">
                              <GripVertical size={11} className="shrink-0 text-muted/60 opacity-0 transition-opacity group-hover/mrow:opacity-100" />
                              <MoveHorizontal size={13} className="text-subtext" />
                              <span>全宽</span>
                            </span>
                            <NotionSwitch checked={Boolean(note.fullWidth)} />
                          </button>
                        )}

                        {matchesMenu("外观 目录 大纲 toc outline") && (
                          <button
                            type="button"
                            role="switch"
                            aria-checked={tocOpen && rightPanelTab === "toc"}
                            title="点击切换 · 拖到顶栏可固定"
                            {...makeMenuDragHandlers("toc")}
                            onClick={() => {
                              if (tocOpen && rightPanelTab === "toc") setTocOpen(false);
                              else {
                                setRightPanelTab("toc");
                                setTocOpen(true);
                                closePageMenu();
                              }
                            }}
                            className="group/mrow flex h-8 w-full cursor-pointer items-center justify-between rounded-md px-1.5 text-text hover:bg-surface"
                          >
                            <span className="flex items-center gap-1.5">
                              <GripVertical size={11} className="shrink-0 text-muted/60 opacity-0 transition-opacity group-hover/mrow:opacity-100" />
                              <ListTree size={13} className="text-subtext" />
                              <span>目录</span>
                            </span>
                            <NotionSwitch checked={tocOpen && rightPanelTab === "toc"} />
                          </button>
                        )}

                        {matchesMenu("反链 反向链接 双链 backlinks mentions") && (
                          <button
                            type="button"
                            role="switch"
                            aria-checked={tocOpen && rightPanelTab === "backlinks"}
                            title="点击切换反链面板 · 拖到顶栏可固定"
                            {...makeMenuDragHandlers("backlinks")}
                            onClick={() => {
                              if (tocOpen && rightPanelTab === "backlinks") setTocOpen(false);
                              else {
                                setRightPanelTab("backlinks");
                                setTocOpen(true);
                                closePageMenu();
                              }
                            }}
                            className="group/mrow flex h-8 w-full cursor-pointer items-center justify-between rounded-md px-1.5 text-text hover:bg-surface"
                          >
                            <span className="flex items-center gap-1.5">
                              <GripVertical size={11} className="shrink-0 text-muted/60 opacity-0 transition-opacity group-hover/mrow:opacity-100" />
                              <Link2 size={13} className="text-subtext" />
                              <span>反向链接 ({(notesIndex.backlinks[note.id] ?? []).length})</span>
                            </span>
                            <NotionSwitch checked={tocOpen && rightPanelTab === "backlinks"} />
                          </button>
                        )}

                        {matchesMenu("图谱 知识图谱 关系网络 graph network") && (
                          <button
                            type="button"
                            role="menuitem"
                            title="打开知识图谱 · 拖到顶栏可固定"
                            {...makeMenuDragHandlers("graph")}
                            onClick={() => {
                              closePageMenu();
                              setGraphModalOpen(true);
                            }}
                            className="group/mrow flex h-8 w-full cursor-pointer items-center justify-between rounded-md px-1.5 text-text hover:bg-surface"
                          >
                            <span className="flex items-center gap-1.5">
                              <GripVertical size={11} className="shrink-0 text-muted/60 opacity-0 transition-opacity group-hover/mrow:opacity-100" />
                              <Network size={13} className="text-subtext" />
                              <span>知识图谱</span>
                            </span>
                            <span className="font-mono text-[10px] text-muted">Graph</span>
                          </button>
                        )}

                        {matchesMenu("外观 页眉横幅 封面 cover banner") && (
                          <button
                            type="button"
                            role="switch"
                            aria-checked={Boolean(note.cover)}
                            title="点击切换 · 拖到顶栏可固定"
                            {...makeMenuDragHandlers("cover")}
                            onClick={() => onPatchNote({ cover: note.cover ? null : "mist" })}
                            className="group/mrow flex h-8 w-full cursor-pointer items-center justify-between rounded-md px-1.5 text-text hover:bg-surface"
                          >
                            <span className="flex items-center gap-1.5">
                              <GripVertical size={11} className="shrink-0 text-muted/60 opacity-0 transition-opacity group-hover/mrow:opacity-100" />
                              <Image size={13} className="text-subtext" />
                              <span>页眉横幅</span>
                            </span>
                            <NotionSwitch checked={Boolean(note.cover)} />
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  <div className="my-1 border-t border-border-variant/70" />

                  {/* Copy2AI + Primary Notion Actions (all draggable to customize the Top Bar!) */}
                  {matchesMenu(`copy2ai ai prompt pi 提示词 复制给ai ${m.notes_copy_ai_prompt()}`) && (
                    <button
                      type="button"
                      role="menuitem"
                      onMouseEnter={() => setPageSubmenu("none")}
                      onClick={() => {
                        closePageMenu();
                        try {
                          dialogs.showCustomDialog({
                            component: CopyAiPromptDialog,
                            props: { initialPrompt: loadCopyAiPrompt() },
                            onCancel: "close",
                            onConfirm: (prompt) => saveCopyAiPrompt(prompt),
                          });
                        } catch (error) {
                          showAlert(error instanceof Error ? error.message : String(error), "error");
                        }
                      }}
                      className="flex h-8 w-full cursor-pointer items-center gap-1.5 rounded-md px-1.5 ps-6 text-text hover:bg-surface"
                    >
                      <Sparkles size={13} className="text-subtext" />
                      <span>{m.notes_copy_ai_prompt()}</span>
                    </button>
                  )}
                  {matchesMenu("copy2ai ai mcp 复制给ai 位置 协同 编辑") && (
                    <button
                      type="button"
                      role="menuitem"
                      title="点击复制给 AI · 拖到顶栏可固定或调序"
                      {...makeMenuDragHandlers("copy2ai")}
                      onMouseEnter={() => setPageSubmenu("none")}
                      onClick={() => {
                        closePageMenu();
                        void handleCopy2Ai();
                      }}
                      className="group/mrow flex h-8 w-full cursor-pointer items-center justify-between rounded-md px-1.5 text-text hover:bg-surface"
                    >
                      <span className="flex items-center gap-1.5">
                        <GripVertical size={11} className="shrink-0 text-muted/60 opacity-0 transition-opacity group-hover/mrow:opacity-100" />
                        {copiedAi ? <Check size={13} className="text-subtext" /> : <Link2 size={13} className="text-subtext" />}
                        <span>Copy2AI</span>
                      </span>
                      <span className="font-mono text-[10px] text-muted">MCP</span>
                    </button>
                  )}

                  {matchesMenu("拷贝页面内容 复制 markdown copy") && (
                    <button
                      type="button"
                      role="menuitem"
                      title="点击复制 · 拖到顶栏可固定"
                      {...makeMenuDragHandlers("copyMd")}
                      onMouseEnter={() => setPageSubmenu("none")}
                      onClick={() => {
                        closePageMenu();
                        void handleCopyMarkdown();
                      }}
                      className="group/mrow flex h-8 w-full cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-text hover:bg-surface"
                    >
                      <GripVertical size={11} className="shrink-0 text-muted/60 opacity-0 transition-opacity group-hover/mrow:opacity-100" />
                      {copied ? <Check size={13} className="text-subtext" /> : <Copy size={13} className="text-subtext" />}
                      <span>拷贝页面内容</span>
                    </button>
                  )}

                  {matchesMenu("创建副本 复制页面 duplicate") && (
                    <button
                      type="button"
                      role="menuitem"
                      title="点击创建副本 · 拖到顶栏可固定"
                      {...makeMenuDragHandlers("duplicate")}
                      onMouseEnter={() => setPageSubmenu("none")}
                      onClick={() => {
                        closePageMenu();
                        onDuplicateNote(note.id);
                      }}
                      className="group/mrow flex h-8 w-full cursor-pointer items-center justify-between rounded-md px-1.5 text-text hover:bg-surface"
                    >
                      <span className="flex items-center gap-1.5">
                        <GripVertical size={11} className="shrink-0 text-muted/60 opacity-0 transition-opacity group-hover/mrow:opacity-100" />
                        <CopyPlus size={13} className="text-subtext" />
                        <span>创建副本</span>
                      </span>
                      <span className="font-mono text-[10px] text-muted">Ctrl+D</span>
                    </button>
                  )}

                  {matchesMenu("版本历史 快照 回滚 history version snapshot") && (
                    <button
                      type="button"
                      role="menuitem"
                      title="点击查看版本历史 · 拖到顶栏可固定"
                      {...makeMenuDragHandlers("history")}
                      onMouseEnter={() => setPageSubmenu("none")}
                      onClick={() => {
                        flushPendingBlockSync();
                        closePageMenu();
                        setHistoryModalOpen(true);
                      }}
                      className="group/mrow flex h-8 w-full cursor-pointer items-center justify-between rounded-md px-1.5 text-text hover:bg-surface"
                    >
                      <span className="flex items-center gap-1.5">
                        <GripVertical size={11} className="shrink-0 text-muted/60 opacity-0 transition-opacity group-hover/mrow:opacity-100" />
                        <History size={13} className="text-subtext" />
                        <span>版本历史</span>
                      </span>
                      <span className="text-[10px] text-muted">快照 / Diff</span>
                    </button>
                  )}

                  {matchesMenu("全部折叠 展开 toggle collapse") && (
                    <button
                      type="button"
                      role="menuitem"
                      title="点击折叠/展开 · 拖到顶栏可固定"
                      {...makeMenuDragHandlers("toggleAll")}
                      onMouseEnter={() => setPageSubmenu("none")}
                      onClick={() => {
                        closePageMenu();
                        handleToggleAllToggles();
                      }}
                      className="group/mrow flex h-8 w-full cursor-pointer items-center justify-between rounded-md px-1.5 text-text hover:bg-surface"
                    >
                      <span className="flex items-center gap-1.5">
                        <GripVertical size={11} className="shrink-0 text-muted/60 opacity-0 transition-opacity group-hover/mrow:opacity-100" />
                        <ChevronsDownUp size={13} className="text-subtext" />
                        <span>全部折叠 / 展开</span>
                      </span>
                      <span className="font-mono text-[10px] text-muted">Ctrl+Alt+T</span>
                    </button>
                  )}

                  {matchesMenu("星标置顶 收藏 star pin") && (
                    <button
                      type="button"
                      role="menuitem"
                      title="点击置顶 · 拖到顶栏可固定"
                      {...makeMenuDragHandlers("pin")}
                      onMouseEnter={() => setPageSubmenu("none")}
                      onClick={() => onPatchNote({ pinned: !note.pinned })}
                      className="group/mrow flex h-8 w-full cursor-pointer items-center justify-between rounded-md px-1.5 text-text hover:bg-surface"
                    >
                      <span className="flex items-center gap-1.5">
                        <GripVertical size={11} className="shrink-0 text-muted/60 opacity-0 transition-opacity group-hover/mrow:opacity-100" />
                        <Star size={13} className="text-subtext" />
                        <span>星标置顶</span>
                      </span>
                      <NotionSwitch checked={Boolean(note.pinned)} />
                    </button>
                  )}

                  {matchesMenu("锁定页面 只读 lock") && (
                    <button
                      type="button"
                      role="menuitem"
                      title="点击锁定 · 拖到顶栏可固定"
                      {...makeMenuDragHandlers("lock")}
                      onMouseEnter={() => setPageSubmenu("none")}
                      onClick={() => onPatchNote({ locked: !note.locked })}
                      className="group/mrow flex h-8 w-full cursor-pointer items-center justify-between rounded-md px-1.5 text-text hover:bg-surface"
                    >
                      <span className="flex items-center gap-1.5">
                        <GripVertical size={11} className="shrink-0 text-muted/60 opacity-0 transition-opacity group-hover/mrow:opacity-100" />
                        {note.locked ? <Lock size={13} className="text-subtext" /> : <Unlock size={13} className="text-subtext" />}
                        <span>锁定页面</span>
                      </span>
                      <NotionSwitch checked={Boolean(note.locked)} />
                    </button>
                  )}

                  {matchesMenu("移至垃圾箱 删除 delete") && (
                    <button
                      type="button"
                      role="menuitem"
                      onMouseEnter={() => setPageSubmenu("none")}
                      onClick={() => {
                        closePageMenu();
                        onDeleteNote(note.id);
                      }}
                      className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-ink-red hover:bg-surface"
                    >
                      <Trash2 size={13} />
                      <span>移至垃圾箱</span>
                    </button>
                  )}

                  <div className="my-1 border-t border-border-variant/70" />

                  {/* `⋯ 更多 >` Sub-Menu (Subpage · Import MD · Export MD) */}
                  {matchesMenu("更多 新建子页面 导入 导出 markdown subpage import export") && (
                    <div
                      className="relative"
                      onMouseEnter={() => setPageSubmenu("more")}
                    >
                      <button
                        type="button"
                        role="menuitem"
                        aria-expanded={pageSubmenu === "more"}
                        onClick={() => setPageSubmenu((cur) => (cur === "more" ? "none" : "more"))}
                        className={`flex h-8 w-full cursor-pointer items-center justify-between rounded-md px-2 text-text hover:bg-surface ${
                          pageSubmenu === "more" ? "bg-surface" : ""
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <MoreHorizontal size={13} className="text-subtext" />
                          <span>更多</span>
                        </span>
                        <ChevronRight size={12} className="text-muted" />
                      </button>

                      {(pageSubmenu === "more" || Boolean(menuFilter)) && (
                        <div className="mt-1 rounded-xl border border-border bg-background p-1.5 shadow-xl sm:absolute sm:end-full sm:bottom-0 sm:mt-0 sm:me-1.5 sm:w-52">
                          <button
                            type="button"
                            onClick={() => {
                              closePageMenu();
                              onNewSubpage(note.id);
                            }}
                            className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-text hover:bg-surface"
                          >
                            <FilePlus2 size={13} className="text-subtext" />
                            <span>新建子页面</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              closePageMenu();
                              setImportModalOpen(true);
                            }}
                            className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-text hover:bg-surface"
                          >
                            <Upload size={13} className="text-subtext" />
                            <span>导入 Markdown</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              closePageMenu();
                              void handleDownloadMarkdown();
                            }}
                            className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-text hover:bg-surface"
                          >
                            <FileDown size={13} className="text-subtext" />
                            <span>导出为 .md 文件</span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Notion-style Footer Metadata + Topbar Drag Hint / Reset */}
                  <div className="mt-1 border-t border-border-variant/70 px-2 pt-2 pb-1 text-[10.5px] leading-relaxed text-muted">
                    <div className="flex items-center justify-between gap-2">
                      <span>拖拽菜单项到顶栏可自定义排序</span>
                      {isCustomTopbarActions(topbarActions) && (
                        <button
                          type="button"
                          onClick={() => updateTopbarActions([...DEFAULT_TOPBAR_ACTIONS])}
                          title="恢复默认顶部栏"
                          className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 rounded px-1 py-0.5 text-[10px] text-subtext hover:bg-surface hover:text-text"
                        >
                          <RotateCcw size={10} />
                          <span>还原</span>
                        </button>
                      )}
                    </div>
                    <div className="mt-1">上次编辑日期</div>
                    <div className="text-subtext">{formatFullEditTimestamp(note.updatedAt)}</div>
                    <div className="mt-0.5 tabular-nums">
                      {stats.blocks} 个块 · {stats.chars.toLocaleString()} 个字
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Main Editor + Optional Right Floating TOC */}
      <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <div
          data-notes-scroll-viewport=""
          className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto"
        >
          {/* Optional Notion Cover Banner (dark-mode aware) */}
          {coverDef && (
            <div
              className="group/cover relative h-24 w-full shrink-0 border-b border-border-variant/50 transition-all"
              style={{ background: dark ? coverDef.dark : coverDef.light }}
            >
              {!note.locked && (
                <div className="absolute end-4 bottom-2.5 flex items-center gap-1.5 opacity-80 transition-opacity hover:opacity-100">
                  <button
                    type="button"
                    onClick={() => setCoverPickerOpen((v) => !v)}
                    className="rounded-md border border-border/80 bg-background/85 px-2 py-1 text-[11px] font-medium text-text backdrop-blur-xs hover:bg-background"
                  >
                    更换封面
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onPatchNote({ cover: null });
                      setCoverPickerOpen(false);
                    }}
                    className="rounded-md border border-border/80 bg-background/85 px-2 py-1 text-[11px] text-subtext backdrop-blur-xs hover:bg-background hover:text-text"
                  >
                    移除
                  </button>
                </div>
              )}
              {coverPickerOpen && (
                <>
                  <div className="fixed inset-0 z-20" onClick={() => setCoverPickerOpen(false)} />
                  <div className="absolute end-4 top-24 z-30 mt-1 flex flex-wrap gap-1.5 rounded-xl border border-border bg-background p-2 shadow-lg">
                  {(Object.keys(NOTE_COVER_THEMES) as NoteCoverTheme[]).map((key) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        onPatchNote({ cover: key });
                        setCoverPickerOpen(false);
                      }}
                      className="flex flex-col items-center gap-1 rounded-md p-1 hover:bg-surface"
                    >
                      <span
                        className="h-7 w-14 rounded border border-border"
                        style={{ background: dark ? NOTE_COVER_THEMES[key].dark : NOTE_COVER_THEMES[key].light }}
                      />
                      <span className="text-[10px] text-subtext">{NOTE_COVER_THEMES[key].label}</span>
                    </button>
                  ))}
                  </div>
                </>
              )}
            </div>
          )}

          <div
            data-notes-scroll-canvas=""
            className={`min-w-0 w-full ps-14 pe-6 py-8 sm:ps-16 sm:pe-12 sm:py-10 ${
              note.fullWidth ? "mx-auto max-w-none" : "mx-auto max-w-3xl"
            } pb-32`}
          >
            {/* Restrained LaTeX Academic Paper Header (Centered by default in LaTeX mode, Zero Clutter!) */}
            <header
              className={`group/header relative mb-6 border-b border-border-variant/80 pb-4 ${
                (note.fontStyle ?? "latex") === "latex" ? "text-center" : ""
              }`}
            >
              <div
                className={`relative flex items-start gap-2 ${
                  (note.fontStyle ?? "latex") === "latex" ? "justify-center" : ""
                }`}
              >
                {note.icon ? (
                  <button
                    type="button"
                    disabled={note.locked}
                    onClick={() => setIconPickerOpen((v) => !v)}
                    className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-2xl leading-none transition-colors hover:bg-surface disabled:cursor-default"
                  >
                    {note.icon}
                  </button>
                ) : (
                  !note.locked && (
                    <button
                      type="button"
                      title="设置图标"
                      aria-label="添加图标"
                      onClick={() => setIconPickerOpen((v) => !v)}
                      className="absolute -start-7 top-1.5 flex h-6 w-6 cursor-pointer items-center justify-center rounded text-muted opacity-0 transition-opacity group-hover/header:opacity-65 hover:bg-surface hover:text-text hover:opacity-100"
                    >
                      <Smile size={13} />
                    </button>
                  )
                )}

                <textarea
                  ref={titleRef}
                  rows={1}
                  spellCheck={false}
                  value={note.title}
                  readOnly={note.locked}
                  placeholder={notesLabels().untitled}
                  onChange={(event) => onPatchNote({ title: event.target.value })}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      const first = editor.document[0];
                      if (first) {
                        try {
                          editor.setTextCursorPosition(first, "start");
                        } catch {
                          // Ignore non-text block
                        }
                      }
                      editor.focus();
                    }
                  }}
                  className={`orx-ghost-input m-0 w-full resize-none overflow-hidden font-bold leading-snug tracking-tight text-text placeholder:text-muted/45 ${
                    note.smallText ? "text-xl sm:text-[22px]" : "text-2xl sm:text-[28px]"
                  } ${
                    effectiveFont === "latex" ? "text-center" : ""
                  }`}
                />

                {iconPickerOpen && !note.locked && (
                  <>
                    <div className="fixed inset-0 z-20" onClick={() => setIconPickerOpen(false)} />
                    <div className="absolute start-0 top-10 z-30 w-60 rounded-xl border border-border bg-background p-2.5 text-start shadow-xl">
                      <div className="mb-1.5 flex items-center justify-between text-[11px] text-muted">
                        <span>图标</span>
                        {note.icon && (
                          <button
                            type="button"
                            onClick={() => {
                              onPatchNote({ icon: null });
                              setIconPickerOpen(false);
                            }}
                            className="text-subtext hover:text-text"
                          >
                            移除
                          </button>
                        )}
                      </div>
                      <div className="grid grid-cols-8 gap-1">
                        {NOTE_ICON_PRESETS.map((emoji) => (
                          <button
                            key={emoji}
                            type="button"
                            onClick={() => {
                              onPatchNote({ icon: emoji });
                              setIconPickerOpen(false);
                            }}
                            className="flex h-7 w-7 items-center justify-center rounded-md text-base hover:bg-surface"
                          >
                            {emoji}
                          </button>
                        ))}
                      </div>
                    </div>
                  </>
                )}
              </div>

              {/* Subtle Single-Line Academic Metadata & Icon-Only Tag Trigger */}
              <div
                className={`mt-2.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted ${
                  (note.fontStyle ?? "latex") === "latex" ? "justify-center" : ""
                }`}
              >
                <span>{new Date(note.updatedAt).toISOString().slice(0, 10)}</span>
                <span>·</span>
                <span>{stats.chars} 字</span>
                {folderName && (
                  <>
                    <span>·</span>
                    <span className="inline-flex items-center gap-1 text-subtext">
                      <Folder size={10.5} />
                      <span>{folderName}</span>
                    </span>
                  </>
                )}
                {(note.tags ?? []).length > 0 && <span>·</span>}
                {(note.tags ?? []).map((tag) => (
                  <span
                    key={tag}
                    className="group/tag relative inline-flex h-[19px] items-center gap-1 rounded-full border border-border-variant/85 bg-surface/50 px-2 text-[10.5px] font-medium tracking-wide text-subtext transition-colors hover:border-border hover:bg-surface hover:text-text"
                  >
                    <span className="h-1 w-1 shrink-0 rounded-full bg-subtext/55" />
                    <span>{tag}</span>
                    {!note.locked && (
                      <button
                        type="button"
                        aria-label={`移除标签 ${tag}`}
                        onClick={() =>
                          onPatchNote({ tags: (note.tags ?? []).filter((t) => t !== tag) })
                        }
                        className="ms-0.5 inline-flex h-3 w-3 cursor-pointer items-center justify-center rounded-full text-muted opacity-45 transition-opacity group-hover/tag:opacity-100 hover:bg-panel hover:text-text"
                      >
                        <X size={8.5} />
                      </button>
                    )}
                  </span>
                ))}
                {!note.locked &&
                  (addingTag ? (
                    <input
                      autoFocus
                      value={tagDraft}
                      onChange={(e) => setTagDraft(e.target.value)}
                      onBlur={handleAddTag}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleAddTag();
                        } else if (e.key === "Escape") {
                          setAddingTag(false);
                          setTagDraft("");
                        }
                      }}
                      placeholder="输入标签回车…"
                      className="orx-ghost-input w-20 border-b border-border text-[11.5px] text-text placeholder:text-muted/60"
                    />
                  ) : (
                    <button
                      type="button"
                      title="添加标签"
                      aria-label="添加标签"
                      onClick={() => setAddingTag(true)}
                      className="inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-muted/75 transition-colors hover:bg-surface hover:text-text"
                    >
                      <Plus size={11} />
                    </button>
                  ))}
              </div>
            </header>

            {/* Row-as-Page parent database breadcrumb */}
            {note.databaseId &&
              (() => {
                const parentDb = allNotes.find((n) => n.id === note.databaseId);
                if (!parentDb) return null;
                return (
                  <div className="mb-3 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectNote(parentDb.id)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border-variant bg-surface/50 px-2 py-1 text-[11px] text-subtext transition-colors hover:border-border hover:text-text"
                    >
                      <span>←</span>
                      <span>{parentDb.icon || "📊"}</span>
                      <span>返回数据表「{parentDb.title || "数据表"}」</span>
                    </button>
                  </div>
                );
              })()}

            {/* Full-Page Row-as-Page Database View (`kind === "database"`) */}
            {note.kind === "database" && note.database && onCreateDatabaseRow && onPatchRowNote && (
              <div className="mb-5">
                <Suspense fallback={<div className="py-6 text-center text-xs text-muted">加载数据表…</div>}>
                  <LazyNotesDatabaseView
                    databaseNote={note}
                    allNotes={allNotes}
                    editable={!note.locked}
                    onOpenNote={(nid) => onSelectNote(nid)}
                    onCreateRow={onCreateDatabaseRow}
                    onPatchRow={onPatchRowNote}
                    onTrashRow={onDeleteNote}
                  />
                </Suspense>
              </div>
            )}

            {/* Media Library Gallery View (`素材库（图/视频）` / `收藏`) */}
            {skipProseMirrorForGallery && (
                  <MediaGalleryView
                    key={note.id}
                    noteId={note.id}
                    revision={note.updatedAt}
                    blocks={note.blocks}
                    editable={!note.locked}
                    onReplaceBlocks={(nextBlocks) => {
                      if (blockSyncTimerRef.current !== null) {
                        window.clearTimeout(blockSyncTimerRef.current);
                        blockSyncTimerRef.current = null;
                      }
                      const safeBlocks =
                        nextBlocks.length > 0 ? nextBlocks : [{ type: "paragraph" }];
                      onPatchNote({ blocks: safeBlocks });
                    }}
                    onSwitchToDocument={() => {
                      const safeBlocks =
                        note.blocks.length > 0 ? note.blocks : [{ type: "paragraph" }];
                      applyingExternalRef.current = true;
                      try {
                        editor.replaceBlocks(editor.document, safeBlocks as never);
                      } finally {
                        window.queueMicrotask(() => {
                          applyingExternalRef.current = false;
                        });
                      }
                      setMediaViewMode("document");
                    }}
                    onPinBookmarkTabs={
                      host.onPinFloatingItem
                        ? () => {
                            const bm = customComponents.find(
                              (c) => c.manifest.id === "bookmark-tabs",
                            );
                            host.onPinFloatingItem?.({
                              id: "widget:standalone:bookmark-tabs",
                              kind: "widget",
                              title: "浏览器收藏夹 · 标签组",
                              icon: "🔖",
                              componentId: "bookmark-tabs",
                              propsJson: JSON.stringify(bm?.manifest.defaultProps ?? {}),
                            });
                          }
                        : undefined
                    }
                  />
              )}

            {/* Quick Social / Xiaohongshu / Bookmark Tab-Group Bar inside `素材库（图/视频）` (Document Mode) */}
            {!note.locked &&
              (note.id === MEDIA_ASSET_NOTE_ID ||
                note.title.includes("素材库") ||
                note.title.trim() === "收藏") &&
              mediaViewMode === "document" && (
                <div className="mb-4 flex flex-col gap-2 rounded-xl border border-border-variant bg-surface/40 p-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2 pb-1">
                    <span className="text-[11px] text-subtext">当前为原始文档块视图</span>
                    <button
                      type="button"
                      onClick={() => setMediaViewMode("gallery")}
                      className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border border-border-variant bg-background px-2 text-[11px] font-medium text-text hover:border-border"
                    >
                      <span>← 返回画廊视图</span>
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <input
                      value={socialQuickInput}
                      disabled={socialSubmitting}
                      onChange={(e) => setSocialQuickInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.nativeEvent.isComposing && socialQuickInput.trim()) {
                          e.preventDefault();
                          void (async () => {
                            const raw = socialQuickInput.trim();
                            const parsed = parseSocialShareInput(raw);
                            if (!parsed) {
                              showAlert("请粘贴含 http(s):// 的小红书分享口令、B站或网页链接", "error");
                              return;
                            }
                            setSocialSubmitting(true);
                            try {
                              let resolvedUrl = parsed.url;
                              let title = parsed.extractedTitle;
                              let summary = parsed.summary;
                              let cover = "";
                              try {
                                const r = await fetch(
                                  `/__notes/unfurl?url=${encodeURIComponent(parsed.url)}`,
                                  { cache: "no-store" },
                                );
                                const d = (await r.json()) as {
                                  resolvedUrl?: string;
                                  title?: string;
                                  description?: string;
                                  coverImage?: string;
                                };
                                if (d.resolvedUrl) resolvedUrl = d.resolvedUrl;
                                if (!title && d.title) title = d.title;
                                if (!summary && d.description) summary = d.description;
                                if (d.coverImage) cover = d.coverImage;
                              } catch {
                                // fallback to parsed share text
                              }
                              const meta = detectSocialPlatform(resolvedUrl);
                              const finalTitle = title || `${meta.platformLabel} 灵感收藏`;
                              insertBlockAfterCursor({
                                type: "mediaAsset",
                                props: {
                                  kind: "social",
                                  src: cover || resolvedUrl,
                                  linkUrl: resolvedUrl,
                                  platform: meta.platformLabel,
                                  summary: summary.slice(0, 220),
                                  name: finalTitle,
                                  caption: finalTitle,
                                  sourceLabel: meta.platformLabel,
                                  widthPx: 0,
                                },
                              });
                              setSocialQuickInput("");
                              showAlert(`已收入素材库：${finalTitle.slice(0, 24)}`, "success");
                            } finally {
                              setSocialSubmitting(false);
                            }
                          })();
                        }
                      }}
                      placeholder="粘贴小红书分享口令（如【标题】http://xhslink.com/...）、B站视频或网页链接，回车一键入库…"
                      className="h-7 min-w-52 flex-1 rounded-md border border-border-variant bg-background px-2.5 text-xs text-text outline-none focus:border-border"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        insertBlockAfterCursor({
                          type: "mediaAsset",
                          props: {
                            kind: "social",
                            src: "https://www.xiaohongshu.com/explore",
                            linkUrl: "https://www.xiaohongshu.com/explore",
                            platform: "小红书",
                            summary:
                              "双臂灵巧手叠衣服零倍速遥操作实测 · 腕部鱼眼相机视角与柔顺阻抗控制经验笔记",
                            name: "双臂灵巧手真机遥操作实测与硬件拆解",
                            caption: "双臂灵巧手真机遥操作实测与硬件拆解",
                            sourceLabel: "小红书",
                            widthPx: 0,
                          },
                        });
                      }}
                      className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-border-variant bg-background px-2 text-[11px] text-subtext hover:border-border hover:text-text"
                    >
                      <span>📕</span>
                      <span>+ 小红书示例</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const bm = customComponents.find((c) => c.manifest.id === "bookmark-tabs");
                        handleInsertWidgetBlock("bookmark-tabs", bm?.manifest.defaultProps ?? {});
                      }}
                      className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-border-variant bg-background px-2 text-[11px] text-subtext hover:border-border hover:text-text"
                    >
                      <span>🔖</span>
                      <span>+ 收藏夹标签组</span>
                    </button>
                    {host.onPinFloatingItem && (
                      <button
                        type="button"
                        onClick={() => {
                          const bm = customComponents.find(
                            (c) => c.manifest.id === "bookmark-tabs",
                          );
                          host.onPinFloatingItem?.({
                            id: "widget:standalone:bookmark-tabs",
                            kind: "widget",
                            title: "浏览器收藏夹 · 标签组",
                            icon: "🔖",
                            componentId: "bookmark-tabs",
                            propsJson: JSON.stringify(bm?.manifest.defaultProps ?? {}),
                          });
                        }}
                        title="把浏览器收藏夹置为常驻悬浮组件窗"
                        className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-border-variant bg-background px-2 text-[11px] text-subtext hover:border-border hover:text-text"
                      >
                        <PictureInPicture2 size={11.5} />
                        <span>悬浮收藏夹</span>
                      </button>
                    )}
                  </div>
                </div>
              )}

            {/* BlockNote Notion-Aligned Editor */}
            <div
              ref={editorContainerRef}
              spellCheck={false}
              className={`orx-notes-editor relative ${
                (note.id === MEDIA_ASSET_NOTE_ID ||
                  note.title.includes("素材库") ||
                  note.title.trim() === "收藏") &&
                mediaViewMode === "gallery"
                  ? "hidden"
                  : ""
              }`}
              onFocusCapture={(event) => releaseNoteCardSelection(editor, event.target)}
              onPasteCapture={(event) => {
                if (note.locked) return;
                const target = event.target as HTMLElement | null;
                if (target?.closest?.(NOTES_CARD_ISLAND_SELECTOR)) {
                  return;
                }
                const dt = event.clipboardData;
                if (!dt) return;
                const files: File[] = [];
                if (dt.items) {
                  for (const item of Array.from(dt.items)) {
                    if (item.kind === "file" && (item.type.startsWith("image/") || item.type.startsWith("video/"))) {
                      const f = item.getAsFile();
                      if (f) files.push(f);
                    }
                  }
                }
                if (files.length === 0 && dt.files) {
                  for (const f of Array.from(dt.files)) {
                    if (f.type.startsWith("image/") || f.type.startsWith("video/")) {
                      files.push(f);
                    }
                  }
                }
                if (files.length === 0) {
                  const pastedText = dt.getData("text/plain") ?? "";
                  const pastedLinks = pastedText.trim().split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
                  const internalLinks = pastedLinks.flatMap((href) => {
                    if (/\s/.test(href)) return [];
                    const parsed = parseInternalNoteLink(href);
                    const targetNote = parsed && allNotes.find((n) => n.id === parsed.noteId);
                    if (parsed && targetNote) {
                      const block = parsed.blockId ? findBlockInTree(targetNote.blocks, parsed.blockId) : null;
                      const title = targetNote.title.trim() || "未命名笔记";
                      const snippet = block ? extractBlockShortPreview(block, 36) : "";
                      const text = snippet ? `↗ ${title} › ${snippet}` : `↗ ${title}`;
                      return [{ type: "link", href, content: [{ type: "text", text, styles: {} }] }];
                    }
                    const component = parseComponentLink(href);
                    if (component) {
                      const name = component.kind === "native"
                        ? NATIVE_COMPONENT_TITLES[component.id] ?? component.id
                        : customComponents.find((c) => c.manifest.id === component.id)?.manifest.name
                          ?? component.id;
                      return [{
                        type: "link",
                        href,
                        content: [{ type: "text", text: `↗ 组件：${name}`, styles: {} }],
                      }];
                    }
                    return [];
                  });
                  if (internalLinks.length > 0 && internalLinks.length === pastedLinks.length) {
                    event.preventDefault();
                    event.stopPropagation();
                    editor.insertInlineContent(internalLinks.flatMap((link, index) => index ? ["\n", link] : [link]) as never);
                    syncBlocks();
                    return;
                  }
                  if (shouldAutoConvertPastedClip(pastedText)) {
                    const pos = editor.getTextCursorPosition();
                    if (pos?.block?.type === "paragraph") {
                      const existingText = Array.isArray(pos.block.content)
                        ? pos.block.content
                            .map((item) => (item.type === "text" ? item.text : ""))
                            .join("")
                            .trim()
                        : "";
                      if (existingText.length === 0) {
                        const parsed = parseShareTextOrUrl(pastedText);
                        if (parsed) {
                          event.preventDefault();
                          event.stopPropagation();
                          editor.updateBlock(pos.block, {
                            type: "webClip",
                            props: {
                              url: parsed.url,
                              rawInput: pastedText.trim(),
                              wechatToken: "",
                              sourceKind: parsed.sourceKind,
                              domainLabel: parsed.domainLabel,
                              title: parsed.hintTitle || parsed.url,
                              author: "",
                              summary: parsed.hintBody || "",
                              contentCache: "",
                              imagesJson: "[]",
                              collapsed: false,
                              activeTab: "preview",
                              userNote: "",
                              chatSessionId: "",
                              chatProjectId: "",
                              widthPx: 0,
                              heightPx: 380,
                            },
                          });
                          syncBlocks();
                        }
                      }
                    }
                  }
                  return;
                }
                event.preventDefault();
                event.stopPropagation();
                void (async () => {
                  for (const f of files) {
                    try {
                      const uploaded = await uploadNoteMediaFile(f);
                      insertBlockAfterCursor({
                        type: "mediaAsset",
                        props: {
                          kind: uploaded.kind,
                          src: uploaded.url,
                          name: uploaded.name,
                          caption: "",
                          sourceLabel: "粘贴",
                          widthPx: 0,
                        },
                      });
                    } catch (err) {
                      showAlert(err instanceof Error ? err.message : "粘贴图片失败", "error");
                    }
                  }
                })();
              }}
              onDropCapture={(event) => {
                if (note.locked) return;
                const target = event.target as HTMLElement | null;
                if (target?.closest?.(NOTES_CARD_ISLAND_SELECTOR)) {
                  return;
                }
                const rawFiles = Array.from(event.dataTransfer?.files ?? []).filter(
                  (f) => f.type.startsWith("image/") || f.type.startsWith("video/"),
                );
                if (rawFiles.length === 0) return;
                event.preventDefault();
                event.stopPropagation();
                void (async () => {
                  for (const f of rawFiles) {
                    try {
                      const uploaded = await uploadNoteMediaFile(f);
                      insertBlockAfterCursor({
                        type: "mediaAsset",
                        props: {
                          kind: uploaded.kind,
                          src: uploaded.url,
                          name: uploaded.name,
                          caption: "",
                          sourceLabel: "拖入",
                          widthPx: 0,
                        },
                      });
                    } catch (err) {
                      showAlert(err instanceof Error ? err.message : "拖入图片失败", "error");
                    }
                  }
                })();
              }}
              onMouseOver={(event) => {
                const anchor = (event.target as HTMLElement | null)?.closest<HTMLAnchorElement>(
                  'a[href*="alphaxiv.org"], a[href*="arxiv.org"]',
                );
                if (!anchor) return;
                const href = anchor.getAttribute("href") ?? "";
                const pid = extractAlphaXivPaperId(href) ?? "";
                const rawLabel = (anchor.textContent ?? "").replace(/^@+/, "").trim();
                const rect = anchor.getBoundingClientRect();
                const blockId = anchor.closest<HTMLElement>("[data-id]")?.getAttribute("data-id") ?? null;
                showPaperHover({
                  paperId: pid.replace(/v\d+$/i, ""),
                  title: rawLabel || (pid ? `arXiv:${pid}` : href),
                  url: href,
                  anchorBlockId: blockId,
                  rect: { left: rect.left, top: rect.top, bottom: rect.bottom, width: rect.width },
                });
              }}
              onMouseOut={(event) => {
                const anchor = (event.target as HTMLElement | null)?.closest<HTMLAnchorElement>(
                  'a[href*="alphaxiv.org"], a[href*="arxiv.org"]',
                );
                if (anchor) scheduleHidePaperHover();
              }}
              onClickCapture={(event) => {
                const anchor = (event.target as HTMLElement | null)?.closest<HTMLAnchorElement>("a[href]");
                if (!anchor) return;
                if (anchor.closest(".orx-chat-embed, .orx-paper-card, .orx-web-clip")) return;
                const href = anchor.getAttribute("href") ?? "";
                if (href.startsWith("file://")) {
                  event.preventDefault();
                  event.stopPropagation();
                  const stripped = href.slice("file://".length);
                  const [rawPathPart, hashPart] = stripped.split("#");
                  const decodedPath = decodeURIComponent(rawPathPart);
                  const lineMatch = /^L(\d+)/i.exec(hashPart ?? "");
                  const line = lineMatch ? Number(lineMatch[1]) : undefined;
                  host.onOpenFile?.(
                    decodedPath,
                    host.currentSessionId ?? undefined,
                    line,
                    undefined,
                    undefined,
                    "preview",
                  );
                  return;
                }
                if (href.startsWith(INTERNAL_NOTE_URL_PREFIX)) {
                  event.preventDefault();
                  event.stopPropagation();
                  const parsedLink = parseInternalNoteLink(href);
                  if (!parsedLink) {
                    showAlert("无效的笔记链接", "info");
                    return;
                  }
                  if (parsedLink.noteId === note.id) {
                    if (parsedLink.blockId) {
                      jumpToBlock(parsedLink.blockId);
                    }
                  } else if (allNotes.some((n) => n.id === parsedLink.noteId)) {
                    onSelectNote(
                      parsedLink.noteId,
                      parsedLink.blockId ? { blockId: parsedLink.blockId } : undefined,
                    );
                  } else {
                    showAlert("被引用的笔记已不存在", "info");
                  }
                  return;
                }
                if (href.startsWith(COMPONENT_LINK_PREFIX)) {
                  event.preventDefault();
                  event.stopPropagation();
                  if (!parseComponentLink(href)) {
                    showAlert("无效的组件链接", "info");
                    return;
                  }
                  onOpenComponentLink?.(href);
                  return;
                }
                const paperId = extractAlphaXivPaperId(href);
                if (paperId || /alphaxiv\.org|arxiv\.org/i.test(href)) {
                  event.preventDefault();
                  event.stopPropagation();
                  const rawLabel = (anchor.textContent ?? "").replace(/^@+/, "").trim();
                  const blockId = anchor.closest<HTMLElement>("[data-id]")?.getAttribute("data-id") ?? null;
                  openPaperInSidebar({
                    paperId: (paperId ?? "").replace(/v\d+$/i, ""),
                    title: rawLabel || (paperId ? `arXiv:${paperId}` : href),
                    url: href,
                    anchorBlockId: blockId,
                  });
                  return;
                }
                if (/^https?:\/\//i.test(href)) {
                  event.preventDefault();
                  event.stopPropagation();
                  window.open(href, "_blank", "noopener,noreferrer");
                }
              }}
              onKeyDownCapture={(event) => {
                const target = event.target as HTMLElement | null;
                if (
                  target?.closest?.(NOTES_CARD_ISLAND_SELECTOR) ||
                  target?.tagName === "INPUT" ||
                  target?.tagName === "TEXTAREA"
                ) {
                  return;
                }

                const mod = event.metaKey || event.ctrlKey;
                const keyLow = event.key.toLowerCase();
                const code = event.code;

                // Read-safe Notion block shortcuts (work even on locked pages)
                if (!mod && event.altKey && event.shiftKey && (code === "KeyL" || keyLow === "l")) {
                  const cur = editor.getTextCursorPosition()?.block;
                  if (cur) {
                    event.preventDefault();
                    event.stopPropagation();
                    handleCopyBlockLink(cur as unknown as NoteBlockLike);
                    return;
                  }
                }
                if (mod && event.altKey && event.shiftKey && (code === "KeyX" || keyLow === "x")) {
                  const cur = editor.getTextCursorPosition()?.block;
                  if (cur) {
                    event.preventDefault();
                    event.stopPropagation();
                    handleOpenBlockComment(cur as unknown as NoteBlockLike);
                    return;
                  }
                }

                if (note.locked) return;

                if (mod) {
                  // Core rich-text inline shortcuts + Ctrl/Cmd+D duplicate block
                  if (!event.altKey && !event.shiftKey) {
                    if (keyLow === "d" || code === "KeyD") {
                      const cur = editor.getTextCursorPosition()?.block;
                      if (cur) {
                        event.preventDefault();
                        event.stopPropagation();
                        handleDuplicateBlock(cur as unknown as NoteBlockLike);
                        return;
                      }
                    }
                    if (keyLow === "b" || code === "KeyB") {
                      event.preventDefault();
                      event.stopPropagation();
                      editor.toggleStyles({ bold: true });
                      syncBlocks();
                      return;
                    }
                    if (keyLow === "i" || code === "KeyI") {
                      event.preventDefault();
                      event.stopPropagation();
                      editor.toggleStyles({ italic: true });
                      syncBlocks();
                      return;
                    }
                    if (keyLow === "u" || code === "KeyU") {
                      event.preventDefault();
                      event.stopPropagation();
                      editor.toggleStyles({ underline: true });
                      syncBlocks();
                      return;
                    }
                    if (keyLow === "e" || code === "KeyE") {
                      event.preventDefault();
                      event.stopPropagation();
                      editor.toggleStyles({ code: true });
                      syncBlocks();
                      return;
                    }
                  }

                  // Strikethrough (Ctrl/Cmd+Shift+S and Ctrl/Cmd+Shift+X) + Highlight (Ctrl/Cmd+Shift+H)
                  // + Notion/Docs block shortcuts (Ctrl/Cmd+Shift+4/7/8/9)
                  if (!event.altKey && event.shiftKey) {
                    if (keyLow === "s" || code === "KeyS" || keyLow === "x" || code === "KeyX") {
                      event.preventDefault();
                      event.stopPropagation();
                      editor.toggleStyles({ strike: true });
                      syncBlocks();
                      return;
                    }
                    if (keyLow === "h" || code === "KeyH") {
                      event.preventDefault();
                      event.stopPropagation();
                      const activeBg = editor.getActiveStyles().backgroundColor;
                      if (activeBg === "yellow") {
                        editor.removeStyles({ backgroundColor: "yellow" });
                      } else {
                        editor.addStyles({ backgroundColor: "yellow" });
                      }
                      syncBlocks();
                      return;
                    }
                    if (code === "Digit4" || code === "Digit7" || code === "Digit8" || code === "Digit9") {
                      const cur = editor.getTextCursorPosition()?.block;
                      if (cur) {
                        const targetType =
                          code === "Digit4"
                            ? "checkListItem"
                            : code === "Digit7"
                              ? "numberedListItem"
                              : code === "Digit8"
                                ? "bulletListItem"
                                : "toggleListItem";
                        event.preventDefault();
                        event.stopPropagation();
                        editor.updateBlock(cur, {
                          type: cur.type === targetType ? "paragraph" : targetType,
                        } as never);
                        syncBlocks();
                        return;
                      }
                    }
                  }

                  // Ctrl/Cmd+Alt+0 => Normal paragraph
                  if (event.altKey && !event.shiftKey && code === "Digit0") {
                    const cur = editor.getTextCursorPosition()?.block;
                    if (cur && cur.type !== "paragraph") {
                      event.preventDefault();
                      event.stopPropagation();
                      editor.updateBlock(cur, { type: "paragraph" } as never);
                      syncBlocks();
                      return;
                    }
                  }
                  return;
                }
                if (event.altKey) return;

                // Obsidian Live Preview: `$$` or `$$expr$$` + Enter => live block math;
                // fallback for legacy/pasted raw `[[...]]` right before cursor on Enter
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  if (convertTrailingWikiLinkAtCursor(false)) {
                    // Let Enter still insert a newline right after converting, or keep cursor cleanly on next line
                  }
                  const pos = editor.getTextCursorPosition();
                  if (pos?.block && pos.block.type === "paragraph") {
                    const blockText = Array.isArray(pos.block.content)
                      ? pos.block.content
                          .map((item) => (item.type === "text" ? item.text : ""))
                          .join("")
                          .trim()
                      : "";
                    const blockMathMatch = blockText.match(/^\$\$([\s\S]*?)\$\$$/);
                    if (blockText === "$$" || blockMathMatch) {
                      event.preventDefault();
                      event.stopPropagation();
                      editor.updateBlock(pos.block, {
                        type: "math",
                        props: { latex: blockMathMatch ? blockMathMatch[1].trim() : "" },
                      } as never);
                      syncBlocks();
                      return;
                    }
                  }
                }

                if (event.key !== " ") return;
                if (convertTrailingWikiLinkAtCursor(true)) {
                  event.preventDefault();
                  event.stopPropagation();
                  return;
                }
                const pos = editor.getTextCursorPosition();
                if (!pos?.block || pos.block.type !== "paragraph") return;
                const blockText = Array.isArray(pos.block.content)
                  ? pos.block.content
                      .map((item) => (item.type === "text" ? item.text : ""))
                      .join("")
                      .trim()
                  : "";

                // > / 》 + Space => Toggle block
                if (blockText === ">" || blockText === ">>" || blockText === "》") {
                  event.preventDefault();
                  event.stopPropagation();
                  editor.updateBlock(pos.block, { type: "toggleListItem", content: [] });
                  editor.setTextCursorPosition(pos.block.id, "start");
                  syncBlocks();
                  return;
                }

                // ># / >## / >### + Space => Toggle Heading
                const toggleHeadingMatch = blockText.match(/^[>》](#{1,3})$/);
                if (toggleHeadingMatch) {
                  event.preventDefault();
                  event.stopPropagation();
                  const level = toggleHeadingMatch[1].length as 1 | 2 | 3;
                  editor.updateBlock(pos.block, {
                    type: "heading",
                    props: { level, isToggleable: true },
                    content: [],
                  });
                  editor.setTextCursorPosition(pos.block.id, "start");
                  syncBlocks();
                  return;
                }

                // !> + Space => Callout block
                if (blockText === "!>" || blockText === "！>" || blockText === "!》") {
                  event.preventDefault();
                  event.stopPropagation();
                  editor.updateBlock(pos.block, {
                    type: "callout",
                    props: { tone: "note", icon: "💡" },
                    content: [],
                  });
                  editor.setTextCursorPosition(pos.block.id, "start");
                  syncBlocks();
                  return;
                }

                // $$ or $$expr$$ + Space => LaTeX Math block
                const spaceBlockMath = blockText.match(/^\$\$([\s\S]*?)\$\$$/);
                if (blockText === "$$" || spaceBlockMath) {
                  event.preventDefault();
                  event.stopPropagation();
                  editor.updateBlock(pos.block, {
                    type: "math",
                    props: { latex: spaceBlockMath ? spaceBlockMath[1].trim() : "" },
                  } as never);
                  syncBlocks();
                }
              }}
            >
              <NotesCitationContext.Provider value={citationCtxValue}>
                <NoteLinkContext.Provider value={noteLinkCtxValue}>
                  <BlockMenuActionsContext.Provider value={blockMenuCtxValue}>
                    {!skipProseMirrorForGallery && (
                    <BlockNoteView
                      editor={editor}
                      editable={!note.locked}
                      theme={dark ? "dark" : "light"}
                      sideMenu={false}
                      formattingToolbar={false}
                      slashMenu={false}
                      linkToolbar={false}
                      onChange={handleEditorChange}
                    >
                      <SideMenuController sideMenu={NotionSideMenu} />
                      <FormattingToolbarController formattingToolbar={NotesBlockFormattingToolbar} />
                      <SuggestionMenuController
                        triggerCharacter="/"
                        suggestionMenuComponent={CompactSlashMenu}
                        getItems={async (query) =>
                          filterSuggestionItems(getNotesSlashMenuItems(editor, customComponents), query)
                        }
                      />
                      <SuggestionMenuController
                        triggerCharacter="／"
                        suggestionMenuComponent={CompactSlashMenu}
                        getItems={async (query) =>
                          filterSuggestionItems(getNotesSlashMenuItems(editor, customComponents), query)
                        }
                      />
                      <SuggestionMenuController
                        triggerCharacter="@"
                        suggestionMenuComponent={CompactMentionMenu}
                        getItems={getMentionItems}
                      />
                      <SuggestionMenuController
                        triggerCharacter="＠"
                        suggestionMenuComponent={CompactMentionMenu}
                        getItems={getMentionItems}
                      />
                      <SuggestionMenuController
                        triggerCharacter="[["
                        suggestionMenuComponent={CompactMentionMenu}
                        getItems={getWikiLinkItems}
                      />
                      <SuggestionMenuController
                        triggerCharacter="【【"
                        suggestionMenuComponent={CompactMentionMenu}
                        getItems={getWikiLinkItems}
                      />
                    </BlockNoteView>
                    )}
                  </BlockMenuActionsContext.Provider>
                </NoteLinkContext.Provider>
              </NotesCitationContext.Provider>

              <BlockCommentsOverlay
                editorContainerRef={editorContainerRef}
                comments={note.comments ?? []}
                activeTarget={activeCommentBlock}
                onOpenTarget={setActiveCommentBlock}
                onCloseTarget={() => setActiveCommentBlock(null)}
                onPatchComments={(comments) => onPatchNote({ comments })}
                onJumpToBlock={jumpToBlock}
              />
            </div>
          </div>
        </div>

        {/* Right-Side Literature Co-Reading Sidebar (Opens on Citation Click!) */}
        {sidebarPaper && (
          <PaperReaderSidebar
            paper={sidebarPaper}
            editable={!note.locked}
            onClose={() => setSidebarPaper(null)}
            onInsertBlocks={insertBlocksBelowAnchor}
          />
        )}

        {/* Hover Popover on Cited Papers (`+ AI 摘要` / `+ 任务·问题·方法·结果` / `右侧精读`) */}
        {hoverPaper && (
          <PaperHoverPopover
            target={hoverPaper}
            editable={!note.locked}
            onMouseEnter={() => {
              if (hoverHideTimerRef.current !== null) {
                window.clearTimeout(hoverHideTimerRef.current);
                hoverHideTimerRef.current = null;
              }
            }}
            onMouseLeave={scheduleHidePaperHover}
            onOpenSidebar={openPaperInSidebar}
            onInsertSummary={handleInsertPaperSummary}
            onInsertFourElements={handleInsertPaperFourElements}
          />
        )}

        {/* Right-Side Knowledge Sidebar: Outline TOC + Backlinks / Unlinked Mentions */}
        {tocOpen && (
          <aside className="hidden w-60 shrink-0 flex-col border-s border-border-variant/70 bg-surface/20 p-3 lg:flex">
            <div className="mb-2 flex items-center justify-between gap-1 text-[11px] font-semibold text-subtext">
              <div className="inline-flex items-center gap-0.5 rounded-md border border-border-variant bg-background/70 p-0.5">
                <button
                  type="button"
                  onClick={() => setRightPanelTab("toc")}
                  className={`inline-flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 text-[10.5px] transition-colors ${
                    rightPanelTab === "toc" ? "bg-surface font-medium text-text" : "text-muted hover:text-text"
                  }`}
                >
                  <ListTree size={11} />
                  <span>大纲</span>
                </button>
                <button
                  type="button"
                  onClick={() => setRightPanelTab("backlinks")}
                  className={`inline-flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 text-[10.5px] transition-colors ${
                    rightPanelTab === "backlinks" ? "bg-surface font-medium text-text" : "text-muted hover:text-text"
                  }`}
                >
                  <Link2 size={11} />
                  <span>反链 {(notesIndex.backlinks[note.id] ?? []).length}</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => setTocOpen(false)}
                className="cursor-pointer text-muted hover:text-text"
              >
                <X size={12} />
              </button>
            </div>
            {rightPanelTab === "backlinks" ? (
              <NotesBacklinksPanel
                note={note}
                index={notesIndex}
                onSelectNote={onSelectNote}
                onCreateNoteFromLink={onCreateNoteFromLink}
                onOpenGraph={() => setGraphModalOpen(true)}
              />
            ) : outline.length === 0 ? (
              <div className="py-4 text-[11px] text-muted">
                添加标题或顶层折叠块后，将自动在此生成跳转目录。
              </div>
            ) : (
              <div className="flex flex-1 flex-col gap-0.5 overflow-y-auto [scrollbar-width:thin]">
                {outline.map((item, idx) => (
                  <button
                    key={item.id || `${idx}`}
                    type="button"
                    onClick={() => item.id && jumpToBlock(item.id)}
                    style={{ paddingInlineStart: `${(item.level - 1) * 10 + 6}px` }}
                    className="flex items-center gap-1.5 rounded-md py-1 pe-2 text-start text-xs text-subtext transition-colors hover:bg-surface hover:text-text"
                  >
                    {item.kind === "toggle" && (
                      <ChevronRight size={10} className="shrink-0 text-muted" />
                    )}
                    {item.kind === "chat" && (
                      <MessagesSquare size={10} className="shrink-0 text-muted" />
                    )}
                    {item.kind === "paper" && (
                      <BookOpen size={10} className="shrink-0 text-muted" />
                    )}
                    <span className="truncate">{item.title}</span>
                  </button>
                ))}
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Knowledge Graph Modal (Lazy-loaded @xyflow/react) */}
      {graphModalOpen && (
        <Suspense fallback={null}>
          <LazyNotesGraphModal
            activeNoteId={note.id}
            index={notesIndex}
            dark={dark}
            onSelectNote={onSelectNote}
            onCreateNoteFromLink={onCreateNoteFromLink}
            onClose={() => setGraphModalOpen(false)}
          />
        </Suspense>
      )}

      {/* Share, Peer Review & LaTeX Export Modal */}
      {shareModalOpen && (
        <Suspense fallback={null}>
          <LazyShareReviewModal
            note={note}
            onClose={() => setShareModalOpen(false)}
            onExportMarkdownText={exportMarkdownText}
            onPatchComments={(comments) => onPatchNote({ comments })}
            onImportNote={onImportNote}
            onJumpToBlock={(blockId) => {
              setShareModalOpen(false);
              jumpToBlock(blockId);
            }}
          />
        </Suspense>
      )}

      {/* Component Library & AI MCP Hub Modal */}
      {componentLibOpen && (
        <Suspense fallback={null}>
          <LazyComponentLibraryModal
            onClose={() => setComponentLibOpen(false)}
            focusLink={componentFocusLink}
            onInsertComponent={handleInsertWidgetBlock}
            onInsertBuiltinBlock={(blockType, blockProps) =>
              insertBlockAfterCursor({
                type: blockType as never,
                props: blockProps as never,
              })
            }
          />
        </Suspense>
      )}

      {/* Note Version History Modal */}
      {historyModalOpen && (
        <Suspense fallback={null}>
          <LazyNoteHistoryModal
            note={note}
            liveBlocks={editor.document as unknown as NoteBlockLike[]}
            onClose={() => setHistoryModalOpen(false)}
            onRestoreVersion={handleRestoreVersionSnapshot}
            onForkVersionAsNewNote={handleForkVersionAsNewNote}
          />
        </Suspense>
      )}

      {/* Import Markdown Modal */}
      {importModalOpen && (
        <NotesModal
          ariaLabel="导入 Markdown 到当前笔记"
          icon={<Download size={15} />}
          title="导入 Markdown 到当前笔记"
          maxWidthClass="max-w-lg"
          onClose={() => setImportModalOpen(false)}
          footer={
            <>
              <Button size="small" variant="ghost" onClick={() => setImportModalOpen(false)}>
                取消
              </Button>
              <Button size="small" variant="primary" onClick={() => void handleImportMarkdown()}>
                解析并插入块
              </Button>
            </>
          }
        >
          <textarea
            autoFocus
            rows={8}
            value={importMdDraft}
            onChange={(e) => setImportMdDraft(e.target.value)}
            placeholder="粘贴任意 Markdown 内容（标题、列表、代码块、表格等），将自动转为结构化块追加到当前笔记末尾..."
            className="w-full resize-y rounded-lg border border-border bg-surface/50 p-3 font-mono text-xs text-text outline-none focus:border-focus"
          />
        </NotesModal>
      )}
    </div>
  );
}

export interface OpenNoteBlockTab {
  noteId: string;
  blockId: string;
  label: string;
}

function NoteBlockPane({
  block,
  note,
  activeNotes,
  dark,
  onOpenNote,
}: {
  block: NoteBlockLike;
  note: KnowledgeNote;
  activeNotes: readonly KnowledgeNote[];
  dark: boolean;
  onOpenNote: (noteId: string, opts?: { blockId?: string; anchor?: string }) => void;
}) {
  const editor = useCreateBlockNote({
    schema: notesSchema,
    dictionary: blockNoteZh,
    links: { isValidLink: isValidNotesLink },
    initialContent: [block] as never,
  });
  const renderedBlock = useRef(block);
  useEffect(() => {
    if (renderedBlock.current === block) return;
    const previous = renderedBlock.current;
    if (block.id && block.type === "widget" && isListWidget(block.props?.componentId) &&
      previous.type === block.type && previous.props?.componentId === block.props?.componentId &&
      JSON.stringify(previous.children) === JSON.stringify(block.children)) {
      editor.updateBlock(block.id, { props: block.props } as never);
    } else {
      editor.replaceBlocks(editor.document, [block] as never);
    }
    renderedBlock.current = block;
  }, [block, editor]);

  const noteLinkContext = useMemo(() => ({
    notes: activeNotes,
    currentFolderId: note.folderId,
    onOpenNote,
    onCreateNoteFromLink: () => showAlert("请在原笔记中创建关联笔记", "info"),
  }), [activeNotes, note.folderId, onOpenNote]);
  return (
    <div
      className="orx-notes-editor orx-note-content pt-2"
      onFocusCapture={(event) => releaseNoteCardSelection(editor, event.target)}
      onClickCapture={(event) => {
        const anchor = (event.target as HTMLElement | null)?.closest<HTMLAnchorElement>("a[href]");
        const href = anchor?.getAttribute("href") ?? "";
        if (parseComponentLink(href)) {
          event.preventDefault();
          event.stopPropagation();
          showAlert("请回到原笔记点击组件链接，以打开组件仓库", "info");
          return;
        }
        const ref = parseInternalNoteLink(href);
        if (!ref) return;
        event.preventDefault();
        event.stopPropagation();
        if (activeNotes.some((entry) => entry.id === ref.noteId)) {
          onOpenNote(ref.noteId, ref.blockId ? { blockId: ref.blockId } : undefined);
        } else {
          showAlert("被引用的笔记已不存在", "info");
        }
      }}
    >
      <NoteLinkContext.Provider value={noteLinkContext}>
        <BlockNoteView
          editor={editor}
          editable={false}
          theme={dark ? "dark" : "light"}
          sideMenu={false}
          slashMenu={false}
          linkToolbar={false}
          formattingToolbar={false}
        />
      </NoteLinkContext.Provider>
    </div>
  );
}

export interface NotesTabProps {
  currentProjectId?: string | null;
  currentSessionId?: string | null;
  initialNoteRef?: string | null;
  activeBlockTab?: OpenNoteBlockTab | null;
  splitBlockTab?: OpenNoteBlockTab | null;
  onOpenBlockTab?: (target: OpenNoteBlockTab) => void;
  onShowSourceNote?: () => void;
  preferredHarness?: HarnessId | null;
  preferredModel?: string | null;
  onOpenSession?: (sessionId: string, projectId?: string) => void;
  onOpenFile?: NotesOpenFileHandler;
}

export function NotesTab({
  currentProjectId = null,
  currentSessionId = null,
  initialNoteRef = null,
  activeBlockTab = null,
  splitBlockTab = null,
  onOpenBlockTab,
  onShowSourceNote,
  preferredHarness = null,
  preferredModel = null,
  onOpenSession,
  onOpenFile,
}: NotesTabProps = {}) {
  const dark = useDocumentDarkMode();
  const parentWorkspaceDom = useContext(WorkspaceDomContext);
  const [notesPortalEl, setNotesPortalEl] = useState<HTMLDivElement | null>(null);
  const notesWorkspaceDom = useMemo(
    () => ({
      ...parentWorkspaceDom,
      portalContainer: notesPortalEl ?? parentWorkspaceDom.portalContainer,
    }),
    [notesPortalEl, parentWorkspaceDom],
  );
  const [surfaceTheme, setSurfaceTheme] = useState<NotesSurfaceTheme>(() =>
    loadNotesSurfaceTheme(),
  );
  const resolvedSurface: "paper" | "warm" | "dark" =
    surfaceTheme === "paper" ? "paper" : surfaceTheme === "warm" ? "warm" : dark ? "dark" : "paper";
  const notesEffectiveDark = resolvedSurface === "dark";

  // Sync portal variables so @blocknote/shadcn portaled toolbars & dropdowns match the Notes surface!
  useEffect(() => {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    const palette =
      resolvedSurface === "paper"
        ? { bg: "#ffffff", surface: "#f6f6f4", text: "#161615", muted: "#8f8f8a", border: "#dfdfd9" }
        : resolvedSurface === "warm"
          ? { bg: "#fbfaf5", surface: "#f2efe6", text: "#1c1b18", muted: "#918d82", border: "#ded9cc" }
          : { bg: "#202020", surface: "#2b2b2b", text: "#dcdcdc", muted: "#737373", border: "#404040" };
    root.style.setProperty("--notes-portal-bg", palette.bg);
    root.style.setProperty("--notes-portal-surface", palette.surface);
    root.style.setProperty("--notes-portal-text", palette.text);
    root.style.setProperty("--notes-portal-muted", palette.muted);
    root.style.setProperty("--notes-portal-border", palette.border);
  }, [resolvedSurface]);

  const handleCycleSurfaceTheme = useCallback(() => {
    setSurfaceTheme((cur) => {
      const next: NotesSurfaceTheme =
        cur === "paper" ? "warm" : cur === "warm" ? "auto" : "paper";
      saveNotesSurfaceTheme(next);
      return next;
    });
  }, []);
  const owner = useMachines().owner;
  const [notes, setNotes] = useState<KnowledgeNote[]>(() => loadKnowledgeNotes());
  const [folders, setFolders] = useState<NoteFolder[]>(() => loadNoteFolders());
  const [remoteRevision, setRemoteRevision] = useState(0);
  const initialParsedRef = useMemo(() => {
    const raw = (initialNoteRef ?? "").trim();
    if (!raw) return null;
    const parsed = parseInternalNoteLink(raw);
    if (parsed) return parsed;
    const hashIdx = raw.indexOf("#");
    if (hashIdx === -1) return { noteId: raw, blockId: null };
    return { noteId: raw.slice(0, hashIdx).trim(), blockId: raw.slice(hashIdx + 1).trim() || null };
  }, [initialNoteRef]);
  const initialDeepLinkConsumedRef = useRef(false);

  const [activeNoteId, setActiveNoteId] = useState<string | null>(() => {
    const initialNotes = loadKnowledgeNotes();
    if (initialParsedRef?.noteId && initialNotes.some((n) => n.id === initialParsedRef.noteId)) {
      return initialParsedRef.noteId;
    }
    const stored = loadActiveNoteId();
    if (stored && initialNotes.some((n) => n.id === stored)) return stored;
    return initialNotes[0]?.id ?? null;
  });
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [floatingItems, setFloatingItems] = useState<FloatingDockItem[]>([]);
  const [activeFloatingId, setActiveFloatingId] = useState<string | null>(null);

  const handlePinFloatingItem = useCallback((item: FloatingDockItem) => {
    setFloatingItems((prev) => {
      const idx = prev.findIndex((x) => x.id === item.id);
      if (idx !== -1) {
        const copy = [...prev];
        copy[idx] = item;
        return copy;
      }
      return [...prev, item];
    });
    setActiveFloatingId(item.id);
    showAlert(`已置为悬浮组件：${item.title.slice(0, 22)}`, "success");
  }, []);

  const [sidebarFile, setSidebarFile] = useState<SidebarFileTarget | null>(null);

  const openFileInSidebar = useCallback<NotesOpenFileHandler>(
    (path, sessionId, line, exp, ref) => {
      setSidebarFile({ path, sessionId, line, exp, ref });
    },
    [],
  );

  const floatingItemIds = useMemo(
    () => new Set(floatingItems.map((i) => i.id)),
    [floatingItems],
  );

  const embeddedBranch = useRef<{ noteId: string; branch: NotesEmbeddedBranch } | null>(null);
  const publishEmbeddedBranch = useCallback((noteId: string, branch: NotesEmbeddedBranch) => {
    const entry = { noteId, branch };
    embeddedBranch.current = entry;
    return () => {
      if (embeddedBranch.current === entry) embeddedBranch.current = null;
    };
  }, []);
  const getEmbeddedBranch = useCallback((noteId: string) =>
    embeddedBranch.current?.noteId === noteId ? embeddedBranch.current.branch : undefined, []);

  const hostContextValue = useMemo<NotesHostContextValue>(
    () => ({
      currentProjectId,
      currentSessionId,
      currentNoteId: activeNoteId,
      preferredHarness,
      preferredModel,
      onOpenSession,
      onOpenFile: openFileInSidebar,
      onPinFloatingItem: handlePinFloatingItem,
      floatingItemIds,
      publishEmbeddedBranch,
      getEmbeddedBranch,
    }),
    [
      activeNoteId,
      currentProjectId,
      currentSessionId,
      floatingItemIds,
      publishEmbeddedBranch,
      getEmbeddedBranch,
      handlePinFloatingItem,
      openFileInSidebar,
      onOpenSession,
      preferredHarness,
      preferredModel,
    ],
  );
  const [tocOpen, setTocOpen] = useState(false);
  const [rightPanelTab, setRightPanelTab] = useState<"toc" | "backlinks">("toc");
  const [graphModalOpen, setGraphModalOpen] = useState(false);
  const [componentLibOpen, setComponentLibOpen] = useState(false);
  const [componentLibFocus, setComponentLibFocus] = useState<string | null>(null);
  const openComponentLink = useCallback((link: string) => {
    setComponentLibFocus(link);
    setComponentLibOpen(true);
  }, []);
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const [pendingJump, setPendingJump] = useState<{ noteId: string; blockId?: string; anchor?: string } | null>(() =>
    initialParsedRef?.noteId && initialParsedRef.blockId
      ? { noteId: initialParsedRef.noteId, blockId: initialParsedRef.blockId }
      : null,
  );
  const notesRef = useRef(notes);
  const foldersRef = useRef(folders);
  const activeNoteIdRef = useRef(activeNoteId);
  const syncedNotesRef = useRef<readonly KnowledgeNote[]>(notes);
  const syncedFoldersRef = useRef(folders);
  const revisionRef = useRef<NotesStateRevision | undefined>(undefined);
  const lastNotesRequestRef = useRef(0);
  const syncRetryRef = useRef(350);
  const pendingPurgesRef = useRef(new Map<string, string | undefined>());
  const syncInFlightRef = useRef(false);
  const syncGenerationRef = useRef(0);
  const taskWriterRef = useRef<TaskIssueWriter | null>(null);
  const syncTimerRef = useRef<number | null>(null);
  const hydratedRef = useRef(false);
  const [pendingEdits] = useState(loadPendingNoteEdits);

  notesRef.current = notes;
  foldersRef.current = folders;
  activeNoteIdRef.current = activeNoteId;

  const flushPendingNoteEdits = useCallback(() => {
    if (hydratedRef.current) {
      for (const [id, edit] of pendingEdits) {
        const draft = notesRef.current.find((note) => note.id === id && !note.deletedAt);
        if (draft) pendingEdits.set(id, { ...edit, draft });
        else pendingEdits.delete(id);
      }
    }
    storePendingNoteEdits(pendingEdits);
  }, [pendingEdits]);

  const flushDraftStorage = useCallback(() => {
    flushScheduledNotesSave();
    flushPendingNoteEdits();
  }, [flushPendingNoteEdits]);

  const scheduleServerSync = useCallback(function scheduleServerSync(delay = 350) {
    if (!hydratedRef.current) return;
    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current);
    }
    syncTimerRef.current = window.setTimeout(() => {
      syncTimerRef.current = null;
      if (syncInFlightRef.current) {
        scheduleServerSync();
        return;
      }
      const generation = ++syncGenerationRef.current;
      flushPendingNoteEdits();
      const pending = notesRef.current;
      const sentEdits = new Map(pendingEdits);
      const pendingFolders = foldersRef.current;
      const revision = revisionRef.current;
      const purges = [...pendingPurgesRef.current].filter(([id]) => !pending.some((note) => note.id === id));
      const deletedNoteIds = purges.filter(([id, baseline]) => baseline !== undefined && revision?.notes[id] === baseline)
        .map(([id]) => id);
      syncInFlightRef.current = true;
      void syncRemoteKnowledgeNotes({ folders: pendingFolders, notes: pending }, {
        baselineNotes: syncedNotesRef.current,
        revision,
        deletedNoteIds,
      }).then(async (result) => {
        if (generation !== syncGenerationRef.current) return;
        if (result.status === "saved") {
          syncedNotesRef.current = pending;
          syncedFoldersRef.current = pendingFolders;
          revisionRef.current = result.revision;
          lastNotesRequestRef.current = result.requestOrder;
          syncRetryRef.current = 350;
          for (const [id, sent] of sentEdits) {
            const edit = pendingEdits.get(id);
            if (edit?.draft === sent.draft) pendingEdits.delete(id);
            else if (edit) pendingEdits.set(id, { ...edit, baseline: sent.draft });
          }
          flushPendingNoteEdits();
          for (const [id, baseline] of purges) {
            if (pendingPurgesRef.current.get(id) === baseline) pendingPurgesRef.current.delete(id);
          }
          for (const [id, baseline] of pendingPurgesRef.current) {
            if (baseline === undefined && result.revision?.notes[id] && !revision?.notes[id]) {
              pendingPurgesRef.current.set(id, result.revision.notes[id]);
            }
          }
        } else if (result.status === "conflict") {
          const remote = await fetchRemoteKnowledgeNotes();
          if (generation !== syncGenerationRef.current) return;
          if (remote) {
            window.dispatchEvent(new CustomEvent<NotesExternalUpdateDetail>(NOTES_EXTERNAL_UPDATE_EVENT, {
              detail: { ...remote, targetNoteId: "*" },
            }));
            return;
          }
        }
        if (result.status !== "saved") {
          syncRetryRef.current = Math.min(syncRetryRef.current * 2, 8_000);
          scheduleServerSync(syncRetryRef.current);
        }
      }).finally(() => { syncInFlightRef.current = false; });
    }, delay);
  }, [flushPendingNoteEdits, pendingEdits]);

  useEffect(() => {
    let cancelled = false;
    const applyRemote = (snapshot: Omit<NotesExternalUpdateDetail, "targetNoteId">) => {
      if (revisionRef.current && !snapshot.revision) return;
      if (snapshot.requestOrder !== undefined && snapshot.requestOrder <= lastNotesRequestRef.current) return;
      if (snapshot.requestOrder !== undefined) lastNotesRequestRef.current = snapshot.requestOrder;
      ++syncGenerationRef.current;
      const baseline = syncedNotesRef.current;
      const byId = new Map(baseline.map((note) => [note.id, note]));
      const remote = snapshot.revision ? snapshot.notes : snapshot.notes.map((note) => {
        // A restored draft in the cache has not been acknowledged by the legacy server.
        if (!hydratedRef.current && pendingEdits.has(note.id)) return note;
        const known = byId.get(note.id);
        return known && known.updatedAt > note.updatedAt ? known : note;
      });
      const canvas = taskWriterRef.current;
      const current = notesRef.current;
      // A second snapshot can arrive before the canvas paints the first one.
      const pendingBlocks = canvas?.takePendingBlocks();
      const local = canvas && pendingBlocks ? current.map((note) => note.id === canvas.noteId
        ? { ...note, blocks: pendingBlocks }
        : note) : current;
      const recovery = hydratedRef.current ? { baseline, local }
        : restorePendingNoteEdits(pendingEdits, baseline, local);
      let incoming = rebasePendingNotes(recovery.baseline, recovery.local, remote);
      const journalIds = new Set(pendingEdits.keys());
      if (pendingBlocks && canvas) journalIds.add(canvas.noteId);
      for (const id of journalIds) {
        const base = remote.find((note) => note.id === id) ?? null;
        const draft = incoming.find((note) => note.id === id);
        if (!draft || draft === base) pendingEdits.delete(id);
        else pendingEdits.set(id, { baseline: base, draft });
      }
      for (const [id, version] of pendingPurgesRef.current) {
        if (remote.some((note) => note.id === id) && snapshot.revision?.notes[id] === version) {
          incoming = incoming.filter((note) => note.id !== id);
        } else {
          pendingPurgesRef.current.delete(id);
        }
      }
      const pendingFolders = JSON.stringify(syncedFoldersRef.current) === JSON.stringify(snapshot.folders) &&
        JSON.stringify(foldersRef.current) !== JSON.stringify(snapshot.folders) ? foldersRef.current : snapshot.folders;
      syncedNotesRef.current = remote;
      syncedFoldersRef.current = snapshot.folders;
      revisionRef.current = snapshot.revision;
      const curId = activeNoteIdRef.current;
      const prevActive = local.find((note) => note.id === curId);
      const nextActive = incoming.find((note) => note.id === curId);
      const activeBlocksChanged = prevActive && nextActive &&
        JSON.stringify(prevActive.blocks.map(pruneBlockDefaults)) !==
          JSON.stringify(nextActive.blocks.map(pruneBlockDefaults));

      hydratedRef.current = true;
      notesRef.current = incoming;
      flushPendingNoteEdits();
      foldersRef.current = pendingFolders;
      saveKnowledgeNotes(incoming);
      saveNoteFolders(pendingFolders);
      setNotes(incoming);
      setFolders(pendingFolders);
      if (incoming !== remote || pendingFolders !== snapshot.folders) scheduleServerSync();
      if (activeBlocksChanged) setRemoteRevision((r) => r + 1);
      if (!initialDeepLinkConsumedRef.current && initialParsedRef?.noteId &&
          incoming.some((note) => note.id === initialParsedRef.noteId)) {
        initialDeepLinkConsumedRef.current = true;
        setActiveNoteId(initialParsedRef.noteId);
        saveActiveNoteId(initialParsedRef.noteId);
        if (initialParsedRef.blockId) {
          setPendingJump({ noteId: initialParsedRef.noteId, blockId: initialParsedRef.blockId });
        }
      } else if (!nextActive) {
        const fallbackId = incoming[0]?.id ?? null;
        setActiveNoteId(fallbackId);
        saveActiveNoteId(fallbackId);
      }
    };

    const generation = syncGenerationRef.current;
    const hydrate = async (retryDelay = 350) => {
      const remote = await fetchRemoteKnowledgeNotes();
      if (cancelled || generation !== syncGenerationRef.current) return;
      if (!remote) {
        syncTimerRef.current = window.setTimeout(() => {
          syncTimerRef.current = null;
          if (!cancelled && generation === syncGenerationRef.current) {
            void hydrate(Math.min(retryDelay * 2, 8_000));
          }
        }, retryDelay);
        return;
      }
      if (remote.exists || remote.notes.length > 0 || remote.folders.length > 0) {
        applyRemote(remote);
      } else {
        revisionRef.current = remote.revision;
        lastNotesRequestRef.current = remote.requestOrder ?? 0;
        syncedNotesRef.current = remote.notes;
        syncedFoldersRef.current = remote.folders;
        hydratedRef.current = true;
        if (notesRef.current.length > 0 || foldersRef.current.length > 0) scheduleServerSync();
      }
    };
    void hydrate();
    const onExternalNotesUpdate = (event: Event) => {
      const detail = (event as CustomEvent<NotesExternalUpdateDetail>).detail;
      if (detail && Array.isArray(detail.notes)) {
        event.preventDefault();
        applyRemote(detail);
      }
    };
    window.addEventListener("pagehide", flushDraftStorage);
    window.addEventListener(NOTES_EXTERNAL_UPDATE_EVENT, onExternalNotesUpdate);
    return () => {
      cancelled = true;
      ++syncGenerationRef.current;
      flushDraftStorage();
      window.removeEventListener("pagehide", flushDraftStorage);
      window.removeEventListener(NOTES_EXTERNAL_UPDATE_EVENT, onExternalNotesUpdate);
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
    };
  }, [flushDraftStorage, flushPendingNoteEdits, initialParsedRef, owner.api, pendingEdits, scheduleServerSync]);

  const commitNotes = useCallback(
    (updater: (cur: KnowledgeNote[]) => KnowledgeNote[], debounceLocalSave = false) => {
      const current = notesRef.current;
      const next = updater(current);
      if (next === current) return;
      const previous = new Map(current.map((note) => [note.id, note]));
      for (const draft of next) {
        const before = previous.get(draft.id);
        if (before && (before.blocks !== draft.blocks || before.title !== draft.title)) {
          const existing = pendingEdits.get(draft.id);
          const baseline = existing ? existing.baseline : syncedNotesRef.current.find((note) => note.id === draft.id) ?? before;
          pendingEdits.set(draft.id, { baseline, draft });
        }
      }
      notesRef.current = next;
      if (debounceLocalSave) {
        scheduleSaveKnowledgeNotes(next, 260);
      } else {
        saveKnowledgeNotes(next);
      }
      scheduleServerSync();
      setNotes(next);
    },
    [pendingEdits, scheduleServerSync],
  );

  const updateTaskIssues = useCallback((noteId: string, blockId: string, update: UpdateTaskIssues) => {
    if (noteId === activeNoteIdRef.current && taskWriterRef.current?.noteId === noteId) {
      taskWriterRef.current.update(blockId, update);
      return;
    }
    commitNotes((notes) => {
      const note = notes.find((item) => item.id === noteId && !item.deletedAt && !item.locked);
      const block = note && findBlockInTree(note.blocks, blockId);
      if (!note || block?.type !== "widget" || block.props?.componentId !== "bug-ledger") return notes;
      const props = { ...block.props, propsJson: updateTaskProps(String(block.props.propsJson ?? ""), update) };
      const replace = (blocks: NoteBlockLike[]): NoteBlockLike[] => blocks.map((entry) => {
        if (entry.id === blockId) return { ...entry, props };
        return entry.children?.length ? { ...entry, children: replace(entry.children) } : entry;
      });
      return updateKnowledgeNote(notes, noteId, { blocks: replace(note.blocks) });
    });
  }, [commitNotes]);

  const updatePaperItems = useCallback((noteId: string, blockId: string, update: UpdatePaperItems) => {
    if (noteId === activeNoteIdRef.current && taskWriterRef.current?.noteId === noteId) {
      taskWriterRef.current.update(blockId, update);
      return;
    }
    commitNotes((notes) => {
      const note = notes.find((item) => item.id === noteId && !item.deletedAt && !item.locked);
      const block = note && findBlockInTree(note.blocks, blockId);
      if (!note || block?.type !== "widget" || block.props?.componentId !== "paper-list") return notes;
      const props = { ...block.props, propsJson: updatePaperListProps(String(block.props.propsJson ?? ""), update) };
      const replace = (blocks: NoteBlockLike[]): NoteBlockLike[] => blocks.map((entry) => {
        if (entry.id === blockId) return { ...entry, props };
        return entry.children?.length ? { ...entry, children: replace(entry.children) } : entry;
      });
      return updateKnowledgeNote(notes, noteId, { blocks: replace(note.blocks) });
    });
  }, [commitNotes]);

  const commitFolders = useCallback(
    (updater: (cur: NoteFolder[]) => NoteFolder[]) => {
      setFolders((cur) => {
        const next = updater(cur);
        foldersRef.current = next;
        saveNoteFolders(next);
        scheduleServerSync();
        return next;
      });
    },
    [scheduleServerSync],
  );

  const selectNote = useCallback((id: string | null, opts?: { blockId?: string; anchor?: string }) => {
    initialDeepLinkConsumedRef.current = true;
    setActiveNoteId(id);
    saveActiveNoteId(id);
    if (id && (opts?.blockId || opts?.anchor)) {
      setPendingJump({ noteId: id, blockId: opts.blockId, anchor: opts.anchor });
    } else {
      setPendingJump(null);
    }
  }, []);

  const handleNewNote = useCallback(
    (folderId: string | null = null, parentId: string | null = null, title?: string) => {
      const { notes: next, created } = createKnowledgeNote(notesRef.current, {
        folderId,
        parentId,
        ...(title ? { title } : {}),
      });
      pendingEdits.set(created.id, { baseline: null, draft: created });
      notesRef.current = next;
      saveKnowledgeNotes(next);
      setNotes(next);
      selectNote(created.id);
      if (folderId) {
        const nextFolders = foldersRef.current.map((f) =>
          f.id === folderId ? { ...f, collapsed: false } : f,
        );
        foldersRef.current = nextFolders;
        saveNoteFolders(nextFolders);
        setFolders(nextFolders);
      }
      scheduleServerSync();
      return created.id;
    },
    [pendingEdits, scheduleServerSync, selectNote],
  );

  const handleDuplicateNote = useCallback(
    (id: string) => {
      const { notes: next, created } = duplicateKnowledgeNote(notesRef.current, id);
      if (!created) return;
      notesRef.current = next;
      saveKnowledgeNotes(next);
      setNotes(next);
      selectNote(created.id);
      scheduleServerSync();
      showAlert("已复制页面副本", "success");
    },
    [scheduleServerSync, selectNote],
  );

  const handleImportSharedNote = useCallback(
    (imported: KnowledgeNote) => {
      const next = [imported, ...notesRef.current];
      notesRef.current = next;
      saveKnowledgeNotes(next);
      setNotes(next);
      selectNote(imported.id);
      scheduleServerSync();
    },
    [scheduleServerSync, selectNote],
  );

  const handleMoveBlockToNote = useCallback(
    (clonedBlock: NoteBlockLike, targetNoteId: string) => {
      const targetNote = notesRef.current.find((n) => n.id === targetNoteId);
      if (!targetNote) return;
      const nextBlocks = [...(targetNote.blocks ?? []), clonedBlock];
      commitNotes((cur) => updateKnowledgeNote(cur, targetNoteId, { blocks: nextBlocks }), false);
      showAlert(`已移动到「${targetNote.title.trim() || "未命名笔记"}」`, "success");
    },
    [commitNotes],
  );

  const handleNewFolder = useCallback(() => {
    const name = `${notesLabels().untitledFolder} ${foldersRef.current.length + 1}`;
    const { folders: next, created } = createNoteFolder(foldersRef.current, name);
    foldersRef.current = next;
    saveNoteFolders(next);
    setFolders(next);
    scheduleServerSync();
    return created.id;
  }, [scheduleServerSync]);

  const handleDeleteNote = useCallback(
    (id: string) => {
      const next = softDeleteKnowledgeNote(notesRef.current, id);
      notesRef.current = next;
      saveKnowledgeNotes(next);
      setNotes(next);
      scheduleServerSync();
      showAlert("已移入回收站 · 可在左下角随时恢复", "info");
      if (activeNoteIdRef.current === id) {
        const remaining = getActiveNotes(next);
        selectNote(remaining[0]?.id ?? null);
      }
    },
    [scheduleServerSync, selectNote],
  );

  const handleRestoreNote = useCallback(
    (id: string) => {
      const next = restoreKnowledgeNote(notesRef.current, id);
      notesRef.current = next;
      saveKnowledgeNotes(next);
      setNotes(next);
      scheduleServerSync();
      selectNote(id);
      showAlert("已从回收站恢复笔记", "success");
    },
    [scheduleServerSync, selectNote],
  );

  const handlePurgeNote = useCallback(
    (id: string) => {
      pendingPurgesRef.current.set(id, revisionRef.current?.notes[id]);
      const next = deleteKnowledgeNote(notesRef.current, id);
      notesRef.current = next;
      saveKnowledgeNotes(next);
      setNotes(next);
      scheduleServerSync();
      showAlert("已永久删除该笔记", "info");
    },
    [scheduleServerSync],
  );

  const handleEmptyTrash = useCallback(() => {
    const current = notesRef.current;
    for (const note of getTrashedNotes(current)) {
      pendingPurgesRef.current.set(note.id, revisionRef.current?.notes[note.id]);
    }
    const next = emptyNotesTrash(current);
    notesRef.current = next;
    saveKnowledgeNotes(next);
    setNotes(next);
    scheduleServerSync();
    setTrashOpen(false);
    showAlert("已清空回收站", "info");
  }, [scheduleServerSync]);

  const handleNewDatabase = useCallback(
    (preset: NoteDatabasePresetId = "experiments") => {
      const meta = NOTE_DATABASE_PRESETS[preset] ?? NOTE_DATABASE_PRESETS.experiments;
      const { notes: next, created } = createKnowledgeNote(notesRef.current, {
        title: meta.label,
        icon: meta.icon,
        kind: "database",
        database: buildPresetDatabaseConfig(preset),
        blocks: [{ type: "paragraph", content: "" }],
      });
      notesRef.current = next;
      saveKnowledgeNotes(next);
      setNotes(next);
      selectNote(created.id);
      scheduleServerSync();
      showAlert(`已新建数据表「${meta.label}」`, "success");
    },
    [scheduleServerSync, selectNote],
  );

  const handleCreateDatabaseRow = useCallback(
    (databaseId: string, initialProps?: Record<string, unknown>) => {
      const dbNote = notesRef.current.find((n) => n.id === databaseId);
      const existingCount = notesRef.current.filter((n) => !n.deletedAt && n.databaseId === databaseId).length;
      const { notes: next, created } = createKnowledgeNote(notesRef.current, {
        title: `记录 ${existingCount + 1}`,
        folderId: dbNote?.folderId ?? null,
        parentId: databaseId,
        databaseId,
        props: initialProps ?? {},
      });
      notesRef.current = next;
      saveKnowledgeNotes(next);
      setNotes(next);
      scheduleServerSync();
      return created.id;
    },
    [scheduleServerSync],
  );

  const handlePatchRowNote = useCallback(
    (rowNoteId: string, patch: { title?: string; props?: Record<string, unknown> }) => {
      commitNotes((cur) =>
        cur.map((n) => {
          if (n.id !== rowNoteId) return n;
          return {
            ...n,
            ...(patch.title !== undefined ? { title: patch.title } : {}),
            ...(patch.props ? { props: { ...(n.props ?? {}), ...patch.props } } : {}),
            updatedAt: Date.now(),
          };
        }),
      );
    },
    [commitNotes],
  );

  useEffect(() => {
    const onPaletteKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        e.stopPropagation();
        setCommandPaletteOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onPaletteKey);
    return () => window.removeEventListener("keydown", onPaletteKey);
  }, []);

  const handleDeleteFolder = useCallback(
    (folderId: string) => {
      const hadMembers = notesRef.current.some((n) => n.folderId === folderId);
      const cleaned = deleteNoteFolder(foldersRef.current, notesRef.current, folderId);
      foldersRef.current = cleaned.folders;
      notesRef.current = cleaned.notes;
      saveNoteFolders(cleaned.folders);
      saveKnowledgeNotes(cleaned.notes);
      setFolders(cleaned.folders);
      setNotes(cleaned.notes);
      scheduleServerSync();
      if (hadMembers) {
        showAlert("已删除文件夹，内部笔记已移至根目录", "info");
      }
    },
    [scheduleServerSync],
  );

  const handleRenameNote = useCallback(
    (noteId: string, trimmed: string) => {
      commitNotes((cur) => updateKnowledgeNote(cur, noteId, { title: trimmed }));
    },
    [commitNotes],
  );

  const handleToggleNotePinned = useCallback(
    (noteId: string) => {
      commitNotes((cur) => toggleNotePinned(cur, noteId));
    },
    [commitNotes],
  );

  const handleMoveNote = useCallback(
    (noteId: string, folderId: string | null, parentId: string | null) => {
      commitNotes((cur) => updateKnowledgeNote(cur, noteId, { folderId, parentId }));
    },
    [commitNotes],
  );

  const handleRenameFolder = useCallback(
    (folderId: string, trimmed: string) => {
      commitFolders((cur) => renameNoteFolder(cur, folderId, trimmed));
    },
    [commitFolders],
  );

  const handleToggleFolderCollapsed = useCallback(
    (folderId: string) => {
      commitFolders((cur) => toggleNoteFolderCollapsed(cur, folderId));
    },
    [commitFolders],
  );

  const activeNotes = useMemo(() => getActiveNotes(notes), [notes]);
  const trashedNotes = useMemo(() => getTrashedNotes(notes), [notes]);

  const activeNote = useMemo(
    () => activeNotes.find((n) => n.id === activeNoteId) ?? activeNotes[0] ?? null,
    [activeNotes, activeNoteId],
  );

  const activeFolderName = useMemo(() => {
    if (!activeNote?.folderId) return null;
    return folders.find((f) => f.id === activeNote.folderId)?.name ?? null;
  }, [activeNote, folders]);

  const notesIndexRef = useRef<NotesIndex | null>(null);
  const notesIndex = useMemo(() => {
    const next = buildNotesIndex(activeNotes, notesIndexRef.current);
    notesIndexRef.current = next;
    return next;
  }, [activeNotes]);

  const activeAncestors = useMemo(
    () => (activeNote ? getNoteAncestors(activeNotes, activeNote.id) : []),
    [activeNote, activeNotes],
  );

  const showSourceNote = useCallback((noteId: string, opts?: { blockId?: string; anchor?: string }) => {
    selectNote(noteId, opts);
    onShowSourceNote?.();
  }, [onShowSourceNote, selectNote]);

  const renderBlockTab = (tab: OpenNoteBlockTab) => {
    const source = activeNotes.find((entry) => entry.id === tab.noteId);
    const block = source && findBlockInTree(source.blocks, tab.blockId);
    const sourceTitle = source?.title || "未命名笔记";
    return (
      <section aria-label={tab.label} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {source && (
          <div className="flex shrink-0 items-center border-b border-border-variant px-2.5 py-1.5">
            <button
              type="button"
              aria-label={`回到原笔记 · ${sourceTitle}`}
              title={`回到原笔记 · ${sourceTitle}`}
              className="inline-flex min-h-7 min-w-0 items-center gap-1.5 rounded-md px-2 text-xs text-subtext hover:bg-surface hover:text-text focus-visible:outline-focus"
              onClick={() => showSourceNote(source.id, { blockId: tab.blockId })}
            >
              <ArrowLeft size={14} className="shrink-0" aria-hidden="true" />
              <span className="truncate">{sourceTitle}</span>
            </button>
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-auto">
          <div className="mx-auto w-full max-w-5xl px-3 py-3 sm:px-6">
            {source && block ? (
              <NotesHostContext.Provider value={{
                ...hostContextValue,
                currentNoteId: source.id,
                onOpenFile,
                onUpdateTaskIssues: !source.locked && block.type === "widget" && block.props?.componentId === "bug-ledger"
                  ? (blockId, update) => updateTaskIssues(source.id, blockId, update)
                  : undefined,
                onUpdatePaperItems: !source.locked && block.type === "widget" && block.props?.componentId === "paper-list"
                  ? (blockId, update) => updatePaperItems(source.id, blockId, update)
                  : undefined,
              }}>
                <NoteBlockPane
                  key={`${source.id}#${tab.blockId}`}
                  block={block}
                  note={source}
                  activeNotes={activeNotes}
                  dark={notesEffectiveDark}
                  onOpenNote={showSourceNote}
                />
              </NotesHostContext.Provider>
            ) : (
              <p role="status" className="px-2 py-8 text-sm text-subtext">这个区块已移走或删除。</p>
            )}
          </div>
        </div>
      </section>
    );
  };

  return (
    <NotesHostContext.Provider value={hostContextValue}>
      <div
        data-notes-surface={resolvedSurface}
        className="orx-notes-root flex min-h-0 min-w-0 flex-1 overflow-hidden bg-background text-text"
      >
        <WorkspaceDomContext.Provider value={notesWorkspaceDom}>
          <div className={splitBlockTab ? "orx-notes-split" : "contents"}>
          {activeBlockTab && renderBlockTab(activeBlockTab)}
          <div className={activeBlockTab ? "hidden" : splitBlockTab ? "flex min-h-0 min-w-0 flex-1 overflow-hidden" : "contents"}>
          <NotesSidebar
            notes={activeNotes}
            trashedNotes={trashedNotes}
            folders={folders}
            activeNoteId={activeNote?.id ?? null}
            railCollapsed={railCollapsed}
            trashOpen={trashOpen}
            onSetTrashOpen={setTrashOpen}
            onSetRailCollapsed={setRailCollapsed}
            onSelectNote={selectNote}
            onNewNote={handleNewNote}
            onNewDatabase={handleNewDatabase}
            onOpenCommandPalette={() => setCommandPaletteOpen(true)}
            onDuplicateNote={handleDuplicateNote}
            onDeleteNote={handleDeleteNote}
            onRestoreNote={handleRestoreNote}
            onPurgeNote={handlePurgeNote}
            onEmptyTrash={handleEmptyTrash}
            onRenameNote={handleRenameNote}
            onToggleNotePinned={handleToggleNotePinned}
            onMoveNote={handleMoveNote}
            onNewFolder={handleNewFolder}
            onRenameFolder={handleRenameFolder}
            onToggleFolderCollapsed={handleToggleFolderCollapsed}
            onDeleteFolder={handleDeleteFolder}
          />

          {activeNote ? (
            <NoteEditorCanvas
              key={activeNote.id}
              externalRevision={remoteRevision}
              note={activeNote}
              allNotes={activeNotes}
              notesIndex={notesIndex}
              folderName={activeFolderName}
              ancestors={activeAncestors}
              dark={notesEffectiveDark}
              surfaceTheme={surfaceTheme}
              onCycleSurfaceTheme={handleCycleSurfaceTheme}
              onSelectNote={selectNote}
              onOpenBlockTab={onOpenBlockTab}
              pendingJump={!activeBlockTab && pendingJump?.noteId === activeNote.id ? pendingJump : null}
              onClearPendingJump={() => setPendingJump(null)}
              onCreateNoteFromLink={(rawTitle) => {
                const existing = resolveNoteLink(rawTitle, getActiveNotes(notesRef.current), activeNote.folderId ?? null);
                if (existing) {
                  selectNote(existing.id);
                  return;
                }
                handleNewNote(activeNote.folderId ?? null, null, rawTitle.trim() || "未命名笔记");
                showAlert(`已新建关联笔记「${rawTitle.trim()}」`, "success");
              }}
              onNewSubpage={(parentId) => handleNewNote(activeNote.folderId, parentId)}
              onDuplicateNote={handleDuplicateNote}
              onDeleteNote={handleDeleteNote}
              onImportNote={handleImportSharedNote}
              onMoveBlockToNote={handleMoveBlockToNote}
              taskWriterRef={taskWriterRef}
              onCreateDatabaseRow={handleCreateDatabaseRow}
              onPatchRowNote={handlePatchRowNote}
              tocOpen={tocOpen}
              onSetTocOpen={setTocOpen}
              rightPanelTab={rightPanelTab}
              onSetRightPanelTab={setRightPanelTab}
              graphModalOpen={graphModalOpen}
              onSetGraphModalOpen={setGraphModalOpen}
              componentLibOpen={componentLibOpen}
              componentFocusLink={componentLibFocus}
              onOpenComponentLink={openComponentLink}
              onSetComponentLibOpen={(open) => {
                setComponentLibOpen(open);
                if (!open) setComponentLibFocus(null);
              }}
              historyModalOpen={historyModalOpen}
              onSetHistoryModalOpen={setHistoryModalOpen}
              onFlushDraft={flushDraftStorage}
              onPatchNote={(patch) => {
                const isBlocksOnly =
                  patch.blocks !== undefined && Object.keys(patch).length === 1;
                commitNotes(
                  (cur) => updateKnowledgeNote(cur, activeNote.id, patch),
                  isBlocksOnly,
                );
              }}
            />
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-subtext">
              <FileText size={24} className="text-muted" />
              <p className="max-w-xs">{notesLabels().emptyHint}</p>
              <Button size="small" onClick={() => handleNewNote(null)}>
                <Plus size={14} />
                <span>{notesLabels().newNote}</span>
              </Button>
            </div>
          )}

          {sidebarFile && (
            <Suspense fallback={null}>
              <LazyNotesFileSidebar
                file={sidebarFile}
                projectId={currentProjectId}
                onClose={() => setSidebarFile(null)}
                onOpenNestedFile={(next) => setSidebarFile(next)}
                onOpenInMainPane={onOpenFile}
              />
            </Suspense>
          )}

          {/* Workspace-Wide Floating Component Window (`悬浮组件窗` — survives scrolling & note switching!) */}
          <NotesFloatingDock
            items={floatingItems}
            activeId={activeFloatingId}
            onSelectId={setActiveFloatingId}
            onCloseItem={(id) =>
              setFloatingItems((prev) => prev.filter((x) => x.id !== id))
            }
            onCloseAll={() => setFloatingItems([])}
            onJumpToSourceNote={(nid) => selectNote(nid)}
            onOpenSessionInMain={onOpenSession}
          />
          {/* Global Ctrl/Cmd+K Command Palette & CJK Search (Lazy-loaded) */}
          {commandPaletteOpen && (
            <Suspense fallback={null}>
              <LazyNotesCommandPalette
                notes={activeNotes}
                trashedCount={trashedNotes.length}
                onSelectNote={selectNote}
                onNewNote={() => handleNewNote(null)}
                onNewDatabase={handleNewDatabase}
                onOpenGraph={() => setGraphModalOpen(true)}
                onToggleBacklinks={() => {
                  setRightPanelTab("backlinks");
                  setTocOpen(true);
                }}
                onOpenComponents={() => setComponentLibOpen(true)}
                onOpenHistory={() => setHistoryModalOpen(true)}
                onCycleSurface={handleCycleSurfaceTheme}
                onOpenTrash={() => {
                  setRailCollapsed(false);
                  setTrashOpen(true);
                }}
                onClose={() => setCommandPaletteOpen(false)}
              />
            </Suspense>
          )}
          </div>
          {splitBlockTab && (
            <div className="orx-notes-split-secondary">
              {renderBlockTab(splitBlockTab)}
            </div>
          )}
          </div>
        </WorkspaceDomContext.Provider>
        {/* Portal host scoped INSIDE `.orx-notes-root[data-notes-surface]` so every popover/menu inherits Notes light/warm/dark surface colors */}
        <div ref={setNotesPortalEl} className="orx-notes-portal" />
      </div>
    </NotesHostContext.Provider>
  );
}
