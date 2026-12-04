import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  addEdge,
  applyEdgeChanges,
  applyNodeChanges,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeChange,
  type NodeChange,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import dagre from '@dagrejs/dagre';
import {
  AlertOctagon,
  CheckCircle2,
  Clapperboard,
  Download,
  LayoutGrid,
  Play,
  Radio,
  Save,
} from 'lucide-react';
import {
  NODE_CATALOG,
  type NodeExecution,
  type NodeType,
  type WorkflowEdge,
  type WorkflowGraph,
  type WorkflowNode,
  type WorkflowRecord,
  type WorkflowRun,
} from '@shared/index';
import { navigateTo } from '@/lib/router';
import {
  CustomVideoNode,
  WARM_GROUP_ACCENT,
  type FlowCanvasNode,
  type FlowNodeData,
} from './CustomVideoNode';

const nodeTypes = {
  customVideoNode: CustomVideoNode,
};

/**
 * Client-side Kahn's Topological Sort Cycle Validator — mirrors server DAG validator
 * so creators see cycle errors instantaneously before hitting Save or Run.
 */
export function validateDagKahn(nodes: WorkflowNode[], edges: WorkflowEdge[]): {
  valid: boolean;
  cycleNodeIds: string[];
} {
  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();

  for (const n of nodes) {
    inDegree.set(n.id, 0);
    adj.set(n.id, []);
  }

  for (const e of edges) {
    if (!inDegree.has(e.source) || !inDegree.has(e.target)) continue;
    adj.get(e.source)!.push(e.target);
    inDegree.set(e.target, (inDegree.get(e.target) ?? 0) + 1);
  }

  const queue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id);
  }

  let visited = 0;
  while (queue.length > 0) {
    const curr = queue.shift()!;
    visited++;
    for (const next of adj.get(curr) ?? []) {
      const nextDeg = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) queue.push(next);
    }
  }

  if (visited === nodes.length) {
    return { valid: true, cycleNodeIds: [] };
  }

  const cycleNodeIds = Array.from(inDegree.entries())
    .filter(([, deg]) => deg > 0)
    .map(([id]) => id);
  return { valid: false, cycleNodeIds };
}

export function hasOverlappingNodes(
  nodes: WorkflowNode[],
  width = 300,
  height = 136,
  gap = 16,
): boolean {
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i]!;
    for (let j = i + 1; j < nodes.length; j++) {
      const b = nodes[j]!;
      const overlapX = Math.abs(a.position.x - b.position.x) < width + gap;
      const overlapY = Math.abs(a.position.y - b.position.y) < height + gap;
      if (overlapX && overlapY) return true;
    }
  }
  return false;
}

export function autoLayoutWithDagre(graph: WorkflowGraph): WorkflowGraph {
  const g = new dagre.graphlib.Graph();
  g.setDefaultEdgeLabel(() => ({}));
  g.setGraph({ rankdir: 'LR', nodesep: 44, ranksep: 64, marginx: 32, marginy: 32 });

  const nodeWidth = 300;
  const nodeHeight = 136;

  for (const node of graph.nodes) {
    g.setNode(node.id, { width: nodeWidth, height: nodeHeight });
  }
  for (const edge of graph.edges) {
    g.setEdge(edge.source, edge.target);
  }

  dagre.layout(g);

  return {
    nodes: graph.nodes.map((node) => {
      const pos = g.node(node.id);
      if (!pos) return node;
      return {
        ...node,
        position: {
          x: Math.round(pos.x - nodeWidth / 2),
          y: Math.round(pos.y - nodeHeight / 2),
        },
      };
    }),
    edges: graph.edges,
  };
}

function buildRfNodes(
  nodes: WorkflowNode[],
  nodeExecutions: Record<string, NodeExecution>,
  selectedNodeId: string | null,
  prevNodes?: FlowCanvasNode[],
): FlowCanvasNode[] {
  const prevById = new Map((prevNodes ?? []).map((n) => [n.id, n]));
  return nodes.map((n) => {
    const prev = prevById.get(n.id);
    return {
      ...(prev ? { measured: prev.measured, dragging: prev.dragging } : {}),
      id: n.id,
      type: 'customVideoNode',
      position: prev?.dragging ? prev.position : n.position,
      initialWidth: 296,
      initialHeight: 132,
      selected: n.id === selectedNodeId,
      data: {
        nodeType: n.type,
        label: n.label,
        config: n.config,
        retryPolicy: n.retryPolicy,
        execution: nodeExecutions[n.id],
      },
    };
  });
}

