import crypto from 'node:crypto';
import fs from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import {
  CreateDistributionJobRequestSchema,
  PostMortemRequestSchema,
  PRICING_2026,
  type CommercialDisclosure,
  type PrivacyStatus,
} from '@shared/index';
import { resolveDataPaths } from '../db/client';
import {
  runComplianceAuditWithDb,
  runPostMortemAnalyticsLoop,
} from '../services/ai-copilot-service';
import { toArtifactUrlIfWithin } from '../services/ffmpeg-service';
import {
  buildPublishKitZip,
  detectEpisodeFlowUiWatermarkRisk,
  dispatchDistributionJob,
  mapDistributionJobRow,
} from '../services/publish-service';

export function createDistributionRoutes(db: DatabaseSync, overrideDataDir?: string): Hono {
  const app = new Hono();

  const buildCostLedger = () => {
    const runTotals = db
      .prepare(
        `SELECT case_id,
                COUNT(*) AS run_count,
                COALESCE(SUM(total_estimated_cost_usd), 0) AS total_usd,
                COALESCE(SUM(total_flow_credits), 0) AS total_credits
         FROM workflow_runs
         GROUP BY case_id`,
      )
      .all() as Array<{
      case_id: string;
      run_count: number;
      total_usd: number;
      total_credits: number;
    }>;

    const watermarkRiskCount = (
      db
        .prepare('SELECT COUNT(*) AS c FROM render_takes WHERE visible_watermark_risk = 1')
        .get() as { c: number }
    ).c;

    const totalUsd = Math.round(runTotals.reduce((a, r) => a + r.total_usd, 0) * 1000) / 1000;
    const totalFlowCredits = Math.round(runTotals.reduce((a, r) => a + r.total_credits, 0));

    return {
      totalEstimatedCostUsd: totalUsd,
      totalFlowCredits,
      vnWatermarkRiskTakes: watermarkRiskCount,
      vnWatermarkAdvisory: PRICING_2026.vnVisibleWatermarkWarning,
      byCase: runTotals.map((r) => ({
        caseId: r.case_id,
        runCount: r.run_count,
        totalUsd: Math.round(r.total_usd * 1000) / 1000,
        totalFlowCredits: Math.round(r.total_credits),
      })),
    };
  };

  const listJobs = () => {
    const { artifactsDir } = resolveDataPaths(overrideDataDir);
    const rows = db
      .prepare('SELECT * FROM distribution_jobs ORDER BY updated_at DESC')
      .all() as Array<Record<string, unknown>>;

    const jobs = rows.map((row) => {
      const mapped = mapDistributionJobRow(row);
      const ep = db
        .prepare(
          `SELECT master_video_path, burned_master_video_path, srt_path, subtitles_ass_path, title
           FROM episodes WHERE id = ?`,
        )
        .get(mapped.episodeId) as
        | {
            master_video_path?: string | null;
            burned_master_video_path?: string | null;
            srt_path?: string | null;
            subtitles_ass_path?: string | null;
            title?: string;
          }
        | undefined;

      const effectiveVideoPath = mapped.videoPath || (ep?.master_video_path ?? '');
      const effectiveBurnedVideoPath = ep?.burned_master_video_path ?? null;
      const effectiveSrtPath = mapped.srtPath || (ep?.srt_path ?? null);
      const effectiveAssPath = ep?.subtitles_ass_path ?? null;

      const videoUrl =
        effectiveVideoPath && fs.existsSync(effectiveVideoPath)
          ? toArtifactUrlIfWithin(artifactsDir, effectiveVideoPath)
          : null;
      const burnedVideoUrl =
        effectiveBurnedVideoPath && fs.existsSync(effectiveBurnedVideoPath)
          ? toArtifactUrlIfWithin(artifactsDir, effectiveBurnedVideoPath)
          : null;
      const srtUrl =
        effectiveSrtPath && fs.existsSync(effectiveSrtPath)
          ? toArtifactUrlIfWithin(artifactsDir, effectiveSrtPath)
          : null;
      const assUrl =
        effectiveAssPath && fs.existsSync(effectiveAssPath)
          ? toArtifactUrlIfWithin(artifactsDir, effectiveAssPath)
          : null;
      const usesFlowUiRender = detectEpisodeFlowUiWatermarkRisk(db, mapped.episodeId);

      return {
        ...mapped,
        episodeTitle: ep?.title ?? mapped.title,
        videoUrl,
        burnedVideoUrl,
        srtUrl,
        assUrl,
        usesFlowUiRender,
      };
    });

    return {
      jobs,
      costLedger: buildCostLedger(),
    };
  };

  app.get('/', (c) => c.json(listJobs()));
  app.get('/jobs', (c) => c.json(listJobs()));
  app.get('/cost-ledger', (c) => c.json(buildCostLedger()));

  const handleCreateJob = async (body: unknown) => {
    const parsed = CreateDistributionJobRequestSchema.safeParse(body);
    if (!parsed.success) {
      return {
        status: 400 as const,
        json: { error: 'Invalid distribution job payload', details: parsed.error.flatten() },
      };
    }

    const req = parsed.data;
    const isYoutube = req.platform === 'youtube_shorts' || req.platform === 'youtube_long';
    // HARD RULE (YouTube Nov 2, 2026): Always default & lock to "private" on creation!
    const enforcedPrivacy: PrivacyStatus = isYoutube ? 'private' : (req.privacyStatus ?? 'private');

    const disclosure: CommercialDisclosure = req.commercialDisclosure ?? {
      isCommercialAd: false,
      brandContentToggle: false,
      hasAdHashtag: false,
      containsSyntheticMedia: true,
      isAigc: true,
      testimonialStyle: 'editorial_story',
      ymylCategory: 'none',
    };

    const ep = db
      .prepare('SELECT series_id, script_text, master_video_path, srt_path FROM episodes WHERE id = ?')
      .get(req.episodeId) as
      | { series_id: string; script_text: string; master_video_path: string | null; srt_path: string | null }
      | undefined;

    const audit = runComplianceAuditWithDb(db, {
      episodeId: req.episodeId,
      seriesId: ep?.series_id,
      caseId: disclosure.isCommercialAd ? 'C3' : 'C1',
      platform: req.platform,
      scriptText: ep?.script_text || req.description,
      title: req.title,
      thumbnailText: req.thumbnailText,
      languageCode: req.languageCode,
      regionCode: req.regionCode,
      platformAccountId: req.platformAccountId ?? undefined,
      privacyStatus: enforcedPrivacy,
      commercialDisclosure: disclosure,
      usesFlowUiRender: detectEpisodeFlowUiWatermarkRisk(db, req.episodeId),
      targetMarketVietnam: req.regionCode === 'VN',
      centerSafeFraming: true,
      audioMode: 'voiceover_first',
    });

    const id = `dist_${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO distribution_jobs (
        id, episode_id, channel_id, platform_account_id, platform, language_code,
        region_code, title, description, hashtags_json, thumbnail_text, video_path,
        srt_path, publish_kit_zip_path, delivery_tier, privacy_status, status,
        scheduled_at, published_at, commercial_disclosure_json, compliance_flags_json,
        metrics_json, external_ref, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, NULL, ?, ?, NULL, NULL, ?, ?)`,
    ).run(
      id,
      req.episodeId,
      req.channelId,
      req.platformAccountId ?? null,
      req.platform,
      req.languageCode,
      req.regionCode,
      req.title,
      req.description,
      JSON.stringify(req.hashtags),
      req.thumbnailText,
      req.videoPath || ep?.master_video_path || '',
      req.srtPath ?? ep?.srt_path ?? null,
      req.deliveryTier,
      audit.enforcedPrivacyStatus,
      audit.passed ? 'draft' : 'blocked_compliance',
      req.scheduledAt ?? null,
      JSON.stringify(disclosure),
      JSON.stringify(audit.flags),
      now,
      now,
    );

    const created = db
      .prepare('SELECT * FROM distribution_jobs WHERE id = ?')
      .get(id) as Record<string, unknown>;
    return { status: 201 as const, json: { job: mapDistributionJobRow(created), audit } };
  };

  app.post('/', async (c) => {
    const res = await handleCreateJob(await c.req.json().catch(() => ({})));
    return c.json(res.json, res.status);
  });
  app.post('/jobs', async (c) => {
    const res = await handleCreateJob(await c.req.json().catch(() => ({})));
    return c.json(res.json, res.status);
  });

  // ---- Dispatch / Publish (3-tier with hard compliance gate & YT private lock) ----
  const handleDispatch = async (jobId: string) => {
    try {
      const result = await dispatchDistributionJob(db, jobId, overrideDataDir);
      return { status: result.blocked ? (422 as const) : (200 as const), json: result };
    } catch (err) {
      return { status: 404 as const, json: { error: err instanceof Error ? err.message : String(err) } };
    }
  };

  app.post('/:jobId/publish', async (c) => {
    const res = await handleDispatch(c.req.param('jobId'));
    return c.json(res.json, res.status);
  });
  app.post('/jobs/:jobId/dispatch', async (c) => {
    const res = await handleDispatch(c.req.param('jobId'));
    return c.json(res.json, res.status);
  });

  // ---- Download real PublishKit.zip ----
  const handlePublishKit = async (jobId: string) => {
    const kit = await buildPublishKitZip(db, jobId, overrideDataDir);
    const bytes = fs.readFileSync(kit.zipPath);
    return new Response(bytes, {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${kit.filename}"`,
        'Content-Length': String(bytes.byteLength),
      },
    });
  };

  app.get('/:jobId/publish-kit', async (c) => {
    try {
      return await handlePublishKit(c.req.param('jobId'));
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 404);
    }
  });
  app.get('/jobs/:jobId/publish-kit.zip', async (c) => {
    try {
      return await handlePublishKit(c.req.param('jobId'));
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 404);
    }
  });

  // ---- Post-Mortem Analytics Loop -> writes `series.next_episode_tuning_json` ----
  const handlePostMortem = async (jobId: string, body: unknown) => {
    const raw = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const normalized = {
      metrics: {
        ...(raw.metrics && typeof raw.metrics === 'object' ? (raw.metrics as Record<string, unknown>) : raw),
        recordedAt:
          (raw.metrics as Record<string, unknown> | undefined)?.recordedAt ??
          new Date().toISOString(),
      },
      directorObservations:
        typeof raw.directorObservations === 'string' ? raw.directorObservations : '',
    };

    const parsed = PostMortemRequestSchema.safeParse(normalized);
    if (!parsed.success) {
      return {
        status: 400 as const,
        json: { error: 'Invalid post-mortem metrics', details: parsed.error.flatten() },
      };
    }

    try {
      const pm = runPostMortemAnalyticsLoop(
        db,
        jobId,
        parsed.data.metrics,
        parsed.data.directorObservations,
      );
      const updatedJob = mapDistributionJobRow(
        db.prepare('SELECT * FROM distribution_jobs WHERE id = ?').get(jobId) as Record<string, unknown>,
      );
      return {
        status: 200 as const,
        json: {
          job: updatedJob,
          seriesId: pm.seriesId,
          nextEpisodeTuning: pm.nextEpisodeTuning,
          diagnostics: pm.diagnostics,
        },
      };
    } catch (err) {
      return { status: 404 as const, json: { error: err instanceof Error ? err.message : String(err) } };
    }
  };

  app.post('/:jobId/post-mortem', async (c) => {
    const res = await handlePostMortem(c.req.param('jobId'), await c.req.json().catch(() => ({})));
    return c.json(res.json, res.status);
  });
  app.post('/jobs/:jobId/post-mortem', async (c) => {
    const res = await handlePostMortem(c.req.param('jobId'), await c.req.json().catch(() => ({})));
    return c.json(res.json, res.status);
  });

  // ---- Delete Distribution Job ----
  const handleDeleteJob = (jobId: string) => {
    const existing = db
      .prepare('SELECT publish_kit_zip_path FROM distribution_jobs WHERE id = ?')
      .get(jobId) as { publish_kit_zip_path?: string | null } | undefined;
    const info = db.prepare('DELETE FROM distribution_jobs WHERE id = ?').run(jobId);
    if (info.changes === 0) {
      return { status: 404 as const, json: { error: `Distribution job "${jobId}" not found.` } };
    }
    const zipPath = existing?.publish_kit_zip_path;
    if (zipPath && typeof zipPath === 'string') {
      const { artifactsDir } = resolveDataPaths(overrideDataDir);
      if (toArtifactUrlIfWithin(artifactsDir, zipPath) && fs.existsSync(zipPath)) {
        try {
          fs.rmSync(zipPath, { force: true });
        } catch {
          // best-effort disk cleanup
        }
      }
    }
    return { status: 200 as const, json: { deleted: true, id: jobId } };
  };

  app.delete('/:id', (c) => {
    const res = handleDeleteJob(c.req.param('id'));
    return c.json(res.json, res.status);
  });
  app.delete('/jobs/:id', (c) => {
    const res = handleDeleteJob(c.req.param('id'));
    return c.json(res.json, res.status);
  });

  return app;
}
