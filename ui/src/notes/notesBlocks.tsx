import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  BlockNoteSchema,
  defaultBlockSpecs,
  defaultInlineContentSpecs,
  insertOrUpdateBlockForSlashMenu,
} from "@blocknote/core";
import {
  createReactBlockSpec,
  createReactInlineContentSpec,
  type DefaultReactSuggestionItem,
  type SuggestionMenuProps,
} from "@blocknote/react";
import katex from "katex";
import {
  Blocks,
  Bookmark,
  BookOpen,
  Check,
  CheckSquare,
  Code2,
  Copy,
  Film,
  FlaskConical,
  Heading1,
  Heading2,
  Heading3,
  Image as ImageIcon,
  Lightbulb,
  List,
  ListCollapse,
  ListOrdered,
  Link2,
  MessagesSquare,
  Minus,
  Quote,
  Sigma,
  Table2,
  Type,
} from "lucide-react";
import { copyToClipboard } from "../clipboard";
import {
  applyLatexCompletion,
  autoCloseMathBrace,
  findLatexCompletions,
  type ActiveLatexTrigger,
  type LatexCompletionItem,
} from "./latexCompletions";
import { resolveNoteLink } from "./notesIndex";
import { createExperimentTemplateBlocks, type KnowledgeNote } from "./notesStore";
import { createChatEmbedBlock } from "./NotesChatEmbed";
import { createMediaAssetBlock } from "./NotesMediaAsset";
import { createPaperCardBlock } from "./NotesPaperCard";
import { OpenBlockTabButton, SuggestionMenuFrame } from "./NotesUiPrimitives";
import { createWebClipBlock } from "./NotesWebClip";
import { createWidgetBlock } from "./NotesWidgetBlock";
import { paperCitationSpec } from "./PaperCitationSystem";
import type { NoteComponentEntry } from "./widgetTypes";

export interface NoteLinkContextValue {
  notes: readonly Pick<KnowledgeNote, "id" | "title" | "folderId">[];
  currentFolderId: string | null;
  onOpenNote: (noteId: string, opts?: { blockId?: string; anchor?: string }) => void;
  onCreateNoteFromLink: (title: string) => void;
}

export const NoteLinkContext = createContext<NoteLinkContextValue>({
  notes: [],
  currentFolderId: null,
  onOpenNote: () => {},
  onCreateNoteFromLink: () => {},
});

/**
 * Obsidian-style Bidirectional Note Link inline chip (`[[Note]]` / `[[Note#Heading|Alias]]`):
 * - Resolves live title from `NoteLinkContext` so renamed notes stay in sync
 * - Unresolved targets render with subtle dashed amber border; clicking creates & opens the note
 */
export const noteLinkSpec = createReactInlineContentSpec(
  {
    type: "noteLink",
    propSchema: {
      noteId: { default: "" },
      raw: { default: "" },
      anchor: { default: "" },
      display: { default: "" },
    },
    content: "none",
  },
  {
    render: (props) => {
      const ctx = useContext(NoteLinkContext);
      const { noteId, raw, anchor, display } = props.inlineContent.props;
      const resolved = useMemo(() => {
        if (noteId) {
          const byId = ctx.notes.find((n) => n.id === noteId);
          if (byId) return byId;
        }
        return raw ? resolveNoteLink(raw, ctx.notes, ctx.currentFolderId) : null;
      }, [ctx.currentFolderId, ctx.notes, noteId, raw]);

      const hasCustomAlias = Boolean(display && display !== raw);
      const label = hasCustomAlias
        ? display
        : resolved?.title || display || raw || noteId || "未命名笔记";
      const suffix = anchor ? `#${anchor}` : "";
      const isResolved = Boolean(resolved);

      return (
        <span
          role="link"
          tabIndex={0}
          contentEditable={false}
          data-note-link={resolved?.id ?? noteId ?? ""}
          data-note-link-raw={raw}
          title={
            isResolved
              ? `跳转到笔记：${resolved!.title}${suffix}`
              : `断链「${raw || label}」· 点击新建同名笔记`
          }
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (resolved) {
              ctx.onOpenNote(resolved.id, anchor ? { anchor } : undefined);
            } else if (raw || label) {
              ctx.onCreateNoteFromLink(raw || label);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              if (resolved) ctx.onOpenNote(resolved.id, anchor ? { anchor } : undefined);
              else if (raw || label) ctx.onCreateNoteFromLink(raw || label);
            }
          }}
          className={`mx-0.5 inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.2 align-baseline text-[0.92em] transition-colors select-none ${
            isResolved
              ? "border border-border-variant/85 bg-surface/65 text-text hover:border-border hover:bg-surface"
              : "border border-dashed border-amber-500/55 bg-amber-500/8 text-subtext hover:border-amber-500 hover:text-text"
          }`}
        >
          <Link2 size={11} className={isResolved ? "shrink-0 text-subtext" : "shrink-0 text-amber-500"} />
          <span className="max-w-[240px] truncate">{label}{suffix}</span>
        </span>
      );
    },
    toExternalHTML: (props) => {
      const { noteId, raw, anchor, display } = props.inlineContent.props;
      const label = display || raw || noteId;
      return (
        <a
          href={`orx-note://${noteId || encodeURIComponent(raw)}`}
          data-note-link={noteId}
          data-note-link-raw={raw}
        >
          {`[[${label}${anchor ? `#${anchor}` : ""}]]`}
        </a>
      );
    },
  },
);

function handleLatexAcKeyDown(
  e: React.KeyboardEvent,
  acTrigger: ActiveLatexTrigger | null,
  acIndex: number,
  setAcIndex: React.Dispatch<React.SetStateAction<number>>,
  setAcDismissed: React.Dispatch<React.SetStateAction<boolean>>,
  onAccept: (item: LatexCompletionItem) => void,
  allowEnter: boolean,
): boolean {
  if (!acTrigger || acTrigger.items.length === 0) return false;
  if (e.key === "ArrowDown") {
    e.preventDefault();
    setAcIndex((i) => (i + 1) % acTrigger.items.length);
    return true;
  }
  if (e.key === "ArrowUp") {
    e.preventDefault();
    setAcIndex((i) => (i - 1 + acTrigger.items.length) % acTrigger.items.length);
    return true;
  }
  if (e.key === "Tab" || (allowEnter && e.key === "Enter")) {
    e.preventDefault();
    onAccept(acTrigger.items[acIndex] ?? acTrigger.items[0]);
    return true;
  }
  if (e.key === "Escape") {
    e.preventDefault();
    setAcDismissed(true);
    return true;
  }
  return false;
}

