import fs from 'node:fs';
import path from 'node:path';
import {
  validateCompliance,
  type AuditKeyframeRef,
  type CommercialDisclosure,
  type ContinuityAuditRubric,
  type PlatformType,
} from '@shared/index';
import { resolveDataPaths } from '../../db/client';
import { auditRenderTakeHonest } from '../../services/ai-copilot-service';
import {
  extractThreeKeyframes,
  probeMedia,
  sanitizeSlug,
  toArtifactUrlIfWithin,
} from '../../services/ffmpeg-service';
import { DualGoogleAiAdapter } from '../../services/gemini-adapter';
import { detectEpisodeFlowUiWatermarkRisk } from '../../services/publish-service';
import type { NodeExecutionContext, NodeExecutionResult } from '../types';
import { resolveEffectiveRunContext } from './creative';

/**
 * Node #9: continuity_critic_gate
 * Strictly acyclic 2-branch routing (`pass` | `escalate`).
 * Runs 3-frame Bible-anchored Multimodal Vision QA via `auditRenderTakeHonest` whenever
 * `GEMINI_API_KEY` is configured (works in BOTH `live_api` AND `hybrid_flow_bridge`!).
 * HONEST DRY-RUN BOUNDARY: Runs real `ffprobe` + 3 real keyframes; NEVER fabricates fake Vision scores!
 */
