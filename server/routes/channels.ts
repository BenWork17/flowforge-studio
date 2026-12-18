import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import {
  CreateChannelRequestSchema,
  CreateEpisodeRequestSchema,
  CreateEpisodeShotRequestSchema,
  CreateSeriesRequestSchema,
  EpisodeStateLedgerSchema,
  EpisodeStatusSchema,
  GenerateBgmRequestSchema,
  GenerateFreeVietnameseVoRequestSchema,
  GenerateVoiceoverRequestSchema,
  HumanAuditEntrySchema,
  RenderFinishingRequestSchema,
  UpdateChannelRequestSchema,
  UpdateEpisodeRequestSchema,
  UpdateSeriesRequestSchema,
  audioModeToCleanDirection,
  sanitizeFlowPrompt,
  type AspectRatio,
  type ChannelTreeNode,
  type Episode,
  type EpisodeFinishingConfig,
  type EpisodeStateLedger,
  type EpisodeVoiceoverConfig,
  type NextEpisodeContextResponse,
  type NextEpisodeTuning,
  type RenderTake,
  type Shot,
  type ShotBranchRole,
  type ShotPromptDna,
  type StateDiffEntry,
  type TakeKeyframe,
} from '@shared/index';
import { resolveDataPaths } from '../db/client';
import {
  commitEpisodeStateAndFinalFrame,
  resolveEpisodeClosingFramePath,
} from '../engine/executors/postprod-publish';
import type { RunSseHub } from '../engine/sse-hub';
import {
  assertSafePathWithin,
  probeMedia,
  renderMasterNle,
  resolveDimensions,
  sanitizeSlug,
  toArtifactUrl,
  toArtifactUrlIfWithin,
  writeVietnameseAss,
  writeVietnameseSrt,
  type NleClipInput,
  type SubtitleCue,
} from '../services/ffmpeg-service';
import {
  generateLyriaBgmLive,
  generateVietnameseVoiceoverLive,
  recordAiAssistLog,
} from '../services/gemini-adapter';
import { generateEpisodeFreeVietnameseVoiceover } from '../services/free-vietnamese-tts';
import { mapBibleAssetRow } from './bibles';

const MAX_EPISODE_AUDIO_BYTES = 50 * 1024 * 1024; // 50 MB strict cap
const ALLOWED_AUDIO_EXTS = new Set(['.wav', '.mp3', '.m4a', '.ogg', '.aac', '.flac']);
const ALLOWED_AUDIO_MIMES = new Set([
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/ogg',
  'audio/aac',
  'audio/flac',
]);

const ExtendedUpdateEpisodeSchema = UpdateEpisodeRequestSchema.extend({
  status: EpisodeStatusSchema.optional(),
  stateOut: EpisodeStateLedgerSchema.nullable().optional(),
});

function safeJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeUnlinkArtifactFiles(artifactsDir: string, paths: Array<string | null | undefined>): void {
  for (const rawPath of paths) {
    if (!rawPath || !rawPath.trim()) continue;
    if (!toArtifactUrlIfWithin(artifactsDir, rawPath)) continue;
    try {
      if (fs.existsSync(rawPath)) {
        fs.rmSync(rawPath, { force: true });
      }
    } catch {
      // ignore transient Windows file locks
    }
  }
}

function collectEpisodeArtifactPaths(db: DatabaseSync, episodeId: string): string[] {
  const paths: string[] = [];
  const ep = db
    .prepare(
      `SELECT master_video_path, burned_master_video_path, srt_path, subtitles_ass_path,
              voiceover_path, bgm_path
       FROM episodes WHERE id = ?`,
    )
    .get(episodeId) as Record<string, unknown> | undefined;
  if (ep) {
    for (const k of [
      'master_video_path',
      'burned_master_video_path',
      'srt_path',
      'subtitles_ass_path',
      'voiceover_path',
      'bgm_path',
    ]) {
      if (typeof ep[k] === 'string' && ep[k]) paths.push(String(ep[k]));
    }
  }
  const takes = db
    .prepare(
      `SELECT rt.file_path, rt.last_frame_path, rt.keyframes_json
       FROM render_takes rt
       JOIN shots s ON s.id = rt.shot_id
       WHERE s.episode_id = ?`,
    )
    .all(episodeId) as Array<{
    file_path?: string | null;
    last_frame_path?: string | null;
    keyframes_json?: string | null;
  }>;
  for (const t of takes) {
    if (t.file_path) paths.push(t.file_path);
    if (t.last_frame_path) paths.push(t.last_frame_path);
    for (const kf of safeJson<TakeKeyframe[]>(t.keyframes_json, [])) {
      if (kf.path) paths.push(kf.path);
    }
  }
  return paths;
}