export const CALLOUT_TONES = [
  { id: "note", icon: "§", label: "摘要", bg: "bg-surface/75 border-border" },
  { id: "tip", icon: "✓", label: "结论", bg: "bg-accent-green-subtle/65 border-border" },
  { id: "warning", icon: "!", label: "注意", bg: "bg-accent-amber-subtle/65 border-border" },
  { id: "important", icon: "¶", label: "定理", bg: "bg-surface border-border-strong" },
  { id: "paper", icon: "†", label: "文献", bg: "bg-accent-blue-subtle/65 border-border" },
] as const;

export type CalloutTone = (typeof CALLOUT_TONES)[number]["id"];

const MATH_SNIPPETS = [
  { label: "\\frac", insert: "\\frac{a}{b}" },
  { label: "\\sum", insert: "\\sum_{i=1}^{N} " },
  { label: "\\mathbb{E}", insert: "\\mathbb{E}\\left[ \\right]" },
  { label: "\\mathcal{L}", insert: "\\mathcal{L}(\\theta) = " },
  { label: "‖·‖₂", insert: "\\left\\| x \\right\\|_2^2" },
  { label: "矩阵", insert: "\\begin{bmatrix} a & b \\\\ c & d \\end{bmatrix}" },
];

/** Render KaTeX safely while tracking whether the LaTeX had a strict syntax error. */
function renderLatexLive(
  latex: string,
  displayMode: boolean,
  hasCachedValidHtml = false,
): { html: string | null; error: string | null } {
  const src = latex.trim();
  if (!src) return { html: null, error: null };
  try {
    const html = katex.renderToString(src, {
      displayMode,
      throwOnError: true,
      strict: false,
    });
    return { html, error: null };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const cleaned = rawMsg.replace(/^KaTeX parse error:\s*/i, "").trim();
    if (hasCachedValidHtml) {
      return { html: null, error: cleaned };
    }
    const fallback = katex.renderToString(src, {
      displayMode,
      throwOnError: false,
      strict: false,
    });
    return { html: fallback, error: cleaned };
  }
}

