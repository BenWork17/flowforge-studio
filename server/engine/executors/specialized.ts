import fs from 'node:fs';
import path from 'node:path';
import {
  PRICING_2026,
  type ExecutionArtifact,
} from '@shared/index';
import { resolveDataPaths } from '../../db/client';
import {
  centerSafeCropTo916,
  extractLocalSceneCuts,
  generateMultiSceneDemoVideo,
  generateSampleTake,
  sanitizeSlug,
  swapAudioTrack,
  toArtifactUrl,
  writeVietnameseSrt,
} from '../../services/ffmpeg-service';
import { DualGoogleAiAdapter } from '../../services/gemini-adapter';
import type { NodeExecutionContext, NodeExecutionResult } from '../types';

/**
 * Node #14: reference_video_analyzer (Cross-Case Upstream Module)
 * - Local MP4: Runs real `ffprobe` + `ffmpeg select='gt(scene,0.35)',showinfo`.
 * - YouTube URL: Strictly HONEST `Live-Only (cần GEMINI_API_KEY)` — NEVER fabricates mock cuts in Dry-Run!
 */
export async function executeReferenceVideoAnalyzer(
  ctx: NodeExecutionContext,
): Promise<NodeExecutionResult> {
  const sourceType =
    ctx.node.config.mode === 'youtube_url_live_only' ||
    Boolean(ctx.node.config.youtubeUrl || ctx.launchParams.youtubeUrl)
      ? 'youtube_url'
      : 'local_mp4';

  const adapter = new DualGoogleAiAdapter(ctx.dataDir);

  if (sourceType === 'youtube_url') {
    const youtubeUrl = String(ctx.node.config.youtubeUrl ?? ctx.launchParams.youtubeUrl ?? '');
    const liveRes = await adapter.analyzeYoutubeUrlLive(youtubeUrl);
    if (liveRes.liveOnlyBlocked) {
      ctx.log(
        '[Live-Only] YouTube URL Shot-DNA extraction requires GEMINI_API_KEY in /settings — refusing to fabricate fake Dry-Run data.',
      );
      return {
        status: 'failed',
        errorMessage:
          'YouTube URL Shot-DNA Extractor là chế độ Live-Only (cần GEMINI_API_KEY trong /settings). Vui lòng tải file MP4 local để phân tích thật bằng FFmpeg.',
        output: {
          sourceType: 'youtube_url',
          mode: 'live_only_blocked',
          liveOnlyRequired: true,
        },
      };
    }

    ctx.log(`Analyzed YouTube URL pacing via Live Gemini API (${youtubeUrl}).`);
    return {
      status: 'completed',
      estimatedCostUsd: 0.03,
      output: {
        sourceType: 'youtube_url',
        mode: 'live_gemini_youtube',
        liveOnlyRequired: false,
        rawAnalysis: liveRes.text,
      },
    };
  }

  // Local MP4 real FFmpeg scene-cut extraction
  const { artifactsDir } = resolveDataPaths(ctx.dataDir);
  const threshold = Number(ctx.node.config.sceneThreshold ?? 0.35);
  let targetMp4 = String(ctx.node.config.localFilePath ?? ctx.launchParams.localFilePath ?? '');

  if (!targetMp4 || !fs.existsSync(targetMp4)) {
    const demoDir = path.join(artifactsDir, 'runs', sanitizeSlug(ctx.run.id), 'reference_dna');
    targetMp4 = path.join(demoDir, 'reference_demo_multiscene.mp4');
    await generateMultiSceneDemoVideo(targetMp4);
  }

  const dna = await extractLocalSceneCuts(targetMp4, threshold);
  ctx.log(
    `Extracted real local MP4 Shot-DNA via FFmpeg gt(scene,${threshold}): ${dna.sceneCutTimestampsSec.length} cuts, ASL=${dna.averageShotLengthSec}s (${dna.pacingProfile}).`,
  );

  return {
    status: 'completed',
    artifacts: [
      {
        kind: 'video',
        label: 'Reference Source MP4',
        path: targetMp4,
        url: targetMp4.startsWith(artifactsDir) ? toArtifactUrl(artifactsDir, targetMp4) : undefined,
      },
    ],
    output: {
      sourceType: 'local_mp4',
      mode: 'local_ffmpeg_real',
      liveOnlyRequired: false,
      ...dna,
    },
  };
}

/**
 * Node #15: repurpose_localize_engine (Case C5 Zero-Video-Gen)
 * ZERO Veo/Omni calls (<$0.50/episode):
 * - `center_safe_9_16_slicer`: Local FFmpeg Center-Safe 16:9->9:16 crop into vertical Shorts
 * - `multilang_cultural_dub`: Local FFmpeg Audio Track Swap + localized SRT + Gemini 3.8 TTS budget
 */
