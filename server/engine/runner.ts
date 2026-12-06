import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  NODE_CATALOG,
  type BatchRun,
  type CaseId,
  type ExecutionArtifact,
  type ExecutionMode,
  type NodeExecution,
  type NodeExecutionStatus,
  type NodeType,
  type ResumeRunRequest,
  type WorkflowGraph,
  type WorkflowNode,
  type WorkflowRecord,
  type WorkflowRun,
  type WorkflowRunStatus,
} from '@shared/index';
import { resolveDataPaths, withTransaction } from '../db/client';
import { getDownstreamNodeIds, validateDag } from './dag-validator';
import { RunSseHub, globalSseHub } from './sse-hub';
import type { NodeExecutionContext, NodeExecutionResult, NodeExecutorRegistry } from './types';

const PHASE_A_SEQUENTIAL_NODE_TYPES = new Set<NodeType>([
  'channel_series_trigger',
  'reference_video_analyzer',
  'bible_state_loader',
  'story_script_agent',
]);

class Semaphore {
  private active = 0;
  private readonly queue: Array<() => void> = [];

  constructor(private readonly maxConcurrency: number) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.maxConcurrency) {
      await new Promise<void>((resolve) => this.queue.push(resolve));
    }
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      const next = this.queue.shift();
      if (next) next();
    }
  }
}

export interface StartRunOptions {
  workflowId: string;
  episodeId?: string | null;
  batchRunId?: string | null;
  executionMode?: ExecutionMode;
  launchParamsOverride?: Record<string, unknown>;
}

export interface StartBatchOptions {
  workflowId: string;
  seriesId: string;
  episodeIds: string[];
  executionMode?: ExecutionMode;
  maxConcurrency?: number;
}

export interface BatchExecutionSummary {
  batchRun: BatchRun;
  runs: WorkflowRun[];
}

export class WorkflowRunner {
  private readonly dataDir: string;
  private readonly runMutexes = new Map<string, Promise<void>>();

  constructor(
    private readonly db: DatabaseSync,
    private readonly executors: NodeExecutorRegistry = {},
    private readonly sseHub: RunSseHub = globalSseHub,
    overrideDataDir?: string,
  ) {
    this.dataDir = resolveDataPaths(overrideDataDir).dataDir;
  }

  /**
   * Serializes all state transitions (`executeRun`, `resumeRunNode`, `retryFromNode`)
   * per `runId` so concurrent `/api/runs/:id/resume` and `/api/bridge/extension/runs/:runId/resume`
   * calls NEVER race or double-execute nodes.
   */
  private async withRunMutex<T>(runId: string, task: () => Promise<T>): Promise<T> {
    const previous = this.runMutexes.get(runId) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chain = previous.then(() => current);
    this.runMutexes.set(runId, chain);
    await previous;
    try {
      return await task();
    } finally {
      release();
      if (this.runMutexes.get(runId) === chain) {
        this.runMutexes.delete(runId);
      }
    }
  }

  isRunInFlight(runId: string): boolean {
    return this.runMutexes.has(runId);
  }

  // ==========================================================================
  // Public API: Load, Start, Execute, Resume, Retry-From-Node, Batch Fan-Out
  // ==========================================================================

