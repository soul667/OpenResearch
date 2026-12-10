import type { NoteBlockLike } from "./notesStore";

export type MediaGalleryKind = "image" | "video" | "social";
export type MediaGalleryStatusFilter = "all" | "inbox" | "favorites" | "archived";
export type MediaGalleryKindFilter = "all" | MediaGalleryKind;
export type MediaGalleryLayout = "panes" | "grid";

export interface MediaGalleryItem {
  id: string;
  kind: MediaGalleryKind;
  src: string;
  linkUrl: string;
  platform: string;
  domain: string;
  title: string;
  caption: string;
  summary: string;
  name: string;
  sourceLabel: string;
  folderPath: string;
  folderSegments: string[];
  topCategory: string;
  tags: string[];
  favorite: boolean;
  archived: boolean;
  hasVisualMedia: boolean;
  block: NoteBlockLike;
}

export interface MediaGalleryFilter {
  status: MediaGalleryStatusFilter;
  kind: MediaGalleryKindFilter;
  tag: string | null;
  query: string;
}

export interface MediaCategoryEntry {
  key: string;
  label: string;
  count: number;
  kind: "smart" | "folder";
}

export interface MediaFolderNode {
  pathKey: string;
  name: string;
  totalCount: number;
  children: MediaFolderNode[];
  items: MediaGalleryItem[];
}

export function extractDomain(rawUrl: string): string {
  const cleaned = rawUrl.trim();
  if (!cleaned || cleaned.startsWith("data:") || cleaned.startsWith("/")) return "";
  try {
    return new URL(cleaned).hostname.replace(/^www\./i, "");
  } catch {
    return "";
  }
}

export function parseMediaTags(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return [...new Set(raw.map((t) => String(t).trim()).filter(Boolean))];
  }
  if (typeof raw !== "string") return [];
  return [...new Set(raw.split(/[，,]/).map((t) => t.trim()).filter(Boolean))];
}

export function serializeMediaTags(tags: readonly string[]): string {
  return [...new Set(tags.map((t) => t.trim()).filter(Boolean))].join(", ");
}

export function parseFolderSegments(folderPathRaw: unknown, fallbackTags: readonly string[], fallbackLabel: string): string[] {
  if (typeof folderPathRaw === "string" && folderPathRaw.trim()) {
    const segs = folderPathRaw
      .split("/")
      .map((s) => s.trim())
      .filter(Boolean);
    if (segs.length > 0) return segs;
  }
  if (fallbackTags.length > 0) {
    return [...fallbackTags];
  }
  if (fallbackLabel && fallbackLabel !== "Edge" && fallbackLabel !== "Chrome" && fallbackLabel !== "网页") {
    return [fallbackLabel];
  }
  return [];
}

function normalizeKind(raw: unknown): MediaGalleryKind {
  if (raw === "video" || raw === "social" || raw === "image") return raw;
  return "image";
}

export function extractMediaGalleryItems(blocks: readonly NoteBlockLike[]): MediaGalleryItem[] {
  const items: MediaGalleryItem[] = [];
  const walk = (list: readonly NoteBlockLike[] | undefined) => {
    for (const b of list ?? []) {
      if (b?.type === "mediaAsset" && b.id) {
        const p = (b.props ?? {}) as Record<string, unknown>;
        const kind = normalizeKind(p.kind);
        const src = String(p.src ?? "").trim();
        const linkUrl = String(p.linkUrl ?? "").trim() || src;
        const platform = String(p.platform ?? "").trim();
        const name = String(p.name ?? "").trim();
        const caption = String(p.caption ?? "").trim();
        const summary = String(p.summary ?? "").trim();
        const sourceLabel = String(p.sourceLabel ?? "").trim();
        const domain = extractDomain(linkUrl) || extractDomain(src);
        const title =
          caption ||
          name ||
          domain ||
          (kind === "video" ? "视频素材" : kind === "social" ? "网页收藏" : "图片素材");
        const tags = parseMediaTags(p.tags);
        const folderSegments = parseFolderSegments(p.folderPath, tags, sourceLabel || platform);
        const folderPath = folderSegments.join("/");
        const topCategory = folderSegments[0] ?? "未分类";
        const hasVisualMedia =
          kind === "image" ||
          kind === "video" ||
          Boolean(src && src !== linkUrl && !/^https?:\/\/[^/]+\/?$/i.test(src));

        items.push({
          id: b.id,
          kind,
          src,
          linkUrl,
          platform,
          domain,
          title,
          caption,
          summary,
          name,
          sourceLabel,
          folderPath,
          folderSegments,
          topCategory,
          tags,
          favorite: Boolean(p.favorite),
          archived: Boolean(p.archived),
          hasVisualMedia,
          block: b,
        });
      }
      if (Array.isArray(b?.children) && b.children.length > 0) {
        walk(b.children);
      }
    }
  };
  walk(blocks);
  return items;
}

