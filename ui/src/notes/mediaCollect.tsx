import { BookmarkPlus } from "lucide-react";
import { showAlert } from "../components/ui";
import { collectMediaAssetToNotes } from "./notesStore";

/** Lightweight entry point (zero BlockNote imports) for collecting images/videos into Notes. */
export async function collectMediaWithFeedback(
  kind: "image" | "video",
  src: string,
  name: string,
  mode: "inbox" | "active" = "inbox",
  caption?: string,
) {
  if (!src) return;
  try {
    const { targetNote, duplicate } = await collectMediaAssetToNotes(
      { kind, src, name, caption },
      mode,
    );
    const label = targetNote.title.trim() || "素材库";
    const kindLabel = kind === "video" ? "视频" : "图片";
    if (duplicate) {
      showAlert(`「${label}」中已收藏过此${kindLabel}`, "info");
    } else {
      showAlert(`已收藏${kindLabel}到「${label}」`, "success");
    }
  } catch (err) {
    showAlert(err instanceof Error ? err.message : String(err), "error");
  }
}

/** Subtle hover corner pill for collecting Markdown images into the Notes asset inbox. */
export function ImageCollectOverlay({
  src,
  name,
  alt,
}: {
  src: string | undefined;
  name: string;
  alt?: string;
}) {
  if (!src) return null;
  return (
    <button
      type="button"
      aria-label="收藏图片到素材库"
      title="收藏到「素材库」笔记"
      onMouseDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        void collectMediaWithFeedback("image", src, name, "inbox", alt);
      }}
      className="absolute end-2 top-5 z-10 inline-flex cursor-pointer items-center gap-1 rounded-md border border-border bg-background/90 px-1.5 py-0.5 text-[11px] font-medium text-text opacity-0 shadow-sm backdrop-blur-xs transition-opacity group-hover/mdimg:opacity-100 hover:bg-surface"
    >
      <BookmarkPlus size={12} />
      <span>素材</span>
    </button>
  );
}
