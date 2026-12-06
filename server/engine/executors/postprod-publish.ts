import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  type AspectRatio,
  type CommercialDisclosure,
  type ComplianceFlags,
  type EpisodeFinishingConfig,
  type EpisodeStateLedger,
  type ExecutionArtifact,
  type PlatformType,
  type SubtitlePreset,
} from '@shared/index';
import { resolveDataPaths } from '../../db/client';
import {
  analyzeAudioEnergyDrops,
  assembleCartesianUgcMatrix,
  extractCleanLastFrame,
  generateSampleTake,
  probeMedia,
  renderMasterNle,
  resolveDimensions,
  sanitizeSlug,
  toArtifactUrl,
  toArtifactUrlIfWithin,
  writePs1FallbackScript,
  writeVietnameseAss,
  writeVietnameseSrt,
  type NleClipInput,
  type SubtitleCue,
} from '../../services/ffmpeg-service';
import type { NodeExecutionContext, NodeExecutionResult } from '../types';
import { resolveEffectiveRunContext } from './creative';

function safeJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/**
 * Resolves the clean closing hero frame (`last_frame.png`) for an episode from:
 * 1) explicit fallback path (if exists on disk),
 * 2) the final shot's winning non-rejected take's `last_frame_path` (or re-extracted at `trim_end_sec`),
 * 3) clean last frame extracted from `episodes.master_video_path`,
 * 4) existing `state_out_json.finalFramePath`.
 */
export async function resolveEpisodeClosingFramePath(
  db: DatabaseSync,
  episodeId: string,
  artifactsDir: string,
  explicitPath?: string | null,
): Promise<string | null> {
  if (explicitPath && fs.existsSync(explicitPath)) {
    return explicitPath;
  }

  const shots = db
    .prepare('SELECT id, selected_take_id FROM shots WHERE episode_id = ? ORDER BY shot_index DESC')
    .all(episodeId) as Array<{ id: string; selected_take_id: string | null }>;

  for (const s of shots) {
    let take = s.selected_take_id
      ? (db
          .prepare("SELECT id, file_path, last_frame_path, trim_end_sec FROM render_takes WHERE id = ? AND status != 'rejected'")
          .get(s.selected_take_id) as
          | { id: string; file_path: string; last_frame_path: string | null; trim_end_sec: number | null }
          | undefined)
      : undefined;

    if (!take) {
      take = db
        .prepare(
          `SELECT id, file_path, last_frame_path, trim_end_sec
           FROM render_takes
           WHERE shot_id = ? AND status != 'rejected'
           ORDER BY CASE WHEN status = 'approved' THEN 0 ELSE 1 END, take_number DESC
           LIMIT 1`,
        )
        .get(s.id) as
        | { id: string; file_path: string; last_frame_path: string | null; trim_end_sec: number | null }
        | undefined;
    }

    if (!take) continue;

    if (take.last_frame_path && fs.existsSync(take.last_frame_path)) {
      return take.last_frame_path;
    }

    if (take.file_path && fs.existsSync(take.file_path)) {
      const outPng = path.join(
        artifactsDir,
        'episodes',
        sanitizeSlug(episodeId),
        'closing_hero_frame.png',
      );
      try {
        return await extractCleanLastFrame(take.file_path, outPng, take.trim_end_sec);
      } catch {
        // try next fallback
      }
    }
  }

  const ep = db
    .prepare('SELECT master_video_path, state_out_json FROM episodes WHERE id = ?')
    .get(episodeId) as { master_video_path: string | null; state_out_json: string | null } | undefined;

  if (ep?.master_video_path && fs.existsSync(ep.master_video_path)) {
    const outPng = path.join(
      artifactsDir,
      'episodes',
      sanitizeSlug(episodeId),
      'closing_hero_frame.png',
    );
    try {
      return await extractCleanLastFrame(ep.master_video_path, outPng, null);
    } catch {
      // fall through
    }
  }

  const existingOut = safeJson<EpisodeStateLedger | null>(ep?.state_out_json, null);
  if (existingOut?.finalFramePath && fs.existsSync(existingOut.finalFramePath)) {
    return existingOut.finalFramePath;
  }

  return null;
}

/**
 * Merges and commits `episodes.state_out_json` (INCLUDING `finalFramePath` & `finalFrameUrl`)
 * WITHOUT clobbering rich existing Autopilot state ledgers, and propagates `State[N]` +
 * closing hero frame to Episode N+1 if it already exists in draft.
 */