export function matchesSearchQuery(item: MediaGalleryItem, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = [
    item.title,
    item.caption,
    item.name,
    item.summary,
    item.platform,
    item.domain,
    item.sourceLabel,
    item.folderPath,
    item.linkUrl,
    ...item.tags,
  ]
    .join(" ")
    .toLowerCase();
  return hay.includes(q);
}

export function buildMediaCategories(
  items: readonly MediaGalleryItem[],
  query = "",
): MediaCategoryEntry[] {
  const matched = items.filter((it) => matchesSearchQuery(it, query));
  const active = matched.filter((it) => !it.archived);
  const archivedCount = matched.length - active.length;
  const favCount = active.filter((it) => it.favorite).length;
  const mediaCount = active.filter((it) => it.kind === "image" || it.kind === "video").length;

  const folderCounts = new Map<string, number>();
  for (const item of active) {
    folderCounts.set(item.topCategory, (folderCounts.get(item.topCategory) ?? 0) + 1);
  }

  const entries: MediaCategoryEntry[] = [
    { key: "all", label: "全部", count: active.length, kind: "smart" },
  ];
  if (favCount > 0) {
    entries.push({ key: "favorites", label: "精选", count: favCount, kind: "smart" });
  }
  if (mediaCount > 0 && mediaCount < active.length) {
    entries.push({ key: "media", label: "图片 / 视频", count: mediaCount, kind: "smart" });
  }

  const sortedFolders = [...folderCounts.entries()].sort((a, b) => {
    if (a[0] === "未分类") return 1;
    if (b[0] === "未分类") return -1;
    return b[1] - a[1] || a[0].localeCompare(b[0], "zh-Hans-CN");
  });

  for (const [folder, count] of sortedFolders) {
    entries.push({
      key: `cat:${folder}`,
      label: folder,
      count,
      kind: "folder",
    });
  }

  if (archivedCount > 0) {
    entries.push({ key: "archived", label: "已归档", count: archivedCount, kind: "smart" });
  }
  return entries;
}

export function selectCategoryItems(
  items: readonly MediaGalleryItem[],
  categoryKey: string,
  query = "",
): MediaGalleryItem[] {
  return items.filter((it) => {
    if (!matchesSearchQuery(it, query)) return false;
    if (categoryKey === "archived") return it.archived;
    if (it.archived) return false;
    if (categoryKey === "all") return true;
    if (categoryKey === "favorites") return it.favorite;
    if (categoryKey === "media") return it.kind === "image" || it.kind === "video";
    if (categoryKey.startsWith("cat:")) {
      return it.topCategory === categoryKey.slice(4);
    }
    return true;
  });
}

