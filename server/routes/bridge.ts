import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import {
  AntigravityAnimateScenesRequestSchema,
  AntigravityIngestRequestSchema,
  AntigravityProductionModeSchema,
  ApplyRetakeRequestSchema,
  AuditTakeRequestSchema,
  ExtensionAutoIngestRequestSchema,
  ExtensionHeartbeatRequestSchema,
  FlowFolderImportRequestSchema,
  N8nEnqueueRequestSchema,
  PRICING_2026,
  ReassignTakeRequestSchema,
  ResumeRunRequestSchema,
  TrimTakeRequestSchema,
  UpdateShotRequestSchema,
  audioModeToCleanDirection,
  compileCleanFlowPrompt,
  sanitizeFlowPrompt,
  type AspectRatio,
  type AudioMode,
  type BridgeQueueIngredient,
  type BridgeQueueItem,
  type CameraMovement,
  type CaseId,
  type EpisodeFinishingConfig,
  type EpisodeVoiceoverConfig,
  type ExtensionNextShotSummary,
  type ExtensionStatusResponse,
  type RenderTake,
  type Resolution,
  type Shot,
  type ShotBranchRole,
  type ShotPromptDna,
  type TakeKeyframe,
  type WorkflowGraph,
} from '@shared/index';
import {
  getExtensionLiveState,
  isExtensionConnected,
  loadSecrets,
  maskSecret,
  recordExtensionHeartbeat,
  resolveDataPaths,
} from '../db/client';
import type { WorkflowRunner } from '../engine/runner';
import type { BridgeSseEvent, RunSseHub } from '../engine/sse-hub';
import { auditRenderTakeHonest } from '../services/ai-copilot-service';
import {
  ExtensionSecurityError,
  MAX_INGEST_FILE_BYTES,
  assertN8nEnqueueAllowed,
  copyFileWithRetry,
  extractChromeExtensionId,
  validateIngestFilePath,
  validateN8nResumeUrl,
  verifyExtensionRequest,
} from '../services/extension-security';
import {
  assertSafePathWithin,
  extractCleanLastFrame,
  generateSampleTake,
  probeMedia,
  sanitizeSlug,
  toArtifactUrlIfWithin,
} from '../services/ffmpeg-service';
import {
  MAX_TAKEOUT_ZIP_BYTES,
  importFlowTakeoutZip,
  importLocalFolder,
  importUploadedClips,
} from '../services/flow-importer-service';
import {
  buildFlowProductionPackZip,
  scanWatchFolder,
} from '../services/flow-pack-service';
import { dispatchN8nCallbacksForRun } from '../services/n8n-callback-service';
import {
  AntigravityFallbackError,
  animateAntigravityScenesForEpisode,
  buildAntigravityPromptPack,
  ingestAntigravityClipsForEpisode,
} from '../services/antigravity-fallback-service';

function deriveResolutionTier(width: number, height: number): Resolution {
  const shortSide = Math.min(width, height);
  if (shortSide >= 2160) return '4k';
  if (shortSide >= 1080) return '1080p';
  if (shortSide >= 720) return '720p';
  return '360p';
}

function assertRealPathWithinBase(baseDir: string, candidatePath: string): string {
  const checked = assertSafePathWithin(baseDir, candidatePath);
  const realBase = fs.realpathSync.native(path.resolve(baseDir));
  const realTarget = fs.realpathSync.native(checked);
  const normBase = process.platform === 'win32' ? realBase.toLowerCase() : realBase;
  const normTarget = process.platform === 'win32' ? realTarget.toLowerCase() : realTarget;
  const rootWithSep = normBase.endsWith(path.sep) ? normBase : `${normBase}${path.sep}`;
  if (normTarget !== normBase && !normTarget.startsWith(rootWithSep)) {
    throw new ExtensionSecurityError(
      403,
      'PATH_OUTSIDE_ALLOWLIST',
      'Resolved canonical path escapes allowed directory.',
      'SYMLINK_ESCAPE',
    );
  }
  return realTarget;
}

function safeJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapTakeRow(
  row: Record<string, unknown>,
  artifactsDir: string,
): RenderTake & {
  videoUrl: string;
  lastFrameUrl: string | null;
} {
  const fp = String(row.file_path ?? '');
  const lf = row.last_frame_path ? String(row.last_frame_path) : null;
  const videoUrl = toArtifactUrlIfWithin(artifactsDir, fp) ?? '';
  const lastFrameUrl = toArtifactUrlIfWithin(artifactsDir, lf);
  const rawKeyframes = safeJson<TakeKeyframe[]>(row.keyframes_json, []);
  const keyframes: TakeKeyframe[] = rawKeyframes.map((kf) => ({
    label: kf.label,
    timeSec: Number(kf.timeSec ?? 0),
    path: String(kf.path ?? ''),
    url: kf.url ?? toArtifactUrlIfWithin(artifactsDir, kf.path) ?? undefined,
  }));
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
    trimStartSec:
      typeof row.trim_start_sec === 'number' && Number.isFinite(row.trim_start_sec)
        ? Math.max(0, row.trim_start_sec)
        : 0,
    trimEndSec:
      typeof row.trim_end_sec === 'number' && Number.isFinite(row.trim_end_sec)
        ? row.trim_end_sec
        : null,
    keyframes,
    rerollReason: row.reroll_reason ? String(row.reroll_reason) : null,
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
  previousLastFrameUrl: string | null = null,
): Shot & {
  takes: Array<RenderTake & { videoUrl: string; lastFrameUrl: string | null }>;
  previousLastFrameUrl: string | null;
  startFrameUrl: string | null;
  endFrameUrl: string | null;
} {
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
    previousLastFrameUrl,
  };
}

