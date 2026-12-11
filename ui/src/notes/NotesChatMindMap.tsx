import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  applyNodeChanges,
  Background,
  BackgroundVariant,
  Handle,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeChange,
  type NodeProps,
  type ReactFlowInstance,
} from "@xyflow/react";
import { useQuery } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronRight,
  CornerDownLeft,
  ExternalLink,
  GitBranch,
  ListTree,
  Loader2,
  LocateFixed,
  MessagesSquare,
  Plus,
  X,
} from "lucide-react";
import type { ChatSession } from "../api";
import { showAlert } from "../components/ui";
import { activePath } from "../transcriptTree";
import { useWorkspace } from "../workspace";
import { extractMessageText, type SideChatTreeNode } from "./chatEmbedHelpers";

export type BranchGraphStyle = "outline" | "mindmap";

const BRANCH_STYLE_STORAGE_KEY = "openresearch-notes-branch-style";

interface MindNodeData extends Record<string, unknown> {
  sessionId: string;
  title: string;
  isRoot: boolean;
  busy: boolean;
  childCount: number;
  /** Every descendant below this node, shown as +N while the subtree is folded. */
  descendantCount: number;
  collapsed: boolean;
  expanded: boolean;
  selected: boolean;
  editable: boolean;
  onToggleExpand: (id: string) => void;
  onToggleCollapse: (id: string) => void;
  onOpenTranscript: (id: string) => void;
  onForkChild: (parentId: string, question?: string) => void;
  onOpenExternal: (id: string) => void;
}

type MindFlowNode = Node<MindNodeData, "mindNode">;

