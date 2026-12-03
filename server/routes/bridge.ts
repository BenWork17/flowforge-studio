import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import {
  AuditTakeRequestSchema,
  type AspectRatio,
  type BridgeQueueItem,
  type CaseId,
  type RenderTake,
  type Shot,
} from '@shared/index';
import { resolveDataPaths } from '../db/client';
import { auditRenderTakeHonest } from '../services/ai-copilot-service';
import {
  assertSafePathWithin,
  extractLastFrame,
  generateSampleTake,
  probeMedia,
  sanitizeSlug,
  toArtifactUrlIfWithin,
} from '../services/ffmpeg-service';
import {
  buildFlowProductionPackZip,
  scanWatchFolder,
} from '../services/flow-pack-service';

function safeJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapTakeRow(row: Record<string, unknown>, artifactsDir: string): RenderTake & {
  videoUrl: string;
  lastFrameUrl: string | null;
} {
  const fp = String(row.file_path ?? '');
  const lf = row.last_frame_path ? String(row.last_frame_path) : null;
  const videoUrl = toArtifactUrlIfWithin(artifactsDir, fp) ?? '';
  const lastFrameUrl = toArtifactUrlIfWithin(artifactsDir, lf);
  return {
    id: String(row.id),
    shotId: String(row.shot_id),
    takeNumber: Number(row.take_number),
    engineTrack: String(row.engine_track) as RenderTake['engineTrack'],
    modelId: String(row.model_id) as RenderTake['modelId'],
    resolution: String(row.resolution) as RenderTake['resolution'],
    durationSec: Number(row.duration_sec),
    filePath: fp,
    lastFramePath: lf,
    status: String(row.status) as RenderTake['status'],
    visibleWatermarkRisk: Boolean(row.visible_watermark_risk),
    estimatedCostUsd: Number(row.estimated_cost_usd ?? 0),
    flowCreditsUsed: Number(row.flow_credits_used ?? 0),
    auditReport: safeJson(row.audit_report_json, null),
    createdAt: String(row.created_at),
    videoUrl,
    lastFrameUrl,
  };
}

function mapShotWithTakes(
  db: DatabaseSync,
  shotRow: Record<string, unknown>,
  artifactsDir: string,
): Shot & { takes: Array<RenderTake & { videoUrl: string; lastFrameUrl: string | null }> } {
  const shotId = String(shotRow.id);
  const takeRows = db
    .prepare('SELECT * FROM render_takes WHERE shot_id = ? ORDER BY take_number ASC')
    .all(shotId) as Array<Record<string, unknown>>;

  return {
    id: shotId,
    sceneId: String(shotRow.scene_id),
    episodeId: String(shotRow.episode_id),
    shotCode: String(shotRow.shot_code),
    shotIndex: Number(shotRow.shot_index),
    operationMode: String(shotRow.operation_mode) as Shot['operationMode'],
    modelId: String(shotRow.model_id) as Shot['modelId'],
    aspectRatio: String(shotRow.aspect_ratio) as AspectRatio,
    resolution: String(shotRow.resolution) as Shot['resolution'],
    durationSec: Number(shotRow.duration_sec),
    audioMode: String(shotRow.audio_mode) as Shot['audioMode'],
    cameraMovement: String(shotRow.camera_movement) as Shot['cameraMovement'],
    referenceAssetIds: safeJson<string[]>(shotRow.reference_asset_ids_json, []),
    startFramePath: shotRow.start_frame_path ? String(shotRow.start_frame_path) : null,
    endFramePath: shotRow.end_frame_path ? String(shotRow.end_frame_path) : null,
    extendStepCount: Number(shotRow.extend_step_count ?? 0),
    centerSafeFraming: Boolean(shotRow.center_safe_framing ?? 1),
    productPlateLocked: Boolean(shotRow.product_plate_locked ?? 0),
    promptDna: safeJson(shotRow.prompt_dna_json, {
      subject: '',
      action: '',
      environment: '',
      camera: 'dolly_in',
      lighting: '',
      styleToken: '',
      audioDirective: '',
      negativePrompt: '',
      compiledPrompt: '',
      compiledAt: '',
    }),
    status: String(shotRow.status) as Shot['status'],
    selectedTakeId: shotRow.selected_take_id ? String(shotRow.selected_take_id) : null,
    estimatedCostUsd: Number(shotRow.estimated_cost_usd ?? 0),
    createdAt: String(shotRow.created_at),
    takes: takeRows.map((t) => mapTakeRow(t, artifactsDir)),
  };
}