function buildBridgeQueue(db: DatabaseSync, overrideDataDir?: string): BridgeQueueItem[] {
  const { artifactsDir } = resolveDataPaths(overrideDataDir);
  const pausedRows = db
    .prepare(
      `SELECT ne.run_id, ne.node_id, ne.node_type, ne.started_at,
              wr.workflow_id, wr.case_id, wr.episode_id,
              w.name AS workflow_name, w.channel_id AS workflow_channel_id, w.graph_json,
              e.title AS episode_title, e.series_id AS episode_series_id,
              e.voiceover_path, e.voiceover_config_json, e.bgm_path, e.bgm_volume_db,
              e.master_video_path, e.burned_master_video_path, e.subtitles_ass_path,
              e.srt_path, e.finishing_config_json,
              s.channel_id AS episode_channel_id, s.bible_id AS episode_bible_id
       FROM node_executions ne
       JOIN workflow_runs wr ON wr.id = ne.run_id
       JOIN workflows w ON w.id = wr.workflow_id
       LEFT JOIN episodes e ON e.id = wr.episode_id
       LEFT JOIN series s ON s.id = e.series_id
       WHERE ne.status = 'paused_human'
       ORDER BY wr.updated_at DESC`,
    )
    .all() as Array<Record<string, unknown>>;

  const assetTypePriority = (assetType: string): number => {
    switch (assetType) {
      case 'character':
        return 0;
      case 'product_plate':
        return 1;
      case 'location':
        return 2;
      case 'prop':
        return 3;
      case 'contact_sheet':
        return 4;
      case 'sliced_tile':
        return 5;
      default:
        return 6;
    }
  };

  return pausedRows.map((r) => {
    const runId = String(r.run_id);
    const nodeId = String(r.node_id);
    const epId = r.episode_id ? String(r.episode_id) : null;
    // Derive effective channel & bible from `episode.series_id -> series.channel_id` FIRST
    // (fallback to workflow.channel_id ONLY when episode is null — zero cross-channel leakage!)
    const effectiveChannelId = r.episode_channel_id
      ? String(r.episode_channel_id)
      : r.workflow_channel_id
        ? String(r.workflow_channel_id)
        : null;
    const effectiveBibleId = r.episode_bible_id ? String(r.episode_bible_id) : null;

    const graph = safeJson<WorkflowGraph>(r.graph_json, { nodes: [], edges: [] });
    const nodeDef = graph.nodes.find((n) => n.id === nodeId);
    const flowMode =
      typeof nodeDef?.config?.flowMode === 'string'
        ? nodeDef.config.flowMode
        : typeof nodeDef?.config?.mode === 'string'
          ? nodeDef.config.mode
          : undefined;
    const flowQualityTier =
      typeof nodeDef?.config?.flowQualityTier === 'string'
        ? nodeDef.config.flowQualityTier
        : undefined;
    const enginePreference =
      typeof nodeDef?.config?.enginePreference === 'string'
        ? nodeDef.config.enginePreference
        : undefined;
    const rawBranchRole =
      typeof nodeDef?.config?.branchRole === 'string' ? nodeDef.config.branchRole : undefined;
    const branchRole: ShotBranchRole | undefined =
      rawBranchRole === 'ugc_hooks' || rawBranchRole === 'ugc_locked_body' || rawBranchRole === 'main'
        ? rawBranchRole
        : undefined;

    const n8nRow = db
      .prepare("SELECT COUNT(*) AS c FROM n8n_bridge_callbacks WHERE run_id = ? AND status = 'waiting'")
      .get(runId) as { c: number };

    const allShotRows = epId
      ? (db
          .prepare('SELECT * FROM shots WHERE episode_id = ? ORDER BY shot_index ASC')
          .all(epId) as Array<Record<string, unknown>>)
      : [];

    const shotRows =
      branchRole === 'ugc_hooks' || branchRole === 'ugc_locked_body'
        ? (() => {
            const matched = allShotRows.filter((s) => {
              const sr = String(s.branch_role ?? 'main');
              if (sr === branchRole) return true;
              if (sr === 'main') {
                const isLocked = Boolean(s.product_plate_locked ?? 0);
                return branchRole === 'ugc_locked_body' ? isLocked : !isLocked;
              }
              return false;
            });
            return matched.length > 0 ? matched : allShotRows;
          })()
        : allShotRows;

    // P0-4: Reset `rollingPrevLastFrameUrl = null` on shots with NO valid non-rejected take!
    let rollingPrevLastFrameUrl: string | null = null;
    const shots = shotRows.map((s) => {
      const mapped = mapShotWithTakes(db, s, artifactsDir, rollingPrevLastFrameUrl);
      const selectedTake =
        mapped.takes.find((t) => t.id === mapped.selectedTakeId && t.status !== 'rejected') ??
        [...mapped.takes].reverse().find((t) => t.status !== 'rejected');
      rollingPrevLastFrameUrl = selectedTake?.lastFrameUrl ?? null;
      return mapped;
    });

    const referencedAssetIds = new Set<string>(shots.flatMap((s) => s.referenceAssetIds));

    const candidateRows: Array<Record<string, unknown>> = effectiveBibleId
      ? (db
          .prepare(
            `SELECT ba.id, ba.name, ba.asset_type, ba.role_tag, ba.preview_url, ba.file_path, ba.prompt_token, ba.created_at
             FROM bible_assets ba
             WHERE ba.bible_id = ?`,
          )
          .all(effectiveBibleId) as Array<Record<string, unknown>>)
      : effectiveChannelId
        ? (db
            .prepare(
              `SELECT ba.id, ba.name, ba.asset_type, ba.role_tag, ba.preview_url, ba.file_path, ba.prompt_token, ba.created_at
               FROM bible_assets ba
               JOIN visual_bibles vb ON vb.id = ba.bible_id
               WHERE vb.channel_id = ?`,
            )
            .all(effectiveChannelId) as Array<Record<string, unknown>>)
        : [];

    // Ensure any explicitly referenced shot asset IDs are also present even if from a sibling bible on the same channel
    const seenIds = new Set(candidateRows.map((a) => String(a.id)));
    for (const refId of referencedAssetIds) {
      if (seenIds.has(refId)) continue;
      const refRow = db
        .prepare(
          `SELECT id, name, asset_type, role_tag, preview_url, file_path, prompt_token, created_at
           FROM bible_assets WHERE id = ?`,
        )
        .get(refId) as Record<string, unknown> | undefined;
      if (refRow) {
        candidateRows.push(refRow);
        seenIds.add(refId);
      }
    }

    const ingredients: BridgeQueueIngredient[] = candidateRows
      .map((a) => {
        const filePath = String(a.file_path ?? '').trim();
        const previewUrl =
          String(a.preview_url ?? '').trim() ||
          (toArtifactUrlIfWithin(artifactsDir, filePath || null) ?? '');
        return {
          id: String(a.id),
          name: String(a.name),
          assetType: String(a.asset_type),
          roleTag: String(a.role_tag ?? ''),
          previewUrl,
          promptToken: String(a.prompt_token ?? ''),
          hasRealImage: filePath.length > 0 || previewUrl.length > 0,
          isReferenced: referencedAssetIds.has(String(a.id)),
          createdAt: String(a.created_at ?? ''),
        };
      })
      .sort((a, b) => {
        // 1. Assets with real uploaded images FIRST (never evicted by imageless stubs or tiles!)
        const imgDiff = (a.hasRealImage ? 0 : 1) - (b.hasRealImage ? 0 : 1);
        if (imgDiff !== 0) return imgDiff;
        // 2. Referenced shot assets before unreferenced assets
        const refDiff = (a.isReferenced ? 0 : 1) - (b.isReferenced ? 0 : 1);
        if (refDiff !== 0) return refDiff;
        // 3. character / product_plate / location / prop before contact_sheet / sliced_tile
        const typeDiff = assetTypePriority(a.assetType) - assetTypePriority(b.assetType);
        if (typeDiff !== 0) return typeDiff;
        // 4. Newest first
        return b.createdAt.localeCompare(a.createdAt);
      })
      .slice(0, 24)
      .map(({ id, name, assetType, roleTag, previewUrl, promptToken, isReferenced }) => ({
        id,
        name,
        assetType,
        roleTag,
        previewUrl,
        promptToken,
        isShotReferenced: isReferenced,
      }));

    return {
      runId,
      workflowId: String(r.workflow_id),
      workflowName: String(r.workflow_name),
      caseId: String(r.case_id) as CaseId,
      nodeId,
      nodeType: String(r.node_type),
      episodeId: epId,
      episodeTitle: r.episode_title ? String(r.episode_title) : null,
      pausedAt: r.started_at ? String(r.started_at) : null,
      flowMode,
      flowQualityTier,
      enginePreference,
      branchRole,
      n8nWaiting: n8nRow.c > 0,
      refCapVeo: PRICING_2026.vertexAiGa.maxReferenceImages,
      refCapOmni: PRICING_2026.geminiDeveloperApi.maxReferenceImages,
      episodeVoiceoverUrl: toArtifactUrlIfWithin(
        artifactsDir,
        r.voiceover_path ? String(r.voiceover_path) : null,
      ),
      episodeVoiceoverConfig: safeJson<EpisodeVoiceoverConfig | null>(r.voiceover_config_json, null),
      episodeBgmUrl: toArtifactUrlIfWithin(artifactsDir, r.bgm_path ? String(r.bgm_path) : null),
      episodeBgmVolumeDb:
        typeof r.bgm_volume_db === 'number' && Number.isFinite(r.bgm_volume_db)
          ? r.bgm_volume_db
          : -18,
      episodeMasterVideoUrl: toArtifactUrlIfWithin(
        artifactsDir,
        r.master_video_path ? String(r.master_video_path) : null,
      ),
      episodeBurnedMasterVideoUrl: toArtifactUrlIfWithin(
        artifactsDir,
        r.burned_master_video_path ? String(r.burned_master_video_path) : null,
      ),
      episodeSubtitlesAssUrl: toArtifactUrlIfWithin(
        artifactsDir,
        r.subtitles_ass_path ? String(r.subtitles_ass_path) : null,
      ),
      episodeSrtUrl: toArtifactUrlIfWithin(artifactsDir, r.srt_path ? String(r.srt_path) : null),
      episodeFinishingConfig: safeJson<EpisodeFinishingConfig | null>(r.finishing_config_json, null),
      ingredients,
      shots,
    };
  });
}

