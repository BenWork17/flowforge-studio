import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { WorkflowGraph } from '@shared/index';
import { isWalModeEnabled, openDatabase } from '../server/db/client';
import { seedDatabase } from '../server/db/seed';
import { getDownstreamNodeIds, validateDag } from '../server/engine/dag-validator';
import { WorkflowRunner } from '../server/engine/runner';
import { RunSseHub } from '../server/engine/sse-hub';
import type { NodeExecutorRegistry } from '../server/engine/types';

const tempDirs: string[] = [];

function createTempEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowforge-dag-test-'));
  tempDirs.push(dir);
  const dbPath = path.join(dir, 'test.sqlite');
  const db = openDatabase(dbPath);
  seedDatabase(db);
  return { dir, dbPath, db };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore Windows transient locks
    }
  }
});

describe('Kahn Topological Validator & Stateful SQLite DAG Runner', () => {
  it('blocks cyclic graphs and retryPolicy > 3', () => {
    const cyclicGraph: WorkflowGraph = {
      nodes: [
        { id: 'n1', type: 'channel_series_trigger', label: 'Start', position: { x: 0, y: 0 }, config: {} },
        { id: 'n2', type: 'api_video_generator', label: 'Gen', position: { x: 200, y: 0 }, config: {} },
        { id: 'n3', type: 'continuity_critic_gate', label: 'QA', position: { x: 400, y: 0 }, config: {} },
      ],
      edges: [
        { id: 'e1', source: 'n1', target: 'n2' },
        { id: 'e2', source: 'n2', target: 'n3' },
        { id: 'e3', source: 'n3', target: 'n2', sourceHandle: 'escalate' }, // illegal backward cycle!
      ],
    };

    const res = validateDag(cyclicGraph);
    expect(res.valid).toBe(false);
    expect(res.cycleNodeIds).toContain('n2');
    expect(res.cycleNodeIds).toContain('n3');

    const overRetryGraph: WorkflowGraph = {
      nodes: [
        {
          id: 'n1',
          type: 'api_video_generator',
          label: 'Gen',
          position: { x: 0, y: 0 },
          config: {},
          retryPolicy: { maxRetries: 5, budgetCapUsd: 10, backoffMs: 10 },
        },
      ],
      edges: [],
    };
    expect(validateDag(overRetryGraph).valid).toBe(false);
  });

  it('persists paused_human checkpoint across SQLite DB close/reopen (server restart)', async () => {
    const { dir, dbPath, db } = createTempEnv();
    expect(isWalModeEnabled(db)).toBe(true);

    // Confirm `workflow_runs` table intentionally has NO single `current_node_id` column
    const cols = db.prepare('PRAGMA table_info(workflow_runs)').all() as Array<{ name: string }>;
    expect(cols.some((c) => c.name === 'current_node_id')).toBe(false);
    expect(cols.some((c) => c.name === 'batch_run_id')).toBe(true);

    const runner1 = new WorkflowRunner(db, {}, new RunSseHub(), dir);
    const run = await runner1.startAndExecuteRun({
      workflowId: 'wf_c2_sg2099_drama',
      episodeId: 'ep_sg2099_e2',
      executionMode: 'dry_run',
    });

    expect(run.status).toBe('paused_human');
    const pausedBefore = runner1
      .loadNodeExecutions(run.id)
      .filter((e) => e.status === 'paused_human')
      .map((e) => e.nodeId);
    expect(pausedBefore).toEqual(['c2_flow_bridge']);

    // Simulate full server shutdown & restart by closing and reopening the SQLite WAL DB!
    db.close();
    const reopenedDb = openDatabase(dbPath);
    try {
      const runner2 = new WorkflowRunner(reopenedDb, {}, new RunSseHub(), dir);
      const reloaded = runner2.loadRun(run.id);
      expect(reloaded.status).toBe('paused_human');

      const resumed = await runner2.resumeRunNode(run.id, {
        nodeId: 'c2_flow_bridge',
        decision: 'approved',
        reviewer: 'Director Test',
        notes: 'Take verified after restart',
        checkedItems: ['last_frame_ok'],
      });

      expect(resumed.status).toBe('completed');
      const finalExecs = runner2.loadNodeExecutions(run.id);
      // Since default critic takes 'pass', c2_gate2_escalate must be skipped cleanly!
      expect(finalExecs.find((e) => e.nodeId === 'c2_gate2_escalate')?.status).toBe('skipped');
      expect(finalExecs.find((e) => e.nodeId === 'c2_publish_commit')?.status).toBe('completed');
    } finally {
      reopenedDb.close();
    }
  });

  it('supports multiple simultaneous paused_human nodes in parallel branches', async () => {
    const { dir, db } = createTempEnv();
    try {
      const parallelPauseGraph: WorkflowGraph = {
        nodes: [
          { id: 't', type: 'channel_series_trigger', label: 'Trigger', position: { x: 0, y: 0 }, config: {} },
          { id: 'gA', type: 'human_approval_gate', label: 'Gate A', position: { x: 200, y: 0 }, config: { gate: 'G1_STORY_FACT' } },
          { id: 'gB', type: 'human_approval_gate', label: 'Gate B', position: { x: 200, y: 200 }, config: { gate: 'G2_VISUAL_CONTINUITY' } },
          { id: 'join', type: 'multi_channel_publisher', label: 'Publish', position: { x: 400, y: 100 }, config: {} },
        ],
        edges: [
          { id: 'e1', source: 't', target: 'gA' },
          { id: 'e2', source: 't', target: 'gB' },
          { id: 'e3', source: 'gA', target: 'join' },
          { id: 'e4', source: 'gB', target: 'join' },
        ],
      };

      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO workflows (id, name, description, case_id, graph_json, launch_params_json, created_at, updated_at)
         VALUES ('wf_par_pause', 'Parallel Pause Test', '', 'C3', ?, '{}', ?, ?)`,
      ).run(JSON.stringify(parallelPauseGraph), now, now);

      const runner = new WorkflowRunner(db, {}, new RunSseHub(), dir);
      const run = await runner.startAndExecuteRun({ workflowId: 'wf_par_pause' });
      expect(run.status).toBe('paused_human');

      const pausedIds = runner
        .loadNodeExecutions(run.id)
        .filter((n) => n.status === 'paused_human')
        .map((n) => n.nodeId)
        .sort();
      expect(pausedIds).toEqual(['gA', 'gB']);

      // Approve only Gate A -> run MUST remain paused_human waiting for Gate B!
      const afterA = await runner.resumeRunNode(run.id, {
        nodeId: 'gA',
        decision: 'approved',
        reviewer: 'QA',
        notes: '',
        checkedItems: [],
      });
      expect(afterA.status).toBe('paused_human');

      // Approve Gate B -> join executes and run completes!
      const afterB = await runner.resumeRunNode(run.id, {
        nodeId: 'gB',
        decision: 'approved',
        reviewer: 'QA',
        notes: '',
        checkedItems: [],
      });
      expect(afterB.status).toBe('completed');
    } finally {
      db.close();
    }
  });

  it('retries internal node errors up to retryPolicy.maxRetries and retry-from-node preserves upstream outputs', async () => {
    const { dir, db } = createTempEnv();
    try {
      let scriptRuns = 0;
      let genAttempts = 0;

      const customRegistry: NodeExecutorRegistry = {
        channel_series_trigger: async () => ({ status: 'completed', output: { seedVal: 42 } }),
        story_script_agent: async () => {
          scriptRuns++;
          return { status: 'completed', output: { scriptVersion: `v${scriptRuns}`, preservedToken: 'KEEP_ME' } };
        },
        api_video_generator: async () => {
          genAttempts++;
          if (genAttempts === 1) {
            return { status: 'failed', retryable: true, errorMessage: 'Transient API 503' };
          }
          return { status: 'completed', output: { takeAttempt: genAttempts } };
        },
        multi_channel_publisher: async () => ({ status: 'completed', output: { published: true } }),
      };

      const linearGraph: WorkflowGraph = {
        nodes: [
          { id: 'n1', type: 'channel_series_trigger', label: 'T', position: { x: 0, y: 0 }, config: {} },
          { id: 'n2', type: 'story_script_agent', label: 'S', position: { x: 100, y: 0 }, config: {} },
          {
            id: 'n3',
            type: 'api_video_generator',
            label: 'G',
            position: { x: 200, y: 0 },
            config: {},
            retryPolicy: { maxRetries: 2, budgetCapUsd: 10, backoffMs: 1 },
          },
          { id: 'n4', type: 'multi_channel_publisher', label: 'P', position: { x: 300, y: 0 }, config: {} },
        ],
        edges: [
          { id: 'e1', source: 'n1', target: 'n2' },
          { id: 'e2', source: 'n2', target: 'n3' },
          { id: 'e3', source: 'n3', target: 'n4' },
        ],
      };

      expect([...getDownstreamNodeIds(linearGraph, 'n3')].sort()).toEqual(['n3', 'n4']);

      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO workflows (id, name, description, case_id, graph_json, launch_params_json, created_at, updated_at)
         VALUES ('wf_retry_test', 'Retry Test', '', 'C1', ?, '{}', ?, ?)`,
      ).run(JSON.stringify(linearGraph), now, now);

      const runner = new WorkflowRunner(db, customRegistry, new RunSseHub(), dir);
      const run = await runner.startAndExecuteRun({ workflowId: 'wf_retry_test' });
      expect(run.status).toBe('completed');
      expect(scriptRuns).toBe(1);
      expect(genAttempts).toBe(2); // Failed once, succeeded on retry attempt #2!

      // Retry from n3: n2 MUST NOT re-run and MUST keep its preserved output!
      const retried = await runner.retryFromNode(run.id, 'n3');
      expect(retried.status).toBe('completed');
      expect(scriptRuns).toBe(1); // Upstream preserved!
      expect(genAttempts).toBe(3);
      const n2Exec = runner.loadNodeExecutions(run.id).find((e) => e.nodeId === 'n2');
      expect(n2Exec?.outputJson?.preservedToken).toBe('KEEP_ME');
    } finally {
      db.close();
    }
  });

  it('executes batch_runs Phase A sequentially (State[N-1] -> State[N]) then Phase B fan-out with Semaphore', async () => {
    const { dir, db } = createTempEnv();
    try {
      const phaseAOrder: string[] = [];
      let activePhaseB = 0;
      let maxConcurrentPhaseB = 0;

      const batchGraph: WorkflowGraph = {
        nodes: [
          { id: 't', type: 'channel_series_trigger', label: 'Trigger', position: { x: 0, y: 0 }, config: {} },
          { id: 's', type: 'story_script_agent', label: 'Script', position: { x: 100, y: 0 }, config: {} },
          { id: 'g', type: 'api_video_generator', label: 'Gen', position: { x: 200, y: 0 }, config: {} },
        ],
        edges: [
          { id: 'e1', source: 't', target: 's' },
          { id: 'e2', source: 's', target: 'g' },
        ],
      };

      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO workflows (id, name, description, case_id, series_id, graph_json, launch_params_json, created_at, updated_at)
         VALUES ('wf_batch_test', 'Batch Test', '', 'C2', 'series_sg2099_s1', ?, '{}', ?, ?)`,
      ).run(JSON.stringify(batchGraph), now, now);

      const registry: NodeExecutorRegistry = {
        channel_series_trigger: async (ctx) => ({ status: 'completed', output: { ep: ctx.run.episodeId } }),
        story_script_agent: async (ctx) => {
          phaseAOrder.push(String(ctx.run.episodeId));
          return { status: 'completed', output: { sequenced: true } };
        },
        api_video_generator: async () => {
          activePhaseB++;
          maxConcurrentPhaseB = Math.max(maxConcurrentPhaseB, activePhaseB);
          await new Promise((r) => setTimeout(r, 35));
          activePhaseB--;
          return { status: 'completed', output: { rendered: true } };
        },
      };

      const runner = new WorkflowRunner(db, registry, new RunSseHub(), dir);
      const summary = await runner.startBatchRun({
        workflowId: 'wf_batch_test',
        seriesId: 'series_sg2099_s1',
        episodeIds: ['ep_sg2099_e1', 'ep_sg2099_e2'],
        maxConcurrency: 2,
      });

      expect(summary.batchRun.status).toBe('completed');
      expect(summary.batchRun.completedCount).toBe(2);
      expect(phaseAOrder).toEqual(['ep_sg2099_e1', 'ep_sg2099_e2']);
      expect(maxConcurrentPhaseB).toBeLessThanOrEqual(2);
      expect(summary.runs.every((r) => r.batchRunId === summary.batchRun.id)).toBe(true);
    } finally {
      db.close();
    }
  });
});