export function createBridgeRoutes(db: DatabaseSync, overrideDataDir?: string): Hono {
  const app = new Hono();

  // ---- List all `paused_human` workflow nodes persisted in SQLite ----
  app.get('/queue', (c) => {
    const { artifactsDir } = resolveDataPaths(overrideDataDir);
    const pausedRows = db
      .prepare(
        `SELECT ne.run_id, ne.node_id, ne.node_type, ne.started_at,
                wr.workflow_id, wr.case_id, wr.episode_id,
                w.name AS workflow_name,
                e.title AS episode_title
         FROM node_executions ne
         JOIN workflow_runs wr ON wr.id = ne.run_id
         JOIN workflows w ON w.id = wr.workflow_id
         LEFT JOIN episodes e ON e.id = wr.episode_id
         WHERE ne.status = 'paused_human'
         ORDER BY wr.updated_at DESC`,
      )
      .all() as Array<Record<string, unknown>>;

    const queue: BridgeQueueItem[] = pausedRows.map((r) => {
      const epId = r.episode_id ? String(r.episode_id) : null;
      const shotRows = epId
        ? (db
            .prepare('SELECT * FROM shots WHERE episode_id = ? ORDER BY shot_index ASC')
            .all(epId) as Array<Record<string, unknown>>)
        : [];
      return {
        runId: String(r.run_id),
        workflowId: String(r.workflow_id),
        workflowName: String(r.workflow_name),
        caseId: String(r.case_id) as CaseId,
        nodeId: String(r.node_id),
        nodeType: String(r.node_type),
        episodeId: epId,
        episodeTitle: r.episode_title ? String(r.episode_title) : null,
        pausedAt: r.started_at ? String(r.started_at) : null,
        shots: shotRows.map((s) => mapShotWithTakes(db, s, artifactsDir)),
      };
    });

    return c.json({ queue });
  });

  // ---- Windows-Safe Watch-Folder Inbox Scanner ----
  app.get('/inbox', (c) => {
    return c.json(scanWatchFolder(overrideDataDir));
  });

  // ---- Download real FlowProductionPack.zip (supports both /flow-pack and /pack.zip) ----
  const handleDownloadPack = async (runId: string) => {
    const pack = await buildFlowProductionPackZip(db, runId, overrideDataDir);
    const bytes = fs.readFileSync(pack.zipPath);
    return new Response(bytes, {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${pack.filename}"`,
        'Content-Length': String(bytes.byteLength),
      },
    });
  };

  for (const suffix of ['flow-pack', 'pack.zip']) {
    app.get(`/runs/:runId/${suffix}`, async (c) => {
      try {
        return await handleDownloadPack(c.req.param('runId'));
      } catch (err) {
        return c.json({ error: err instanceof Error ? err.message : String(err) }, 404);
      }
    });
  }

  // ---- Helper: Generate real local FFmpeg Sample Take + last_frame.png ----
  const generateSampleTakeForShot = async (shotId: string, labelOverride?: string) => {
    const shot = db.prepare('SELECT * FROM shots WHERE id = ?').get(shotId) as
      | Record<string, unknown>
      | undefined;
    if (!shot) {
      throw new Error(`Shot "${shotId}" not found.`);
    }

    const { artifactsDir } = resolveDataPaths(overrideDataDir);
    const takeCountRow = db
      .prepare('SELECT COALESCE(MAX(take_number), 0) AS maxTake FROM render_takes WHERE shot_id = ?')
      .get(shotId) as { maxTake: number };
    const nextTakeNum = takeCountRow.maxTake + 1;

    const takesDir = path.join(artifactsDir, 'takes', sanitizeSlug(String(shot.episode_id)));
    const baseName = `${sanitizeSlug(String(shot.shot_code))}_v${nextTakeNum}`;
    const mp4Path = path.join(takesDir, `${baseName}.mp4`);
    const lastFramePath = path.join(takesDir, `${baseName}_last_frame.png`);

    const generated = await generateSampleTake({
      outPath: mp4Path,
      label: labelOverride || `${String(shot.shot_code)} TAKE v${nextTakeNum}`,
      subLabel: 'FlowForge Local FFmpeg Sample Take',
      aspectRatio: String(shot.aspect_ratio) as AspectRatio,
      resolutionTier: '360p',
      durationSec: Math.min(4, Math.max(2, Number(shot.duration_sec ?? 2.5))),
      toneHz: 400 + nextTakeNum * 45,
      extractLastFramePath: lastFramePath,
    });

    const takeId = `take_${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO render_takes (
        id, shot_id, take_number, engine_track, model_id, resolution, duration_sec,
        file_path, last_frame_path, status, visible_watermark_risk,
        estimated_cost_usd, flow_credits_used, audit_report_json, created_at
      ) VALUES (?, ?, ?, 'flow_ui_bridge', 'google-flow-ui-manual', '720p', ?, ?, ?, 'generated', 1, 0, 8, NULL, ?)`,
    ).run(
      takeId,
      shotId,
      nextTakeNum,
      generated.metrics.durationSec,
      generated.videoPath,
      generated.lastFramePath,
      now,
    );

    db.prepare("UPDATE shots SET status = 'qa_review' WHERE id = ?").run(shotId);

    const takeRow = db.prepare('SELECT * FROM render_takes WHERE id = ?').get(takeId) as Record<string, unknown>;
    const mapped = mapTakeRow(takeRow, artifactsDir);
    return {
      take: mapped,
      videoUrl: mapped.videoUrl,
      lastFrameUrl: mapped.lastFrameUrl,
      metrics: generated.metrics,
    };
  };

  app.post('/shots/:shotId/generate-sample', async (c) => {
    try {
      const res = await generateSampleTakeForShot(c.req.param('shotId'));
      return c.json(res, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 404);
    }
  });

  app.post('/runs/:runId/generate-sample-take', async (c) => {
    const runId = c.req.param('runId');
    const body = (await c.req.json().catch(() => ({}))) as { shotId?: string };
    const run = db
      .prepare('SELECT id, episode_id, workflow_id FROM workflow_runs WHERE id = ?')
      .get(runId) as { id: string; episode_id: string | null; workflow_id: string } | undefined;
    if (!run) {
      return c.json({ error: `Run "${runId}" not found.` }, 404);
    }

    let targetShotId = body.shotId;
    if (!targetShotId && run.episode_id) {
      const firstShot = db
        .prepare('SELECT id FROM shots WHERE episode_id = ? ORDER BY shot_index ASC LIMIT 1')
        .get(run.episode_id) as { id?: string } | undefined;
      targetShotId = firstShot?.id;
    }

    if (!targetShotId) {
      return c.json({ error: 'No shot attached to this run yet.' }, 400);
    }

    try {
      const res = await generateSampleTakeForShot(targetShotId);
      return c.json(res, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  // ---- Upload / Ingest MP4 take + real FFmpeg last_frame.png extraction ----
  const ingestVideoForShot = async (
    shotId: string,
    sourceBufferOrPath: Buffer | string,
    originalFilename: string,
  ) => {
    const shot = db.prepare('SELECT * FROM shots WHERE id = ?').get(shotId) as
      | Record<string, unknown>
      | undefined;
    if (!shot) {
      throw new Error(`Shot "${shotId}" not found.`);
    }

    const { artifactsDir } = resolveDataPaths(overrideDataDir);
    const takeCountRow = db
      .prepare('SELECT COALESCE(MAX(take_number), 0) AS maxTake FROM render_takes WHERE shot_id = ?')
      .get(shotId) as { maxTake: number };
    const nextTakeNum = takeCountRow.maxTake + 1;

    const takesDir = path.join(artifactsDir, 'takes', sanitizeSlug(String(shot.episode_id)));
    fs.mkdirSync(takesDir, { recursive: true });
    const ext = path.extname(originalFilename) || '.mp4';
    const baseName = `${sanitizeSlug(String(shot.shot_code))}_upload_v${nextTakeNum}`;
    const destMp4 = path.join(takesDir, `${baseName}${ext}`);
    const lastFramePath = path.join(takesDir, `${baseName}_last_frame.png`);

    if (typeof sourceBufferOrPath === 'string') {
      fs.copyFileSync(sourceBufferOrPath, destMp4);
    } else {
      fs.writeFileSync(destMp4, sourceBufferOrPath);
    }

    await extractLastFrame(destMp4, lastFramePath);
    const metrics = await probeMedia(destMp4);

    const takeId = `take_${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO render_takes (
        id, shot_id, take_number, engine_track, model_id, resolution, duration_sec,
        file_path, last_frame_path, status, visible_watermark_risk,
        estimated_cost_usd, flow_credits_used, audit_report_json, created_at
      ) VALUES (?, ?, ?, 'flow_ui_bridge', 'google-flow-ui-manual', '720p', ?, ?, ?, 'uploaded_inbox', 1, 0, 8, NULL, ?)`,
    ).run(takeId, shotId, nextTakeNum, metrics.durationSec || 2, destMp4, lastFramePath, now);

    db.prepare("UPDATE shots SET status = 'qa_review' WHERE id = ?").run(shotId);

    const takeRow = db.prepare('SELECT * FROM render_takes WHERE id = ?').get(takeId) as Record<string, unknown>;
    const mapped = mapTakeRow(takeRow, artifactsDir);
    return {
      take: mapped,
      videoUrl: mapped.videoUrl,
      lastFrameUrl: mapped.lastFrameUrl,
      metrics,
    };
  };

  app.post('/runs/:runId/upload-take', async (c) => {
    const runId = c.req.param('runId');
    const run = db
      .prepare('SELECT id, episode_id FROM workflow_runs WHERE id = ?')
      .get(runId) as { id: string; episode_id: string | null } | undefined;
    if (!run) {
      return c.json({ error: `Run "${runId}" not found.` }, 404);
    }

    const contentType = c.req.header('content-type') ?? '';
    let shotId = '';
    if (contentType.includes('multipart/form-data')) {
      const formData = await c.req.formData();
      const file = formData.get('file');
      shotId = String(formData.get('shotId') ?? '');
      if (!(file instanceof File)) {
        return c.json({ error: 'Expected multipart form field "file".' }, 400);
      }
      if (!shotId && run.episode_id) {
        shotId =
          (
            db
              .prepare('SELECT id FROM shots WHERE episode_id = ? ORDER BY shot_index ASC LIMIT 1')
              .get(run.episode_id) as { id?: string } | undefined
          )?.id ?? '';
      }
      if (!shotId) return c.json({ error: 'No shotId found for run.' }, 400);
      try {
        const res = await ingestVideoForShot(shotId, Buffer.from(await file.arrayBuffer()), file.name);
        return c.json(res, 201);
      } catch (err) {
        return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
      }
    }

    const body = (await c.req.json().catch(() => ({}))) as { shotId?: string; inboxFilePath?: string };
    shotId =
      body.shotId ||
      (run.episode_id
        ? (
            db
              .prepare('SELECT id FROM shots WHERE episode_id = ? ORDER BY shot_index ASC LIMIT 1')
              .get(run.episode_id) as { id?: string } | undefined
          )?.id ?? ''
        : '');
    if (!shotId || !body.inboxFilePath) {
      return c.json({ error: 'Missing shotId or inboxFilePath.' }, 400);
    }
    const { dataDir } = resolveDataPaths(overrideDataDir);
    let safeInboxPath: string;
    try {
      safeInboxPath = assertSafePathWithin(dataDir, body.inboxFilePath);
    } catch {
      return c.json({ error: 'Forbidden path traversal: inboxFilePath must reside inside dataDir.' }, 403);
    }
    if (!fs.existsSync(safeInboxPath)) {
      return c.json({ error: 'Inbox file does not exist.' }, 404);
    }
    try {
      const res = await ingestVideoForShot(shotId, safeInboxPath, path.basename(safeInboxPath));
      return c.json(res, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post('/shots/:shotId/ingest-file', async (c) => {
    const shotId = c.req.param('shotId');
    const contentType = c.req.header('content-type') ?? '';
    if (contentType.includes('multipart/form-data')) {
      const formData = await c.req.formData();
      const file = formData.get('file');
      if (!(file instanceof File)) {
        return c.json({ error: 'Expected multipart field "file".' }, 400);
      }
      try {
        const res = await ingestVideoForShot(shotId, Buffer.from(await file.arrayBuffer()), file.name);
        return c.json(res, 201);
      } catch (err) {
        return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
      }
    }
    const body = (await c.req.json().catch(() => ({}))) as { filePath?: string };
    if (!body.filePath) {
      return c.json({ error: 'Missing filePath.' }, 400);
    }
    const { dataDir } = resolveDataPaths(overrideDataDir);
    let safeFilePath: string;
    try {
      safeFilePath = assertSafePathWithin(dataDir, body.filePath);
    } catch {
      return c.json({ error: 'Forbidden path traversal: filePath must reside inside dataDir.' }, 403);
    }
    if (!fs.existsSync(safeFilePath)) {
      return c.json({ error: 'File path does not exist.' }, 404);
    }
    try {
      const res = await ingestVideoForShot(shotId, safeFilePath, path.basename(safeFilePath));
      return c.json(res, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  // ---- Honest Continuity Drift Auditor (Dry-Run ffprobe + Manual Rubric / Live Vision) ----
  app.post('/takes/:takeId/audit', async (c) => {
    const takeId = c.req.param('takeId');
    const body = await c.req.json().catch(() => ({}));
    const parsed = AuditTakeRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid audit request', details: parsed.error.flatten() }, 400);
    }
    try {
      const rubric = await auditRenderTakeHonest(db, takeId, parsed.data, overrideDataDir);
      return c.json({ takeId, rubric, audit: rubric });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 404);
    }
  });

  app.post('/takes/:takeId/approve', (c) => {
    const takeId = c.req.param('takeId');
    const take = db.prepare('SELECT id, shot_id FROM render_takes WHERE id = ?').get(takeId) as
      | { id: string; shot_id: string }
      | undefined;
    if (!take) {
      return c.json({ error: `Take "${takeId}" not found.` }, 404);
    }
    db.prepare("UPDATE render_takes SET status = 'approved' WHERE id = ?").run(takeId);
    db.prepare("UPDATE shots SET selected_take_id = ?, status = 'approved' WHERE id = ?").run(
      takeId,
      take.shot_id,
    );
    return c.json({ approved: true, takeId, shotId: take.shot_id });
  });

  app.post('/takes/:takeId/reroll', (c) => {
    const takeId = c.req.param('takeId');
    const take = db.prepare('SELECT id, shot_id FROM render_takes WHERE id = ?').get(takeId) as
      | { id: string; shot_id: string }
      | undefined;
    if (!take) {
      return c.json({ error: `Take "${takeId}" not found.` }, 404);
    }
    db.prepare("UPDATE render_takes SET status = 'rejected' WHERE id = ?").run(takeId);
    db.prepare("UPDATE shots SET status = 'awaiting_flow_bridge' WHERE id = ?").run(take.shot_id);
    return c.json({ rerollQueued: true, takeId, shotId: take.shot_id });
  });

  return app;
}
