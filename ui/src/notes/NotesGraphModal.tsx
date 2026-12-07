import { useMemo, useState } from "react";
import {
  Background,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  type Edge,
  type Node,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Network } from "lucide-react";
import { buildKnowledgeGraph, type NotesIndex } from "./notesIndex";
import { NotesModal, NotesSegmentedTabs } from "./NotesUiPrimitives";

export function NotesGraphModal({
  activeNoteId,
  index,
  dark = false,
  onSelectNote,
  onCreateNoteFromLink,
  onClose,
}: {
  activeNoteId: string;
  index: NotesIndex;
  dark?: boolean;
  onSelectNote: (noteId: string) => void;
  onCreateNoteFromLink: (title: string) => void;
  onClose: () => void;
}) {
  const [scope, setScope] = useState<"global" | "local">("global");
  const [depth, setDepth] = useState<1 | 2>(1);
  const [showUnresolved, setShowUnresolved] = useState(true);

  const graph = useMemo(
    () =>
      buildKnowledgeGraph(index, {
        centerNoteId: scope === "local" ? activeNoteId : null,
        depth,
        includeUnresolved: showUnresolved,
      }),
    [activeNoteId, depth, index, scope, showUnresolved],
  );

  const { flowNodes, flowEdges } = useMemo(() => {
    const sorted = [...graph.nodes].sort((a, b) => {
      if (a.isCenter !== b.isCenter) return a.isCenter ? -1 : 1;
      return b.degree - a.degree;
    });

    const nodes: Node[] = sorted.map((gn, idx) => {
      let x = 0;
      let y = 0;
      if (gn.isCenter || (scope === "global" && idx === 0)) {
        x = 0;
        y = 0;
      } else {
        const ringIdx = idx <= 8 ? 0 : idx <= 24 ? 1 : 2;
        const ringBase = ringIdx === 0 ? 1 : ringIdx === 1 ? 9 : 25;
        const ringCap = ringIdx === 0 ? Math.min(8, sorted.length - 1) : ringIdx === 1 ? Math.min(16, sorted.length - 9) : Math.max(1, sorted.length - 25);
        const angle = ((idx - ringBase) / Math.max(1, ringCap)) * Math.PI * 2;
        const radius = ringIdx === 0 ? 210 : ringIdx === 1 ? 390 : 560;
        x = Math.round(Math.cos(angle) * radius);
        y = Math.round(Math.sin(angle) * radius);
      }
      const isActive = gn.id === activeNoteId;
      return {
        id: gn.id,
        position: { x, y },
        data: { label: gn.label, unresolved: gn.unresolved },
        style: {
          padding: "6px 12px",
          borderRadius: 999,
          fontSize: 12,
          fontWeight: isActive ? 600 : 500,
          maxWidth: 200,
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
          cursor: "pointer",
          background: isActive
            ? "var(--text)"
            : gn.unresolved
              ? "transparent"
              : "var(--surface)",
          color: isActive ? "var(--base, var(--background))" : gn.unresolved ? "var(--muted)" : "var(--text)",
          border: isActive
            ? "1.5px solid var(--text)"
            : gn.unresolved
              ? "1px dashed var(--border)"
              : "1px solid var(--border)",
        },
      };
    });

    const edges: Edge[] = graph.edges.map((ge) => ({
      id: ge.id,
      source: ge.source,
      target: ge.target,
      animated: ge.source === activeNoteId || ge.target === activeNoteId,
      style: {
        stroke: ge.unresolved ? "var(--muted)" : "var(--border)",
        strokeDasharray: ge.unresolved ? "4 3" : undefined,
        strokeWidth: Math.min(3, 1 + (ge.weight - 1) * 0.5),
      },
      markerEnd: {
        type: MarkerType.ArrowClosed,
        width: 12,
        height: 12,
        color: ge.unresolved ? "var(--muted)" : "var(--subtext)",
      },
    }));

    return { flowNodes: nodes, flowEdges: edges };
  }, [activeNoteId, graph.edges, graph.nodes, scope]);

  return (
    <NotesModal
      ariaLabel="笔记知识关系图谱"
      closeAriaLabel="关闭图谱"
      icon={<Network size={15} className="text-subtext" />}
      title={`知识图谱 · ${graph.nodes.length} 节点 / ${graph.edges.length} 关联`}
      maxWidthClass="max-w-4xl"
      onClose={onClose}
      headerCenter={
        <NotesSegmentedTabs
          size="xs"
          value={scope}
          onChange={setScope}
          items={[
            { id: "global", label: "全局图谱" },
            { id: "local", label: "局部图谱" },
          ]}
        />
      }
      headerRight={
        <div className="flex items-center gap-2 text-[11px] text-subtext">
          {scope === "local" && (
            <button
              type="button"
              onClick={() => setDepth((d) => (d === 1 ? 2 : 1))}
              className="cursor-pointer rounded border border-border-variant px-2 py-0.5 text-[10.5px] hover:border-border hover:text-text"
            >
              {depth} 跳邻域
            </button>
          )}
          <label className="inline-flex cursor-pointer items-center gap-1 text-[10.5px]">
            <input
              type="checkbox"
              checked={showUnresolved}
              onChange={(e) => setShowUnresolved(e.target.checked)}
              className="accent-current"
            />
            <span>含断链</span>
          </label>
        </div>
      }
    >
      <div className="flex flex-col gap-2">
        <div className="h-[58vh] min-h-80 w-full overflow-hidden rounded-xl border border-border-variant bg-background">
          <ReactFlow
            key={`${scope}_${depth}_${showUnresolved ? 1 : 0}`}
            colorMode={dark ? "dark" : "light"}
            nodes={flowNodes}
            edges={flowEdges}
            fitView
            fitViewOptions={{ padding: 0.25 }}
            nodesDraggable
            onNodeClick={(_e, node) => {
              if (node.id.startsWith("unresolved:")) {
                const rawTitle = String((node.data as { label?: string })?.label ?? "").trim();
                if (rawTitle) {
                  onCreateNoteFromLink(rawTitle);
                  onClose();
                }
                return;
              }
              onSelectNote(node.id);
              onClose();
            }}
          >
            <Background gap={20} size={1} />
            <Controls showInteractive={false} />
            <MiniMap pannable zoomable />
          </ReactFlow>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
          <span>单击实线节点直接跳转笔记；单击虚线断链节点一键创建并跳转</span>
          <span className="font-mono">
            孤岛 {index.orphans.length} · 无出链 {index.deadends.length}
          </span>
        </div>
      </div>
    </NotesModal>
  );
}
