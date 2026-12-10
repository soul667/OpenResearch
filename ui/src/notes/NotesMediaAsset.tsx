import { useCallback, useContext, useRef, useState } from "react";
import { createReactBlockSpec } from "@blocknote/react";
import {
  BookmarkPlus,
  Download,
  ExternalLink,
  Image as ImageIcon,
  IndentDecrease,
  IndentIncrease,
  Maximize2,
  MessageSquareText,
  PictureInPicture2,
  Play,
  Trash2,
  X,
} from "lucide-react";
import { downloadUrl } from "../download";
import { ImageModal } from "../components/ImageModal";
import { showAlert } from "../components/ui";
import { applyBlockHierarchyAction, getBlockHierarchyInfo } from "./blockHierarchyHelpers";
import { NotesHostContext } from "./NotesContext";
import {
  BlockFullscreenOverlay,
  BlockHoverPill,
  LatexFigureCaption,
  OpenBlockTabButton,
  ResizableEdgeHandles,
} from "./NotesUiPrimitives";
import {
  detectSocialPlatform,
  parseSocialShareInput,
  type NoteBlockLike,
} from "./notesStore";
import { centeredResizableWidthStyle, startSymmetricalResize } from "./resizeHelpers";

/**
 * Academic / Notion-aligned Media & Social Inspiration Block (`mediaAsset`):
 * - Supports `image`, `video`, AND `social` (`小红书` / `Bilibili` / `GitHub` / `YouTube` / `Web` inspiration cards!)
 * - Symmetrical centered width resize + Fullscreen + Picture-in-Picture Floating Window (`置为悬浮组件`)
 * - 1-click hierarchy Indent / Outdent + 1-click add to `bookmark-tabs` (`收进收藏夹标签组`)
 */
