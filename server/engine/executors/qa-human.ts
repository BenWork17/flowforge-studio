import fs from 'node:fs';
import {
  validateCompliance,
  type CommercialDisclosure,
  type ContinuityAuditRubric,
  type PlatformType,
} from '@shared/index';
import { probeMedia } from '../../services/ffmpeg-service';
import { DualGoogleAiAdapter } from '../../services/gemini-adapter';
import type { NodeExecutionContext, NodeExecutionResult } from '../types';
import { resolveEffectiveRunContext } from './creative';

/**
 * Node #9: continuity_critic_gate
 * Strictly acyclic 2-branch routing (`pass` | `escalate`).
 * HONEST DRY-RUN BOUNDARY: Runs real `ffprobe` metrics; NEVER fabricates fake Vision QA scores in Dry-Run!
 */
export async function executeContinuityCriticGate(
  ctx: NodeExecutionContext,
): Promise<NodeExecutionResult> {
  const upstreamList = Object.values(ctx.upstreamOutputs);
  const genOut = upstreamList.find((o) => Array.isArray(o.clips)) ?? {};
  const clips = (genOut.clips as Array<{ id: string; path: string; lastFramePath?: string | null }>) ?? [];

  const minPassScore = Number(ctx.node.config.minPassScore ?? 7.5);
  const forceEscalate = Boolean(ctx.node.config.forceEscalate ?? false);
  const adapter = new DualGoogleAiAdapter(ctx.dataDir);
  const creds = adapter.getCredentialStatus();
  const eff = resolveEffectiveRunContext(ctx);

  const auditedClips: Array<{ clipId: string; rubric: ContinuityAuditRubric }> = [];
  let shouldEscalate = forceEscalate;

  for (const clip of clips) {
    const exists = Boolean(clip.path && fs.existsSync(clip.path));
    const ffprobeMetrics = exists ? await probeMedia(clip.path) : null;
    const technicalOk = Boolean(
      ffprobeMetrics && ffprobeMetrics.width > 0 && ffprobeMetrics.durationSec > 0,
    );
    if (!technicalOk) {
      shouldEscalate = true;
    }

    let visionScores: Record<
      'character_identity' | 'wardrobe_props' | 'lighting_palette' | 'camera_motion' | 'artifacts_text_warp',
      number
    > | null = null;
    let visionRec = '';

    if (ctx.executionMode === 'live_api' && creds.hasGeminiApiKey && clip.lastFramePath) {
      const liveAudit = await adapter.auditFramesWithVisionLive({
        framePaths: [clip.lastFramePath],
        bibleSummary: String(eff.bible?.style_token ?? `Case ${ctx.caseId}`),
        shotPrompt: clip.id,
      });
      if (liveAudit) {
        visionScores = liveAudit.scores;
        visionRec = liveAudit.recommendation;
      }
    }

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
      mode: visionScores ? 'live_gemini_vision' : 'dry_run_ffprobe_manual',
      ffprobeMetrics,
      visionScored: Boolean(visionScores),
      honestNotice: visionScores
        ? 'Điểm 5 trục được chấm trực tiếp bởi Gemini Vision từ frame trích xuất.'
        : 'Chế độ Dry-Run trung thực: chỉ chạy kiểm tra kỹ thuật ffprobe thật (KHÔNG tự bịa điểm Vision QA). Đạo diễn có thể chấm rubric 5 trục thủ công tại /bridge.',
      axes: [
        {
          key: 'character_identity',
          label: 'Nhận diện nhân vật',
          score: visionScores?.character_identity ?? null,
          maxScore: 10,
          notes: visionScores ? 'Live Gemini Vision' : 'Chưa chấm Vision (Dry-Run)',
        },
        {
          key: 'wardrobe_props',
          label: 'Trang phục & Đạo cụ',
          score: visionScores?.wardrobe_props ?? null,
          maxScore: 10,
          notes: visionScores ? 'Live Gemini Vision' : 'Chưa chấm Vision (Dry-Run)',
        },
        {
          key: 'lighting_palette',
          label: 'Ánh sáng & Bảng màu',
          score: visionScores?.lighting_palette ?? null,
          maxScore: 10,
          notes: visionScores ? 'Live Gemini Vision' : 'Chưa chấm Vision (Dry-Run)',
        },
        {
          key: 'camera_motion',
          label: 'Chuyển động Camera',
          score: visionScores?.camera_motion ?? null,
          maxScore: 10,
          notes: visionScores ? 'Live Gemini Vision' : 'Chưa chấm Vision (Dry-Run)',
        },
        {
          key: 'artifacts_text_warp',
          label: 'Lỗi biến dạng chữ / tay',
          score: visionScores?.artifacts_text_warp ?? null,
          maxScore: 10,
          notes: visionScores ? 'Live Gemini Vision' : 'Chưa chấm Vision (Dry-Run)',
        },
      ],
      overallScore,
      recommendation:
        visionRec ||
        (technicalOk
          ? 'Thông số ffprobe hợp lệ. Đủ điều kiện đi tiếp hoặc gửi đạo diễn chấm rubric 5 trục.'
          : 'Phát hiện lỗi kỹ thuật file media — chuyển nhánh escalate sang Human Gate 2.'),
      auditedAt: new Date().toISOString(),
    };

    auditedClips.push({ clipId: clip.id, rubric });
  }

  const branchTaken = shouldEscalate ? 'escalate' : 'pass';
  ctx.log(
    `Continuity Critic evaluated ${auditedClips.length} clip(s) via real ffprobe -> branch="${branchTaken}" (visionScored=${auditedClips.some((a) => a.rubric.visionScored)}).`,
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
    episodeId && ctx.executionMode === 'hybrid_flow_bridge'
      ? (
          ctx.db
            .prepare(
              `SELECT COUNT(*) AS c FROM render_takes rt
               JOIN shots s ON s.id = rt.shot_id
               WHERE s.episode_id = ? AND rt.engine_track = 'flow_ui_bridge' AND rt.status != 'rejected'`,
            )
            .get(episodeId) as { c: number }
        ).c > 0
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
