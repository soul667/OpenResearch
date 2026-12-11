import type React from "react";

/**
 * Pure-CSS centered width style supporting BOTH narrowing (`< column width`)
 * AND LaTeX `figure*` wide breakout (`> column width` up to the pane width)
 * without `transform` (preserving `position: fixed` descendants).
 */
export function centeredResizableWidthStyle(widthPx: number): React.CSSProperties | undefined {
  if (!widthPx || widthPx <= 0) return undefined;
  const clampedExpr = `min(${Math.round(widthPx)}px, calc(100vw - 88px))`;
  return {
    width: clampedExpr,
    maxWidth: "none",
    marginLeft: `calc(50% - (${clampedExpr}) / 2)`,
  };
}

export function startSymmetricalResize(opts: {
  event: React.PointerEvent<HTMLElement>;
  boxEl: HTMLElement | null;
  axis: "left" | "right" | "height" | "corner-right" | "corner-left";
  minWidth?: number;
  minHeight?: number;
  maxHeight?: number;
  initialHeight?: number;
  onWidthPreview?: (w: number) => void;
  onHeightPreview?: (h: number) => void;
  onCommit: (res: { widthPx?: number; heightPx?: number; maxWidthPx: number }) => void;
}) {
  const {
    event,
    boxEl,
    axis,
    minWidth = 220,
    minHeight = 160,
    maxHeight = 1100,
    initialHeight = 360,
    onWidthPreview,
    onHeightPreview,
    onCommit,
  } = opts;
  if (!boxEl) return;
  event.preventDefault();
  event.stopPropagation();
  const handleEl = event.currentTarget;
  const pointerId = event.pointerId;
  try {
    handleEl.setPointerCapture(pointerId);
  } catch {}
  const prevUserSelect = document.body.style.userSelect;
  const prevCursor = document.body.style.cursor;
  document.body.style.userSelect = "none";
  document.body.style.cursor = axis === "height" ? "ns-resize" : "ew-resize";

  const startX = event.clientX;
  const startY = event.clientY;
  const startW = boxEl.getBoundingClientRect().width;
  const startH = initialHeight;

  const scrollViewport = boxEl.closest<HTMLElement>("[data-notes-scroll-viewport]");
  const scrollCanvas = boxEl.closest<HTMLElement>("[data-notes-scroll-canvas]");
  const colW = boxEl.parentElement?.getBoundingClientRect().width ?? startW;
  const viewportW = scrollViewport ? scrollViewport.clientWidth - 64 : colW;
  const maxW = Math.max(colW, viewportW, 320);

  // Hold scrollHeight cushion during vertical resize so shrinking a bottom block NEVER shifts its top downward!
  const touchesHeight = axis === "height" || axis === "corner-right" || axis === "corner-left";
  const touchesWidth = axis === "left" || axis === "right" || axis === "corner-right" || axis === "corner-left";
  const prevMinHeight = scrollCanvas?.style.minHeight ?? "";
  if (touchesHeight && scrollCanvas) {
    scrollCanvas.style.minHeight = `${scrollCanvas.scrollHeight + 700}px`;
  }

  let latestW = Math.round(startW);
  let latestH = Math.round(startH);
  if (touchesWidth) onWidthPreview?.(latestW);
  if (touchesHeight) onHeightPreview?.(latestH);

  const onMove = (e: PointerEvent) => {
    if (touchesWidth) {
      const sign = axis === "left" || axis === "corner-left" ? -1 : 1;
      const dx = (e.clientX - startX) * sign;
      // Symmetrical centered resize (`* 2`) keeps the grabbed edge 1:1 under the cursor!
      latestW = Math.round(Math.min(maxW, Math.max(minWidth, startW + dx * 2)));
      onWidthPreview?.(latestW);
    }
    if (touchesHeight) {
      const dy = e.clientY - startY;
      latestH = Math.round(Math.min(maxHeight, Math.max(minHeight, startH + dy)));
      onHeightPreview?.(latestH);
    }
  };

  const onUp = () => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
    try {
      if (handleEl.hasPointerCapture(pointerId)) {
        handleEl.releasePointerCapture(pointerId);
      }
    } catch {}
    document.body.style.userSelect = prevUserSelect;
    document.body.style.cursor = prevCursor;
    if (touchesHeight && scrollCanvas) {
      scrollCanvas.style.minHeight = prevMinHeight;
    }
    onCommit({
      widthPx: touchesWidth ? latestW : undefined,
      heightPx: touchesHeight ? latestH : undefined,
      maxWidthPx: colW,
    });
  };

  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onUp);
}