const MindMapBranchCard = memo(function MindMapBranchCard({ data }: NodeProps<MindFlowNode>) {
  const workspace = useWorkspace();
  const [quickAsk, setQuickAsk] = useState("");
  const [sending, setSending] = useState(false);

  const msgQuery = useQuery({
    ...workspace.queries.getChatMessagesQuery(data.sessionId),
    enabled: Boolean(data.expanded && data.sessionId),
    staleTime: 15_000,
  });

  const summary = useMemo(() => {
    if (!data.expanded) return null;
    const msgs = activePath(msgQuery.data?.messages ?? [], msgQuery.data?.activeLeafId ?? null);
    let lastUser = "";
    let lastAssistant = "";
    for (let i = msgs.length - 1; i >= 0; i--) {
      const txt = extractMessageText(msgs[i].parts).replace(/\s+/g, " ").trim();
      if (!txt) continue;
      if (!lastAssistant && msgs[i].role === "assistant") lastAssistant = txt;
      else if (!lastUser && msgs[i].role === "user") lastUser = txt;
      if (lastUser && lastAssistant) break;
    }
    return { count: msgs.length, lastUser, lastAssistant };
  }, [data.expanded, msgQuery.data]);

  const handleQuickReply = async () => {
    const q = quickAsk.trim();
    if (!q || sending) return;
    setSending(true);
    try {
      await workspace.api.sendChatMessage(data.sessionId, q, {});
      setQuickAsk("");
      void workspace.queries.refreshChatMessages(data.sessionId).catch(() => {});
    } catch (err) {
      showAlert(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      className={`group/mcard relative w-[224px] rounded-lg border transition-shadow select-none ${
        data.selected
          ? "border-text bg-background shadow-md"
          : data.isRoot
            ? "border-border-strong bg-surface/90 shadow-xs"
            : "border-border bg-background/95 shadow-2xs hover:border-border-strong"
      }`}
    >
      {!data.isRoot && <Handle type="target" position={Position.Left} />}

      {/* Node Header: Clickable to expand in-place on the 2D Mind-Map; Drag freely to reposition! */}
      <div className="flex items-center gap-1.5 px-2.5 py-1.5">
        <span
          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
            data.busy ? "animate-pulse bg-accent-green" : data.isRoot ? "bg-text" : "bg-muted"
          }`}
        />
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            data.onToggleExpand(data.sessionId);
          }}
          title="点击展开节点摘要与快捷分叉 · 按住可任意拖拽位置"
          className="nodrag min-w-0 flex-1 cursor-pointer truncate text-start text-[11.5px] font-medium text-text"
        >
          {data.title}
        </button>

        {data.childCount > 0 && (
          <button
            type="button"
            data-branch-fold={data.sessionId}
            aria-expanded={!data.collapsed}
            title={data.collapsed ? `展开 ${data.descendantCount} 个下级分支` : "折叠下级分支（只隐藏子级，不删除）"}
            onClick={(event) => {
              event.stopPropagation();
              data.onToggleCollapse(data.sessionId);
            }}
            className="nodrag flex h-5 shrink-0 cursor-pointer items-center gap-0.5 rounded px-1 font-mono text-[9.5px] text-muted hover:bg-panel hover:text-text"
          >
            {data.collapsed ? <ChevronRight size={10} /> : <ChevronDown size={10} />}
            <span>{data.collapsed ? `+${data.descendantCount}` : data.childCount}</span>
          </button>
        )}

        <div className="nodrag flex shrink-0 items-center gap-0.5">
          {!data.isRoot && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                data.onOpenTranscript(data.sessionId);
              }}
              title="展开完整分支对话"
              aria-label="展开分支对话"
              className={`flex h-5 w-5 cursor-pointer items-center justify-center rounded text-subtext hover:bg-panel hover:text-text ${
                data.selected ? "bg-panel text-text" : ""
              }`}
            >
              <MessagesSquare size={10} />
            </button>
          )}
          {data.editable && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                data.onForkChild(data.sessionId);
              }}
              title="从此节点向右继续分叉子对话"
              aria-label="创建子分支"
              className="flex h-5 w-5 cursor-pointer items-center justify-center rounded text-subtext hover:bg-panel hover:text-text"
            >
              <Plus size={11} />
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              data.onOpenExternal(data.sessionId);
            }}
            title="在主栏打开"
            aria-label="主栏打开"
            className="flex h-5 w-5 cursor-pointer items-center justify-center rounded text-muted opacity-0 group-hover/mcard:opacity-100 hover:bg-panel hover:text-text"
          >
            <ExternalLink size={10} />
          </button>
        </div>
      </div>

      {/* Expanded In-Canvas Mind-Map Preview + Quick Reply / Sub-Fork */}
      {data.expanded && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
          className="nodrag nowheel border-t border-border-variant/80 bg-surface/35 px-2.5 py-2 text-[11px]"
        >
          {msgQuery.isLoading ? (
            <div className="flex items-center gap-1.5 py-1 text-muted">
              <Loader2 size={11} className="animate-spin" />
              <span>加载中…</span>
            </div>
          ) : summary && (summary.lastUser || summary.lastAssistant) ? (
            <div className="flex flex-col gap-1">
              {summary.lastUser && (
                <div className="line-clamp-2 text-[10.5px] text-subtext">
                  <span className="font-mono text-muted">Q: </span>
                  {summary.lastUser}
                </div>
              )}
              {summary.lastAssistant && (
                <div className="line-clamp-3 border-s border-border-strong ps-1.5 text-[10.5px] leading-relaxed text-text">
                  {summary.lastAssistant}
                </div>
              )}
            </div>
          ) : (
            <div className="text-[10.5px] text-muted">空节点 · 可追问或向右分叉</div>
          )}

          {data.editable && (
            <div className="mt-1.5 flex items-center gap-1">
              <input
                value={quickAsk}
                onChange={(e) => setQuickAsk(e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void handleQuickReply();
                  }
                }}
                placeholder="追问或分叉新思路…"
                className="h-6 min-w-0 flex-1 rounded border border-border-variant bg-background px-1.5 text-[10.5px] text-text outline-none focus:border-border"
              />
              <button
                type="button"
                disabled={sending || !quickAsk.trim()}
                onClick={() => void handleQuickReply()}
                title="在此节点追问"
                className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded bg-text text-background disabled:opacity-35"
              >
                <CornerDownLeft size={10} />
              </button>
              <button
                type="button"
                onClick={() => {
                  const q = quickAsk.trim();
                  setQuickAsk("");
                  data.onForkChild(data.sessionId, q || undefined);
                }}
                title="带着输入问题向右分叉一个新子节点"
                className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded border border-border bg-background text-text hover:bg-panel"
              >
                <GitBranch size={10} />
              </button>
            </div>
          )}
        </div>
      )}

      <Handle type="source" position={Position.Right} />
    </div>
  );
});

const NODE_TYPES = { mindNode: MindMapBranchCard };

function countDescendants(node: SideChatTreeNode<ChatSession>): number {
  return node.children.reduce((total, child) => total + 1 + countDescendants(child), 0);
}

/**
 * Interactive 2D Mind-Map Canvas (`@xyflow/react`) for Multi-Level Side-Chat Branching:
 * - Hierarchical left-to-right layout (`Root -> Branch -> Sub-branch`) with smooth Bezier curves
 * - Draggable nodes (`nodesDraggable`), zoom/pan, fit-view
 * - Click any node to expand Q&A & fork further directly on the Mind-Map canvas
 */
export const NotesChatMindMap = memo(function NotesChatMindMap({
  rootSessionId,
  rootTitle,
  rootBusy,
  treeRoots,
  totalCount,
  selectedSideId,
  heightPx: _heightPx,
  editable,
  creatingBranch,
  onSelectSide,
  onCreateBranch,
  onReparentBranch,
  onClose,
  onOpenSession,
}: {
  rootSessionId: string;
  rootTitle: string;
  rootBusy: boolean;
  treeRoots: readonly SideChatTreeNode<ChatSession>[];
  totalCount: number;
  selectedSideId: string | null;
  heightPx: number;
  editable: boolean;
  creatingBranch: boolean;
  onSelectSide: (sessionId: string | null) => void;
  onCreateBranch: (parentSessionId: string, excerpt?: string, question?: string) => Promise<void>;
  onReparentBranch?: (sourceId: string, targetParentId: string) => void;
  onClose: () => void;
  onOpenSession: (sessionId: string) => void;
}) {
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const BRANCH_DRAG_MIME = "application/x-openresearch-chat-branch";
  const subtreeContains = useCallback(
    (roots: readonly SideChatTreeNode<ChatSession>[], ancestorId: string, targetId: string): boolean => {
      const findNode = (nodes: readonly SideChatTreeNode<ChatSession>[]): SideChatTreeNode<ChatSession> | null => {
        for (const n of nodes) {
          if (n.session.id === ancestorId) return n;
          const found = findNode(n.children);
          if (found) return found;
        }
        return null;
      };
      const hasDesc = (node: SideChatTreeNode<ChatSession>): boolean =>
        node.session.id === targetId || node.children.some(hasDesc);
      const start = findNode(roots);
      return start ? hasDesc(start) : false;
    },
    [],
  );
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  /** Folded forks: only their descendants disappear; the node and its transcript stay intact. */
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [graphStyle, setGraphStyle] = useState<BranchGraphStyle>(() => {
    try {
      const saved = localStorage.getItem(BRANCH_STYLE_STORAGE_KEY);
      if (saved === "outline" || saved === "mindmap") {
        return saved;
      }
    } catch {
      // ignore
    }
    return "outline";
  });
  const collapseKey = useMemo(() => [...collapsedIds].sort().join("|"), [collapsedIds]);
  const rootCollapsed = collapsedIds.has(rootSessionId);
  const manualPositionsRef = useRef<Record<string, { x: number; y: number }>>({});
  const [rfNodes, setRfNodes] = useState<MindFlowNode[]>([]);
  const [rfInstance, setRfInstance] = useState<ReactFlowInstance<MindFlowNode, Edge> | null>(null);

  const handleSelectStyle = useCallback(
    (next: BranchGraphStyle) => {
      manualPositionsRef.current = {};
      setGraphStyle(next);
      try {
        localStorage.setItem(BRANCH_STYLE_STORAGE_KEY, next);
      } catch {
        // ignore
      }
      if (next !== "outline" && rfInstance) {
        window.setTimeout(() => {
          void rfInstance.fitView({ padding: 0.18, maxZoom: 1.05, duration: 220 });
        }, 50);
      }
    },
    [rfInstance],
  );

  const toggleExpand = useCallback((id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleCollapse = useCallback((id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleOpenTranscript = useCallback(
    (id: string) => {
      onSelectSide(selectedSideId === id ? null : id);
    },
    [onSelectSide, selectedSideId],
  );

  const handleFork = useCallback(
    (parentId: string, question?: string) => {
      void onCreateBranch(parentId, undefined, question);
    },
    [onCreateBranch],
  );

  const { nodes, edges } = useMemo(() => {
    if (graphStyle !== "mindmap") {
      return { nodes: [] as MindFlowNode[], edges: [] as Edge[] };
    }
    const outNodes: MindFlowNode[] = [];
    const outEdges: Edge[] = [];

    const makeData = (
      sid: string,
      title: string,
      isRoot: boolean,
      busy: boolean,
      childCount: number,
      descendantCount: number,
    ): MindNodeData => ({
      sessionId: sid,
      title,
      isRoot,
      busy,
      childCount,
      descendantCount,
      collapsed: collapsedIds.has(sid),
      expanded: expandedIds.has(sid),
      selected: !isRoot && selectedSideId === sid,
      editable,
      onToggleExpand: toggleExpand,
      onToggleCollapse: toggleCollapse,
      onOpenTranscript: handleOpenTranscript,
      onForkChild: handleFork,
      onOpenExternal: onOpenSession,
    });

    // Left-to-Right Mind-Map (`mindmap`)
    const X_GAP = 268;
    let leafCursorY = 0;

    const placeSubtree = (node: SideChatTreeNode<ChatSession>, depth: number): number => {
      const sid = node.session.id;
      const isExp = expandedIds.has(sid);
      const isCollapsed = collapsedIds.has(sid);
      const slotH = isExp ? 176 : 58;
      // A folded fork keeps its own card and drops only the descendants below it.
      const visibleChildren = isCollapsed ? [] : node.children;
      let centerY: number;

      if (visibleChildren.length === 0) {
        centerY = leafCursorY + slotH / 2;
        leafCursorY += slotH;
      } else {
        const childCenters = visibleChildren.map((c) => placeSubtree(c, depth + 1));
        centerY = (childCenters[0] + childCenters[childCenters.length - 1]) / 2;
        leafCursorY = Math.max(leafCursorY, centerY + slotH / 2);
      }

      const autoPos = { x: depth * X_GAP, y: centerY - 20 };
      const pos = manualPositionsRef.current[sid] ?? autoPos;

      outNodes.push({
        id: sid,
        type: "mindNode",
        position: pos,
        data: makeData(
          sid,
          node.session.title?.trim() || `分支 ${sid.slice(0, 6)}`,
          false,
          Boolean(node.session.busy),
          node.children.length,
          countDescendants(node),
        ),
      });

      for (const child of visibleChildren) {
        outEdges.push({
          id: `e-${sid}-${child.session.id}`,
          source: sid,
          target: child.session.id,
          type: "default",
          style: { stroke: "var(--border-strong, var(--border))", strokeWidth: 1.3 },
        });
      }
      return centerY;
    };

    const rootChildCenters = rootCollapsed ? [] : treeRoots.map((r) => placeSubtree(r, 1));
    const rootCenterY =
      rootChildCenters.length > 0
        ? (rootChildCenters[0] + rootChildCenters[rootChildCenters.length - 1]) / 2
        : 60;

    const rootPos = manualPositionsRef.current[rootSessionId] ?? { x: 0, y: rootCenterY - 20 };
    outNodes.unshift({
      id: rootSessionId,
      type: "mindNode",
      position: rootPos,
      data: makeData(
        rootSessionId,
        rootTitle || "主对话",
        true,
        rootBusy,
        treeRoots.length,
        treeRoots.reduce((total, root) => total + 1 + countDescendants(root), 0),
      ),
    });

    if (!rootCollapsed) {
      for (const r of treeRoots) {
        outEdges.push({
          id: `e-${rootSessionId}-${r.session.id}`,
          source: rootSessionId,
          target: r.session.id,
          type: "default",
          style: { stroke: "var(--border-strong, var(--border))", strokeWidth: 1.4 },
        });
      }
    }

    return { nodes: outNodes, edges: outEdges };
  }, [
    collapsedIds,
    editable,
    expandedIds,
    graphStyle,
    handleFork,
    handleOpenTranscript,
    onOpenSession,
    rootBusy,
    rootSessionId,
    rootTitle,
    selectedSideId,
    toggleCollapse,
    toggleExpand,
    treeRoots,
  ]);

  useEffect(() => {
    setRfNodes(nodes);
  }, [nodes]);

  // Fit graph cleanly when branch count changes
  useEffect(() => {
    if (!rfInstance) return;
    const t = window.setTimeout(() => {
      void rfInstance.fitView({ padding: 0.18, maxZoom: 1.05, duration: 180 });
    }, 60);
    return () => window.clearTimeout(t);
  }, [collapseKey, rfInstance, totalCount]);

  // Update only dragged node coordinates at 60fps without re-running recursive tree layout!
  const handleNodesChange = useCallback((changes: NodeChange<MindFlowNode>[]) => {
    for (const ch of changes) {
      if (ch.type === "position" && ch.position) {
        manualPositionsRef.current[ch.id] = ch.position;
      }
    }
    setRfNodes((cur) => applyNodeChanges(changes, cur));
  }, []);

  return (
    <div
      style={{ height: "100%" }}
      className="orx-mindmap-flow relative flex h-full min-h-0 w-full min-w-0 shrink-0 flex-col overflow-hidden border-t border-border-variant bg-canvas/60 @[600px]/chatembed:w-auto @[600px]/chatembed:min-w-[240px] @[600px]/chatembed:flex-1 @[600px]/chatembed:shrink @[600px]/chatembed:border-s @[600px]/chatembed:border-t-0"
    >
      {/* Minimal Icon-Only Floating Corner Toolbar */}
      <div className="pointer-events-none absolute inset-x-2 top-2 z-20 flex items-center justify-between">
        <span className="pointer-events-auto inline-flex items-center gap-1 rounded-md border border-border-variant bg-background/90 px-2 py-0.5 font-mono text-[10.5px] text-subtext shadow-2xs backdrop-blur-xs">
          <GitBranch size={11} />
          <span>{totalCount}</span>
        </span>

        <div className="pointer-events-auto flex items-center gap-0.5 rounded-md border border-border-variant bg-background/90 p-0.5 shadow-2xs backdrop-blur-xs">
          {/* 2-Mode Branch Switcher (`列表` 默认 · `思维导图` 可选) */}
          {(
            [
              { id: "outline", icon: ListTree, title: "分支列表（默认）" },
              { id: "mindmap", icon: GitBranch, title: "思维导图（可选）" },
            ] as const
          ).map((st) => {
            const Icon = st.icon;
            const active = graphStyle === st.id;
            return (
              <button
                key={st.id}
                type="button"
                onClick={() => handleSelectStyle(st.id)}
                title={st.title}
                aria-label={st.title}
                aria-pressed={active}
                className={`flex h-5.5 w-5.5 cursor-pointer items-center justify-center rounded transition-colors ${
                  active
                    ? "bg-text text-background"
                    : "text-subtext hover:bg-surface hover:text-text"
                }`}
              >
                <Icon size={11} />
              </button>
            );
          })}

          <span className="mx-0.5 h-3.5 w-px bg-border-variant" />

          {editable && (
            <button
              type="button"
              disabled={creatingBranch}
              onClick={() => void onCreateBranch(selectedSideId ?? rootSessionId)}
              title="新建思维导图分支"
              aria-label="新建侧边分支"
              className="flex h-5.5 w-5.5 cursor-pointer items-center justify-center rounded text-subtext hover:bg-surface hover:text-text disabled:opacity-45"
            >
              {creatingBranch ? <Loader2 size={11} className="animate-spin" /> : <Plus size={12} />}
            </button>
          )}
          {graphStyle !== "outline" && (
            <button
              type="button"
              onClick={() => {
                manualPositionsRef.current = {};
                setRfNodes(nodes);
                void rfInstance?.fitView({ padding: 0.18, maxZoom: 1.05, duration: 200 });
              }}
              title="居中自适应全部导图节点"
              aria-label="自适应导图视野"
              className="flex h-5.5 w-5.5 cursor-pointer items-center justify-center rounded text-subtext hover:bg-surface hover:text-text"
            >
              <LocateFixed size={11} />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            title="收起思维导图"
            aria-label="收起侧边导图"
            className="flex h-5.5 w-5.5 cursor-pointer items-center justify-center rounded text-muted hover:bg-surface hover:text-text"
          >
            <X size={12} />
          </button>
        </div>
      </div>

      {graphStyle === "outline" ? (
        <div className="flex h-full flex-col gap-0.5 overflow-y-auto px-3 pb-3 pt-9 text-xs">
          <div
            onDragOver={(e) => {
              if (!onReparentBranch || !e.dataTransfer.types.includes(BRANCH_DRAG_MIME)) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              if (dragOverId !== rootSessionId) setDragOverId(rootSessionId);
            }}
            onDragLeave={(e) => {
              const next = e.relatedTarget;
              if (next instanceof Node && e.currentTarget.contains(next)) return;
              if (dragOverId === rootSessionId) setDragOverId(null);
            }}
            onDrop={(e) => {
              setDragOverId(null);
              const sourceId = e.dataTransfer.getData(BRANCH_DRAG_MIME);
              if (!sourceId || !onReparentBranch) return;
              e.preventDefault();
              onReparentBranch(sourceId, rootSessionId);
            }}
            className={`group/root mb-1 flex min-w-0 items-center gap-1.5 rounded px-1 py-0.5 text-[10.5px] text-muted transition-colors ${
              dragOverId === rootSessionId ? "bg-surface ring-1 ring-focus" : ""
            }`}
          >
            {totalCount > 0 ? (
              <button
                type="button"
                data-branch-fold={rootSessionId}
                aria-expanded={!rootCollapsed}
                title={rootCollapsed ? `展开 ${totalCount} 个下级分支` : "折叠全部下级分支（只隐藏，不删除）"}
                onClick={() => toggleCollapse(rootSessionId)}
                className="flex h-4.5 w-4.5 shrink-0 cursor-pointer items-center justify-center rounded text-muted hover:bg-surface hover:text-text"
              >
                {rootCollapsed ? <ChevronRight size={10.5} /> : <ChevronDown size={10.5} />}
              </button>
            ) : <span className="h-4.5 w-4.5 shrink-0" />}
            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${rootBusy ? "animate-pulse bg-accent-green" : "bg-border-strong"}`} />
            <span className="shrink-0 font-medium text-subtext">主对话</span>
            {rootCollapsed && <span className="shrink-0 font-mono text-muted">+{totalCount}</span>}
            <span aria-hidden className="min-w-2 flex-1 border-t border-border-variant/50" />
            {editable && (
              <button
                type="button"
                onClick={() => void onCreateBranch(rootSessionId)}
                title="从主对话新建分支"
                aria-label="从主对话新建分支"
                className="flex h-4.5 w-4.5 shrink-0 cursor-pointer items-center justify-center rounded text-muted opacity-0 transition-opacity hover:bg-surface hover:text-text group-hover/root:opacity-100 focus-visible:opacity-100"
              >
                <Plus size={10.5} />
              </button>
            )}
          </div>
          {totalCount === 0 && (
            <div className="rounded-md border border-dashed border-border-variant/70 px-2.5 py-3 text-center text-[10.5px] text-muted">
              还没有分支。点右上角 + 从当前对话分叉。
            </div>
          )}
          {(() => {
            const renderOutlineRows = (
              items: readonly SideChatTreeNode<ChatSession>[],
              depth: number,
            ): React.ReactNode =>
              items.map((item, idx) => {
                const sid = item.session.id;
                const isSelected = selectedSideId === sid;
                const isLast = idx === items.length - 1;
                const isCollapsed = collapsedIds.has(sid);
                const descendants = countDescendants(item);
                return (
                  <div key={sid} className="flex flex-col">
                    <div
                      draggable={Boolean(onReparentBranch)}
                      onDragStart={(e) => {
                        if (!onReparentBranch) return;
                        e.stopPropagation();
                        e.dataTransfer.setData(BRANCH_DRAG_MIME, sid);
                        e.dataTransfer.effectAllowed = "move";
                      }}
                      onDragOver={(e) => {
                        if (!onReparentBranch || !e.dataTransfer.types.includes(BRANCH_DRAG_MIME)) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = "move";
                        if (dragOverId !== sid) setDragOverId(sid);
                      }}
                      onDragLeave={(e) => {
                        const next = e.relatedTarget;
                        if (next instanceof Node && e.currentTarget.contains(next)) return;
                        if (dragOverId === sid) setDragOverId(null);
                      }}
                      onDrop={(e) => {
                        setDragOverId(null);
                        const sourceId = e.dataTransfer.getData(BRANCH_DRAG_MIME);
                        if (!sourceId || !onReparentBranch || sourceId === sid) return;
                        if (subtreeContains(treeRoots, sourceId, sid)) return;
                        e.preventDefault();
                        onReparentBranch(sourceId, sid);
                      }}
                      onDragEnd={() => setDragOverId(null)}
                      style={{ paddingInlineStart: `${depth * 14 + 6}px` }}
                      className={`group/orow flex items-center gap-1.5 rounded-md py-1 pe-1.5 transition-colors ${
                        dragOverId === sid
                          ? "bg-surface ring-1 ring-focus text-text"
                          : isSelected
                            ? "bg-panel font-medium text-text"
                            : "text-subtext hover:bg-surface/80 hover:text-text"
                      }`}
                    >
                      {item.children.length > 0 ? (
                        <button
                          type="button"
                          data-branch-fold={sid}
                          aria-expanded={!isCollapsed}
                          title={isCollapsed ? `展开 ${descendants} 个下级分支` : "折叠下级分支（只隐藏，不删除）"}
                          onClick={() => toggleCollapse(sid)}
                          className="flex h-4.5 w-4.5 shrink-0 cursor-pointer items-center justify-center rounded text-muted hover:bg-surface hover:text-text"
                        >
                          {isCollapsed ? <ChevronRight size={10} /> : <ChevronDown size={10} />}
                        </button>
                      ) : <span className="h-4.5 w-4.5 shrink-0" />}
                      <span className="font-mono text-[10px] text-muted select-none">
                        {isLast ? "└─" : "├─"}
                      </span>
                      <span
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                          item.session.busy ? "animate-pulse bg-accent-green" : "bg-muted"
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => handleOpenTranscript(sid)}
                        className="min-w-0 flex-1 cursor-pointer truncate text-start text-[11.5px]"
                      >
                        {item.session.title?.trim() || `分支 ${sid.slice(0, 6)}`}
                      </button>
                      {isCollapsed && (
                        <span className="shrink-0 rounded bg-surface px-1 py-0.2 font-mono text-[9.5px] text-muted">+{descendants}</span>
                      )}
                      <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/orow:opacity-100">
                        {editable && (
                          <button
                            type="button"
                            onClick={() => void onCreateBranch(sid)}
                            title="继续分叉子对话"
                            className="flex h-5 w-5 cursor-pointer items-center justify-center rounded text-subtext hover:bg-background hover:text-text"
                          >
                            <Plus size={10.5} />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onOpenSession(sid)}
                          title="在主栏打开"
                          className="flex h-5 w-5 cursor-pointer items-center justify-center rounded text-muted hover:bg-background hover:text-text"
                        >
                          <ExternalLink size={10} />
                        </button>
                      </div>
                    </div>
                    {!isCollapsed && item.children.length > 0 && renderOutlineRows(item.children, depth + 1)}
                  </div>
                );
              });
            return treeRoots.length > 0 ? (
              rootCollapsed ? (
                <div className="rounded-md border border-dashed border-border-variant/70 px-2.5 py-3 text-center text-[10.5px] text-muted">
                  已折叠 {totalCount} 个下级分支 · 点主对话左侧箭头展开
                </div>
              ) : renderOutlineRows(treeRoots, 0)
            ) : (
              <div className="py-6 text-center text-[11px] text-muted">
                暂无子分支 · 点击右上角「+」或在对话中选中文本一键分叉
              </div>
            );
          })()}
        </div>
      ) : (
        <ReactFlow
          nodes={rfNodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          onInit={setRfInstance}
          onNodesChange={handleNodesChange}
          nodesDraggable
          nodesConnectable={false}
          elementsSelectable={false}
          fitView
          fitViewOptions={{ padding: 0.18, maxZoom: 1.05 }}
          minZoom={0.28}
          maxZoom={1.5}
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} gap={16} size={1} color="var(--border)" />
        </ReactFlow>
      )}
    </div>
  );
});
