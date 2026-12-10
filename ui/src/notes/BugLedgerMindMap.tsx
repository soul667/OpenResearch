import { createContext, memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  applyNodeChanges, Background, Handle, Position, ReactFlow,
  type Edge, type Node, type NodeProps, type ReactFlowInstance,
} from "@xyflow/react";
import { Copy, GitBranchPlus, LocateFixed, Minus, PanelRight, Plus, Target } from "lucide-react";
import {
  BUG_PRIORITIES, buildBugMindMapGraph, navigateBugMindMap, nextBugWorkflowStatus, summarizeBugTags,
  type BugFilters, type BugIssue, type BugMindMapGraph, type BugMindMapNodeSpec, type BugPriority, type BugStatus, type BugViewState,
} from "./bugLedgerModel";

interface MindMapProps {
  issues: BugIssue[];
  filters: BugFilters;
  filtering: boolean;
  viewState: BugViewState;
  activeRootId: string | null;
  roots: BugIssue[];
  selectedId: string | null;
  foldedIds: ReadonlySet<string>;
  editable: boolean;
  onChangeViewState: (patch: Partial<BugViewState>) => void;
  onFocusRoot: (id: string) => void;
  onSelect: (spec: BugMindMapNodeSpec) => void;
  onCreateRoot: () => void;
  onAddChild: (spec: BugMindMapNodeSpec) => void;
  onChangeStatus: (id: string, status: BugStatus) => void;
  onCopy: (issue: BugIssue) => void;
  onToggleFold: (id: string) => void;
  onToggleTagFilter?: (tag: string | null) => void;
  onClearFilters: () => void;
}

type TaskNode = Node<{ spec: BugMindMapNodeSpec }, "taskCard">;
const CardContext = createContext<(MindMapProps & { stats: BugMindMapGraph["stats"] }) | null>(null);

const statusTone: Record<BugStatus, string> = {
  待处理: "bg-surface text-subtext border-border-variant",
  进行中: "bg-accent-blue-subtle text-accent-blue border-accent-blue-border",
  已修复: "bg-accent-green-subtle text-ink-green border-border-variant",
  已归档: "bg-surface text-muted border-border-variant",
};
const statusDot: Record<BugStatus, string> = {
  待处理: "bg-muted",
  进行中: "bg-accent-blue",
  已修复: "bg-accent-green",
  已归档: "bg-border-strong",
};
const priorityTone: Record<BugPriority, string> = {
  urgent: "text-ink-red bg-accent-red-subtle",
  high: "text-ink-amber bg-accent-amber-subtle",
  normal: "text-subtext bg-surface",
  low: "text-muted bg-surface",
};
const focusRing = "focus-visible:outline-2 focus-visible:outline-focus";
const iconButton = `grid size-5 cursor-pointer place-items-center rounded text-muted hover:bg-surface hover:text-text ${focusRing}`;
const chip = `shrink-0 cursor-pointer whitespace-nowrap rounded-md px-2 py-1 text-2xs ${focusRing}`;
const chipTone = (active: boolean) => active ? "bg-text text-background" : "text-subtext hover:bg-surface hover:text-text";

