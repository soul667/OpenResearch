export type WebClipSourceKind =
  | "xiaohongshu"
  | "wechat"
  | "github"
  | "zhihu"
  | "bilibili"
  | "x"
  | "local-file"
  | "web";

export interface ParsedClipInput {
  url: string;
  hintTitle: string;
  hintBody: string;
  sourceKind: WebClipSourceKind;
  domainLabel: string;
}

export interface ExtractedWebClip {
  url: string;
  finalUrl: string;
  sourceKind: WebClipSourceKind;
  domainLabel: string;
  title: string;
  author: string;
  summary: string;
  contentMarkdown: string;
  images: string[];
  fetchedAt: number;
}

const URL_IN_TEXT_RE = /https?:\/\/[^\s"'<>，。！？；：、）》】]+/i;

const SHARE_BOILERPLATE_PATTERNS = [
  /复制本条信息.*$/s,
  /复制后打开【小红书】.*$/s,
  /\d+\s*[^\s]{1,24}发布了一篇小红书笔记[，,!]?\s*快来看吧[！!]?\s*(?:😆\s*[A-Za-z0-9]+\s*😆)?/g,
  /打开【小红书】App查看精彩内容[！!]?/g,
];

export function classifyUrlSource(rawUrl: string): {
  sourceKind: WebClipSourceKind;
  domainLabel: string;
} {
  const trimmed = rawUrl.trim();
  if (trimmed.startsWith("file://") || trimmed.startsWith("/") || trimmed.startsWith("/__notes/wechat-file-raw")) {
    return { sourceKind: "local-file", domainLabel: "传输助手" };
  }
  try {
    const u = new URL(trimmed);
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    if (host.includes("xiaohongshu.com") || host.includes("xhslink.com")) {
      return { sourceKind: "xiaohongshu", domainLabel: "小红书" };
    }
    if (host.includes("weixin.qq.com")) {
      return { sourceKind: "wechat", domainLabel: "公众号" };
    }
    if (host === "github.com" || host.endsWith(".github.io")) {
      return { sourceKind: "github", domainLabel: "GitHub" };
    }
    if (host.includes("zhihu.com")) {
      return { sourceKind: "zhihu", domainLabel: "知乎" };
    }
    if (host.includes("bilibili.com") || host === "b23.tv") {
      return { sourceKind: "bilibili", domainLabel: "Bilibili" };
    }
    if (host === "x.com" || host === "twitter.com") {
      return { sourceKind: "x", domainLabel: "X" };
    }
    return { sourceKind: "web", domainLabel: host || "网页" };
  } catch {
    return { sourceKind: "web", domainLabel: "网页" };
  }
}

/**
 * Parse raw WeChat File Transfer Assistant share text (Xiaohongshu口令, WeChat link,
 * bracketed title + URL, or bare URL / local WeChat file path).
 */
export function parseShareTextOrUrl(rawInput: string): ParsedClipInput | null {
  const raw = rawInput.trim();
  if (!raw) return null;

  if (raw.startsWith("/__notes/wechat-file-raw") || raw.startsWith("file://")) {
    return {
      url: raw,
      hintTitle: decodeURIComponent(raw.split(/[/?=&]/).filter(Boolean).pop() || "微信传输文件"),
      hintBody: "",
      sourceKind: "local-file",
      domainLabel: "传输助手",
    };
  }

  const match = URL_IN_TEXT_RE.exec(raw);
  if (!match) return null;
  const cleanUrl = match[0].replace(/[.,;:!?，。！？；：、）》】]+$/, "");
  const { sourceKind, domainLabel } = classifyUrlSource(cleanUrl);

  let remainder = raw.replace(match[0], " ");
  for (const pat of SHARE_BOILERPLATE_PATTERNS) {
    remainder = remainder.replace(pat, " ");
  }
  remainder = remainder.replace(/\s+/g, " ").trim();

  let hintTitle = "";
  const bracketMatch = /【([^】]{2,120})】/.exec(remainder);
  if (bracketMatch) {
    hintTitle = bracketMatch[1].replace(/\s*-\s*小红书$/, "").trim();
    remainder = remainder.replace(bracketMatch[0], "").trim();
  } else if (remainder.length > 0 && remainder.length <= 90) {
    hintTitle = remainder;
    remainder = "";
  }

  return {
    url: cleanUrl,
    hintTitle,
    hintBody: remainder,
    sourceKind,
    domainLabel,
  };
}

/**
 * Returns true when pasted plain text on an empty paragraph should auto-convert
 * into a collapsible `webClip` card (e.g. Xiaohongshu share口令, WeChat article, or web URL,
 * while leaving arXiv/alphaXiv URLs to `@` / `paperCard`).
 */
export function shouldAutoConvertPastedClip(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 800) return false;
  if (/alphaxiv\.org|arxiv\.org/i.test(trimmed)) return false;
  // Multi-line prose that isn't a Xiaohongshu share snippet shouldn't hijack normal paste
  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const isXhsShare = /xhslink\.com|xiaohongshu\.com|小红书/i.test(trimmed);
  if (!isXhsShare && lines.length > 2) return false;
  if (!isXhsShare && !/^https?:\/\/\S+$/i.test(trimmed)) return false;
  return parseShareTextOrUrl(trimmed) !== null;
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)));
}

