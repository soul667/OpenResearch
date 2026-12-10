import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
} from "react";
import {
  Archive,
  ArchiveRestore,
  Check,
  ChevronDown,
  ChevronRight,
  Columns3,
  Copy,
  ExternalLink,
  FileText,
  Film,
  Folder,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  Maximize2,
  Minimize2,
  PictureInPicture2,
  Play,
  Plus,
  RotateCcw,
  Search,
  Server,
  Star,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { copyToClipboard } from "../clipboard";
import { m } from "../paraglide/messages.js";
import { useMediaSemanticSearch } from "./useMediaSemanticSearch";
import { showAlert } from "../components/ui";
import { ToggleTriangle } from "./FolioCapsule";
import { NotesHostContext } from "./NotesContext";
import { CapsuleIconButton } from "./NotesUiPrimitives";
import {
  appendMediaAssetBlockToTree,
  buildCategorySubtree,
  buildMediaCategories,
  extractMediaGalleryItems,
  matchesSearchQuery,
  patchMediaAssetBlockInTree,
  removeMediaAssetBlockInTree,
  selectCategoryItems,
  serializeMediaTags,
  type MediaCategoryEntry,
  type MediaFolderNode,
  type MediaGalleryItem,
  type MediaGalleryLayout,
} from "./mediaGalleryModel";
import {
  detectSocialPlatform,
  parseSocialShareInput,
  uploadNoteMediaFile,
  type NoteBlockLike,
} from "./notesStore";

export interface MediaGalleryViewProps {
  noteId: string;
  revision: number;
  blocks: readonly NoteBlockLike[];
  editable: boolean;
  onReplaceBlocks: (nextBlocks: NoteBlockLike[]) => void;
  onSwitchToDocument: () => void;
  onPinBookmarkTabs?: () => void;
}

function isProbablyImageUrl(url: string): boolean {
  if (!url) return false;
  if (url.startsWith("data:image/") || url.startsWith("/__notes/assets/") || url.startsWith("/api/")) {
    return !/\.(mp4|webm|mov|m4v)(?:[?#].*)?$/i.test(url);
  }
  return /\.(png|jpe?g|webp|gif|svg|avif)(?:[?#].*)?$/i.test(url);
}

function isLocalOrPrivateHost(domain: string): boolean {
  if (!domain) return false;
  return (
    domain === "localhost" ||
    domain === "127.0.0.1" ||
    domain === "0.0.0.0" ||
    domain.startsWith("10.") ||
    domain.startsWith("192.168.") ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(domain)
  );
}

function openExternalUrl(url: string) {
  if (!url) return;
  window.open(url, "_blank", "noopener,noreferrer");
}

function DomainMonogram({ host, size }: { host: string; size: number }) {
  const ch = (host.replace(/^www\./, "")[0] || "W").toUpperCase();
  let hash = 0;
  for (let i = 0; i < host.length; i += 1) hash = (hash * 31 + host.charCodeAt(i)) | 0;
  const hue = Math.abs(hash) % 360;
  return (
    <span
      aria-hidden="true"
      className="inline-flex shrink-0 items-center justify-center rounded-[3.5px] font-semibold select-none"
      style={{
        width: size,
        height: size,
        fontSize: Math.max(9, size - 4.5),
        backgroundColor: `hsl(${hue} 45% 91%)`,
        color: `hsl(${hue} 55% 30%)`,
      }}
    >
      {ch}
    </span>
  );
}

function SiteFavicon({ item, size = 14 }: { item: MediaGalleryItem; size?: number }) {
  const host = item.domain.toLowerCase();

  if (item.kind === "image") {
    return (
      <span
        className="inline-flex shrink-0 items-center justify-center rounded-[3.5px] bg-sky-500/12 text-sky-600 dark:text-sky-400"
        style={{ width: size, height: size }}
      >
        <ImageIcon size={size - 3} />
      </span>
    );
  }
  if (item.kind === "video") {
    return (
      <span
        className="inline-flex shrink-0 items-center justify-center rounded-[3.5px] bg-violet-500/12 text-violet-600 dark:text-violet-400"
        style={{ width: size, height: size }}
      >
        <Film size={size - 3} />
      </span>
    );
  }
  if (isLocalOrPrivateHost(host)) {
    return (
      <span
        className="inline-flex shrink-0 items-center justify-center rounded-[3.5px] bg-slate-500/15 text-slate-600 dark:text-slate-300"
        style={{ width: size, height: size }}
      >
        <Server size={size - 3} />
      </span>
    );
  }
  if (host === "github.com" || host.endsWith(".github.com")) {
    return (
      <svg
        viewBox="0 0 16 16"
        width={size}
        height={size}
        fill="currentColor"
        className="shrink-0 text-text/85"
        aria-hidden="true"
      >
        <path d="M8 0C3.58 0 0 3.58 0 8a8 8 0 0 0 5.47 7.59c.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.5 7.5 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
      </svg>
    );
  }
  if (host.includes("chatgpt.com") || host.includes("openai.com")) {
    return (
      <span
        className="inline-flex shrink-0 items-center justify-center rounded-[3.5px] bg-emerald-500/15 text-[9.5px] font-bold text-emerald-700 dark:text-emerald-300"
        style={{ width: size, height: size }}
      >
        ✦
      </span>
    );
  }
  if (host.includes("gemini.google.com")) {
    return (
      <span
        className="inline-flex shrink-0 items-center justify-center rounded-[3.5px] bg-blue-500/15 text-[10px] font-bold text-blue-600 dark:text-blue-400"
        style={{ width: size, height: size }}
      >
        ✦
      </span>
    );
  }
  if (host.includes("claude.ai") || host.includes("anthropic.com")) {
    return (
      <span
        className="inline-flex shrink-0 items-center justify-center rounded-[3.5px] bg-amber-600/15 text-[10px] font-bold text-amber-700 dark:text-amber-300"
        style={{ width: size, height: size }}
      >
        ✳
      </span>
    );
  }
  if (host.includes("deepseek.com")) {
    return (
      <span
        className="inline-flex shrink-0 items-center justify-center rounded-[3.5px] bg-indigo-500/15 text-[9.5px] font-bold text-indigo-600 dark:text-indigo-300"
        style={{ width: size, height: size }}
      >
        D
      </span>
    );
  }
  if (host.includes("xiaohongshu.com") || host.includes("xhslink.com")) {
    return (
      <span
        className="inline-flex shrink-0 items-center justify-center rounded-[3.5px] bg-rose-500 text-[8.5px] font-bold text-white"
        style={{ width: size, height: size }}
      >
        红
      </span>
    );
  }
  if (host.includes("bilibili.com") || host.includes("b23.tv")) {
    return (
      <span
        className="inline-flex shrink-0 items-center justify-center rounded-[3.5px] bg-sky-500/18 text-[9px] font-bold text-sky-600 dark:text-sky-300"
        style={{ width: size, height: size }}
      >
        B
      </span>
    );
  }
  if (host.includes("arxiv.org") || host.includes("alphaxiv.org")) {
    return (
      <span
        className="inline-flex shrink-0 items-center justify-center rounded-[3.5px] bg-red-600/15 text-[9.5px] font-serif font-bold text-red-700 dark:text-red-300"
        style={{ width: size, height: size }}
      >
        α
      </span>
    );
  }
  if (host.includes("huggingface.co")) {
    return (
      <span
        className="inline-flex shrink-0 items-center justify-center rounded-[3.5px] bg-amber-400/20 text-[10px]"
        style={{ width: size, height: size }}
      >
        🤗
      </span>
    );
  }
  if (host.includes("zhihu.com")) {
    return (
      <span
        className="inline-flex shrink-0 items-center justify-center rounded-[3.5px] bg-blue-600 text-[9px] font-bold text-white"
        style={{ width: size, height: size }}
      >
        知
      </span>
    );
  }

  if (host) return <DomainMonogram host={host} size={size} />;
  return <Globe size={size - 1} className="shrink-0 text-muted" />;
}

function CategoryIcon({ entry, active }: { entry: MediaCategoryEntry; active: boolean }) {
  if (entry.key === "all") return <Layers size={12} className="shrink-0 text-muted" />;
  if (entry.key === "favorites") return <Star size={12} className="shrink-0 text-amber-500" />;
  if (entry.key === "media") return <Film size={12} className="shrink-0 text-sky-500" />;
  if (entry.key === "archived") return <Archive size={12} className="shrink-0 text-muted" />;
  return active ? (
    <FolderOpen size={12} className="shrink-0 text-text/80" />
  ) : (
    <Folder size={12} className="shrink-0 text-muted" />
  );
}

export function MediaGalleryView({
  noteId,
  revision,
  blocks,
  editable,
  onReplaceBlocks,
  onSwitchToDocument,
}: MediaGalleryViewProps) {
  const host = useContext(NotesHostContext);
  const items = useMemo(() => extractMediaGalleryItems(blocks), [blocks]);

  const defaultCategoryKey = useMemo(() => {
    const cats = buildMediaCategories(items, "");
    const firstFolder = cats.find((c) => c.kind === "folder");
    return items.length > 40 && firstFolder ? firstFolder.key : "all";
  }, [items]);

  const [collapsed, setCollapsed] = useState(false);
  const [layout, setLayout] = useState<MediaGalleryLayout>("panes");
  const [widePreview, setWidePreview] = useState(false);
  const [categoryKey, setCategoryKey] = useState<string>(defaultCategoryKey);
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [foldedPaths, setFoldedPaths] = useState<Set<string>>(() => new Set());
  const [creating, setCreating] = useState(false);
  const [quickInput, setQuickInput] = useState("");
  const [folderDraftInput, setFolderDraftInput] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [draggingOver, setDraggingOver] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [undoState, setUndoState] = useState<{
    title: string;
    prevBlocks: NoteBlockLike[];
  } | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const undoTimerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key === "/" &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        document.activeElement?.tagName !== "INPUT" &&
        document.activeElement?.tagName !== "TEXTAREA"
      ) {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const semantic = useMediaSemanticSearch(noteId, revision, query);
  const semanticIds = useMemo(() => new Set(semantic.hits), [semantic.hits]);
  const matchedItems = useMemo(() => {
    if (!query.trim()) return items;
    const keyword = items.filter((item) => matchesSearchQuery(item, query));
    if (!semantic.hits?.length) return keyword;
    const included = new Set(keyword.map(({ id }) => id));
    const byId = new Map(items.map((item) => [item.id, item]));
    return [...keyword, ...semantic.hits.flatMap((id) => {
      const item = byId.get(id);
      return item && !included.has(id) ? [item] : [];
    })];
  }, [items, query, semantic.hits]);

  const categories = useMemo(() => {
    const matches = buildMediaCategories(matchedItems);
    if (!semantic.enabled || !query.trim() || matches.some((category) => category.key === categoryKey)) return matches;
    const selected = buildMediaCategories(items).find((category) => category.key === categoryKey);
    return selected ? [...matches, { ...selected, count: 0 }] : matches;
  }, [categoryKey, items, matchedItems, query, semantic.enabled]);

  const activeCategoryKey = useMemo(() => {
    if (categories.some((c) => c.key === categoryKey)) return categoryKey;
    return categories[0]?.key ?? "all";
  }, [categories, categoryKey]);

  const activeCategory = useMemo(
    () =>
      categories.find((c) => c.key === activeCategoryKey) ?? {
        key: "all",
        label: "全部",
        count: 0,
        kind: "smart" as const,
      },
    [activeCategoryKey, categories],
  );

  const categoryItems = useMemo(
    () => selectCategoryItems(matchedItems, activeCategoryKey),
    [activeCategoryKey, matchedItems],
  );

  const subtree = useMemo(
    () => buildCategorySubtree(categoryItems, activeCategoryKey),
    [activeCategoryKey, categoryItems],
  );

  const selectedItem = useMemo(() => {
    if (selectedId) {
      const inCat = categoryItems.find((it) => it.id === selectedId);
      if (inCat) return inCat;
      const inAll = items.find((it) => it.id === selectedId);
      if (inAll && !query.trim() && !semantic.enabled) return inAll;
    }
    return categoryItems[0] ?? null;
  }, [categoryItems, items, query, selectedId, semantic.enabled]);

  // 55ms selection debounce prevents rapid arrow-key thrash while making single clicks feel instant
  const handlePatchItem = useCallback(
    (blockId: string, patchProps: Record<string, unknown>) => {
      if (!editable) return;
      onReplaceBlocks(patchMediaAssetBlockInTree(blocks, blockId, patchProps));
    },
    [blocks, editable, onReplaceBlocks],
  );

  const handleDeleteItem = useCallback(
    (item: MediaGalleryItem) => {
      if (!editable) return;
      const prevBlocks = [...blocks];
      const { blocks: nextBlocks } = removeMediaAssetBlockInTree(blocks, item.id);
      onReplaceBlocks(nextBlocks);
      if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current);
      setUndoState({ title: item.title, prevBlocks });
      undoTimerRef.current = window.setTimeout(() => {
        setUndoState(null);
      }, 5000);
    },
    [blocks, editable, onReplaceBlocks],
  );

  const handleUndoDelete = useCallback(() => {
    if (!undoState) return;
    if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current);
    onReplaceBlocks(undoState.prevBlocks);
    setUndoState(null);
  }, [onReplaceBlocks, undoState]);

  const handleCopyUrl = useCallback(async (item: MediaGalleryItem) => {
    const url = item.linkUrl || item.src;
    const ok = await copyToClipboard(url);
    if (ok) {
      setCopiedId(item.id);
      window.setTimeout(() => setCopiedId((cur) => (cur === item.id ? null : cur)), 1400);
      showAlert("已复制链接", "success");
    } else {
      showAlert("复制失败", "error");
    }
  }, []);

  const currentDefaultFolder = useMemo(() => {
    if (activeCategoryKey.startsWith("cat:")) {
      const cat = activeCategoryKey.slice(4);
      return cat === "未分类" ? "" : cat;
    }
    return "";
  }, [activeCategoryKey]);

  const openCreateForm = useCallback(() => {
    setFolderDraftInput(currentDefaultFolder);
    setQuickInput("");
    setCreating(true);
    setCollapsed(false);
    setLayout("panes");
  }, [currentDefaultFolder]);

  const handleSubmitCreate = useCallback(
    async (e?: FormEvent) => {
      e?.preventDefault();
      const raw = quickInput.trim();
      if (!raw || !editable || submitting) return;
      const parsed = parseSocialShareInput(raw);
      if (!parsed) {
        showAlert("请粘贴含 http(s):// 的链接或小红书分享口令", "error");
        return;
      }
      setSubmitting(true);
      try {
        let resolvedUrl = parsed.url;
        let title = parsed.extractedTitle;
        let summary = parsed.summary;
        let cover = "";
        try {
          const r = await fetch(`/__notes/unfurl?url=${encodeURIComponent(parsed.url)}`, {
            cache: "no-store",
          });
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
          // fallback to parsed input
        }
        const meta = detectSocialPlatform(resolvedUrl);
        const isDirectImg = isProbablyImageUrl(resolvedUrl) && !cover;
        const finalTitle = title || `${meta.platformLabel} 收藏`;
        const cleanFolder = folderDraftInput
          .split("/")
          .map((s) => s.trim())
          .filter(Boolean)
          .join("/");
        const newId = `media_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
        const newBlock: NoteBlockLike = {
          id: newId,
          type: "mediaAsset",
          props: {
            kind: isDirectImg ? "image" : "social",
            src: cover || resolvedUrl,
            linkUrl: resolvedUrl,
            platform: isDirectImg ? "" : meta.platformLabel,
            summary: summary.slice(0, 220),
            name: finalTitle,
            caption: finalTitle,
            sourceLabel: meta.platformLabel,
            widthPx: 0,
            favorite: false,
            archived: false,
            folderPath: cleanFolder,
            tags: serializeMediaTags(cleanFolder.split("/")),
          },
        };
        onReplaceBlocks(appendMediaAssetBlockToTree(blocks, newBlock));
        setQuickInput("");
        setCreating(false);
        setSelectedId(newId);
        if (cleanFolder) {
          setCategoryKey(`cat:${cleanFolder.split("/")[0]}`);
        }
      } finally {
        setSubmitting(false);
      }
    },
    [blocks, editable, folderDraftInput, onReplaceBlocks, quickInput, submitting],
  );

  const handleUploadFiles = useCallback(
    async (fileList: FileList | File[]) => {
      if (!editable) return;
      const files = Array.from(fileList).filter(
        (f) => f.type.startsWith("image/") || f.type.startsWith("video/"),
      );
      if (files.length === 0) return;
      setSubmitting(true);
      try {
        let nextBlocks = [...blocks];
        let lastId: string | null = null;
        const cleanFolder = (creating ? folderDraftInput : currentDefaultFolder)
          .split("/")
          .map((s) => s.trim())
          .filter(Boolean)
          .join("/");
        for (const file of files) {
          const uploaded = await uploadNoteMediaFile(file);
          const id = `media_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
          lastId = id;
          nextBlocks = appendMediaAssetBlockToTree(nextBlocks, {
            id,
            type: "mediaAsset",
            props: {
              kind: uploaded.kind,
              src: uploaded.url,
              linkUrl: uploaded.url,
              platform: "",
              summary: "",
              name: uploaded.name,
              caption: uploaded.name,
              sourceLabel: "本地上传",
              widthPx: 0,
              favorite: false,
              archived: false,
              folderPath: cleanFolder,
              tags: serializeMediaTags(cleanFolder.split("/")),
            },
          });
        }
        onReplaceBlocks(nextBlocks);
        setCreating(false);
        if (lastId) setSelectedId(lastId);
        showAlert(`已添加 ${files.length} 个素材`, "success");
      } finally {
        setSubmitting(false);
      }
    },
    [blocks, creating, currentDefaultFolder, editable, folderDraftInput, onReplaceBlocks],
  );

  const handleDrop = useCallback(
    (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setDraggingOver(false);
      if (!editable) return;
      if (e.dataTransfer?.files?.length) {
        void handleUploadFiles(e.dataTransfer.files);
      }
    },
    [editable, handleUploadFiles],
  );

  const toggleFoldPath = useCallback((pathKey: string) => {
    setFoldedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(pathKey)) next.delete(pathKey);
      else next.add(pathKey);
      return next;
    });
  }, []);

  const matchLabel = (item: MediaGalleryItem) => {
    if (!semantic.enabled || !query.trim()) return null;
    if (!semanticIds.has(item.id)) return m.notes_semantic_keyword();
    return matchesSearchQuery(item, query) ? m.notes_semantic_mixed() : m.notes_semantic_match();
  };

  const renderItemRow = (item: MediaGalleryItem) => {
    const active = selectedItem?.id === item.id && !creating;
    return (
      <li
        key={item.id}
        className="list-none"
      >
        <div
          className={`group/row flex h-7 min-w-0 items-center gap-1.5 rounded px-1.5 transition-colors ${
            active ? "bg-surface text-text" : "text-subtext hover:bg-surface/65 hover:text-text"
          }`}
        >
          <SiteFavicon item={item} size={14} />
          <button
            type="button"
            aria-current={active ? "true" : undefined}
            title={`${item.title}${item.domain ? ` (${item.domain})` : ""} · 单击查看详情，双击新窗口打开`}
            onClick={() => {
              setSelectedId(item.id);
              setCreating(false);
            }}
            onDoubleClick={() => openExternalUrl(item.linkUrl || item.src)}
            className={`min-w-0 flex-1 cursor-pointer truncate text-start text-xs ${
              active ? "font-medium text-text" : ""
            }`}
          >
            {item.title}
          </button>
          {matchLabel(item) && <span className="shrink-0 text-xs text-muted">{matchLabel(item)}</span>}
          {item.favorite && (
            <Star size={10.5} className="shrink-0 fill-amber-400 text-amber-400 group-hover/row:hidden" />
          )}
          <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/row:opacity-100 focus-within:opacity-100">
            {(item.linkUrl || item.src) && (
              <button
                type="button"
                title="新窗口打开"
                aria-label={`打开：${item.title}`}
                onClick={(e) => {
                  e.stopPropagation();
                  openExternalUrl(item.linkUrl || item.src);
                }}
                className="flex size-5 cursor-pointer items-center justify-center rounded text-muted hover:bg-background hover:text-text"
              >
                <ExternalLink size={11} />
              </button>
            )}
            {editable && (
              <button
                type="button"
                title="删除"
                aria-label={`删除：${item.title}`}
                onClick={(e) => {
                  e.stopPropagation();
                  handleDeleteItem(item);
                }}
                className="flex size-5 cursor-pointer items-center justify-center rounded text-muted hover:bg-background hover:text-red-500"
              >
                <Trash2 size={11} />
              </button>
            )}
          </div>
        </div>
      </li>
    );
  };

  // Unlimited branch recursion with smart visual indent cap at depth >= 4 so deep folders stay legible
  const renderFolderBranch = (node: MediaFolderNode, depth = 0) => {
    const isFolded = foldedPaths.has(node.pathKey);
    const indentClass = depth < 4 ? "ms-2.5 ps-1.5" : "ms-1 ps-1";
    return (
      <li key={`folder:${node.pathKey}`} className="min-w-0 list-none">
        <button
          type="button"
          title={node.pathKey}
          onClick={() => toggleFoldPath(node.pathKey)}
          className="flex h-7 w-full min-w-0 cursor-pointer items-center gap-1 rounded px-1 text-start text-xs text-subtext hover:bg-surface/65 hover:text-text"
        >
          <span className="flex size-3.5 shrink-0 items-center justify-center text-muted">
            {isFolded ? <ChevronRight size={11.5} /> : <ChevronDown size={11.5} />}
          </span>
          {isFolded ? (
            <Folder size={12} className="shrink-0 text-muted" />
          ) : (
            <FolderOpen size={12} className="shrink-0 text-subtext" />
          )}
          <span className="min-w-0 flex-1 truncate font-medium">{node.name}</span>
          <span className="shrink-0 pe-1 text-[11px] text-muted tabular-nums">{node.totalCount}</span>
        </button>
        {!isFolded && (
          <ul className={`m-0 ${indentClass} list-none border-s border-border-variant/70 p-0`}>
            {node.children.map((ch) => renderFolderBranch(ch, depth + 1))}
            {node.items.map((it) => renderItemRow(it))}
          </ul>
        )}
      </li>
    );
  };

  let semanticStatus: string;
  if (semantic.error) {
    const messages = {
      missing: m.notes_semantic_missing,
      timeout: m.notes_semantic_timeout,
    };
    semanticStatus = (messages[semantic.error as keyof typeof messages] ?? m.notes_semantic_unavailable)();
  } else if (semantic.clearState === "failed") {
    semanticStatus = m.notes_semantic_clear_failed();
  } else if (semantic.clearState === "cleared") {
    semanticStatus = m.notes_semantic_cleared();
  } else if (semantic.clearState === "clearing") {
    semanticStatus = m.notes_semantic_clearing();
  } else if (semantic.phase === "preparing") {
    semanticStatus = m.notes_semantic_preparing();
  } else if (semantic.phase === "indexing") {
    semanticStatus = m.notes_semantic_indexing({ indexed: semantic.indexed ?? 0, total: semantic.total ?? 0 });
  } else if (query.trim() && !semantic.hits) {
    semanticStatus = m.notes_semantic_searching();
  } else {
    semanticStatus = m.notes_semantic_ready();
  }

  const gridColsClass =
    layout === "grid"
      ? "grid min-w-0 grid-cols-1 border-t border-border-variant/60 @min-[590px]:grid-cols-[minmax(128px,0.72fr)_minmax(360px,3.28fr)]"
      : widePreview
        ? "grid min-w-0 grid-cols-1 border-t border-border-variant/60"
        : "grid min-w-0 grid-cols-2 border-t border-border-variant/60 @min-[640px]:grid-cols-[minmax(122px,0.68fr)_minmax(184px,1.07fr)_minmax(320px,2.25fr)]";

  return (
    <div
      className={`@container mb-5 flex flex-col font-sans transition-colors ${
        draggingOver ? "rounded-lg ring-1 ring-sky-500/50 bg-sky-500/5" : ""
      }`}
      onDragOver={(e) => {
        if (editable && e.dataTransfer?.types?.includes("Files")) {
          e.preventDefault();
          setDraggingOver(true);
        }
      }}
      onDragLeave={() => setDraggingOver(false)}
      onDrop={handleDrop}
      data-media-gallery-view
    >
      {/* Minimal Single-Line Capsule Header */}
      <div className="flex min-h-8 min-w-0 flex-wrap items-center justify-between gap-2 pb-1">
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          className="inline-flex min-w-0 cursor-pointer items-center gap-1 text-xs font-medium text-text hover:opacity-80"
        >
          <span className="text-muted">
            <ToggleTriangle expanded={!collapsed} />
          </span>
          <span>收藏目录</span>
          <span className="ms-0.5 font-normal text-[11px] text-muted tabular-nums">
            {items.filter((i) => !i.archived).length}
          </span>
        </button>

        {!collapsed && (
          <div className="flex max-w-full flex-wrap items-center gap-1">
            {undoState && (
              <button
                type="button"
                onClick={handleUndoDelete}
                className="me-1 inline-flex h-6 cursor-pointer items-center gap-1 rounded px-1.5 text-[11px] text-amber-600 hover:bg-surface dark:text-amber-400"
              >
                <RotateCcw size={11} />
                <span>撤销删除</span>
              </button>
            )}

            <div className="relative flex h-6 items-center">
              <Search size={11.5} className="pointer-events-none absolute start-1.5 text-muted" />
              <input
                ref={searchInputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索 (/)"
                className="h-6 w-28 rounded border border-transparent bg-transparent ps-6 pe-5 text-xs text-text outline-none transition-all placeholder:text-muted hover:bg-surface/60 focus:w-44 focus:border-border-variant focus:bg-background"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label="清空搜索"
                  className="absolute end-1 cursor-pointer text-muted hover:text-text"
                >
                  <X size={11} />
                </button>
              )}
            </div>

            {semantic.supported && (
              <button
                type="button"
                aria-pressed={semantic.enabled}
                disabled={semantic.clearState === "clearing"}
                className={`rounded px-1.5 py-1 text-xs hover:bg-surface ${semantic.enabled ? "bg-surface font-medium text-text" : "text-subtext"}`}
                onClick={semantic.toggle}
              >
                {m.notes_semantic_toggle()}
              </button>
            )}

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,video/*"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) void handleUploadFiles(e.target.files);
                e.target.value = "";
              }}
            />

            <CapsuleIconButton
              title={layout === "panes" ? "切换小图网格" : "切换三栏分类"}
              ariaLabel={layout === "panes" ? "切换小图网格" : "切换三栏分类"}
              onClick={() => {
                setWidePreview(false);
                setLayout((m) => (m === "panes" ? "grid" : "panes"));
              }}
            >
              {layout === "panes" ? <LayoutGrid size={12} /> : <Columns3 size={12} />}
            </CapsuleIconButton>

            {editable && (
              <CapsuleIconButton
                title="新建收藏或上传图/视频"
                ariaLabel="新建收藏"
                onClick={openCreateForm}
              >
                <Plus size={13} />
              </CapsuleIconButton>
            )}

            <CapsuleIconButton
              title="切换原始文档块视图"
              ariaLabel="切换原始文档块视图"
              onClick={onSwitchToDocument}
            >
              <FileText size={12} />
            </CapsuleIconButton>
          </div>
        )}
      </div>

      {(semantic.enabled || semantic.clearState !== "idle") && (
        <div className="flex flex-wrap items-center gap-2 border-b border-border-variant px-2.5 py-1 text-xs text-subtext">
          <span role="status">{semanticStatus}</span>
          {semantic.error && (
            <button type="button" className="rounded px-1.5 py-1 hover:bg-surface" onClick={semantic.retry}>
              {m.notes_semantic_retry()}
            </button>
          )}
          {(semantic.enabled || semantic.clearState === "failed") && (
            <button type="button" className="ms-auto rounded px-1.5 py-1 hover:bg-surface" onClick={semantic.clear}>
              {m.notes_semantic_clear()}
            </button>
          )}
        </div>
      )}

      {/* 3-Column Card Body */}
      {!collapsed && (
        <div className={gridColsClass}>
          {/* Column 1: Top-Level Categories */}
          {(!widePreview || layout === "grid") && (
            <section aria-label="分类" className="min-w-0">
              <h3 className="border-b border-border-variant/60 px-2.5 py-2 text-xs font-medium text-subtext">
                分类
              </h3>
              <div className="max-h-60 overflow-y-auto px-1.5 py-1 @min-[640px]:max-h-[34rem]">
                {categories.map((cat) => {
                  const active = cat.key === activeCategoryKey;
                  return (
                    <button
                      key={cat.key}
                      type="button"
                      aria-current={active ? "true" : undefined}
                      onClick={() => {
                        setCategoryKey(cat.key);
                        const nextList = selectCategoryItems(matchedItems, cat.key);
                        const nextTree = buildCategorySubtree(nextList, cat.key);
                        const firstInTree = (node: MediaFolderNode): MediaGalleryItem | null => {
                          for (const ch of node.children) {
                            const found = firstInTree(ch);
                            if (found) return found;
                          }
                          return node.items[0] ?? null;
                        };
                        setSelectedId((firstInTree(nextTree) ?? nextList[0])?.id ?? null);
                        setCreating(false);
                      }}
                      className={`flex w-full min-w-0 cursor-pointer items-center gap-1.5 rounded px-1.5 py-1.5 text-start text-xs transition-colors hover:bg-surface ${
                        active ? "bg-surface font-medium text-text" : "text-subtext"
                      }`}
                    >
                      <CategoryIcon entry={cat} active={active} />
                      <span className="min-w-0 flex-1 truncate" title={cat.label}>
                        {cat.label}
                      </span>
                      <span className="shrink-0 text-[11px] text-muted tabular-nums">
                        {cat.count}
                      </span>
                    </button>
                  );
                })}
                {categories.length === 0 && (
                  <p className="px-1.5 py-2 text-xs text-muted">暂无分类</p>
                )}
              </div>
            </section>
          )}

          {layout === "grid" ? (
            /* Minimal Compact Thumbnail Grid */
            <section
              aria-label="紧凑画廊"
              className="min-w-0 border-t border-border-variant/60 @min-[590px]:border-s @min-[590px]:border-t-0"
            >
              <h3 className="flex items-center justify-between border-b border-border-variant/60 px-2.5 py-2 text-xs font-medium text-subtext">
                <span>{activeCategory.label}</span>
                <span className="font-normal text-[11px] text-muted tabular-nums">
                  {categoryItems.length}
                </span>
              </h3>
              <div className="max-h-[34rem] overflow-y-auto p-2.5">
                {categoryItems.length === 0 ? (
                  <p className="py-8 text-center text-xs text-muted">当前分类暂无条目</p>
                ) : (
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
                    {categoryItems.map((item) => (
                      <div
                        key={item.id}
                        onClick={() => {
                          setSelectedId(item.id);
                          setLayout("panes");
                        }}
                        onDoubleClick={() => openExternalUrl(item.linkUrl || item.src)}
                        className="group/tile relative flex cursor-pointer flex-col overflow-hidden rounded-md border border-border-variant/70 bg-background transition-colors hover:border-border"
                      >
                        {item.kind === "video" && item.src ? (
                          <div className="relative aspect-[4/3] w-full bg-black/90">
                            <video
                              src={item.src}
                              muted
                              playsInline
                              preload="metadata"
                              className="h-full w-full object-cover"
                            />
                            <span className="pointer-events-none absolute bottom-1.5 end-1.5 flex size-5 items-center justify-center rounded-full bg-black/60 text-white">
                              <Play size={10} />
                            </span>
                          </div>
                        ) : item.hasVisualMedia && item.src ? (
                          <div className="aspect-[4/3] w-full overflow-hidden bg-surface/40">
                            <img
                              src={item.src}
                              alt={item.title}
                              loading="lazy"
                              decoding="async"
                              className="h-full w-full object-cover"
                            />
                          </div>
                        ) : (
                          <div className="flex h-14 flex-col justify-between bg-surface/25 px-2.5 py-2">
                            <div className="flex items-center gap-1.5">
                              <SiteFavicon item={item} size={13} />
                              <span className="truncate text-[10.5px] text-muted">
                                {item.domain || item.platform || "链接"}
                              </span>
                            </div>
                            <span className="truncate text-[10px] text-muted/80">
                              {item.folderPath || "未分类"}
                            </span>
                          </div>
                        )}
                        <div className="flex items-center justify-between gap-1 px-2 py-1.5">
                          <span className="truncate text-xs text-text" title={item.title}>
                            {item.title}
                          </span>
                          {matchLabel(item) && <span className="shrink-0 text-xs text-muted">{matchLabel(item)}</span>}
                          {(item.linkUrl || item.src) && (
                            <button
                              type="button"
                              title="新窗口打开"
                              onClick={(e) => {
                                e.stopPropagation();
                                openExternalUrl(item.linkUrl || item.src);
                              }}
                              className="shrink-0 cursor-pointer text-muted opacity-0 transition-opacity group-hover/tile:opacity-100 hover:text-text"
                            >
                              <ExternalLink size={11} />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          ) : (
            <>
              {/* Column 2: Subfolder Tree & Item List */}
              {!widePreview && (
                <section
                  aria-label="条目"
                  className="min-w-0 border-s border-border-variant/60"
                >
                  <h3 className="flex items-center justify-between border-b border-border-variant/60 px-2.5 py-2 text-xs font-medium text-subtext">
                    <span className="truncate">{activeCategory.label}</span>
                    <span className="shrink-0 font-normal text-[11px] text-muted tabular-nums">
                      {categoryItems.length}
                    </span>
                  </h3>
                  <div className="max-h-60 overflow-y-auto px-1.5 py-1 @min-[640px]:max-h-[34rem]">
                    {categoryItems.length === 0 ? (
                      <p className="px-1.5 py-2 text-xs text-muted">
                        {query.trim() ? "没有匹配的收藏" : "暂无条目"}
                      </p>
                    ) : query.trim() ? (
                      <ul className="m-0 list-none p-0">{categoryItems.map((it) => renderItemRow(it))}</ul>
                    ) : (
                      <ul className="m-0 list-none p-0">
                        {subtree.children.map((ch) => renderFolderBranch(ch, 0))}
                        {subtree.items.map((it) => renderItemRow(it))}
                      </ul>
                    )}
                  </div>
                </section>
              )}

              {/* Item details */}
              <section
                aria-label="详情"
                className={
                  widePreview
                    ? "flex min-w-0 flex-col"
                    : "col-span-2 flex min-w-0 flex-col border-t border-border-variant/60 @min-[640px]:col-span-1 @min-[640px]:border-s @min-[640px]:border-t-0"
                }
              >
                {creating ? (
                  <form className="flex min-w-0 flex-col gap-2.5 p-3" onSubmit={handleSubmitCreate}>
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-text">新建收藏 / 上传素材</span>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex h-6 cursor-pointer items-center gap-1 rounded px-2 text-[11px] text-subtext hover:bg-surface hover:text-text"
                      >
                        <Upload size={11} />
                        <span>上传图/视频</span>
                      </button>
                    </div>
                    <div className="rounded-lg border border-border-variant/70 bg-surface/30 p-2.5 focus-within:border-border">
                      <input
                        autoFocus
                        value={quickInput}
                        disabled={submitting}
                        onChange={(e) => setQuickInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") {
                            e.preventDefault();
                            setCreating(false);
                          }
                        }}
                        placeholder="粘贴网页链接、GitHub、B站或小红书口令…"
                        className="orx-ghost-input block w-full text-xs text-text placeholder:text-muted"
                      />
                      <div className="mt-2 flex items-center gap-1.5 border-t border-border-variant/50 pt-2">
                        <Folder size={11} className="shrink-0 text-muted" />
                        <input
                          value={folderDraftInput}
                          onChange={(e) => setFolderDraftInput(e.target.value)}
                          placeholder="分类路径（支持多级分支如 AI/MCP/工具，留空为未分类）"
                          className="orx-ghost-input min-w-0 flex-1 text-[11px] text-subtext placeholder:text-muted"
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[10.5px] text-muted">Enter 保存 · 支持任意层级目录分支</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setCreating(false)}
                          className="h-6 cursor-pointer rounded px-2 text-[11px] text-subtext hover:bg-surface hover:text-text"
                        >
                          取消
                        </button>
                        <button
                          type="submit"
                          disabled={!quickInput.trim() || submitting}
                          className="h-6 cursor-pointer rounded bg-text px-2.5 text-[11px] font-medium text-background hover:opacity-90 disabled:opacity-40"
                        >
                          添加
                        </button>
                      </div>
                    </div>
                  </form>
                ) : selectedItem ? (
                  <ItemInspector
                    key={selectedItem.id}
                    item={selectedItem}
                    widePreview={widePreview}
                    onToggleWide={() => setWidePreview((w) => !w)}
                    editable={editable}
                    copied={copiedId === selectedItem.id}
                    onPatch={(patch) => handlePatchItem(selectedItem.id, patch)}
                    onCopy={() => void handleCopyUrl(selectedItem)}
                    onDelete={() => handleDeleteItem(selectedItem)}
                    onPin={
                      host.onPinFloatingItem && selectedItem.hasVisualMedia
                        ? () => {
                            host.onPinFloatingItem?.({
                              id: `media:${selectedItem.id}`,
                              kind: "media",
                              title: selectedItem.title,
                              mediaKind: selectedItem.kind,
                              src: selectedItem.src,
                              linkUrl: selectedItem.linkUrl,
                              platform: selectedItem.platform,
                              summary: selectedItem.summary,
                            });
                            showAlert("已置为悬浮窗", "success");
                          }
                        : undefined
                    }
                  />
                ) : (
                  <div className="flex flex-1 items-center justify-center p-6 text-xs text-muted">
                    选择左侧条目查看详情
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function ItemInspector({
  item,
  widePreview,
  onToggleWide,
  editable,
  copied,
  onPatch,
  onCopy,
  onDelete,
  onPin,
}: {
  item: MediaGalleryItem;
  widePreview: boolean;
  onToggleWide: () => void;
  editable: boolean;
  copied: boolean;
  onPatch: (patch: Record<string, unknown>) => void;
  onCopy: () => void;
  onDelete: () => void;
  onPin?: () => void;
}) {
  const targetUrl = item.linkUrl || item.src;
  const [titleDraft, setTitleDraft] = useState(item.title);
  const [folderDraft, setFolderDraft] = useState(item.folderPath);
  const [summaryDraft, setSummaryDraft] = useState(item.summary);
  const [imgBroken, setImgBroken] = useState(false);

  const commitTitle = () => {
    const next = titleDraft.trim();
    if (editable && next && next !== item.title) {
      onPatch({ caption: next, name: next });
    } else {
      setTitleDraft(item.title);
    }
  };

  const commitFolder = () => {
    if (!editable) return;
    const clean = folderDraft
      .split("/")
      .map((s) => s.trim())
      .filter(Boolean)
      .join("/");
    if (clean !== item.folderPath) {
      onPatch({
        folderPath: clean,
        tags: serializeMediaTags(clean.split("/")),
      });
    }
  };

  const commitSummary = () => {
    if (!editable) return;
    const clean = summaryDraft.trim();
    if (clean !== item.summary) {
      onPatch({ summary: clean });
    }
  };


  return (
    <>
      {/* Column 3 Top Bar */}
      <div className="flex min-w-0 items-center gap-1.5 border-b border-border-variant/60 px-3 py-1.5">
        <SiteFavicon item={item} size={15} />

        {editable ? (
          <input
            value={titleDraft}
            aria-label="条目标题"
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={commitTitle}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                e.currentTarget.blur();
              } else if (e.key === "Escape") {
                setTitleDraft(item.title);
                e.currentTarget.blur();
              }
            }}
            className="orx-ghost-input min-w-0 flex-1 truncate text-xs font-medium text-text"
          />
        ) : (
          <h3 className="min-w-0 flex-1 truncate text-xs font-medium text-text" title={item.title}>
            {item.title}
          </h3>
        )}

        <CapsuleIconButton
          title={widePreview ? "退出宽屏" : "宽屏展开右栏"}
          ariaLabel={widePreview ? "退出宽屏" : "宽屏展开右栏"}
          onClick={onToggleWide}
        >
          {widePreview ? <Minimize2 size={11.5} /> : <Maximize2 size={11.5} />}
        </CapsuleIconButton>

        {targetUrl && (
          <CapsuleIconButton
            title="新标签页打开"
            ariaLabel="新标签页打开"
            onClick={() => openExternalUrl(targetUrl)}
          >
            <ExternalLink size={12} />
          </CapsuleIconButton>
        )}

        <CapsuleIconButton title="复制链接" ariaLabel="复制链接" onClick={onCopy}>
          {copied ? <Check size={12} className="text-emerald-500" /> : <Copy size={12} />}
        </CapsuleIconButton>

        {editable && (
          <>
            <CapsuleIconButton
              title={item.favorite ? "取消精选" : "设为精选"}
              ariaLabel={item.favorite ? "取消精选" : "设为精选"}
              onClick={() => onPatch({ favorite: !item.favorite })}
            >
              <Star size={12} className={item.favorite ? "fill-amber-400 text-amber-400" : ""} />
            </CapsuleIconButton>

            <CapsuleIconButton
              title={item.archived ? "恢复" : "归档"}
              ariaLabel={item.archived ? "恢复" : "归档"}
              onClick={() => onPatch({ archived: !item.archived })}
            >
              {item.archived ? <ArchiveRestore size={12} /> : <Archive size={12} />}
            </CapsuleIconButton>
          </>
        )}

        {onPin && (
          <CapsuleIconButton title="置为悬浮窗" ariaLabel="置为悬浮窗" onClick={onPin}>
            <PictureInPicture2 size={12} />
          </CapsuleIconButton>
        )}

        {editable && (
          <CapsuleIconButton title="删除" ariaLabel="删除" onClick={onDelete}>
            <Trash2 size={12} />
          </CapsuleIconButton>
        )}
      </div>

      <div className="flex max-h-[32rem] min-w-0 flex-col gap-2.5 overflow-y-auto p-3">
        {targetUrl && (
          <a
            href={targetUrl}
            target="_blank"
            rel="noreferrer"
            title={targetUrl}
            className="truncate text-[11px] text-subtext hover:text-text hover:underline"
          >
            {targetUrl}
          </a>
        )}

        <div className="flex items-center gap-1.5 text-[11px] text-muted">
          <Folder size={11} className="shrink-0" />
          {editable ? (
            <input
              value={folderDraft}
              onChange={(e) => setFolderDraft(e.target.value)}
              onBlur={commitFolder}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  e.currentTarget.blur();
                }
              }}
              placeholder="未分类（输入如 AI/MCP/工具 回车移动分类，支持无限层分支）"
              className="orx-ghost-input min-w-0 flex-1 text-[11px] text-subtext placeholder:text-muted"
            />
          ) : (
            <span className="truncate">{item.folderPath || "未分类"}</span>
          )}
        </div>

        {item.kind === "video" && item.src ? (
          <video
            src={item.src}
            controls
            className="max-h-72 w-full rounded-md border border-border-variant/60 bg-black object-contain"
          />
        ) : item.hasVisualMedia && item.src && !imgBroken ? (
          <img
            src={item.src}
            alt={item.title}
            onError={() => setImgBroken(true)}
            className="max-h-72 w-full rounded-md border border-border-variant/60 bg-surface/20 object-contain"
          />
        ) : null}

        <textarea
          rows={5}
          value={summaryDraft}
          disabled={!editable}
          onChange={(e) => setSummaryDraft(e.target.value)}
          onBlur={commitSummary}
          placeholder={editable ? "添加备注…" : ""}
          className="orx-ghost-input min-h-24 w-full resize-none border-t border-border-variant/40 pt-2 text-xs leading-relaxed text-text placeholder:text-muted"
        />
      </div>
    </>
  );
}