const TaskCard = memo(function TaskCard({ data: { spec } }: NodeProps<TaskNode>) {
  const actions = useContext(CardContext);
  if (!actions) return null;
  const { editable, filtering, filters, stats, viewState } = actions;
  const selected = actions.selectedId === spec.id;
  const statusPill = `inline-flex h-5 items-center gap-1 rounded-full border px-1.5 text-2xs font-medium ${statusTone[spec.status]}`;
  const statusLabel = <><span aria-hidden="true" className={`size-1.5 rounded-full ${statusDot[spec.status]}`} />{spec.status}</>;

  if (spec.kind === "hub") {
    const { totalVisibleTasks: total, fixedTasks: fixed, inProgressTasks, openTasks } = stats;
    const percent = Math.round((fixed / Math.max(1, total)) * 100);
    return (
      <div data-mindmap-hub className="w-[216px] rounded-xl border border-border-strong bg-panel px-3 py-2.5 shadow-popover">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-text">任务总图</h3>
          <span className="font-mono text-menu font-semibold text-ink-green">{percent}%</span>
        </div>
        <div role="progressbar" aria-label="任务完成率" aria-valuenow={percent} className="mt-2 h-1.5 overflow-hidden rounded-full bg-border">
          <div className="h-full rounded-full bg-accent-green" style={{ width: `${percent}%` }} />
        </div>
        <p className="mt-2 text-xs text-subtext">已修复 <b className="text-ink-green">{fixed}</b> / 总计 {total}</p>
        <p className="mt-1 flex gap-3 text-2xs text-subtext"><span>进行中 {inProgressTasks}</span><span>待处理 {Math.max(0, openTasks - inProgressTasks)}</span></p>
        {editable && (
          <button type="button" data-mindmap-create-root className={`nodrag mt-2 flex w-full cursor-pointer items-center justify-center gap-1 rounded-md border border-border bg-background py-1.5 text-xs font-medium text-text hover:bg-surface ${focusRing}`}
            onClick={(event) => { event.stopPropagation(); actions.onCreateRoot(); }}>
            <Plus size={12} aria-hidden="true" />新建主任务
          </button>
        )}
        <Handle type="source" position={Position.Right} />
      </div>
    );
  }

  const dimmed = viewState.spotlightOpen && !spec.onOpenPath;
  const tone = selected ? "border-text bg-background shadow-dropdown" : !spec.matched
    ? "border-dashed border-border bg-surface/50" : "border-border bg-background shadow-control-subtle hover:border-border-strong";
  const progress = Math.round((spec.fixedSubtreeCount / Math.max(1, spec.totalSubtreeCount)) * 100);
  const issue = spec.issue;
  return (
    <div data-mindmap-node={spec.id} data-matched={spec.matched ? "true" : "false"} data-selected={selected ? "true" : undefined}
      className={`group/task w-[238px] rounded-xl border px-2.5 py-2 motion-safe:transition-[border-color,box-shadow,opacity] ${tone} ${dimmed ? "opacity-45" : !selected && !spec.matched ? "opacity-70" : ""}`}>
      <Handle type="target" position={Position.Left} />
      <div className="flex items-center gap-1.5">
        {editable ? (
          <button type="button" data-mindmap-cycle-status={spec.id} title={`切换为${nextBugWorkflowStatus(spec.status)}`}
            className={`nodrag cursor-pointer hover:opacity-80 ${statusPill} ${focusRing}`}
            onClick={(event) => { event.stopPropagation(); actions.onChangeStatus(spec.id, nextBugWorkflowStatus(spec.status)); }}>
            {statusLabel}
          </button>
        ) : <span className={statusPill}>{statusLabel}</span>}
        {spec.priority && <span className={`rounded px-1.5 py-1 text-2xs ${priorityTone[spec.priority]}`}>{BUG_PRIORITIES.find(([value]) => value === spec.priority)?.[1]}</span>}
        <div className={`nodrag ms-auto flex items-center gap-0.5 ${selected ? "" : "pointer-fine:opacity-0 group-hover/task:opacity-100 focus-within:opacity-100"}`}>
          {issue && <button type="button" data-mindmap-copy={spec.id} title="复制给 Agent" aria-label="复制给 Agent" className={iconButton}
            onClick={(event) => { event.stopPropagation(); actions.onCopy(issue); }}><Copy size={12} /></button>}
          {editable && <button type="button" data-mindmap-add-child={spec.id} title={`为「${spec.title}」新建分支`} aria-label={`为「${spec.title}」新建分支`} className={iconButton}
            onClick={(event) => { event.stopPropagation(); actions.onAddChild(spec); }}><GitBranchPlus size={13} /></button>}
        </div>
      </div>
      <button type="button" title={spec.title} className={`mt-1 line-clamp-2 w-full cursor-pointer rounded text-start text-xs font-medium text-text ${focusRing}`}>
        {spec.title}
      </button>
      {spec.tags.length > 0 && (
        <div className="nowheel mt-1.5 flex gap-1 overflow-x-auto">
          {spec.tags.map((tag) => {
            const active = filters.tags?.includes(tag) ?? false;
            return <button key={tag} type="button" data-mindmap-node-tag={tag} aria-pressed={active} title={`#${tag}`} className={`nodrag max-w-32 shrink-0 cursor-pointer truncate rounded-full px-1.5 py-1 text-2xs ${focusRing} ${active ? "bg-text text-background" : "bg-surface text-subtext hover:text-text"}`}
              onClick={(event) => { event.stopPropagation(); actions.onToggleTagFilter?.(tag); }}>#{tag}</button>;
          })}
        </div>
      )}
      {(spec.totalSubtreeCount > 0 || spec.visibleChildCount > 0) && (
        <div className="mt-1.5 flex min-h-4 items-center gap-1.5">
          <div aria-hidden="true" className="h-1 flex-1 overflow-hidden rounded-full bg-border"><div className="h-full rounded-full bg-accent-green" style={{ width: `${progress}%` }} /></div>
          <span className="font-mono text-2xs text-muted" title="已修复 / 子任务总计">{spec.fixedSubtreeCount}/{spec.totalSubtreeCount}</span>
          {spec.visibleChildCount > 0 && !filtering && (
            <button type="button" data-mindmap-fold={spec.id} aria-expanded={!spec.folded} aria-label={spec.folded ? `展开 ${spec.hiddenDescendantCount} 个子任务` : "收起子任务"}
              className={`nodrag cursor-pointer rounded-full bg-surface px-1.5 py-1 text-2xs text-subtext hover:text-text ${focusRing}`}
              onClick={(event) => { event.stopPropagation(); actions.onToggleFold(spec.id); }}>{spec.folded ? `+${spec.hiddenDescendantCount}` : "收起"}</button>
          )}
        </div>
      )}
      <Handle type="source" position={Position.Right} />
    </div>
  );
});