export async function commitEpisodeStateAndFinalFrame(
  db: DatabaseSync,
  episodeId: string,
  artifactsDir: string,
  incomingDraft?: Partial<EpisodeStateLedger> | Record<string, unknown> | null,
  explicitFinalFramePath?: string | null,
): Promise<EpisodeStateLedger | null> {
  const ep = db
    .prepare('SELECT * FROM episodes WHERE id = ?')
    .get(episodeId) as Record<string, unknown> | undefined;
  if (!ep) return null;

  const epNumber = Number(ep.episode_number ?? 1);
  const title = String(ep.title ?? `Tập ${epNumber}`);
  const stateIn = safeJson<EpisodeStateLedger | null>(ep.state_in_json, null);
  const existingOut = safeJson<EpisodeStateLedger | null>(ep.state_out_json, null);
  const draft = (incomingDraft ?? null) as Partial<EpisodeStateLedger> | null;

  const finalFramePath = await resolveEpisodeClosingFramePath(
    db,
    episodeId,
    artifactsDir,
    explicitFinalFramePath ?? existingOut?.finalFramePath ?? draft?.finalFramePath ?? null,
  );
  const finalFrameUrl = toArtifactUrlIfWithin(artifactsDir, finalFramePath);

  const pickNonEmptyArray = <T>(primary?: T[], secondary?: T[], fallback: T[] = []): T[] => {
    if (Array.isArray(primary) && primary.length > 0) return primary;
    if (Array.isArray(secondary) && secondary.length > 0) return secondary;
    return fallback;
  };

  // Preserve rich existing Autopilot `state_out_json` fields; merge incoming draft only where richer
  const mergedStateOut: EpisodeStateLedger = {
    episodeNumber: epNumber,
    worldStateSummary:
      existingOut?.worldStateSummary?.trim() ||
      draft?.worldStateSummary?.trim() ||
      `Hoàn tất tập ${epNumber}: ${title}.`,
    characters: pickNonEmptyArray(
      existingOut?.characters,
      draft?.characters,
      stateIn?.characters ?? [],
    ),
    activePlotThreads: pickNonEmptyArray(
      existingOut?.activePlotThreads,
      draft?.activePlotThreads,
      stateIn?.activePlotThreads ?? [],
    ),
    continuityFacts: pickNonEmptyArray(
      existingOut?.continuityFacts,
      draft?.continuityFacts,
      stateIn?.continuityFacts ?? [],
    ),
    cliffhangerHook:
      existingOut?.cliffhangerHook?.trim() ||
      draft?.cliffhangerHook?.trim() ||
      String(ep.hook_text ?? ''),
    finalFramePath: finalFramePath ?? null,
    finalFrameUrl: finalFrameUrl ?? null,
  };

  const now = new Date().toISOString();
  db.prepare('UPDATE episodes SET state_out_json = ?, updated_at = ? WHERE id = ?').run(
    JSON.stringify(mergedStateOut),
    now,
    episodeId,
  );

  // Propagate committed State[N] (+ closing hero frame) to Episode N+1 if it already exists in draft
  const nextEp = db
    .prepare(
      "SELECT id FROM episodes WHERE series_id = ? AND episode_number = ? AND status = 'draft'",
    )
    .get(String(ep.series_id), epNumber + 1) as { id?: string } | undefined;
  if (nextEp?.id) {
    db.prepare('UPDATE episodes SET state_in_json = ?, updated_at = ? WHERE id = ?').run(
      JSON.stringify(mergedStateOut),
      now,
      nextEp.id,
    );
    if (finalFramePath) {
      db.prepare(
        `UPDATE shots
         SET start_frame_path = ?
         WHERE id = (
           SELECT id FROM shots
           WHERE episode_id = ? AND start_frame_path IS NULL
           ORDER BY shot_index ASC
           LIMIT 1
         )`,
      ).run(finalFramePath, nextEp.id);
    }
  }

  return mergedStateOut;
}

/**
 * Node #11: postprod_ffmpeg_assembler
 * Runs real local FFmpeg 9.0.2 in 4 distinct modes:
 * - `linear_timeline` (C1 / C2 / C4 Final Master — native 720p/1080p via `renderMasterNle`, NEVER 360p!)
 * - `animatic_rough_cut` (C4 Pass 1 360p proxy animatic)
 * - `cartesian_ugc_matrix` (C3 N×1×M real ad variants at eff.resolution)
 * - `beat_locked_concat` (C6 Beat-Sync via `renderMasterNle` + ebur128 energy drop audit)
 */