function normalizeImageUrl(raw: string, baseUrl: string): string | null {
  const cleaned = decodeHtmlEntities(raw.trim());
  if (!cleaned || cleaned.startsWith("data:")) return null;
  try {
    const resolved = new URL(cleaned, baseUrl);
    if (resolved.protocol === "http:" && resolved.hostname.includes("xhscdn.com")) {
      resolved.protocol = "https:";
    }
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") return null;
    return resolved.toString();
  } catch {
    return null;
  }
}

function htmlFragmentToCleanMarkdown(fragment: string): string {
  const cleaned = fragment
    .replace(/<(script|style|noscript|svg|nav|footer|header|iframe)[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|section|article|li|tr|blockquote)>/gi, "\n\n")
    .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_, lvl, inner) => {
      const hashes = "#".repeat(Math.min(4, Math.max(2, Number(lvl))));
      const txt = decodeHtmlEntities(inner.replace(/<[^>]+>/g, "")).trim();
      return txt ? `\n\n${hashes} ${txt}\n\n` : "";
    })
    .replace(/<li[^>]*>/gi, "- ")
    .replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, (_, code) => {
      const txt = decodeHtmlEntities(code.replace(/<[^>]+>/g, "")).trim();
      return txt ? `\n\n\`\`\`\n${txt}\n\`\`\`\n\n` : "";
    })
    .replace(/<[^>]+>/g, "");

  return decodeHtmlEntities(cleaned)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Zero-dependency HTML metadata +正文 + Xiaohongshu multi-image extractor.
 */
