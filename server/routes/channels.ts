import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import {
  CreateChannelRequestSchema,
  CreateEpisodeRequestSchema,
  CreateEpisodeShotRequestSchema,
  CreateSeriesRequestSchema,
  HumanAuditEntrySchema,
  UpdateChannelRequestSchema,
  UpdateSeriesRequestSchema,
  audioModeToCleanDirection,
  sanitizeFlowPrompt,
  type AspectRatio,
  type ChannelTreeNode,
  type Episode,
  type EpisodeStateLedger,
  type RenderTake,
  type Shot,
  type ShotPromptDna,
  type StateDiffEntry,
} from '@shared/index';
import { resolveDataPaths } from '../db/client';
import type { RunSseHub } from '../engine/sse-hub';
import { sanitizeSlug, toArtifactUrlIfWithin } from '../services/ffmpeg-service';

function safeJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function mapEpisodeRow(row: Record<string, unknown>): Episode {
  return {
    id: String(row.id),
    seriesId: String(row.series_id),
    episodeNumber: Number(row.episode_number),
    title: String(row.title),
    hookText: String(row.hook_text ?? ''),
    synopsis: String(row.synopsis ?? ''),
    scriptText: String(row.script_text ?? ''),
    thumbnailTitle: String(row.thumbnail_title ?? ''),
    status: String(row.status ?? 'draft') as Episode['status'],
    stateIn: safeJson<EpisodeStateLedger>(row.state_in_json, {
      episodeNumber: 0,
      worldStateSummary: '',
      characters: [],
      activePlotThreads: [],
      continuityFacts: [],
      cliffhangerHook: '',
    }),
    stateOut: safeJson<EpisodeStateLedger | null>(row.state_out_json, null),
    hookJson: safeJson(row.hook_json, null),
    antiSlopReport: safeJson(row.anti_slop_report_json, null),
    humanAuditLog: safeJson(row.human_audit_log_json, []),
    masterVideoPath: row.master_video_path ? String(row.master_video_path) : null,
    srtPath: row.srt_path ? String(row.srt_path) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function buildChannelTree(db: DatabaseSync): ChannelTreeNode[] {
  const channels = db
    .prepare('SELECT * FROM channels ORDER BY created_at ASC')
    .all() as Array<Record<string, unknown>>;
  const accounts = db
    .prepare('SELECT * FROM platform_accounts ORDER BY created_at ASC')
    .all() as Array<Record<string, unknown>>;
  const bibles = db
    .prepare('SELECT * FROM visual_bibles ORDER BY created_at ASC')
    .all() as Array<Record<string, unknown>>;
  const seriesRows = db
    .prepare('SELECT * FROM series ORDER BY created_at ASC')
    .all() as Array<Record<string, unknown>>;
  const episodeRows = db
    .prepare('SELECT * FROM episodes ORDER BY episode_number ASC')
    .all() as Array<Record<string, unknown>>;

  return channels.map((ch) => {
    const chId = String(ch.id);
    const chSeries = seriesRows
      .filter((s) => String(s.channel_id) === chId)
      .map((s) => {
        const sId = String(s.id);
        return {
          id: sId,
          channelId: chId,
          bibleId: s.bible_id ? String(s.bible_id) : null,
          title: String(s.title),
          premise: String(s.premise ?? ''),
          audioMode: String(s.audio_mode ?? 'voiceover_first') as ChannelTreeNode['series'][number]['audioMode'],
          defaultCaseId: String(s.default_case_id ?? 'C2') as ChannelTreeNode['defaultCaseId'],
          aspectRatio: String(s.aspect_ratio ?? '9:16') as ChannelTreeNode['defaultAspectRatio'],
          targetDurationSec: Number(s.target_duration_sec ?? 60),
          centerSafeFraming: Boolean(s.center_safe_framing ?? 1),
          nextEpisodeTuning: safeJson(s.next_episode_tuning_json, null),
          createdAt: String(s.created_at),
          updatedAt: String(s.updated_at),
          episodes: episodeRows
            .filter((e) => String(e.series_id) === sId)
            .map(mapEpisodeRow),
        };
      });

    return {
      id: chId,
      name: String(ch.name),
      slug: String(ch.slug),
      niche: String(ch.niche),
      language: String(ch.language ?? 'vi-VN'),
      defaultAspectRatio: String(ch.default_aspect_ratio ?? '9:16') as ChannelTreeNode['defaultAspectRatio'],
      defaultCaseId: String(ch.default_case_id ?? 'C2') as ChannelTreeNode['defaultCaseId'],
      targetPlatform: String(ch.target_platform ?? 'youtube_shorts') as ChannelTreeNode['targetPlatform'],
      weeklyCadenceTarget: Number(ch.weekly_cadence_target ?? 3),
      styleManifesto: String(ch.style_manifesto ?? ''),
      createdAt: String(ch.created_at),
      updatedAt: String(ch.updated_at),
      platformAccounts: accounts
        .filter((a) => String(a.channel_id) === chId)
        .map((a) => ({
          id: String(a.id),
          channelId: chId,
          platform: String(a.platform) as ChannelTreeNode['targetPlatform'],
          handle: String(a.handle),
          regionCode: String(a.region_code ?? 'VN'),
          languageCode: String(a.language_code ?? 'vi-VN'),
          authMode: String(a.auth_mode ?? 'manual_kit') as 'api_direct' | 'webhook' | 'manual_kit',
          accountRef: String(a.account_ref ?? ''),
          connected: Boolean(a.connected),
          createdAt: String(a.created_at),
        })),
      bibles: bibles
        .filter((b) => String(b.channel_id) === chId)
        .map((b) => ({
          id: String(b.id),
          channelId: chId,
          name: String(b.name),
          styleToken: String(b.style_token),
          lightingLock: String(b.lighting_lock ?? ''),
          colorPalette: safeJson<string[]>(b.color_palette_json, []),
          lensGrammar: String(b.lens_grammar ?? ''),
          audioTheme: String(b.audio_theme ?? ''),
          negativePromptGlobal: String(b.negative_prompt_global ?? ''),
          createdAt: String(b.created_at),
          updatedAt: String(b.updated_at),
        })),
      series: chSeries,
    };
  });
}

function computeStateDiff(
  stateIn: EpisodeStateLedger,
  stateOut: EpisodeStateLedger | null,
): StateDiffEntry[] {
  const diffs: StateDiffEntry[] = [];
  if (!stateOut) {
    diffs.push({
      field: 'stateOut',
      before: stateIn.worldStateSummary || '(Initial state)',
      after: '(Chưa commit State[N] — chờ duyệt Gate 3)',
      changeType: 'unchanged',
    });
    return diffs;
  }

  diffs.push({
    field: 'worldStateSummary',
    before: stateIn.worldStateSummary,
    after: stateOut.worldStateSummary,
    changeType:
      stateIn.worldStateSummary === stateOut.worldStateSummary ? 'unchanged' : 'modified',
  });

  const inChars = new Map(stateIn.characters.map((c) => [c.name, c]));
  for (const outChar of stateOut.characters) {
    const prev = inChars.get(outChar.name);
    if (!prev) {
      diffs.push({
        field: `character:${outChar.name}`,
        before: '(Chưa xuất hiện)',
        after: `${outChar.location} | ${outChar.wardrobe} | ${outChar.emotionalArc}`,
        changeType: 'added',
      });
    } else {
      const beforeStr = `${prev.location} | ${prev.wardrobe} | Props: ${prev.propsHeld.join(', ')}`;
      const afterStr = `${outChar.location} | ${outChar.wardrobe} | Props: ${outChar.propsHeld.join(', ')}`;
      diffs.push({
        field: `character:${outChar.name}`,
        before: beforeStr,
        after: afterStr,
        changeType: beforeStr === afterStr ? 'unchanged' : 'modified',
      });
    }
  }

  const inThreads = new Map(stateIn.activePlotThreads.map((t) => [t.id, t]));
  for (const outThread of stateOut.activePlotThreads) {
    const prev = inThreads.get(outThread.id);
    if (!prev) {
      diffs.push({
        field: `plot:${outThread.id}`,
        before: '(Mới mở)',
        after: `[${outThread.status}] ${outThread.summary}`,
        changeType: 'added',
      });
    } else if (outThread.status === 'resolved' && prev.status !== 'resolved') {
      diffs.push({
        field: `plot:${outThread.id}`,
        before: `[${prev.status}] ${prev.summary}`,
        after: `[resolved] ${outThread.summary}`,
        changeType: 'resolved',
      });
    } else if (prev.summary !== outThread.summary || prev.status !== outThread.status) {
      diffs.push({
        field: `plot:${outThread.id}`,
        before: `[${prev.status}] ${prev.summary}`,
        after: `[${outThread.status}] ${outThread.summary}`,
        changeType: 'modified',
      });
    }
  }

  diffs.push({
    field: 'cliffhangerHook',
    before: stateIn.cliffhangerHook,
    after: stateOut.cliffhangerHook,
    changeType: stateIn.cliffhangerHook === stateOut.cliffhangerHook ? 'unchanged' : 'modified',
  });

  return diffs;
}

export function createChannelSeriesEpisodeRoutes(
  db: DatabaseSync,
  overrideDataDir?: string,
  sseHub?: RunSseHub,
): {
  channelsApp: Hono;
  seriesApp: Hono;
  episodesApp: Hono;
} {
  const channelsApp = new Hono();
  const seriesApp = new Hono();
  const episodesApp = new Hono();

  const mapShotWithTakesLocal = (
    shotRow: Record<string, unknown>,
    artifactsDir: string,
    previousLastFrameUrl: string | null = null,
  ): Shot & {
    takes: Array<RenderTake & { videoUrl: string; lastFrameUrl: string | null }>;
    previousLastFrameUrl: string | null;
  } => {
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
      promptDna: safeJson<ShotPromptDna>(shotRow.prompt_dna_json, {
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
      takes: takeRows.map((t) => {
        const fp = String(t.file_path ?? '');
        const lf = t.last_frame_path ? String(t.last_frame_path) : null;
        return {
          id: String(t.id),
          shotId: String(t.shot_id),
          takeNumber: Number(t.take_number),
          engineTrack: String(t.engine_track) as RenderTake['engineTrack'],
          modelId: String(t.model_id) as RenderTake['modelId'],
          resolution: String(t.resolution) as RenderTake['resolution'],
          durationSec: Number(t.duration_sec),
          filePath: fp,
          lastFramePath: lf,
          status: String(t.status) as RenderTake['status'],
          visibleWatermarkRisk: Boolean(t.visible_watermark_risk),
          estimatedCostUsd: Number(t.estimated_cost_usd ?? 0),
          flowCreditsUsed: Number(t.flow_credits_used ?? 0),
          auditReport: safeJson(t.audit_report_json, null),
          createdAt: String(t.created_at),
          videoUrl: toArtifactUrlIfWithin(artifactsDir, fp) ?? '',
          lastFrameUrl: toArtifactUrlIfWithin(artifactsDir, lf),
        };
      }),
      previousLastFrameUrl,
    };
  };

  // ---- Channels ----
  channelsApp.get('/', (c) => {
    return c.json({ channels: buildChannelTree(db) });
  });

  channelsApp.get('/tree', (c) => {
    return c.json({ channels: buildChannelTree(db) });
  });

  channelsApp.post('/', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = CreateChannelRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid channel payload', details: parsed.error.flatten() }, 400);
    }

    const req = parsed.data;
    const id = `ch_${crypto.randomUUID().slice(0, 8)}`;
    const slug = `${sanitizeSlug(req.name, 'channel').toLowerCase()}-${id.slice(-4)}`;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO channels (
        id, name, slug, niche, language, default_aspect_ratio, default_case_id,
        target_platform, weekly_cadence_target, style_manifesto, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      req.name,
      slug,
      req.niche,
      req.language,
      req.defaultAspectRatio,
      req.defaultCaseId,
      req.targetPlatform,
      req.weeklyCadenceTarget,
      req.styleManifesto,
      now,
      now,
    );

    // Create default Visual Bible + Platform Account cleanly
    const bibleId = `bible_${id.slice(3)}`;
    db.prepare(
      `INSERT INTO visual_bibles (
        id, channel_id, name, style_token, lighting_lock, color_palette_json,
        lens_grammar, audio_theme, negative_prompt_global, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, '[]', '35mm cinematic', '', 'watermark, blurry', ?, ?)`,
    ).run(
      bibleId,
      id,
      `Visual Bible — ${req.name}`,
      req.styleManifesto || 'Cinematic realism, cohesive color grading',
      'Balanced atmospheric lighting',
      now,
      now,
    );

    db.prepare(
      `INSERT INTO platform_accounts (
        id, channel_id, platform, handle, region_code, language_code,
        auth_mode, account_ref, connected, created_at
      ) VALUES (?, ?, ?, ?, 'VN', ?, 'manual_kit', ?, 0, ?)`,
    ).run(`acc_${id.slice(3)}_main`, id, req.targetPlatform, `@${slug}`, req.language, slug, now);

    const tree = buildChannelTree(db).find((ch) => ch.id === id);
    return c.json({ channel: tree }, 201);
  });

  channelsApp.patch('/:id', async (c) => {
    const channelId = c.req.param('id');
    const existing = db.prepare('SELECT id FROM channels WHERE id = ?').get(channelId);
    if (!existing) {
      return c.json({ error: `Channel "${channelId}" not found.` }, 404);
    }
    const body = await c.req.json().catch(() => ({}));
    const parsed = UpdateChannelRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid channel update payload', details: parsed.error.flatten() }, 400);
    }
    const req = parsed.data;
    const now = new Date().toISOString();

    db.prepare(
      `UPDATE channels
       SET name = COALESCE(?, name),
           niche = COALESCE(?, niche),
           language = COALESCE(?, language),
           default_aspect_ratio = COALESCE(?, default_aspect_ratio),
           default_case_id = COALESCE(?, default_case_id),
           target_platform = COALESCE(?, target_platform),
           weekly_cadence_target = COALESCE(?, weekly_cadence_target),
           style_manifesto = COALESCE(?, style_manifesto),
           updated_at = ?
       WHERE id = ?`,
    ).run(
      req.name !== undefined ? req.name.trim() : null,
      req.niche !== undefined ? req.niche.trim() : null,
      req.language ?? null,
      req.defaultAspectRatio ?? null,
      req.defaultCaseId ?? null,
      req.targetPlatform ?? null,
      req.weeklyCadenceTarget ?? null,
      req.styleManifesto ?? null,
      now,
      channelId,
    );

    const tree = buildChannelTree(db).find((ch) => ch.id === channelId);
    return c.json({ channel: tree });
  });

  channelsApp.delete('/:id', (c) => {
    const channelId = c.req.param('id');
    const info = db.prepare('DELETE FROM channels WHERE id = ?').run(channelId);
    if (info.changes === 0) {
      return c.json({ error: `Channel "${channelId}" not found.` }, 404);
    }
    sseHub?.publishBridge({
      type: 'queue_updated',
      payload: { source: 'channel_deleted', channelId },
      timestamp: new Date().toISOString(),
    });
    return c.json({ deleted: true, id: channelId });
  });

  // ---- Series ----
  seriesApp.post('/', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = CreateSeriesRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid series payload', details: parsed.error.flatten() }, 400);
    }

    const req = parsed.data;
    const id = `series_${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();

    const bibleId =
      req.bibleId ??
      (
        db
          .prepare('SELECT id FROM visual_bibles WHERE channel_id = ? LIMIT 1')
          .get(req.channelId) as { id?: string } | undefined
      )?.id ??
      null;

    db.prepare(
      `INSERT INTO series (
        id, channel_id, bible_id, title, premise, audio_mode, default_case_id,
        aspect_ratio, target_duration_sec, center_safe_framing,
        next_episode_tuning_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
    ).run(
      id,
      req.channelId,
      bibleId,
      req.title,
      req.premise,
      req.audioMode,
      req.defaultCaseId,
      req.aspectRatio,
      req.targetDurationSec,
      req.centerSafeFraming ? 1 : 0,
      now,
      now,
    );

    const row = db.prepare('SELECT * FROM series WHERE id = ?').get(id) as Record<string, unknown>;
    return c.json(
      {
        series: {
          id: String(row.id),
          channelId: String(row.channel_id),
          bibleId: row.bible_id ? String(row.bible_id) : null,
          title: String(row.title),
          premise: String(row.premise),
          audioMode: String(row.audio_mode),
          defaultCaseId: String(row.default_case_id),
          aspectRatio: String(row.aspect_ratio),
          targetDurationSec: Number(row.target_duration_sec),
          centerSafeFraming: Boolean(row.center_safe_framing),
          nextEpisodeTuning: null,
          createdAt: String(row.created_at),
          updatedAt: String(row.updated_at),
          episodes: [],
        },
      },
      201,
    );
  });

  seriesApp.patch('/:id', async (c) => {
    const seriesId = c.req.param('id');
    const existing = db.prepare('SELECT * FROM series WHERE id = ?').get(seriesId) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      return c.json({ error: `Series "${seriesId}" not found.` }, 404);
    }
    const body = await c.req.json().catch(() => ({}));
    const parsed = UpdateSeriesRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid series update payload', details: parsed.error.flatten() }, 400);
    }
    const req = parsed.data;
    const now = new Date().toISOString();

    db.prepare(
      `UPDATE series
       SET title = COALESCE(?, title),
           premise = COALESCE(?, premise),
           bible_id = ?,
           audio_mode = COALESCE(?, audio_mode),
           default_case_id = COALESCE(?, default_case_id),
           aspect_ratio = COALESCE(?, aspect_ratio),
           target_duration_sec = COALESCE(?, target_duration_sec),
           center_safe_framing = COALESCE(?, center_safe_framing),
           updated_at = ?
       WHERE id = ?`,
    ).run(
      req.title !== undefined ? req.title.trim() : null,
      req.premise ?? null,
      req.bibleId !== undefined ? req.bibleId : (existing.bible_id ? String(existing.bible_id) : null),
      req.audioMode ?? null,
      req.defaultCaseId ?? null,
      req.aspectRatio ?? null,
      req.targetDurationSec ?? null,
      req.centerSafeFraming !== undefined ? (req.centerSafeFraming ? 1 : 0) : null,
      now,
      seriesId,
    );

    const row = db.prepare('SELECT * FROM series WHERE id = ?').get(seriesId) as Record<string, unknown>;
    const episodes = (
      db.prepare('SELECT * FROM episodes WHERE series_id = ? ORDER BY episode_number ASC').all(seriesId) as Array<
        Record<string, unknown>
      >
    ).map(mapEpisodeRow);

    return c.json({
      series: {
        id: String(row.id),
        channelId: String(row.channel_id),
        bibleId: row.bible_id ? String(row.bible_id) : null,
        title: String(row.title),
        premise: String(row.premise ?? ''),
        audioMode: String(row.audio_mode),
        defaultCaseId: String(row.default_case_id),
        aspectRatio: String(row.aspect_ratio),
        targetDurationSec: Number(row.target_duration_sec),
        centerSafeFraming: Boolean(row.center_safe_framing),
        nextEpisodeTuning: safeJson(row.next_episode_tuning_json, null),
        createdAt: String(row.created_at),
        updatedAt: String(row.updated_at),
        episodes,
      },
    });
  });

  seriesApp.delete('/:id', (c) => {
    const seriesId = c.req.param('id');
    const info = db.prepare('DELETE FROM series WHERE id = ?').run(seriesId);
    if (info.changes === 0) {
      return c.json({ error: `Series "${seriesId}" not found.` }, 404);
    }
    sseHub?.publishBridge({
      type: 'queue_updated',
      payload: { source: 'series_deleted', seriesId },
      timestamp: new Date().toISOString(),
    });
    return c.json({ deleted: true, id: seriesId });
  });

  // ---- Episodes ----
  episodesApp.post('/', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = CreateEpisodeRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid episode payload', details: parsed.error.flatten() }, 400);
    }

    const req = parsed.data;
    // Inherit state_out from previous latest episode automatically!
    const prevEp = db
      .prepare(
        'SELECT episode_number, state_out_json, state_in_json FROM episodes WHERE series_id = ? ORDER BY episode_number DESC LIMIT 1',
      )
      .get(req.seriesId) as
      | { episode_number: number; state_out_json: string | null; state_in_json: string }
      | undefined;

    const epNumber = req.episodeNumber ?? (prevEp ? prevEp.episode_number + 1 : 1);
    const inheritedStateIn: EpisodeStateLedger = prevEp?.state_out_json
      ? safeJson<EpisodeStateLedger>(prevEp.state_out_json, {
          episodeNumber: prevEp.episode_number,
          worldStateSummary: '',
          characters: [],
          activePlotThreads: [],
          continuityFacts: [],
          cliffhangerHook: '',
        })
      : prevEp?.state_in_json
        ? safeJson<EpisodeStateLedger>(prevEp.state_in_json, {
            episodeNumber: 0,
            worldStateSummary: '',
            characters: [],
            activePlotThreads: [],
            continuityFacts: [],
            cliffhangerHook: '',
          })
        : {
            episodeNumber: 0,
            worldStateSummary: `Khởi tạo tập ${epNumber}`,
            characters: [],
            activePlotThreads: [],
            continuityFacts: [],
            cliffhangerHook: '',
          };

    const id = `ep_${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO episodes (
        id, series_id, episode_number, title, hook_text, synopsis, script_text,
        thumbnail_title, status, state_in_json, state_out_json, hook_json,
        anti_slop_report_json, human_audit_log_json, master_video_path, srt_path,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, NULL, NULL, NULL, '[]', NULL, NULL, ?, ?)`,
    ).run(
      id,
      req.seriesId,
      epNumber,
      req.title,
      req.hookText,
      req.synopsis,
      req.scriptText,
      req.thumbnailTitle,
      JSON.stringify(inheritedStateIn),
      now,
      now,
    );

    const row = db.prepare('SELECT * FROM episodes WHERE id = ?').get(id) as Record<string, unknown>;
    return c.json({ episode: mapEpisodeRow(row) }, 201);
  });

  episodesApp.patch('/:id', async (c) => {
    const epId = c.req.param('id');
    const existing = db.prepare('SELECT * FROM episodes WHERE id = ?').get(epId) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      return c.json({ error: `Episode "${epId}" not found.` }, 404);
    }

    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const now = new Date().toISOString();

    db.prepare(
      `UPDATE episodes
       SET title = COALESCE(?, title),
           hook_text = COALESCE(?, hook_text),
           synopsis = COALESCE(?, synopsis),
           script_text = COALESCE(?, script_text),
           thumbnail_title = COALESCE(?, thumbnail_title),
           status = COALESCE(?, status),
           state_out_json = COALESCE(?, state_out_json),
           updated_at = ?
       WHERE id = ?`,
    ).run(
      typeof body.title === 'string' ? body.title : null,
      typeof body.hookText === 'string' ? body.hookText : null,
      typeof body.synopsis === 'string' ? body.synopsis : null,
      typeof body.scriptText === 'string' ? body.scriptText : null,
      typeof body.thumbnailTitle === 'string' ? body.thumbnailTitle : null,
      typeof body.status === 'string' ? body.status : null,
      body.stateOut ? JSON.stringify(body.stateOut) : null,
      now,
      epId,
    );

    const updated = db.prepare('SELECT * FROM episodes WHERE id = ?').get(epId) as Record<string, unknown>;
    return c.json({ episode: mapEpisodeRow(updated) });
  });

  episodesApp.delete('/:id', (c) => {
    const epId = c.req.param('id');
    const info = db.prepare('DELETE FROM episodes WHERE id = ?').run(epId);
    if (info.changes === 0) {
      return c.json({ error: `Episode "${epId}" not found.` }, 404);
    }
    sseHub?.publishBridge({
      type: 'queue_updated',
      payload: { source: 'episode_deleted', episodeId: epId },
      timestamp: new Date().toISOString(),
    });
    return c.json({ deleted: true, id: epId });
  });

  episodesApp.get('/:id/shots', (c) => {
    const epId = c.req.param('id');
    const ep = db.prepare('SELECT id FROM episodes WHERE id = ?').get(epId);
    if (!ep) {
      return c.json({ error: `Episode "${epId}" not found.` }, 404);
    }
    const { artifactsDir } = resolveDataPaths(overrideDataDir);
    const shotRows = db
      .prepare('SELECT * FROM shots WHERE episode_id = ? ORDER BY shot_index ASC')
      .all(epId) as Array<Record<string, unknown>>;

    let rollingPrevLastFrameUrl: string | null = null;
    const shots = shotRows.map((s) => {
      const mapped = mapShotWithTakesLocal(s, artifactsDir, rollingPrevLastFrameUrl);
      const selectedTake =
        mapped.takes.find((t) => t.id === mapped.selectedTakeId) ??
        mapped.takes[mapped.takes.length - 1];
      if (selectedTake?.lastFrameUrl) {
        rollingPrevLastFrameUrl = selectedTake.lastFrameUrl;
      }
      return mapped;
    });

    return c.json({ episodeId: epId, shots });
  });

  episodesApp.post('/:id/shots', async (c) => {
    const epId = c.req.param('id');
    const ep = db.prepare('SELECT * FROM episodes WHERE id = ?').get(epId) as
      | Record<string, unknown>
      | undefined;
    if (!ep) {
      return c.json({ error: `Episode "${epId}" not found.` }, 404);
    }

    const body = await c.req.json().catch(() => ({}));
    const parsed = CreateEpisodeShotRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid shot payload', details: parsed.error.flatten() }, 400);
    }

    const req = parsed.data;
    const now = new Date().toISOString();

    let sceneId = (
      db
        .prepare('SELECT id FROM scenes WHERE episode_id = ? ORDER BY scene_number ASC LIMIT 1')
        .get(epId) as { id?: string } | undefined
    )?.id;

    if (!sceneId) {
      sceneId = `scene_${crypto.randomUUID().slice(0, 10)}`;
      db.prepare(
        `INSERT INTO scenes (id, episode_id, scene_number, location_asset_id, time_of_day, mood, summary, narration_text, duration_sec)
         VALUES (?, ?, 1, NULL, 'cinematic', 'dramatic', ?, '', 24)`,
      ).run(sceneId, epId, String(ep.title ?? 'Scene 1'));
    }

    const maxIdxRow = db
      .prepare('SELECT COALESCE(MAX(shot_index), -1) AS maxIdx FROM shots WHERE episode_id = ?')
      .get(epId) as { maxIdx: number };
    const shotIndex = req.shotIndex ?? maxIdxRow.maxIdx + 1;
    const shotCode =
      req.shotCode?.trim() ||
      `E${String(ep.episode_number ?? 1).padStart(2, '0')}-SH${String(shotIndex + 1).padStart(2, '0')}`;
    const shotId = `shot_${crypto.randomUUID().slice(0, 10)}`;

    const cleanCompiled = sanitizeFlowPrompt(req.compiledPrompt);
    const promptDna: ShotPromptDna = {
      subject: sanitizeFlowPrompt(req.subject).replace(/\.$/, ''),
      action: sanitizeFlowPrompt(req.action).replace(/\.$/, ''),
      environment: sanitizeFlowPrompt(req.environment).replace(/\.$/, ''),
      camera: req.cameraMovement,
      lighting: sanitizeFlowPrompt(req.lighting).replace(/\.$/, ''),
      styleToken: sanitizeFlowPrompt(req.styleToken),
      audioDirective: req.audioDirective
        ? sanitizeFlowPrompt(req.audioDirective)
        : audioModeToCleanDirection(req.audioMode),
      negativePrompt: req.negativePrompt,
      compiledPrompt: cleanCompiled,
      compiledAt: now,
    };

    db.prepare(
      `INSERT INTO shots (
        id, scene_id, episode_id, shot_code, shot_index, operation_mode, model_id,
        aspect_ratio, resolution, duration_sec, audio_mode, camera_movement,
        reference_asset_ids_json, start_frame_path, end_frame_path, extend_step_count,
        center_safe_framing, product_plate_locked, prompt_dna_json, status,
        selected_take_id, estimated_cost_usd, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 0, ?, ?, ?, 'awaiting_flow_bridge', NULL, 0.35, ?)`,
    ).run(
      shotId,
      sceneId,
      epId,
      shotCode,
      shotIndex,
      req.operationMode,
      req.modelId,
      req.aspectRatio,
      req.resolution,
      req.durationSec,
      req.audioMode,
      req.cameraMovement,
      JSON.stringify(req.referenceAssetIds),
      req.centerSafeFraming ? 1 : 0,
      req.productPlateLocked ? 1 : 0,
      JSON.stringify(promptDna),
      now,
    );

    const { artifactsDir } = resolveDataPaths(overrideDataDir);
    const createdRow = db.prepare('SELECT * FROM shots WHERE id = ?').get(shotId) as Record<string, unknown>;
    sseHub?.publishBridge({
      type: 'queue_updated',
      shotId,
      payload: { source: 'shot_created', episodeId: epId },
      timestamp: now,
    });
    return c.json({ shot: mapShotWithTakesLocal(createdRow, artifactsDir, null) }, 201);
  });

  episodesApp.get('/:id/state-diff', (c) => {
    const epId = c.req.param('id');
    const row = db.prepare('SELECT * FROM episodes WHERE id = ?').get(epId) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      return c.json({ error: `Episode "${epId}" not found.` }, 404);
    }
    const ep = mapEpisodeRow(row);
    return c.json({
      episodeId: ep.id,
      episodeNumber: ep.episodeNumber,
      stateIn: ep.stateIn,
      stateOut: ep.stateOut,
      diffs: computeStateDiff(ep.stateIn, ep.stateOut),
    });
  });

  episodesApp.post('/:id/audit-gate', async (c) => {
    const epId = c.req.param('id');
    const row = db.prepare('SELECT human_audit_log_json FROM episodes WHERE id = ?').get(epId) as
      | { human_audit_log_json?: string }
      | undefined;
    if (!row) {
      return c.json({ error: `Episode "${epId}" not found.` }, 404);
    }
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const parsed = HumanAuditEntrySchema.safeParse({
      ...body,
      timestamp: new Date().toISOString(),
    });
    if (!parsed.success) {
      return c.json({ error: 'Invalid audit entry', details: parsed.error.flatten() }, 400);
    }
    const logs = safeJson<unknown[]>(row.human_audit_log_json, []);
    logs.push(parsed.data);
    db.prepare('UPDATE episodes SET human_audit_log_json = ?, updated_at = ? WHERE id = ?').run(
      JSON.stringify(logs),
      new Date().toISOString(),
      epId,
    );
    return c.json({ episodeId: epId, humanAuditLog: logs });
  });

  return { channelsApp, seriesApp, episodesApp };
}