  loadWorkflow(workflowId: string): WorkflowRecord {
    const row = this.db.prepare('SELECT * FROM workflows WHERE id = ?').get(workflowId) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      throw new Error(`Workflow "${workflowId}" not found.`);
    }
    return mapWorkflowRow(row);
  }

  loadRun(runId: string): WorkflowRun {
    const row = this.db.prepare('SELECT * FROM workflow_runs WHERE id = ?').get(runId) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      throw new Error(`Workflow run "${runId}" not found.`);
    }
    return mapRunRow(row);
  }

  loadNodeExecutions(runId: string): NodeExecution[] {
    const rows = this.db
      .prepare('SELECT * FROM node_executions WHERE run_id = ? ORDER BY rowid ASC')
      .all(runId) as Array<Record<string, unknown>>;
    return rows.map(mapNodeExecutionRow);
  }

  loadBatchRun(batchId: string): BatchRun {
    const row = this.db.prepare('SELECT * FROM batch_runs WHERE id = ?').get(batchId) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      throw new Error(`Batch run "${batchId}" not found.`);
    }
    return mapBatchRow(row);
  }

  createRun(opts: StartRunOptions): WorkflowRun {
    const workflow = this.loadWorkflow(opts.workflowId);
    const validation = validateDag(workflow.graph);
    if (!validation.valid) {
      throw new Error(`Cannot start cyclic/invalid DAG: ${validation.errors.join(' ')}`);
    }

    const runId = `run_${crypto.randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    const episodeId = opts.episodeId !== undefined ? opts.episodeId : workflow.episodeId;
    const executionMode: ExecutionMode = opts.executionMode ?? 'dry_run';

    if (opts.launchParamsOverride && Object.keys(opts.launchParamsOverride).length > 0) {
      const mergedParams = { ...workflow.launchParams, ...opts.launchParamsOverride };
      this.db
        .prepare('UPDATE workflows SET launch_params_json = ?, updated_at = ? WHERE id = ?')
        .run(JSON.stringify(mergedParams), now, workflow.id);
    }

    withTransaction(this.db, () => {
      this.db
        .prepare(
          `INSERT INTO workflow_runs (
            id, workflow_id, batch_run_id, episode_id, case_id, execution_mode,
            status, total_estimated_cost_usd, total_flow_credits,
            started_at, finished_at, error_message, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          runId,
          workflow.id,
          opts.batchRunId ?? null,
          episodeId ?? null,
          workflow.caseId,
          executionMode,
          'pending',
          0,
          0,
          null,
          null,
          null,
          now,
          now,
        );

      const insertNode = this.db.prepare(
        `INSERT INTO node_executions (
          id, run_id, node_id, node_type, status, attempt, max_retries,
          branch_taken, input_json, output_json, artifacts_json, logs_json,
          started_at, finished_at, error_message
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );

      for (const node of workflow.graph.nodes) {
        const maxRetries = Math.min(3, Math.max(0, node.retryPolicy?.maxRetries ?? 2));
        insertNode.run(
          `nexec_${crypto.randomUUID().slice(0, 12)}`,
          runId,
          node.id,
          node.type,
          'pending',
          0,
          maxRetries,
          null,
          null,
          null,
          '[]',
          '[]',
          null,
          null,
          null,
        );
      }
    });

    return this.loadRun(runId);
  }

  async startAndExecuteRun(opts: StartRunOptions): Promise<WorkflowRun> {
    const run = this.createRun(opts);
    return this.executeRun(run.id);
  }

  /**
   * Executes ready DAG nodes in parallel waves until completion, failure,
   * or all remaining executable paths are parked at `paused_human` checkpoints.
   * Optional `allowedNodeTypes` lets Batch Phase A run sequential script/state nodes first.
   */
  async executeRun(
    runId: string,
    options?: {
      allowedNodeTypes?: Set<NodeType>;
      resumePayloads?: Record<string, ResumeRunRequest>;
    },
  ): Promise<WorkflowRun> {
    return this.withRunMutex(runId, () => this.executeRunUnlocked(runId, options));
  }

  private async executeRunUnlocked(
    runId: string,
    options?: {
      allowedNodeTypes?: Set<NodeType>;
      resumePayloads?: Record<string, ResumeRunRequest>;
    },
  ): Promise<WorkflowRun> {
    let run = this.loadRun(runId);
    const workflow = this.loadWorkflow(run.workflowId);
    const validation = validateDag(workflow.graph);
    if (!validation.valid) {
      const err = `DAG validation failed: ${validation.errors.join(' ')}`;
      this.updateRunStatus(runId, 'failed', err);
      this.sseHub.publish(runId, {
        type: 'run_failed',
        runId,
        errorMessage: err,
        timestamp: new Date().toISOString(),
      });
      return this.loadRun(runId);
    }

    const now = new Date().toISOString();
    if (!run.startedAt) {
      this.db
        .prepare('UPDATE workflow_runs SET started_at = ?, status = ?, updated_at = ? WHERE id = ?')
        .run(now, 'running', now, runId);
    } else {
      this.updateRunStatus(runId, 'running', null);
    }

    this.sseHub.publish(runId, {
      type: 'run_status',
      runId,
      status: 'running',
      timestamp: now,
    });

    const nodeMap = new Map<string, WorkflowNode>(workflow.graph.nodes.map((n) => [n.id, n]));
    const resumePayloads = options?.resumePayloads ?? {};

    while (true) {
      const executions = this.loadNodeExecutions(runId);
      const execByNodeId = new Map<string, NodeExecution>(executions.map((e) => [e.nodeId, e]));

      // Mark unreachable nodes (e.g. non-selected branch of continuity_critic_gate) as skipped
      let markedSkipped = false;
      for (const nodeId of validation.topologicalOrder) {
        const exec = execByNodeId.get(nodeId);
        if (!exec || exec.status !== 'pending') continue;
        const incoming = validation.incomingEdges[nodeId] ?? [];
        if (incoming.length === 0) continue;

        const incomingStatuses = incoming.map((edge) => {
          const srcExec = execByNodeId.get(edge.source);
          if (!srcExec) return 'waiting' as const;
          if (srcExec.status === 'skipped') return 'inactive' as const;
          if (srcExec.status === 'completed') {
            if (edge.sourceHandle && srcExec.branchTaken && edge.sourceHandle !== srcExec.branchTaken) {
              return 'inactive' as const;
            }
            return 'active' as const;
          }
          return 'waiting' as const;
        });

        const allResolved = incomingStatuses.every((s) => s !== 'waiting');
        const hasActive = incomingStatuses.some((s) => s === 'active');
        if (allResolved && !hasActive) {
          this.updateNodeExecution(runId, nodeId, {
            status: 'skipped',
            finishedAt: new Date().toISOString(),
            logs: [...exec.logs, 'Skipped because upstream conditional branch was not taken.'],
          });
          markedSkipped = true;
        }
      }

      if (markedSkipped) {
        continue;
      }

      // Collect all currently ready pending nodes
      const readyNodes: WorkflowNode[] = [];
      for (const nodeId of validation.topologicalOrder) {
        const exec = execByNodeId.get(nodeId);
        const node = nodeMap.get(nodeId);
        if (!exec || !node || exec.status !== 'pending') continue;

        if (options?.allowedNodeTypes && !options.allowedNodeTypes.has(node.type)) {
          continue;
        }

        const incoming = validation.incomingEdges[nodeId] ?? [];
        const canRun = incoming.every((edge) => {
          const srcExec = execByNodeId.get(edge.source);
          if (!srcExec) return false;
          if (srcExec.status === 'skipped') return true;
          if (srcExec.status === 'completed') return true;
          return false;
        });

        if (canRun) {
          readyNodes.push(node);
        }
      }

      if (readyNodes.length === 0) {
        break;
      }

      // Execute all ready nodes in this parallel wave concurrently
      const waveFailed = await Promise.all(
        readyNodes.map((node) =>
          this.executeSingleNode(
            runId,
            workflow,
            node,
            validation.incomingEdges[node.id] ?? [],
            validation.incomingEdges,
            execByNodeId,
            resumePayloads[node.id],
          ),
        ),
      );

      if (waveFailed.some((failed) => failed)) {
        const failedNodes = this.loadNodeExecutions(runId).filter((e) => e.status === 'failed');
        const errMsg =
          failedNodes.map((n) => `${n.nodeId}: ${n.errorMessage ?? 'failed'}`).join('; ') ||
          'One or more workflow nodes failed.';
        this.updateRunStatus(runId, 'failed', errMsg);
        this.sseHub.publish(runId, {
          type: 'run_failed',
          runId,
          errorMessage: errMsg,
          timestamp: new Date().toISOString(),
        });
        return this.loadRun(runId);
      }
    }

    // Derive final run status strictly from `node_executions` (no single current_node_id!)
    const finalExecs = this.loadNodeExecutions(runId);
    const hasFailed = finalExecs.some((e) => e.status === 'failed');
    const hasPaused = finalExecs.some((e) => e.status === 'paused_human');
    const hasPending = finalExecs.some((e) => e.status === 'pending' || e.status === 'running');

    if (hasFailed) {
      this.updateRunStatus(runId, 'failed', 'Node execution failed.');
    } else if (hasPaused) {
      this.updateRunStatus(runId, 'paused_human', null);
      this.sseHub.publish(runId, {
        type: 'run_status',
        runId,
        status: 'paused_human',
        timestamp: new Date().toISOString(),
      });
    } else if (!hasPending) {
      run = this.loadRun(runId);
      const finishedAt = new Date().toISOString();
      this.db
        .prepare(
          'UPDATE workflow_runs SET status = ?, finished_at = ?, error_message = NULL, updated_at = ? WHERE id = ?',
        )
        .run('completed', finishedAt, finishedAt, runId);
      this.sseHub.publish(runId, {
        type: 'run_completed',
        runId,
        totalEstimatedCostUsd: run.totalEstimatedCostUsd,
        timestamp: finishedAt,
      });
    } else if (options?.allowedNodeTypes) {
      // Partial execution (Batch Phase A) leaves run pending/running cleanly for Phase B
      this.updateRunStatus(runId, 'running', null);
    }

    return this.loadRun(runId);
  }

  /**
   * Resumes a specific `paused_human` node (persisted in SQLite across restarts).
   */
  async resumeRunNode(runId: string, req: ResumeRunRequest): Promise<WorkflowRun> {
    return this.withRunMutex(runId, async () => {
      const run = this.loadRun(runId);
      const workflow = this.loadWorkflow(run.workflowId);
      const executions = this.loadNodeExecutions(runId);
      const target = executions.find((e) => e.nodeId === req.nodeId);

      if (!target) {
        throw new Error(`Node "${req.nodeId}" not found in run "${runId}".`);
      }
      if (target.status !== 'paused_human') {
        throw new Error(
          `Node "${req.nodeId}" is in status "${target.status}", expected "paused_human".`,
        );
      }

      if (req.decision === 'rejected') {
        const now = new Date().toISOString();
        const reason = req.notes || `Rejected at human gate by ${req.reviewer}.`;
        this.updateNodeExecution(runId, req.nodeId, {
          status: 'failed',
          finishedAt: now,
          errorMessage: reason,
          logs: [...target.logs, `[Human Gate] Rejected by ${req.reviewer}: ${reason}`],
        });
        this.updateRunStatus(runId, 'failed', reason);
        this.sseHub.publish(runId, {
          type: 'run_failed',
          runId,
          errorMessage: reason,
          timestamp: now,
        });
        return this.loadRun(runId);
      }

      // Record human audit log on linked episode when applicable
      if (run.episodeId) {
        const nodeDef = workflow.graph.nodes.find((n) => n.id === req.nodeId);
        const rawGate = String(nodeDef?.config?.gate ?? 'G2_VISUAL_CONTINUITY');
        const normalizedGate: 'G1_STORY_FACT' | 'G2_VISUAL_CONTINUITY' | 'G3_COMPLIANCE_PUBLISH' =
          rawGate === 'G1_STORY_FACT'
            ? 'G1_STORY_FACT'
            : rawGate === 'G3_COMPLIANCE_PUBLISH'
              ? 'G3_COMPLIANCE_PUBLISH'
              : 'G2_VISUAL_CONTINUITY';
        this.appendEpisodeAuditLog(run.episodeId, {
          gate: normalizedGate,
          reviewer: req.reviewer,
          decision: 'approved',
          notes: req.notes,
          checkedItems: req.checkedItems,
          timestamp: new Date().toISOString(),
        });
      }

      // Move only this paused node back to pending and pass the human approval payload
      this.updateNodeExecution(runId, req.nodeId, {
        status: 'pending',
        logs: [
          ...target.logs,
          `[Human Gate] Approved by ${req.reviewer}${req.notes ? `: ${req.notes}` : ''}`,
        ],
      });

      return this.executeRunUnlocked(runId, {
        resumePayloads: {
          [req.nodeId]: req,
        },
      });
    });
  }

  /**
   * Resets ONLY `targetNodeId` and its downstream nodes while preserving
   * all upstream `completed` outputs and artifacts in SQLite.
   */
  async retryFromNode(runId: string, targetNodeId: string): Promise<WorkflowRun> {
    return this.withRunMutex(runId, async () => {
      const run = this.loadRun(runId);
      const workflow = this.loadWorkflow(run.workflowId);
      const nodeExists = workflow.graph.nodes.some((n) => n.id === targetNodeId);
      if (!nodeExists) {
        throw new Error(`Node "${targetNodeId}" does not exist in workflow "${workflow.id}".`);
      }

      const toReset = getDownstreamNodeIds(workflow.graph, targetNodeId);
      const now = new Date().toISOString();

      withTransaction(this.db, () => {
        const resetStmt = this.db.prepare(
          `UPDATE node_executions
           SET status = 'pending',
               attempt = 0,
               branch_taken = NULL,
               output_json = NULL,
               artifacts_json = '[]',
               logs_json = ?,
               started_at = NULL,
               finished_at = NULL,
               error_message = NULL
           WHERE run_id = ? AND node_id = ?`,
        );
        for (const nodeId of toReset) {
          resetStmt.run(
            JSON.stringify([`[Retry] Reset downstream from node "${targetNodeId}" at ${now}`]),
            runId,
            nodeId,
          );
        }
        this.db
          .prepare(
            'UPDATE workflow_runs SET status = ?, finished_at = NULL, error_message = NULL, updated_at = ? WHERE id = ?',
          )
          .run('running', now, runId);
      });

      return this.executeRunUnlocked(runId);
    });
  }

  /**
   * Batch Fan-Out Execution (`batch_runs`):
   * - Phase A: Runs sequential state/script nodes across episodeIds[0..N-1] so State[N-1] -> State[N].
   * - Phase B: Fans out generation/post-prod/publish across all episodes bounded by `Semaphore(maxConcurrency)`.
   */
  async startBatchRun(opts: StartBatchOptions): Promise<BatchExecutionSummary> {
    const workflow = this.loadWorkflow(opts.workflowId);
    const validation = validateDag(workflow.graph);
    if (!validation.valid) {
      throw new Error(`Invalid DAG for batch run: ${validation.errors.join(' ')}`);
    }

    const batchId = `batch_${crypto.randomUUID().slice(0, 12)}`;
    const maxConcurrency = Math.max(1, Math.min(8, opts.maxConcurrency ?? 4));
    const executionMode: ExecutionMode = opts.executionMode ?? 'dry_run';
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO batch_runs (
          id, workflow_id, series_id, episode_ids_json, status,
          max_concurrency, completed_count, failed_count, total_count,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        batchId,
        opts.workflowId,
        opts.seriesId,
        JSON.stringify(opts.episodeIds),
        'phase_a_sequential',
        maxConcurrency,
        0,
        0,
        opts.episodeIds.length,
        now,
        now,
      );

    // Create child workflow runs linked by `batch_run_id`
    const childRuns: WorkflowRun[] = opts.episodeIds.map((episodeId) =>
      this.createRun({
        workflowId: opts.workflowId,
        episodeId,
        batchRunId: batchId,
        executionMode,
      }),
    );

    // Phase A: Sequential state/script propagation across episodes
    for (const child of childRuns) {
      await this.executeRun(child.id, {
        allowedNodeTypes: PHASE_A_SEQUENTIAL_NODE_TYPES,
      });
    }

    // Phase B: Parallel fan-out bounded by Semaphore(maxConcurrency)
    this.db
      .prepare('UPDATE batch_runs SET status = ?, updated_at = ? WHERE id = ?')
      .run('phase_b_fanout', new Date().toISOString(), batchId);

    const semaphore = new Semaphore(maxConcurrency);
    const finalRuns = await Promise.all(
      childRuns.map((child) => semaphore.run(() => this.executeRun(child.id))),
    );

    const completedCount = finalRuns.filter((r) => r.status === 'completed').length;
    const failedCount = finalRuns.filter((r) => r.status === 'failed').length;
    const pausedCount = finalRuns.filter((r) => r.status === 'paused_human').length;

    const batchStatus: BatchRun['status'] =
      failedCount > 0
        ? 'failed'
        : pausedCount > 0
          ? 'paused_human'
          : completedCount === finalRuns.length
            ? 'completed'
            : 'phase_b_fanout';

    this.db
      .prepare(
        'UPDATE batch_runs SET status = ?, completed_count = ?, failed_count = ?, updated_at = ? WHERE id = ?',
      )
      .run(batchStatus, completedCount, failedCount, new Date().toISOString(), batchId);

    return {
      batchRun: this.loadBatchRun(batchId),
      runs: finalRuns,
    };
  }

  // ==========================================================================
  // Internal Node Execution with Acyclic RetryPolicy (<= 3) & Checkpointing
  // ==========================================================================

  private async executeSingleNode(
    runId: string,
    workflow: WorkflowRecord,
    node: WorkflowNode,
    incomingEdges: Array<{ source: string }>,
    allIncomingEdges: Record<string, Array<{ source: string }>>,
    execByNodeId: Map<string, NodeExecution>,
    resumePayload?: ResumeRunRequest,
  ): Promise<boolean> {
    const currentExec = execByNodeId.get(node.id)!;
    const maxRetries = Math.min(3, Math.max(0, node.retryPolicy?.maxRetries ?? currentExec.maxRetries));
    const budgetCapUsd = node.retryPolicy?.budgetCapUsd ?? Number.POSITIVE_INFINITY;
    const backoffMs = Math.min(2000, node.retryPolicy?.backoffMs ?? 50);

    // Merge completed transitive ancestor outputs into `upstreamOutputs` via reverse BFS.
    // Direct incoming edges are inserted first so they always take precedence over older ancestors,
    // while multi-hop nodes (e.g. shot_prompt_director after contact_sheet, compliance_packaging_gate)
    // retain full access to bibleOut, scriptOut, audioOut, and triggerOut.
    const upstreamOutputs: Record<string, Record<string, unknown>> = {};
    const visitedAncestors = new Set<string>([node.id]);
    const bfsQueue: string[] = [];

    for (const edge of incomingEdges) {
      if (!visitedAncestors.has(edge.source)) {
        visitedAncestors.add(edge.source);
        bfsQueue.push(edge.source);
      }
    }

    while (bfsQueue.length > 0) {
      const ancestorId = bfsQueue.shift()!;
      const srcExec = execByNodeId.get(ancestorId);
      if (srcExec && srcExec.status === 'completed' && srcExec.outputJson) {
        upstreamOutputs[ancestorId] = srcExec.outputJson;
      }
      for (const parentEdge of allIncomingEdges[ancestorId] ?? []) {
        if (!visitedAncestors.has(parentEdge.source)) {
          visitedAncestors.add(parentEdge.source);
          bfsQueue.push(parentEdge.source);
        }
      }
    }

    const logs: string[] = [...currentExec.logs];
    let spentInNodeUsd = 0;

    for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
      const startedAt = new Date().toISOString();
      this.updateNodeExecution(runId, node.id, {
        status: 'running',
        attempt,
        inputJson: {
          config: node.config,
          upstreamKeys: Object.keys(upstreamOutputs),
          resumed: Boolean(resumePayload),
        },
        startedAt,
        logs,
      });

      this.sseHub.publish(runId, {
        type: 'node_started',
        runId,
        nodeId: node.id,
        nodeType: node.type,
        attempt,
        timestamp: startedAt,
      });

      const logFn = (message: string): void => {
        logs.push(message);
        this.db
          .prepare('UPDATE node_executions SET logs_json = ? WHERE run_id = ? AND node_id = ?')
          .run(JSON.stringify(logs), runId, node.id);
        this.sseHub.publish(runId, {
          type: 'node_log',
          runId,
          nodeId: node.id,
          message,
          timestamp: new Date().toISOString(),
        });
      };

      const run = this.loadRun(runId);
      const ctx: NodeExecutionContext = {
        db: this.db,
        dataDir: this.dataDir,
        run,
        workflow,
        node,
        attempt,
        executionMode: run.executionMode,
        caseId: workflow.caseId,
        launchParams: workflow.launchParams,
        upstreamOutputs,
        humanResumePayload: resumePayload
          ? {
              decision: resumePayload.decision,
              reviewer: resumePayload.reviewer,
              notes: resumePayload.notes,
              checkedItems: resumePayload.checkedItems,
              payload: resumePayload.payload,
            }
          : undefined,
        log: logFn,
      };

      try {
        const executor = this.executors[node.type] ?? defaultNodeExecutor;
        const result = await executor(ctx);

        const costDelta = result.estimatedCostUsd ?? 0;
        const creditDelta = result.flowCreditsUsed ?? 0;
        if (costDelta > 0 || creditDelta > 0) {
          spentInNodeUsd += costDelta;
          this.db
            .prepare(
              `UPDATE workflow_runs
               SET total_estimated_cost_usd = total_estimated_cost_usd + ?,
                   total_flow_credits = total_flow_credits + ?,
                   updated_at = ?
               WHERE id = ?`,
            )
            .run(costDelta, creditDelta, new Date().toISOString(), runId);
        }

        if (result.status === 'paused_human') {
          const reason = result.pauseReason ?? `Waiting for human approval at "${node.label}".`;
          logs.push(`[Paused] ${reason}`);
          this.updateNodeExecution(runId, node.id, {
            status: 'paused_human',
            outputJson: result.output ?? null,
            artifacts: result.artifacts ?? [],
            logs,
          });
          this.sseHub.publish(runId, {
            type: 'node_paused_human',
            runId,
            nodeId: node.id,
            nodeType: node.type,
            reason,
            timestamp: new Date().toISOString(),
          });
          return false;
        }

        if (result.status === 'completed') {
          const finishedAt = new Date().toISOString();
          this.updateNodeExecution(runId, node.id, {
            status: 'completed',
            branchTaken: result.branchTaken ?? null,
            outputJson: result.output ?? {},
            artifacts: result.artifacts ?? [],
            logs,
            finishedAt,
            errorMessage: null,
          });
          this.sseHub.publish(runId, {
            type: 'node_completed',
            runId,
            nodeId: node.id,
            nodeType: node.type,
            branchTaken: result.branchTaken ?? null,
            outputJson: result.output ?? {},
            artifacts: result.artifacts ?? [],
            timestamp: finishedAt,
          });
          return false;
        }

        // Failed status returned from executor
        const errMsg = result.errorMessage ?? `Node "${node.id}" failed.`;
        const canRetry =
          Boolean(result.retryable) && attempt <= maxRetries && spentInNodeUsd < budgetCapUsd;
        if (canRetry) {
          logFn(`[Retry ${attempt}/${maxRetries}] ${errMsg}`);
          if (backoffMs > 0) {
            await new Promise((r) => setTimeout(r, backoffMs));
          }
          continue;
        }

        this.markNodeFailed(runId, node, logs, errMsg);
        return true;
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        const canRetry = attempt <= maxRetries && spentInNodeUsd < budgetCapUsd;
        if (canRetry) {
          logFn(`[Retry ${attempt}/${maxRetries}] Exception: ${errMsg}`);
          if (backoffMs > 0) {
            await new Promise((r) => setTimeout(r, backoffMs));
          }
          continue;
        }
        this.markNodeFailed(runId, node, logs, errMsg);
        return true;
      }
    }

    return true;
  }

  private markNodeFailed(runId: string, node: WorkflowNode, logs: string[], errMsg: string): void {
    const finishedAt = new Date().toISOString();
    logs.push(`[Failed] ${errMsg}`);
    this.updateNodeExecution(runId, node.id, {
      status: 'failed',
      logs,
      finishedAt,
      errorMessage: errMsg,
    });
    this.sseHub.publish(runId, {
      type: 'node_failed',
      runId,
      nodeId: node.id,
      nodeType: node.type,
      errorMessage: errMsg,
      timestamp: finishedAt,
    });
  }

  private updateRunStatus(
    runId: string,
    status: WorkflowRunStatus,
    errorMessage: string | null,
  ): void {
    const now = new Date().toISOString();
    const finishedAt = status === 'completed' || status === 'failed' ? now : null;
    this.db
      .prepare(
        `UPDATE workflow_runs
         SET status = ?, error_message = ?, finished_at = COALESCE(?, finished_at), updated_at = ?
         WHERE id = ?`,
      )
      .run(status, errorMessage, finishedAt, now, runId);
  }

  private updateNodeExecution(
    runId: string,
    nodeId: string,
    patch: {
      status?: NodeExecutionStatus;
      attempt?: number;
      branchTaken?: string | null;
      inputJson?: Record<string, unknown> | null;
      outputJson?: Record<string, unknown> | null;
      artifacts?: ExecutionArtifact[];
      logs?: string[];
      startedAt?: string | null;
      finishedAt?: string | null;
      errorMessage?: string | null;
    },
  ): void {
    const sets: string[] = [];
    const values: Array<string | number | null> = [];

    if (patch.status !== undefined) {
      sets.push('status = ?');
      values.push(patch.status);
    }
    if (patch.attempt !== undefined) {
      sets.push('attempt = ?');
      values.push(patch.attempt);
    }
    if (patch.branchTaken !== undefined) {
      sets.push('branch_taken = ?');
      values.push(patch.branchTaken);
    }
    if (patch.inputJson !== undefined) {
      sets.push('input_json = ?');
      values.push(patch.inputJson ? JSON.stringify(patch.inputJson) : null);
    }
    if (patch.outputJson !== undefined) {
      sets.push('output_json = ?');
      values.push(patch.outputJson ? JSON.stringify(patch.outputJson) : null);
    }
    if (patch.artifacts !== undefined) {
      sets.push('artifacts_json = ?');
      values.push(JSON.stringify(patch.artifacts));
    }
    if (patch.logs !== undefined) {
      sets.push('logs_json = ?');
      values.push(JSON.stringify(patch.logs));
    }
    if (patch.startedAt !== undefined) {
      sets.push('started_at = ?');
      values.push(patch.startedAt);
    }
    if (patch.finishedAt !== undefined) {
      sets.push('finished_at = ?');
      values.push(patch.finishedAt);
    }
    if (patch.errorMessage !== undefined) {
      sets.push('error_message = ?');
      values.push(patch.errorMessage);
    }

    if (sets.length === 0) return;
    values.push(runId, nodeId);
    this.db
      .prepare(`UPDATE node_executions SET ${sets.join(', ')} WHERE run_id = ? AND node_id = ?`)
      .run(...values);
  }

  private appendEpisodeAuditLog(
    episodeId: string,
    entry: {
      gate: 'G1_STORY_FACT' | 'G2_VISUAL_CONTINUITY' | 'G3_COMPLIANCE_PUBLISH';
      reviewer: string;
      decision: 'approved' | 'rejected' | 'revision_requested';
      notes: string;
      checkedItems: string[];
      timestamp: string;
    },
  ): void {
    const row = this.db
      .prepare('SELECT human_audit_log_json FROM episodes WHERE id = ?')
      .get(episodeId) as { human_audit_log_json?: string } | undefined;
    if (!row) return;
    const current = safeJsonParse<unknown[]>(row.human_audit_log_json, []);
    current.push(entry);
    this.db
      .prepare('UPDATE episodes SET human_audit_log_json = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(current), new Date().toISOString(), episodeId);
  }
}

// Default safe fallback executor (used in isolated engine tests when custom registry is omitted)
async function defaultNodeExecutor(ctx: NodeExecutionContext): Promise<NodeExecutionResult> {
  const meta = NODE_CATALOG[ctx.node.type];
  if (meta.isHumanPauseNode && !ctx.humanResumePayload) {
    return {
      status: 'paused_human',
      pauseReason: `Awaiting human checkpoint at ${ctx.node.label}`,
      output: { waitingNode: ctx.node.id },
    };
  }
  ctx.log(`Executed ${ctx.node.type} (${ctx.node.id}) in ${ctx.executionMode} mode.`);
  return {
    status: 'completed',
    branchTaken: ctx.node.type === 'continuity_critic_gate' ? 'pass' : null,
    output: {
      nodeId: ctx.node.id,
      nodeType: ctx.node.type,
      resumedBy: ctx.humanResumePayload?.reviewer ?? null,
    },
  };
}

// ============================================================================
// Row Mappers
// ============================================================================

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || raw.trim().length === 0) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function mapWorkflowRow(row: Record<string, unknown>): WorkflowRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    description: String(row.description ?? ''),
    caseId: String(row.case_id) as CaseId,
    channelId: row.channel_id ? String(row.channel_id) : null,
    seriesId: row.series_id ? String(row.series_id) : null,
    episodeId: row.episode_id ? String(row.episode_id) : null,
    upstreamRefAttached: Boolean(row.upstream_ref_attached),
    launchParams: safeJsonParse<Record<string, unknown>>(row.launch_params_json, {}),
    graph: safeJsonParse<WorkflowGraph>(row.graph_json, { nodes: [], edges: [] }),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapRunRow(row: Record<string, unknown>): WorkflowRun {
  return {
    id: String(row.id),
    workflowId: String(row.workflow_id),
    batchRunId: row.batch_run_id ? String(row.batch_run_id) : null,
    episodeId: row.episode_id ? String(row.episode_id) : null,
    caseId: String(row.case_id) as CaseId,
    executionMode: String(row.execution_mode) as ExecutionMode,
    status: String(row.status) as WorkflowRunStatus,
    totalEstimatedCostUsd: Number(row.total_estimated_cost_usd ?? 0),
    totalFlowCredits: Number(row.total_flow_credits ?? 0),
    startedAt: row.started_at ? String(row.started_at) : null,
    finishedAt: row.finished_at ? String(row.finished_at) : null,
    errorMessage: row.error_message ? String(row.error_message) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapNodeExecutionRow(row: Record<string, unknown>): NodeExecution {
  return {
    id: String(row.id),
    runId: String(row.run_id),
    nodeId: String(row.node_id),
    nodeType: String(row.node_type) as NodeType,
    status: String(row.status) as NodeExecutionStatus,
    attempt: Number(row.attempt ?? 0),
    maxRetries: Number(row.max_retries ?? 2),
    branchTaken: row.branch_taken ? String(row.branch_taken) : null,
    inputJson: safeJsonParse<Record<string, unknown> | null>(row.input_json, null),
    outputJson: safeJsonParse<Record<string, unknown> | null>(row.output_json, null),
    artifacts: safeJsonParse<ExecutionArtifact[]>(row.artifacts_json, []),
    logs: safeJsonParse<string[]>(row.logs_json, []),
    startedAt: row.started_at ? String(row.started_at) : null,
    finishedAt: row.finished_at ? String(row.finished_at) : null,
    errorMessage: row.error_message ? String(row.error_message) : null,
  };
}

export function mapBatchRow(row: Record<string, unknown>): BatchRun {
  return {
    id: String(row.id),
    workflowId: String(row.workflow_id),
    seriesId: row.series_id ? String(row.series_id) : null,
    episodeIds: safeJsonParse<string[]>(row.episode_ids_json, []),
    status: String(row.status) as BatchRun['status'],
    maxConcurrency: Number(row.max_concurrency ?? 4),
    completedCount: Number(row.completed_count ?? 0),
    failedCount: Number(row.failed_count ?? 0),
    totalCount: Number(row.total_count ?? 0),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}