export function createBridgeRoutes(
  db: DatabaseSync,
  overrideDataDir?: string,
  runner?: WorkflowRunner,
  sseHub?: RunSseHub,
): Hono {
  const app = new Hono();

  // ==========================================================================
  // Shared Helpers: Ingest, Undo-Ingest, Reassign, Approve, NextShot
  // ==========================================================================

  const syncActiveRunFlowCredits = (episodeId: string, creditDelta: number) => {
    if (!episodeId || creditDelta === 0) return;
    const now = new Date().toISOString();
    const activeRun = db
      .prepare(
        `SELECT id, total_flow_credits FROM workflow_runs
         WHERE episode_id = ? AND status IN ('paused_human', 'running')
         ORDER BY updated_at DESC LIMIT 1`,
      )
      .get(episodeId) as { id?: string; total_flow_credits?: number } | undefined;
    if (activeRun?.id) {
      const nextCredits = Math.max(0, Number(activeRun.total_flow_credits ?? 0) + creditDelta);
      db.prepare('UPDATE workflow_runs SET total_flow_credits = ?, updated_at = ? WHERE id = ?').run(
        nextCredits,
        now,
        activeRun.id,
      );
    }
  };

  const ingestVideoForShot = async (
    shotId: string,
    sourceBufferOrPath: Buffer | string,
    originalFilename: string,
  ) => {
    const shot = db.prepare('SELECT * FROM shots WHERE id = ?').get(shotId) as
      | Record<string, unknown>
      | undefined;
    if (!shot) {
      throw new ExtensionSecurityError(404, 'SHOT_NOT_FOUND', `Shot "${shotId}" not found.`);
    }

    const { artifactsDir } = resolveDataPaths(overrideDataDir);
    const takeCountRow = db
      .prepare('SELECT COALESCE(MAX(take_number), 0) AS maxTake FROM render_takes WHERE shot_id = ?')
      .get(shotId) as { maxTake: number };
    const nextTakeNum = takeCountRow.maxTake + 1;

    const takesDir = path.join(artifactsDir, 'takes', sanitizeSlug(String(shot.episode_id)));
    fs.mkdirSync(takesDir, { recursive: true });
    // Verify canonical destination directory is inside artifactsDir (defeats symlink/junction tampering)
    assertRealPathWithinBase(artifactsDir, takesDir);

    const ext = path.extname(originalFilename).toLowerCase() || '.mp4';
    const baseName = `${sanitizeSlug(String(shot.shot_code))}_upload_v${nextTakeNum}`;
    const destMp4 = assertSafePathWithin(takesDir, path.join(takesDir, `${baseName}${ext}`));
    const lastFramePath = assertSafePathWithin(takesDir, path.join(takesDir, `${baseName}_last_frame.png`));

    if (typeof sourceBufferOrPath === 'string') {
      await copyFileWithRetry(sourceBufferOrPath, destMp4);
    } else {
      fs.writeFileSync(destMp4, sourceBufferOrPath);
    }

    const metrics = await probeMedia(destMp4);
    if (metrics.width <= 0 || metrics.durationSec <= 0) {
      fs.rmSync(destMp4, { force: true });
      throw new ExtensionSecurityError(
        400,
        'INVALID_MEDIA_FILE',
        'Uploaded or caught file is not a valid video readable by ffprobe.',
      );
    }

    await extractCleanLastFrame(destMp4, lastFramePath, null);
    const detectedResolution = deriveResolutionTier(metrics.width, metrics.height);
    const flowCreditsUsed = PRICING_2026.flowCreditsConsumption.veoLite720pPerClip;

    const takeId = `take_${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO render_takes (
        id, shot_id, take_number, engine_track, model_id, resolution, duration_sec,
        file_path, last_frame_path, status, visible_watermark_risk,
        estimated_cost_usd, flow_credits_used, audit_report_json, created_at
      ) VALUES (?, ?, ?, 'flow_ui_bridge', 'google-flow-ui-manual', ?, ?, ?, ?, 'uploaded_inbox', 1, 0, ?, NULL, ?)`,
    ).run(
      takeId,
      shotId,
      nextTakeNum,
      detectedResolution,
      metrics.durationSec || 2,
      destMp4,
      lastFramePath,
      flowCreditsUsed,
      now,
    );

    db.prepare("UPDATE shots SET status = 'qa_review' WHERE id = ?").run(shotId);
    syncActiveRunFlowCredits(String(shot.episode_id), flowCreditsUsed);

    const takeRow = db
      .prepare('SELECT * FROM render_takes WHERE id = ?')
      .get(takeId) as Record<string, unknown>;
    const mapped = mapTakeRow(takeRow, artifactsDir);

    // Find next uncompleted shot in episode for Chrome Side-Panel auto-advance
    const nextRow =
      (db
        .prepare(
          `SELECT * FROM shots
           WHERE episode_id = ? AND shot_index > ? AND status != 'approved'
           ORDER BY shot_index ASC LIMIT 1`,
        )
        .get(String(shot.episode_id), Number(shot.shot_index)) as Record<string, unknown> | undefined) ??
      (db
        .prepare(
          `SELECT * FROM shots
           WHERE episode_id = ? AND id != ? AND status IN ('pending', 'awaiting_flow_bridge')
           ORDER BY shot_index ASC LIMIT 1`,
        )
        .get(String(shot.episode_id), shotId) as Record<string, unknown> | undefined);

    let nextShot: ExtensionNextShotSummary | null = null;
    if (nextRow) {
      const nextDna = safeJson<Record<string, unknown>>(nextRow.prompt_dna_json, {});
      nextShot = {
        id: String(nextRow.id),
        shotCode: String(nextRow.shot_code),
        shotIndex: Number(nextRow.shot_index),
        operationMode: String(nextRow.operation_mode) as Shot['operationMode'],
        aspectRatio: String(nextRow.aspect_ratio) as AspectRatio,
        durationSec: Number(nextRow.duration_sec),
        compiledPrompt: String(nextDna.compiledPrompt ?? ''),
      };
    }

    sseHub?.publishBridge({
      type: 'take_ingested',
      shotId,
      takeId,
      payload: {
        shotCode: String(shot.shot_code),
        episodeId: String(shot.episode_id),
        videoUrl: mapped.videoUrl,
        lastFrameUrl: mapped.lastFrameUrl,
      },
      timestamp: now,
    });
    sseHub?.publishBridge({
      type: 'queue_updated',
      shotId,
      takeId,
      payload: { source: 'take_ingested', episodeId: String(shot.episode_id) },
      timestamp: now,
    });

    return {
      take: mapped,
      videoUrl: mapped.videoUrl,
      lastFrameUrl: mapped.lastFrameUrl,
      metrics,
      shotId,
      shotCode: String(shot.shot_code),
      nextShot,
    };
  };

  const handleUndoIngest = (takeId: string) => {
    const take = db.prepare('SELECT * FROM render_takes WHERE id = ?').get(takeId) as
      | Record<string, unknown>
      | undefined;
    if (!take) {
      return { status: 404 as const, json: { error: `Take "${takeId}" not found.` } };
    }

    const shotId = String(take.shot_id);
    const takeCredits = Number(take.flow_credits_used ?? 0);
    const { artifactsDir } = resolveDataPaths(overrideDataDir);
    const fp = String(take.file_path ?? '');
    const lf = take.last_frame_path ? String(take.last_frame_path) : null;
    const keyframes = safeJson<TakeKeyframe[]>(take.keyframes_json, []);
    let deletedFilePath: string | null = null;

    // Safely delete files ONLY when verified inside artifactsDir
    if (fp && toArtifactUrlIfWithin(artifactsDir, fp)) {
      try {
        if (fs.existsSync(fp)) {
          fs.rmSync(fp, { force: true });
          deletedFilePath = fp;
        }
      } catch {
        // ignore transient Windows lock
      }
    }
    if (lf && toArtifactUrlIfWithin(artifactsDir, lf)) {
      try {
        if (fs.existsSync(lf)) {
          fs.rmSync(lf, { force: true });
        }
      } catch {
        // ignore
      }
    }
    for (const kf of keyframes) {
      if (kf.path && toArtifactUrlIfWithin(artifactsDir, kf.path)) {
        try {
          if (fs.existsSync(kf.path)) fs.rmSync(kf.path, { force: true });
        } catch {
          // ignore
        }
      }
    }

    const shotMeta = db
      .prepare('SELECT episode_id, selected_take_id FROM shots WHERE id = ?')
      .get(shotId) as { episode_id: string; selected_take_id: string | null } | undefined;

    db.prepare('DELETE FROM render_takes WHERE id = ?').run(takeId);
    if (shotMeta?.episode_id && takeCredits > 0) {
      syncActiveRunFlowCredits(shotMeta.episode_id, -takeCredits);
    }

    const remaining = db
      .prepare('SELECT id, status FROM render_takes WHERE shot_id = ? ORDER BY take_number DESC')
      .all(shotId) as Array<{ id: string; status: string }>;

    const nextSelected =
      shotMeta?.selected_take_id === takeId
        ? remaining.find((r) => r.status === 'approved')?.id ?? null
        : shotMeta?.selected_take_id ?? null;

    const nextStatus =
      remaining.length === 0
        ? 'awaiting_flow_bridge'
        : remaining.some((r) => r.status === 'approved')
          ? 'approved'
          : 'qa_review';

    db.prepare('UPDATE shots SET selected_take_id = ?, status = ? WHERE id = ?').run(
      nextSelected,
      nextStatus,
      shotId,
    );

    const now = new Date().toISOString();
    sseHub?.publishBridge({
      type: 'take_undone',
      shotId,
      takeId,
      timestamp: now,
    });
    sseHub?.publishBridge({
      type: 'queue_updated',
      shotId,
      takeId,
      payload: { source: 'take_undone' },
      timestamp: now,
    });

    return {
      status: 200 as const,
      json: {
        undone: true,
        takeId,
        shotId,
        deletedFilePath,
        shotStatus: nextStatus,
      },
    };
  };

  const handleReassignTake = (takeId: string, targetShotId: string) => {
    const take = db.prepare('SELECT * FROM render_takes WHERE id = ?').get(takeId) as
      | Record<string, unknown>
      | undefined;
    if (!take) {
      return { status: 404 as const, json: { error: `Take "${takeId}" not found.` } };
    }
    const targetShot = db.prepare('SELECT * FROM shots WHERE id = ?').get(targetShotId) as
      | Record<string, unknown>
      | undefined;
    if (!targetShot) {
      return { status: 404 as const, json: { error: `Target shot "${targetShotId}" not found.` } };
    }

    const previousShotId = String(take.shot_id);
    const maxRow = db
      .prepare('SELECT COALESCE(MAX(take_number), 0) AS maxTake FROM render_takes WHERE shot_id = ?')
      .get(targetShotId) as { maxTake: number };
    const newTakeNumber = maxRow.maxTake + 1;

    db.prepare('UPDATE render_takes SET shot_id = ?, take_number = ? WHERE id = ?').run(
      targetShotId,
      newTakeNumber,
      takeId,
    );

    // Update previous shot if no remaining takes or selected_take_id pointed to moved take
    if (previousShotId !== targetShotId) {
      const prevRemaining = (
        db.prepare('SELECT COUNT(*) AS c FROM render_takes WHERE shot_id = ?').get(previousShotId) as {
          c: number;
        }
      ).c;
      const prevShot = db
        .prepare('SELECT selected_take_id FROM shots WHERE id = ?')
        .get(previousShotId) as { selected_take_id: string | null } | undefined;
      const clearSelected = prevShot?.selected_take_id === takeId ? null : prevShot?.selected_take_id ?? null;
      db.prepare('UPDATE shots SET selected_take_id = ?, status = ? WHERE id = ?').run(
        clearSelected,
        prevRemaining === 0 ? 'awaiting_flow_bridge' : 'qa_review',
        previousShotId,
      );
    }

    db.prepare("UPDATE shots SET status = 'qa_review' WHERE id = ?").run(targetShotId);

    const { artifactsDir } = resolveDataPaths(overrideDataDir);
    const updatedRow = db
      .prepare('SELECT * FROM render_takes WHERE id = ?')
      .get(takeId) as Record<string, unknown>;
    const mapped = mapTakeRow(updatedRow, artifactsDir);

    sseHub?.publishBridge({
      type: 'take_reassigned',
      shotId: targetShotId,
      takeId,
      payload: { previousShotId, targetShotId, targetShotCode: String(targetShot.shot_code) },
      timestamp: new Date().toISOString(),
    });

    return {
      status: 200 as const,
      json: {
        reassigned: true,
        takeId,
        previousShotId,
        targetShotId,
        targetShotCode: String(targetShot.shot_code),
        take: mapped,
      },
    };
  };

  const handleApproveTake = (takeId: string) => {
    const take = db.prepare('SELECT id, shot_id FROM render_takes WHERE id = ?').get(takeId) as
      | { id: string; shot_id: string }
      | undefined;
    if (!take) {
      return { status: 404 as const, json: { error: `Take "${takeId}" not found.` } };
    }
    const now = new Date().toISOString();
    db.prepare("UPDATE render_takes SET status = 'approved' WHERE id = ?").run(takeId);
    db.prepare("UPDATE shots SET selected_take_id = ?, status = 'approved' WHERE id = ?").run(
      takeId,
      take.shot_id,
    );
    sseHub?.publishBridge({
      type: 'take_approved',
      shotId: take.shot_id,
      takeId,
      timestamp: now,
    });
    sseHub?.publishBridge({
      type: 'take_updated',
      shotId: take.shot_id,
      takeId,
      payload: { action: 'approved', selectedTakeId: takeId },
      timestamp: now,
    });
    sseHub?.publishBridge({
      type: 'queue_updated',
      shotId: take.shot_id,
      takeId,
      payload: { source: 'take_approved' },
      timestamp: now,
    });
    return { status: 200 as const, json: { approved: true, ok: true, takeId, shotId: take.shot_id } };
  };

  const handleSelectTake = (takeId: string) => {
    const take = db.prepare('SELECT * FROM render_takes WHERE id = ?').get(takeId) as
      | Record<string, unknown>
      | undefined;
    if (!take) {
      return { status: 404 as const, json: { error: `Take "${takeId}" not found.` } };
    }
    const shotId = String(take.shot_id);
    const now = new Date().toISOString();
    db.prepare("UPDATE render_takes SET status = 'approved' WHERE id = ?").run(takeId);
    db.prepare("UPDATE shots SET selected_take_id = ?, status = 'approved' WHERE id = ?").run(
      takeId,
      shotId,
    );
    const { artifactsDir } = resolveDataPaths(overrideDataDir);
    const updatedRow = db
      .prepare('SELECT * FROM render_takes WHERE id = ?')
      .get(takeId) as Record<string, unknown>;
    const mapped = mapTakeRow(updatedRow, artifactsDir);
    sseHub?.publishBridge({
      type: 'take_updated',
      shotId,
      takeId,
      payload: { action: 'selected', selectedTakeId: takeId },
      timestamp: now,
    });
    sseHub?.publishBridge({
      type: 'queue_updated',
      shotId,
      takeId,
      payload: { source: 'take_selected' },
      timestamp: now,
    });
    return {
      status: 200 as const,
      json: {
        ok: true,
        take: mapped,
        shotId,
        selectedTakeId: takeId,
      },
    };
  };

  const handleTrimTake = async (takeId: string, body: unknown) => {
    const parsed = TrimTakeRequestSchema.safeParse(body);
    if (!parsed.success) {
      return {
        status: 400 as const,
        json: { error: 'Invalid trim payload', details: parsed.error.flatten() },
      };
    }

    const take = db.prepare('SELECT * FROM render_takes WHERE id = ?').get(takeId) as
      | Record<string, unknown>
      | undefined;
    if (!take) {
      return { status: 404 as const, json: { error: `Take "${takeId}" not found.` } };
    }

    const filePath = String(take.file_path ?? '');
    if (!filePath || !fs.existsSync(filePath)) {
      return { status: 400 as const, json: { error: 'Take video file does not exist on disk.' } };
    }

    const { artifactsDir } = resolveDataPaths(overrideDataDir);
    let sourceDurationSec = Number(take.duration_sec ?? 2);
    try {
      const meta = await probeMedia(filePath);
      if (meta.durationSec > 0) sourceDurationSec = meta.durationSec;
    } catch {
      // use stored duration_sec
    }

    let trimStartSec = parsed.data.trimStartSec;
    let trimEndSec: number | null =
      parsed.data.trimEndSec !== undefined ? parsed.data.trimEndSec : null;

    if (parsed.data.autoWarpTrim) {
      if (sourceDurationSec >= 1.6) {
        trimStartSec = 0.4;
        trimEndSec = Math.round((sourceDurationSec - 0.4) * 1000) / 1000;
      } else if (sourceDurationSec > 0.6) {
        const margin = Math.round(((sourceDurationSec - 0.45) / 2) * 1000) / 1000;
        trimStartSec = Math.max(0.05, Math.min(0.35, margin));
        trimEndSec = Math.round((sourceDurationSec - trimStartSec) * 1000) / 1000;
      } else {
        trimStartSec = 0;
        trimEndSec = Math.round(sourceDurationSec * 1000) / 1000;
      }
    }

    const effectiveEnd =
      trimEndSec !== null && Number.isFinite(trimEndSec)
        ? Math.min(sourceDurationSec, trimEndSec)
        : sourceDurationSec;
    trimStartSec = Math.round(Math.max(0, trimStartSec) * 1000) / 1000;
    const roundedEnd = Math.round(effectiveEnd * 1000) / 1000;
    const effectiveDuration = Math.round((roundedEnd - trimStartSec) * 1000) / 1000;

    if (effectiveDuration < 0.4) {
      return {
        status: 400 as const,
        json: {
          error: `Effective trimmed duration (${effectiveDuration}s) must be at least 0.4s (source duration: ${sourceDurationSec}s).`,
          code: 'TRIM_TOO_SHORT',
        },
      };
    }

    const shotId = String(take.shot_id);
    const cleanDir = path.dirname(filePath);
    const stem = sanitizeSlug(path.basename(filePath, path.extname(filePath)), 'take');
    const cleanPngPath = path.join(cleanDir, `${stem}_clean_${Date.now()}_last_frame.png`);

    await extractCleanLastFrame(filePath, cleanPngPath, roundedEnd);

    db.prepare(
      'UPDATE render_takes SET trim_start_sec = ?, trim_end_sec = ?, last_frame_path = ? WHERE id = ?',
    ).run(trimStartSec, roundedEnd, cleanPngPath, takeId);

    const updatedRow = db
      .prepare('SELECT * FROM render_takes WHERE id = ?')
      .get(takeId) as Record<string, unknown>;
    const mapped = mapTakeRow(updatedRow, artifactsDir);
    const now = new Date().toISOString();

    sseHub?.publishBridge({
      type: 'take_updated',
      shotId,
      takeId,
      payload: {
        action: 'trimmed',
        trimStartSec,
        trimEndSec: roundedEnd,
        lastFrameUrl: mapped.lastFrameUrl,
      },
      timestamp: now,
    });
    sseHub?.publishBridge({
      type: 'queue_updated',
      shotId,
      takeId,
      payload: { source: 'take_trimmed' },
      timestamp: now,
    });

    return {
      status: 200 as const,
      json: {
        take: mapped,
        lastFrameUrl: mapped.lastFrameUrl,
        trimmedDurationSec: effectiveDuration,
        sourceDurationSec: Math.round(sourceDurationSec * 1000) / 1000,
      },
    };
  };

  const handleApplyRetake = (takeId: string, body: unknown) => {
    const parsed = ApplyRetakeRequestSchema.safeParse(body);
    if (!parsed.success) {
      return {
        status: 400 as const,
        json: { error: 'Invalid apply-retake payload', details: parsed.error.flatten() },
      };
    }

    const take = db.prepare('SELECT id, shot_id FROM render_takes WHERE id = ?').get(takeId) as
      | { id: string; shot_id: string }
      | undefined;
    if (!take) {
      return { status: 404 as const, json: { error: `Take "${takeId}" not found.` } };
    }

    const shot = db.prepare('SELECT * FROM shots WHERE id = ?').get(take.shot_id) as
      | Record<string, unknown>
      | undefined;
    if (!shot) {
      return { status: 404 as const, json: { error: `Shot "${take.shot_id}" not found.` } };
    }

    const now = new Date().toISOString();
    const prevDna = safeJson<ShotPromptDna>(shot.prompt_dna_json, {
      subject: '',
      action: '',
      environment: '',
      camera: 'dolly_in',
      lighting: '',
      styleToken: '',
      audioDirective: '',
      negativePrompt: '',
      compiledPrompt: '',
      compiledAt: now,
    });

    const sanitizedPrompt = sanitizeFlowPrompt(parsed.data.patchedPrompt);
    const existingNegTokens = (prevDna.negativePrompt || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const newNegTokens = (parsed.data.negativePromptAdditions ?? [])
      .map((s) => s.trim())
      .filter(Boolean);
    const mergedNeg = Array.from(new Set([...existingNegTokens, ...newNegTokens])).join(', ');

    const nextDna: ShotPromptDna = {
      ...prevDna,
      compiledPrompt: sanitizedPrompt,
      negativePrompt: mergedNeg,
      compiledAt: now,
    };

    const reason = parsed.data.reason?.trim() || 'Vision QA Retake Fix applied';

    db.prepare("UPDATE render_takes SET status = 'rejected', reroll_reason = ? WHERE id = ?").run(
      reason,
      takeId,
    );
    const clearSelected = shot.selected_take_id === takeId ? null : (shot.selected_take_id ? String(shot.selected_take_id) : null);
    db.prepare(
      "UPDATE shots SET prompt_dna_json = ?, selected_take_id = ?, status = 'awaiting_flow_bridge' WHERE id = ?",
    ).run(JSON.stringify(nextDna), clearSelected, take.shot_id);

    sseHub?.publishBridge({
      type: 'shot_retake_armed',
      shotId: take.shot_id,
      takeId,
      payload: {
        shotCode: String(shot.shot_code),
        compiledPrompt: sanitizedPrompt,
        negativePrompt: mergedNeg,
        reason,
      },
      timestamp: now,
    });
    sseHub?.publishBridge({
      type: 'queue_updated',
      shotId: take.shot_id,
      takeId,
      payload: { source: 'shot_retake_armed', episodeId: String(shot.episode_id) },
      timestamp: now,
    });

    return {
      status: 200 as const,
      json: {
        ok: true,
        shotId: take.shot_id,
        rejectedTakeId: takeId,
        compiledPrompt: sanitizedPrompt,
        negativePrompt: mergedNeg,
        shotStatus: 'awaiting_flow_bridge' as const,
        selectedTakeId: null,
      },
    };
  };

  const handleRerollTake = (takeId: string, body: unknown) => {
    const take = db.prepare('SELECT id, shot_id FROM render_takes WHERE id = ?').get(takeId) as
      | { id: string; shot_id: string }
      | undefined;
    if (!take) {
      return { status: 404 as const, json: { error: `Take "${takeId}" not found.` } };
    }
    const raw = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const reason = typeof raw.reason === 'string' && raw.reason.trim() ? raw.reason.trim() : null;
    const now = new Date().toISOString();

    db.prepare("UPDATE render_takes SET status = 'rejected', reroll_reason = COALESCE(?, reroll_reason) WHERE id = ?").run(
      reason,
      takeId,
    );
    const shotRow = db
      .prepare('SELECT selected_take_id FROM shots WHERE id = ?')
      .get(take.shot_id) as { selected_take_id: string | null } | undefined;
    const nextSelected = shotRow?.selected_take_id === takeId ? null : (shotRow?.selected_take_id ?? null);
    db.prepare("UPDATE shots SET selected_take_id = ?, status = 'awaiting_flow_bridge' WHERE id = ?").run(
      nextSelected,
      take.shot_id,
    );

    sseHub?.publishBridge({
      type: 'take_updated',
      shotId: take.shot_id,
      takeId,
      payload: { action: 'rejected', reason },
      timestamp: now,
    });
    sseHub?.publishBridge({
      type: 'queue_updated',
      shotId: take.shot_id,
      takeId,
      payload: { source: 'take_rerolled' },
      timestamp: now,
    });

    return {
      status: 200 as const,
      json: { rerollQueued: true, takeId, shotId: take.shot_id, rerollReason: reason },
    };
  };

  const handleAuditTake = async (takeId: string, body: unknown) => {
    const parsed = AuditTakeRequestSchema.safeParse(body);
    if (!parsed.success) {
      return {
        status: 400 as const,
        json: { error: 'Invalid audit request', details: parsed.error.flatten() },
      };
    }
    try {
      const rubric = await auditRenderTakeHonest(db, takeId, parsed.data, overrideDataDir);
      const takeRow = db.prepare('SELECT shot_id FROM render_takes WHERE id = ?').get(takeId) as
        | { shot_id?: string }
        | undefined;
      const now = new Date().toISOString();
      sseHub?.publishBridge({
        type: 'take_audited',
        shotId: takeRow?.shot_id,
        takeId,
        payload: {
          mode: rubric.mode,
          visionScored: rubric.visionScored,
          overallScore: rubric.overallScore,
          defectsCount: rubric.defects?.length ?? 0,
        },
        timestamp: now,
      });
      sseHub?.publishBridge({
        type: 'queue_updated',
        shotId: takeRow?.shot_id,
        takeId,
        payload: { source: 'take_audited' },
        timestamp: now,
      });
      return { status: 200 as const, json: { takeId, rubric, audit: rubric } };
    } catch (err) {
      return { status: 404 as const, json: { error: err instanceof Error ? err.message : String(err) } };
    }
  };

  // Shared safe SSE streamer with automatic dead-subscriber eviction on write errors
  const createBridgeSseStream = (c: Parameters<typeof streamSSE>[0]) =>
    streamSSE(c, async (stream) => {
      let closed = false;
      let resolveWait!: () => void;
      let hbInterval: ReturnType<typeof setInterval> | null = null;
      let unsubscribe: (() => void) | null = null;

      const cleanup = () => {
        if (closed) return;
        closed = true;
        if (hbInterval) {
          clearInterval(hbInterval);
          hbInterval = null;
        }
        unsubscribe?.();
        unsubscribe = null;
        resolveWait?.();
      };

      const initial: BridgeSseEvent = {
        type: 'queue_snapshot',
        payload: { queue: buildBridgeQueue(db, overrideDataDir) },
        timestamp: new Date().toISOString(),
      };
      try {
        await stream.writeSSE({
          event: initial.type,
          data: JSON.stringify(initial),
        });
      } catch {
        cleanup();
        return;
      }

      unsubscribe =
        sseHub?.subscribeBridge((event) => {
          if (closed) return;
          return stream
            .writeSSE({
              event: event.type,
              data: JSON.stringify(event),
            })
            .catch(() => {
              cleanup();
            });
        }) ?? null;

      hbInterval = setInterval(() => {
        if (closed) return;
        const hb: BridgeSseEvent = {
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

  // ==========================================================================
  // Localhost Web UI Bridge Routes (including GET /api/bridge/stream SSE!)
  // ==========================================================================

  app.get('/stream', (c) => {
    const secFetchSite = c.req.header('sec-fetch-site')?.trim().toLowerCase();
    if (secFetchSite === 'cross-site') {
      return c.json({ error: 'Cross-site EventSource rejected on /api/bridge/stream.', code: 'CROSS_SITE_BLOCKED' }, 403);
    }
    return createBridgeSseStream(c);
  });

  app.get('/queue', (c) => {
    return c.json({ queue: buildBridgeQueue(db, overrideDataDir) });
  });

  app.get('/inbox', (c) => {
    return c.json(scanWatchFolder(overrideDataDir));
  });

  // Localhost UI live extension status readout (NEVER returns raw pairing token!)
  app.get('/extension/status', (c) => {
    const secrets = loadSecrets(overrideDataDir);
    const live = getExtensionLiveState(overrideDataDir);
    const connected = isExtensionConnected(overrideDataDir);
    const pendingQueueCount = (
      db.prepare("SELECT COUNT(*) AS c FROM node_executions WHERE status = 'paused_human'").get() as {
        c: number;
      }
    ).c;

    const status: ExtensionStatusResponse = {
      connected,
      stale: live.lastSeenAt !== null && !connected,
      pairedExtensionId: secrets.pairedExtensionId,
      extensionPairingTokenMasked: maskSecret(secrets.extensionPairingToken),
      extensionVersion: live.extensionVersion,
      activeTabUrl: live.activeTabUrl,
      lastSeenAt: live.lastSeenAt,
      armedState: live.armedState,
      allowedDownloadsDir: secrets.allowedDownloadsDir,
      pendingQueueCount,
    };
    return c.json(status);
  });

  // ==========================================================================
  // Extension-Authenticated Side-Panel Routes (/api/bridge/extension/*)
  // Protected by strict chrome-extension:// CORS + X-FlowForge-Ext-Token + Pinning
  // ==========================================================================

  app.get('/extension/stream', (c) => {
    const auth = verifyExtensionRequest(c, overrideDataDir);
    if (!auth.ok) {
      return c.json({ error: auth.error, code: auth.code }, auth.status);
    }
    return createBridgeSseStream(c);
  });

  app.post('/extension/heartbeat', async (c) => {
    const auth = verifyExtensionRequest(c, overrideDataDir);
    if (!auth.ok) {
      return c.json({ error: auth.error, code: auth.code }, auth.status);
    }

    const body = await c.req.json().catch(() => ({}));
    const parsed = ExtensionHeartbeatRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid heartbeat payload', details: parsed.error.flatten() }, 400);
    }

    const extId = extractChromeExtensionId(c.req.header('origin')) ?? auth.extensionId;
    recordExtensionHeartbeat(
      {
        extensionVersion: parsed.data.extensionVersion,
        activeTabUrl: parsed.data.activeTabUrl ?? null,
        armedState: parsed.data.armedState ?? null,
        extensionId: extId,
      },
      overrideDataDir,
    );

    const secrets = loadSecrets(overrideDataDir);
    const pendingQueueCount = (
      db.prepare("SELECT COUNT(*) AS c FROM node_executions WHERE status = 'paused_human'").get() as {
        c: number;
      }
    ).c;

    return c.json({
      ok: true,
      pairedExtensionId: secrets.pairedExtensionId,
      serverTime: new Date().toISOString(),
      pendingQueueCount,
    });
  });

  app.get('/extension/queue', (c) => {
    const auth = verifyExtensionRequest(c, overrideDataDir);
    if (!auth.ok) {
      return c.json({ error: auth.error, code: auth.code }, auth.status);
    }
    return c.json({ queue: buildBridgeQueue(db, overrideDataDir) });
  });

  app.post('/extension/auto-ingest', async (c) => {
    const auth = verifyExtensionRequest(c, overrideDataDir);
    if (!auth.ok) {
      return c.json({ error: auth.error, code: auth.code }, auth.status);
    }

    const body = await c.req.json().catch(() => ({}));
    const parsed = ExtensionAutoIngestRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid auto-ingest payload', details: parsed.error.flatten() }, 400);
    }

    let validated;
    try {
      validated = validateIngestFilePath(parsed.data.filePath, overrideDataDir);
    } catch (err) {
      if (err instanceof ExtensionSecurityError) {
        return c.json(
          { error: err.message, code: err.code, detailCode: err.detailCode },
          err.status,
        );
      }
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }

    const run = db
      .prepare('SELECT id, episode_id FROM workflow_runs WHERE id = ?')
      .get(parsed.data.runId) as { id: string; episode_id: string | null } | undefined;
    if (!run) {
      return c.json({ error: `Run "${parsed.data.runId}" not found.` }, 404);
    }

    let targetShotId = parsed.data.shotId?.trim() || '';
    if (!targetShotId && run.episode_id) {
      const candidate =
        (db
          .prepare(
            "SELECT id FROM shots WHERE episode_id = ? AND status != 'approved' ORDER BY shot_index ASC LIMIT 1",
          )
          .get(run.episode_id) as { id?: string } | undefined) ??
        (db
          .prepare('SELECT id FROM shots WHERE episode_id = ? ORDER BY shot_index ASC LIMIT 1')
          .get(run.episode_id) as { id?: string } | undefined);
      targetShotId = candidate?.id ?? '';
    }

    if (!targetShotId) {
      return c.json({ error: 'No shot attached to this run.' }, 400);
    }

    try {
      const result = await ingestVideoForShot(
        targetShotId,
        validated.realPath,
        path.basename(validated.realPath),
      );
      return c.json(result, 201);
    } catch (err) {
      if (err instanceof ExtensionSecurityError) {
        return c.json({ error: err.message, code: err.code }, err.status);
      }
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post('/extension/takes/:takeId/undo-ingest', (c) => {
    const auth = verifyExtensionRequest(c, overrideDataDir);
    if (!auth.ok) {
      return c.json({ error: auth.error, code: auth.code }, auth.status);
    }
    const res = handleUndoIngest(c.req.param('takeId'));
    return c.json(res.json, res.status);
  });

  app.post('/extension/takes/:takeId/reassign', async (c) => {
    const auth = verifyExtensionRequest(c, overrideDataDir);
    if (!auth.ok) {
      return c.json({ error: auth.error, code: auth.code }, auth.status);
    }
    const body = await c.req.json().catch(() => ({}));
    const parsed = ReassignTakeRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid reassign payload', details: parsed.error.flatten() }, 400);
    }
    const res = handleReassignTake(c.req.param('takeId'), parsed.data.targetShotId);
    return c.json(res.json, res.status);
  });

  app.post('/extension/takes/:takeId/approve', (c) => {
    const auth = verifyExtensionRequest(c, overrideDataDir);
    if (!auth.ok) {
      return c.json({ error: auth.error, code: auth.code }, auth.status);
    }
    const res = handleApproveTake(c.req.param('takeId'));
    return c.json(res.json, res.status);
  });

  // Mirror Tier-1 take actions under `/api/bridge/extension/takes/:takeId/*` for strict chrome-extension:// CORS!
  app.post('/extension/takes/:takeId/select', (c) => {
    const auth = verifyExtensionRequest(c, overrideDataDir);
    if (!auth.ok) {
      return c.json({ error: auth.error, code: auth.code }, auth.status);
    }
    const res = handleSelectTake(c.req.param('takeId'));
    return c.json(res.json, res.status);
  });

  app.patch('/extension/takes/:takeId/trim', async (c) => {
    const auth = verifyExtensionRequest(c, overrideDataDir);
    if (!auth.ok) {
      return c.json({ error: auth.error, code: auth.code }, auth.status);
    }
    const body = await c.req.json().catch(() => ({}));
    const res = await handleTrimTake(c.req.param('takeId'), body);
    return c.json(res.json, res.status);
  });

  app.post('/extension/takes/:takeId/apply-retake', async (c) => {
    const auth = verifyExtensionRequest(c, overrideDataDir);
    if (!auth.ok) {
      return c.json({ error: auth.error, code: auth.code }, auth.status);
    }
    const body = await c.req.json().catch(() => ({}));
    const res = handleApplyRetake(c.req.param('takeId'), body);
    return c.json(res.json, res.status);
  });

  app.post('/extension/takes/:takeId/reroll', async (c) => {
    const auth = verifyExtensionRequest(c, overrideDataDir);
    if (!auth.ok) {
      return c.json({ error: auth.error, code: auth.code }, auth.status);
    }
    const body = await c.req.json().catch(() => ({}));
    const res = handleRerollTake(c.req.param('takeId'), body);
    return c.json(res.json, res.status);
  });

  app.post('/extension/takes/:takeId/audit', async (c) => {
    const auth = verifyExtensionRequest(c, overrideDataDir);
    if (!auth.ok) {
      return c.json({ error: auth.error, code: auth.code }, auth.status);
    }
    const body = await c.req.json().catch(() => ({}));
    const res = await handleAuditTake(c.req.param('takeId'), body);
    return c.json(res.json, res.status);
  });

  app.post('/extension/runs/:runId/resume', async (c) => {
    const auth = verifyExtensionRequest(c, overrideDataDir);
    if (!auth.ok) {
      return c.json({ error: auth.error, code: auth.code }, auth.status);
    }
    if (!runner) {
      return c.json({ error: 'WorkflowRunner not attached to bridge router.' }, 500);
    }

    const runId = c.req.param('runId');
    const rawBody = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;

    // Allow omitting nodeId from Side Panel -> resolve paused flow_bridge_handoff automatically
    let resolvedNodeId = typeof rawBody.nodeId === 'string' ? rawBody.nodeId.trim() : '';
    if (!resolvedNodeId) {
      const paused = db
        .prepare(
          `SELECT node_id FROM node_executions
           WHERE run_id = ? AND status = 'paused_human'
           ORDER BY CASE WHEN node_type = 'flow_bridge_handoff' THEN 0 ELSE 1 END, rowid ASC
           LIMIT 1`,
        )
        .get(runId) as { node_id?: string } | undefined;
      resolvedNodeId = paused?.node_id ?? '';
    }

    const parsed = ResumeRunRequestSchema.safeParse({
      ...rawBody,
      nodeId: resolvedNodeId,
      reviewer: typeof rawBody.reviewer === 'string' && rawBody.reviewer.trim()
        ? rawBody.reviewer
        : 'Chrome Side-Panel Companion',
    });
    if (!parsed.success) {
      return c.json({ error: 'Invalid resume payload', details: parsed.error.flatten() }, 400);
    }

    try {
      const run = await runner.resumeRunNode(runId, parsed.data);
      const workflow = runner.loadWorkflow(run.workflowId);
      const nodeExecutions = runner.loadNodeExecutions(runId);
      const n8nCallbacks = await dispatchN8nCallbacksForRun(db, runId, overrideDataDir, {
        resumedBy: parsed.data.reviewer,
        resumedNodeId: parsed.data.nodeId,
      });

      sseHub?.publishBridge({
        type: 'run_resumed',
        runId,
        payload: { status: run.status, nodeId: parsed.data.nodeId },
        timestamp: new Date().toISOString(),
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

  // ==========================================================================
  // n8n Wait-Webhook Enqueue Endpoint (Loopback / Localhost UI / Ext Token Only)
  // ==========================================================================

  app.post('/n8n/enqueue', async (c) => {
    const originGuard = assertN8nEnqueueAllowed(c, overrideDataDir);
    if (!originGuard.ok) {
      return c.json({ error: originGuard.error, code: originGuard.code }, originGuard.status);
    }

    const body = await c.req.json().catch(() => ({}));
    const parsed = N8nEnqueueRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid n8n enqueue payload', details: parsed.error.flatten() }, 400);
    }

    let safeResumeUrl: string;
    try {
      safeResumeUrl = validateN8nResumeUrl(parsed.data.n8nResumeUrl, overrideDataDir);
    } catch (err) {
      if (err instanceof ExtensionSecurityError) {
        return c.json({ error: err.message, code: err.code }, err.status);
      }
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 403);
    }

    const req = parsed.data;
    const now = new Date().toISOString();
    let targetRunId = req.runId?.trim() || '';
    let targetNodeId = req.nodeId?.trim() || '';

    if (targetRunId) {
      const existingRun = db
        .prepare('SELECT id FROM workflow_runs WHERE id = ?')
        .get(targetRunId) as { id?: string } | undefined;
      if (!existingRun?.id) {
        return c.json({ error: `Run "${targetRunId}" not found.` }, 404);
      }
      if (!targetNodeId) {
        const pausedNode = db
          .prepare("SELECT node_id FROM node_executions WHERE run_id = ? AND status = 'paused_human' LIMIT 1")
          .get(targetRunId) as { node_id?: string } | undefined;
        targetNodeId = pausedNode?.node_id ?? 'flow_bridge_handoff';
      }
    } else {
      // Cold n8n execution: bind to matching workflow and create a paused run ready in /bridge + Side Panel
      const wfRow =
        (req.workflowId
          ? (db.prepare('SELECT id, case_id, episode_id, graph_json FROM workflows WHERE id = ?').get(req.workflowId) as
              | Record<string, unknown>
              | undefined)
          : undefined) ??
        (req.caseId
          ? (db
              .prepare('SELECT id, case_id, episode_id, graph_json FROM workflows WHERE case_id = ? ORDER BY updated_at DESC LIMIT 1')
              .get(req.caseId) as Record<string, unknown> | undefined)
          : undefined) ??
        (db
          .prepare('SELECT id, case_id, episode_id, graph_json FROM workflows ORDER BY updated_at DESC LIMIT 1')
          .get() as Record<string, unknown> | undefined);

      if (!wfRow) {
        return c.json({ error: 'No workflow available to attach n8n Wait-Webhook callback.' }, 400);
      }

      const graph = safeJson<WorkflowGraph>(wfRow.graph_json, { nodes: [], edges: [] });
      const bridgeNode =
        (targetNodeId ? graph.nodes.find((n) => n.id === targetNodeId) : undefined) ??
        graph.nodes.find((n) => n.type === 'flow_bridge_handoff') ??
        graph.nodes[0];

      targetRunId = `run_n8n_${crypto.randomUUID().slice(0, 10)}`;
      targetNodeId = bridgeNode?.id || targetNodeId || 'flow_bridge_handoff';
      const episodeId = req.episodeId ?? (wfRow.episode_id ? String(wfRow.episode_id) : null);

      db.prepare(
        `INSERT INTO workflow_runs (
          id, workflow_id, batch_run_id, episode_id, case_id, execution_mode,
          status, total_estimated_cost_usd, total_flow_credits,
          started_at, finished_at, error_message, created_at, updated_at
        ) VALUES (?, ?, NULL, ?, ?, 'hybrid_flow_bridge', 'paused_human', 0, 0, ?, NULL, NULL, ?, ?)`,
      ).run(targetRunId, String(wfRow.id), episodeId, String(wfRow.case_id), now, now, now);

      const insertNode = db.prepare(
        `INSERT INTO node_executions (
          id, run_id, node_id, node_type, status, attempt, max_retries,
          branch_taken, input_json, output_json, artifacts_json, logs_json,
          started_at, finished_at, error_message
        ) VALUES (?, ?, ?, ?, ?, ?, 2, NULL, NULL, ?, '[]', ?, ?, NULL, NULL)`,
      );

      for (const n of graph.nodes) {
        const isTarget = n.id === targetNodeId;
        insertNode.run(
          `nexec_${crypto.randomUUID().slice(0, 12)}`,
          targetRunId,
          n.id,
          n.type,
          isTarget ? 'paused_human' : 'pending',
          isTarget ? 1 : 0,
          isTarget ? JSON.stringify({ n8nExecutionId: req.n8nExecutionId, flowMode: req.flowMode ?? 'flow_ingredients' }) : null,
          JSON.stringify(isTarget ? [`[n8n Wait-Webhook] Enqueued execution ${req.n8nExecutionId}`] : []),
          isTarget ? now : null,
        );
      }
    }

    const callbackId = `n8ncb_${crypto.randomUUID().slice(0, 10)}`;
    db.prepare(
      `INSERT INTO n8n_bridge_callbacks (
        id, run_id, node_id, n8n_execution_id, resume_url, status, payload_json, created_at, resumed_at
      ) VALUES (?, ?, ?, ?, ?, 'waiting', ?, ?, NULL)`,
    ).run(
      callbackId,
      targetRunId,
      targetNodeId,
      req.n8nExecutionId,
      safeResumeUrl,
      JSON.stringify({
        flowMode: req.flowMode ?? null,
        shotsCount: req.shots?.length ?? 0,
        metadata: req.metadata ?? {},
      }),
      now,
    );

    sseHub?.publishBridge({
      type: 'queue_updated',
      runId: targetRunId,
      payload: { callbackId, n8nExecutionId: req.n8nExecutionId },
      timestamp: now,
    });

    return c.json(
      {
        ok: true,
        callbackId,
        runId: targetRunId,
        nodeId: targetNodeId,
        n8nExecutionId: req.n8nExecutionId,
        status: 'waiting',
        bridgeUrl: `http://127.0.0.1:3001/bridge?runId=${encodeURIComponent(targetRunId)}`,
        createdAt: now,
      },
      201,
    );
  });

  // ==========================================================================
  // Google Flow Importers (Takeout ZIP / Multi-Clip Upload / Allowlisted Folder)
  // ==========================================================================

  app.post('/import/takeout-zip', async (c) => {
    const contentType = c.req.header('content-type') ?? '';
    if (!contentType.includes('multipart/form-data')) {
      return c.json({ error: 'Expected multipart/form-data with "file" (.zip).' }, 400);
    }

    const contentLength = Number(c.req.header('content-length') ?? 0);
    if (Number.isFinite(contentLength) && contentLength > MAX_TAKEOUT_ZIP_BYTES + 2 * 1024 * 1024) {
      return c.json(
        {
          error: `Takeout ZIP request exceeds 250 MB upload cap.`,
          code: 'ZIP_TOO_LARGE',
        },
        413,
      );
    }

    const formData = await c.req.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) {
      return c.json({ error: 'Expected multipart form field "file" containing a .zip archive.' }, 400);
    }
    if (file.size > MAX_TAKEOUT_ZIP_BYTES) {
      return c.json(
        {
          error: `Takeout ZIP exceeds 250 MB upload cap (${Math.round(file.size / (1024 * 1024))} MB).`,
          code: 'ZIP_TOO_LARGE',
        },
        413,
      );
    }

    const seriesId = formData.get('seriesId') ? String(formData.get('seriesId')) : undefined;
    const episodeId = formData.get('episodeId') ? String(formData.get('episodeId')) : undefined;
    const createNewEpisodeTitle = formData.get('createNewEpisodeTitle')
      ? String(formData.get('createNewEpisodeTitle'))
      : undefined;

    try {
      const zipBuffer = Buffer.from(await file.arrayBuffer());
      const result = await importFlowTakeoutZip(db, {
        zipBuffer,
        filename: file.name || 'takeout.zip',
        seriesId,
        episodeId,
        createNewEpisodeTitle,
        overrideDataDir,
      });
      return c.json(result, 201);
    } catch (err) {
      if (err instanceof ExtensionSecurityError) {
        return c.json({ error: err.message, code: err.code }, err.status);
      }
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post('/import/upload-clips', async (c) => {
    const contentType = c.req.header('content-type') ?? '';
    if (!contentType.includes('multipart/form-data')) {
      return c.json({ error: 'Expected multipart/form-data with "files" or "file".' }, 400);
    }

    const contentLength = Number(c.req.header('content-length') ?? 0);
    if (Number.isFinite(contentLength) && contentLength > MAX_INGEST_FILE_BYTES + 4 * 1024 * 1024) {
      return c.json(
        {
          error: `Upload exceeds maximum 500 MB batch cap.`,
          code: 'FILE_SIZE_INVALID',
        },
        413,
      );
    }

    const formData = await c.req.formData();
    const rawEntries = [...formData.getAll('files'), ...formData.getAll('file')];
    const uploaded: Array<{ name: string; buffer: Buffer }> = [];
    let totalSize = 0;
    for (const item of rawEntries) {
      if (item instanceof File) {
        totalSize += item.size;
        if (item.size > MAX_INGEST_FILE_BYTES || totalSize > MAX_INGEST_FILE_BYTES) {
          return c.json(
            {
              error: `Uploaded file "${item.name}" exceeds maximum 500 MB cap.`,
              code: 'FILE_SIZE_INVALID',
            },
            413,
          );
        }
        uploaded.push({
          name: item.name || `clip_${uploaded.length + 1}.mp4`,
          buffer: Buffer.from(await item.arrayBuffer()),
        });
      }
    }

    if (uploaded.length === 0) {
      return c.json({ error: 'Expected at least one File in multipart field "files" or "file".' }, 400);
    }

    const seriesId = formData.get('seriesId') ? String(formData.get('seriesId')) : undefined;
    const episodeId = formData.get('episodeId') ? String(formData.get('episodeId')) : undefined;
    const createNewEpisodeTitle = formData.get('createNewEpisodeTitle')
      ? String(formData.get('createNewEpisodeTitle'))
      : undefined;

    try {
      const result = await importUploadedClips(db, {
        files: uploaded,
        seriesId,
        episodeId,
        createNewEpisodeTitle,
        overrideDataDir,
      });
      return c.json(result, 201);
    } catch (err) {
      if (err instanceof ExtensionSecurityError) {
        return c.json({ error: err.message, code: err.code }, err.status);
      }
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post('/import/folder', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = FlowFolderImportRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid folder import payload', details: parsed.error.flatten() }, 400);
    }

    try {
      const result = await importLocalFolder(db, {
        ...parsed.data,
        overrideDataDir,
      });
      return c.json(result, 201);
    } catch (err) {
      if (err instanceof ExtensionSecurityError) {
        return c.json(
          { error: err.message, code: err.code, detailCode: err.detailCode },
          err.status,
        );
      }
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  // ==========================================================================
  // Existing FlowProductionPack.zip, Sample Takes, Upload Takes, Audit & Takes
  // ==========================================================================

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

    const detectedResolution = deriveResolutionTier(
      generated.metrics.width,
      generated.metrics.height,
    );
    const flowCreditsUsed = PRICING_2026.flowCreditsConsumption.veoLite720pPerClip;

    const takeId = `take_${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO render_takes (
        id, shot_id, take_number, engine_track, model_id, resolution, duration_sec,
        file_path, last_frame_path, status, visible_watermark_risk,
        estimated_cost_usd, flow_credits_used, audit_report_json, created_at
      ) VALUES (?, ?, ?, 'flow_ui_bridge', 'google-flow-ui-manual', ?, ?, ?, ?, 'generated', 1, 0, ?, NULL, ?)`,
    ).run(
      takeId,
      shotId,
      nextTakeNum,
      detectedResolution,
      generated.metrics.durationSec,
      generated.videoPath,
      generated.lastFramePath,
      flowCreditsUsed,
      now,
    );

    db.prepare("UPDATE shots SET status = 'qa_review' WHERE id = ?").run(shotId);
    syncActiveRunFlowCredits(String(shot.episode_id), flowCreditsUsed);

    const takeRow = db
      .prepare('SELECT * FROM render_takes WHERE id = ?')
      .get(takeId) as Record<string, unknown>;
    const mapped = mapTakeRow(takeRow, artifactsDir);

    sseHub?.publishBridge({
      type: 'take_ingested',
      shotId,
      takeId,
      payload: {
        source: 'sample_take',
        shotCode: String(shot.shot_code),
        episodeId: String(shot.episode_id),
        videoUrl: mapped.videoUrl,
        lastFrameUrl: mapped.lastFrameUrl,
      },
      timestamp: now,
    });
    sseHub?.publishBridge({
      type: 'queue_updated',
      shotId,
      takeId,
      payload: { source: 'sample_take', episodeId: String(shot.episode_id) },
      timestamp: now,
    });

    return {
      take: mapped,
      videoUrl: mapped.videoUrl,
      lastFrameUrl: mapped.lastFrameUrl,
      metrics: generated.metrics,
    };
  };

  // ---- Edit & Delete Shot directly from Bridge QA (emits live SSE queue_updated!) ----
  app.patch('/shots/:shotId', async (c) => {
    const shotId = c.req.param('shotId');
    const existing = db.prepare('SELECT * FROM shots WHERE id = ?').get(shotId) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      return c.json({ error: `Shot "${shotId}" not found.` }, 404);
    }

    const body = await c.req.json().catch(() => ({}));
    const parsed = UpdateShotRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid shot update payload', details: parsed.error.flatten() }, 400);
    }

    const req = parsed.data;
    const now = new Date().toISOString();
    const prevDna = safeJson<ShotPromptDna>(existing.prompt_dna_json, {
      subject: '',
      action: '',
      environment: '',
      camera: 'dolly_in',
      lighting: '',
      styleToken: '',
      audioDirective: '',
      negativePrompt: '',
      compiledPrompt: '',
      compiledAt: now,
    });

    const nextCamera = (req.cameraMovement ?? String(existing.camera_movement)) as CameraMovement;
    const nextAspect = (req.aspectRatio ?? String(existing.aspect_ratio)) as AspectRatio;
    const nextAudioMode = (req.audioMode ?? String(existing.audio_mode)) as AudioMode;
    const nextProductLocked =
      req.productPlateLocked !== undefined
        ? req.productPlateLocked
        : Boolean(existing.product_plate_locked ?? 0);
    const nextCenterSafe =
      req.centerSafeFraming !== undefined
        ? req.centerSafeFraming
        : Boolean(existing.center_safe_framing ?? 1);

    const nextSubject =
      req.subject !== undefined ? sanitizeFlowPrompt(req.subject).replace(/\.$/, '') : prevDna.subject;
    const nextAction =
      req.action !== undefined ? sanitizeFlowPrompt(req.action).replace(/\.$/, '') : prevDna.action;
    const nextEnvironment =
      req.environment !== undefined
        ? sanitizeFlowPrompt(req.environment).replace(/\.$/, '')
        : prevDna.environment;
    const nextLighting =
      req.lighting !== undefined ? sanitizeFlowPrompt(req.lighting).replace(/\.$/, '') : prevDna.lighting;
    const nextStyleToken =
      req.styleToken !== undefined ? sanitizeFlowPrompt(req.styleToken) : prevDna.styleToken;
    const nextAudioDirective =
      req.audioDirective !== undefined
        ? sanitizeFlowPrompt(req.audioDirective)
        : req.audioMode !== undefined
          ? audioModeToCleanDirection(nextAudioMode)
          : prevDna.audioDirective;
    const nextNegative = req.negativePrompt ?? prevDna.negativePrompt;

    const structuralPromptChanged =
      req.subject !== undefined ||
      req.action !== undefined ||
      req.environment !== undefined ||
      req.lighting !== undefined ||
      req.styleToken !== undefined;

    const nextCompiledPrompt =
      req.compiledPrompt !== undefined
        ? sanitizeFlowPrompt(req.compiledPrompt)
        : structuralPromptChanged
          ? compileCleanFlowPrompt({
              aspectRatio: nextAspect,
              cameraMovement: nextCamera,
              subject: nextSubject,
              action: nextAction,
              environment: nextEnvironment,
              lighting: nextLighting,
              styleToken: nextStyleToken,
              audioMode: nextAudioMode,
              audioDirective: nextAudioDirective,
              productPlateLocked: nextProductLocked,
              centerSafeFraming: nextCenterSafe,
            })
          : sanitizeFlowPrompt(prevDna.compiledPrompt);

    const nextDna: ShotPromptDna = {
      subject: nextSubject,
      action: nextAction,
      environment: nextEnvironment,
      camera: nextCamera,
      lighting: nextLighting,
      styleToken: nextStyleToken,
      audioDirective: nextAudioDirective,
      negativePrompt: nextNegative,
      compiledPrompt: nextCompiledPrompt,
      compiledAt: now,
    };

    const { artifactsDir } = resolveDataPaths(overrideDataDir);
    const nextStartFramePath =
      req.startFramePath !== undefined
        ? req.startFramePath && toArtifactUrlIfWithin(artifactsDir, req.startFramePath)
          ? req.startFramePath
          : null
        : existing.start_frame_path
          ? String(existing.start_frame_path)
          : null;
    const nextEndFramePath =
      req.endFramePath !== undefined
        ? req.endFramePath && toArtifactUrlIfWithin(artifactsDir, req.endFramePath)
          ? req.endFramePath
          : null
        : existing.end_frame_path
          ? String(existing.end_frame_path)
          : null;

    db.prepare(
      `UPDATE shots
       SET shot_code = COALESCE(?, shot_code),
           shot_index = COALESCE(?, shot_index),
           operation_mode = COALESCE(?, operation_mode),
           model_id = COALESCE(?, model_id),
           aspect_ratio = ?,
           resolution = COALESCE(?, resolution),
           duration_sec = COALESCE(?, duration_sec),
           audio_mode = ?,
           camera_movement = ?,
           reference_asset_ids_json = COALESCE(?, reference_asset_ids_json),
           start_frame_path = ?,
           end_frame_path = ?,
           narration_vi = COALESCE(?, narration_vi),
           subtitle_text = COALESCE(?, subtitle_text),
           transition_type = COALESCE(?, transition_type),
           branch_role = COALESCE(?, branch_role),
           center_safe_framing = ?,
           product_plate_locked = ?,
           prompt_dna_json = ?,
           status = COALESCE(?, status)
       WHERE id = ?`,
    ).run(
      req.shotCode !== undefined ? req.shotCode.trim() : null,
      req.shotIndex ?? null,
      req.operationMode ?? null,
      req.modelId ?? null,
      nextAspect,
      req.resolution ?? null,
      req.durationSec ?? null,
      nextAudioMode,
      nextCamera,
      req.referenceAssetIds !== undefined ? JSON.stringify(req.referenceAssetIds) : null,
      nextStartFramePath,
      nextEndFramePath,
      req.narrationVi !== undefined ? req.narrationVi : null,
      req.subtitleText !== undefined ? req.subtitleText : null,
      req.transitionType ?? null,
      req.branchRole ?? null,
      nextCenterSafe ? 1 : 0,
      nextProductLocked ? 1 : 0,
      JSON.stringify(nextDna),
      req.status ?? null,
      shotId,
    );

    const updatedRow = db.prepare('SELECT * FROM shots WHERE id = ?').get(shotId) as Record<string, unknown>;
    sseHub?.publishBridge({
      type: 'queue_updated',
      shotId,
      payload: { source: 'shot_updated', episodeId: String(existing.episode_id) },
      timestamp: now,
    });
    return c.json({ shot: mapShotWithTakes(db, updatedRow, artifactsDir, null) });
  });

  app.delete('/shots/:shotId', (c) => {
    const shotId = c.req.param('shotId');
    const existing = db.prepare('SELECT id, episode_id FROM shots WHERE id = ?').get(shotId) as
      | { id: string; episode_id: string }
      | undefined;
    if (!existing) {
      return c.json({ error: `Shot "${shotId}" not found.` }, 404);
    }
    db.prepare('DELETE FROM shots WHERE id = ?').run(shotId);
    sseHub?.publishBridge({
      type: 'queue_updated',
      shotId,
      payload: { source: 'shot_deleted', episodeId: existing.episode_id },
      timestamp: new Date().toISOString(),
    });
    return c.json({ deleted: true, id: shotId, episodeId: existing.episode_id });
  });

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
      const contentLength = Number(c.req.header('content-length') ?? 0);
      if (Number.isFinite(contentLength) && contentLength > MAX_INGEST_FILE_BYTES + 2 * 1024 * 1024) {
        return c.json({ error: 'Uploaded take exceeds 500 MB limit.', code: 'FILE_SIZE_INVALID' }, 413);
      }
      const formData = await c.req.formData();
      const file = formData.get('file');
      shotId = String(formData.get('shotId') ?? '');
      if (!(file instanceof File)) {
        return c.json({ error: 'Expected multipart form field "file".' }, 400);
      }
      if (file.size > MAX_INGEST_FILE_BYTES) {
        return c.json({ error: 'Uploaded take exceeds 500 MB limit.', code: 'FILE_SIZE_INVALID' }, 413);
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
      safeInboxPath = assertRealPathWithinBase(dataDir, safeInboxPath);
    } catch {
      return c.json({ error: 'Forbidden symlink/junction escape outside dataDir.' }, 403);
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
      const contentLength = Number(c.req.header('content-length') ?? 0);
      if (Number.isFinite(contentLength) && contentLength > MAX_INGEST_FILE_BYTES + 2 * 1024 * 1024) {
        return c.json({ error: 'Uploaded take exceeds 500 MB limit.', code: 'FILE_SIZE_INVALID' }, 413);
      }
      const formData = await c.req.formData();
      const file = formData.get('file');
      if (!(file instanceof File)) {
        return c.json({ error: 'Expected multipart field "file".' }, 400);
      }
      if (file.size > MAX_INGEST_FILE_BYTES) {
        return c.json({ error: 'Uploaded take exceeds 500 MB limit.', code: 'FILE_SIZE_INVALID' }, 413);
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
      safeFilePath = assertRealPathWithinBase(dataDir, safeFilePath);
    } catch {
      return c.json({ error: 'Forbidden symlink/junction escape outside dataDir.' }, 403);
    }
    try {
      const res = await ingestVideoForShot(shotId, safeFilePath, path.basename(safeFilePath));
      return c.json(res, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post('/takes/:takeId/audit', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const res = await handleAuditTake(c.req.param('takeId'), body);
    return c.json(res.json, res.status);
  });

  app.post('/takes/:takeId/approve', (c) => {
    const res = handleApproveTake(c.req.param('takeId'));
    return c.json(res.json, res.status);
  });

  app.post('/takes/:takeId/select', (c) => {
    const res = handleSelectTake(c.req.param('takeId'));
    return c.json(res.json, res.status);
  });

  app.patch('/takes/:takeId/trim', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const res = await handleTrimTake(c.req.param('takeId'), body);
    return c.json(res.json, res.status);
  });

  app.post('/takes/:takeId/apply-retake', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const res = handleApplyRetake(c.req.param('takeId'), body);
    return c.json(res.json, res.status);
  });

  app.post('/takes/:takeId/undo-ingest', (c) => {
    const res = handleUndoIngest(c.req.param('takeId'));
    return c.json(res.json, res.status);
  });

  app.post('/takes/:takeId/reassign', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = ReassignTakeRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid reassign payload', details: parsed.error.flatten() }, 400);
    }
    const res = handleReassignTake(c.req.param('takeId'), parsed.data.targetShotId);
    return c.json(res.json, res.status);
  });

  app.post('/takes/:takeId/reroll', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const res = handleRerollTake(c.req.param('takeId'), body);
    return c.json(res.json, res.status);
  });

  // ============================================================================
  // Antigravity Neon XHigh Fallback Bridge ($0 Google Flow Credit Mode)
  // ============================================================================

  app.get('/episodes/:episodeId/antigravity-pack', (c) => {
    const rawMode = c.req.query('mode');
    const modeParsed = AntigravityProductionModeSchema.safeParse(rawMode);
    const mode = modeParsed.success ? modeParsed.data : 'hybrid_anime_motion';
    const targetModel = c.req.query('model') || c.req.query('modelLabel') || 'Gemini 4 Neon (XHigh)';
    const host = c.req.header('host') || '127.0.0.1:3001';
    const serverOrigin = `http://${host}`;
    try {
      const pack = buildAntigravityPromptPack(db, c.req.param('episodeId'), {
        mode,
        targetModel,
        serverOrigin,
        overrideDataDir,
      });
      return c.json(pack, 200);
    } catch (err) {
      if (err instanceof AntigravityFallbackError) {
        return c.json({ error: err.message, code: err.code }, err.status);
      }
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post('/episodes/:episodeId/antigravity-ingest', async (c) => {
    const rawBody = await c.req.json().catch(() => ({}));
    const parsed = AntigravityIngestRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Invalid Antigravity ingest payload', details: parsed.error.flatten() }, 400);
    }
    try {
      const result = await ingestAntigravityClipsForEpisode(
        db,
        c.req.param('episodeId'),
        parsed.data,
        sseHub,
        overrideDataDir,
      );
      return c.json(result, 201);
    } catch (err) {
      if (err instanceof AntigravityFallbackError) {
        return c.json({ error: err.message, code: err.code }, err.status);
      }
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post('/episodes/:episodeId/antigravity-animate-scenes', async (c) => {
    const rawBody = await c.req.json().catch(() => ({}));
    const parsed = AntigravityAnimateScenesRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        { error: 'Invalid Antigravity animate-scenes payload', details: parsed.error.flatten() },
        400,
      );
    }
    try {
      const result = await animateAntigravityScenesForEpisode(
        db,
        c.req.param('episodeId'),
        parsed.data,
        sseHub,
        overrideDataDir,
      );
      return c.json(result, 201);
    } catch (err) {
      if (err instanceof AntigravityFallbackError) {
        return c.json({ error: err.message, code: err.code }, err.status);
      }
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  return app;
}