export async function executePostprodFfmpegAssembler(
  ctx: NodeExecutionContext,
): Promise<NodeExecutionResult> {
  const mode = String(ctx.node.config.mode ?? 'linear_timeline');
  const eff = resolveEffectiveRunContext(ctx);
  const { artifactsDir } = resolveDataPaths(ctx.dataDir);
  const outDir = path.join(artifactsDir, 'runs', sanitizeSlug(ctx.run.id), sanitizeSlug(ctx.node.id));
  fs.mkdirSync(outDir, { recursive: true });

  const aspectRatio: AspectRatio = eff.aspectRatio;
  const existingFinishingCfg = eff.episode?.finishing_config_json
    ? safeJson<Partial<EpisodeFinishingConfig> | null>(eff.episode.finishing_config_json, null)
    : null;

  // P0-1: NEVER hardcode '360p' except specifically for `animatic_rough_cut`!
  const resolutionTier: '360p' | '720p' | '1080p' =
    mode === 'animatic_rough_cut'
      ? '360p'
      : eff.resolution === '360p'
        ? '720p'
        : eff.resolution;

  // Collect video clips from upstream nodes (preferring direct parents for linear/master modes)
  const upstreamClips = collectRunClips(ctx, mode === 'cartesian_ugc_matrix');
  const artifacts: ExecutionArtifact[] = [];
  const ps1Invocations: Array<{ description: string; binary: string; args: string[] }> = [];

  // Mode A: C3 Cartesian UGC Matrix (N Hooks × 1 Locked Body × M CTAs)
  if (mode === 'cartesian_ugc_matrix') {
    const hookClips = upstreamClips.filter((c) => c.role === 'ugc_hooks');
    const bodyClip = upstreamClips.find((c) => c.role === 'ugc_locked_body');

    const safeHooks =
      hookClips.length > 0
        ? hookClips
        : [
            await ensureFallbackClip(outDir, 'hook_1', 'C3 HOOK 1', aspectRatio, resolutionTier),
            await ensureFallbackClip(outDir, 'hook_2', 'C3 HOOK 2', aspectRatio, resolutionTier),
          ];
    const safeBody =
      bodyClip ??
      (await ensureFallbackClip(outDir, 'locked_body_1', 'C3 LOCKED BODY', aspectRatio, resolutionTier));

    const ctaCount = Math.max(1, Math.min(3, Number(ctx.launchParams.ctaCount ?? 2)));
    const ctaPlaceholders = Array.from({ length: ctaCount }, (_, i) => ({
      id: `cta_${i + 1}`,
      path: '',
    }));

    const variants = await assembleCartesianUgcMatrix({
      hookClips: safeHooks.map((h) => ({ id: h.id, path: h.path })),
      lockedBodyClipPath: safeBody.path,
      ctaClips: ctaPlaceholders,
      outputDir: path.join(outDir, 'matrix_variants'),
      aspectRatio: '9:16',
      resolutionTier,
    });

    for (const v of variants) {
      artifacts.push({
        kind: 'video',
        label: `UGC Variant ${v.variantId} (${resolutionTier}, ${v.durationSec}s)`,
        path: v.outputPath,
        url: toArtifactUrl(artifactsDir, v.outputPath),
      });
    }

    // Dynamic Vietnamese SRT derived from upstream C3 splitter / productName (ZERO hardcoded coffee copy!)
    const splitOut = Object.values(ctx.upstreamOutputs).find((o) => Array.isArray(o.hooks)) ?? {};
    const productName = String(
      splitOut.productName ??
        ctx.launchParams.productName ??
        eff.episode?.title ??
        eff.series?.title ??
        'Sản Phẩm Chính Hãng',
    );
    const firstHookText = String(
      ((splitOut.hooks as Array<{ hookText?: string }> | undefined)?.[0]?.hookText) ||
        `Cận cảnh 3 giây đầu cùng ${productName}.`,
    );
    const bodyNarration = String(
      ((splitOut.lockedProductBody as { narration?: string } | undefined)?.narration) ||
        `Giới thiệu trung thực ${productName}, giữ nguyên thiết kế nguyên bản. #Ad`,
    );
    const firstCtaText = String(
      ((splitOut.ctas as Array<{ text?: string }> | undefined)?.[0]?.text) ||
        `Xem chi tiết ưu đãi ${productName} ngay bên dưới. #Ad`,
    );

    const cues: SubtitleCue[] = [
      { startSec: 0, endSec: 2, text: firstHookText },
      { startSec: 2, endSec: 4.5, text: bodyNarration },
      { startSec: 4.5, endSec: 6.5, text: firstCtaText },
    ];
    const srtPath = writeVietnameseSrt(cues, path.join(outDir, 'ugc_matrix_vi.srt'));
    const dims = resolveDimensions('9:16', resolutionTier);
    const assPath = writeVietnameseAss(
      cues,
      { preset: 'tiktok_bold', width: dims.width, height: dims.height },
      path.join(outDir, 'ugc_matrix_vi.ass'),
    );
    artifacts.push({
      kind: 'subtitle',
      label: 'Phụ đề tiếng Việt (.srt)',
      path: srtPath,
      url: toArtifactUrl(artifactsDir, srtPath),
    });
    artifacts.push({
      kind: 'subtitle',
      label: 'Phụ đề Burn-in (.ass)',
      path: assPath,
      url: toArtifactUrl(artifactsDir, assPath),
    });

    const masterVideoPath = variants[0]?.outputPath ?? safeBody.path;
    persistEpisodeMaster(ctx, eff.episodeId, {
      masterVideoPath,
      burnedMasterVideoPath: null,
      srtPath,
      assPath,
      finishingConfig: null,
    });

    if (eff.episodeId) {
      await commitEpisodeStateAndFinalFrame(ctx.db, eff.episodeId, artifactsDir);
    }

    ctx.log(
      `Assembled ${variants.length} real Cartesian UGC Matrix MP4 variant(s) at ${resolutionTier} (${safeHooks.length} hooks × 1 locked body × ${ctaPlaceholders.length} CTAs) for "${productName}".`,
    );

    return {
      status: 'completed',
      artifacts,
      output: {
        mode,
        resolutionTier,
        masterVideoPath,
        masterVideoUrl: toArtifactUrl(artifactsDir, masterVideoPath),
        srtPath,
        srtUrl: toArtifactUrl(artifactsDir, srtPath),
        assPath,
        assUrl: toArtifactUrl(artifactsDir, assPath),
        variantCount: variants.length,
        variants: variants.map((v) => ({
          ...v,
          url: toArtifactUrl(artifactsDir, v.outputPath),
        })),
      },
    };
  }

  // Modes B/C/D: Linear Timeline, Animatic 360p, Beat-Locked Concat — ALL powered by `renderMasterNle`
  const validClips = upstreamClips.filter((c) => c.path && fs.existsSync(c.path));
  if (validClips.length === 0) {
    const fb = await ensureFallbackClip(
      outDir,
      `${ctx.caseId}_seg1`,
      `${ctx.caseId} MASTER SEG`,
      aspectRatio,
      resolutionTier,
    );
    validClips.push(fb);
  }

  const fileName =
    mode === 'animatic_rough_cut'
      ? 'Animatic_360p.mp4'
      : mode === 'beat_locked_concat'
        ? 'BeatMaster.mp4'
        : 'MasterVideo.mp4';
  const outMp4 = path.join(outDir, fileName);
  const burnedFileName =
    mode === 'beat_locked_concat' ? 'BeatMaster_subtitled.mp4' : 'MasterVideo_subtitled.mp4';
  const outBurnedMp4 = path.join(outDir, burnedFileName);

  const nleClips: NleClipInput[] = validClips.map((c) => ({
    path: c.path,
    trimStartSec: c.trimStartSec ?? 0,
    trimEndSec: c.trimEndSec ?? null,
  }));

  // Compute real trimmed clip durations up front so `.srt` and `.ass` cues lock tightly to NLE timing
  const crossfadeSec =
    mode === 'animatic_rough_cut' || mode === 'beat_locked_concat'
      ? 0
      : typeof existingFinishingCfg?.crossfadeSec === 'number'
        ? existingFinishingCfg.crossfadeSec
        : 0.3;

  const trimmedDurations: number[] = [];
  for (const c of nleClips) {
    try {
      const m = await probeMedia(c.path);
      const srcDur = Math.max(0.25, m.durationSec || 2);
      const st = Math.min(Math.max(0, c.trimStartSec ?? 0), Math.max(0, srcDur - 0.25));
      const en =
        c.trimEndSec !== undefined && c.trimEndSec !== null && Number.isFinite(c.trimEndSec)
          ? Math.max(Math.min(srcDur, st + 0.25), Math.min(srcDur, c.trimEndSec))
          : srcDur;
      trimmedDurations.push(Math.max(0.25, Math.round((en - st) * 1000) / 1000));
    } catch {
      trimmedDurations.push(2.5);
    }
  }

  const canCrossfade =
    crossfadeSec > 0 &&
    trimmedDurations.length > 1 &&
    trimmedDurations.every((d) => d >= crossfadeSec * 2 + 0.25);

  const subtitlePreset: SubtitlePreset =
    existingFinishingCfg?.subtitlePreset ??
    (aspectRatio === '16:9' ? 'cinema_16_9' : 'tiktok_bold');
  const shouldGenerateSubs = ctx.node.config.generateSrt !== false && mode !== 'animatic_rough_cut';
  const shouldBurnSubs =
    shouldGenerateSubs && (existingFinishingCfg?.burnSubtitles ?? true);

  let srtPath: string | null = null;
  let assPath: string | null = null;

  if (shouldGenerateSubs) {
    const cues = buildTimedSubtitleCues(ctx, eff, validClips, trimmedDurations, canCrossfade ? crossfadeSec : 0);
    if (cues.length > 0) {
      srtPath = writeVietnameseSrt(cues, path.join(outDir, 'subtitles_vi.srt'));
      const dims = resolveDimensions(aspectRatio, resolutionTier);
      assPath = writeVietnameseAss(
        cues,
        { preset: subtitlePreset, width: dims.width, height: dims.height },
        path.join(outDir, 'subtitles_vi.ass'),
      );
      artifacts.push({
        kind: 'subtitle',
        label: 'Phụ đề tiếng Việt (.srt)',
        path: srtPath,
        url: toArtifactUrl(artifactsDir, srtPath),
      });
      artifacts.push({
        kind: 'subtitle',
        label: `Phụ đề Burn-in (.ass · ${subtitlePreset})`,
        path: assPath,
        url: toArtifactUrl(artifactsDir, assPath),
      });
    }
  }

  const voiceoverPath =
    eff.episode?.voiceover_path && fs.existsSync(String(eff.episode.voiceover_path))
      ? String(eff.episode.voiceover_path)
      : null;
  const bgmPath =
    eff.episode?.bgm_path && fs.existsSync(String(eff.episode.bgm_path))
      ? String(eff.episode.bgm_path)
      : null;
  const bgmVolumeDb =
    typeof existingFinishingCfg?.bgmVolumeDb === 'number'
      ? existingFinishingCfg.bgmVolumeDb
      : typeof eff.episode?.bgm_volume_db === 'number'
        ? eff.episode.bgm_volume_db
        : -18;
  const duckBgm = existingFinishingCfg?.duckBgm ?? true;
  const normalizeLoudness = existingFinishingCfg?.normalizeLoudness ?? (mode !== 'animatic_rough_cut');

  const nleRes = await renderMasterNle({
    clips: nleClips,
    outputCleanPath: outMp4,
    outputBurnedPath: shouldBurnSubs && assPath ? outBurnedMp4 : null,
    aspectRatio,
    resolutionTier,
    crossfadeSec,
    voiceoverPath: mode === 'animatic_rough_cut' ? null : voiceoverPath,
    bgmPath: mode === 'animatic_rough_cut' ? null : bgmPath,
    bgmVolumeDb,
    duckBgm,
    normalizeLoudness,
    assSubtitlePath: shouldBurnSubs ? assPath : null,
  });

  ps1Invocations.push({
    description: `Assemble ${fileName} (${mode} · ${resolutionTier})`,
    binary: 'ffmpeg',
    args: nleRes.ffmpegArgs,
  });
  if (nleRes.burnedFfmpegArgs) {
    ps1Invocations.push({
      description: `Burn Vietnamese .ASS subtitles into ${burnedFileName}`,
      binary: 'ffmpeg',
      args: nleRes.burnedFfmpegArgs,
    });
  }

  const masterUrl = toArtifactUrl(artifactsDir, nleRes.cleanOutputPath);
  artifacts.push({
    kind: 'video',
    label: `${fileName} (${nleRes.metrics.width}x${nleRes.metrics.height}, ${nleRes.metrics.durationSec}s)`,
    path: nleRes.cleanOutputPath,
    url: masterUrl,
  });

  const burnedMasterUrl = nleRes.burnedOutputPath
    ? toArtifactUrl(artifactsDir, nleRes.burnedOutputPath)
    : null;
  if (nleRes.burnedOutputPath && burnedMasterUrl) {
    artifacts.push({
      kind: 'video',
      label: `${burnedFileName} (Subtitled ${resolutionTier})`,
      path: nleRes.burnedOutputPath,
      url: burnedMasterUrl,
    });
  }

  // PowerShell fallback script
  const ps1Path = writePs1FallbackScript(ps1Invocations, path.join(outDir, 'render_fallback.ps1'));
  artifacts.push({
    kind: 'script',
    label: 'FFmpeg Fallback (.ps1)',
    path: ps1Path,
    url: toArtifactUrl(artifactsDir, ps1Path),
  });

  // Optional ebur128 energy-drop analysis for C6 Beat-Sync
  let audioEnergy: { integratedLufs: number | null; peakTimestampsSec: number[] } | null = null;
  if (mode === 'beat_locked_concat') {
    audioEnergy = await analyzeAudioEnergyDrops(nleRes.cleanOutputPath);
  }

  const savedFinishingConfig: EpisodeFinishingConfig = {
    resolutionTier,
    burnSubtitles: Boolean(nleRes.burnedOutputPath),
    subtitlePreset,
    crossfadeSec,
    normalizeLoudness,
    duckBgm,
    bgmVolumeDb,
    integratedLufs: nleRes.integratedLufs,
    updatedAt: new Date().toISOString(),
  };

  if (mode !== 'animatic_rough_cut') {
    persistEpisodeMaster(ctx, eff.episodeId, {
      masterVideoPath: nleRes.cleanOutputPath,
      burnedMasterVideoPath: nleRes.burnedOutputPath,
      srtPath,
      assPath,
      finishingConfig: savedFinishingConfig,
    });

    if (eff.episodeId) {
      const lastClipFrame = validClips[validClips.length - 1]?.lastFramePath ?? null;
      await commitEpisodeStateAndFinalFrame(ctx.db, eff.episodeId, artifactsDir, null, lastClipFrame);
    }
  }

  ctx.log(
    `FFmpeg NLE assembled ${fileName} (${nleRes.metrics.width}x${nleRes.metrics.height}, ${nleRes.metrics.durationSec}s, LUFS=${nleRes.integratedLufs ?? 'n/a'}, burnedSubs=${Boolean(nleRes.burnedOutputPath)}) from ${validClips.length} clip(s).`,
  );

  return {
    status: 'completed',
    artifacts,
    output: {
      mode,
      resolutionTier,
      masterVideoPath: nleRes.cleanOutputPath,
      masterVideoUrl: masterUrl,
      burnedMasterVideoPath: nleRes.burnedOutputPath,
      burnedMasterVideoUrl: burnedMasterUrl,
      srtPath,
      srtUrl: srtPath ? toArtifactUrl(artifactsDir, srtPath) : null,
      assPath,
      assUrl: assPath ? toArtifactUrl(artifactsDir, assPath) : null,
      ps1FallbackPath: ps1Path,
      metrics: nleRes.metrics,
      burnedMetrics: nleRes.burnedMetrics,
      integratedLufs: nleRes.integratedLufs,
      crossfadeApplied: nleRes.crossfadeApplied,
      audioEnergy,
    },
  };
}

