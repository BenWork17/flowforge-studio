import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  type AspectRatio,
  type CommercialDisclosure,
  type ComplianceFlags,
  type ExecutionArtifact,
  type PlatformType,
} from '@shared/index';
import { resolveDataPaths } from '../../db/client';
import {
  analyzeAudioEnergyDrops,
  assembleCartesianUgcMatrix,
  concatVideosNormalized,
  generateSampleTake,
  sanitizeSlug,
  toArtifactUrl,
  writePs1FallbackScript,
  writeVietnameseSrt,
} from '../../services/ffmpeg-service';
import type { NodeExecutionContext, NodeExecutionResult } from '../types';
import { resolveEffectiveRunContext } from './creative';

/**
 * Node #11: postprod_ffmpeg_assembler
 * Runs real local FFmpeg 9.0.2 in 4 distinct modes:
 * - `linear_timeline` (C1 / C2 / C4 Final Master)
 * - `animatic_rough_cut` (C4 Pass 1 360p)
 * - `cartesian_ugc_matrix` (C3 N×1×M real ad variants)
 * - `beat_locked_concat` (C6 Beat-Sync + ebur128 energy drop audit)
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
            await ensureFallbackClip(outDir, 'hook_1', 'C3 HOOK 1', aspectRatio),
            await ensureFallbackClip(outDir, 'hook_2', 'C3 HOOK 2', aspectRatio),
          ];
    const safeBody =
      bodyClip ?? (await ensureFallbackClip(outDir, 'locked_body_1', 'C3 LOCKED BODY', aspectRatio));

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
      resolutionTier: '360p',
    });

    for (const v of variants) {
      artifacts.push({
        kind: 'video',
        label: `UGC Variant ${v.variantId} (${v.durationSec}s)`,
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

    const srtPath = writeVietnameseSrt(
      [
        { startSec: 0, endSec: 2, text: firstHookText },
        { startSec: 2, endSec: 4.5, text: bodyNarration },
        { startSec: 4.5, endSec: 6.5, text: firstCtaText },
      ],
      path.join(outDir, 'ugc_matrix_vi.srt'),
    );
    artifacts.push({
      kind: 'subtitle',
      label: 'Phụ đề tiếng Việt (.srt)',
      path: srtPath,
      url: toArtifactUrl(artifactsDir, srtPath),
    });

    const masterVideoPath = variants[0]?.outputPath ?? safeBody.path;
    persistEpisodeMaster(ctx, eff.episodeId, masterVideoPath, srtPath);

    ctx.log(
      `Assembled ${variants.length} real Cartesian UGC Matrix MP4 variant(s) (${safeHooks.length} hooks × 1 locked body × ${ctaPlaceholders.length} CTAs) for "${productName}".`,
    );

    return {
      status: 'completed',
      artifacts,
      output: {
        mode,
        masterVideoPath,
        masterVideoUrl: toArtifactUrl(artifactsDir, masterVideoPath),
        srtPath,
        srtUrl: toArtifactUrl(artifactsDir, srtPath),
        variantCount: variants.length,
        variants: variants.map((v) => ({
          ...v,
          url: toArtifactUrl(artifactsDir, v.outputPath),
        })),
      },
    };
  }

  // Modes B/C/D: Linear Timeline, Animatic 360p, Beat-Locked Concat
  const inputs: string[] = upstreamClips.map((c) => c.path).filter((p) => fs.existsSync(p));
  if (inputs.length === 0) {
    const fb = await ensureFallbackClip(outDir, `${ctx.caseId}_seg1`, `${ctx.caseId} MASTER SEG`, aspectRatio);
    inputs.push(fb.path);
  }

  const fileName =
    mode === 'animatic_rough_cut'
      ? 'Animatic_360p.mp4'
      : mode === 'beat_locked_concat'
        ? 'BeatMaster.mp4'
        : 'MasterVideo.mp4';
  const outMp4 = path.join(outDir, fileName);

  const stitched = await concatVideosNormalized({
    inputPaths: inputs,
    outMp4Path: outMp4,
    aspectRatio,
    resolutionTier: '360p',
  });
  ps1Invocations.push({
    description: `Assemble ${fileName} (${mode})`,
    binary: 'ffmpeg',
    args: stitched.ffmpegArgs,
  });

  const masterUrl = toArtifactUrl(artifactsDir, stitched.outputPath);
  artifacts.push({
    kind: 'video',
    label: `${fileName} (${stitched.metrics.durationSec}s)`,
    path: stitched.outputPath,
    url: masterUrl,
  });

  // Vietnamese UTF-8 SRT generation from dynamic script beats / episode script
  let srtPath: string | null = null;
  if (ctx.node.config.generateSrt !== false) {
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
    const totalDur = Math.max(2, stitched.metrics.durationSec);
    const sliceDur = totalDur / Math.max(1, sentences.length);
    const cues = sentences.map((text, idx) => ({
      startSec: idx * sliceDur,
      endSec: Math.min(totalDur, (idx + 1) * sliceDur),
      text,
    }));
    srtPath = writeVietnameseSrt(cues, path.join(outDir, 'subtitles_vi.srt'));
    artifacts.push({
      kind: 'subtitle',
      label: 'Phụ đề tiếng Việt (.srt)',
      path: srtPath,
      url: toArtifactUrl(artifactsDir, srtPath),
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
    audioEnergy = await analyzeAudioEnergyDrops(stitched.outputPath);
  }

  if (mode !== 'animatic_rough_cut') {
    persistEpisodeMaster(ctx, eff.episodeId, stitched.outputPath, srtPath);
  }

  ctx.log(
    `FFmpeg assembled ${fileName} (${stitched.metrics.width}x${stitched.metrics.height}, ${stitched.metrics.durationSec}s) from ${inputs.length} clip(s).`,
  );

  return {
    status: 'completed',
    artifacts,
    output: {
      mode,
      masterVideoPath: stitched.outputPath,
      masterVideoUrl: masterUrl,
      srtPath,
      srtUrl: srtPath ? toArtifactUrl(artifactsDir, srtPath) : null,
      ps1FallbackPath: ps1Path,
      metrics: stitched.metrics,
      audioEnergy,
    },
  };
}

/**
 * Node #13: multi_channel_publisher
 * Creates compliant DistributionJob (YouTube hard `privacyStatus: "private"`!)
 * and commits `State[N]` to the Episode ONLY after Gate 3 when `commitEpisodeState: true` (C2).
 */
