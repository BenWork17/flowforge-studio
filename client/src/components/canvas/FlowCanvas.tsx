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

export function autoLayoutWithDagre(graph: WorkflowGraph): WorkflowGraph {
  const g = new dagre.graphlib.Graph();
  g.setDefaultEdgeLabel(() => ({}));
  g.setGraph({ rankdir: 'LR', nodesep: 68, ranksep: 96, marginx: 36, marginy: 36 });

  const nodeWidth = 250;
  const nodeHeight = 108;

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
      initialWidth: 246,
      initialHeight: 108,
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
      ? '#D97706'
      : isPass
        ? '#16A34A'
        : isTaken
          ? '#92400E'
          : '#78716C';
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
        strokeWidth: isTaken ? 2.4 : 1.9,
        strokeDasharray: isEscalate ? '6 3' : undefined,
      },
      markerEnd: {
        type: MarkerType.ArrowClosed,
        color: stroke,
        width: 16,
        height: 16,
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

  const kahn = useMemo(() => validateDagKahn(graph.nodes, graph.edges), [graph.nodes, graph.edges]);

  // Keep ReactFlow nodes in local state so ReactFlow v12 internal `measured` dimensions
  // are NEVER wiped on re-render (preventing visibility:hidden + edgeCount=0 + ResizeObserver loop!)
  const [rfNodes, setRfNodes] = useState<FlowCanvasNode[]>(() =>
    buildRfNodes(graph.nodes, nodeExecutions, selectedNodeId),
  );
  const [rfEdges, setRfEdges] = useState<Edge[]>(() =>
    buildRfEdges(graph.edges, nodeExecutions, activeRun?.status),
  );
  const rfNodesRef = useRef<FlowCanvasNode[]>(rfNodes);
  rfNodesRef.current = rfNodes;
  const rfEdgesRef = useRef<Edge[]>(rfEdges);
  rfEdgesRef.current = rfEdges;

  // Sync external graph/execution/selection updates into ReactFlow while preserving `measured`
  useEffect(() => {
    setRfNodes((prev) => buildRfNodes(graph.nodes, nodeExecutions, selectedNodeId, prev));
  }, [graph.nodes, nodeExecutions, selectedNodeId]);

  useEffect(() => {
    setRfEdges(buildRfEdges(graph.edges, nodeExecutions, activeRun?.status));
  }, [graph.edges, nodeExecutions, activeRun?.status]);

  // Refit view cleanly whenever switching between Workflows (C1/C2/C3/C4/C5/C6)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fitView({ padding: 0.16, maxZoom: 1, duration: 220 });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [workflow.id, fitView]);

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
      void fitView({ padding: 0.16, maxZoom: 1, duration: 260 });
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
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[#FFFBEB]">
      {/* Studio Canvas Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#E7E5E4] bg-[#FFFBEB] px-3.5 py-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="shrink-0 rounded-[4px] bg-[#92400E] px-2 py-0.5 font-mono text-xs font-bold text-white shadow-[0_1px_3px_rgba(146,64,14,0.12)]">
            {workflow.caseId}
          </span>
          <div className="min-w-0">
            <div className="font-display truncate text-sm leading-tight text-[#1C1917]">
              {workflow.name}
            </div>
            <div className="mt-0.5 flex items-center gap-2 font-mono text-[10px] text-[#78716C] tabular-nums">
              <span>{graph.nodes.length} node</span>
              <span>·</span>
              <span>{graph.edges.length} cạnh</span>
              {workflow.upstreamRefAttached && (
                <span className="rounded-[4px] bg-[#84CC16]/18 px-1.5 py-0.5 font-semibold text-[#3F6212]">
                  +#14 Ref DNA
                </span>
              )}
              {dirty && <span className="font-semibold text-[#B45309]">Chưa lưu</span>}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Live SSE indicator */}
          {activeRun && (
            <div
              className={`inline-flex items-center gap-1.5 rounded-[4px] border px-2 py-1 font-mono text-[11px] font-semibold whitespace-nowrap ${
                activeRun.status === 'paused_human'
                  ? 'border-[#D97706]/35 bg-[#D97706]/12 text-[#B45309]'
                  : activeRun.status === 'completed'
                    ? 'border-[#16A34A]/35 bg-[#16A34A]/12 text-[#15803D]'
                    : activeRun.status === 'failed'
                      ? 'border-[#DC2626]/35 bg-[#DC2626]/12 text-[#DC2626]'
                      : 'border-[#0284C7]/35 bg-[#0284C7]/12 text-[#0369A1]'
              }`}
            >
              <Radio className={`h-3 w-3 ${sseConnected ? 'animate-pulse' : ''}`} />
              <span>Run {activeRun.id.slice(0, 8)}</span>
              <span>· {activeRun.status}</span>
            </div>
          )}

          {activeRun?.status === 'paused_human' && (
            <button
              type="button"
              onClick={() => navigateTo('/bridge', { runId: activeRun.id })}
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] border border-[#D97706]/40 bg-[#D97706]/14 px-2.5 py-1.5 text-xs font-semibold text-[#B45309] transition-colors hover:bg-[#D97706]/22"
            >
              <Clapperboard className="h-3.5 w-3.5" />
              <span>Mở /bridge duyệt</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleAutoLayout}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] border border-[#E7E5E4] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#1C1917] shadow-[0_1px_3px_rgba(146,64,14,0.06)] transition-colors hover:border-[#92400E] hover:text-[#92400E]"
          >
            <LayoutGrid className="h-3.5 w-3.5 text-[#92400E]" />
            <span>Auto-Layout</span>
          </button>

          <button
            type="button"
            onClick={onSave}
            disabled={saving || !kahn.valid}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] border border-[#E7E5E4] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#1C1917] shadow-[0_1px_3px_rgba(146,64,14,0.06)] transition-colors hover:border-[#92400E] hover:text-[#92400E] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5 text-[#16A34A]" />
            <span>{saving ? 'Đang lưu...' : 'Lưu đồ thị'}</span>
          </button>

          <button
            type="button"
            onClick={onOpenN8nModal}
            className="btn-secondary inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap px-2.5 py-1.5 text-xs font-semibold"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Xuất n8n JSON</span>
          </button>

          <button
            type="button"
            disabled={!kahn.valid}
            onClick={onOpenRunModal}
            className="btn-primary inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap px-3 py-1.5 text-xs font-semibold"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            <span>Chạy Case {workflow.caseId}</span>
          </button>
        </div>
      </div>

      {/* Kahn Cycle Validator Banner */}
      {!kahn.valid ? (
        <div className="flex shrink-0 items-center gap-2 border-b border-[#DC2626]/30 bg-[#DC2626]/10 px-3.5 py-2 text-xs text-[#991B1B]">
          <AlertOctagon className="h-4 w-4 shrink-0 text-[#DC2626]" />
          <span>
            <strong>Kahn Cycle Validator phát hiện vòng lặp (DAG bị chặn):</strong> Đồ thị có chu trình tại node{' '}
            <code className="font-mono font-semibold text-[#DC2626]">{kahn.cycleNodeIds.join(', ')}</code>. Hãy xóa cạnh nối ngược (retry dùng{' '}
            <code className="font-mono">retryPolicy</code> nội bộ, không nối vòng trên DAG).
          </span>
        </div>
      ) : (
        <div className="flex shrink-0 items-center justify-between border-b border-[#E7E5E4] bg-[#FEF3C7]/45 px-3.5 py-1.5 text-[11px] text-[#78716C]">
          <span className="flex items-center gap-1.5 font-semibold text-[#15803D]">
            <CheckCircle2 className="h-3.5 w-3.5 text-[#16A34A]" />
            Kahn DAG Acyclic hợp lệ ({graph.nodes.length} node)
          </span>
          <span className="hidden text-[#78716C] md:inline">
            Bấm vào bất kỳ node nào để mở Cấu hình, Prompt Validator/Auto-Repair Diff &amp; Live I/O Logs
          </span>
        </div>
      )}

      {/* React Flow Viewport — Explicit non-zero dimensions guaranteed */}
      <div
        ref={wrapperRef}
        className="relative min-h-[540px] w-full flex-1"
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
          fitViewOptions={{ padding: 0.16, maxZoom: 1 }}
          minZoom={0.25}
          maxZoom={1.7}
          colorMode="light"
          deleteKeyCode={['Backspace', 'Delete']}
        >
          <Background variant={BackgroundVariant.Dots} gap={22} size={1.4} color="#D6D3D1" />
          <Controls showInteractive={false} />
          <MiniMap
            nodeColor={(n) => {
              const data = n.data as FlowNodeData | undefined;
              if (!data) return '#A8A29E';
              if (data.execution?.status === 'running') return '#0284C7';
              if (data.execution?.status === 'paused_human') return '#D97706';
              if (data.execution?.status === 'completed') return '#16A34A';
              if (data.execution?.status === 'failed') return '#DC2626';
              const grp = NODE_CATALOG[data.nodeType]?.group;
              return grp ? WARM_GROUP_ACCENT[grp].stroke : '#92400E';
            }}
            maskColor="rgba(254, 243, 199, 0.58)"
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