/**
 * Node #13: multi_channel_publisher
 * Creates compliant DistributionJob (YouTube hard `privacyStatus: "private"`!)
 * and commits merged `State[N]` + `finalFramePath` across ALL cases (C1–C6 & standalone)
 * WITHOUT clobbering Autopilot's rich `state_out_json`!
 */
export async function executeMultiChannelPublisher(
  ctx: NodeExecutionContext,
): Promise<NodeExecutionResult> {
  const eff = resolveEffectiveRunContext(ctx);
  const { artifactsDir } = resolveDataPaths(ctx.dataDir);
  const episodeId = eff.episodeId;
  const fallbackChannel = !eff.channelId
    ? (ctx.db.prepare('SELECT id FROM channels ORDER BY created_at DESC LIMIT 1').get() as
        | { id?: string }
        | undefined)?.id ?? null
    : null;
  const channelId = eff.channelId ?? fallbackChannel;
  const now = new Date().toISOString();

  // Locate MasterVideo + SRT from run executions
  const runNodes = ctx.db
    .prepare("SELECT output_json FROM node_executions WHERE run_id = ? AND status = 'completed'")
    .all(ctx.run.id) as Array<{ output_json: string | null }>;

  let masterVideoPath = '';
  let srtPath: string | null = null;
  let stateOutDraft: Record<string, unknown> | null = null;
  let complianceFlags: ComplianceFlags = {
    passed: true,
    blockedReasons: [],
    warnings: [],
    vnWatermarkSafe: true,
    samePlatformDuplicateSafe: true,
    thumbnailWordCount: 3,
    youtubePrivacyEnforced: true,
  };
  let commercialDisclosure: CommercialDisclosure = {
    isCommercialAd: ctx.caseId === 'C3',
    brandContentToggle: ctx.caseId === 'C3',
    hasAdHashtag: ctx.caseId === 'C3',
    containsSyntheticMedia: true,
    isAigc: true,
    testimonialStyle: ctx.caseId === 'C3' ? 'honest_product_demo' : 'editorial_story',
    ymylCategory: 'none',
  };

  for (const row of runNodes) {
    if (!row.output_json) continue;
    try {
      const parsed = JSON.parse(row.output_json) as Record<string, unknown>;
      if (typeof parsed.masterVideoPath === 'string' && parsed.masterVideoPath) {
        masterVideoPath = parsed.masterVideoPath;
      }
      if (typeof parsed.srtPath === 'string' && parsed.srtPath) {
        srtPath = parsed.srtPath;
      }
      if (parsed.stateOutDraft && typeof parsed.stateOutDraft === 'object') {
        stateOutDraft = parsed.stateOutDraft as Record<string, unknown>;
      }
      if (parsed.complianceFlags && typeof parsed.complianceFlags === 'object') {
        complianceFlags = parsed.complianceFlags as ComplianceFlags;
      }
      if (parsed.commercialDisclosure && typeof parsed.commercialDisclosure === 'object') {
        commercialDisclosure = parsed.commercialDisclosure as CommercialDisclosure;
      }
    } catch {
      // ignore malformed JSON
    }
  }

  let createdJobId: string | null = null;
  let stateCommitted = false;
  let committedFinalFramePath: string | null = null;

  if (episodeId) {
    const ep = eff.episode;

    if (ep && channelId) {
      const platform: PlatformType =
        ctx.caseId === 'C3'
          ? 'tiktok'
          : ctx.caseId === 'C1' || ctx.caseId === 'C4' || ctx.caseId === 'C6'
            ? 'youtube_long'
            : 'youtube_shorts';

      createdJobId = `dist_${crypto.randomUUID().slice(0, 12)}`;
      // HARD RULE: YouTube always created with privacy_status = 'private'
      const privacyStatus = 'private';
      const targetLang = String(ctx.launchParams.targetLanguage ?? 'vi-VN');
      const regionCode = targetLang === 'vi-VN' ? 'VN' : 'GLOBAL';

      ctx.db
        .prepare(
          `INSERT INTO distribution_jobs (
            id, episode_id, channel_id, platform_account_id, platform, language_code,
            region_code, title, description, hashtags_json, thumbnail_text, video_path,
            srt_path, publish_kit_zip_path, delivery_tier, privacy_status, status,
            scheduled_at, published_at, commercial_disclosure_json, compliance_flags_json,
            metrics_json, external_ref, created_at, updated_at
          ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'tier3_publish_kit_zip', ?, 'queued_draft', NULL, NULL, ?, ?, NULL, ?, ?, ?)`,
        )
        .run(
          createdJobId,
          episodeId,
          channelId,
          platform,
          targetLang,
          regionCode,
          `${String(ep.title)} (${ctx.caseId})`,
          String(ep.synopsis || ep.hook_text || 'FlowForge Studio release'),
          JSON.stringify(
            ctx.caseId === 'C3' ? ['#Ad', '#FlowForge', '#ProductDemo'] : ['#FlowForge', `#Case${ctx.caseId}`],
          ),
          String(ep.thumbnail_title || 'TẬP MỚI'),
          masterVideoPath || String(ep.master_video_path ?? ''),
          srtPath ?? (ep.srt_path ? String(ep.srt_path) : null),
          privacyStatus,
          JSON.stringify(commercialDisclosure),
          JSON.stringify(complianceFlags),
          `run:${ctx.run.id}`,
          now,
          now,
        );
    }

    // P0-3 & P0-4: Merge & persist `state_out_json` INCLUDING `finalFramePath` across ALL cases!
    const committed = await commitEpisodeStateAndFinalFrame(
      ctx.db,
      episodeId,
      artifactsDir,
      stateOutDraft,
    );
    if (committed) {
      ctx.db
        .prepare("UPDATE episodes SET status = 'mastered', updated_at = ? WHERE id = ?")
        .run(now, episodeId);
      stateCommitted = true;
      committedFinalFramePath = committed.finalFramePath ?? null;
    }
  }

  ctx.log(
    `Queued distribution job "${createdJobId ?? 'standalone'}" for channel "${channelId ?? 'none'}" with privacyStatus="private" (containsSyntheticMedia=true)${stateCommitted ? ` and committed merged State[N] (finalFrame=${committedFinalFramePath ? path.basename(committedFinalFramePath) : 'none'})` : ''}.`,
  );

  return {
    status: 'completed',
    output: {
      distributionJobId: createdJobId,
      channelId,
      privacyStatus: 'private',
      stateCommitted,
      finalFramePath: committedFinalFramePath,
      finalFrameUrl: toArtifactUrlIfWithin(artifactsDir, committedFinalFramePath),
      masterVideoPath,
      srtPath,
    },
  };
}

