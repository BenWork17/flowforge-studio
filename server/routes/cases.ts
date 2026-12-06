import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import {
  CASE_BLUEPRINTS,
  CASE_BLUEPRINT_LIST,
  CaseAdvisorQuizSchema,
  CaseIdSchema,
  EconomicsRequestSchema,
  InstantiateCaseRequestSchema,
  NO_GO_CLICKBAIT_TRAPS,
  PRICING_2026,
  attachUpstreamReferenceModule,
  calculateSeriesEconomics,
  type CaseId,
} from '@shared/index';
import { validateDag } from '../engine/dag-validator';
import { mapWorkflowRow } from '../engine/runner';
import { adviseCaseAndEconomics } from '../services/ai-copilot-service';

export function createCasesRoutes(db: DatabaseSync, overrideDataDir?: string): Hono {
  const app = new Hono();

  app.get('/', (c) => {
    const cases = CASE_BLUEPRINT_LIST.map(({ launchInputSchema: _omit, ...rest }) => rest);
    return c.json({
      cases,
      noGoTraps: NO_GO_CLICKBAIT_TRAPS,
      pricing2026: PRICING_2026,
    });
  });

  app.post('/recommend', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = CaseAdvisorQuizSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid advisor quiz input', details: parsed.error.flatten() }, 400);
    }
    const result = await adviseCaseAndEconomics(db, parsed.data, overrideDataDir);
    return c.json(result);
  });

  app.post('/economics', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = EconomicsRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid economics input', details: parsed.error.flatten() }, 400);
    }
    const result = calculateSeriesEconomics(parsed.data);
    return c.json(result);
  });

  const handleInstantiate = async (caseIdRaw: string, body: Record<string, unknown>) => {
    const caseIdParsed = CaseIdSchema.safeParse(caseIdRaw);
    if (!caseIdParsed.success) {
      return { status: 400 as const, json: { error: `Unknown caseId "${caseIdRaw}". Expected C1–C6.` } };
    }
    const parsed = InstantiateCaseRequestSchema.safeParse({
      ...body,
      caseId: caseIdParsed.data,
    });
    if (!parsed.success) {
      return {
        status: 400 as const,
        json: { error: 'Invalid instantiate request', details: parsed.error.flatten() },
      };
    }

    const req = parsed.data;
    const bp = CASE_BLUEPRINTS[req.caseId as CaseId];
    const graph = req.attachUpstreamRefModule
      ? attachUpstreamReferenceModule(bp.defaultGraph, req.caseId)
      : bp.defaultGraph;

    const dagCheck = validateDag(graph);
    if (!dagCheck.valid) {
      return { status: 400 as const, json: { error: dagCheck.errors.join(' ') } };
    }

    const id = `wf_${req.caseId.toLowerCase()}_${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const defaultLaunchParams: Record<string, unknown> = {};
    for (const f of bp.launchFields) {
      defaultLaunchParams[f.key] = f.defaultValue;
    }

    const mergedLaunch = { ...defaultLaunchParams, ...req.launchParams };
    const name =
      req.name?.trim() ||
      `${bp.id} · ${bp.name}${req.attachUpstreamRefModule ? ' (+ #14 Ref DNA)' : ''}`;

    // Pick sensible default channel/series/episode if omitted — fallback to the user's latest existing
    // channel instead of hardcoding demo IDs ('ch_su_viet' / 'ch_saigon_2099').
    let resolvedChannelId: string | null = null;
    if (req.channelId && req.channelId.trim()) {
      const explicitChannel = db
        .prepare('SELECT id FROM channels WHERE id = ?')
        .get(req.channelId.trim()) as { id?: string } | undefined;
      resolvedChannelId = explicitChannel?.id ?? null;
    } else {
      const latestChannel = db
        .prepare('SELECT id FROM channels ORDER BY updated_at DESC, created_at DESC LIMIT 1')
        .get() as { id?: string } | undefined;
      resolvedChannelId = latestChannel?.id ?? null;
    }

    const defaultSeries =
      req.seriesId ??
      (resolvedChannelId
        ? (
            db
              .prepare('SELECT id FROM series WHERE channel_id = ? ORDER BY created_at DESC LIMIT 1')
              .get(resolvedChannelId) as { id?: string } | undefined
          )?.id ?? null
        : null);

    const defaultEpisode =
      req.episodeId ??
      (defaultSeries
        ? (
            db
              .prepare('SELECT id FROM episodes WHERE series_id = ? ORDER BY episode_number DESC LIMIT 1')
              .get(defaultSeries) as { id?: string } | undefined
          )?.id ?? null
        : null);

    db.prepare(
      `INSERT INTO workflows (
        id, name, description, case_id, channel_id, series_id, episode_id,
        upstream_ref_attached, launch_params_json, graph_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      name,
      bp.tagline,
      req.caseId,
      resolvedChannelId,
      defaultSeries,
      defaultEpisode,
      req.attachUpstreamRefModule ? 1 : 0,
      JSON.stringify(mergedLaunch),
      JSON.stringify(graph),
      now,
      now,
    );

    const row = db.prepare('SELECT * FROM workflows WHERE id = ?').get(id) as Record<string, unknown>;
    return { status: 201 as const, json: { workflow: mapWorkflowRow(row) } };
  };

  app.post('/:caseId/instantiate', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const res = await handleInstantiate(c.req.param('caseId'), body);
    return c.json(res.json, res.status);
  });

  app.post('/instantiate', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const res = await handleInstantiate(String(body.caseId ?? ''), body);
    return c.json(res.json, res.status);
  });

  return app;
}