function buildRfEdges(
  edges: WorkflowEdge[],
  nodeExecutions: Record<string, NodeExecution>,
  activeRunStatus?: string,
): Edge[] {
  return edges.map((e) => {
    const srcExec = nodeExecutions[e.source];
    const isEscalate = e.sourceHandle === 'escalate';
    const isPass = e.sourceHandle === 'pass';
    const isTaken =
      srcExec?.status === 'completed' &&
      (!e.sourceHandle || !srcExec.branchTaken || srcExec.branchTaken === e.sourceHandle);
    const stroke = isEscalate
      ? '#F59E0B'
      : isPass
        ? '#10B981'
        : isTaken
          ? '#FF5A1F'
          : '#64748B';
    return {
      id: e.id,
      source: e.source,
      target: e.target,
      ...(e.sourceHandle ? { sourceHandle: e.sourceHandle } : {}),
      ...(e.targetHandle ? { targetHandle: e.targetHandle } : {}),
      ...(e.label ? { label: e.label } : {}),
      animated: srcExec?.status === 'running' || (isTaken && activeRunStatus === 'running'),
      style: {
        stroke,
        strokeWidth: isTaken ? 2.6 : 2.1,
        strokeDasharray: isEscalate ? '6 3' : undefined,
      },
      markerEnd: {
        type: MarkerType.ArrowClosed,
        color: stroke,
        width: 18,
        height: 18,
      },
    };
  });
}

interface FlowCanvasInnerProps {
  workflow: WorkflowRecord;
  graph: WorkflowGraph;
  nodeExecutions: Record<string, NodeExecution>;
  activeRun: WorkflowRun | null;
  sseConnected: boolean;
  dirty: boolean;
  saving: boolean;
  selectedNodeId: string | null;
  onGraphChange: (next: WorkflowGraph) => void;
  onSelectNode: (nodeId: string | null) => void;
  onDropNewNode: (nodeType: NodeType, position: { x: number; y: number }) => void;
  onSave: () => void;
  onOpenRunModal: () => void;
  onOpenN8nModal: () => void;
}