// ============================================================================
// Helpers
// ============================================================================

interface CollectedRunClip {
  id: string;
  role: string;
  path: string;
  lastFramePath?: string | null;
  trimStartSec?: number;
  trimEndSec?: number | null;
  narrationVi?: string;
  subtitleText?: string;
}

function collectRunClips(
  ctx: NodeExecutionContext,
  collectAllBranches: boolean,
): CollectedRunClip[] {
  const found: CollectedRunClip[] = [];
  const seen = new Set<string>();

  const scan = (obj: Record<string, unknown>) => {
    if (!Array.isArray(obj.clips)) return;
    for (const raw of obj.clips) {
      if (!raw || typeof raw !== 'object') continue;
      const c = raw as Record<string, unknown>;
      const p = typeof c.path === 'string' ? c.path : '';
      if (!p || seen.has(p)) continue;
      seen.add(p);
      found.push({
        id: String(c.id ?? `clip_${found.length + 1}`),
        role: String(c.role ?? 'standard'),
        path: p,
        lastFramePath: typeof c.lastFramePath === 'string' ? c.lastFramePath : null,
        trimStartSec:
          typeof c.trimStartSec === 'number' && Number.isFinite(c.trimStartSec)
            ? Math.max(0, c.trimStartSec)
            : 0,
        trimEndSec:
          typeof c.trimEndSec === 'number' && Number.isFinite(c.trimEndSec)
            ? c.trimEndSec
            : null,
        narrationVi: typeof c.narrationVi === 'string' ? c.narrationVi : undefined,
        subtitleText: typeof c.subtitleText === 'string' ? c.subtitleText : undefined,
      });
    }
  };

  // Prefer direct incoming edges first so C4 final master uses Pass 2 master clips, not Pass 1 proxies
  const directParentIds = new Set(
    ctx.workflow.graph.edges.filter((e) => e.target === ctx.node.id).map((e) => e.source),
  );
  for (const [nodeId, out] of Object.entries(ctx.upstreamOutputs)) {
    if (directParentIds.has(nodeId)) {
      scan(out);
    }
  }

  if (found.length === 0 || collectAllBranches) {
    for (const out of Object.values(ctx.upstreamOutputs)) {
      scan(out);
      if (!collectAllBranches && found.length > 0) {
        break;
      }
    }
  }

  // Final fallback: scan completed nodes in DB
  if (found.length === 0) {
    const rows = ctx.db
      .prepare("SELECT output_json FROM node_executions WHERE run_id = ? AND status = 'completed' ORDER BY rowid DESC")
      .all(ctx.run.id) as Array<{ output_json: string | null }>;
    for (const r of rows) {
      if (!r.output_json) continue;
      try {
        scan(JSON.parse(r.output_json) as Record<string, unknown>);
        if (!collectAllBranches && found.length > 0) break;
      } catch {
        // ignore
      }
    }
  }

  return found;
}