export function mapEpisodeRow(row: Record<string, unknown>, artifactsDir?: string): Episode {
  const masterVideoPath = row.master_video_path ? String(row.master_video_path) : null;
  const voiceoverPath = row.voiceover_path ? String(row.voiceover_path) : null;
  const bgmPath = row.bgm_path ? String(row.bgm_path) : null;
  const subtitlesAssPath = row.subtitles_ass_path ? String(row.subtitles_ass_path) : null;
  const burnedMasterVideoPath = row.burned_master_video_path
    ? String(row.burned_master_video_path)
    : null;
  const stateIn = safeJson<EpisodeStateLedger>(row.state_in_json, {
    episodeNumber: 0,
    worldStateSummary: '',
    characters: [],
    activePlotThreads: [],
    continuityFacts: [],
    cliffhangerHook: '',
  });
  const rawStateOut = safeJson<EpisodeStateLedger | null>(row.state_out_json, null);
  const stateOut: EpisodeStateLedger | null = rawStateOut
    ? {
        ...rawStateOut,
        ...(artifactsDir && rawStateOut.finalFramePath
          ? { finalFrameUrl: toArtifactUrlIfWithin(artifactsDir, rawStateOut.finalFramePath) }
          : {}),
      }
    : null;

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
    stateIn,
    stateOut,
    hookJson: safeJson(row.hook_json, null),
    antiSlopReport: safeJson(row.anti_slop_report_json, null),
    humanAuditLog: safeJson(row.human_audit_log_json, []),
    masterVideoPath,
    masterVideoUrl: artifactsDir ? toArtifactUrlIfWithin(artifactsDir, masterVideoPath) : undefined,
    srtPath: row.srt_path ? String(row.srt_path) : null,
    voiceoverPath,
    voiceoverUrl: artifactsDir ? toArtifactUrlIfWithin(artifactsDir, voiceoverPath) : undefined,
    voiceoverConfig: safeJson<EpisodeVoiceoverConfig | null>(row.voiceover_config_json, null),
    bgmPath,
    bgmUrl: artifactsDir ? toArtifactUrlIfWithin(artifactsDir, bgmPath) : undefined,
    bgmVolumeDb:
      typeof row.bgm_volume_db === 'number' && Number.isFinite(row.bgm_volume_db)
        ? row.bgm_volume_db
        : -18,
    subtitlesAssPath,
    subtitlesAssUrl: artifactsDir ? toArtifactUrlIfWithin(artifactsDir, subtitlesAssPath) : undefined,
    burnedMasterVideoPath,
    burnedMasterVideoUrl: artifactsDir
      ? toArtifactUrlIfWithin(artifactsDir, burnedMasterVideoPath)
      : undefined,
    finishingConfig: safeJson<EpisodeFinishingConfig | null>(row.finishing_config_json, null),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function buildChannelTree(db: DatabaseSync, overrideDataDir?: string): ChannelTreeNode[] {
  const { artifactsDir } = resolveDataPaths(overrideDataDir);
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
            .map((e) => mapEpisodeRow(e, artifactsDir)),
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
    startFrameUrl: string | null;
    endFrameUrl: string | null;
  } => {
    const shotId = String(shotRow.id);
    const takeRows = db
      .prepare('SELECT * FROM render_takes WHERE shot_id = ? ORDER BY take_number ASC')
      .all(shotId) as Array<Record<string, unknown>>;

    const startFramePath = shotRow.start_frame_path ? String(shotRow.start_frame_path) : null;
    const endFramePath = shotRow.end_frame_path ? String(shotRow.end_frame_path) : null;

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
      startFramePath,
      endFramePath,
      startFrameUrl: toArtifactUrlIfWithin(artifactsDir, startFramePath),
      endFrameUrl: toArtifactUrlIfWithin(artifactsDir, endFramePath),
      narrationVi: String(shotRow.narration_vi ?? ''),
      subtitleText: String(shotRow.subtitle_text ?? ''),
      transitionType: (String(shotRow.transition_type ?? 'cut') as Shot['transitionType']) || 'cut',
      branchRole: (String(shotRow.branch_role ?? 'main') as ShotBranchRole) || 'main',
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
        const rawKf = safeJson<TakeKeyframe[]>(t.keyframes_json, []);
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
          trimStartSec:
            typeof t.trim_start_sec === 'number' && Number.isFinite(t.trim_start_sec)
              ? Math.max(0, t.trim_start_sec)
              : 0,
          trimEndSec:
            typeof t.trim_end_sec === 'number' && Number.isFinite(t.trim_end_sec)
              ? t.trim_end_sec
              : null,
          keyframes: rawKf.map((kf) => ({
            ...kf,
            url: kf.url ?? toArtifactUrlIfWithin(artifactsDir, kf.path) ?? undefined,
          })),
          rerollReason: t.reroll_reason ? String(t.reroll_reason) : null,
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
    return c.json({ channels: buildChannelTree(db, overrideDataDir) });
  });

  channelsApp.get('/tree', (c) => {
    return c.json({ channels: buildChannelTree(db, overrideDataDir) });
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

    const tree = buildChannelTree(db, overrideDataDir).find((ch) => ch.id === id);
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

    const tree = buildChannelTree(db, overrideDataDir).find((ch) => ch.id === channelId);
    return c.json({ channel: tree });
  });

  channelsApp.delete('/:id', (c) => {
    const channelId = c.req.param('id');
    const { artifactsDir } = resolveDataPaths(overrideDataDir);

    // Collect owned local disk artifacts BEFORE cascade delete
    const epIds = (
      db
        .prepare(
          `SELECT e.id FROM episodes e
           JOIN series s ON s.id = e.series_id
           WHERE s.channel_id = ?`,
        )
        .all(channelId) as Array<{ id: string }>
    ).map((r) => r.id);
    const bibleFilePaths = (
      db
        .prepare(
          `SELECT ba.file_path FROM bible_assets ba
           JOIN visual_bibles vb ON vb.id = ba.bible_id
           WHERE vb.channel_id = ?`,
        )
        .all(channelId) as Array<{ file_path?: string | null }>
    ).map((r) => r.file_path);
    const filesToClean: Array<string | null | undefined> = [...bibleFilePaths];
    for (const eid of epIds) {
      filesToClean.push(...collectEpisodeArtifactPaths(db, eid));
    }

    const info = db.prepare('DELETE FROM channels WHERE id = ?').run(channelId);
    if (info.changes === 0) {
      return c.json({ error: `Channel "${channelId}" not found.` }, 404);
    }

    safeUnlinkArtifactFiles(artifactsDir, filesToClean);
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

  // ---- Tier-1 Episode N -> N+1 Continuity Context (`GET /api/series/:seriesId/next-episode-context`) ----
  seriesApp.get('/:seriesId/next-episode-context', async (c) => {
    const seriesId = c.req.param('seriesId');
    const series = db.prepare('SELECT * FROM series WHERE id = ?').get(seriesId) as
      | Record<string, unknown>
      | undefined;
    if (!series) {
      return c.json({ error: `Series "${seriesId}" not found.` }, 404);
    }

    const { artifactsDir } = resolveDataPaths(overrideDataDir);
    const latestEpRow = db
      .prepare('SELECT * FROM episodes WHERE series_id = ? ORDER BY episode_number DESC LIMIT 1')
      .get(seriesId) as Record<string, unknown> | undefined;

    const latestEp = latestEpRow ? mapEpisodeRow(latestEpRow, artifactsDir) : null;
    let finalFramePath: string | null = latestEp?.stateOut?.finalFramePath ?? null;
    if (latestEp && (!finalFramePath || !fs.existsSync(finalFramePath))) {
      finalFramePath = await resolveEpisodeClosingFramePath(db, latestEp.id, artifactsDir);
    }
    const finalFrameUrl = toArtifactUrlIfWithin(artifactsDir, finalFramePath);

    const rawStateOut = latestEp?.stateOut ?? latestEp?.stateIn ?? null;
    const stateOut: EpisodeStateLedger | null = rawStateOut
      ? {
          ...rawStateOut,
          finalFramePath,
          finalFrameUrl,
        }
      : null;

    const bibleId = series.bible_id
      ? String(series.bible_id)
      : ((
          db
            .prepare('SELECT id FROM visual_bibles WHERE channel_id = ? ORDER BY created_at ASC LIMIT 1')
            .get(String(series.channel_id)) as { id?: string } | undefined
        )?.id ?? null);

    const bibleAssetRows = bibleId
      ? (db
          .prepare(
            `SELECT * FROM bible_assets
             WHERE bible_id = ? AND asset_type NOT IN ('sliced_tile', 'contact_sheet')
             ORDER BY CASE WHEN file_path != '' THEN 0 ELSE 1 END, created_at ASC`,
          )
          .all(bibleId) as Array<Record<string, unknown>>)
      : [];

    const payload: NextEpisodeContextResponse = {
      seriesId,
      previousEpisodeId: latestEp?.id ?? null,
      previousEpisodeNumber: latestEp?.episodeNumber ?? 0,
      nextEpisodeNumber: (latestEp?.episodeNumber ?? 0) + 1,
      previousEpisodeTitle: latestEp?.title ?? null,
      stateOut,
      finalFramePath,
      finalFrameUrl,
      characterSnapshots: stateOut?.characters ?? [],
      bibleAssets: bibleAssetRows.map(mapBibleAssetRow),
      nextEpisodeTuning: safeJson<NextEpisodeTuning | null>(series.next_episode_tuning_json, null),
    };

    return c.json(payload);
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

    const { artifactsDir } = resolveDataPaths(overrideDataDir);
    const row = db.prepare('SELECT * FROM series WHERE id = ?').get(seriesId) as Record<string, unknown>;
    const episodes = (
      db.prepare('SELECT * FROM episodes WHERE series_id = ? ORDER BY episode_number ASC').all(seriesId) as Array<
        Record<string, unknown>
      >
    ).map((e) => mapEpisodeRow(e, artifactsDir));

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
    const { artifactsDir } = resolveDataPaths(overrideDataDir);
    const epIds = (
      db.prepare('SELECT id FROM episodes WHERE series_id = ?').all(seriesId) as Array<{ id: string }>
    ).map((r) => r.id);
    const filesToClean: string[] = [];
    for (const eid of epIds) {
      filesToClean.push(...collectEpisodeArtifactPaths(db, eid));
    }

    const info = db.prepare('DELETE FROM series WHERE id = ?').run(seriesId);
    if (info.changes === 0) {
      return c.json({ error: `Series "${seriesId}" not found.` }, 404);
    }

    safeUnlinkArtifactFiles(artifactsDir, filesToClean);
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

    const { artifactsDir } = resolveDataPaths(overrideDataDir);
    const row = db.prepare('SELECT * FROM episodes WHERE id = ?').get(id) as Record<string, unknown>;
    return c.json({ episode: mapEpisodeRow(row, artifactsDir) }, 201);
  });

  episodesApp.patch('/:id', async (c) => {
    const epId = c.req.param('id');
    const existing = db.prepare('SELECT * FROM episodes WHERE id = ?').get(epId) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      return c.json({ error: `Episode "${epId}" not found.` }, 404);
    }

    const rawBody = await c.req.json().catch(() => ({}));
    const parsed = ExtendedUpdateEpisodeSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        { error: 'Invalid episode update payload', details: parsed.error.flatten() },
        400,
      );
    }

    const req = parsed.data;
    const now = new Date().toISOString();

    db.prepare(
      `UPDATE episodes
       SET title = COALESCE(?, title),
           hook_text = COALESCE(?, hook_text),
           synopsis = COALESCE(?, synopsis),
           script_text = COALESCE(?, script_text),
           thumbnail_title = COALESCE(?, thumbnail_title),
           bgm_volume_db = COALESCE(?, bgm_volume_db),
           status = COALESCE(?, status),
           state_out_json = COALESCE(?, state_out_json),
           updated_at = ?
       WHERE id = ?`,
    ).run(
      req.title !== undefined ? req.title.trim() : null,
      req.hookText ?? null,
      req.synopsis ?? null,
      req.scriptText ?? null,
      req.thumbnailTitle ?? null,
      req.bgmVolumeDb ?? null,
      req.status ?? null,
      req.stateOut !== undefined && req.stateOut !== null ? JSON.stringify(req.stateOut) : null,
      now,
      epId,
    );

    const { artifactsDir } = resolveDataPaths(overrideDataDir);
    const updated = db.prepare('SELECT * FROM episodes WHERE id = ?').get(epId) as Record<string, unknown>;
    return c.json({ episode: mapEpisodeRow(updated, artifactsDir) });
  });

  episodesApp.delete('/:id', (c) => {
    const epId = c.req.param('id');
    const { artifactsDir } = resolveDataPaths(overrideDataDir);
    const filesToClean = collectEpisodeArtifactPaths(db, epId);

    const info = db.prepare('DELETE FROM episodes WHERE id = ?').run(epId);
    if (info.changes === 0) {
      return c.json({ error: `Episode "${epId}" not found.` }, 404);
    }

    safeUnlinkArtifactFiles(artifactsDir, filesToClean);
    sseHub?.publishBridge({
      type: 'queue_updated',
      payload: { source: 'episode_deleted', episodeId: epId },
      timestamp: new Date().toISOString(),
    });
    return c.json({ deleted: true, id: epId });
  });

  // ==========================================================================
  // Tier-1 Episode Audio (Gemini 3.8 TTS / Local Upload / Lyria 3.5 BGM) & NLE Finishing
  // ==========================================================================

  episodesApp.post('/:episodeId/voiceover/generate', async (c) => {
    const episodeId = c.req.param('episodeId');
    const ep = db.prepare('SELECT * FROM episodes WHERE id = ?').get(episodeId) as
      | Record<string, unknown>
      | undefined;
    if (!ep) {
      return c.json({ error: `Episode "${episodeId}" not found.` }, 404);
    }

    const body = await c.req.json().catch(() => ({}));
    const parsed = GenerateVoiceoverRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: 'Invalid voiceover generate payload', details: parsed.error.flatten() },
        400,
      );
    }

    const req = parsed.data;
    const t0 = Date.now();

    let narrationText = req.narrationText?.trim() || '';
    if (!narrationText) {
      const shotNarrs = (
        db
          .prepare('SELECT narration_vi FROM shots WHERE episode_id = ? ORDER BY shot_index ASC')
          .all(episodeId) as Array<{ narration_vi?: string | null }>
      )
        .map((r) => String(r.narration_vi ?? '').trim())
        .filter(Boolean);
      narrationText =
        shotNarrs.join(' ') ||
        String(ep.script_text ?? '').trim() ||
        String(ep.hook_text ?? '').trim();
    }

    if (!narrationText) {
      return c.json(
        {
          ok: false,
          liveOnlyRequired: false,
          episodeId,
          voiceoverPath: null,
          voiceoverUrl: null,
          durationSec: null,
          modelUsed: null,
          estimatedCostUsd: 0,
          notice:
            'Tập chưa có lời bình (narration_vi hoặc scriptText). Vui lòng nhập lời đọc trước khi tạo giọng đọc.',
          error: 'Empty narration text',
        },
        400,
      );
    }

    const ttsRes = await generateVietnameseVoiceoverLive(
      {
        text: narrationText,
        voiceName: req.voiceName,
        multiSpeaker: req.multiSpeaker,
        speakerVoices: req.speakerVoices,
        model: req.model,
      },
      overrideDataDir,
    );

    if (!ttsRes.ok || !ttsRes.audioBuffer) {
      recordAiAssistLog(db, {
        feature: 'episode_voiceover_tts',
        mode: ttsRes.liveOnlyRequired ? 'dry_run' : 'live_gemini',
        entityType: 'episode',
        entityId: episodeId,
        inputSummary: `len=${narrationText.length}, voice=${req.voiceName ?? 'Kore'}`,
        outputSummary: ttsRes.liveOnlyRequired
          ? 'live_only_required (missing GEMINI_API_KEY)'
          : `failed: ${ttsRes.error ?? 'error'}`,
        latencyMs: Date.now() - t0,
        estimatedCostUsd: 0,
      });

      return c.json(
        {
          ok: false,
          liveOnlyRequired: ttsRes.liveOnlyRequired,
          episodeId,
          voiceoverPath: null,
          voiceoverUrl: null,
          durationSec: null,
          modelUsed: null,
          estimatedCostUsd: 0,
          notice:
            ttsRes.error ||
            'Chưa có GEMINI_API_KEY để gọi Gemini 3.8 TTS. Bạn có thể tải lên file giọng đọc (.wav/.mp3) thủ công.',
          error: ttsRes.error ?? undefined,
        },
        200,
      );
    }

    const { artifactsDir } = resolveDataPaths(overrideDataDir);
    const audioDir = path.join(artifactsDir, 'audio', sanitizeSlug(episodeId));
    fs.mkdirSync(audioDir, { recursive: true });
    const outWav = assertSafePathWithin(audioDir, path.join(audioDir, `voiceover_${Date.now()}.wav`));
    fs.writeFileSync(outWav, ttsRes.audioBuffer);

    let durationSec: number | null = null;
    try {
      const meta = await probeMedia(outWav);
      durationSec = meta.durationSec > 0 ? meta.durationSec : null;
    } catch {
      durationSec = null;
    }

    const now = new Date().toISOString();
    const voConfig: EpisodeVoiceoverConfig = {
      voiceName: req.voiceName ?? 'Kore',
      multiSpeaker: req.multiSpeaker,
      speakerVoices: req.speakerVoices,
      modelUsed: ttsRes.modelUsed,
      source: 'gemini_tts',
      durationSec,
      updatedAt: now,
    };

    db.prepare(
      'UPDATE episodes SET voiceover_path = ?, voiceover_config_json = ?, updated_at = ? WHERE id = ?',
    ).run(outWav, JSON.stringify(voConfig), now, episodeId);

    const voiceoverUrl = toArtifactUrl(artifactsDir, outWav);
    recordAiAssistLog(db, {
      feature: 'episode_voiceover_tts',
      mode: 'live_gemini',
      entityType: 'episode',
      entityId: episodeId,
      inputSummary: `len=${narrationText.length}, voice=${voConfig.voiceName}, multi=${req.multiSpeaker}`,
      outputSummary: `ok model=${ttsRes.modelUsed}, dur=${durationSec ?? 0}s`,
      latencyMs: Date.now() - t0,
      estimatedCostUsd: ttsRes.estimatedCostUsd,
    });

    sseHub?.publishBridge({
      type: 'queue_updated',
      payload: { source: 'episode_voiceover_generated', episodeId, voiceoverUrl },
      timestamp: now,
    });

    return c.json({
      ok: true,
      liveOnlyRequired: false,
      episodeId,
      voiceoverPath: outWav,
      voiceoverUrl,
      durationSec,
      modelUsed: ttsRes.modelUsed,
      estimatedCostUsd: ttsRes.estimatedCostUsd,
      notice: `Đã tạo giọng đọc tiếng Việt WAV (${durationSec ?? 0}s) bằng ${ttsRes.modelUsed}.`,
    });
  });

  // Free Multi-Character Vietnamese Neural TTS ($0 API Key, $0 Flow Credit) + Voiceover-Driven Shot Timing
  episodesApp.post('/:episodeId/voiceover/generate-free', async (c) => {
    const episodeId = c.req.param('episodeId');
    const ep = db.prepare('SELECT id FROM episodes WHERE id = ?').get(episodeId);
    if (!ep) {
      return c.json({ error: `Episode "${episodeId}" not found.` }, 404);
    }

    const body = await c.req.json().catch(() => ({}));
    const parsed = GenerateFreeVietnameseVoRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: 'Invalid free Vietnamese TTS payload', details: parsed.error.flatten() },
        400,
      );
    }

    const t0 = Date.now();
    try {
      const result = await generateEpisodeFreeVietnameseVoiceover(
        db,
        episodeId,
        parsed.data,
        overrideDataDir,
      );

      recordAiAssistLog(db, {
        feature: 'episode_voiceover_free_vi',
        mode: result.provider === 'offline_fallback' ? 'dry_run' : 'live_gemini',
        entityType: 'episode',
        entityId: episodeId,
        inputSummary: `shots=${result.shotCount}, multiChar=${parsed.data.multiCharacterAutoDetect}, syncDur=${parsed.data.syncShotDurations}`,
        outputSummary: `ok provider=${result.provider}, dur=${result.totalDurationSec}s`,
        latencyMs: Date.now() - t0,
        estimatedCostUsd: 0,
      });

      sseHub?.publishBridge({
        type: 'queue_updated',
        payload: {
          source: 'episode_free_voiceover_generated',
          episodeId,
          voiceoverUrl: result.voiceoverUrl,
          totalDurationSec: result.totalDurationSec,
        },
        timestamp: new Date().toISOString(),
      });

      return c.json(result, 200);
    } catch (err) {
      return c.json(
        {
          error: err instanceof Error ? err.message : String(err),
          code: 'FREE_VI_TTS_FAILED',
        },
        500,
      );
    }
  });

  episodesApp.post('/:episodeId/audio/upload', async (c) => {
    const episodeId = c.req.param('episodeId');
    const ep = db.prepare('SELECT id FROM episodes WHERE id = ?').get(episodeId);
    if (!ep) {
      return c.json({ error: `Episode "${episodeId}" not found.` }, 404);
    }

    const contentType = c.req.header('content-type') ?? '';
    if (!contentType.includes('multipart/form-data')) {
      return c.json({ error: 'Expected multipart/form-data with "kind" and "file".' }, 400);
    }

    // Enforce strict 50 MB cap BEFORE buffering file.arrayBuffer()
    const contentLength = Number(c.req.header('content-length') ?? 0);
    if (Number.isFinite(contentLength) && contentLength > MAX_EPISODE_AUDIO_BYTES + 1024 * 1024) {
      return c.json(
        { error: 'Audio file exceeds maximum 50 MB upload cap.', code: 'AUDIO_TOO_LARGE' },
        413,
      );
    }

    const formData = await c.req.formData();
    const rawKind = String(formData.get('kind') ?? 'voiceover').trim().toLowerCase();
    const kind: 'voiceover' | 'bgm' = rawKind === 'bgm' ? 'bgm' : 'voiceover';
    const file = formData.get('file');
    if (!(file instanceof File)) {
      return c.json({ error: 'Expected multipart form field "file" containing an audio file.' }, 400);
    }

    if (file.size <= 0) {
      return c.json({ error: 'Uploaded audio file is empty.', code: 'EMPTY_AUDIO' }, 400);
    }
    if (file.size > MAX_EPISODE_AUDIO_BYTES) {
      return c.json(
        {
          error: `Audio file exceeds maximum 50 MB cap (${Math.round(file.size / (1024 * 1024))} MB).`,
          code: 'AUDIO_TOO_LARGE',
        },
        413,
      );
    }

    const rawMime = (file.type || '').trim().toLowerCase();
    const rawExt = path.extname(file.name || '').trim().toLowerCase();
    const extAllowed = ALLOWED_AUDIO_EXTS.has(rawExt);
    const mimeAllowed = ALLOWED_AUDIO_MIMES.has(rawMime) || rawMime.startsWith('audio/');
    if (!extAllowed && !mimeAllowed) {
      return c.json(
        {
          error: `Unsupported audio file "${file.name}". Allowed: .wav, .mp3, .m4a, .ogg, .aac, .flac.`,
          code: 'INVALID_AUDIO_TYPE',
        },
        400,
      );
    }

    const safeExt = extAllowed ? rawExt : rawMime.includes('wav') ? '.wav' : '.mp3';
    const { artifactsDir } = resolveDataPaths(overrideDataDir);
    const audioDir = path.join(artifactsDir, 'audio', sanitizeSlug(episodeId));
    fs.mkdirSync(audioDir, { recursive: true });
    const destPath = assertSafePathWithin(
      audioDir,
      path.join(audioDir, `${kind}_${Date.now()}_${crypto.randomUUID().slice(0, 6)}${safeExt}`),
    );

    const buf = Buffer.from(await file.arrayBuffer());
    if (buf.byteLength > MAX_EPISODE_AUDIO_BYTES) {
      return c.json({ error: 'Audio file exceeds maximum 50 MB cap.', code: 'AUDIO_TOO_LARGE' }, 413);
    }
    fs.writeFileSync(destPath, buf);

    let metrics;
    try {
      metrics = await probeMedia(destPath);
    } catch {
      fs.rmSync(destPath, { force: true });
      return c.json(
        { error: 'Uploaded file is not a valid audio stream readable by ffprobe.', code: 'INVALID_AUDIO_STREAM' },
        400,
      );
    }

    if (!metrics.hasAudio || metrics.durationSec <= 0) {
      fs.rmSync(destPath, { force: true });
      return c.json(
        { error: 'Uploaded file contains no valid audio stream.', code: 'INVALID_AUDIO_STREAM' },
        400,
      );
    }

    const now = new Date().toISOString();
    const audioUrl = toArtifactUrl(artifactsDir, destPath);

    if (kind === 'bgm') {
      db.prepare('UPDATE episodes SET bgm_path = ?, updated_at = ? WHERE id = ?').run(
        destPath,
        now,
        episodeId,
      );
    } else {
      const voCfg: EpisodeVoiceoverConfig = {
        source: 'uploaded',
        durationSec: metrics.durationSec,
        modelUsed: null,
        updatedAt: now,
      };
      db.prepare(
        'UPDATE episodes SET voiceover_path = ?, voiceover_config_json = ?, updated_at = ? WHERE id = ?',
      ).run(destPath, JSON.stringify(voCfg), now, episodeId);
    }

    sseHub?.publishBridge({
      type: 'queue_updated',
      payload: { source: `episode_${kind}_uploaded`, episodeId, audioUrl },
      timestamp: now,
    });

    return c.json(
      {
        ok: true,
        episodeId,
        kind,
        filePath: destPath,
        audioUrl,
        durationSec: metrics.durationSec,
        fileSizeBytes: metrics.fileSizeBytes,
        hasAudio: metrics.hasAudio,
      },
      201,
    );
  });

  episodesApp.post('/:episodeId/bgm/generate', async (c) => {
    const episodeId = c.req.param('episodeId');
    const ep = db.prepare('SELECT id FROM episodes WHERE id = ?').get(episodeId);
    if (!ep) {
      return c.json({ error: `Episode "${episodeId}" not found.` }, 404);
    }

    const body = await c.req.json().catch(() => ({}));
    const parsed = GenerateBgmRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid BGM generate payload', details: parsed.error.flatten() }, 400);
    }

    const t0 = Date.now();
    const bgmRes = await generateLyriaBgmLive(
      { prompt: parsed.data.prompt, bpm: parsed.data.bpm },
      overrideDataDir,
    );

    if (!bgmRes.ok || !bgmRes.audioBuffer) {
      recordAiAssistLog(db, {
        feature: 'episode_bgm_lyria',
        mode: bgmRes.liveOnlyRequired ? 'dry_run' : 'live_gemini',
        entityType: 'episode',
        entityId: episodeId,
        inputSummary: parsed.data.prompt.slice(0, 140),
        outputSummary: bgmRes.liveOnlyRequired
          ? 'live_only_required (missing GEMINI_API_KEY)'
          : `failed: ${bgmRes.error ?? 'error'}`,
        latencyMs: Date.now() - t0,
        estimatedCostUsd: 0,
      });

      return c.json(
        {
          ok: false,
          liveOnlyRequired: bgmRes.liveOnlyRequired,
          episodeId,
          bgmPath: null,
          bgmUrl: null,
          durationSec: null,
          modelUsed: null,
          estimatedCostUsd: 0,
          notice:
            bgmRes.error ||
            'Chưa có GEMINI_API_KEY để gọi Lyria 3.5. Bạn có thể tải lên file nhạc nền (.mp3/.wav) thủ công.',
          error: bgmRes.error ?? undefined,
        },
        200,
      );
    }

    const { artifactsDir } = resolveDataPaths(overrideDataDir);
    const audioDir = path.join(artifactsDir, 'audio', sanitizeSlug(episodeId));
    fs.mkdirSync(audioDir, { recursive: true });
    const outPath = assertSafePathWithin(
      audioDir,
      path.join(audioDir, `bgm_lyria_${Date.now()}${bgmRes.extension}`),
    );
    fs.writeFileSync(outPath, bgmRes.audioBuffer);

    let durationSec: number | null = null;
    try {
      const meta = await probeMedia(outPath);
      durationSec = meta.durationSec > 0 ? meta.durationSec : null;
    } catch {
      durationSec = null;
    }

    const now = new Date().toISOString();
    db.prepare('UPDATE episodes SET bgm_path = ?, updated_at = ? WHERE id = ?').run(
      outPath,
      now,
      episodeId,
    );

    const bgmUrl = toArtifactUrl(artifactsDir, outPath);
    recordAiAssistLog(db, {
      feature: 'episode_bgm_lyria',
      mode: 'live_gemini',
      entityType: 'episode',
      entityId: episodeId,
      inputSummary: parsed.data.prompt.slice(0, 140),
      outputSummary: `ok model=${bgmRes.modelUsed}, dur=${durationSec ?? 0}s`,
      latencyMs: Date.now() - t0,
      estimatedCostUsd: bgmRes.estimatedCostUsd,
    });

    sseHub?.publishBridge({
      type: 'queue_updated',
      payload: { source: 'episode_bgm_generated', episodeId, bgmUrl },
      timestamp: now,
    });

    return c.json({
      ok: true,
      liveOnlyRequired: false,
      episodeId,
      bgmPath: outPath,
      bgmUrl,
      durationSec,
      modelUsed: bgmRes.modelUsed,
      estimatedCostUsd: bgmRes.estimatedCostUsd,
      notice: `Đã tạo nhạc nền không bản quyền (${durationSec ?? 0}s) bằng ${bgmRes.modelUsed}.`,
    });
  });

  episodesApp.post('/:episodeId/finishing/render', async (c) => {
    const episodeId = c.req.param('episodeId');
    const ep = db.prepare('SELECT * FROM episodes WHERE id = ?').get(episodeId) as
      | Record<string, unknown>
      | undefined;
    if (!ep) {
      return c.json({ error: `Episode "${episodeId}" not found.` }, 404);
    }

    const body = await c.req.json().catch(() => ({}));
    const parsed = RenderFinishingRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: 'Invalid finishing render payload', details: parsed.error.flatten() },
        400,
      );
    }

    const req = parsed.data;
    const series = db.prepare('SELECT aspect_ratio FROM series WHERE id = ?').get(String(ep.series_id)) as
      | { aspect_ratio?: string }
      | undefined;
    const shotRows = db
      .prepare('SELECT * FROM shots WHERE episode_id = ? ORDER BY shot_index ASC')
      .all(episodeId) as Array<Record<string, unknown>>;

    const rawAspect = String(series?.aspect_ratio ?? shotRows[0]?.aspect_ratio ?? '9:16');
    const aspectRatio: AspectRatio =
      rawAspect === '16:9' || rawAspect === '1:1' ? rawAspect : '9:16';

    const selectedClips: Array<{
      shotId: string;
      clip: NleClipInput;
      narration: string;
      lastFramePath: string | null;
      trimmedDur: number;
    }> = [];

    for (const s of shotRows) {
      const sid = String(s.id);
      const selectedTakeId = s.selected_take_id ? String(s.selected_take_id) : null;

      let winningTake = selectedTakeId
        ? (db
            .prepare("SELECT * FROM render_takes WHERE id = ? AND status != 'rejected'")
            .get(selectedTakeId) as Record<string, unknown> | undefined)
        : undefined;

      if (!winningTake) {
        winningTake = db
          .prepare(
            `SELECT * FROM render_takes
             WHERE shot_id = ? AND status != 'rejected'
             ORDER BY CASE WHEN status = 'approved' THEN 0 ELSE 1 END, take_number DESC
             LIMIT 1`,
          )
          .get(sid) as Record<string, unknown> | undefined;
      }

      if (!winningTake) continue;
      const fp = String(winningTake.file_path ?? '');
      if (!fp || !fs.existsSync(fp)) continue;

      const trimStartSec =
        typeof winningTake.trim_start_sec === 'number' && Number.isFinite(winningTake.trim_start_sec)
          ? Math.max(0, winningTake.trim_start_sec)
          : 0;
      const trimEndSec =
        typeof winningTake.trim_end_sec === 'number' && Number.isFinite(winningTake.trim_end_sec)
          ? winningTake.trim_end_sec
          : null;

      let srcDur = Number(winningTake.duration_sec ?? s.duration_sec ?? 2.5);
      try {
        const meta = await probeMedia(fp);
        if (meta.durationSec > 0) srcDur = meta.durationSec;
      } catch {
        // keep stored duration
      }
      const effStart = Math.min(trimStartSec, Math.max(0, srcDur - 0.25));
      const effEnd =
        trimEndSec !== null
          ? Math.max(Math.min(srcDur, effStart + 0.25), Math.min(srcDur, trimEndSec))
          : srcDur;
      const trimmedDur = Math.max(0.25, Math.round((effEnd - effStart) * 1000) / 1000);

      const narration =
        String(s.subtitle_text ?? '').trim() || String(s.narration_vi ?? '').trim();

      selectedClips.push({
        shotId: sid,
        clip: {
          path: fp,
          trimStartSec: effStart,
          trimEndSec: effEnd,
        },
        narration,
        lastFramePath: winningTake.last_frame_path ? String(winningTake.last_frame_path) : null,
        trimmedDur,
      });
    }

    if (selectedClips.length === 0) {
      return c.json(
        {
          error:
            'Chưa có take hợp lệ nào để render Master NLE (cần ít nhất 1 clip chưa bị reject cho tập này).',
          code: 'NO_VALID_TAKES',
        },
        400,
      );
    }

    const { artifactsDir } = resolveDataPaths(overrideDataDir);
    const outDir = path.join(artifactsDir, 'finishing', sanitizeSlug(episodeId));
    fs.mkdirSync(outDir, { recursive: true });
    const ts = Date.now();

    const canCrossfade =
      req.crossfadeSec > 0 &&
      selectedClips.length > 1 &&
      selectedClips.every((c) => c.trimmedDur >= req.crossfadeSec * 2 + 0.25);
    const effectiveFade = canCrossfade ? req.crossfadeSec : 0;

    // Build real Vietnamese subtitle cues: prefer exact VO timing map when Free Multi-Voice TTS generated it,
    // otherwise align strictly to trimmed clip windows
    const cues: SubtitleCue[] = [];
    const anyShotHasNarration = selectedClips.some((c) => c.narration.length > 0);
    const storedVoCfg = safeJson<EpisodeVoiceoverConfig | null>(ep.voiceover_config_json, null);
    const voTimingByShotId = new Map(
      (storedVoCfg?.timings ?? []).map((t) => [t.shotId, t]),
    );
    const totalTimelineSec = Math.max(
      1,
      selectedClips.reduce((acc, c, idx) => acc + c.trimmedDur - (idx > 0 ? effectiveFade : 0), 0),
    );
    const useVoTimings =
      Boolean(ep.voiceover_path && fs.existsSync(String(ep.voiceover_path))) &&
      voTimingByShotId.size > 0 &&
      selectedClips.every((entry) => voTimingByShotId.has(entry.shotId));

    if (anyShotHasNarration) {
      let cursor = 0;
      for (let i = 0; i < selectedClips.length; i++) {
        const entry = selectedClips[i]!;
        const voTiming = useVoTimings ? voTimingByShotId.get(entry.shotId) : undefined;
        const clipStartSec = i === 0 ? 0 : Math.max(0, cursor - effectiveFade);
        const clipEndSec = Math.max(clipStartSec + 0.25, clipStartSec + entry.trimmedDur);
        const startSec = voTiming
          ? Math.max(0, Math.min(totalTimelineSec - 0.3, voTiming.startSec))
          : clipStartSec;
        const endSec = voTiming
          ? Math.max(startSec + 0.3, Math.min(totalTimelineSec, voTiming.endSec + 0.15))
          : clipEndSec;
        if (entry.narration) {
          cues.push({
            startSec: Math.round(startSec * 1000) / 1000,
            endSec: Math.round(endSec * 1000) / 1000,
            text: entry.narration,
          });
        }
        cursor = clipEndSec;
      }
    } else {
      const fallbackText =
        String(ep.script_text ?? '').trim() || String(ep.hook_text ?? '').trim();
      const sentences = fallbackText
        ? fallbackText
            .split(/(?<=[.!?])\s+/)
            .map((s) => s.trim())
            .filter(Boolean)
            .slice(0, 12)
        : [];
      const totalDur = Math.max(
        1,
        selectedClips.reduce((acc, c, idx) => acc + c.trimmedDur - (idx > 0 ? effectiveFade : 0), 0),
      );
      if (sentences.length > 0) {
        const slice = totalDur / sentences.length;
        sentences.forEach((text, idx) => {
          cues.push({
            startSec: Math.round(idx * slice * 1000) / 1000,
            endSec: Math.round(Math.min(totalDur, (idx + 1) * slice) * 1000) / 1000,
            text,
          });
        });
      }
    }

    let srtPath: string | null = null;
    let assPath: string | null = null;
    if (cues.length > 0) {
      srtPath = writeVietnameseSrt(cues, path.join(outDir, `subtitles_${ts}.srt`));
      const dims = resolveDimensions(aspectRatio, req.resolutionTier);
      assPath = writeVietnameseAss(
        cues,
        { preset: req.subtitlePreset, width: dims.width, height: dims.height },
        path.join(outDir, `subtitles_${ts}.ass`),
      );
    }

    const outputCleanPath = path.join(outDir, `MasterVideo_${req.resolutionTier}_${ts}.mp4`);
    const outputBurnedPath =
      req.burnSubtitles && assPath
        ? path.join(outDir, `MasterVideo_${req.resolutionTier}_${ts}_subtitled.mp4`)
        : null;

    const voiceoverPath =
      ep.voiceover_path && fs.existsSync(String(ep.voiceover_path))
        ? String(ep.voiceover_path)
        : null;
    const bgmPath =
      ep.bgm_path && fs.existsSync(String(ep.bgm_path)) ? String(ep.bgm_path) : null;
    const bgmVolumeDb =
      req.bgmVolumeDb ??
      (typeof ep.bgm_volume_db === 'number' && Number.isFinite(ep.bgm_volume_db)
        ? ep.bgm_volume_db
        : -18);

    try {
      const nle = await renderMasterNle({
        clips: selectedClips.map((c) => c.clip),
        outputCleanPath,
        outputBurnedPath,
        aspectRatio,
        resolutionTier: req.resolutionTier,
        crossfadeSec: req.crossfadeSec,
        voiceoverPath,
        bgmPath,
        bgmVolumeDb,
        duckBgm: req.duckBgm,
        normalizeLoudness: req.normalizeLoudness,
        assSubtitlePath: req.burnSubtitles ? assPath : null,
      });

      const now = new Date().toISOString();
      const savedConfig: EpisodeFinishingConfig = {
        resolutionTier: req.resolutionTier,
        burnSubtitles: Boolean(nle.burnedOutputPath),
        subtitlePreset: req.subtitlePreset,
        crossfadeSec: req.crossfadeSec,
        normalizeLoudness: req.normalizeLoudness,
        duckBgm: req.duckBgm,
        bgmVolumeDb,
        integratedLufs: nle.integratedLufs,
        updatedAt: now,
      };

      db.prepare(
        `UPDATE episodes
         SET master_video_path = ?,
             burned_master_video_path = ?,
             srt_path = COALESCE(?, srt_path),
             subtitles_ass_path = COALESCE(?, subtitles_ass_path),
             bgm_volume_db = ?,
             finishing_config_json = ?,
             status = 'mastered',
             updated_at = ?
         WHERE id = ?`,
      ).run(
        nle.cleanOutputPath,
        nle.burnedOutputPath,
        srtPath,
        assPath,
        bgmVolumeDb,
        JSON.stringify(savedConfig),
        now,
        episodeId,
      );

      // Update episode's `state_out_json.finalFramePath` from final clip's clean last frame!
      const lastEntry = selectedClips[selectedClips.length - 1];
      await commitEpisodeStateAndFinalFrame(
        db,
        episodeId,
        artifactsDir,
        null,
        lastEntry?.lastFramePath ?? null,
      );

      const masterVideoUrl = toArtifactUrl(artifactsDir, nle.cleanOutputPath);
      const burnedMasterVideoUrl = nle.burnedOutputPath
        ? toArtifactUrl(artifactsDir, nle.burnedOutputPath)
        : null;
      const srtUrl = srtPath ? toArtifactUrl(artifactsDir, srtPath) : null;
      const assUrl = assPath ? toArtifactUrl(artifactsDir, assPath) : null;

      sseHub?.publishBridge({
        type: 'queue_updated',
        runId: req.runId,
        payload: {
          source: 'episode_finishing_rendered',
          episodeId,
          masterVideoUrl,
          burnedMasterVideoUrl,
        },
        timestamp: now,
      });

      return c.json({
        ok: true,
        episodeId,
        masterVideoPath: nle.cleanOutputPath,
        masterVideoUrl,
        burnedMasterVideoPath: nle.burnedOutputPath,
        burnedMasterVideoUrl,
        srtPath,
        srtUrl,
        assPath,
        assUrl,
        metrics: nle.metrics,
        burnedMetrics: nle.burnedMetrics,
        integratedLufs: nle.integratedLufs,
        crossfadeApplied: nle.crossfadeApplied,
        clipCount: selectedClips.length,
        config: savedConfig,
      });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : String(err), code: 'FINISHING_RENDER_FAILED' },
        500,
      );
    }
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

    // P0-4: Reset `rollingPrevLastFrameUrl = null` on shots with no valid non-rejected take
    let rollingPrevLastFrameUrl: string | null = null;
    const shots = shotRows.map((s) => {
      const mapped = mapShotWithTakesLocal(s, artifactsDir, rollingPrevLastFrameUrl);
      const selectedTake =
        mapped.takes.find((t) => t.id === mapped.selectedTakeId && t.status !== 'rejected') ??
        [...mapped.takes].reverse().find((t) => t.status !== 'rejected');
      rollingPrevLastFrameUrl = selectedTake?.lastFrameUrl ?? null;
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
    const { artifactsDir } = resolveDataPaths(overrideDataDir);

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

    const safeStartFrame =
      req.startFramePath && toArtifactUrlIfWithin(artifactsDir, req.startFramePath)
        ? req.startFramePath
        : null;
    const safeEndFrame =
      req.endFramePath && toArtifactUrlIfWithin(artifactsDir, req.endFramePath)
        ? req.endFramePath
        : null;
    const narrationVi = (req.narrationVi ?? '').trim();
    const subtitleText = (req.subtitleText ?? narrationVi).trim();

    db.prepare(
      `INSERT INTO shots (
        id, scene_id, episode_id, shot_code, shot_index, operation_mode, model_id,
        aspect_ratio, resolution, duration_sec, audio_mode, camera_movement,
        reference_asset_ids_json, start_frame_path, end_frame_path,
        narration_vi, subtitle_text, transition_type, branch_role, extend_step_count,
        center_safe_framing, product_plate_locked, prompt_dna_json, status,
        selected_take_id, estimated_cost_usd, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 'awaiting_flow_bridge', NULL, 0.35, ?)`,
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
      safeStartFrame,
      safeEndFrame,
      narrationVi,
      subtitleText,
      req.transitionType ?? 'cut',
      req.branchRole ?? 'main',
      req.centerSafeFraming ? 1 : 0,
      req.productPlateLocked ? 1 : 0,
      JSON.stringify(promptDna),
      now,
    );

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
    const { artifactsDir } = resolveDataPaths(overrideDataDir);
    const ep = mapEpisodeRow(row, artifactsDir);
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