function FlowCanvasInner({
  workflow,
  graph,
  nodeExecutions,
  activeRun,
  sseConnected,
  dirty,
  saving,
  selectedNodeId,
  onGraphChange,
  onSelectNode,
  onDropNewNode,
  onSave,
  onOpenRunModal,
  onOpenN8nModal,
}: FlowCanvasInnerProps): React.ReactElement {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const graphRef = useRef<WorkflowGraph>(graph);
  graphRef.current = graph;

  const { screenToFlowPosition, fitView } = useReactFlow();

  // Auto-space legacy/seeded workflows whose stored node positions overlap at 296px width
  // without mutating server state until the user explicitly drags, auto-layouts, or saves.
  const initialAutoLayout = useMemo(() => {
    if (!hasOverlappingNodes(workflow.graph.nodes)) return null;
    const laidOut = autoLayoutWithDagre(workflow.graph);
    const origPosKeyById = new Map(
      workflow.graph.nodes.map((n) => [n.id, `${n.position.x},${n.position.y}`]),
    );
    const spacedPosById = new Map(laidOut.nodes.map((n) => [n.id, n.position]));
    return { origPosKeyById, spacedPosById };
  }, [workflow.id, workflow.graph]);

  const displayGraph = useMemo<WorkflowGraph>(() => {
    if (!initialAutoLayout) return graph;
    let changed = false;
    const nodes = graph.nodes.map((n) => {
      const origKey = initialAutoLayout.origPosKeyById.get(n.id);
      const spaced = initialAutoLayout.spacedPosById.get(n.id);
      if (origKey !== undefined && spaced && origKey === `${n.position.x},${n.position.y}`) {
        changed = true;
        return { ...n, position: spaced };
      }
      return n;
    });
    return changed ? { nodes, edges: graph.edges } : graph;
  }, [graph, initialAutoLayout]);

  const kahn = useMemo(() => validateDagKahn(graph.nodes, graph.edges), [graph.nodes, graph.edges]);

  // Keep ReactFlow nodes in local state so ReactFlow v12 internal `measured` dimensions
  // are NEVER wiped on re-render (preventing visibility:hidden + edgeCount=0 + ResizeObserver loop!)
  const [rfNodes, setRfNodes] = useState<FlowCanvasNode[]>(() =>
    buildRfNodes(displayGraph.nodes, nodeExecutions, selectedNodeId),
  );
  const [rfEdges, setRfEdges] = useState<Edge[]>(() =>
    buildRfEdges(displayGraph.edges, nodeExecutions, activeRun?.status),
  );
  const rfNodesRef = useRef<FlowCanvasNode[]>(rfNodes);
  rfNodesRef.current = rfNodes;
  const rfEdgesRef = useRef<Edge[]>(rfEdges);
  rfEdgesRef.current = rfEdges;

  // Sync external graph/execution/selection updates into ReactFlow while preserving `measured`
  useEffect(() => {
    setRfNodes((prev) => buildRfNodes(displayGraph.nodes, nodeExecutions, selectedNodeId, prev));
  }, [displayGraph.nodes, nodeExecutions, selectedNodeId]);

  useEffect(() => {
    setRfEdges(buildRfEdges(displayGraph.edges, nodeExecutions, activeRun?.status));
  }, [displayGraph.edges, nodeExecutions, activeRun?.status]);

  // Refit view cleanly whenever switching between Workflows (C1/C2/C3/C4/C5/C6)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fitView({ padding: 0.1, maxZoom: 1.15, duration: 220 });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [workflow.id, initialAutoLayout, fitView]);

  const handleNodesChange = useCallback(
    (changes: NodeChange<FlowCanvasNode>[]) => {
      const updated = applyNodeChanges(changes, rfNodesRef.current);
      rfNodesRef.current = updated;
      setRfNodes(updated);

      // ONLY persist structural changes (remove) or finalized user drags (dragging === false)
      // NEVER call onGraphChange for internal `dimensions` or `select` changes!
      const hasStructuralOrDrop = changes.some(
        (c) => c.type === 'remove' || (c.type === 'position' && c.dragging === false),
      );
      if (!hasStructuralOrDrop) return;

      const curGraph = graphRef.current;
      const origById = new Map(curGraph.nodes.map((n) => [n.id, n]));
      const nextNodes: WorkflowNode[] = updated.map((u) => {
        const orig = origById.get(u.id);
        return {
          id: u.id,
          type: u.data.nodeType,
          label: u.data.label,
          position: { x: Math.round(u.position.x), y: Math.round(u.position.y) },
          config: orig?.config ?? u.data.config,
          retryPolicy: orig?.retryPolicy,
        };
      });
      const removedIds = new Set(changes.filter((c) => c.type === 'remove').map((c) => c.id));
      const nextEdges =
        removedIds.size > 0
          ? curGraph.edges.filter((e) => !removedIds.has(e.source) && !removedIds.has(e.target))
          : curGraph.edges;
      onGraphChange({ nodes: nextNodes, edges: nextEdges });
    },
    [onGraphChange],
  );

  const handleEdgesChange = useCallback(
    (changes: EdgeChange<Edge>[]) => {
      const updated = applyEdgeChanges(changes, rfEdgesRef.current);
      rfEdgesRef.current = updated;
      setRfEdges(updated);

      const hasRemoval = changes.some((c) => c.type === 'remove');
      if (!hasRemoval) return;

      const curGraph = graphRef.current;
      const nextEdges: WorkflowEdge[] = updated.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        ...(e.sourceHandle ? { sourceHandle: e.sourceHandle } : {}),
        ...(e.targetHandle ? { targetHandle: e.targetHandle } : {}),
        ...(typeof e.label === 'string' && e.label ? { label: e.label } : {}),
      }));
      onGraphChange({ nodes: curGraph.nodes, edges: nextEdges });
    },
    [onGraphChange],
  );

  const handleConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target) return;
      const newEdge: WorkflowEdge = {
        id: `e_${connection.source}_${connection.target}_${Date.now().toString(36)}`,
        source: connection.source,
        target: connection.target,
        ...(connection.sourceHandle ? { sourceHandle: connection.sourceHandle } : {}),
        ...(connection.targetHandle ? { targetHandle: connection.targetHandle } : {}),
        ...(connection.sourceHandle === 'pass' || connection.sourceHandle === 'escalate'
          ? { label: connection.sourceHandle }
          : {}),
      };
      const curGraph = graphRef.current;
      const added = addEdge(newEdge as Edge, rfEdgesRef.current);
      const nextEdges: WorkflowEdge[] = added.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        ...(e.sourceHandle ? { sourceHandle: e.sourceHandle } : {}),
        ...(e.targetHandle ? { targetHandle: e.targetHandle } : {}),
        ...(typeof e.label === 'string' && e.label ? { label: e.label } : {}),
      }));
      onGraphChange({ nodes: curGraph.nodes, edges: nextEdges });
    },
    [onGraphChange],
  );

  const handleAutoLayout = (): void => {
    const laidOut = autoLayoutWithDagre(graph);
    onGraphChange(laidOut);
    window.setTimeout(() => {
      void fitView({ padding: 0.1, maxZoom: 1.15, duration: 260 });
    }, 60);
  };

  const handleDragOver = (evt: React.DragEvent): void => {
    evt.preventDefault();
    evt.dataTransfer.dropEffect = 'move';
  };

  const handleDrop = (evt: React.DragEvent): void => {
    evt.preventDefault();
    const rawType = evt.dataTransfer.getData('application/flowforge-node-type') as NodeType;
    if (!rawType || !NODE_CATALOG[rawType]) return;
    const position = screenToFlowPosition({ x: evt.clientX, y: evt.clientY });
    onDropNewNode(rawType, { x: Math.round(position.x), y: Math.round(position.y) });
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-transparent">
      {/* Studio Canvas Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] bg-white/82 px-5 py-3 backdrop-blur-lg">
        <div className="flex min-w-0 items-center gap-3">
          <span className="shrink-0 rounded-[6px] bg-gradient-to-b from-[#FF5A1F] to-[#EA580C] px-2.5 py-1 font-mono text-sm font-bold text-white shadow-[0_2px_6px_rgba(234,88,12,0.28)]">
            {workflow.caseId}
          </span>
          <div className="min-w-0">
            <div className="font-display truncate text-base font-bold leading-tight text-[#0F172A]">
              {workflow.name}
            </div>
            <div className="mt-0.5 flex items-center gap-2 font-mono text-[13px] text-[#475569] tabular-nums">
              <span>{graph.nodes.length} node</span>
              <span>·</span>
              <span>{graph.edges.length} cạnh</span>
              {workflow.upstreamRefAttached && (
                <span className="rounded-[5px] border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 font-semibold text-[#047857]">
                  +#14 Ref DNA
                </span>
              )}
              {dirty && <span className="font-semibold text-[#C2410C]">Chưa lưu</span>}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Live SSE indicator */}
          {activeRun && (
            <div
              className={`inline-flex items-center gap-2 rounded-[8px] border px-3 py-1.5 font-mono text-[13px] font-semibold whitespace-nowrap ${
                activeRun.status === 'paused_human'
                  ? 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]'
                  : activeRun.status === 'completed'
                    ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                    : activeRun.status === 'failed'
                      ? 'border-[#FECACA] bg-[#FEF2F2] text-[#DC2626]'
                      : 'border-[#BAE6FD] bg-[#F0F9FF] text-[#0369A1]'
              }`}
            >
              <Radio className={`h-4 w-4 ${sseConnected ? 'animate-pulse' : ''}`} />
              <span>Run {activeRun.id.slice(0, 8)}</span>
              <span>· {activeRun.status}</span>
            </div>
          )}

          {activeRun?.status === 'paused_human' && (
            <button
              type="button"
              onClick={() => navigateTo('/bridge', { runId: activeRun.id })}
              className="inline-flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-[8px] border border-[#FED7AA] bg-[#FFF7ED] px-3.5 py-2 text-sm font-semibold text-[#C2410C] transition-colors hover:border-[#FDBA74] hover:bg-[#FFEDD5]"
            >
              <Clapperboard className="h-4 w-4" />
              <span>Mở /bridge duyệt</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleAutoLayout}
            className="btn-secondary min-h-[38px] shrink-0 whitespace-nowrap px-3.5 py-1.5 text-sm font-semibold"
          >
            <LayoutGrid className="h-4 w-4 text-[#EA580C]" />
            <span>Auto-Layout</span>
          </button>

          <button
            type="button"
            onClick={onSave}
            disabled={saving || !kahn.valid}
            className="btn-secondary min-h-[38px] shrink-0 whitespace-nowrap px-3.5 py-1.5 text-sm font-semibold"
          >
            <Save className="h-4 w-4 text-[#10B981]" />
            <span>{saving ? 'Đang lưu...' : 'Lưu đồ thị'}</span>
          </button>

          <button
            type="button"
            onClick={onOpenN8nModal}
            className="btn-secondary min-h-[38px] shrink-0 whitespace-nowrap px-3.5 py-1.5 text-sm font-semibold"
          >
            <Download className="h-4 w-4" />
            <span>Xuất n8n JSON</span>
          </button>

          <button
            type="button"
            disabled={!kahn.valid}
            onClick={onOpenRunModal}
            className="btn-primary min-h-[38px] shrink-0 whitespace-nowrap px-4 py-1.5 text-sm font-semibold"
          >
            <Play className="h-4 w-4 fill-current" />
            <span>Chạy Case {workflow.caseId}</span>
          </button>
        </div>
      </div>

      {/* Kahn Cycle Validator Banner */}
      {!kahn.valid ? (
        <div className="flex shrink-0 items-center gap-2.5 border-b border-[#FECACA] bg-[#FEF2F2]/95 px-5 py-2.5 text-sm text-[#DC2626] backdrop-blur-sm">
          <AlertOctagon className="h-5 w-5 shrink-0 text-[#EF4444]" />
          <span>
            <strong>Kahn Cycle Validator phát hiện vòng lặp (DAG bị chặn):</strong> Đồ thị có chu
            trình tại node{' '}
            <code className="font-mono font-bold text-[#DC2626]">
              {kahn.cycleNodeIds.join(', ')}
            </code>
            . Hãy xóa cạnh nối ngược (retry dùng <code className="font-mono">retryPolicy</code> nội
            bộ, không nối vòng trên DAG).
          </span>
        </div>
      ) : (
        <div className="flex shrink-0 items-center justify-between border-b border-[#E2E8F0] bg-white/65 px-5 py-2 text-[13.5px] text-[#475569] backdrop-blur-sm">
          <span className="flex items-center gap-2 font-semibold text-[#047857]">
            <CheckCircle2 className="h-4 w-4 text-[#10B981]" />
            Kahn DAG Acyclic hợp lệ ({graph.nodes.length} node)
          </span>
          <span className="hidden text-[#475569] md:inline">
            Bấm vào bất kỳ node nào để mở Cấu hình, Prompt Validator/Auto-Repair Diff &amp; Live I/O
            Logs
          </span>
        </div>
      )}

      {/* React Flow Viewport — Explicit non-zero dimensions guaranteed over transparent aurora */}
      <div
        ref={wrapperRef}
        className="relative min-h-[540px] w-full flex-1 bg-transparent"
        style={{ width: '100%', height: '100%', minHeight: 540 }}
        onDragOver={handleDragOver}
        onDrop={handleDrop}
      >
        <ReactFlow<FlowCanvasNode>
          nodes={rfNodes}
          edges={rfEdges}
          nodeTypes={nodeTypes}
          onNodesChange={handleNodesChange}
          onEdgesChange={handleEdgesChange}
          onConnect={handleConnect}
          onNodeClick={(_, node) => onSelectNode(node.id)}
          onPaneClick={() => onSelectNode(null)}
          fitView
          fitViewOptions={{ padding: 0.1, maxZoom: 1.15 }}
          minZoom={0.3}
          maxZoom={1.75}
          colorMode="light"
          deleteKeyCode={['Backspace', 'Delete']}
        >
          <Background
            variant={BackgroundVariant.Dots}
            gap={24}
            size={1.4}
            color="rgba(148, 163, 184, 0.42)"
          />
          <Controls showInteractive={false} />
          <MiniMap
            nodeColor={(n) => {
              const data = n.data as FlowNodeData | undefined;
              if (!data) return '#94A3B8';
              if (data.execution?.status === 'running') return '#0EA5E9';
              if (data.execution?.status === 'paused_human') return '#FF5A1F';
              if (data.execution?.status === 'completed') return '#10B981';
              if (data.execution?.status === 'failed') return '#EF4444';
              const grp = NODE_CATALOG[data.nodeType]?.group;
              return grp ? WARM_GROUP_ACCENT[grp].stroke : '#EA580C';
            }}
            maskColor="rgba(248, 250, 252, 0.62)"
          />
        </ReactFlow>
      </div>
    </div>
  );
}

export function FlowCanvas(props: FlowCanvasInnerProps): React.ReactElement {
  return (
    <ReactFlowProvider>
      <FlowCanvasInner {...props} />
    </ReactFlowProvider>
  );
}
