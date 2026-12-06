import type { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import {
  ResumeRunRequestSchema,
  StartBatchRunRequestSchema,
  StartRunRequestSchema,
  type RunSseEvent,
} from '@shared/index';
import { WorkflowRunner, mapRunRow } from '../engine/runner';
import { RunSseHub } from '../engine/sse-hub';
import { dispatchN8nCallbacksForRun } from '../services/n8n-callback-service';

export function createRunsRoutes(
  db: DatabaseSync,
  runner: WorkflowRunner,
  sseHub: RunSseHub,
  overrideDataDir?: string,
): Hono {
  const app = new Hono();

  app.get('/', (c) => {
    const limit = Math.min(100, Math.max(1, Number(c.req.query('limit') ?? 40) || 40));
    const workflowId = c.req.query('workflowId')?.trim();
    const rows = workflowId
      ? (db
          .prepare('SELECT * FROM workflow_runs WHERE workflow_id = ? ORDER BY created_at DESC LIMIT ?')
          .all(workflowId, limit) as Array<Record<string, unknown>>)
      : (db
          .prepare('SELECT * FROM workflow_runs ORDER BY created_at DESC LIMIT ?')
          .all(limit) as Array<Record<string, unknown>>);
    const runs = rows.map(mapRunRow);
    const pausedRow = db
      .prepare("SELECT COUNT(*) AS c FROM node_executions WHERE status = 'paused_human'")
      .get() as { c: number };
    return c.json({
      runs,
      pausedCount: pausedRow.c,
    });
  });

  app.post('/', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = StartRunRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid start run request', details: parsed.error.flatten() }, 400);
    }

    try {
      const req = parsed.data;
      const isAsync = c.req.query('async') === '1';
      if (isAsync) {
        const created = runner.createRun(req);
        void runner.executeRun(created.id).catch((err) => {
          console.error(`[flowforge-runs] async executeRun(${created.id}) failed:`, err);
        });
        const workflow = runner.loadWorkflow(created.workflowId);
        const nodeExecutions = runner.loadNodeExecutions(created.id);
        return c.json(
          {
            run: created,
            workflow,
            nodeExecutions,
            pausedNodeIds: nodeExecutions.filter((n) => n.status === 'paused_human').map((n) => n.nodeId),
          },
          201,
        );
      }

      const finalRun = await runner.startAndExecuteRun(req);
      const workflow = runner.loadWorkflow(finalRun.workflowId);
      const nodeExecutions = runner.loadNodeExecutions(finalRun.id);
      return c.json(
        {
          run: finalRun,
          workflow,
          nodeExecutions,
          pausedNodeIds: nodeExecutions.filter((n) => n.status === 'paused_human').map((n) => n.nodeId),
        },
        201,
      );
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post('/batch', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = StartBatchRunRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid batch run payload', details: parsed.error.flatten() }, 400);
    }
    try {
      const summary = await runner.startBatchRun(parsed.data);
      return c.json(summary, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.get('/:id', (c) => {
    const runId = c.req.param('id');
    try {
      const run = runner.loadRun(runId);
      const workflow = runner.loadWorkflow(run.workflowId);
      const nodeExecutions = runner.loadNodeExecutions(runId);
      return c.json({
        run,
        workflow,
        nodeExecutions,
        pausedNodeIds: nodeExecutions.filter((n) => n.status === 'paused_human').map((n) => n.nodeId),
      });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 404);
    }
  });

  app.post('/:id/resume', async (c) => {
    const runId = c.req.param('id');
    const body = await c.req.json().catch(() => ({}));
    const parsed = ResumeRunRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid resume payload', details: parsed.error.flatten() }, 400);
    }
    try {
      const run = await runner.resumeRunNode(runId, parsed.data);
      const workflow = runner.loadWorkflow(run.workflowId);
      const nodeExecutions = runner.loadNodeExecutions(runId);
      const n8nCallbacks = await dispatchN8nCallbacksForRun(db, runId, overrideDataDir, {
        resumedNodeId: parsed.data.nodeId,
        reviewer: parsed.data.reviewer,
      });
      const now = new Date().toISOString();
      sseHub.publishBridge({
        type: 'run_resumed',
        runId,
        payload: { status: run.status, nodeId: parsed.data.nodeId, reviewer: parsed.data.reviewer },
        timestamp: now,
      });
      sseHub.publishBridge({
        type: 'queue_updated',
        runId,
        payload: { source: 'run_resumed', status: run.status, nodeId: parsed.data.nodeId },
        timestamp: now,
      });
      return c.json({
        run,
        workflow,
        nodeExecutions,
        pausedNodeIds: nodeExecutions.filter((n) => n.status === 'paused_human').map((n) => n.nodeId),
        n8nCallbacks,
      });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post('/:id/retry-from/:nodeId', async (c) => {
    const runId = c.req.param('id');
    const nodeId = c.req.param('nodeId');
    try {
      const run = await runner.retryFromNode(runId, nodeId);
      const workflow = runner.loadWorkflow(run.workflowId);
      const nodeExecutions = runner.loadNodeExecutions(runId);
      return c.json({
        run,
        workflow,
        nodeExecutions,
        pausedNodeIds: nodeExecutions.filter((n) => n.status === 'paused_human').map((n) => n.nodeId),
      });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  // Live SSE stream emitting typed `RunSseEvent` JSON messages
  app.get('/:id/stream', (c) => {
    const runId = c.req.param('id');
    try {
      const run = runner.loadRun(runId);
      const nodeExecutions = runner.loadNodeExecutions(runId);

      return streamSSE(c, async (stream) => {
        let closed = false;
        let resolveWait!: () => void;
        let heartbeat: ReturnType<typeof setInterval> | null = null;
        let unsubscribe: (() => void) | null = null;

        const cleanup = () => {
          if (closed) return;
          closed = true;
          if (heartbeat) {
            clearInterval(heartbeat);
            heartbeat = null;
          }
          unsubscribe?.();
          unsubscribe = null;
          resolveWait?.();
        };

        const snapshot: RunSseEvent = {
          type: 'run_snapshot',
          run,
          nodeExecutions,
          timestamp: new Date().toISOString(),
        };
        try {
          await stream.writeSSE({
            event: snapshot.type,
            data: JSON.stringify(snapshot),
          });
        } catch {
          cleanup();
          return;
        }

        unsubscribe = sseHub.subscribe(runId, (event) => {
          if (closed) return;
          return stream
            .writeSSE({
              event: event.type,
              data: JSON.stringify(event),
            })
            .catch(() => {
              cleanup();
            });
        });

        heartbeat = setInterval(() => {
          if (closed) return;
          const hb: RunSseEvent = {
            type: 'heartbeat',
            timestamp: new Date().toISOString(),
          };
          void stream
            .writeSSE({
              event: 'heartbeat',
              data: JSON.stringify(hb),
            })
            .catch(() => {
              cleanup();
            });
        }, 15_000);

        await new Promise<void>((resolve) => {
          resolveWait = resolve;
          stream.onAbort(() => {
            cleanup();
          });
        });
      });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 404);
    }
  });

  return app;
}