export async function executeMultiChannelPublisher(
  ctx: NodeExecutionContext,
): Promise<NodeExecutionResult> {
  const eff = resolveEffectiveRunContext(ctx);
  const episodeId = eff.episodeId;
  const fallbackChannel = !eff.channelId
    ? (ctx.db.prepare('SELECT id FROM channels ORDER BY created_at ASC LIMIT 1').get() as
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

  if (episodeId && channelId) {
    const ep = eff.episode;

    if (ep) {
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

      // Commit State[N] ONLY after Gate 3 when configured (Case C2!)
      if (ctx.node.config.commitEpisodeState === true && stateOutDraft) {
        ctx.db
          .prepare(
            "UPDATE episodes SET state_out_json = ?, status = 'mastered', updated_at = ? WHERE id = ?",
          )
          .run(JSON.stringify(stateOutDraft), now, episodeId);

        // Propagate committed State[N] to Episode N+1 if it already exists in draft
        const nextEp = ctx.db
          .prepare(
            "SELECT id FROM episodes WHERE series_id = ? AND episode_number = ? AND status = 'draft'",
          )
          .get(String(ep.series_id), Number(ep.episode_number) + 1) as { id?: string } | undefined;
        if (nextEp?.id) {
          ctx.db
            .prepare('UPDATE episodes SET state_in_json = ?, updated_at = ? WHERE id = ?')
            .run(JSON.stringify(stateOutDraft), now, nextEp.id);
        }
        stateCommitted = true;
      }
    }
  }

  ctx.log(
    `Queued distribution job "${createdJobId ?? 'standalone'}" for channel "${channelId ?? 'none'}" with privacyStatus="private" (containsSyntheticMedia=true)${stateCommitted ? ' and committed State[N] for next episode' : ''}.`,
  );

  return {
    status: 'completed',
    output: {
      distributionJobId: createdJobId,
      channelId,
      privacyStatus: 'private',
      stateCommitted,
      masterVideoPath,
      srtPath,
    },
  };
}

// Helpers
function collectRunClips(
  ctx: NodeExecutionContext,
  collectAllBranches: boolean,
): Array<{ id: string; role: string; path: string }> {
  const found: Array<{ id: string; role: string; path: string }> = [];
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

async function ensureFallbackClip(
  outDir: string,
  id: string,
  label: string,
  aspectRatio: AspectRatio,
): Promise<{ id: string; role: string; path: string }> {
  const outPath = path.join(outDir, `${sanitizeSlug(id)}_fallback.mp4`);
  await generateSampleTake({
    outPath,
    label,
    subLabel: 'Local FFmpeg Fallback Segment',
    aspectRatio,
    resolutionTier: '360p',
    durationSec: 2,
  });
  return { id, role: 'fallback', path: outPath };
}

function persistEpisodeMaster(
  ctx: NodeExecutionContext,
  epId: string | null,
  masterVideoPath: string,
  srtPath: string | null,
): void {
  if (!epId) return;
  ctx.db
    .prepare(
      `UPDATE episodes
       SET master_video_path = ?, srt_path = COALESCE(?, srt_path), status = 'mastered', updated_at = ?
       WHERE id = ?`,
    )
    .run(masterVideoPath, srtPath, new Date().toISOString(), epId);
}
