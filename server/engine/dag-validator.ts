import type { WorkflowEdge, WorkflowGraph, WorkflowNode } from '@shared/index';

export interface DagValidationResult {
  valid: boolean;
  errors: string[];
  cycleNodeIds: string[];
  topologicalOrder: string[];
  levels: string[][];
  incomingEdges: Record<string, WorkflowEdge[]>;
  outgoingEdges: Record<string, WorkflowEdge[]>;
}

/**
 * Strictly acyclic DAG validator using Kahn's Topological Sort.
 * Blocks cycles, self-loops, unknown edge endpoints, duplicate IDs, and retryPolicy > 3.
 */
export function validateDag(graph: WorkflowGraph): DagValidationResult {
  const errors: string[] = [];
  const nodeMap = new Map<string, WorkflowNode>();
  const incomingEdges: Record<string, WorkflowEdge[]> = {};
  const outgoingEdges: Record<string, WorkflowEdge[]> = {};
  const inDegree = new Map<string, number>();

  if (!graph.nodes || graph.nodes.length === 0) {
    errors.push('Workflow graph must contain at least one node.');
    return {
      valid: false,
      errors,
      cycleNodeIds: [],
      topologicalOrder: [],
      levels: [],
      incomingEdges,
      outgoingEdges,
    };
  }

  for (const node of graph.nodes) {
    if (nodeMap.has(node.id)) {
      errors.push(`Duplicate node ID detected: "${node.id}".`);
      continue;
    }
    if (node.retryPolicy && node.retryPolicy.maxRetries > 3) {
      errors.push(
        `Node "${node.id}" exceeds maximum allowed internal retries (${node.retryPolicy.maxRetries} > 3).`,
      );
    }
    nodeMap.set(node.id, node);
    incomingEdges[node.id] = [];
    outgoingEdges[node.id] = [];
    inDegree.set(node.id, 0);
  }

  for (const edge of graph.edges) {
    if (!nodeMap.has(edge.source)) {
      errors.push(`Edge "${edge.id}" references unknown source node "${edge.source}".`);
      continue;
    }
    if (!nodeMap.has(edge.target)) {
      errors.push(`Edge "${edge.id}" references unknown target node "${edge.target}".`);
      continue;
    }
    if (edge.source === edge.target) {
      errors.push(`Self-loop detected on node "${edge.source}" (edge "${edge.id}").`);
      continue;
    }
    outgoingEdges[edge.source]!.push(edge);
    incomingEdges[edge.target]!.push(edge);
    inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1);
  }

  if (errors.length > 0) {
    return {
      valid: false,
      errors,
      cycleNodeIds: [],
      topologicalOrder: [],
      levels: [],
      incomingEdges,
      outgoingEdges,
    };
  }

  // Kahn's Topological Sort grouped by BFS levels (supports parallel fan-out visualization)
  let currentLevel: string[] = [];
  for (const [nodeId, deg] of inDegree.entries()) {
    if (deg === 0) {
      currentLevel.push(nodeId);
    }
  }

  const topologicalOrder: string[] = [];
  const levels: string[][] = [];

  while (currentLevel.length > 0) {
    levels.push([...currentLevel]);
    const nextLevel: string[] = [];

    for (const nodeId of currentLevel) {
      topologicalOrder.push(nodeId);
      for (const edge of outgoingEdges[nodeId] ?? []) {
        const nextDeg = (inDegree.get(edge.target) ?? 1) - 1;
        inDegree.set(edge.target, nextDeg);
        if (nextDeg === 0) {
          nextLevel.push(edge.target);
        }
      }
    }

    currentLevel = nextLevel;
  }

  if (topologicalOrder.length !== nodeMap.size) {
    const visited = new Set(topologicalOrder);
    const cycleNodeIds = [...nodeMap.keys()].filter((id) => !visited.has(id));
    errors.push(
      `Cycle detected in workflow DAG involving nodes: ${cycleNodeIds.join(', ')}. Use internal retryPolicy (<=3) instead of backward edges.`,
    );
    return {
      valid: false,
      errors,
      cycleNodeIds,
      topologicalOrder: [],
      levels: [],
      incomingEdges,
      outgoingEdges,
    };
  }

  return {
    valid: true,
    errors: [],
    cycleNodeIds: [],
    topologicalOrder,
    levels,
    incomingEdges,
    outgoingEdges,
  };
}

/**
 * Returns `startNodeId` and every node reachable downstream from it (BFS).
 * Used by `retry-from-node` so upstream outputs stay preserved while only
 * the target node and its descendants are re-executed.
 */
export function getDownstreamNodeIds(graph: WorkflowGraph, startNodeId: string): Set<string> {
  const downstream = new Set<string>();
  const outgoing = new Map<string, string[]>();
  for (const edge of graph.edges) {
    const list = outgoing.get(edge.source) ?? [];
    list.push(edge.target);
    outgoing.set(edge.source, list);
  }

  const queue: string[] = [startNodeId];
  downstream.add(startNodeId);

  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const target of outgoing.get(current) ?? []) {
      if (!downstream.has(target)) {
        downstream.add(target);
        queue.push(target);
      }
    }
  }

  return downstream;
}