export const createMediaAssetBlock = createReactBlockSpec(
  {
    type: "mediaAsset",
    propSchema: {
      kind: {
        default: "image" as const,
        values: ["image", "video", "social"] as const,
      },
      src: { default: "" },
      linkUrl: { default: "" },
      platform: { default: "" },
      summary: { default: "" },
      name: { default: "" },
      caption: { default: "" },
      sourceLabel: { default: "" },
      widthPx: { default: 0 },
      favorite: { default: false },
      archived: { default: false },
      tags: { default: "" },
      folderPath: { default: "" },
    },
    content: "none",
  },
  {
    render: (props) => {
      const host = useContext(NotesHostContext);
      const kind = props.block.props.kind;
      const src = props.block.props.src.trim();
      const linkUrl = props.block.props.linkUrl.trim() || src;
      const platform = props.block.props.platform.trim();
      const summary = props.block.props.summary.trim();
      const name =
        props.block.props.name.trim() ||
        (kind === "video" ? "video.mp4" : kind === "social" ? "灵感收藏" : "image.png");
      const storedCaption = props.block.props.caption;
      const storedWidthPx = props.block.props.widthPx;
      const editable = props.editor.isEditable;

      const [editingCaption, setEditingCaption] = useState(false);
      const [urlDraft, setUrlDraft] = useState("");
      const [unfurling, setUnfurling] = useState(false);
      const [fullscreenOpen, setFullscreenOpen] = useState(false);
      const [embedPlaying, setEmbedPlaying] = useState(false);
      const [coverBroken, setCoverBroken] = useState(false);
      const [dragWidthPx, setDragWidthPx] = useState<number | null>(null);
      const mediaBoxRef = useRef<HTMLDivElement>(null);

      const hierarchyInfo = editable
        ? getBlockHierarchyInfo(
            props.editor.document as unknown as NoteBlockLike[],
            props.block.id,
          )
        : null;

      const handleStartWidthResize = useCallback(
        (side: "left" | "right", event: React.PointerEvent<HTMLDivElement>) => {
          if (!editable) return;
          startSymmetricalResize({
            event,
            boxEl: mediaBoxRef.current,
            axis: side,
            minWidth: 200,
            onWidthPreview: setDragWidthPx,
            onCommit: ({ widthPx, maxWidthPx }) => {
              setDragWidthPx(null);
              if (widthPx !== undefined) {
                props.editor.updateBlock(props.block, {
                  props: { widthPx: Math.abs(widthPx - maxWidthPx) < 10 ? 0 : widthPx },
                });
              }
            },
          });
        },
        [editable, props.block, props.editor],
      );

      const handleCommitInput = async (rawText: string) => {
        const cleaned = rawText.trim();
        if (!cleaned) return;
        const isDirectVideo = /\.(mp4|webm|mov|m4v)(?:[?#].*)?$/i.test(cleaned);
        const isDirectImage = /\.(png|jpe?g|webp|gif|svg)(?:[?#].*)?$/i.test(cleaned) || cleaned.startsWith("/api/") || cleaned.startsWith("/__notes/assets/");

        if (isDirectVideo || isDirectImage) {
          const fileName =
            cleaned.split(/[/?#]/).filter(Boolean).pop() ||
            (isDirectVideo ? "video.mp4" : "image.png");
          props.editor.updateBlock(props.block, {
            props: { kind: isDirectVideo ? "video" : "image", src: cleaned, name: fileName },
          });
          return;
        }

        const parsedSocial = parseSocialShareInput(cleaned);
        if (!parsedSocial) {
          showAlert("请粘贴有效图片/视频 URL 或小红书/B站/网页分享链接", "error");
          return;
        }

        setUnfurling(true);
        try {
          const r = await fetch(`/__notes/unfurl?url=${encodeURIComponent(parsedSocial.url)}`, {
            cache: "no-store",
          });
          const data = (await r.json()) as {
            ok?: boolean;
            resolvedUrl?: string;
            title?: string;
            description?: string;
            coverImage?: string;
          };
          const finalUrl = data.resolvedUrl || parsedSocial.url;
          const meta = detectSocialPlatform(finalUrl);
          const finalTitle =
            parsedSocial.extractedTitle ||
            data.title?.trim() ||
            `${meta.platformLabel} 灵感收藏`;
          const finalSummary = parsedSocial.summary || data.description?.trim() || "";
          props.editor.updateBlock(props.block, {
            props: {
              kind: "social",
              src: data.coverImage?.trim() || finalUrl,
              linkUrl: finalUrl,
              platform: meta.platformLabel,
              summary: finalSummary.slice(0, 220),
              name: finalTitle,
              caption: finalTitle,
            },
          });
        } catch {
          props.editor.updateBlock(props.block, {
            props: {
              kind: "social",
              src: parsedSocial.url,
              linkUrl: parsedSocial.url,
              platform: parsedSocial.platformLabel,
              summary: parsedSocial.summary,
              name: parsedSocial.extractedTitle || `${parsedSocial.platformLabel} 灵感收藏`,
              caption: parsedSocial.extractedTitle || `${parsedSocial.platformLabel} 灵感收藏`,
            },
          });
        } finally {
          setUnfurling(false);
        }
      };

      const handleAddToBookmarkWidget = () => {
        const doc = props.editor.document as unknown as NoteBlockLike[];
        const targetUrl = linkUrl || src;
        const title = storedCaption || name;
        const meta = detectSocialPlatform(targetUrl);
        const newItem = {
          id: `bm_${Date.now().toString(36)}`,
          groupId:
            meta.platform === "xiaohongshu"
              ? "xhs"
              : meta.platform === "bilibili" || meta.platform === "youtube"
                ? "video"
                : meta.platform === "github"
                  ? "code"
                  : "papers",
          platform: platform || meta.platformLabel,
          icon: meta.badgeIcon,
          title,
          url: targetUrl,
          note: summary,
          pinned: false,
        };

        const existingWidget = doc.find(
          (b) => b.type === "widget" && b.props?.componentId === "bookmark-tabs",
        );
        if (existingWidget && existingWidget.id) {
          let curProps: Record<string, unknown> = {};
          try {
            curProps = JSON.parse(String(existingWidget.props?.propsJson || "{}"));
          } catch {
            curProps = {};
          }
          const curItems = Array.isArray(curProps.items) ? curProps.items : [];
          props.editor.updateBlock(existingWidget.id as never, {
            props: {
              propsJson: JSON.stringify({ ...curProps, items: [newItem, ...curItems] }),
            },
          } as never);
          showAlert("已归入当前页「浏览器收藏夹 · 标签组」", "success");
        } else {
          props.editor.insertBlocks(
            [
              {
                type: "widget",
                props: {
                  componentId: "bookmark-tabs",
                  propsJson: JSON.stringify({
                    activeGroup: newItem.groupId,
                    groups: [
                      { id: "xhs", name: "小红书灵感", icon: "📕", color: "#ff2442" },
                      { id: "papers", name: "论文 & 主页", icon: "📄", color: "#2563eb" },
                      { id: "code", name: "代码 & 文档", icon: "💻", color: "#10b981" },
                      { id: "video", name: "演示视频", icon: "🎬", color: "#8b5cf6" },
                    ],
                    items: [newItem],
                  }),
                  collapsed: false,
                },
              } as never,
            ],
            props.block,
            "after",
          );
          showAlert("已新建并归入「浏览器收藏夹 · 标签组」", "success");
        }
      };

      const activeWidthPx = dragWidthPx ?? storedWidthPx;
      const isFloating = Boolean(host.floatingItemIds?.has(`media:${props.block.id}`));

      if (!src && !linkUrl) {
        return (
          <div
            tabIndex={-1}
            contentEditable={false}
            className="orx-media-asset my-2 w-full rounded-md border border-dashed border-border bg-surface/35 p-2.5 text-xs"
            onKeyDown={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-1.5">
              <ImageIcon size={13} className="shrink-0 text-muted" />
              <input
                autoFocus
                disabled={unfurling}
                value={urlDraft}
                onChange={(e) => setUrlDraft(e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter" && urlDraft.trim()) {
                    e.preventDefault();
                    void handleCommitInput(urlDraft);
                  }
                }}
                placeholder="粘贴图片/视频 URL，或直接粘贴小红书口令 / B站 / 网页链接回车…"
                className="h-7 min-w-40 flex-1 rounded border border-border-variant bg-background px-2 text-xs text-text outline-none focus:border-border"
              />
              <OpenBlockTabButton blockId={props.block.id} />
              {editable && (
                <button
                  type="button"
                  aria-label="取消"
                  onClick={() => props.editor.removeBlocks([props.block])}
                  className="flex h-7 w-7 cursor-pointer items-center justify-center rounded text-muted hover:bg-surface hover:text-text"
                >
                  <X size={13} />
                </button>
              )}
            </div>
          </div>
        );
      }

      if (kind === "social") {
        const socialMeta = detectSocialPlatform(linkUrl);
        const hasCoverImage =
          Boolean(src) &&
          src !== linkUrl &&
          !coverBroken &&
          /^https?:\/\//i.test(src);
        const isXhs = socialMeta.platform === "xiaohongshu" || platform === "小红书";

        return (
          <div
            tabIndex={-1}
            draggable={false}
            onDragStart={(e) => e.preventDefault()}
            contentEditable={false}
            data-media-asset-kind="social"
            className="orx-media-asset my-2 w-full min-w-0 outline-none"
          >
            <div
              ref={mediaBoxRef}
              style={centeredResizableWidthStyle(activeWidthPx)}
              className={`group/media relative rounded-xl border border-border bg-surface/45 p-3 transition-colors hover:border-border-strong ${
                activeWidthPx > 0 ? "" : "w-full"
              }`}
            >
              {embedPlaying && socialMeta.embedVideoUrl ? (
                <div className="mb-2.5 overflow-hidden rounded-lg border border-border-variant bg-black">
                  <iframe
                    src={socialMeta.embedVideoUrl}
                    title={storedCaption || name}
                    allowFullScreen
                    className="h-[320px] w-full border-0"
                  />
                </div>
              ) : null}

              <div className="flex items-start gap-3">
                {hasCoverImage ? (
                  <a
                    href={linkUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    referrerPolicy="no-referrer"
                    className="relative h-20 w-24 shrink-0 overflow-hidden rounded-lg border border-border-variant bg-background"
                  >
                    <img
                      src={src}
                      alt={storedCaption || name}
                      referrerPolicy="no-referrer"
                      onError={() => setCoverBroken(true)}
                      className="h-full w-full object-cover"
                    />
                  </a>
                ) : (
                  <a
                    href={linkUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ textDecoration: "none" }}
                    className={`flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-lg border text-lg ${
                      isXhs
                        ? "border-border bg-background text-text"
                        : "border-border-variant bg-background text-subtext"
                    }`}
                  >
                    <span>{socialMeta.badgeIcon}</span>
                    <span className="mt-0.5 text-[9px] font-semibold tracking-tight text-muted">
                      {platform || socialMeta.platformLabel}
                    </span>
                  </a>
                )}

                <div className="min-w-0 flex-1">
                  <div className="mb-1 flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 rounded-full border border-border-variant bg-background px-2 py-0.5 text-[10.5px] font-medium text-subtext">
                      <span>{socialMeta.badgeIcon}</span>
                      <span>{platform || socialMeta.platformLabel}</span>
                    </span>
                    {socialMeta.embedVideoUrl && (
                      <button
                        type="button"
                        onClick={() => setEmbedPlaying((v) => !v)}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-border-variant bg-background px-2 py-0.5 text-[10.5px] text-text hover:bg-panel"
                      >
                        <Play size={9.5} />
                        <span>{embedPlaying ? "收起播放器" : "内嵌播放"}</span>
                      </button>
                    )}
                  </div>

                  <a
                    href={linkUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: "var(--text)", textDecoration: "none" }}
                    className="line-clamp-2 block text-[13.5px] font-semibold leading-snug hover:underline"
                  >
                    {storedCaption || name}
                  </a>

                  {summary && (
                    <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-subtext">
                      {summary}
                    </p>
                  )}

                  <div className="mt-1.5 truncate font-mono text-[10.5px] text-muted">
                    {linkUrl}
                  </div>
                </div>
              </div>

              {/* Hover Action Pill */}
              <BlockHoverPill className="orx-media-hover-bar">
                {editable && hierarchyInfo?.canOutdent && (
                  <button
                    type="button"
                    onClick={() => applyBlockHierarchyAction(props.editor, props.block.id, "outdent")}
                    title="提升层级 (Shift+Tab)"
                    aria-label="提升层级"
                    className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-white/90 hover:bg-white/15 hover:text-white"
                  >
                    <IndentDecrease size={12} />
                  </button>
                )}
                {editable && hierarchyInfo?.canIndent && (
                  <button
                    type="button"
                    onClick={() => applyBlockHierarchyAction(props.editor, props.block.id, "indent")}
                    title="缩进子级 (Tab)"
                    aria-label="缩进子级"
                    className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-white/90 hover:bg-white/15 hover:text-white"
                  >
                    <IndentIncrease size={12} />
                  </button>
                )}
                {editable && (
                  <button
                    type="button"
                    onClick={handleAddToBookmarkWidget}
                    title="一键收入「浏览器收藏夹 · 标签组」组件"
                    aria-label="收入收藏夹标签组"
                    className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-white/90 hover:bg-white/15 hover:text-white"
                  >
                    <BookmarkPlus size={12} />
                  </button>
                )}
                {host.onPinFloatingItem && (
                  <button
                    type="button"
                    onClick={() =>
                      host.onPinFloatingItem?.({
                        id: `media:${props.block.id}`,
                        kind: "media",
                        title: storedCaption || name,
                        mediaKind: "social",
                        src,
                        linkUrl,
                        platform: platform || socialMeta.platformLabel,
                        summary,
                        sourceNoteId: host.currentNoteId ?? undefined,
                        sourceBlockId: props.block.id,
                      })
                    }
                    title={isFloating ? "已在悬浮窗打开" : "置为悬浮组件"}
                    aria-label="置为悬浮组件"
                    className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-white/90 hover:bg-white/15 hover:text-white"
                  >
                    <PictureInPicture2 size={12} />
                  </button>
                )}
                <a
                  href={linkUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="打开原帖链接"
                  aria-label="打开原帖链接"
                  style={{ color: "rgba(255,255,255,0.92)", textDecoration: "none" }}
                  className="flex h-6 w-6 items-center justify-center rounded hover:bg-white/15"
                >
                  <ExternalLink size={12} />
                </a>
                {editable && (
                  <button
                    type="button"
                    onClick={() => props.editor.removeBlocks([props.block])}
                    title="移除卡片"
                    aria-label="移除素材"
                    className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-white/85 hover:bg-white/20 hover:text-white"
                  >
                    <Trash2 size={12} />
                  </button>
                )}
                <OpenBlockTabButton blockId={props.block.id} className="text-white/90 hover:bg-white/15 hover:text-white" />
              </BlockHoverPill>

              {editable && (
                <ResizableEdgeHandles
                  variant="media"
                  enableHeight={false}
                  dragWidthPx={dragWidthPx}
                  sizeLabel={dragWidthPx !== null ? `${dragWidthPx}px` : undefined}
                  hoverVisibilityClass="opacity-0 group-hover/media:opacity-100"
                  leftAriaLabel="左侧拖拽调节素材宽度"
                  rightAriaLabel="拖拽调节素材宽度"
                  onResizeStart={(axis, e) => {
                    if (axis === "left" || axis === "right") handleStartWidthResize(axis, e);
                  }}
                  onResetSize={() => props.editor.updateBlock(props.block, { props: { widthPx: 0 } })}
                />
              )}
            </div>
          </div>
        );
      }

      return (
        <figure
          tabIndex={-1}
          draggable={false}
          onDragStart={(e) => e.preventDefault()}
          contentEditable={false}
          data-media-asset-kind={kind}
          className="orx-media-asset orx-latex-fig mx-0 my-3 w-full min-w-0 outline-none"
        >
          <div
            ref={mediaBoxRef}
            style={centeredResizableWidthStyle(activeWidthPx)}
            className={`group/media relative ${activeWidthPx > 0 ? "" : "w-full"}`}
          >
            <div className="relative rounded-sm">
              {kind === "video" ? (
                <video
                  src={src}
                  controls
                  playsInline
                  preload="metadata"
                  aria-label={storedCaption || name}
                  className="block max-h-[540px] w-full rounded-sm bg-black/90 object-contain"
                />
              ) : (
                <img
                  src={src}
                  alt={storedCaption || name}
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  onClick={() => setFullscreenOpen(true)}
                  className="block max-h-[540px] w-full cursor-zoom-in rounded-sm object-contain"
                />
              )}

              {/* Icon-Only Restrained Floating Action Pill */}
              <BlockHoverPill className="orx-media-hover-bar">
                {editable && hierarchyInfo?.canOutdent && (
                  <button
                    type="button"
                    onClick={() => applyBlockHierarchyAction(props.editor, props.block.id, "outdent")}
                    title="提升层级 (Shift+Tab)"
                    aria-label="提升层级"
                    className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-white/90 hover:bg-white/15 hover:text-white"
                  >
                    <IndentDecrease size={12} />
                  </button>
                )}
                {editable && hierarchyInfo?.canIndent && (
                  <button
                    type="button"
                    onClick={() => applyBlockHierarchyAction(props.editor, props.block.id, "indent")}
                    title="缩进子级 (Tab)"
                    aria-label="缩进子级"
                    className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-white/90 hover:bg-white/15 hover:text-white"
                  >
                    <IndentIncrease size={12} />
                  </button>
                )}
                {editable && (
                  <button
                    type="button"
                    onClick={() => setEditingCaption(true)}
                    title={storedCaption ? "编辑图注" : "添加图注"}
                    aria-label="编辑素材说明"
                    className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-white/90 hover:bg-white/15 hover:text-white"
                  >
                    <MessageSquareText size={12} />
                  </button>
                )}
                {host.onPinFloatingItem && (
                  <button
                    type="button"
                    onClick={() =>
                      host.onPinFloatingItem?.({
                        id: `media:${props.block.id}`,
                        kind: "media",
                        title: storedCaption || name,
                        mediaKind: kind,
                        src,
                        sourceNoteId: host.currentNoteId ?? undefined,
                        sourceBlockId: props.block.id,
                      })
                    }
                    title={isFloating ? "已在悬浮窗打开" : "置为悬浮组件"}
                    aria-label="置为悬浮组件"
                    className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-white/90 hover:bg-white/15 hover:text-white"
                  >
                    <PictureInPicture2 size={12} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setFullscreenOpen(true)}
                  title="全屏预览"
                  aria-label="全屏预览素材"
                  className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-white/90 hover:bg-white/15 hover:text-white"
                >
                  <Maximize2 size={12} />
                </button>
                <button
                  type="button"
                  onClick={() => downloadUrl(name, src)}
                  title={`下载 ${name}`}
                  aria-label="下载素材"
                  className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-white/90 hover:bg-white/15 hover:text-white"
                >
                  <Download size={12} />
                </button>
                <a
                  href={src}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="新窗口打开"
                  aria-label="新窗口打开素材"
                  style={{ color: "rgba(255,255,255,0.9)", textDecoration: "none" }}
                  className="flex h-6 w-6 items-center justify-center rounded hover:bg-white/15"
                >
                  <ExternalLink size={12} />
                </a>
                {editable && (
                  <button
                    type="button"
                    onClick={() => props.editor.removeBlocks([props.block])}
                    title="移除"
                    aria-label="移除素材"
                    className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-white/85 hover:bg-white/20 hover:text-white"
                  >
                    <Trash2 size={12} />
                  </button>
                )}
                <OpenBlockTabButton blockId={props.block.id} className="text-white/90 hover:bg-white/15 hover:text-white" />
              </BlockHoverPill>

              {editable && (
                <ResizableEdgeHandles
                  variant="media"
                  enableHeight={false}
                  dragWidthPx={dragWidthPx}
                  sizeLabel={dragWidthPx !== null ? `${dragWidthPx}px` : undefined}
                  hoverVisibilityClass="opacity-0 group-hover/media:opacity-100"
                  leftAriaLabel="左侧拖拽调节素材宽度"
                  rightAriaLabel="拖拽调节素材宽度"
                  onResizeStart={(axis, e) => {
                    if (axis === "left" || axis === "right") handleStartWidthResize(axis, e);
                  }}
                  onResetSize={() => props.editor.updateBlock(props.block, { props: { widthPx: 0 } })}
                />
              )}
            </div>

            <LatexFigureCaption
              value={storedCaption}
              editable={editable}
              editing={editingCaption}
              onEditingChange={setEditingCaption}
              onCommit={(cleaned) => props.editor.updateBlock(props.block, { props: { caption: cleaned } })}
            />
          </div>

          {fullscreenOpen && kind === "image" && (
            <ImageModal
              src={src}
              alt={storedCaption || name}
              name={name}
              onClose={() => setFullscreenOpen(false)}
            />
          )}

          {fullscreenOpen && kind === "video" && (
            <BlockFullscreenOverlay
              ariaLabel="视频全屏预览"
              darkBackdrop
              onClose={() => setFullscreenOpen(false)}
            >
              <video
                src={src}
                controls
                autoPlay
                playsInline
                onClick={(e) => e.stopPropagation()}
                className="max-h-[90vh] max-w-[92vw] rounded-md bg-black shadow-2xl"
              />
            </BlockFullscreenOverlay>
          )}
        </figure>
      );
    },
    toExternalHTML: (props) => {
      const label = props.block.props.caption || props.block.props.name || "Figure";
      const src = props.block.props.linkUrl || props.block.props.src;
      if (props.block.props.kind === "video" || props.block.props.kind === "social") {
        return (
          <p data-media-asset={props.block.props.kind}>
            <a href={src}>{label}</a>
          </p>
        );
      }
      return (
        <figure data-media-asset="image">
          <img src={props.block.props.src} alt={label} />
          {props.block.props.caption && <figcaption>{props.block.props.caption}</figcaption>}
        </figure>
      );
    },
  },
);