export async function executeContinuityCriticGate(
  ctx: NodeExecutionContext,
): Promise<NodeExecutionResult> {
  const upstreamList = Object.values(ctx.upstreamOutputs);
  const genOut = upstreamList.find((o) => Array.isArray(o.clips)) ?? {};
  const clips =
    (genOut.clips as Array<{
      id: string;
      takeId?: string;
      shotId?: string;
      prompt?: string;
      path: string;
      lastFramePath?: string | null;
      trimStartSec?: number;
      trimEndSec?: number | null;
    }>) ?? [];

  const minPassScore = Number(ctx.node.config.minPassScore ?? 7.5);
  const forceEscalate = Boolean(ctx.node.config.forceEscalate ?? false);
  const adapter = new DualGoogleAiAdapter(ctx.dataDir);
  const creds = adapter.getCredentialStatus();
  const eff = resolveEffectiveRunContext(ctx);
  const { artifactsDir } = resolveDataPaths(ctx.dataDir);
  const allowLiveVision = ctx.executionMode !== 'dry_run' && creds.hasGeminiApiKey;

  // Prepare up to 3 Bible portraits for non-DB clips (e.g. api_video_generator clips)
  const biblePortraits = eff.bibleAssets
    .filter((a) => typeof a.file_path === 'string' && a.file_path && fs.existsSync(String(a.file_path)))
    .slice(0, 3)
    .map((a) => ({
      name: String(a.name ?? 'Bible Ref'),
      roleTag: a.role_tag ? String(a.role_tag) : undefined,
      path: String(a.file_path),
    }));

  const auditedClips: Array<{ clipId: string; takeId?: string; rubric: ContinuityAuditRubric }> = [];
  let shouldEscalate = forceEscalate;
  let prevClipLastFrame: string | null = null;

  for (const clip of clips) {
    // Path 1: Clip corresponds to a real `render_takes` row -> run full `auditRenderTakeHonest`!
    if (clip.takeId) {
      const existsInDb = ctx.db
        .prepare('SELECT id FROM render_takes WHERE id = ?')
        .get(clip.takeId) as { id?: string } | undefined;
      if (existsInDb?.id) {
        const rubric = await auditRenderTakeHonest(
          ctx.db,
          clip.takeId,
          { useLiveVisionIfAvailable: allowLiveVision },
          ctx.dataDir,
        );
        const technicalOk = Boolean(
          rubric.ffprobeMetrics &&
            rubric.ffprobeMetrics.width > 0 &&
            rubric.ffprobeMetrics.durationSec > 0,
        );
        if (!technicalOk) {
          shouldEscalate = true;
        }
        if (rubric.overallScore !== null && rubric.overallScore < minPassScore) {
          shouldEscalate = true;
        }
        auditedClips.push({ clipId: clip.id, takeId: clip.takeId, rubric });
        if (clip.lastFramePath && fs.existsSync(clip.lastFramePath)) {
          prevClipLastFrame = clip.lastFramePath;
        }
        continue;
      }
    }

    // Path 2: Non-DB clip (e.g. `api_video_generator` or dry-run sample)
    const exists = Boolean(clip.path && fs.existsSync(clip.path));
    const ffprobeMetrics = exists ? await probeMedia(clip.path) : null;
    const technicalOk = Boolean(
      ffprobeMetrics && ffprobeMetrics.width > 0 && ffprobeMetrics.durationSec > 0,
    );
    if (!technicalOk) {
      shouldEscalate = true;
    }

    let extractedFrames: Array<{ label: 'head' | 'mid' | 'tail'; timeSec: number; path: string }> = [];
    if (exists) {
      try {
        const kfDir = path.join(artifactsDir, 'keyframes', sanitizeSlug(`${ctx.run.id}_${clip.id}`, 'clip'));
        extractedFrames = await extractThreeKeyframes(
          clip.path,
          kfDir,
          sanitizeSlug(clip.id, 'clip'),
          clip.trimStartSec ?? 0,
          clip.trimEndSec ?? null,
        );
      } catch {
        if (clip.lastFramePath && fs.existsSync(clip.lastFramePath)) {
          extractedFrames = [
            {
              label: 'tail',
              timeSec: Math.max(0, (ffprobeMetrics?.durationSec ?? 1) - 0.1),
              path: clip.lastFramePath,
            },
          ];
        }
      }
    }

    const keyframeRefs: AuditKeyframeRef[] = extractedFrames
      .map((kf) => ({
        label: kf.label,
        timeSec: kf.timeSec,
        url: toArtifactUrlIfWithin(artifactsDir, kf.path) ?? '',
      }))
      .filter((kf) => kf.url.length > 0);

    const shotPrompt =
      (clip.prompt && clip.prompt.trim()) ||
      String(eff.episode?.title ?? `Shot ${clip.id}`);

    const visionResult =
      allowLiveVision && extractedFrames.length > 0
        ? await adapter.auditTakeMultimodal({
            takeFrames: extractedFrames,
            biblePortraits,
            prevLastFramePath: prevClipLastFrame,
            shotPrompt,
            styleToken: String(eff.bible?.style_token ?? `Case ${ctx.caseId}`),
            lightingLock: String(eff.bible?.lighting_lock ?? ''),
            shotCode: clip.id,
          })
        : null;

    const visionScores = visionResult?.scores ?? null;
    const overallScore = visionScores
      ? Math.round(
          ((visionScores.character_identity +
            visionScores.wardrobe_props +
            visionScores.lighting_palette +
            visionScores.camera_motion +
            visionScores.artifacts_text_warp) /
            5) *
            10,
        ) / 10
      : null;

    if (overallScore !== null && overallScore < minPassScore) {
      shouldEscalate = true;
    }

    const rubric: ContinuityAuditRubric = {
      mode: visionResult ? 'live_gemini_vision' : 'dry_run_ffprobe_manual',
      ffprobeMetrics,
      visionScored: Boolean(visionResult),
      honestNotice: visionResult
        ? `Điểm 5 trục được chấm trực tiếp bởi Gemini Vision (${visionResult.modelUsed}) trên ${extractedFrames.length} frame đối chiếu ${visionResult.bibleReferencesUsed} ảnh Bible.`
        : `Chế độ Dry-Run trung thực: đã trích xuất ${keyframeRefs.length} keyframe thật + kiểm tra ffprobe thật (KHÔNG tự bịa điểm Vision QA). Đạo diễn có thể chấm rubric 5 trục thủ công tại /bridge.`,
      axes: [
        {
          key: 'character_identity',
          label: 'Nhận diện nhân vật',
          score: visionScores?.character_identity ?? null,
          maxScore: 10,
          notes: visionResult ? `Gemini Vision (${visionResult.modelUsed})` : 'Chưa chấm Vision (Dry-Run)',
        },
        {
          key: 'wardrobe_props',
          label: 'Trang phục & Đạo cụ',
          score: visionScores?.wardrobe_props ?? null,
          maxScore: 10,
          notes: visionResult ? `Gemini Vision (${visionResult.modelUsed})` : 'Chưa chấm Vision (Dry-Run)',
        },
        {
          key: 'lighting_palette',
          label: 'Ánh sáng & Bảng màu',
          score: visionScores?.lighting_palette ?? null,
          maxScore: 10,
          notes: visionResult ? `Gemini Vision (${visionResult.modelUsed})` : 'Chưa chấm Vision (Dry-Run)',
        },
        {
          key: 'camera_motion',
          label: 'Chuyển động Camera',
          score: visionScores?.camera_motion ?? null,
          maxScore: 10,
          notes: visionResult ? `Gemini Vision (${visionResult.modelUsed})` : 'Chưa chấm Vision (Dry-Run)',
        },
        {
          key: 'artifacts_text_warp',
          label: 'Lỗi biến dạng chữ / tay',
          score: visionScores?.artifacts_text_warp ?? null,
          maxScore: 10,
          notes: visionResult ? `Gemini Vision (${visionResult.modelUsed})` : 'Chưa chấm Vision (Dry-Run)',
        },
      ],
      overallScore,
      recommendation:
        visionResult?.recommendation ||
        (technicalOk
          ? 'Thông số ffprobe hợp lệ. Đủ điều kiện đi tiếp hoặc gửi đạo diễn chấm rubric 5 trục.'
          : 'Phát hiện lỗi kỹ thuật file media — chuyển nhánh escalate sang Human Gate 2.'),
      defects: visionResult?.defects ?? [],
      retakeFixPrompt: visionResult?.retakeFixPrompt ?? null,
      negativePromptAdditions: visionResult?.negativePromptAdditions ?? [],
      recommendedTrimStartSec: visionResult?.recommendedTrimStartSec ?? null,
      recommendedTrimEndSec: visionResult?.recommendedTrimEndSec ?? null,
      keyframes: keyframeRefs,
      modelUsed: visionResult?.modelUsed ?? null,
      bibleReferencesUsed: visionResult?.bibleReferencesUsed ?? biblePortraits.length,
      auditedAt: new Date().toISOString(),
    };

    auditedClips.push({ clipId: clip.id, rubric });
    if (clip.lastFramePath && fs.existsSync(clip.lastFramePath)) {
      prevClipLastFrame = clip.lastFramePath;
    }
  }

  const branchTaken = shouldEscalate ? 'escalate' : 'pass';
  ctx.log(
    `Continuity Critic evaluated ${auditedClips.length} clip(s) via real ffprobe + 3-frame QA -> branch="${branchTaken}" (visionScored=${auditedClips.some((a) => a.rubric.visionScored)}).`,
  );

  return {
    status: 'completed',
    branchTaken,
    output: {
      branchTaken,
      clips,
      auditedClips,
    },
  };
}

