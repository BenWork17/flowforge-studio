import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { SaveWorkflowRequestSchema, WorkflowGraphSchema } from '@shared/index';
import { validateDag } from '../engine/dag-validator';
import { exportCaseWorkflowToN8n } from '../engine/n8n-exporter';
import { mapWorkflowRow } from '../engine/runner';
import { sanitizeSlug } from '../services/ffmpeg-service';

export function createWorkflowRoutes(db: DatabaseSync): Hono {
  const app = new Hono();

  app.get('/', (c) => {
    const rows = db
      .prepare('SELECT * FROM workflows ORDER BY updated_at DESC')
      .all() as Array<Record<string, unknown>>;
    return c.json({ workflows: rows.map(mapWorkflowRow) });
  });

  app.get('/:id', (c) => {
    const row = db
      .prepare('SELECT * FROM workflows WHERE id = ?')
      .get(c.req.param('id')) as Record<string, unknown> | undefined;
    if (!row) {
      return c.json({ error: `Workflow "${c.req.param('id')}" not found.` }, 404);
    }
    return c.json({ workflow: mapWorkflowRow(row) });
  });

  app.post('/', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = SaveWorkflowRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid workflow payload', details: parsed.error.flatten() }, 400);
    }
    const dagCheck = validateDag(parsed.data.graph);
    if (!dagCheck.valid) {
      return c.json({ error: 'Cyclic or invalid DAG', dagCheck }, 400);
    }

    const id = `wf_${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    const req = parsed.data;

    db.prepare(
      `INSERT INTO workflows (
        id, name, description, case_id, channel_id, series_id, episode_id,
        upstream_ref_attached, launch_params_json, graph_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      req.name,
      req.description,
      req.caseId,
      req.channelId ?? null,
      req.seriesId ?? null,
      req.episodeId ?? null,
      req.upstreamRefAttached ? 1 : 0,
      JSON.stringify(req.launchParams),
      JSON.stringify(req.graph),
      now,
      now,
    );

    const row = db.prepare('SELECT * FROM workflows WHERE id = ?').get(id) as Record<string, unknown>;
    return c.json({ workflow: mapWorkflowRow(row), dagCheck }, 201);
  });

  app.put('/:id', async (c) => {
    const id = c.req.param('id');
    const existing = db.prepare('SELECT * FROM workflows WHERE id = ?').get(id);
    if (!existing) {
      return c.json({ error: `Workflow "${id}" not found.` }, 404);
    }

    const body = await c.req.json().catch(() => ({}));
    const parsed = SaveWorkflowRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid workflow payload', details: parsed.error.flatten() }, 400);
    }

    const dagCheck = validateDag(parsed.data.graph);
    if (!dagCheck.valid) {
      return c.json({ error: 'Cyclic or invalid DAG blocked by Kahn validator', dagCheck }, 400);
    }

    const now = new Date().toISOString();
    const req = parsed.data;
    db.prepare(
      `UPDATE workflows
       SET name = ?, description = ?, case_id = ?, channel_id = ?, series_id = ?,
           episode_id = ?, upstream_ref_attached = ?, launch_params_json = ?,
           graph_json = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      req.name,
      req.description,
      req.caseId,
      req.channelId ?? null,
      req.seriesId ?? null,
      req.episodeId ?? null,
      req.upstreamRefAttached ? 1 : 0,
      JSON.stringify(req.launchParams),
      JSON.stringify(req.graph),
      now,
      id,
    );

    const row = db.prepare('SELECT * FROM workflows WHERE id = ?').get(id) as Record<string, unknown>;
    return c.json({ workflow: mapWorkflowRow(row), dagCheck });
  });

  app.delete('/:id', (c) => {
    const info = db.prepare('DELETE FROM workflows WHERE id = ?').run(c.req.param('id'));
    if (info.changes === 0) {
      return c.json({ error: `Workflow "${c.req.param('id')}" not found.` }, 404);
    }
    return c.json({ deleted: true, id: c.req.param('id') });
  });

  app.post('/:id/validate', async (c) => {
    const id = c.req.param('id');
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    if (body.graph) {
      const parsedGraph = WorkflowGraphSchema.safeParse(body.graph);
      if (!parsedGraph.success) {
        return c.json({ valid: false, errors: ['Malformed graph structure'] }, 400);
      }
      return c.json(validateDag(parsedGraph.data));
    }
    const row = db.prepare('SELECT * FROM workflows WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      return c.json({ error: `Workflow "${id}" not found.` }, 404);
    }
    return c.json(validateDag(mapWorkflowRow(row).graph));
  });

  const handleExportN8n = (id: string, asDownload: boolean) => {
    const row = db.prepare('SELECT * FROM workflows WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      return { status: 404 as const, error: `Workflow "${id}" not found.` };
    }
    const wf = mapWorkflowRow(row);
    try {
      const exported = exportCaseWorkflowToN8n(wf);
      const filename = `n8n-workflow-${wf.caseId.toLowerCase()}-${sanitizeSlug(wf.name, 'flow')}.json`;
      return { status: 200 as const, exported, filename, asDownload };
    } catch (err) {
      return {
        status: 400 as const,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  };

  for (const suffix of ['export-n8n', 'export/n8n']) {
    app.get(`/:id/${suffix}`, (c) => {
      const asDownload = c.req.query('download') === '1';
      const res = handleExportN8n(c.req.param('id'), asDownload);
      if (res.status !== 200) {
        return c.json({ error: res.error }, res.status);
      }
      if (res.asDownload) {
        return new Response(JSON.stringify(res.exported, null, 2), {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Disposition': `attachment; filename="${res.filename}"`,
          },
        });
      }
      return c.json(res.exported);
    });
  }

  return app;
}