export const createCalloutBlock = createReactBlockSpec(
  {
    type: "callout",
    propSchema: {
      tone: {
        default: "note" as const,
        values: ["note", "tip", "warning", "important", "paper"] as const,
      },
      icon: {
        default: "💡",
      },
    },
    content: "inline",
  },
  {
    render: (props) => {
      const [pickerOpen, setPickerOpen] = useState(false);
      const toneDef =
        CALLOUT_TONES.find((t) => t.id === props.block.props.tone) ?? CALLOUT_TONES[0];
      const displayIcon = props.block.props.icon || toneDef.icon;

      return (
        <div
          className={`orx-callout relative my-1 flex w-full items-start gap-2.5 rounded-lg border px-3.5 py-2.5 transition-colors ${toneDef.bg}`}
          data-callout-tone={toneDef.id}
        >
          <div className="relative shrink-0 pt-0.5" contentEditable={false}>
            <button
              type="button"
              onClick={() => setPickerOpen((v) => !v)}
              title="切换提示框样式"
              className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-base leading-none transition-colors hover:bg-background/70"
            >
              {displayIcon}
            </button>
            {pickerOpen && (
              <div className="absolute start-0 top-7 z-30 flex items-center gap-1 rounded-lg border border-border bg-background p-1 shadow-lg">
                {CALLOUT_TONES.map((tone) => (
                  <button
                    key={tone.id}
                    type="button"
                    onClick={() => {
                      props.editor.updateBlock(props.block, {
                        props: { tone: tone.id, icon: tone.icon },
                      });
                      setPickerOpen(false);
                    }}
                    className={`flex items-center gap-1 rounded-md px-2 py-1 text-xs whitespace-nowrap transition-colors hover:bg-surface ${
                      tone.id === toneDef.id ? "bg-surface font-medium text-text" : "text-subtext"
                    }`}
                  >
                    <span>{tone.icon}</span>
                    <span>{tone.label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="min-w-0 flex-1 text-sm leading-relaxed" ref={props.contentRef} />
          <div contentEditable={false} onMouseDown={(event) => event.stopPropagation()}>
            <OpenBlockTabButton blockId={props.block.id} />
          </div>
        </div>
      );
    },
    toExternalHTML: (props) => (
      <blockquote data-callout-tone={props.block.props.tone}>
        <p ref={props.contentRef} />
      </blockquote>
    ),
  },
);

/**
 * Obsidian-style Live Preview Inline Math ($...$):
 * - Renders inline KaTeX seamlessly in prose
 * - Clicking opens an in-place `$ input $` editor with live floating KaTeX preview
 * - Auto-commits on blur / Enter / Tab / Escape and restores caret beside the formula
 */
export const inlineMathSpec = createReactInlineContentSpec(
  {
    type: "inlineMath",
    propSchema: {
      latex: {
        default: "",
      },
    },
    content: "none",
  },
  {
    render: (props) => {
      const storedLatex = props.inlineContent.props.latex ?? "";
      const [editing, setEditing] = useState(!storedLatex.trim());
      const [draft, setDraft] = useState(storedLatex);
      const [cursorPos, setCursorPos] = useState(storedLatex.length);
      const [acIndex, setAcIndex] = useState(0);
      const [acDismissed, setAcDismissed] = useState(false);
      const lastValidHtmlRef = useRef<string | null>(null);
      const inputRef = useRef<HTMLInputElement>(null);

      useEffect(() => {
        if (!editing) setDraft(storedLatex);
      }, [storedLatex, editing]);

      useEffect(() => {
        if (editing) {
          window.requestAnimationFrame(() => {
            const el = inputRef.current;
            if (el) {
              el.focus();
              setCursorPos(el.selectionStart ?? draft.length);
            }
          });
        }
      }, [editing]);

      const acTrigger = useMemo(
        () => (editing && !acDismissed ? findLatexCompletions(draft, cursorPos, 6) : null),
        [editing, acDismissed, draft, cursorPos],
      );

      useEffect(() => {
        setAcIndex(0);
      }, [acTrigger?.query]);

      const acceptCompletion = useCallback(
        (item: LatexCompletionItem) => {
          if (!acTrigger) return;
          const applied = applyLatexCompletion(draft, acTrigger, item);
          setDraft(applied.text);
          setCursorPos(applied.cursor);
          setAcDismissed(false);
          window.requestAnimationFrame(() => {
            const el = inputRef.current;
            if (el) {
              el.focus();
              el.setSelectionRange(applied.cursor, applied.cursor);
            }
          });
        },
        [acTrigger, draft],
      );

      const activeLatex = editing ? draft : storedLatex;
      const rendered = useMemo(
        () => renderLatexLive(activeLatex, false, Boolean(lastValidHtmlRef.current)),
        [activeLatex],
      );
      if (rendered.html && !rendered.error) {
        lastValidHtmlRef.current = rendered.html;
      }

      const focusNeighbor = useCallback(
        (side: "before" | "after") => {
          try {
            const pos = typeof props.getPos === "function" ? props.getPos() : undefined;
            if (typeof pos === "number") {
              const target = side === "after" ? pos + props.node.nodeSize : pos;
              props.editor._tiptapEditor.commands.focus(target);
            }
          } catch {
            // Best-effort focus restoration
          }
        },
        [props.editor, props.getPos, props.node],
      );

      const deleteSelf = useCallback(() => {
        try {
          const pos = typeof props.getPos === "function" ? props.getPos() : undefined;
          if (typeof pos === "number") {
            props.editor._tiptapEditor
              .chain()
              .focus()
              .deleteRange({ from: pos, to: pos + props.node.nodeSize })
              .run();
          }
        } catch {
          // Ignore delete errors
        }
      }, [props.editor, props.getPos, props.node]);

      const commit = useCallback(
        (exitSide?: "before" | "after") => {
          const cleaned = draft.trim();
          if (!cleaned) {
            deleteSelf();
            return;
          }
          if (cleaned !== storedLatex) {
            props.updateInlineContent({
              type: "inlineMath",
              props: { latex: cleaned },
            });
          }
          setEditing(false);
          if (exitSide) {
            window.requestAnimationFrame(() => focusNeighbor(exitSide));
          }
        },
        [draft, storedLatex, props, deleteSelf, focusNeighbor],
      );

      if (!editing) {
        return (
          <span
            contentEditable={false}
            role="button"
            tabIndex={0}
            data-inline-math={storedLatex}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.stopPropagation();
              if (!props.editor.isEditable) return;
              setDraft(storedLatex);
              setEditing(true);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                if (!props.editor.isEditable) return;
                setDraft(storedLatex);
                setEditing(true);
              }
            }}
            className="orx-inline-math inline-flex cursor-pointer items-baseline rounded px-1 py-0.5 align-baseline transition-colors hover:bg-surface"
          >
            {rendered.html ? (
              <span
                className="pointer-events-none"
                dangerouslySetInnerHTML={{ __html: rendered.html }}
              />
            ) : (
              <span className="font-mono text-xs text-muted">$...$</span>
            )}
          </span>
        );
      }

      const previewHtml = rendered.error
        ? (lastValidHtmlRef.current ?? rendered.html)
        : rendered.html;

      return (
        <span
          contentEditable={false}
          className="orx-inline-math-editing relative mx-0.5 inline-flex items-center rounded border border-border bg-surface px-1 py-0.5 align-baseline font-mono text-[13px] text-text shadow-2xs"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <span className="select-none text-muted">$</span>
          <input
            ref={inputRef}
            value={draft}
            size={Math.min(Math.max(draft.length + 1, 3), 48)}
            placeholder="x^2"
            onChange={(e) => {
              const rawVal = e.target.value;
              const rawCaret = e.target.selectionStart ?? rawVal.length;
              const closed = autoCloseMathBrace(draft, rawVal, rawCaret);
              if (closed) {
                setDraft(closed.value);
                setCursorPos(closed.caret);
                setAcDismissed(false);
                window.requestAnimationFrame(() => {
                  inputRef.current?.setSelectionRange(closed.caret, closed.caret);
                });
                return;
              }
              setDraft(rawVal);
              setCursorPos(rawCaret);
              setAcDismissed(false);
            }}
            onSelect={(e) => {
              setCursorPos(e.currentTarget.selectionStart ?? draft.length);
            }}
            onBlur={() => commit()}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (handleLatexAcKeyDown(e, acTrigger, acIndex, setAcIndex, setAcDismissed, acceptCompletion, true)) {
                return;
              }
              if (e.key === "Enter" || e.key === "Tab") {
                e.preventDefault();
                commit("after");
              } else if (e.key === "Escape") {
                e.preventDefault();
                commit("after");
              } else if (e.key === "Backspace" && draft === "") {
                e.preventDefault();
                deleteSelf();
              } else if (
                e.key === "ArrowRight" &&
                e.currentTarget.selectionStart === draft.length &&
                e.currentTarget.selectionEnd === draft.length
              ) {
                e.preventDefault();
                commit("after");
              } else if (
                e.key === "ArrowLeft" &&
                e.currentTarget.selectionStart === 0 &&
                e.currentTarget.selectionEnd === 0
              ) {
                e.preventDefault();
                commit("before");
              }
            }}
            className="min-w-6 border-0 bg-transparent px-0.5 font-mono text-[13px] text-text outline-none"
          />
          <span className="select-none text-muted">$</span>

          {/* Floating live KaTeX preview + LaTeX command autocomplete */}
          <span
            onMouseDown={(e) => e.preventDefault()}
            className="orx-inline-math-preview absolute start-0 top-full z-40 mt-1.5 flex w-64 max-w-80 flex-col gap-1 rounded-lg border border-border bg-background p-1.5 shadow-lg"
          >
            <span className="pointer-events-none flex min-h-6 items-center px-1.5">
              {previewHtml ? (
                <span
                  className="overflow-x-auto text-sm text-text"
                  dangerouslySetInnerHTML={{ __html: previewHtml }}
                />
              ) : (
                <span className="text-[11px] text-muted">输入 \ 触发命令补全，Enter 完成</span>
              )}
            </span>
            {rendered.error && (
              <span className="pointer-events-none truncate px-1.5 text-[10px] text-amber-500">
                语法未闭合：{rendered.error}
              </span>
            )}
            {acTrigger && acTrigger.items.length > 0 && (
              <span className="orx-latex-ac flex flex-col border-t border-border-variant/60 pt-1">
                {acTrigger.items.map((item, idx) => (
                  <button
                    key={item.command}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => acceptCompletion(item)}
                    className={`flex h-6 w-full cursor-pointer items-center gap-2 rounded px-1.5 text-start text-[11px] ${
                      idx === acIndex
                        ? "bg-panel text-text"
                        : "text-subtext hover:bg-surface hover:text-text"
                    }`}
                  >
                    <span className="font-mono font-medium text-text">{item.command}</span>
                    <span className="min-w-0 flex-1 truncate text-[10px] text-subtext">{item.label}</span>
                    <span className="shrink-0 font-mono text-[10px] text-muted">{item.preview}</span>
                  </button>
                ))}
              </span>
            )}
          </span>
        </span>
      );
    },
    toExternalHTML: (props) => <span>{`$${props.inlineContent.props.latex}$`}</span>,
  },
);