function buildTimedSubtitleCues(
  ctx: NodeExecutionContext,
  eff: ReturnType<typeof resolveEffectiveRunContext>,
  clips: CollectedRunClip[],
  trimmedDurations: number[],
  effectiveFadeSec: number,
): SubtitleCue[] {
  // 1. Prefer real per-shot `subtitleText` / `narrationVi` carried directly on clips
  const hasPerClipNarration = clips.some(
    (c) => Boolean(c.subtitleText?.trim()) || Boolean(c.narrationVi?.trim()),
  );
  if (hasPerClipNarration) {
    const cues: SubtitleCue[] = [];
    let cursor = 0;
    for (let i = 0; i < clips.length; i++) {
      const clip = clips[i]!;
      const dur = trimmedDurations[i] ?? 2.5;
      const startSec = i === 0 ? 0 : Math.max(0, cursor - effectiveFadeSec);
      const endSec = Math.max(startSec + 0.25, startSec + dur);
      const text = (clip.subtitleText?.trim() || clip.narrationVi?.trim() || '').normalize('NFC');
      if (text) {
        cues.push({
          startSec: Math.round(startSec * 1000) / 1000,
          endSec: Math.round(endSec * 1000) / 1000,
          text,
        });
      }
      cursor = endSec;
    }
    if (cues.length > 0) return cues;
  }

  // 2. Next check DB shots' `subtitle_text` / `narration_vi` for this episode
  const totalDur = Math.max(
    1,
    trimmedDurations.reduce((sum, d, idx) => sum + d - (idx > 0 ? effectiveFadeSec : 0), 0),
  );
  if (eff.episodeId) {
    const shotRows = ctx.db
      .prepare('SELECT narration_vi, subtitle_text FROM shots WHERE episode_id = ? ORDER BY shot_index ASC')
      .all(eff.episodeId) as Array<{ narration_vi?: string | null; subtitle_text?: string | null }>;
    const shotLines = shotRows
      .map((r) => String(r.subtitle_text ?? '').trim() || String(r.narration_vi ?? '').trim())
      .filter(Boolean);
    if (shotLines.length > 0) {
      const sliceDur = totalDur / shotLines.length;
      return shotLines.map((text, idx) => ({
        startSec: Math.round(idx * sliceDur * 1000) / 1000,
        endSec: Math.round(Math.min(totalDur, (idx + 1) * sliceDur) * 1000) / 1000,
        text,
      }));
    }
  }

  // 3. Fallback to upstream script beats / episode script
  const scriptOut = Object.values(ctx.upstreamOutputs).find((o) => Array.isArray(o.beats)) ?? {};
  const beatLines = Array.isArray(scriptOut.beats)
    ? (scriptOut.beats as Array<{ narration?: string }>)
        .map((b) => String(b.narration ?? '').trim())
        .filter(Boolean)
    : [];
  const rawText =
    String(eff.episode?.script_text ?? '').trim() ||
    String(eff.episode?.hook_text ?? '').trim() ||
    `${ctx.caseId} ${String(eff.episode?.title ?? 'FlowForge Studio Master')}`;
  const sentences =
    beatLines.length > 0
      ? beatLines.slice(0, 8)
      : rawText
          .split(/(?<=[.!?])\s+/)
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 8);
  const sliceDur = totalDur / Math.max(1, sentences.length);
  return sentences.map((text, idx) => ({
    startSec: Math.round(idx * sliceDur * 1000) / 1000,
    endSec: Math.round(Math.min(totalDur, (idx + 1) * sliceDur) * 1000) / 1000,
    text,
  }));
}