const nodeTypes = { taskCard: TaskCard };
const fitOptions = { padding: 0.18, maxZoom: 1.08, duration: 180 };
const MIN_ZOOM = 0.15;
const MAX_ZOOM = 2;
const ZOOM_STEP = 1.25;
const nodeOrigin: [number, number] = [0, 0.5];
const directions = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" } as const;

export default function BugLedgerMindMap(props: MindMapProps) {
  const { issues, filters, filtering, viewState, activeRootId, foldedIds, selectedId } = props;
  const { scope, spotlightOpen, inspectorOpen } = viewState;
  // Leave room for a two-line title, the tag strip, and subtree controls in the same card.
  const graph = useMemo(() => buildBugMindMapGraph(issues, filters, {
    scope, focusedRootId: activeRootId, foldedIds, filtering, nodeSlotHeight: 124,
  }), [issues, filters, scope, activeRootId, foldedIds, filtering]);
  const focusedRoot = scope === "focused" ? graph.focusedRootId : null;
  const filterKey = JSON.stringify(filters);
  const tagCounts = useMemo(() => summarizeBugTags(issues), [issues]);
  const manualPositionsRef = useRef(new Map<string, TaskNode["position"]>());
  const previousScope = useRef(scope);
  const canvasRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const [nodes, setNodes] = useState<TaskNode[]>([]);
  const [rfInstance, setRfInstance] = useState<ReactFlowInstance<TaskNode, Edge> | null>(null);
  const [layoutRevision, setLayoutRevision] = useState(0);
  const [zoom, setZoom] = useState(1);

  function applyZoom(next: number, duration = 120) {
    const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
    setZoom(clamped);
    void rfInstance?.zoomTo(clamped, { duration });
  }

  useLayoutEffect(() => {
    if (previousScope.current !== scope) {
      manualPositionsRef.current.clear();
      previousScope.current = scope;
    }
    const positions = manualPositionsRef.current;
    setNodes((current) => {
      const previous = new Map(current.map((node) => [node.id, node]));
      return graph.nodes.map((spec) => ({
        ...previous.get(spec.id), id: spec.id, type: "taskCard", ariaLabel: spec.title,
        position: positions.get(spec.id) ?? { x: spec.x, y: spec.y }, data: { spec },
      }));
    });
  }, [graph, scope, layoutRevision]);

  const edges = useMemo<Edge[]>(() => graph.edges.map((edge) => ({
    id: edge.id, source: edge.source, target: edge.target, type: "default",
    animated: spotlightOpen && edge.onOpenPath && edge.targetStatus === "进行中",
    style: {
      stroke: edge.targetStatus === "进行中" ? "var(--accent-blue)" : edge.targetStatus === "已修复" ? "var(--accent-green)" : "var(--border-strong)",
      strokeWidth: spotlightOpen && edge.onOpenPath ? 2 : 1.4,
      opacity: spotlightOpen && !edge.onOpenPath ? 0.35 : edge.targetMatched ? 1 : 0.65,
      strokeDasharray: edge.targetMatched ? undefined : "4 3",
    },
  })), [graph.edges, spotlightOpen]);

  useEffect(() => {
    if (!rfInstance) return;
    const timer = window.setTimeout(() => {
      void rfInstance.fitView(fitOptions);
    }, 55);
    // fitView reports its final scale through onMoveEnd; keep the badge exact even if it doesn't.
    const sync = window.setTimeout(() => setZoom(rfInstance.getViewport().zoom), 320);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(sync);
    };
  }, [rfInstance, scope, focusedRoot, filterKey, foldedIds, inspectorOpen, issues.length, layoutRevision]);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const target = event.target;
    if (!(target instanceof HTMLElement) || target.closest("input, textarea, select")) return;
    // The note editor itself is contenteditable; only skip a text caret inside the map, not the host editor above it.
    const editable = target.closest('[contenteditable="true"]');
    if (editable && canvasRef.current?.contains(editable)) return;
    if (target.closest("[data-mindmap-hud]") || event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
    if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      applyZoom(zoom * ZOOM_STEP);
      return;
    }
    if (event.key === "-") {
      event.preventDefault();
      applyZoom(zoom / ZOOM_STEP);
      return;
    }
    if (event.key === "0") {
      event.preventDefault();
      applyZoom(1);
      return;
    }
    // Reserve Tab on the focused canvas only; HUD and card controls retain normal tab order.
    if (event.key === "Tab" && !event.shiftKey && props.editable && target === event.currentTarget) {
      const selected = graph.nodes.find((spec) => spec.kind === "task" && spec.id === selectedId);
      if (selected) {
        event.preventDefault();
        event.stopPropagation();
        props.onAddChild(selected);
      }
      return;
    }
    if (!Object.hasOwn(directions, event.key)) return;
    const direction = directions[event.key as keyof typeof directions];
    const id = navigateBugMindMap(graph, selectedId, direction);
    const spec = graph.nodes.find((node) => node.id === id && node.kind === "task");
    event.preventDefault();
    event.stopPropagation();
    if (!spec) return;
    props.onSelect(spec);
    canvasRef.current?.focus({ preventScroll: true });
    const bounds = viewportRef.current?.getBoundingClientRect();
    const node = rfInstance?.getNode(spec.id);
    if (rfInstance && bounds && node) {
      const { x, y, zoom } = rfInstance.getViewport();
      const width = node.measured?.width ?? 238;
      const height = node.measured?.height ?? 96;
      const left = x + node.position.x * zoom;
      const top = y + (node.position.y - height / 2) * zoom;
      if (left < 0 || top < 0 || left + width * zoom > bounds.width || top + height * zoom > bounds.height) {
        void rfInstance.setCenter(node.position.x + width / 2, node.position.y, { zoom, duration: 180 });
      }
    }
  }

  return (
    <div ref={canvasRef} tabIndex={0} aria-label="任务思维导图" data-bug-mindmap-canvas onKeyDownCapture={handleKeyDown}
      onPointerDownCapture={() => canvasRef.current?.focus({ preventScroll: true })}
      className={`orx-mindmap-flow relative flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden bg-canvas ${focusRing} focus-visible:-outline-offset-2`}>
      <div data-mindmap-hud className="z-10 mx-2 mt-2 shrink-0 rounded-lg border border-border bg-background p-1.5 shadow-popover">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div role="group" aria-label="导图范围" className="flex gap-0.5 rounded-lg bg-surface p-0.5">
            {([["all", "全景总图"], ["focused", "聚焦主线"]] as const).map(([value, label]) => (
              <button key={value} type="button" data-mindmap-scope={value} aria-pressed={scope === value} className={`${chip} ${chipTone(scope === value)}`}
                onClick={() => props.onChangeViewState({ scope: value })}>{label}</button>
            ))}
          </div>
          <div role="group" aria-label="导图工具" className="ms-auto flex flex-wrap gap-0.5">
            <button type="button" data-mindmap-spotlight-toggle aria-pressed={spotlightOpen} className={`inline-flex items-center gap-1 ${chip} ${chipTone(spotlightOpen)}`}
              onClick={() => props.onChangeViewState({ spotlightOpen: !spotlightOpen })}><Target size={12} aria-hidden="true" />聚焦待办</button>
            <button type="button" data-mindmap-fit className={`inline-flex items-center gap-1 ${chip} ${chipTone(false)}`} onClick={() => {
              manualPositionsRef.current.clear();
              setLayoutRevision((current) => current + 1);
            }}><LocateFixed size={12} aria-hidden="true" />自适应排布</button>
            <button type="button" data-mindmap-inspector-toggle aria-pressed={inspectorOpen} className={`inline-flex items-center gap-1 ${chip} ${chipTone(inspectorOpen)}`}
              onClick={() => props.onChangeViewState({ inspectorOpen: !inspectorOpen })}><PanelRight size={12} aria-hidden="true" />详情栏</button>
          </div>
        </div>
        {scope === "focused" && props.roots.length > 1 && (
          <div role="group" aria-label="聚焦主任务" className="mt-1 flex gap-1 overflow-x-auto">
            {props.roots.map((root) => <button type="button" key={root.id} data-mindmap-focus-root={root.id} title={root.title}
              aria-pressed={root.id === graph.focusedRootId} className={`max-w-40 truncate ${chip} ${chipTone(root.id === graph.focusedRootId)}`}
              onClick={() => props.onFocusRoot(root.id)}>{root.title}</button>)}
          </div>
        )}
        <div data-mindmap-tag-strip role="group" aria-label="任务标签筛选" className="mt-1 flex min-w-0 items-center gap-1">
          <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto">
            {tagCounts.map((item) => {
              const selected = filters.tags?.includes(item.tag) ?? false;
              return <button key={JSON.stringify(item.tag)} type="button" data-mindmap-filter-tag={item.tag ?? "__untagged__"} aria-pressed={selected}
                className={`${chip} ${selected ? chipTone(true) : "bg-surface text-subtext hover:text-text"}`}
                onClick={() => props.onToggleTagFilter?.(item.tag)}>{item.label} {item.count}</button>;
            })}
          </div>
          {filtering && <button type="button" data-mindmap-clear-filters className={`${chip} ${chipTone(false)}`} onClick={props.onClearFilters}>清除筛选</button>}
        </div>
      </div>
      <div ref={viewportRef} className="relative min-h-0 flex-1">
        {graph.nodes.length === 0 && (
          <div className="absolute inset-0 z-1 flex flex-col items-center justify-center gap-2 text-xs text-muted">
            <p>{filtering ? "没有匹配的任务" : "暂无任务"}</p>
            {props.editable && <button type="button" data-mindmap-create-root className={`${chip} bg-background text-text shadow-control-subtle hover:bg-surface`} onClick={props.onCreateRoot}>＋ 新建主任务</button>}
          </div>
        )}
        <CardContext.Provider value={{ ...props, stats: graph.stats }}>
          <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} nodeOrigin={nodeOrigin} onInit={setRfInstance}
            onNodesChange={(changes) => {
              for (const change of changes) {
                if (change.type === "position" && change.position) manualPositionsRef.current.set(change.id, change.position);
              }
              setNodes((current) => applyNodeChanges(changes, current));
            }}
            onPaneClick={() => canvasRef.current?.focus({ preventScroll: true })}
            onNodeClick={(_, node) => {
              if (node.data.spec.kind !== "task") return;
              props.onSelect(node.data.spec);
              canvasRef.current?.focus({ preventScroll: true });
            }}
            nodesDraggable nodesConnectable={false} elementsSelectable={false} nodesFocusable={false} edgesFocusable={false}
            disableKeyboardA11y minZoom={MIN_ZOOM} maxZoom={MAX_ZOOM} zoomOnDoubleClick={false}
            onMoveEnd={(_, viewport) => setZoom(viewport.zoom)}
            proOptions={{ hideAttribution: true }}>
            <Background gap={16} size={1} color="var(--border)" />
          </ReactFlow>
          <div data-mindmap-zoom-hud role="group" aria-label="缩放画布"
            className="absolute bottom-2.5 end-2.5 z-10 flex items-center gap-0.5 rounded-full border border-border bg-background/95 px-1 py-0.5 shadow-popover backdrop-blur">
            <button type="button" data-mindmap-zoom-out title="缩小" aria-label="缩小" disabled={zoom <= MIN_ZOOM}
              className={`${iconButton} disabled:cursor-default disabled:opacity-40`} onClick={() => applyZoom(zoom / ZOOM_STEP)}>
              <Minus size={12} aria-hidden="true" />
            </button>
            <input type="range" data-mindmap-zoom-slider aria-label="缩放比例" title="拖拽连续缩放"
              min={Math.round(MIN_ZOOM * 100)} max={Math.round(MAX_ZOOM * 100)} step={1}
              value={Math.round(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom)) * 100)}
              onChange={(event) => applyZoom(Number(event.currentTarget.value) / 100, 0)}
              className="orx-mindmap-zoom-range h-1 w-16 cursor-pointer" />
            <button type="button" data-mindmap-zoom-in title="放大" aria-label="放大" disabled={zoom >= MAX_ZOOM}
              className={`${iconButton} disabled:cursor-default disabled:opacity-40`} onClick={() => applyZoom(zoom * ZOOM_STEP)}>
              <Plus size={12} aria-hidden="true" />
            </button>
            <button type="button" data-mindmap-zoom-value title="缩放至 100%" aria-label={`当前缩放 ${Math.round(zoom * 100)}%，点击恢复 100%`}
              className="min-w-9 cursor-pointer rounded px-1 font-mono text-2xs text-subtext hover:bg-surface hover:text-text"
              onClick={() => applyZoom(1)}>{Math.round(zoom * 100)}%</button>
            <button type="button" data-mindmap-zoom-fit title="适应画布" aria-label="适应画布"
              className={iconButton} onClick={() => void rfInstance?.fitView(fitOptions)}>
              <LocateFixed size={12} aria-hidden="true" />
            </button>
          </div>
        </CardContext.Provider>
      </div>
    </div>
  );
}
