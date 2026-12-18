import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import {
  AutopilotCommitRequestSchema,
  AutopilotExternalPromptRequestSchema,
  AutopilotGenerateImageRequestSchema,
  AutopilotParseImportRequestSchema,
  AutopilotPlanRequestSchema,
  AutopilotRewriteShotRequestSchema,
  ComplianceAuditRequestSchema,
  ExtractReferenceDnaRequestSchema,
  HookApplyRequestSchema,
  HookDiagnoseRequestSchema,
  LongFormScriptSplitRequestSchema,
  PromptValidateRepairRequestSchema,
} from '@shared/index';
import { resolveDataPaths } from '../db/client';
import { createDefaultExecutorRegistry } from '../engine/executors';
import { WorkflowRunner } from '../engine/runner';
import { globalSseHub, type RunSseHub } from '../engine/sse-hub';
import {
  applyHookVariantToEpisode,
  diagnoseHook3Seconds,
  extractReferenceShotDna,
  runComplianceAuditWithDb,
  validateAndRepairPromptDna,
} from '../services/ai-copilot-service';
import {
  buildExternalAiMetaPrompt,
  commitAutopilotProject,
  generateAutopilotCharacterImage,
  parseAndImportExternalPlan,
  planAutopilotProject,
  rewriteAutopilotShot,
} from '../services/autopilot-service';
import { splitLongFormScriptToPlan } from '../services/longform-script-service';
import { MAX_INGEST_FILE_BYTES } from '../services/extension-security';
import { assertSafePathWithin, sanitizeSlug } from '../services/ffmpeg-service';

export interface AiRoutesDeps {
  sseHub?: RunSseHub;
  runner?: WorkflowRunner;
}