/**
 * Obsidian-style Live Preview Block Math ($$...$$):
 * - Default: pure centered KaTeX display equation (zero visual clutter)
 * - Editing: Obsidian-style `$$` fenced monospace source + live KaTeX preview underneath
 * - Auto-commits on blur, Cmd/Ctrl+Enter, Escape, or ArrowUp/ArrowDown at top/bottom edge
 */
export const createMathBlock = createReactBlockSpec(
  {
    type: "math",
    propSchema: {
      latex: {
        default: "",
      },
    },
    content: "none",
  },
  {
    render: (props) => {
      const storedLatex = props.block.props.latex ?? "";
      const [editing, setEditing] = useState(!storedLatex.trim());
      const [draft, setDraft] = useState(storedLatex);
      const [cursorPos, setCursorPos] = useState(storedLatex.length);
      const [acIndex, setAcIndex] = useState(0);
      const [acDismissed, setAcDismissed] = useState(false);
      const lastValidHtmlRef = useRef<string | null>(null);
      const textareaRef = useRef<HTMLTextAreaElement>(null);
      const syncTimerRef = useRef<number | null>(null);
      const latestDraftRef = useRef(draft);
      latestDraftRef.current = draft;

      useEffect(() => {
        return () => {
          if (syncTimerRef.current !== null) {
            window.clearTimeout(syncTimerRef.current);
            syncTimerRef.current = null;
          }
        };
      }, []);

      useEffect(() => {
        if (!editing) setDraft(storedLatex);
      }, [storedLatex, editing]);

      useEffect(() => {
        if (!editing) return;
        const raf = window.requestAnimationFrame(() => {
          const el = textareaRef.current;
          if (el) {
            el.focus();
            setCursorPos(el.selectionStart ?? draft.length);
          }
        });
        return () => window.cancelAnimationFrame(raf);
      }, [editing]);

      const acTrigger = useMemo(
        () => (editing && !acDismissed ? findLatexCompletions(draft, cursorPos, 6) : null),
        [editing, acDismissed, draft, cursorPos],
      );

      useEffect(() => {
        setAcIndex(0);
      }, [acTrigger?.query]);

      const acceptBlockCompletion = useCallback(
        (item: LatexCompletionItem) => {
          if (!acTrigger) return;
          const applied = applyLatexCompletion(draft, acTrigger, item);
          setDraft(applied.text);
          setCursorPos(applied.cursor);
          setAcDismissed(false);
          props.editor.updateBlock(props.block, { props: { latex: applied.text } });
          window.requestAnimationFrame(() => {
            const el = textareaRef.current;
            if (el) {
              el.focus();
              el.setSelectionRange(applied.cursor, applied.cursor);
            }
          });
        },
        [acTrigger, draft, props.block, props.editor],
      );

      useEffect(() => {
        const el = textareaRef.current;
        if (!editing || !el) return;
        el.style.height = "auto";
        el.style.height = `${Math.max(el.scrollHeight, 36)}px`;
      }, [draft, editing]);

      const activeLatex = editing ? draft : storedLatex;
      const rendered = useMemo(
        () => renderLatexLive(activeLatex, true, Boolean(lastValidHtmlRef.current)),
        [activeLatex],
      );
      if (rendered.html && !rendered.error) {
        lastValidHtmlRef.current = rendered.html;
      }

      const commit = useCallback(
        (exitDir?: "up" | "down") => {
          if (syncTimerRef.current !== null) {
            window.clearTimeout(syncTimerRef.current);
            syncTimerRef.current = null;
          }
          const cleaned = draft.trim();
          if (cleaned !== storedLatex) {
            props.editor.updateBlock(props.block, {
              props: { latex: cleaned },
            });
          }
          setEditing(false);

          if (!exitDir) return;
          window.requestAnimationFrame(() => {
            try {
              const cursor = props.editor.getBlock(props.block.id);
              if (!cursor) return;
              const docs = props.editor.document;
              const idx = docs.findIndex((b) => b.id === props.block.id);
              if (exitDir === "up" && idx > 0) {
                props.editor.setTextCursorPosition(docs[idx - 1].id, "end");
                props.editor.focus();
              } else if (exitDir === "down") {
                if (idx >= 0 && idx < docs.length - 1) {
                  props.editor.setTextCursorPosition(docs[idx + 1].id, "start");
                  props.editor.focus();
                } else {
                  const inserted = props.editor.insertBlocks(
                    [{ type: "paragraph", content: "" } as never],
                    props.block.id,
                    "after",
                  );
                  if (inserted[0]) {
                    props.editor.setTextCursorPosition(inserted[0].id, "start");
                    props.editor.focus();
                  }
                }
              }
            } catch {
              // Ignore cursor exit edge cases on nested blocks
            }
          });
        },
        [draft, storedLatex, props.block, props.editor],
      );

      const insertSnippet = (snippet: string) => {
        const el = textareaRef.current;
        if (!el) {
          setDraft((prev) => `${prev}${snippet}`);
          return;
        }
        const start = el.selectionStart ?? draft.length;
        const end = el.selectionEnd ?? draft.length;
        const next = `${draft.slice(0, start)}${snippet}${draft.slice(end)}`;
        setDraft(next);
        window.requestAnimationFrame(() => {
          el.focus();
          const pos = start + snippet.length;
          el.setSelectionRange(pos, pos);
        });
      };

      const previewHtml = rendered.error
        ? (lastValidHtmlRef.current ?? rendered.html)
        : rendered.html;

      return (
        <div
          className="orx-math-block group/math pointer-events-auto relative z-10 my-1.5 w-full"
          contentEditable={false}
        >
          {!editing && (
            <div className="absolute end-2 top-2 z-10 opacity-0 transition-opacity group-hover/math:opacity-100 focus-within:opacity-100" onMouseDown={(event) => event.stopPropagation()}>
              <OpenBlockTabButton blockId={props.block.id} className="bg-background/85" />
            </div>
          )}
          {!editing ? (
            <button
              type="button"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                if (!props.editor.isEditable) return;
                setDraft(storedLatex);
                setEditing(true);
              }}
              className="group relative flex min-h-11 w-full cursor-pointer items-center justify-center rounded-lg border border-transparent bg-surface/30 px-4 py-2.5 text-center transition-colors hover:border-border-variant hover:bg-surface/60"
            >
              {rendered.html ? (
                <div
                  className="pointer-events-none w-full overflow-x-auto text-center [&_.katex-display]:my-0"
                  dangerouslySetInnerHTML={{ __html: rendered.html }}
                />
              ) : (
                <span className="flex items-center gap-1.5 text-xs text-muted">
                  <Sigma size={14} />
                  <span>点击输入 LaTeX 公式（实时渲染）</span>
                </span>
              )}
              <span className="pointer-events-none absolute end-10 top-2 rounded bg-background/85 px-1.5 py-0.5 font-mono text-[10px] text-muted opacity-0 transition-opacity group-hover:opacity-100">
                点击编辑 $$
              </span>
            </button>
          ) : (
            <div
              className="orx-math-live-editor overflow-hidden rounded-lg border border-border bg-surface/50 shadow-xs"
              onMouseDown={(e) => e.stopPropagation()}
            >
              {/* Obsidian-style top $$ fence + compact snippet bar */}
              <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-border-variant/60 bg-surface/70 px-3 py-1">
                <span className="select-none font-mono text-xs font-medium text-muted">$$</span>
                <div className="flex flex-wrap items-center gap-1">
                  <OpenBlockTabButton blockId={props.block.id} />
                  {MATH_SNIPPETS.map((s) => (
                    <button
                      key={s.label}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => insertSnippet(s.insert)}
                      className="rounded border border-border-variant bg-background/80 px-1.5 py-0.5 font-mono text-[10px] text-subtext transition-colors hover:border-border hover:text-text"
                    >
                      {s.label}
                    </button>
                  ))}
                  {draft.trim() && (
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => void copyToClipboard(draft.trim())}
                      title="复制 LaTeX 源码"
                      className="inline-flex items-center rounded p-1 text-subtext hover:bg-background hover:text-text"
                    >
                      <Copy size={11} />
                    </button>
                  )}
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => commit("down")}
                    className="ms-1 inline-flex items-center gap-0.5 rounded bg-primary px-2 py-0.5 text-[11px] font-medium text-background hover:opacity-90"
                  >
                    <Check size={11} />
                    <span>完成</span>
                  </button>
                </div>
              </div>

              {/* Live auto-growing LaTeX source */}
              <div className="relative">
                <textarea
                  ref={textareaRef}
                  rows={1}
                  value={draft}
                  onChange={(e) => {
                    const rawVal = e.target.value;
                    const rawCaret = e.target.selectionStart ?? rawVal.length;
                    const closed = autoCloseMathBrace(draft, rawVal, rawCaret);
                    const val = closed ? closed.value : rawVal;
                    const nextCaret = closed ? closed.caret : rawCaret;
                    setDraft(val);
                    setCursorPos(nextCaret);
                    setAcDismissed(false);
                    // Debounce ProseMirror block sync so typing math never fires synchronous full-note serialization per keystroke!
                    if (syncTimerRef.current !== null) window.clearTimeout(syncTimerRef.current);
                    syncTimerRef.current = window.setTimeout(() => {
                      syncTimerRef.current = null;
                      props.editor.updateBlock(props.block, { props: { latex: val } });
                    }, 340);
                    if (closed) {
                      window.requestAnimationFrame(() => {
                        textareaRef.current?.setSelectionRange(nextCaret, nextCaret);
                      });
                    }
                  }}
                  onSelect={(e) => {
                    setCursorPos(e.currentTarget.selectionStart ?? draft.length);
                  }}
                  onBlur={() => commit()}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (
                      handleLatexAcKeyDown(
                        e,
                        acTrigger,
                        acIndex,
                        setAcIndex,
                        setAcDismissed,
                        acceptBlockCompletion,
                        !e.metaKey && !e.ctrlKey,
                      )
                    ) {
                      return;
                    }
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                      e.preventDefault();
                      commit("down");
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      commit("down");
                    } else if (e.key === "Tab") {
                      e.preventDefault();
                      insertSnippet("  ");
                    } else if (e.key === "ArrowUp") {
                      const beforeCaret = draft.slice(0, e.currentTarget.selectionStart);
                      if (!beforeCaret.includes("\n")) {
                        e.preventDefault();
                        commit("up");
                      }
                    } else if (e.key === "ArrowDown") {
                      const afterCaret = draft.slice(e.currentTarget.selectionEnd);
                      if (!afterCaret.includes("\n")) {
                        e.preventDefault();
                        commit("down");
                      }
                    }
                  }}
                  placeholder="输入 LaTeX 源码（输入 \ 触发自动补全，点击空白处 / Ctrl+Enter 离开）"
                  className="block w-full resize-none border-0 bg-transparent px-3 py-2 font-mono text-xs leading-relaxed text-text outline-none"
                />
                {acTrigger && acTrigger.items.length > 0 && (
                  <div
                    onMouseDown={(e) => e.preventDefault()}
                    className="orx-latex-ac mx-2 mb-1.5 flex flex-wrap gap-1 rounded-md border border-border-variant bg-background/95 p-1"
                  >
                    {acTrigger.items.map((item, idx) => (
                      <button
                        key={item.command}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => acceptBlockCompletion(item)}
                        className={`inline-flex h-6 cursor-pointer items-center gap-1.5 rounded px-2 text-[11px] transition-colors ${
                          idx === acIndex
                            ? "bg-panel font-medium text-text"
                            : "text-subtext hover:bg-surface hover:text-text"
                        }`}
                      >
                        <span className="font-mono text-text">{item.command}</span>
                        <span className="text-[10px] text-muted">{item.label}</span>
                      </button>
                    ))}
                    <span className="ms-auto self-center px-1 text-[10px] text-muted">Tab 补全</span>
                  </div>
                )}
              </div>

              {/* Bottom $$ fence */}
              <div className="flex items-center justify-between border-b border-border-variant/60 px-3 pb-1 font-mono text-xs text-muted select-none">
                <span>$$</span>
                {rendered.error && (
                  <span className="truncate font-sans text-[10px] text-amber-500">
                    语法提示：{rendered.error}
                  </span>
                )}
              </div>

              {/* Live KaTeX preview right underneath (Obsidian Live Preview!) */}
              <div className="flex min-h-11 items-center justify-center bg-background/85 px-4 py-2.5">
                {previewHtml ? (
                  <div
                    className="w-full overflow-x-auto text-center [&_.katex-display]:my-0"
                    dangerouslySetInnerHTML={{ __html: previewHtml }}
                  />
                ) : (
                  <span className="text-[11px] text-muted">实时预览区</span>
                )}
              </div>
            </div>
          )}
        </div>
      );
    },
    toExternalHTML: (props) => (
      <p data-math-block="true">{`$$\n${props.block.props.latex}\n$$`}</p>
    ),
  },
);