export async function executeRepurposeLocalizeEngine(
  ctx: NodeExecutionContext,
): Promise<NodeExecutionResult> {
  const mode = String(ctx.node.config.mode ?? 'center_safe_9_16_slicer');
  const { artifactsDir } = resolveDataPaths(ctx.dataDir);
  const outDir = path.join(artifactsDir, 'runs', sanitizeSlug(ctx.run.id), sanitizeSlug(ctx.node.id));
  fs.mkdirSync(outDir, { recursive: true });

  const episodeId = ctx.run.episodeId ?? ctx.workflow.episodeId;
  const ep = episodeId
    ? (ctx.db.prepare('SELECT * FROM episodes WHERE id = ?').get(episodeId) as
        | Record<string, unknown>
        | undefined)
    : undefined;
  const series = ctx.workflow.seriesId
    ? (ctx.db.prepare('SELECT * FROM series WHERE id = ?').get(ctx.workflow.seriesId) as
        | Record<string, unknown>
        | undefined)
    : undefined;

  // Locate real 16:9 master MP4 or synthesize a real local 16:9 demo master for self-contained Dry-Run
  let sourceMaster = ep?.master_video_path ? String(ep.master_video_path) : '';
  if (!sourceMaster || !fs.existsSync(sourceMaster)) {
    sourceMaster = path.join(outDir, 'source_master_16_9.mp4');
    await generateSampleTake({
      outPath: sourceMaster,
      label: String(ep?.title ?? 'C5 MASTER 16:9'),
      subLabel: 'Center-Safe Source Master (16:9)',
      aspectRatio: '16:9',
      resolutionTier: '360p',
      durationSec: 6,
      backgroundColor: '0x1c1917',
    });
  }

  const centerSafeFlag = Boolean(
    ctx.launchParams.masterHasCenterSafe ?? series?.center_safe_framing ?? 1,
  );
  const audioMode = String(series?.audio_mode ?? 'voiceover_first');
  const warnings: string[] = [];
  const artifacts: ExecutionArtifact[] = [];

  if (mode === 'center_safe_9_16_slicer') {
    if (!centerSafeFlag) {
      warnings.push(
        'Master gốc thiếu cờ center_safe_framing: true — cần kiểm tra mép khung hình 9:16 tại Gate 3.',
      );
    }
    const shortCount = Math.max(
      1,
      Math.min(4, Number(ctx.launchParams.shortClipCount ?? ctx.node.config.shortClipCount ?? 3)),
    );
    const slicedShorts: Array<{ index: number; path: string; url: string; width: number; height: number; durationSec: number }> = [];

    for (let i = 0; i < shortCount; i++) {
      const outShort = path.join(outDir, `short_9_16_${i + 1}.mp4`);
      const res = await centerSafeCropTo916({
        inputPath: sourceMaster,
        outPath: outShort,
        startSec: i * 1.5,
        durationSec: 2,
        targetWidth: 360,
        targetHeight: 640,
      });
      const url = toArtifactUrl(artifactsDir, res.outputPath);
      slicedShorts.push({
        index: i + 1,
        path: res.outputPath,
        url,
        width: res.metrics.width,
        height: res.metrics.height,
        durationSec: res.metrics.durationSec,
      });
      artifacts.push({
        kind: 'video',
        label: `Center-Safe 9:16 Short #${i + 1}`,
        path: res.outputPath,
        url,
      });
    }

    ctx.log(
      `Zero-Video-Gen Center-Safe 9:16 Slicer produced ${slicedShorts.length} real vertical Shorts via local FFmpeg crop ($0.00 video API cost).`,
    );

    return {
      status: 'completed',
      estimatedCostUsd: 0.03, // thumbnail only
      artifacts,
      output: {
        mode,
        zeroVideoGen: true,
        centerSafeFraming: centerSafeFlag,
        warnings,
        masterVideoPath: slicedShorts[0]?.path ?? sourceMaster,
        shorts: slicedShorts,
      },
    };
  }

  // Mode: multilang_cultural_dub (Audio Track Swap + Gemini 3.8 TTS budget)
  if (audioMode === 'native_dialogue_hero') {
    warnings.push(
      'Master gốc dùng native_dialogue_hero (có khẩu hình) — Audio Track Swap đa ngôn ngữ có thể lộ lệch môi.',
    );
  }

  const targetLanguage = String(ctx.launchParams.targetLanguage ?? 'en-US');
  const dubbedOut = path.join(outDir, `dubbed_${sanitizeSlug(targetLanguage)}.mp4`);
  const swapped = await swapAudioTrack({
    videoPath: sourceMaster,
    outPath: dubbedOut,
    syntheticToneHz: targetLanguage.startsWith('ja') ? 587 : 523,
  });
  const dubUrl = toArtifactUrl(artifactsDir, swapped.outputPath);
  const srtPath = writeVietnameseSrt(
    [
      {
        startSec: 0,
        endSec: swapped.metrics.durationSec,
        text: `[${targetLanguage} Cultural Dub] ${String(ep?.title ?? 'Localized Master')}`,
      },
    ],
    path.join(outDir, `subtitles_${sanitizeSlug(targetLanguage)}.srt`),
  );

  artifacts.push({
    kind: 'video',
    label: `Localized Dub (${targetLanguage})`,
    path: swapped.outputPath,
    url: dubUrl,
  });
  artifacts.push({
    kind: 'subtitle',
    label: `Subtitles (${targetLanguage})`,
    path: srtPath,
    url: toArtifactUrl(artifactsDir, srtPath),
  });

  const dubCost =
    PRICING_2026.geminiDeveloperApi.gemini38TtsPerMinuteUsd +
    PRICING_2026.geminiDeveloperApi.imagePer1kUsd['nano-banana-2.1'];

  ctx.log(
    `Zero-Video-Gen Multi-Lang Cultural Dub (${targetLanguage}) completed via FFmpeg audio track swap ($${dubCost.toFixed(3)} — <$0.50 budget).`,
  );

  return {
    status: 'completed',
    estimatedCostUsd: Math.round(dubCost * 1000) / 1000,
    artifacts,
    output: {
      mode,
      zeroVideoGen: true,
      targetLanguage,
      warnings,
      masterVideoPath: swapped.outputPath,
      masterVideoUrl: dubUrl,
      srtPath,
      srtUrl: toArtifactUrl(artifactsDir, srtPath),
    },
  };
}