export function extractWebClipFromHtml(
  html: string,
  finalUrl: string,
  fallback?: { hintTitle?: string; hintBody?: string },
): ExtractedWebClip {
  const { sourceKind, domainLabel } = classifyUrlSource(finalUrl);
  const metaMap = new Map<string, string[]>();

  const metaTagRe = /<meta\s+[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = metaTagRe.exec(html)) !== null) {
    const tag = m[0];
    const keyMatch = /(?:property|name|itemprop)\s*=\s*["']([^"']+)["']/i.exec(tag);
    const valMatch = /content\s*=\s*["']([^"']*)["']/i.exec(tag);
    if (keyMatch && valMatch) {
      const k = keyMatch[1].toLowerCase().trim();
      const v = decodeHtmlEntities(valMatch[1]).trim();
      if (v) {
        const arr = metaMap.get(k) ?? [];
        arr.push(v);
        metaMap.set(k, arr);
      }
    }
  }

  const firstMeta = (...keys: string[]): string => {
    for (const k of keys) {
      const v = metaMap.get(k)?.[0];
      if (v) return v;
    }
    return "";
  };

  const titleTagMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const rawFetchedTitle = (
    firstMeta("og:title", "twitter:title") ||
    (titleTagMatch ? decodeHtmlEntities(titleTagMatch[1]).replace(/\s+/g, " ").trim() : "")
  )
    .replace(/\s*-\s*小红书$/, "")
    .trim();
  const isGenericShellTitle =
    !rawFetchedTitle ||
    /^(?:小红书(?:\s*[-—·]\s*你的生活兴趣社区)?|安全验证.*|验证码.*|登录.*|知乎\s*[-—]\s*有问题.*|微信公众平台)$/i.test(
      rawFetchedTitle,
    );
  const cleanTitle =
    (!isGenericShellTitle ? rawFetchedTitle : "") ||
    fallback?.hintTitle?.trim() ||
    rawFetchedTitle ||
    finalUrl;

  const author =
    firstMeta("author", "og:article:author", "article:author", "twitter:creator") ||
    (sourceKind === "wechat"
      ? decodeHtmlEntities(
          (/id=["']js_name["'][^>]*>([\s\S]*?)<\//i.exec(html)?.[1] ?? "").replace(/<[^>]+>/g, ""),
        ).trim()
      : "");

  const summary =
    firstMeta("og:description", "description", "twitter:description") ||
    fallback?.hintBody ||
    "";

  // Collect images (Xiaohongshu emits multiple `<meta name="og:image">` tags for multi-photo posts!)
  const imageSet = new Set<string>();
  for (const key of ["og:image", "twitter:image", "og:image:url"]) {
    for (const rawImg of metaMap.get(key) ?? []) {
      const norm = normalizeImageUrl(rawImg, finalUrl);
      if (norm) imageSet.add(norm);
    }
  }

  // Extract main article body for WeChat Official Accounts / blogs / docs
  let bodyMd = "";
  const wechatMatch = /<div[^>]+id=["']js_content["'][^>]*>([\s\S]*?)<\/div>\s*(?:<script|<\/div>)/i.exec(html);
  const articleMatch = /<article[^>]*>([\s\S]*?)<\/article>/i.exec(html);
  const mainMatch = /<main[^>]*>([\s\S]*?)<\/main>/i.exec(html);

  if (wechatMatch) {
    bodyMd = htmlFragmentToCleanMarkdown(wechatMatch[1]);
    // Also grab first few WeChat `data-src` images
    const wxImgRe = /data-src=["'](https?:\/\/[^"']+)["']/gi;
    let wm: RegExpExecArray | null;
    while ((wm = wxImgRe.exec(wechatMatch[1])) !== null && imageSet.size < 8) {
      const norm = normalizeImageUrl(wm[1], finalUrl);
      if (norm) imageSet.add(norm);
    }
  } else if (articleMatch) {
    bodyMd = htmlFragmentToCleanMarkdown(articleMatch[1]);
  } else if (mainMatch) {
    bodyMd = htmlFragmentToCleanMarkdown(mainMatch[1]);
  }

  // Combine summary + body cleanly (bounded so note JSON stays nimble)
  let contentMarkdown = "";
  if (summary && (!bodyMd || !bodyMd.includes(summary.slice(0, 32)))) {
    contentMarkdown = bodyMd ? `${summary}\n\n---\n\n${bodyMd}` : summary;
  } else {
    contentMarkdown = bodyMd || summary;
  }
  contentMarkdown = contentMarkdown.slice(0, 18_000).trim();

  return {
    url: finalUrl,
    finalUrl,
    sourceKind,
    domainLabel,
    title: cleanTitle || domainLabel,
    author,
    summary: summary.slice(0, 600),
    contentMarkdown,
    images: Array.from(imageSet).slice(0, 12),
    fetchedAt: Date.now(),
  };
}