export const notesSchema = BlockNoteSchema.create({
  blockSpecs: {
    ...defaultBlockSpecs,
    callout: createCalloutBlock(),
    math: createMathBlock(),
    chatEmbed: createChatEmbedBlock(),
    mediaAsset: createMediaAssetBlock(),
    paperCard: createPaperCardBlock(),
    webClip: createWebClipBlock(),
    widget: createWidgetBlock(),
  },
  inlineContentSpecs: {
    ...defaultInlineContentSpecs,
    inlineMath: inlineMathSpec,
    paperCitation: paperCitationSpec,
    noteLink: noteLinkSpec,
  },
});

export type NotesEditor = typeof notesSchema.BlockNoteEditor;

/**
 * OpenCode-style ultra-compact single-line `/` slash command menu:
 * `[icon] /cmd   短中文名   shortcut`
 */
export function CompactSlashMenu(
  props: SuggestionMenuProps<DefaultReactSuggestionItem>,
) {
  const activeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [props.selectedIndex]);

  const grouped = useMemo(() => {
    const sections: { group: string; entries: { item: DefaultReactSuggestionItem; index: number }[] }[] = [];
    const byGroup = new Map<string, { item: DefaultReactSuggestionItem; index: number }[]>();
    props.items.forEach((item, index) => {
      const g = item.group || "常用";
      let list = byGroup.get(g);
      if (!list) {
        list = [];
        byGroup.set(g, list);
        sections.push({ group: g, entries: list });
      }
      list.push({ item, index });
    });
    return sections;
  }, [props.items]);

  return (
    <SuggestionMenuFrame widthClass="w-72" maxHeightClass="max-h-68" footerLeft="↑↓ 选择 · ↵ 插入" footerRight="Esc 关闭">
      {props.items.length === 0 ? (
        <div className="px-2.5 py-3 text-center text-xs text-muted">无匹配指令</div>
      ) : (
        grouped.map((section, sIdx) => (
          <div key={section.group} className={sIdx > 0 ? "mt-1 border-t border-border-variant/60 pt-1" : undefined}>
            <div className="px-2 py-0.5 text-[10px] font-medium tracking-wide text-muted">
              {section.group}
            </div>
            {section.entries.map(({ item, index }) => {
              const selected = index === props.selectedIndex;
              return (
                <button
                  key={`${item.title}-${index}`}
                  ref={selected ? activeRef : undefined}
                  type="button"
                  onClick={() => props.onItemClick?.(item)}
                  className={`flex h-7 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-start text-xs transition-colors ${
                    selected
                      ? "bg-panel text-text"
                      : "text-subtext hover:bg-surface hover:text-text"
                  }`}
                >
                  <span className="flex h-4 w-4 shrink-0 items-center justify-center opacity-75">
                    {item.icon}
                  </span>
                  <span className="shrink-0 font-mono text-[12px] font-medium text-text">
                    {item.title}
                  </span>
                  {item.subtext && (
                    <span className="min-w-0 flex-1 truncate text-[11px] text-subtext">
                      {item.subtext}
                    </span>
                  )}
                  {item.badge && (
                    <span className="ms-auto shrink-0 font-mono text-[10px] text-muted">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ))
      )}
    </SuggestionMenuFrame>
  );
}

/** OpenCode-style compact single-line `@` mention popup for notes & alphaXiv papers. */
export function CompactMentionMenu(
  props: SuggestionMenuProps<DefaultReactSuggestionItem>,
) {
  const activeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [props.selectedIndex]);

  return (
    <SuggestionMenuFrame
      widthClass="w-80"
      maxHeightClass="max-h-60"
      footerLeft={props.loadingState === "loading" ? "正在检索 alphaXiv..." : "@ 引用站内笔记 / alphaXiv"}
      footerRight="↵ 插入"
    >
      {props.loadingState === "loading-initial" ? (
        <div className="px-2.5 py-2.5 text-xs text-muted">检索中...</div>
      ) : props.items.length === 0 ? (
        <div className="px-2.5 py-2.5 text-xs text-muted">无匹配笔记或文献</div>
      ) : (
        props.items.map((item, index) => {
          const selected = index === props.selectedIndex;
          return (
            <button
              key={`${item.title}-${index}`}
              ref={selected ? activeRef : undefined}
              type="button"
              onClick={() => props.onItemClick?.(item)}
              className={`flex h-7 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-start text-xs transition-colors ${
                selected
                  ? "bg-panel text-text"
                  : "text-subtext hover:bg-surface hover:text-text"
              }`}
            >
              <span className="flex h-4 w-4 shrink-0 items-center justify-center opacity-80">
                {item.icon}
              </span>
              <span className="min-w-0 flex-1 truncate text-text">{item.title}</span>
              {item.badge && (
                <span className="shrink-0 font-mono text-[10px] text-muted">
                  {item.badge}
                </span>
              )}
              {item.group && (
                <span className="shrink-0 rounded bg-surface px-1.5 py-0.5 text-[10px] text-muted">
                  {item.group}
                </span>
              )}
            </button>
          );
        })
      )}
    </SuggestionMenuFrame>
  );
}

export function getNotesSlashMenuItems(
  editor: NotesEditor,
  customComponents: readonly NoteComponentEntry[] = [],
): DefaultReactSuggestionItem[] {
  const widgetItems: DefaultReactSuggestionItem[] = customComponents.map((comp) => {
    const cmd = (comp.manifest.slashCommand || comp.manifest.id).replace(/^\/+/, "");
    const extraAliases =
      comp.manifest.id === "bookmark-tabs"
        ? ["bookmarks", "bookmark", "tabs", "shoucang", "收藏", "收藏夹", "标签组", "浏览器收藏夹", "小红书"]
        : comp.manifest.id === "video-storyboard"
          ? ["storyboard", "video", "animatic", "fenjing", "jiaoben", "分镜", "视频分镜", "视频脚本", "预演"]
          : [];
    return {
      title: `/${cmd}`,
      subtext: comp.manifest.name,
      badge: comp.manifest.author === "mcp" ? "AI" : "组件",
      aliases: [
        cmd,
        comp.manifest.id,
        comp.manifest.name,
        "widget",
        "zujian",
        "组件",
        "mcp",
        ...extraAliases,
      ],
      group: "组件仓库",
      icon: <span className="text-xs leading-none">{comp.manifest.icon || "🧩"}</span>,
      onItemClick: () => {
        insertOrUpdateBlockForSlashMenu(editor, {
          type: "widget",
          props: {
            componentId: comp.manifest.id,
            propsJson: JSON.stringify(comp.manifest.defaultProps ?? {}),
            heightPx: 0,
          },
        });
      },
    };
  });

  return [
    {
      title: "/toggle",
      subtext: "折叠块",
      badge: ">",
      aliases: ["toggle", "zhedie", "折叠", "折叠块", ">", "collapse"],
      group: "常用",
      icon: <ListCollapse size={13} />,
      onItemClick: () => {
        insertOrUpdateBlockForSlashMenu(editor, {
          type: "toggleListItem",
          children: [{ type: "paragraph", content: "" }],
        });
      },
    },
    {
      title: "/callout",
      subtext: "提示框",
      badge: "!>",
      aliases: ["callout", "tishi", "提示", "提示框", "alert", "note", "tip", "warning"],
      group: "常用",
      icon: <Lightbulb size={13} />,
      onItemClick: () => {
        insertOrUpdateBlockForSlashMenu(editor, {
          type: "callout",
          props: { tone: "note", icon: "💡" },
        });
      },
    },
    {
      title: "/inline",
      subtext: "行内公式",
      badge: "$x$",
      aliases: ["inline", "inlinemath", "hangnei", "行内公式", "公式", "$"],
      group: "常用",
      icon: <Sigma size={13} />,
      onItemClick: () => {
        editor.insertInlineContent([
          { type: "inlineMath", props: { latex: "" } },
        ]);
      },
    },
    {
      title: "/math",
      subtext: "块级公式",
      badge: "$$",
      aliases: ["math", "latex", "katex", "gongshi", "公式", "块公式", "equation", "$$"],
      group: "常用",
      icon: <Sigma size={13} />,
      onItemClick: () => {
        insertOrUpdateBlockForSlashMenu(editor, {
          type: "math",
          props: { latex: "" },
        });
      },
    },
    {
      title: "/chat",
      subtext: "嵌入 OpenResearch 对话",
      badge: "ORX",
      aliases: ["chat", "orx", "openresearch", "duihua", "huihua", "对话", "会话", "嵌入对话"],
      group: "常用",
      icon: <MessagesSquare size={13} />,
      onItemClick: () => {
        insertOrUpdateBlockForSlashMenu(editor, {
          type: "chatEmbed",
          props: {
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
        });
      },
    },
    {
      title: "/paper",
      subtext: "折叠文献卡（中文 AI 注释 · 原文 · 笔记 · 追问）",
      badge: "alphaXiv",
      aliases: ["paper", "wenxian", "lunwen", "arxiv", "alphaxiv", "文献", "论文", "文献卡"],
      group: "常用",
      icon: <BookOpen size={13} />,
      onItemClick: () => {
        insertOrUpdateBlockForSlashMenu(editor, {
          type: "paperCard",
          props: {
            paperId: "",
            title: "",
            zhTitle: "",
            authors: "",
            url: "",
            pdfUrlCache: "",
            collapsed: false,
            activeTab: "ai",
            paperViewMode: "pdf",
            userNote: "",
            aiOverviewCache: "",
            aiOverviewSource: "",
            fullTextCache: "",
            chatSessionId: "",
            chatProjectId: "",
            widthPx: 0,
            heightPx: 420,
          },
        });
      },
    },
    {
      title: "/clip",
      subtext: "小红书 / 网页 / 传输助手折叠卡",
      badge: "收集",
      aliases: [
        "clip",
        "web",
        "xhs",
        "xiaohongshu",
        "wechat",
        "wx",
        "bookmark",
        "小红书",
        "网页",
        "公众号",
        "微信",
        "传输助手",
        "收藏",
      ],
      group: "常用",
      icon: <Bookmark size={13} />,
      onItemClick: () => {
        insertOrUpdateBlockForSlashMenu(editor, {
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
      },
    },
    {
      title: "/widget",
      subtext: "插入组件仓库块",
      badge: "MCP",
      aliases: ["widget", "zujian", "组件", "组件仓库", "mcp", "custom", "ai"],
      group: "常用",
      icon: <Blocks size={13} />,
      onItemClick: () => {
        insertOrUpdateBlockForSlashMenu(editor, {
          type: "widget",
          props: {
            componentId: "",
            propsJson: "{}",
            heightPx: 0,
          },
        });
      },
    },
    {
      title: "/code",
      subtext: "代码块",
      badge: "```",
      aliases: ["code", "codeblock", "daima", "代码", "代码块"],
      group: "常用",
      icon: <Code2 size={13} />,
      onItemClick: () => {
        insertOrUpdateBlockForSlashMenu(editor, {
          type: "codeBlock",
        });
      },
    },
    {
      title: "/todo",
      subtext: "待办清单",
      badge: "[]",
      aliases: ["todo", "check", "checklist", "daiban", "待办", "清单"],
      group: "常用",
      icon: <CheckSquare size={13} />,
      onItemClick: () => {
        insertOrUpdateBlockForSlashMenu(editor, {
          type: "checkListItem",
        });
      },
    },
    {
      title: "/th1",
      subtext: "折叠标题 1",
      badge: ">#",
      aliases: ["th1", "toggleh1", "折叠标题", "折叠标题1"],
      group: "标题",
      icon: <Heading1 size={13} />,
      onItemClick: () => {
        insertOrUpdateBlockForSlashMenu(editor, {
          type: "heading",
          props: { level: 1, isToggleable: true },
          children: [{ type: "paragraph", content: "" }],
        });
      },
    },
    {
      title: "/th2",
      subtext: "折叠标题 2",
      badge: ">##",
      aliases: ["th2", "toggleh2", "折叠标题", "折叠标题2"],
      group: "标题",
      icon: <Heading2 size={13} />,
      onItemClick: () => {
        insertOrUpdateBlockForSlashMenu(editor, {
          type: "heading",
          props: { level: 2, isToggleable: true },
          children: [{ type: "paragraph", content: "" }],
        });
      },
    },
    {
      title: "/th3",
      subtext: "折叠标题 3",
      badge: ">###",
      aliases: ["th3", "toggleh3", "折叠标题", "折叠标题3"],
      group: "标题",
      icon: <Heading3 size={13} />,
      onItemClick: () => {
        insertOrUpdateBlockForSlashMenu(editor, {
          type: "heading",
          props: { level: 3, isToggleable: true },
          children: [{ type: "paragraph", content: "" }],
        });
      },
    },
    {
      title: "/h1",
      subtext: "一级标题",
      badge: "#",
      aliases: ["h1", "heading1", "biaoti1", "标题", "一级标题"],
      group: "标题",
      icon: <Heading1 size={13} />,
      onItemClick: () => {
        insertOrUpdateBlockForSlashMenu(editor, {
          type: "heading",
          props: { level: 1 },
        });
      },
    },
    {
      title: "/h2",
      subtext: "二级标题",
      badge: "##",
      aliases: ["h2", "heading2", "biaoti2", "标题", "二级标题"],
      group: "标题",
      icon: <Heading2 size={13} />,
      onItemClick: () => {
        insertOrUpdateBlockForSlashMenu(editor, {
          type: "heading",
          props: { level: 2 },
        });
      },
    },
    {
      title: "/h3",
      subtext: "三级标题",
      badge: "###",
      aliases: ["h3", "heading3", "biaoti3", "标题", "三级标题"],
      group: "标题",
      icon: <Heading3 size={13} />,
      onItemClick: () => {
        insertOrUpdateBlockForSlashMenu(editor, {
          type: "heading",
          props: { level: 3 },
        });
      },
    },
    {
      title: "/ul",
      subtext: "无序列表",
      badge: "-",
      aliases: ["ul", "bullet", "list", "liebiao", "列表", "无序列表"],
      group: "结构",
      icon: <List size={13} />,
      onItemClick: () => {
        insertOrUpdateBlockForSlashMenu(editor, {
          type: "bulletListItem",
        });
      },
    },
    {
      title: "/ol",
      subtext: "有序列表",
      badge: "1.",
      aliases: ["ol", "number", "numbered", "youxu", "有序列表"],
      group: "结构",
      icon: <ListOrdered size={13} />,
      onItemClick: () => {
        insertOrUpdateBlockForSlashMenu(editor, {
          type: "numberedListItem",
        });
      },
    },
    {
      title: "/table",
      subtext: "表格",
      aliases: ["table", "biaoge", "表格"],
      group: "结构",
      icon: <Table2 size={13} />,
      onItemClick: () => {
        insertOrUpdateBlockForSlashMenu(editor, {
          type: "table",
          content: {
            type: "tableContent",
            rows: [
              { cells: ["", "", ""] },
              { cells: ["", "", ""] },
            ],
          },
        } as never);
      },
    },
    {
      title: "/quote",
      subtext: "引用块",
      badge: "\"",
      aliases: ["quote", "yinyong", "引用"],
      group: "结构",
      icon: <Quote size={13} />,
      onItemClick: () => {
        insertOrUpdateBlockForSlashMenu(editor, {
          type: "quote",
        });
      },
    },
    {
      title: "/divider",
      subtext: "分割线",
      badge: "---",
      aliases: ["divider", "hr", "line", "fengexian", "分割线"],
      group: "结构",
      icon: <Minus size={13} />,
      onItemClick: () => {
        insertOrUpdateBlockForSlashMenu(editor, {
          type: "divider",
        });
      },
    },
    {
      title: "/image",
      subtext: "图片",
      aliases: ["image", "img", "tupian", "图片"],
      group: "结构",
      icon: <ImageIcon size={13} />,
      onItemClick: () => {
        insertOrUpdateBlockForSlashMenu(editor, {
          type: "image",
        });
      },
    },
    {
      title: "/media",
      subtext: "素材 / 小红书 / 视频灵感卡",
      badge: "🎬",
      aliases: ["media", "video", "sucai", "shipin", "xhs", "xiaohongshu", "素材", "视频", "图片素材", "小红书", "灵感"],
      group: "结构",
      icon: <Film size={13} />,
      onItemClick: () => {
        insertOrUpdateBlockForSlashMenu(editor, {
          type: "mediaAsset",
          props: {
            kind: "image",
            src: "",
            name: "",
            caption: "",
            sourceLabel: "",
            widthPx: 0,
          },
        });
      },
    },
    {
      title: "/text",
      subtext: "普通段落",
      aliases: ["text", "paragraph", "p", "duanluo", "段落"],
      group: "结构",
      icon: <Type size={13} />,
      onItemClick: () => {
        insertOrUpdateBlockForSlashMenu(editor, {
          type: "paragraph",
        });
      },
    },
    {
      title: "/template",
      subtext: "实验记录模板",
      aliases: ["template", "moban", "模板", "实验", "experiment"],
      group: "模板",
      icon: <FlaskConical size={13} />,
      onItemClick: () => {
        const cursor = editor.getTextCursorPosition();
        const anchor = cursor?.block ?? editor.document[editor.document.length - 1];
        if (!anchor) return;
        editor.insertBlocks(createExperimentTemplateBlocks() as never, anchor, "after");
      },
    },
    ...widgetItems,
  ];
}