/**
 * Node #10: human_approval_gate (G1 Fact-Check / G2 Continuity / G2 Director Cut / G3 Compliance)
 */
export async function executeHumanApprovalGate(
  ctx: NodeExecutionContext,
): Promise<NodeExecutionResult> {
  const gate = String(ctx.node.config.gate ?? 'G3_COMPLIANCE_PUBLISH');

  if (!ctx.humanResumePayload) {
    ctx.log(`Paused at Human Approval Gate (${gate}) awaiting director sign-off.`);
    return {
      status: 'paused_human',
      pauseReason: `Đang chờ đạo diễn phê duyệt cổng kiểm soát ${gate}.`,
      output: {
        gate,
        waitingForHuman: true,
      },
    };
  }

  const directParentIds = new Set(
    ctx.workflow.graph.edges.filter((e) => e.target === ctx.node.id).map((e) => e.source),
  );
  const directClips = Object.entries(ctx.upstreamOutputs)
    .filter(([nodeId]) => directParentIds.has(nodeId))
    .flatMap(([, o]) => (Array.isArray(o.clips) ? (o.clips as unknown[]) : []));
  const upstreamClips =
    directClips.length > 0
      ? directClips
      : (() => {
          const nearest = Object.values(ctx.upstreamOutputs).find((o) => Array.isArray(o.clips));
          return Array.isArray(nearest?.clips) ? (nearest.clips as unknown[]) : [];
        })();

  const pass2Strategy =
    typeof ctx.humanResumePayload.payload?.pass2Strategy === 'string'
      ? ctx.humanResumePayload.payload.pass2Strategy
      : ctx.launchParams.pass2Strategy;

  ctx.log(
    `Human Approval Gate (${gate}) approved by ${ctx.humanResumePayload.reviewer}${pass2Strategy ? ` (pass2Strategy=${String(pass2Strategy)})` : ''}.`,
  );

  return {
    status: 'completed',
    output: {
      gate,
      approved: true,
      reviewer: ctx.humanResumePayload.reviewer,
      notes: ctx.humanResumePayload.notes,
      checkedItems: ctx.humanResumePayload.checkedItems,
      ...(pass2Strategy ? { pass2Strategy } : {}),
      ...(upstreamClips.length > 0 ? { clips: upstreamClips } : {}),
    },
  };
}