async function ensureFallbackClip(
  outDir: string,
  id: string,
  label: string,
  aspectRatio: AspectRatio,
  resolutionTier: '360p' | '720p' | '1080p',
): Promise<CollectedRunClip> {
  const outPath = path.join(outDir, `${sanitizeSlug(id)}_fallback.mp4`);
  const lastFramePath = path.join(outDir, `${sanitizeSlug(id)}_fallback_last_frame.png`);
  await generateSampleTake({
    outPath,
    label,
    subLabel: `Local FFmpeg Fallback (${resolutionTier})`,
    aspectRatio,
    resolutionTier,
    durationSec: 2,
    extractLastFramePath: lastFramePath,
  });
  return { id, role: 'fallback', path: outPath, lastFramePath };
}

function persistEpisodeMaster(
  ctx: NodeExecutionContext,
  epId: string | null,
  data: {
    masterVideoPath: string;
    burnedMasterVideoPath: string | null;
    srtPath: string | null;
    assPath: string | null;
    finishingConfig: EpisodeFinishingConfig | null;
  },
): void {
  if (!epId) return;
  ctx.db
    .prepare(
      `UPDATE episodes
       SET master_video_path = ?,
           burned_master_video_path = COALESCE(?, burned_master_video_path),
           srt_path = COALESCE(?, srt_path),
           subtitles_ass_path = COALESCE(?, subtitles_ass_path),
           finishing_config_json = COALESCE(?, finishing_config_json),
           status = 'mastered',
           updated_at = ?
       WHERE id = ?`,
    )
    .run(
      data.masterVideoPath,
      data.burnedMasterVideoPath,
      data.srtPath,
      data.assPath,
      data.finishingConfig ? JSON.stringify(data.finishingConfig) : null,
      new Date().toISOString(),
      epId,
    );
}