export function createAiRoutes(
  db: DatabaseSync,
  overrideDataDir?: string,
  deps?: AiRoutesDeps,
): Hono {
  const app = new Hono();
  const sseHub = deps?.sseHub ?? globalSseHub;
  let cachedRunner: WorkflowRunner | undefined = deps?.runner;
  const getRunner = (): WorkflowRunner => {
    if (!cachedRunner) {
      cachedRunner = new WorkflowRunner(
        db,
        createDefaultExecutorRegistry(),
        sseHub,
        overrideDataDir,
      );
    }
    return cachedRunner;
  };

  // ==========================================================================
  // Existing AI Copilot Endpoints
  // ==========================================================================

  app.post('/prompt/validate-and-repair', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = PromptValidateRepairRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid prompt validation input', details: parsed.error.flatten() }, 400);
    }
    const result = await validateAndRepairPromptDna(db, parsed.data, overrideDataDir);
    return c.json(result);
  });

  app.post('/compliance/audit', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = ComplianceAuditRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid compliance audit input', details: parsed.error.flatten() }, 400);
    }
    const result = runComplianceAuditWithDb(db, parsed.data);
    return c.json(result);
  });

  app.post('/hooks/diagnose', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = HookDiagnoseRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid hook diagnose input', details: parsed.error.flatten() }, 400);
    }
    const result = await diagnoseHook3Seconds(db, parsed.data, overrideDataDir);
    return c.json(result);
  });

  app.post('/hooks/apply', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = HookApplyRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid hook apply input', details: parsed.error.flatten() }, 400);
    }
    try {
      const updated = applyHookVariantToEpisode(db, parsed.data.episodeId, parsed.data.hookText);
      return c.json(updated);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 404);
    }
  });

  // Supports BOTH JSON (`youtube_url` or `local_mp4`) AND multipart/form-data (`file` MP4 upload)
  app.post('/reference/extract-dna', async (c) => {
    const contentType = c.req.header('content-type') ?? '';
    if (contentType.includes('multipart/form-data')) {
      const contentLength = Number(c.req.header('content-length') ?? 0);
      if (Number.isFinite(contentLength) && contentLength > MAX_INGEST_FILE_BYTES + 2 * 1024 * 1024) {
        return c.json({ error: 'Uploaded reference video exceeds 500 MB cap.', code: 'FILE_SIZE_INVALID' }, 413);
      }
      const formData = await c.req.formData();
      const file = formData.get('file');
      const thresholdRaw = Number(formData.get('sceneThreshold') ?? 0.35);
      const sceneThreshold = Number.isFinite(thresholdRaw) ? thresholdRaw : 0.35;

      if (!(file instanceof File)) {
        return c.json({ error: 'Expected multipart form field "file" containing an MP4 video.' }, 400);
      }
      if (file.size > MAX_INGEST_FILE_BYTES) {
        return c.json({ error: 'Uploaded reference video exceeds 500 MB cap.', code: 'FILE_SIZE_INVALID' }, 413);
      }

      const { artifactsDir } = resolveDataPaths(overrideDataDir);
      const uploadDir = path.join(artifactsDir, 'uploads');
      fs.mkdirSync(uploadDir, { recursive: true });
      const ext = path.extname(file.name) || '.mp4';
      const savedPath = path.join(
        uploadDir,
        `${sanitizeSlug(path.basename(file.name, ext), 'ref')}_${crypto.randomUUID().slice(0, 8)}${ext}`,
      );
      const buf = Buffer.from(await file.arrayBuffer());
      fs.writeFileSync(savedPath, buf);

      try {
        const result = await extractReferenceShotDna(
          db,
          {
            sourceType: 'local_mp4',
            localFilePath: savedPath,
            sceneThreshold,
            generateDemoClipIfMissing: false,
          },
          overrideDataDir,
        );
        return c.json(result);
      } catch (err) {
        return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
      }
    }

    const body = await c.req.json().catch(() => ({}));
    const parsed = ExtractReferenceDnaRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid reference DNA request', details: parsed.error.flatten() }, 400);
    }
    if (parsed.data.sourceType === 'local_mp4' && parsed.data.localFilePath?.trim()) {
      const { dataDir } = resolveDataPaths(overrideDataDir);
      try {
        parsed.data.localFilePath = assertSafePathWithin(dataDir, parsed.data.localFilePath);
      } catch {
        return c.json(
          { error: 'Forbidden path traversal: localFilePath must reside inside dataDir.' },
          403,
        );
      }
    }
    try {
      const result = await extractReferenceShotDna(db, parsed.data, overrideDataDir);
      return c.json(result);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  // ==========================================================================
  // AI Autopilot ("AI Làm Dùm") Endpoints (/api/ai/autopilot/*)
  // ==========================================================================

  app.post('/autopilot/plan', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = AutopilotPlanRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid autopilot plan input', details: parsed.error.flatten() }, 400);
    }
    const result = await planAutopilotProject(db, parsed.data, overrideDataDir);
    return c.json(result);
  });

  app.post('/autopilot/split-script', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = LongFormScriptSplitRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: 'Invalid long-form script split input', details: parsed.error.flatten() },
        400,
      );
    }
    const result = await splitLongFormScriptToPlan(db, parsed.data, overrideDataDir);
    return c.json(result);
  });

  app.post('/autopilot/external-prompt', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = AutopilotExternalPromptRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: 'Invalid external prompt request', details: parsed.error.flatten() },
        400,
      );
    }
    const result = buildExternalAiMetaPrompt(parsed.data, db, overrideDataDir);
    return c.json(result);
  });

  app.post('/autopilot/parse-import', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = AutopilotParseImportRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: 'Invalid parse-import request', details: parsed.error.flatten() },
        400,
      );
    }
    try {
      const result = parseAndImportExternalPlan(db, parsed.data, overrideDataDir);
      return c.json(result);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post('/autopilot/rewrite-shot', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = AutopilotRewriteShotRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: 'Invalid rewrite-shot request', details: parsed.error.flatten() },
        400,
      );
    }
    const result = await rewriteAutopilotShot(db, parsed.data, overrideDataDir);
    return c.json(result);
  });

  app.post('/autopilot/generate-image', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = AutopilotGenerateImageRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: 'Invalid generate-image request', details: parsed.error.flatten() },
        400,
      );
    }
    const result = await generateAutopilotCharacterImage(db, parsed.data, overrideDataDir);
    return c.json(result);
  });

  app.post('/autopilot/commit', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = AutopilotCommitRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: 'Invalid autopilot commit payload', details: parsed.error.flatten() },
        400,
      );
    }
    try {
      const result = await commitAutopilotProject(db, parsed.data, {
        overrideDataDir,
        sseHub,
        runner: getRunner(),
      });
      return c.json(result, 201);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const status = msg.toLowerCase().includes('security error') ? 403 : 400;
      return c.json({ error: msg }, status);
    }
  });

  app.get('/logs', (c) => {
    const limit = Math.min(100, Math.max(1, Number(c.req.query('limit') ?? 40) || 40));
    const rows = db
      .prepare('SELECT * FROM ai_assist_logs ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;

    return c.json({
      logs: rows.map((r) => ({
        id: String(r.id),
        feature: String(r.feature),
        mode: String(r.mode),
        entityType: String(r.entity_type),
        entityId: String(r.entity_id),
        inputSummary: String(r.input_summary),
        outputSummary: String(r.output_summary),
        latencyMs: Number(r.latency_ms),
        estimatedCostUsd: Number(r.estimated_cost_usd),
        createdAt: String(r.created_at),
      })),
    });
  });

  return app;
}
