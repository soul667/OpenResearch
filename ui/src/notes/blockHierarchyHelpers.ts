import type { NoteBlockLike } from "./notesStore";

export interface BlockHierarchyInfo {
  depth: number;
  index: number;
  siblingCount: number;
  parentId: string | null;
  prevSiblingId: string | null;
  canIndent: boolean;
  canOutdent: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
}

function cloneBlockDeep(b: NoteBlockLike): NoteBlockLike {
  return {
    ...b,
    props: b.props ? { ...b.props } : undefined,
    children: Array.isArray(b.children) ? b.children.map(cloneBlockDeep) : [],
  };
}

/**
 * Inspects a block's exact nesting depth and available hierarchy moves (`Indent`, `Outdent`, `Up`, `Down`)
 * inside a BlockNote document tree — works deterministically even for `content: "none"` custom blocks!
 */
export function getBlockHierarchyInfo(
  blocks: readonly NoteBlockLike[],
  blockId: string,
): BlockHierarchyInfo | null {
  const visit = (
    list: readonly NoteBlockLike[],
    depth: number,
    parentId: string | null,
  ): BlockHierarchyInfo | null => {
    for (let i = 0; i < list.length; i++) {
      const cur = list[i];
      if (cur.id === blockId) {
        return {
          depth,
          index: i,
          siblingCount: list.length,
          parentId,
          prevSiblingId: i > 0 ? (list[i - 1].id ?? null) : null,
          canIndent: i > 0,
          canOutdent: depth > 0 && parentId !== null,
          canMoveUp: i > 0,
          canMoveDown: i < list.length - 1,
        };
      }
      if (Array.isArray(cur.children) && cur.children.length > 0) {
        const hit = visit(cur.children, depth + 1, cur.id ?? null);
        if (hit) return hit;
      }
    }
    return null;
  };
  return visit(blocks, 0, null);
}

/** Moves `blockId` into the end of its immediately preceding sibling's `children` (auto-expanding collapsed toggles/cards). */
export function indentBlockInTree(
  blocks: readonly NoteBlockLike[],
  blockId: string,
): { blocks: NoteBlockLike[]; changed: boolean; newParentId: string | null } {
  let changed = false;
  let newParentId: string | null = null;

  const rewrite = (list: readonly NoteBlockLike[]): NoteBlockLike[] => {
    const idx = list.findIndex((b) => b.id === blockId);
    if (idx > 0) {
      changed = true;
      const out = list.map(cloneBlockDeep);
      const [moving] = out.splice(idx, 1);
      const prev = out[idx - 1];
      newParentId = prev.id ?? null;
      const nextProps = prev.props ? { ...prev.props } : undefined;
      if (nextProps && "collapsed" in nextProps && nextProps.collapsed === true) {
        nextProps.collapsed = false;
      }
      out[idx - 1] = {
        ...prev,
        props: nextProps,
        children: [...(prev.children ?? []), moving],
      };
      return out;
    }
    return list.map((b) => {
      if (!Array.isArray(b.children) || b.children.length === 0) return cloneBlockDeep(b);
      const nextChildren = rewrite(b.children);
      return { ...cloneBlockDeep(b), children: nextChildren };
    });
  };

  const next = rewrite(blocks);
  return { blocks: changed ? next : blocks.map(cloneBlockDeep), changed, newParentId };
}

/** Lifts `blockId` out of its parent's `children` and inserts it immediately after its parent at `depth - 1`. */
export function outdentBlockInTree(
  blocks: readonly NoteBlockLike[],
  blockId: string,
): { blocks: NoteBlockLike[]; changed: boolean } {
  let changed = false;

  const rewrite = (list: readonly NoteBlockLike[]): NoteBlockLike[] => {
    const out: NoteBlockLike[] = [];
    for (const item of list) {
      const children = Array.isArray(item.children) ? item.children : [];
      const childIdx = children.findIndex((c) => c.id === blockId);
      if (childIdx !== -1) {
        changed = true;
        const clonedChildren = children.map(cloneBlockDeep);
        const [lifted] = clonedChildren.splice(childIdx, 1);
        // Any trailing siblings after `lifted` become children of `lifted` (standard Notion/outliner behavior)
        const trailing = clonedChildren.splice(childIdx);
        const liftedWithTrailing: NoteBlockLike =
          trailing.length > 0
            ? { ...lifted, children: [...(lifted.children ?? []), ...trailing] }
            : lifted;
        out.push({ ...cloneBlockDeep(item), children: clonedChildren }, liftedWithTrailing);
      } else if (children.length > 0) {
        out.push({ ...cloneBlockDeep(item), children: rewrite(children) });
      } else {
        out.push(cloneBlockDeep(item));
      }
    }
    return out;
  };

  const next = rewrite(blocks);
  return { blocks: changed ? next : blocks.map(cloneBlockDeep), changed };
}

/** Swaps `blockId` up or down among its siblings at the current nesting level. */
export function moveBlockInTree(
  blocks: readonly NoteBlockLike[],
  blockId: string,
  direction: "up" | "down",
): { blocks: NoteBlockLike[]; changed: boolean } {
  let changed = false;

  const rewrite = (list: readonly NoteBlockLike[]): NoteBlockLike[] => {
    const idx = list.findIndex((b) => b.id === blockId);
    if (idx !== -1) {
      const targetIdx = direction === "up" ? idx - 1 : idx + 1;
      if (targetIdx >= 0 && targetIdx < list.length) {
        changed = true;
        const out = list.map(cloneBlockDeep);
        const tmp = out[idx];
        out[idx] = out[targetIdx];
        out[targetIdx] = tmp;
        return out;
      }
      return list.map(cloneBlockDeep);
    }
    return list.map((b) =>
      Array.isArray(b.children) && b.children.length > 0
        ? { ...cloneBlockDeep(b), children: rewrite(b.children) }
        : cloneBlockDeep(b),
    );
  };

  const next = rewrite(blocks);
  return { blocks: changed ? next : blocks.map(cloneBlockDeep), changed };
}

export interface MinimalBlockTreeEditor {
  document: unknown[];
  replaceBlocks: (toRemove: never, replacements: never) => unknown;
}

export function applyBlockHierarchyAction(
  editor: MinimalBlockTreeEditor,
  blockId: string,
  action: "indent" | "outdent" | "up" | "down",
): boolean {
  const current = editor.document as unknown as NoteBlockLike[];
  const res =
    action === "indent"
      ? indentBlockInTree(current, blockId)
      : action === "outdent"
        ? outdentBlockInTree(current, blockId)
        : moveBlockInTree(current, blockId, action);
  if (!res.changed) return false;
  editor.replaceBlocks(editor.document as never, res.blocks as never);
  // If indenting under a closed BlockNote toggle (`data-show-children="false"`), auto-expand it so the block stays visible!
  if (action === "indent" && "newParentId" in res && typeof res.newParentId === "string" && typeof document !== "undefined") {
    const parentId = res.newParentId;
    window.requestAnimationFrame(() => {
      const parentOuter = document.querySelector<HTMLElement>(
        `.orx-notes-editor [data-id="${CSS.escape(parentId)}"]`,
      );
      const closedToggle = parentOuter?.querySelector<HTMLElement>(
        '[data-show-children="false"] > .bn-toggle-button, .bn-toggle-button[aria-expanded="false"]',
      );
      closedToggle?.click();
    });
  }
  return true;
}