/**
 * Node #12: compliance_packaging_gate
 * Runs real Jaccard N-gram Anti-Slop against SQLite episodes, FTC 16 CFR Part 465,
 * YMYL, Dual AI/Ad labels, Thumbnail <= 4 words, YT hard `private`, C5 Same-Platform Duplicate Guard,
 * and real `usesFlowUiRender` detection.
 */
export async function executeCompliancePackagingGate(
  ctx: NodeExecutionContext,
): Promise<NodeExecutionResult> {
  const eff = resolveEffectiveRunContext(ctx);
  const { episodeId, episode, seriesId } = eff;

  // Gather previous 10 episodes in same effective series for REAL Jaccard 3-gram comparison
  const previousEpisodeScripts = seriesId
    ? (ctx.db
        .prepare(
          'SELECT id, script_text FROM episodes WHERE series_id = ? AND id != ? ORDER BY episode_number DESC LIMIT 10',
        )
        .all(seriesId, episodeId ?? '') as Array<{ id: string; script_text: string }>).map(
        (r) => ({ id: r.id, scriptText: r.script_text }),
      )
    : [];

  // Gather existing distribution publish keys for C5 Same-Platform Duplicate Guard
  const existingKeys = episodeId
    ? (ctx.db
        .prepare(
          'SELECT platform_account_id, platform, language_code, episode_id FROM distribution_jobs WHERE episode_id = ?',
        )
        .all(episodeId) as Array<{
        platform_account_id: string | null;
        platform: string;
        language_code: string;
        episode_id: string;
      }>).map((r) => `${r.platform_account_id ?? r.platform}:${r.language_code}:${r.episode_id}`)
    : [];

  const isCommercial = ctx.caseId === 'C3' || Boolean(ctx.launchParams.isCommercialAd);
  const platform: PlatformType =
    ctx.caseId === 'C3'
      ? 'tiktok'
      : ctx.caseId === 'C1' || ctx.caseId === 'C4' || ctx.caseId === 'C6'
        ? 'youtube_long'
        : 'youtube_shorts';

  const disclosure: CommercialDisclosure = {
    isCommercialAd: isCommercial,
    brandContentToggle: isCommercial,
    hasAdHashtag: isCommercial,
    containsSyntheticMedia: true,
    isAigc: true,
    testimonialStyle: isCommercial ? 'honest_product_demo' : 'editorial_story',
    ymylCategory: 'none',
  };

  const upstreamValues = Object.values(ctx.upstreamOutputs);
  const upstreamScript = upstreamValues.find((o) => typeof o.scriptText === 'string');
  const scriptText = String(upstreamScript?.scriptText ?? episode?.script_text ?? '');
  const title = String(episode?.title ?? ctx.launchParams.topic ?? ctx.launchParams.productName ?? 'Video Master');
  const thumbnailText = String(episode?.thumbnail_title || 'TẬP MỚI 2026');
  const targetLanguage = String(ctx.launchParams.targetLanguage ?? 'vi-VN');

  // Detect real Google Flow UI Bridge usage (multi-hop upstream outputs OR recorded Flow Bridge takes)
  // while keeping pure dry_run FFmpeg auto-samples distinct from live Flow UI renders.
  const hasUpstreamFlowUiRender = upstreamValues.some((o) => o.usesFlowUiRender === true);
  const hasRecordedFlowUiTake =
    episodeId && ctx.executionMode !== 'dry_run'
      ? detectEpisodeFlowUiWatermarkRisk(ctx.db, episodeId)
      : false;
  const usesFlowUiRender = hasUpstreamFlowUiRender || hasRecordedFlowUiTake;

  const targetMarketVietnam =
    ctx.launchParams.targetMarketVietnam !== undefined
      ? Boolean(ctx.launchParams.targetMarketVietnam)
      : targetLanguage === 'vi-VN';

  // Notice: in C5, target language defaults to a regional account distinct from vi-VN
  const targetAccountId =
    ctx.caseId === 'C5' ? `regional_${platform}_${targetLanguage}` : undefined;

  const audit = validateCompliance({
    episodeId: episodeId ?? undefined,
    seriesId: seriesId ?? undefined,
    caseId: ctx.caseId,
    platform,
    scriptText,
    title,
    thumbnailText,
    languageCode: targetLanguage,
    regionCode: targetLanguage === 'vi-VN' ? 'VN' : 'GLOBAL',
    platformAccountId: targetAccountId,
    privacyStatus: 'private',
    commercialDisclosure: disclosure,
    usesFlowUiRender,
    targetMarketVietnam,
    centerSafeFraming: eff.centerSafeFraming,
    audioMode: eff.audioMode,
    previousEpisodeScripts,
    existingAccountPublishKeys: existingKeys,
  });

  if (episodeId) {
    ctx.db
      .prepare('UPDATE episodes SET anti_slop_report_json = ?, updated_at = ? WHERE id = ?')
      .run(
        JSON.stringify({
          originalityScore: audit.antiSlop.originalityScore,
          maxJaccardOverlapPct: audit.antiSlop.maxJaccardOverlapPct,
          comparedEpisodeIds: previousEpisodeScripts.map((p) => p.id),
          mostSimilarEpisodeId: audit.antiSlop.mostSimilarEpisodeId,
          passed: audit.passed,
          flags: audit.issues.map((i) => ({
            code: i.code,
            severity: i.severity,
            message: i.message,
            fixSuggestion: i.fixHint,
          })),
        }),
        new Date().toISOString(),
        episodeId,
      );
  }

  ctx.log(
    `Compliance audit ${audit.passed ? 'PASSED' : 'BLOCKED'}: originality=${audit.antiSlop.originalityScore}%, overlap=${audit.antiSlop.maxJaccardOverlapPct}%, usesFlowUiRender=${usesFlowUiRender}, privacyStatus="${audit.enforcedPrivacyStatus}".`,
  );

  if (!audit.passed) {
    return {
      status: 'failed',
      errorMessage: `Compliance Gate blocked release: ${audit.flags.blockedReasons.join(' | ')}`,
      output: { audit },
    };
  }

  return {
    status: 'completed',
    output: {
      passed: true,
      usesFlowUiRender,
      enforcedPrivacyStatus: audit.enforcedPrivacyStatus,
      commercialDisclosure: disclosure,
      complianceFlags: audit.flags,
      antiSlop: audit.antiSlop,
      warnings: audit.flags.warnings,
    },
  };
}
