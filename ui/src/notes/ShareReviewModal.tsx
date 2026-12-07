import { useRef, useState } from "react";
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileCode2,
  FileJson,
  FileText,
  Globe,
  MessageSquarePlus,
  Share2,
  Trash2,
  Upload,
} from "lucide-react";
import { copyToClipboard } from "../clipboard";
import { showAlert } from "../components/ui";
import { CapsuleIconButton, NotesModal, NotesSegmentedTabs } from "./NotesUiPrimitives";
import {
  buildNoteShareBundle,
  exportNoteToLatex,
  parseNoteShareBundle,
  type KnowledgeNote,
  type NoteReviewComment,
} from "./notesStore";
import { saveNoteComponent, useNoteComponents } from "./widgetStore";
import { isValidComponentId, type NoteComponentManifest } from "./widgetTypes";

function triggerDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function buildStandaloneAcademicHtml(note: KnowledgeNote, markdownBody: string): string {
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const commentsHtml = (note.comments ?? [])
    .map(
      (c) =>
        `<div class="cmt"><strong>${esc(c.author)}</strong> · <span>${new Date(c.createdAt).toLocaleString()}</span>${c.blockPreview ? ` · <em>${esc(c.blockPreview)}</em>` : ""}<p>${esc(c.text)}</p></div>`,
    )
    .join("");
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${esc(note.title || "Research Note")}</title>
<style>
  body { max-width: 760px; margin: 48px auto; padding: 0 24px; background: #fff; color: #161615; font-family: "Latin Modern Roman", "STIX Two Text", Georgia, "Noto Serif SC", serif; line-height: 1.75; }
  h1 { font-size: 28px; margin-bottom: 6px; letter-spacing: -0.01em; }
  .meta { font-size: 12px; color: #737373; border-bottom: 1px solid #e5e5e5; padding-bottom: 14px; margin-bottom: 28px; }
  pre { background: #f6f6f4; border: 1px solid #e5e5e5; border-radius: 6px; padding: 14px; overflow-x: auto; font-size: 13px; white-space: pre-wrap; }
  .cmts { margin-top: 40px; border-top: 1px solid #e5e5e5; padding-top: 20px; }
  .cmt { border-left: 2px solid #161615; padding-left: 12px; margin-bottom: 12px; font-size: 13px; }
  .cmt p { margin: 4px 0 0; }
</style>
</head>
<body>
  <h1>${esc(note.title || "Untitled Research Note")}</h1>
  <div class="meta">OpenResearch Living Paper · ${new Date(note.updatedAt).toISOString().slice(0, 10)}${(note.tags ?? []).length ? ` · #${(note.tags ?? []).join(" #")}` : ""}</div>
  <pre>${esc(markdownBody)}</pre>
  ${commentsHtml ? `<section class="cmts"><h3>审阅批注 (${(note.comments ?? []).length})</h3>${commentsHtml}</section>` : ""}
</body>
</html>`;
}

/**
 * Restrained Academic Collaboration, Peer-Review & Import/Export Modal:
 * - `.orxnote.json` full bundle export/import (includes custom MCP widgets + review comments!)
 * - `.tex` LaTeX manuscript export + `.html` single-file white-paper reader + `.md` Markdown
 * - Built-in peer-review comments (`note.comments`)
 * - Explicit Server Collaboration Roadmap (`TODO: OpenResearch Server`)
 */
export function ShareReviewModal({
  note,
  onClose,
  onExportMarkdownText,
  onPatchComments,
  onImportNote,
  onJumpToBlock,
}: {
  note: KnowledgeNote;
  onClose: () => void;
  onExportMarkdownText: () => Promise<string>;
  onPatchComments: (comments: NoteReviewComment[]) => void;
  onImportNote: (imported: KnowledgeNote) => void;
  onJumpToBlock?: (blockId: string) => void;
}) {
  const { components } = useNoteComponents();
  const [tab, setTab] = useState<"share" | "review">("share");
  const [reviewer, setReviewer] = useState("审阅者");
  const [commentText, setCommentText] = useState("");
  const [copiedTex, setCopiedTex] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const safeBaseName = (note.title.trim() || "research-note").replace(/[\\/:*?"<>|]/g, "_");
  const comments = note.comments ?? [];

  const handleExportBundle = () => {
    const bundle = buildNoteShareBundle(
      note,
      components as unknown as ReadonlyArray<{ manifest: { id: string } & Record<string, unknown>; code: string }>,
    );
    triggerDownload(
      `${safeBaseName}.orxnote.json`,
      JSON.stringify(bundle, null, 2),
      "application/json;charset=utf-8",
    );
    showAlert(`已导出协作包（含 ${bundle.components.length} 个内嵌组件与 ${comments.length} 条批注）`, "success");
  };

  const handleImportFile = async (file: File) => {
    try {
      const raw = await file.text();
      if (file.name.endsWith(".md") || file.name.endsWith(".markdown")) {
        showAlert("Markdown 文件请使用页面菜单中的「导入 Markdown」", "info");
        return;
      }
      const bundle = parseNoteShareBundle(raw);
      let installedCount = 0;
      for (const comp of bundle.components) {
        const id = String(comp.manifest?.id ?? "").trim();
        if (isValidComponentId(id)) {
          await saveNoteComponent({
            manifest: { ...(comp.manifest as unknown as NoteComponentManifest), id },
            code: comp.code,
          });
          installedCount += 1;
        }
      }
      onImportNote(bundle.note);
      onClose();
      showAlert(
        installedCount > 0
          ? `已导入笔记「${bundle.note.title || "未命名"}」并同步 ${installedCount} 个自定义组件`
          : `已导入笔记「${bundle.note.title || "未命名"}」`,
        "success",
      );
    } catch (err) {
      showAlert(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleExportLatex = () => {
    const tex = exportNoteToLatex(note);
    triggerDownload(`${safeBaseName}.tex`, tex, "application/x-tex;charset=utf-8");
    showAlert(`已导出 LaTeX 手稿 ${safeBaseName}.tex`, "success");
  };

  const handleCopyLatex = async () => {
    await copyToClipboard(exportNoteToLatex(note));
    setCopiedTex(true);
    window.setTimeout(() => setCopiedTex(false), 1400);
  };

  const handleExportHtml = async () => {
    const md = await onExportMarkdownText();
    const html = buildStandaloneAcademicHtml(note, md);
    triggerDownload(`${safeBaseName}.html`, html, "text/html;charset=utf-8");
    showAlert(`已导出单文件白纸审阅网页 ${safeBaseName}.html`, "success");
  };

  const handleExportMd = async () => {
    const md = await onExportMarkdownText();
    triggerDownload(`${safeBaseName}.md`, md, "text/markdown;charset=utf-8");
    showAlert(`已导出 ${safeBaseName}.md`, "success");
  };

  const handleAddComment = () => {
    const text = commentText.trim();
    if (!text) return;
    const next: NoteReviewComment = {
      id: `cmt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      author: reviewer.trim() || "审阅者",
      text,
      createdAt: Date.now(),
      resolved: false,
    };
    onPatchComments([...comments, next]);
    setCommentText("");
  };

  return (
    <NotesModal
      ariaLabel="分享、审阅与导入导出"
      icon={<Share2 size={14} className="text-subtext" />}
      title="协作 · 审阅 · 导出"
      onClose={onClose}
      headerCenter={
        <NotesSegmentedTabs
          value={tab}
          onChange={setTab}
          items={[
            { id: "share", label: "分享 / 导入" },
            { id: "review", label: `审阅批注 (${comments.length})` },
          ]}
        />
      }
    >
      <div className="text-xs">
        {tab === "share" ? (
            <div className="flex flex-col gap-3">
              {/* Primary Local-First Peer Sharing */}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={handleExportBundle}
                  className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border-variant bg-surface/40 p-3 text-start transition-colors hover:border-border hover:bg-surface"
                >
                  <FileJson size={16} className="mt-0.5 shrink-0 text-text" />
                  <div>
                    <div className="font-semibold text-text">导出 .orxnote.json 协作包</div>
                    <div className="mt-0.5 text-[11px] leading-relaxed text-subtext">
                      完整打包正文、公式、审阅批注及内嵌 MCP 组件源码，发给协作者一键还原
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-dashed border-border bg-background p-3 text-start transition-colors hover:bg-surface"
                >
                  <Upload size={16} className="mt-0.5 shrink-0 text-text" />
                  <div>
                    <div className="font-semibold text-text">导入他人 .orxnote.json</div>
                    <div className="mt-0.5 text-[11px] leading-relaxed text-subtext">
                      导入协作者分享的笔记包（自动安装缺失组件并保留全部审阅批注）
                    </div>
                  </div>
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,.orxnote.json"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleImportFile(f);
                    e.currentTarget.value = "";
                  }}
                />
              </div>

              {/* Academic Format Exports: LaTeX (.tex), Standalone HTML, Markdown */}
              <div className="rounded-lg border border-border-variant bg-surface/25 p-3">
                <div className="mb-2 text-[11px] font-medium text-subtext">学术出版与免安装审阅导出</div>
                <div className="grid grid-cols-3 gap-2">
                  <div className="flex flex-col gap-1 rounded-md border border-border-variant bg-background p-2">
                    <div className="flex items-center justify-between font-medium text-text">
                      <span className="flex items-center gap-1">
                        <FileCode2 size={13} /> LaTeX (.tex)
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopyLatex()}
                        title="复制 LaTeX 源码"
                        className="cursor-pointer rounded p-0.5 text-muted hover:text-text"
                      >
                        {copiedTex ? <Check size={11} /> : <Copy size={11} />}
                      </button>
                    </div>
                    <span className="text-[10px] text-muted">Overleaf / arXiv 手稿</span>
                    <button
                      type="button"
                      onClick={handleExportLatex}
                      className="mt-1 inline-flex h-6 cursor-pointer items-center justify-center gap-1 rounded bg-surface text-[11px] text-text hover:bg-panel"
                    >
                      <Download size={11} /> 下载 .tex
                    </button>
                  </div>

                  <div className="flex flex-col gap-1 rounded-md border border-border-variant bg-background p-2">
                    <div className="flex items-center gap-1 font-medium text-text">
                      <Globe size={13} /> 单页审阅 (.html)
                    </div>
                    <span className="text-[10px] text-muted">纯白论文排版免装即看</span>
                    <button
                      type="button"
                      onClick={() => void handleExportHtml()}
                      className="mt-1 inline-flex h-6 cursor-pointer items-center justify-center gap-1 rounded bg-surface text-[11px] text-text hover:bg-panel"
                    >
                      <Download size={11} /> 下载 .html
                    </button>
                  </div>

                  <div className="flex flex-col gap-1 rounded-md border border-border-variant bg-background p-2">
                    <div className="flex items-center gap-1 font-medium text-text">
                      <FileText size={13} /> Markdown (.md)
                    </div>
                    <span className="text-[10px] text-muted">Git 仓库 PR 协同审阅</span>
                    <button
                      type="button"
                      onClick={() => void handleExportMd()}
                      className="mt-1 inline-flex h-6 cursor-pointer items-center justify-center gap-1 rounded bg-surface text-[11px] text-text hover:bg-panel"
                    >
                      <Download size={11} /> 下载 .md
                    </button>
                  </div>
                </div>
              </div>

              {/* Explicit Server Collaboration Roadmap TODO */}
              <div className="rounded-lg border border-border-variant/80 bg-surface/35 px-3 py-2.5 text-[11px] leading-relaxed text-subtext">
                <div className="font-semibold text-text">TODO · OpenResearch Server 在线协作路线</div>
                <p className="mt-0.5">
                  复用主工程 <code className="font-mono text-text">ShareProject</code> 服务端鉴权体系，后续在 OpenResearch Server 增加 <code className="font-mono text-text">/s/note/:id</code> 在线只读/批注分享链接与多人 CRDT 实时同步；当前可通过 <code className="font-mono text-text">.orxnote.json</code> 协作包或 Git <code className="font-mono text-text">.tex/.md</code> 无缝流转审阅。
                </p>
              </div>
            </div>
          ) : (
            /* Peer Review Comments Tab */
            <div className="flex flex-col gap-3">
              <div className="flex gap-1.5">
                <input
                  value={reviewer}
                  onChange={(e) => setReviewer(e.target.value)}
                  placeholder="署名"
                  className="h-7.5 w-24 shrink-0 rounded-md border border-border-variant bg-surface/40 px-2 text-xs text-text outline-none focus:border-border"
                />
                <input
                  autoFocus
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      handleAddComment();
                    }
                  }}
                  placeholder="添加审阅意见或实验批注（随 .orxnote.json 协作包同步）…"
                  className="h-7.5 min-w-0 flex-1 rounded-md border border-border-variant bg-background px-2.5 text-xs text-text outline-none focus:border-border"
                />
                <button
                  type="button"
                  onClick={handleAddComment}
                  title="添加批注"
                  className="inline-flex h-7.5 shrink-0 cursor-pointer items-center gap-1 rounded-md bg-text px-2.5 text-xs font-medium text-background hover:opacity-90"
                >
                  <MessageSquarePlus size={13} />
                </button>
              </div>

              {comments.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border py-8 text-center text-muted">
                  暂无审阅批注。添加后导出 <code className="font-mono">.orxnote.json</code> 即可发给协作者继续回复或标记解决。
                </div>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {comments.map((c) => (
                    <div
                      key={c.id}
                      className={`flex items-start justify-between gap-2 rounded-lg border px-3 py-2 ${
                        c.resolved
                          ? "border-border-variant/60 bg-surface/20 opacity-60"
                          : "border-border-variant bg-surface/45"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
                          <span className="font-semibold text-text">{c.author}</span>
                          <span>{new Date(c.createdAt).toLocaleString()}</span>
                          {c.resolved && <span>· 已解决</span>}
                        </div>
                        {c.blockId && (
                          <button
                            type="button"
                            onClick={() => onJumpToBlock?.(c.blockId!)}
                            className="mt-1 inline-flex max-w-full cursor-pointer items-center gap-1 rounded border border-border-variant/80 bg-background/70 px-1.5 py-0.5 text-[10.5px] text-subtext transition-colors hover:border-border hover:text-text"
                            title="点击定位到对应区块"
                          >
                            <span className="shrink-0 text-muted">↳</span>
                            <span className="truncate">{c.blockPreview || "定位区块"}</span>
                          </button>
                        )}
                        <div className="mt-1 whitespace-pre-wrap text-xs text-text">{c.text}</div>
                      </div>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <CapsuleIconButton
                          title={c.resolved ? "重新打开" : "标记已解决"}
                          onClick={() =>
                            onPatchComments(
                              comments.map((x) => (x.id === c.id ? { ...x, resolved: !x.resolved } : x)),
                            )
                          }
                        >
                          <CheckCircle2 size={13} />
                        </CapsuleIconButton>
                        <CapsuleIconButton
                          title="删除批注"
                          onClick={() => onPatchComments(comments.filter((x) => x.id !== c.id))}
                        >
                          <Trash2 size={12} />
                        </CapsuleIconButton>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
      </div>
    </NotesModal>
  );
}