export function buildCategorySubtree(
  items: readonly MediaGalleryItem[],
  categoryKey: string,
): MediaFolderNode {
  const stripFirst = categoryKey.startsWith("cat:");
  const rootName = stripFirst ? categoryKey.slice(4) : "全部";
  const root: MediaFolderNode = {
    pathKey: rootName,
    name: rootName,
    totalCount: items.length,
    children: [],
    items: [],
  };

  const nodeMap = new Map<string, MediaFolderNode>([["", root]]);

  const ensureNode = (segments: readonly string[]): MediaFolderNode => {
    let curKey = "";
    let parent = root;
    for (const seg of segments) {
      curKey = curKey ? `${curKey}/${seg}` : seg;
      let next = nodeMap.get(curKey);
      if (!next) {
        next = {
          pathKey: curKey,
          name: seg,
          totalCount: 0,
          children: [],
          items: [],
        };
        nodeMap.set(curKey, next);
        parent.children.push(next);
      }
      parent = next;
    }
    return parent;
  };

  for (const item of items) {
    const relSegments = stripFirst ? item.folderSegments.slice(1) : item.folderSegments;
    const target = relSegments.length > 0 ? ensureNode(relSegments) : root;
    target.items.push(item);
  }

  const finalize = (node: MediaFolderNode): number => {
    let sum = node.items.length;
    for (const ch of node.children) {
      sum += finalize(ch);
    }
    node.children.sort(
      (a, b) => b.totalCount - a.totalCount || a.name.localeCompare(b.name, "zh-Hans-CN"),
    );
    node.totalCount = sum;
    return sum;
  };
  finalize(root);
  return root;
}

export function collectMediaGalleryTags(
  items: readonly MediaGalleryItem[],
): Array<{ tag: string; count: number }> {
  const counts = new Map<string, number>();
  for (const item of items) {
    for (const tag of item.tags) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, "zh-Hans-CN"));
}

export function filterMediaGalleryItems(
  items: readonly MediaGalleryItem[],
  filter: MediaGalleryFilter,
): MediaGalleryItem[] {
  return items.filter((item) => {
    if (filter.status === "inbox" && item.archived) return false;
    if (filter.status === "archived" && !item.archived) return false;
    if (filter.status === "favorites" && (!item.favorite || item.archived)) return false;
    if (filter.kind !== "all" && item.kind !== filter.kind) return false;
    if (filter.tag && !item.tags.includes(filter.tag)) return false;
    if (!matchesSearchQuery(item, filter.query)) return false;
    return true;
  });
}

export function patchMediaAssetBlockInTree(
  blocks: readonly NoteBlockLike[],
  blockId: string,
  patchProps: Record<string, unknown>,
): NoteBlockLike[] {
  let changed = false;
  const walk = (list: readonly NoteBlockLike[]): NoteBlockLike[] =>
    list.map((b) => {
      let next = b;
      if (b.id === blockId && b.type === "mediaAsset") {
        changed = true;
        next = {
          ...b,
          props: {
            ...(b.props ?? {}),
            ...patchProps,
          },
        };
      }
      if (Array.isArray(next.children) && next.children.length > 0) {
        const nextChildren = walk(next.children);
        if (nextChildren !== next.children) {
          next = { ...next, children: nextChildren };
        }
      }
      return next;
    });
  const result = walk(blocks);
  return changed ? result : [...blocks];
}

export function removeMediaAssetBlockInTree(
  blocks: readonly NoteBlockLike[],
  blockId: string,
): { blocks: NoteBlockLike[]; removed: NoteBlockLike | null } {
  let removed: NoteBlockLike | null = null;
  const walk = (list: readonly NoteBlockLike[]): NoteBlockLike[] => {
    const out: NoteBlockLike[] = [];
    for (const b of list) {
      if (b.id === blockId && b.type === "mediaAsset") {
        removed = b;
        continue;
      }
      if (Array.isArray(b.children) && b.children.length > 0) {
        out.push({ ...b, children: walk(b.children) });
      } else {
        out.push(b);
      }
    }
    return out;
  };
  return { blocks: walk(blocks), removed };
}

export function appendMediaAssetBlockToTree(
  blocks: readonly NoteBlockLike[],
  newBlock: NoteBlockLike,
): NoteBlockLike[] {
  return [...blocks, newBlock];
}
