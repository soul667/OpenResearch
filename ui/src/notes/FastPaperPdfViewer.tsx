import { lazy, Suspense, useEffect, useState } from "react";
import { ExternalLink, Globe, Loader2 } from "lucide-react";
import { MediaToolbarSlot } from "../components/mediaToolbar";

let pdfPreviewImportPromise: Promise<{ default: typeof import("../components/PdfPreview").default }> | null =
  null;

function loadPdfPreviewModule() {
  if (!pdfPreviewImportPromise) {
    pdfPreviewImportPromise = import("../components/PdfPreview");
  }
  return pdfPreviewImportPromise;
}

const LazyPdfPreview = lazy(loadPdfPreviewModule);

const prefetchedPaperIds = new Set<string>();

export function normalizeCleanPaperId(rawId: string): string {
  return rawId.trim().replace(/v\d+$/i, "");
}

export function paperPdfLocalUrl(cleanId: string): string {
  return `/__notes/paper-pdf?id=${encodeURIComponent(cleanId)}`;
}

export function paperDirectExportPdfUrl(cleanId: string): string {
  return `https://export.arxiv.org/pdf/${encodeURIComponent(cleanId)}`;
}

export function paperArxivHtmlUrl(cleanId: string): string {
  return `https://arxiv.org/html/${encodeURIComponent(cleanId)}`;
}

/**
 * Speculatively warms both the PDF.js worker bundle AND the local multi-connection
 * disk cache (`/__notes/paper-pdf?id=...&warm=1`) on citation hover / card open,
 * turning subsequent `原文 PDF` clicks into <10ms local disk reads.
 */
export function prefetchPaperPdf(rawId: string): void {
  if (typeof window === "undefined") return;
  const cleanId = normalizeCleanPaperId(rawId);
  if (!cleanId) return;
  void loadPdfPreviewModule().catch(() => {});
  if (prefetchedPaperIds.has(cleanId)) return;
  prefetchedPaperIds.add(cleanId);
  void fetch(`${paperPdfLocalUrl(cleanId)}&warm=1`, {
    priority: "low",
  } as RequestInit).catch(() => {
    prefetchedPaperIds.delete(cleanId);
  });
}

export function FastPaperPdfViewer({
  paperId,
  title,
  hidden = false,
  className = "",
  style,
}: {
  paperId: string;
  title: string;
  hidden?: boolean;
  className?: string;
  style?: React.CSSProperties;
}) {
  const cleanId = normalizeCleanPaperId(paperId);
  const [toolbarEl, setToolbarEl] = useState<HTMLDivElement | null>(null);
  const [useFallbackIframe, setUseFallbackIframe] = useState(false);

  useEffect(() => {
    setUseFallbackIframe(false);
  }, [cleanId]);

  if (!cleanId) {
    return (
      <div
        hidden={hidden}
        style={style}
        className={`${hidden ? "hidden" : "flex"} items-center justify-center p-6 text-center text-xs text-muted ${className}`}
      >
        未识别到标准 arXiv 编号，无法加载 PDF
      </div>
    );
  }

  const localPdfUrl = paperPdfLocalUrl(cleanId);
  const fallbackPdfUrl = paperDirectExportPdfUrl(cleanId);
  const htmlFastUrl = paperArxivHtmlUrl(cleanId);

  return (
    <div
      hidden={hidden}
      style={style}
      className={`${hidden ? "hidden" : "flex"} min-h-0 flex-col overflow-hidden bg-surface/30 ${className}`}
    >
      {/* Compact PDF Controls Bar (receives PdfPreview page count, zoom, Fit-Width & Cmd+F search portal) */}
      <div className="flex min-h-8 shrink-0 flex-wrap items-center justify-between gap-1.5 border-b border-border-variant/70 bg-background/85 px-2 py-1 text-[11px]">
        <div ref={setToolbarEl} className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto" />
        <div className="flex shrink-0 items-center gap-1.5 text-subtext">
          <a
            href={htmlFastUrl}
            target="_blank"
            rel="noopener noreferrer"
            title="打开 arXiv 原生 HTML5 极速网页排版（约 80KB 秒开）"
            style={{ color: "inherit", textDecoration: "none" }}
            className="inline-flex h-6 items-center gap-1 rounded border border-border-variant bg-surface/60 px-1.5 text-[10.5px] hover:border-border hover:text-text"
          >
            <Globe size={10.5} />
            <span>HTML 版</span>
          </a>
          <a
            href={fallbackPdfUrl}
            target="_blank"
            rel="noopener noreferrer"
            title="新标签页直接打开原 PDF"
            style={{ color: "inherit", textDecoration: "none" }}
            className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[10.5px] hover:bg-surface hover:text-text"
          >
            <ExternalLink size={10.5} />
            <span>外部打开</span>
          </a>
        </div>
      </div>

      {useFallbackIframe ? (
        <iframe
          title={title || cleanId}
          src={fallbackPdfUrl}
          className="min-h-0 w-full flex-1 border-0"
        />
      ) : (
        <MediaToolbarSlot.Provider value={toolbarEl}>
          <Suspense
            fallback={
              <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 text-xs text-muted">
                <Loader2 size={15} className="animate-spin" />
                <span>正在多线程加速拉取并缓存 PDF…</span>
              </div>
            }
          >
            <LazyPdfPreview
              url={localPdfUrl}
              name={`${cleanId}.pdf`}
              download
              onError={() => setUseFallbackIframe(true)}
            />
          </Suspense>
        </MediaToolbarSlot.Provider>
      )}
    </div>
  );
}
