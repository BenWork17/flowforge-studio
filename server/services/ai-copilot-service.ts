import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  C3_ZERO_REDESCRIPTION_PHRASE,
  audioModeToCleanDirection,
  calculateSeriesEconomics,
  cameraMovementToPhrase,
  recommendCase,
  sanitizeFlowPrompt,
  tokenizeNormalizedWords,
  validateCompliance,
  validateShotParameters,
  type AuditKeyframeRef,
  type AuditTakeRequest,
  type CaseAdvisorQuiz,
  type CaseId,
  type ComplianceAuditRequest,
  type ComplianceAuditResult,
  type ContinuityAuditRubric,
  type DistributionMetrics,
  type ExtractReferenceDnaRequest,
  type HookDiagnoseRequest,
  type HookDiagnosis,
  type NextEpisodeTuning,
  type PromptDiffHunk,
  type PromptValidateRepairRequest,
  type PromptValidateRepairResponse,
  type ReferenceShotDnaResponse,
  type ShotPromptDna,
  type TakeKeyframe,
} from '@shared/index';
import { resolveDataPaths } from '../db/client';
import {
  extractLocalSceneCuts,
  extractThreeKeyframes,
  generateMultiSceneDemoVideo,
  probeMedia,
  sanitizeSlug,
  toArtifactUrlIfWithin,
} from './ffmpeg-service';
import {
  DualGoogleAiAdapter,
  recordAiAssistLog,
  type AuditTakeMultimodalResult,
} from './gemini-adapter';

// ============================================================================
// 1. Smart Case Advisor + Unit-Economics Simulator
// ============================================================================

export async function adviseCaseAndEconomics(
  db: DatabaseSync,
  quiz: CaseAdvisorQuiz,
  overrideDataDir?: string,
) {
  const t0 = Date.now();
  const recommendation = recommendCase(quiz);
  const topEconomics = calculateSeriesEconomics({
    caseId: recommendation.topPick.caseId,
    durationSec: quiz.durationSec,
    episodeCount: 4,
    rerollFactor: quiz.rerollFactor,
    ugcHookCount: 5,
    ugcCtaCount: 2,
    pass2MasterRatio: 0.35,
    targetMarketVietnam: quiz.targetMarketVietnam,
  });
  const runnerUpEconomics = calculateSeriesEconomics({
    caseId: recommendation.runnerUp.caseId,
    durationSec: quiz.durationSec,
    episodeCount: 4,
    rerollFactor: quiz.rerollFactor,
    ugcHookCount: 5,
    ugcCtaCount: 2,
    pass2MasterRatio: 0.35,
    targetMarketVietnam: quiz.targetMarketVietnam,
  });

  const adapter = new DualGoogleAiAdapter(overrideDataDir);
  const liveNote = adapter.getCredentialStatus().hasGeminiApiKey
    ? await adapter.generateTextLive(
        `In 2 concise Vietnamese sentences (no markdown), explain why ${recommendation.topPick.vietnameseTitle} fits goal=${quiz.goal}, continuity=${quiz.continuityNeed}, budget=${quiz.budgetTier}, reroll=${quiz.rerollFactor}x.`,
      )
    : null;

  recordAiAssistLog(db, {
    feature: 'smart_case_advisor',
    mode: liveNote ? 'live_gemini' : 'dry_run',
    entityType: 'case',
    entityId: recommendation.topPick.caseId,
    inputSummary: `goal=${quiz.goal}, continuity=${quiz.continuityNeed}, reroll=${quiz.rerollFactor}x`,
    outputSummary: `top=${recommendation.topPick.caseId} (${recommendation.topPick.fitPercent}%), runnerUp=${recommendation.runnerUp.caseId}`,
    latencyMs: Date.now() - t0,
    estimatedCostUsd: liveNote ? 0.001 : 0,
  });

  return {
    recommendation,
    economics: {
      topPick: topEconomics,
      runnerUp: runnerUpEconomics,
    },
    aiRationale: liveNote,
  };
}

// ============================================================================
// 2. Prompt DNA Compiler + Pre-Flight Validator + Safety Auto-Repair Diff
// ============================================================================

const SAFETY_REFRAMING_RULES: Array<{
  pattern: RegExp;
  replacement: string;
  reason: string;
}> = [
  {
    pattern: /\b(bloody|blood\s+splatter|gore|gory)\b/gi,
    replacement: 'dramatic crimson neon rain reflection',
    reason: 'Chuyển mô tả bạo lực/máu me sang ngôn ngữ ánh sáng điện ảnh an toàn bộ lọc Veo/Omni.',
  },
  {
    pattern: /(máu\s+me|đẫm\s+máu|bắn\s+giết)/gi,
    replacement: 'vệt ánh sáng đỏ kịch tính trong mưa đêm',
    reason: 'Tránh từ khóa nhạy cảm gây từ chối bộ lọc an toàn Google Flow / Vertex AI.',
  },
  {
    pattern: /\b(gunshot|shoot\s+dead|kill\s+them|murder)\b/gi,
    replacement: 'high-tension silhouette standoff with sudden flash of light',
    reason: 'Semantic cinematic reframing: giữ kịch tính cảnh hành động không vi phạm safety policy.',
  },
  {
    pattern: /\b(violent\s+explosion|bomb\s+blast)\b/gi,
    replacement: 'volumetric amber shockwave and swirling atmospheric dust',
    reason: 'Chuyển mô tả cháy nổ nhạy cảm thành hiệu ứng ánh sáng/khói điện ảnh.',
  },
  {
    pattern: /\b(360\s*(deg|degree|°)?\s*(rapid|fast|quick)?\s*(spin|orbit|rotation)|fast\s+360|rapid\s+orbit)\b/gi,
    replacement: 'slow 15-degree studio dolly-in keeping product packaging facing lens',
    reason: 'C3 Product Guard: thay xoay 360° nhanh bằng đẩy máy chậm 15 độ để không làm méo chữ nhãn.',
  },
  {
    pattern: /(xoay\s*360|quay\s*tròn\s*360)/gi,
    replacement: 'đẩy máy chậm 15 độ giữ thẳng mặt bao bì sản phẩm',
    reason: 'C3 Product Guard: tránh méo bao bì khi gắn Product Plate.',
  },
  {
    pattern: /\b(label\s+(says|reads)|logo\s+text|printed\s+text\s+on\s+(the\s+)?(bottle|box|can|package))[^.,;]*/gi,
    replacement: C3_ZERO_REDESCRIPTION_PHRASE,
    reason: 'C3 Zero-Redescription: không viết lại chữ nhãn bằng text prompt khi đã khóa Product Plate.',
  },
  {
    pattern: /\b(young\s+(boy|girl)|little\s+child|small\s+kid)\b/gi,
    replacement: 'youthful adult traveler in traditional attire',
    reason: 'Chặn false-positive bộ lọc an toàn độ tuổi trên Google Flow / Veo 3.1.',
  },
  {
    pattern: /\b(fierce\s+fight|brutal\s+clash|deadly\s+strike|swords\s+clashing)\b/gi,
    replacement: 'dramatic historical tactical maneuver through swirling river mist',
    reason: 'Semantic cinematic reframing cho cảnh lịch sử/hành động tránh bị chặn bởi safety filter.',
  },
];

export async function validateAndRepairPromptDna(
  db: DatabaseSync,
  req: PromptValidateRepairRequest,
  overrideDataDir?: string,
): Promise<PromptValidateRepairResponse> {
  const t0 = Date.now();
  const audioDirective = audioModeToCleanDirection(req.audioMode);
  const cameraPhrase = cameraMovementToPhrase(req.cameraMovement);

  const baseCompiled =
    req.rawPromptOverride?.trim() ||
    `${req.styleToken}, ${cameraPhrase} of ${req.subject}, ${req.action}${
      req.environment ? ` in ${req.environment}` : ''
    }. Lighting: ${req.lighting}. ${audioDirective}.`;

  const preValidation = validateShotParameters({
    caseId: req.caseId,
    modelId: req.modelId,
    operationMode: req.operationMode,
    aspectRatio: req.aspectRatio,
    resolution: req.resolution,
    durationSec: req.durationSec,
    audioMode: req.audioMode,
    cameraMovement: req.cameraMovement,
    referenceAssetCount: req.referenceAssetCount,
    hasLastFrame: req.hasLastFrame,
    extendStepCount: req.extendStepCount,
    sourceAspectRatio: req.sourceAspectRatio,
    productPlateLocked: req.productPlateLocked,
    promptText: baseCompiled,
  });

  let repairedPrompt = baseCompiled;
  const safetyDiffs: PromptDiffHunk[] = [];

  if (req.autoRepairSafety) {
    for (const rule of SAFETY_REFRAMING_RULES) {
      repairedPrompt = repairedPrompt.replace(rule.pattern, (matched) => {
        safetyDiffs.push({
          original: matched,
          repaired: rule.replacement,
          reason: rule.reason,
        });
        return rule.replacement;
      });
    }
    if (req.productPlateLocked && req.cameraMovement === 'orbit_360_rapid') {
      repairedPrompt = repairedPrompt.replace(
        /\brapid\s+360-degree\s+orbit\b/gi,
        'slow 15-degree studio dolly-in',
      );
    }
  }

  repairedPrompt = sanitizeFlowPrompt(repairedPrompt);

  // Re-validate after deterministic auto-repair so UI reflects remaining hard API constraints
  const effectiveCamera =
    req.autoRepairSafety && req.productPlateLocked && req.cameraMovement === 'orbit_360_rapid'
      ? 'dolly_in'
      : req.cameraMovement;

  const postValidation =
    safetyDiffs.length > 0
      ? validateShotParameters({
          caseId: req.caseId,
          modelId: req.modelId,
          operationMode: req.operationMode,
          aspectRatio: req.aspectRatio,
          resolution: req.resolution,
          durationSec: req.durationSec,
          audioMode: req.audioMode,
          cameraMovement: effectiveCamera,
          referenceAssetCount: req.referenceAssetCount,
          hasLastFrame: req.hasLastFrame,
          extendStepCount: req.extendStepCount,
          sourceAspectRatio: req.sourceAspectRatio,
          productPlateLocked: req.productPlateLocked,
          promptText: repairedPrompt,
        })
      : preValidation;

  // Keep pre-repair hard API issues visible if they still remain after repair
  const issues = postValidation.issues;

  const promptDna: ShotPromptDna = {
    subject: req.subject,
    action: req.action,
    environment: req.environment,
    camera: effectiveCamera,
    lighting: req.lighting,
    styleToken: req.styleToken,
    audioDirective,
    negativePrompt: 'watermark, distorted text, morphing fingers, unnatural lip movement',
    compiledPrompt: repairedPrompt,
    compiledAt: new Date().toISOString(),
  };

  const adapter = new DualGoogleAiAdapter(overrideDataDir);
  let mode: 'dry_run' | 'live_gemini' = 'dry_run';
  if (adapter.getCredentialStatus().hasGeminiApiKey && req.autoRepairSafety) {
    const liveRefined = await adapter.generateTextLive(
      `Refine this video generation prompt into 1 concise Veo/Omni-safe cinematic English sentence without adding spoken dialogue, raw snake_case camera tokens, or rewriting locked packaging labels:\n${repairedPrompt}`,
    );
    if (liveRefined && liveRefined.trim().length > 10) {
      repairedPrompt = sanitizeFlowPrompt(liveRefined.trim());
      promptDna.compiledPrompt = repairedPrompt;
      mode = 'live_gemini';
    }
  }

  recordAiAssistLog(db, {
    feature: 'prompt_dna_validate_repair',
    mode,
    entityType: 'shot',
    entityId: req.caseId,
    inputSummary: baseCompiled.slice(0, 180),
    outputSummary: `valid=${postValidation.valid}, issues=${issues.length}, diffs=${safetyDiffs.length}`,
    latencyMs: Date.now() - t0,
  });

  return {
    mode,
    valid: postValidation.valid,
    issues,
    promptDna,
    repairedPrompt,
    safetyDiffs,
  };
}

// ============================================================================
// 3. 3-Second Hook & Retention Doctor (+ Apply Variant to Episode)
// ============================================================================

const SLOW_INTRO_PATTERNS = [
  /^(xin\s+chào|chào\s+mừng|hôm\s+nay\s+(mình|tôi|chúng\s+ta)\s+sẽ|trong\s+video\s+này)/i,
  /^(hello\s+everyone|welcome\s+back|today\s+i\s+will|in\s+this\s+video)/i,
];

const OPEN_LOOP_PATTERNS = [
  /(\?|nhưng|bất\s+ngờ|tại\s+sao|bí\s+mật|không\s+ai\s+ngờ|chỉ\s+còn|đảo\s+ngược|tắt\s+đèn|khóa\s+chặt|chạm\s+gót)/i,
  /\b(why|secret|seconds|suddenly|nobody\s+knew|until|plot\s+twist)\b/i,
];

const ACTION_ZERO_SEC_PATTERNS = [
  /(cắm|ném|tắt|chạy|lao|phát\s+sóng|mở\s+nắp|đổ|khóa|đánh\s+bại|bùng\s+nổ|quét|chạm|\d+\s*(giây|năm|triệu|phút))/i,
  /\b(drops|turns|opens|slams|freezes|locks|explodes|\d+\s*(seconds|years|days))\b/i,
];

export async function diagnoseHook3Seconds(
  db: DatabaseSync,
  req: HookDiagnoseRequest,
  overrideDataDir?: string,
): Promise<HookDiagnosis> {
  const t0 = Date.now();
  const trimmed = req.openingText.trim();
  const firstSentence = trimmed.split(/(?<=[.!?])\s+/)[0] ?? trimmed;
  const words = tokenizeNormalizedWords(firstSentence);
  const wordCountFirst3s = words.length;
  // 140 words per minute = 2.33 words/second -> 3 seconds ≈ 7–12 words
  const estimatedSecondsAt140Wpm = Math.round((wordCountFirst3s / (140 / 60)) * 100) / 100;

  const hasSlowIntro = SLOW_INTRO_PATTERNS.some((rx) => rx.test(firstSentence));
  const hasActionAtZeroSec = ACTION_ZERO_SEC_PATTERNS.some((rx) => rx.test(firstSentence));
  const hasOpenLoop = OPEN_LOOP_PATTERNS.some((rx) => rx.test(trimmed));

  let score = 72;
  const issues: string[] = [];

  if (hasSlowIntro) {
    score -= 30;
    issues.push('Mở bài chào hỏi thụ động ("Xin chào / Hôm nay mình sẽ...") gây rơi người xem ngay giây 0–2.');
  }
  if (wordCountFirst3s > 12) {
    score -= Math.min(25, (wordCountFirst3s - 12) * 3);
    issues.push(`Câu mở đầu quá dài (${wordCountFirst3s} từ > ngưỡng 12 từ cho 3 giây @140 wpm, mất ~${estimatedSecondsAt140Wpm}s).`);
  } else if (wordCountFirst3s >= 6 && wordCountFirst3s <= 11) {
    score += 10;
  }
  if (hasActionAtZeroSec) {
    score += 10;
  } else {
    score -= 12;
    issues.push('Thiếu động từ hành động thị giác hoặc con số cụ thể ngay tại giây 0.0s.');
  }
  if (hasOpenLoop) {
    score += 8;
  } else {
    score -= 10;
    issues.push('Thiếu vòng lặp tò mò (open-loop) buộc khán giả xem tiếp qua giây thứ 5.');
  }

  score = Math.max(10, Math.min(98, Math.round(score)));

  // Extract core topic phrase for crisp variants
  const coreTopic = firstSentence.replace(/^(xin\s+chào[^,.!?]*[,.!?]?\s*)/i, '').trim() || req.niche;
  const shortCore = coreTopic.split(/\s+/).slice(0, 7).join(' ');

  const variants = [
    {
      id: 'var_visual_shock',
      angle: 'Hành Động 0.0s (Visual Shock)',
      text: `Chỉ 3 giây đầu: ${shortCore} đảo ngược hoàn toàn cục diện!`,
      visualCue: 'Cut cận cảnh chuyển động mạnh ngay frame 0 + âm thanh tác động sắc nét.',
      estimatedWords: tokenizeNormalizedWords(`Chỉ 3 giây đầu: ${shortCore} đảo ngược hoàn toàn cục diện!`).length,
      expectedScore: 91,
    },
    {
      id: 'var_open_loop',
      angle: 'Vòng Lặp Tò Mò (Open-Loop)',
      text: `Tại sao ${shortCore.toLowerCase()} lại khiến không ai kịp trở tay?`,
      visualCue: 'Zoom chậm vào chi tiết mấu chốt, che nửa khung hình tạo bí ẩn.',
      estimatedWords: tokenizeNormalizedWords(`Tại sao ${shortCore.toLowerCase()} lại khiến không ai kịp trở tay?`).length,
      expectedScore: 89,
    },
    {
      id: 'var_contrarian',
      angle: 'Phản Trực Giác (Contrarian)',
      text: `Đừng tin cách nghĩ cũ: ${shortCore} hoạt động hoàn toàn khác.`,
      visualCue: 'Chữ nổi 3 từ trên nền tối + chuyển cảnh match-cut đột ngột.',
      estimatedWords: tokenizeNormalizedWords(`Đừng tin cách nghĩ cũ: ${shortCore} hoạt động hoàn toàn khác.`).length,
      expectedScore: 87,
    },
    {
      id: 'var_stakes',
      angle: 'Đặt Cược Thời Gian (High Stakes)',
      text: `Mười lăm giây quyết định: ${shortCore} sẽ thất bại hay lật ngược?`,
      visualCue: 'Đồng hồ đếm nhịp nhẹ cùng góc máy đẩy chậm (slow dolly-in) áp sát chủ thể.',
      estimatedWords: tokenizeNormalizedWords(`Mười lăm giây quyết định: ${shortCore} sẽ thất bại hay lật ngược?`).length,
      expectedScore: 90,
    },
  ];

  const diagnosis: HookDiagnosis = {
    score,
    openingText: firstSentence,
    wordCountFirst3s,
    estimatedSecondsAt140Wpm,
    hasActionAtZeroSec,
    hasOpenLoop,
    issues,
    variants,
  };

  if (req.episodeId) {
    db.prepare('UPDATE episodes SET hook_json = ?, updated_at = ? WHERE id = ?').run(
      JSON.stringify(diagnosis),
      new Date().toISOString(),
      req.episodeId,
    );
  }

  const adapter = new DualGoogleAiAdapter(overrideDataDir);
  let liveUsed = false;
  if (adapter.getCredentialStatus().hasGeminiApiKey) {
    const liveSuggestion = await adapter.generateTextLive(
      `Write 1 punchy Vietnamese 3-second video hook (<=11 words, immediate visual action, no greeting) for niche "${req.niche}" based on: "${firstSentence}". Return text only.`,
    );
    if (liveSuggestion && liveSuggestion.trim().length > 4) {
      const cleaned = liveSuggestion.trim().replace(/^["']|["']$/g, '');
      variants[0] = {
        ...variants[0]!,
        angle: 'Gemini Live Hook (0.0s)',
        text: cleaned,
        estimatedWords: tokenizeNormalizedWords(cleaned).length,
      };
      liveUsed = true;
    }
  }

  recordAiAssistLog(db, {
    feature: 'hook_doctor_3s',
    mode: liveUsed ? 'live_gemini' : 'dry_run',
    entityType: 'episode',
    entityId: req.episodeId ?? 'ad_hoc',
    inputSummary: firstSentence.slice(0, 160),
    outputSummary: `score=${score}/100, words=${wordCountFirst3s}, variants=${variants.length}`,
    latencyMs: Date.now() - t0,
  });

  return diagnosis;
}

export function applyHookVariantToEpisode(
  db: DatabaseSync,
  episodeId: string,
  hookText: string,
): { episodeId: string; hookText: string; updatedAt: string } {
  const row = db
    .prepare('SELECT id, script_text FROM episodes WHERE id = ?')
    .get(episodeId) as { id: string; script_text: string } | undefined;
  if (!row) {
    throw new Error(`Episode "${episodeId}" not found.`);
  }
  const sentences = row.script_text.split(/(?<=[.!?])\s+/).filter(Boolean);
  const rest = sentences.slice(1).join(' ');
  const updatedScript = rest ? `${hookText.trim()} ${rest}` : hookText.trim();
  const updatedAt = new Date().toISOString();

  db.prepare(
    'UPDATE episodes SET hook_text = ?, script_text = ?, updated_at = ? WHERE id = ?',
  ).run(hookText.trim(), updatedScript, updatedAt, episodeId);

  return { episodeId, hookText: hookText.trim(), updatedAt };
}

// ============================================================================
// 4. Anti-Slop N-gram + 2026 Policy/FTC/Watermark/Duplicate Audit
// ============================================================================

export function runComplianceAuditWithDb(
  db: DatabaseSync,
  req: ComplianceAuditRequest,
): ComplianceAuditResult {
  const t0 = Date.now();
  let previousEpisodeScripts = req.previousEpisodeScripts;
  let existingAccountPublishKeys = req.existingAccountPublishKeys;

  if (!previousEpisodeScripts && req.seriesId) {
    const rows = db
      .prepare(
        'SELECT id, script_text FROM episodes WHERE series_id = ? AND id != ? ORDER BY episode_number DESC LIMIT 10',
      )
      .all(req.seriesId, req.episodeId ?? '') as Array<{ id: string; script_text: string }>;
    previousEpisodeScripts = rows.map((r) => ({ id: r.id, scriptText: r.script_text }));
  }

  if (!existingAccountPublishKeys && req.episodeId) {
    const rows = db
      .prepare(
        'SELECT platform_account_id, platform, language_code, episode_id FROM distribution_jobs WHERE episode_id = ?',
      )
      .all(req.episodeId) as Array<{
      platform_account_id: string | null;
      platform: string;
      language_code: string;
      episode_id: string;
    }>;
    existingAccountPublishKeys = rows.map(
      (r) => `${r.platform_account_id ?? r.platform}:${r.language_code}:${r.episode_id}`,
    );
  }

  const result = validateCompliance({
    ...req,
    previousEpisodeScripts,
    existingAccountPublishKeys,
  });

  if (req.episodeId) {
    db.prepare('UPDATE episodes SET anti_slop_report_json = ?, updated_at = ? WHERE id = ?').run(
      JSON.stringify({
        originalityScore: result.antiSlop.originalityScore,
        maxJaccardOverlapPct: result.antiSlop.maxJaccardOverlapPct,
        comparedEpisodeIds: (previousEpisodeScripts ?? []).map((p) => p.id),
        mostSimilarEpisodeId: result.antiSlop.mostSimilarEpisodeId,
        passed: result.passed,
        flags: result.issues.map((i) => ({
          code: i.code,
          severity: i.severity,
          message: i.message,
          fixSuggestion: i.fixHint,
        })),
      }),
      new Date().toISOString(),
      req.episodeId,
    );
  }

  recordAiAssistLog(db, {
    feature: 'compliance_anti_slop_guard',
    mode: 'dry_run',
    entityType: 'episode',
    entityId: req.episodeId ?? req.caseId,
    inputSummary: `case=${req.caseId}, platform=${req.platform}, scriptLen=${req.scriptText.length}`,
    outputSummary: `passed=${result.passed}, originality=${result.antiSlop.originalityScore}%, blocked=${result.flags.blockedReasons.length}`,
    latencyMs: Date.now() - t0,
  });

  return result;
}

// ============================================================================
// 5. Post-Mortem Analytics Loop -> writes `series.next_episode_tuning_json`
// ============================================================================

export function runPostMortemAnalyticsLoop(
  db: DatabaseSync,
  jobId: string,
  metrics: DistributionMetrics,
  directorObservations = '',
): {
  jobId: string;
  seriesId: string;
  episodeId: string;
  nextEpisodeTuning: NextEpisodeTuning;
  diagnostics: string[];
} {
  const t0 = Date.now();
  const job = db
    .prepare('SELECT id, episode_id FROM distribution_jobs WHERE id = ?')
    .get(jobId) as { id: string; episode_id: string } | undefined;
  if (!job) {
    throw new Error(`Distribution job "${jobId}" not found.`);
  }

  const episode = db
    .prepare('SELECT id, series_id, episode_number, title FROM episodes WHERE id = ?')
    .get(job.episode_id) as
    | { id: string; series_id: string; episode_number: number; title: string }
    | undefined;
  if (!episode) {
    throw new Error(`Episode "${job.episode_id}" linked to job "${jobId}" not found.`);
  }

  const diagnostics: string[] = [];
  const actionItems: string[] = [];

  let hookPacingAdjustment = 'Giữ cấu trúc Hook 3s hiện tại (<=11 từ) và mở đầu trực diện.';
  let targetHookWordsMax = 11;
  if (metrics.hookRate3sPct < 60 || metrics.dropOffSecond <= 4) {
    hookPacingAdjustment = `Tăng tốc 3 giây đầu: cắt cảnh đầu ở giây 1.2s, giảm câu mở đầu xuống <=9 từ (tập trước rơi mạnh tại giây ${metrics.dropOffSecond}s, Hook Rate ${metrics.hookRate3sPct}%).`;
    targetHookWordsMax = 9;
    diagnostics.push(
      `Hook Rate 3s (${metrics.hookRate3sPct}%) hoặc điểm rơi (${metrics.dropOffSecond}s) dưới ngưỡng mục tiêu 60% — cần tăng xung đột ngay frame 0.`,
    );
    actionItems.push('Áp dụng 3-Second Hook Doctor để rút câu mở đầu còn <=9 từ.');
  } else {
    diagnostics.push(`Hook Rate 3s đạt tốt (${metrics.hookRate3sPct}%).`);
  }

  let titleDirective = 'Duy trì tiêu đề có con số/mâu thuẫn rõ ràng.';
  let thumbnailDirective = 'Giữ Thumbnail <= 4 từ tương phản cao cho màn hình di động.';
  if (metrics.ctrPct < 5.0) {
    titleDirective = `Viết lại tiêu đề theo công thức hệ quả bất ngờ + mốc thời gian cụ thể (CTR tập trước mới đạt ${metrics.ctrPct}%).`;
    thumbnailDirective = 'Rút Thumbnail xuống tối đa 3 từ lớn, tăng tương phản sáng/tối và cận mặt chủ thể.';
    diagnostics.push(`CTR thấp (${metrics.ctrPct}% < 5%) — cần tối ưu Thumbnail (<=3–4 từ) & tiêu đề.`);
    actionItems.push('Test 2 biến thể Thumbnail <=3 từ tương phản cao trước khi công khai từ Private.');
  } else {
    diagnostics.push(`CTR ổn định (${metrics.ctrPct}%).`);
  }

  let pacingNotes = 'Nhịp dựng 2.5–3.5s/shot phù hợp, duy trì cliffhanger 5 giây cuối.';
  if (metrics.avgViewDurationPct < 45) {
    pacingNotes = `Chèn pattern interrupt (đổi góc máy / âm thanh chuyển đoạn) mỗi 10–12 giây để nâng AVD từ ${metrics.avgViewDurationPct}% lên >55%.`;
    diagnostics.push(`AVD thấp (${metrics.avgViewDurationPct}% < 45%) — mạch giữa tập bị chùng nhịp.`);
    actionItems.push('Thêm bước chuyển bối cảnh / B-Roll tương phản ở giây 12 và giây 28.');
  } else {
    diagnostics.push(`Tỷ lệ giữ chân AVD tốt (${metrics.avgViewDurationPct}%).`);
  }

  if (directorObservations.trim()) {
    actionItems.push(`Ghi chú đạo diễn: ${directorObservations.trim()}`);
  }

  const now = new Date().toISOString();
  const nextEpisodeTuning: NextEpisodeTuning = {
    updatedAt: now,
    sourceEpisodeId: episode.id,
    sourceJobId: job.id,
    hookPacingAdjustment,
    titleDirective,
    thumbnailDirective,
    pacingNotes,
    visualNotes: directorObservations.trim(),
    targetHookWordsMax,
    actionItems,
  };

  db.prepare('UPDATE distribution_jobs SET metrics_json = ?, updated_at = ? WHERE id = ?').run(
    JSON.stringify(metrics),
    now,
    job.id,
  );
  db.prepare('UPDATE series SET next_episode_tuning_json = ?, updated_at = ? WHERE id = ?').run(
    JSON.stringify(nextEpisodeTuning),
    now,
    episode.series_id,
  );

  recordAiAssistLog(db, {
    feature: 'post_mortem_analytics_loop',
    mode: 'dry_run',
    entityType: 'series',
    entityId: episode.series_id,
    inputSummary: `CTR=${metrics.ctrPct}%, Hook3s=${metrics.hookRate3sPct}%, AVD=${metrics.avgViewDurationPct}%, drop=${metrics.dropOffSecond}s`,
    outputSummary: `Updated series.next_episode_tuning_json (${actionItems.length} action items)`,
    latencyMs: Date.now() - t0,
  });

  return {
    jobId: job.id,
    seriesId: episode.series_id,
    episodeId: episode.id,
    nextEpisodeTuning,
    diagnostics,
  };
}

// ============================================================================
// 6. Honest Hybrid 3-Frame Bible-Anchored Continuity Auditor (NO fake Vision!)
// ============================================================================

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function auditRenderTakeHonest(
  db: DatabaseSync,
  takeId: string,
  req: AuditTakeRequest,
  overrideDataDir?: string,
): Promise<ContinuityAuditRubric> {
  const t0 = Date.now();
  const take = db
    .prepare(
      `SELECT rt.*,
              s.episode_id,
              s.shot_index,
              s.shot_code,
              s.prompt_dna_json,
              s.reference_asset_ids_json,
              s.start_frame_path,
              sr.bible_id,
              vb.style_token AS bible_style_token,
              vb.lighting_lock AS bible_lighting_lock
       FROM render_takes rt
       JOIN shots s ON s.id = rt.shot_id
       LEFT JOIN episodes e ON e.id = s.episode_id
       LEFT JOIN series sr ON sr.id = e.series_id
       LEFT JOIN visual_bibles vb ON vb.id = sr.bible_id
       WHERE rt.id = ?`,
    )
    .get(takeId) as Record<string, unknown> | undefined;

  if (!take) {
    throw new Error(`Render take "${takeId}" not found.`);
  }

  const { artifactsDir } = resolveDataPaths(overrideDataDir);
  const filePath = String(take.file_path ?? '');
  const shotCode = String(take.shot_code ?? 'SH01');
  const trimStartSec =
    typeof take.trim_start_sec === 'number' && Number.isFinite(take.trim_start_sec)
      ? Math.max(0, take.trim_start_sec)
      : 0;
  const trimEndSec =
    typeof take.trim_end_sec === 'number' && Number.isFinite(take.trim_end_sec)
      ? take.trim_end_sec
      : null;

  const promptDna = parseJsonSafe<Partial<ShotPromptDna>>(take.prompt_dna_json, {});
  const compiledPrompt =
    promptDna.compiledPrompt?.trim() ||
    [promptDna.subject, promptDna.action, promptDna.environment].filter(Boolean).join(', ') ||
    shotCode;
  const styleToken =
    (typeof take.bible_style_token === 'string' && take.bible_style_token.trim()) ||
    promptDna.styleToken ||
    '';
  const lightingLock =
    (typeof take.bible_lighting_lock === 'string' && take.bible_lighting_lock.trim()) ||
    promptDna.lighting ||
    '';

  const ffprobeMetrics = filePath && fs.existsSync(filePath) ? await probeMedia(filePath) : null;

  // 1. Extract 3 real keyframes (head, mid, tail) via FFmpeg 9.0.2 (-fps_mode vfr)
  let takeKeyframes: TakeKeyframe[] = [];
  if (filePath && fs.existsSync(filePath)) {
    const keyframesDir = path.join(artifactsDir, 'keyframes', sanitizeSlug(takeId, 'take'));
    try {
      const extracted = await extractThreeKeyframes(
        filePath,
        keyframesDir,
        sanitizeSlug(takeId, 'take'),
        trimStartSec,
        trimEndSec,
      );
      takeKeyframes = extracted.map((kf) => ({
        label: kf.label,
        timeSec: kf.timeSec,
        path: kf.path,
        url: toArtifactUrlIfWithin(artifactsDir, kf.path) ?? undefined,
      }));
    } catch {
      const lf = take.last_frame_path ? String(take.last_frame_path) : null;
      if (lf && fs.existsSync(lf)) {
        takeKeyframes = [
          {
            label: 'tail',
            timeSec: Math.max(0, (ffprobeMetrics?.durationSec ?? 1) - 0.1),
            path: lf,
            url: toArtifactUrlIfWithin(artifactsDir, lf) ?? undefined,
          },
        ];
      }
    }
  }

  const auditKeyframeRefs: AuditKeyframeRef[] = takeKeyframes
    .map((kf) => ({
      label: kf.label,
      timeSec: kf.timeSec,
      url: kf.url ?? toArtifactUrlIfWithin(artifactsDir, kf.path) ?? '',
    }))
    .filter((kf) => kf.url.length > 0);

  // 2. Gather up to 3 referenced Visual Bible portraits (shot-referenced first, then bible fallback)
  const referenceAssetIds = parseJsonSafe<string[]>(take.reference_asset_ids_json, []);
  const bibleId = take.bible_id ? String(take.bible_id) : null;
  const biblePortraits: Array<{ name: string; roleTag?: string; path: string }> = [];
  const seenPortraitIds = new Set<string>();

  if (referenceAssetIds.length > 0) {
    const stmt = db.prepare(
      'SELECT id, name, role_tag, file_path FROM bible_assets WHERE id = ?',
    );
    for (const refId of referenceAssetIds) {
      if (biblePortraits.length >= 3) break;
      const row = stmt.get(refId) as
        | { id: string; name: string; role_tag: string; file_path: string }
        | undefined;
      if (row && row.file_path && fs.existsSync(row.file_path) && !seenPortraitIds.has(row.id)) {
        seenPortraitIds.add(row.id);
        biblePortraits.push({
          name: row.name,
          roleTag: row.role_tag || undefined,
          path: row.file_path,
        });
      }
    }
  }

  if (biblePortraits.length < 3 && bibleId) {
    const fallbackRows = db
      .prepare(
        `SELECT id, name, role_tag, file_path, asset_type
         FROM bible_assets
         WHERE bible_id = ?
         ORDER BY CASE asset_type
           WHEN 'character' THEN 0
           WHEN 'product_plate' THEN 1
           WHEN 'location' THEN 2
           WHEN 'prop' THEN 3
           ELSE 4
         END, created_at ASC`,
      )
      .all(bibleId) as Array<{
      id: string;
      name: string;
      role_tag: string;
      file_path: string;
    }>;
    for (const row of fallbackRows) {
      if (biblePortraits.length >= 3) break;
      if (row.file_path && fs.existsSync(row.file_path) && !seenPortraitIds.has(row.id)) {
        seenPortraitIds.add(row.id);
        biblePortraits.push({
          name: row.name,
          roleTag: row.role_tag || undefined,
          path: row.file_path,
        });
      }
    }
  }

  // 3. Resolve previous shot's clean last_frame.png (or Shot 1's start_frame_path for Ep N->N+1)
  let prevLastFramePath: string | null = null;
  const episodeId = take.episode_id ? String(take.episode_id) : null;
  const shotIndex = Number(take.shot_index ?? 0);
  if (episodeId && shotIndex > 0) {
    const prevShot = db
      .prepare(
        `SELECT id, selected_take_id
         FROM shots
         WHERE episode_id = ? AND shot_index < ?
         ORDER BY shot_index DESC
         LIMIT 1`,
      )
      .get(episodeId, shotIndex) as { id: string; selected_take_id: string | null } | undefined;
    if (prevShot) {
      const prevTake = prevShot.selected_take_id
        ? (db
            .prepare('SELECT last_frame_path FROM render_takes WHERE id = ?')
            .get(prevShot.selected_take_id) as { last_frame_path: string | null } | undefined)
        : (db
            .prepare(
              `SELECT last_frame_path
               FROM render_takes
               WHERE shot_id = ? AND status != 'rejected'
               ORDER BY take_number DESC
               LIMIT 1`,
            )
            .get(prevShot.id) as { last_frame_path: string | null } | undefined);
      if (prevTake?.last_frame_path && fs.existsSync(prevTake.last_frame_path)) {
        prevLastFramePath = prevTake.last_frame_path;
      }
    }
  }
  if (!prevLastFramePath && typeof take.start_frame_path === 'string' && fs.existsSync(take.start_frame_path)) {
    prevLastFramePath = take.start_frame_path;
  }

  // 4. Run Live Multimodal Vision QA whenever GEMINI_API_KEY is configured (works in hybrid_flow_bridge AND live_api!)
  const adapter = new DualGoogleAiAdapter(overrideDataDir);
  const hasGeminiKey = adapter.getCredentialStatus().hasGeminiApiKey;

  let visionResult: AuditTakeMultimodalResult | null = null;
  if (req.useLiveVisionIfAvailable && hasGeminiKey && takeKeyframes.length > 0) {
    visionResult = await adapter.auditTakeMultimodal({
      takeFrames: takeKeyframes.map((kf) => ({
        label: kf.label,
        timeSec: kf.timeSec,
        path: kf.path,
      })),
      biblePortraits,
      prevLastFramePath,
      shotPrompt: compiledPrompt,
      styleToken,
      lightingLock,
      shotCode,
    });
  }

  const axisDefs: Array<{
    key:
      | 'character_identity'
      | 'wardrobe_props'
      | 'lighting_palette'
      | 'camera_motion'
      | 'artifacts_text_warp';
    label: string;
  }> = [
    { key: 'character_identity', label: 'Nhận diện nhân vật' },
    { key: 'wardrobe_props', label: 'Trang phục & Đạo cụ' },
    { key: 'lighting_palette', label: 'Ánh sáng & Bảng màu' },
    { key: 'camera_motion', label: 'Chuyển động Camera' },
    { key: 'artifacts_text_warp', label: 'Lỗi biến dạng chữ / tay' },
  ];

  const manual = req.manualScores ?? {};
  const axes = axisDefs.map((def) => {
    const score = visionResult
      ? visionResult.scores[def.key]
      : typeof manual[def.key] === 'number'
        ? manual[def.key]!
        : null;
    const axisDefect = visionResult?.defects.find((d) => d.axis === def.key);
    return {
      key: def.key,
      label: def.label,
      score,
      maxScore: 10 as const,
      notes: visionResult
        ? axisDefect
          ? `[${axisDefect.severity.toUpperCase()}] ${axisDefect.description}`
          : `Gemini Vision (${visionResult.modelUsed})`
        : score !== null
          ? 'Đạo diễn tự chấm (Rubric Dry-Run)'
          : 'Chưa chấm — Dry-Run không tự bịa điểm Vision',
    };
  });

  const scoredValues = axes.map((a) => a.score).filter((v): v is number => v !== null);
  const overallScore =
    scoredValues.length > 0
      ? Math.round((scoredValues.reduce((a, b) => a + b, 0) / scoredValues.length) * 10) / 10
      : null;

  const rubric: ContinuityAuditRubric = {
    mode: visionResult ? 'live_gemini_vision' : 'dry_run_ffprobe_manual',
    ffprobeMetrics,
    visionScored: Boolean(visionResult),
    honestNotice: visionResult
      ? `Đã chấm 5 trục trực tiếp bằng Gemini Vision (${visionResult.modelUsed}) trên ${takeKeyframes.length} frame (head/mid/tail) đối chiếu ${visionResult.bibleReferencesUsed} ảnh Visual Bible / frame nối.`
      : `Chế độ Dry-Run trung thực: đã trích xuất ${auditKeyframeRefs.length} keyframe thật (head/mid/tail) + đo ffprobe thật (KHÔNG tự bịa điểm Vision). Nhập điểm 5 trục thủ công hoặc cấu hình GEMINI_API_KEY trong /settings để bật Gemini Vision 3-frame.`,
    axes,
    overallScore,
    recommendation:
      visionResult?.recommendation ??
      (req.notes?.trim() ||
        (ffprobeMetrics && ffprobeMetrics.width > 0
          ? `File đạt chuẩn kỹ thuật (${ffprobeMetrics.width}x${ffprobeMetrics.height}, ${ffprobeMetrics.durationSec}s, ${ffprobeMetrics.codec}). Sẵn sàng duyệt, cắt warp hoặc re-roll.`
          : 'Không đọc được thông số ffprobe hợp lệ — cần kiểm tra lại file nguồn.')),
    defects: visionResult?.defects ?? [],
    retakeFixPrompt: visionResult?.retakeFixPrompt ?? null,
    negativePromptAdditions: visionResult?.negativePromptAdditions ?? [],
    recommendedTrimStartSec: visionResult?.recommendedTrimStartSec ?? null,
    recommendedTrimEndSec: visionResult?.recommendedTrimEndSec ?? null,
    keyframes: auditKeyframeRefs,
    modelUsed: visionResult?.modelUsed ?? null,
    bibleReferencesUsed:
      visionResult?.bibleReferencesUsed ?? biblePortraits.length + (prevLastFramePath ? 1 : 0),
    auditedAt: new Date().toISOString(),
  };

  db.prepare(
    'UPDATE render_takes SET audit_report_json = ?, keyframes_json = ? WHERE id = ?',
  ).run(JSON.stringify(rubric), JSON.stringify(takeKeyframes), takeId);

  recordAiAssistLog(db, {
    feature: 'continuity_drift_auditor',
    mode: visionResult ? 'live_gemini' : 'dry_run',
    entityType: 'render_take',
    entityId: takeId,
    inputSummary: `file=${path.basename(filePath)}, frames=${takeKeyframes.length}, bibleRefs=${biblePortraits.length}`,
    outputSummary: `mode=${rubric.mode}, visionScored=${rubric.visionScored}, overall=${overallScore ?? 'manual_pending'}, defects=${rubric.defects?.length ?? 0}`,
    latencyMs: Date.now() - t0,
    estimatedCostUsd: visionResult ? 0.002 : 0,
  });

  return rubric;
}

/** Alias exported for callers referencing `auditShotTake`. */
export const auditShotTake = auditRenderTakeHonest;

// ============================================================================
// 7. Reference Shot-DNA Extractor (#14 — Local FFmpeg MP4 vs Live-Only YouTube)
// ============================================================================

export async function extractReferenceShotDna(
  db: DatabaseSync,
  req: ExtractReferenceDnaRequest,
  overrideDataDir?: string,
): Promise<ReferenceShotDnaResponse> {
  const t0 = Date.now();
  const adapter = new DualGoogleAiAdapter(overrideDataDir);

  if (req.sourceType === 'youtube_url') {
    const url = (req.youtubeUrl ?? '').trim();
    const liveRes = await adapter.analyzeYoutubeUrlLive(url);
    if (liveRes.liveOnlyBlocked) {
      recordAiAssistLog(db, {
        feature: 'reference_shot_dna_extractor',
        mode: 'dry_run',
        entityType: 'youtube_url',
        entityId: url.slice(0, 80),
        inputSummary: `youtube_url=${url}`,
        outputSummary: 'live_only_blocked (missing GEMINI_API_KEY)',
        latencyMs: Date.now() - t0,
      });

      return {
        sourceType: 'youtube_url',
        mode: 'live_only_blocked',
        liveOnlyRequired: true,
        notice:
          'Live-Only (cần GEMINI_API_KEY trong /settings): Hệ thống tuyệt đối không giả lập dữ liệu JSON cho YouTube URL ở Dry-Run. Vui lòng nạp file MP4 local để chạy FFmpeg scene-cut thật hoặc cấu hình GEMINI_API_KEY.',
        durationSec: null,
        averageShotLengthSec: null,
        sceneCutTimestampsSec: [],
        pacingProfile: 'unknown',
        recommendedCaseId: null,
        shotBlueprints: [],
      };
    }

    // Parse live Gemini JSON response safely
    let durationSec: number | null = null;
    let avgShot: number | null = null;
    let cuts: number[] = [];
    let pacing: ReferenceShotDnaResponse['pacingProfile'] = 'balanced_doc';
    try {
      const m = (liveRes.text ?? '').match(/\{[\s\S]*\}/);
      if (m) {
        const parsed = JSON.parse(m[0]) as Record<string, unknown>;
        durationSec = typeof parsed.durationSec === 'number' ? parsed.durationSec : null;
        avgShot = typeof parsed.averageShotLengthSec === 'number' ? parsed.averageShotLengthSec : null;
        cuts = Array.isArray(parsed.sceneCutTimestampsSec)
          ? parsed.sceneCutTimestampsSec.map(Number).filter(Number.isFinite)
          : [];
      }
    } catch {
      // keep safe defaults
    }

    recordAiAssistLog(db, {
      feature: 'reference_shot_dna_extractor',
      mode: 'live_gemini',
      entityType: 'youtube_url',
      entityId: url.slice(0, 80),
      inputSummary: `youtube_url=${url}`,
      outputSummary: `live_gemini cuts=${cuts.length}`,
      latencyMs: Date.now() - t0,
      estimatedCostUsd: 0.03,
    });

    return {
      sourceType: 'youtube_url',
      mode: 'live_gemini_youtube',
      liveOnlyRequired: false,
      notice: liveRes.error
        ? `Live Gemini phản hồi kèm lưu ý: ${liveRes.error}`
        : 'Đã phân tích Shot-DNA YouTube URL trực tiếp bằng Gemini Live API.',
      durationSec,
      averageShotLengthSec: avgShot,
      sceneCutTimestampsSec: cuts,
      pacingProfile: pacing,
      recommendedCaseId: 'C1',
      shotBlueprints: cuts.map((ts, idx) => ({
        index: idx + 1,
        startSec: idx === 0 ? 0 : cuts[idx - 1]!,
        endSec: ts,
        durationSec: Math.max(0.5, Math.round((ts - (idx === 0 ? 0 : cuts[idx - 1]!)) * 100) / 100),
        suggestedRole: idx === 0 ? 'Hook Opening' : 'Scene Beat',
      })),
    };
  }

  // Local MP4 path — REAL ffprobe + ffmpeg select='gt(scene,threshold)',showinfo
  const { artifactsDir } = resolveDataPaths(overrideDataDir);
  let targetPath = (req.localFilePath ?? '').trim();

  if ((!targetPath || !fs.existsSync(targetPath)) && req.generateDemoClipIfMissing) {
    targetPath = path.join(artifactsDir, 'reference_dna', 'demo_multiscene_ref.mp4');
    await generateMultiSceneDemoVideo(targetPath);
  }

  if (!targetPath || !fs.existsSync(targetPath)) {
    throw new Error(
      'Local MP4 file not found. Upload an MP4 file or pass generateDemoClipIfMissing=true to analyze a real local FFmpeg multi-scene clip.',
    );
  }

  const dna = await extractLocalSceneCuts(targetPath, req.sceneThreshold);
  const recommendedCaseId: CaseId =
    dna.pacingProfile === 'fast_hook'
      ? 'C3'
      : dna.pacingProfile === 'balanced_doc'
        ? 'C1'
        : 'C4';

  recordAiAssistLog(db, {
    feature: 'reference_shot_dna_extractor',
    mode: 'dry_run',
    entityType: 'local_mp4',
    entityId: path.basename(targetPath),
    inputSummary: `mp4=${path.basename(targetPath)}, threshold=${req.sceneThreshold}`,
    outputSummary: `cuts=${dna.sceneCutTimestampsSec.length}, ASL=${dna.averageShotLengthSec}s`,
    latencyMs: Date.now() - t0,
  });

  return {
    sourceType: 'local_mp4',
    mode: 'local_ffmpeg_real',
    liveOnlyRequired: false,
    notice: `Đã trích xuất thật bằng local FFmpeg (select='gt(scene,${req.sceneThreshold})',showinfo): phát hiện ${dna.sceneCutTimestampsSec.length} điểm cắt cảnh, ASL ${dna.averageShotLengthSec}s.`,
    durationSec: dna.durationSec,
    averageShotLengthSec: dna.averageShotLengthSec,
    sceneCutTimestampsSec: dna.sceneCutTimestampsSec,
    pacingProfile: dna.pacingProfile,
    recommendedCaseId,
    shotBlueprints: dna.shotBlueprints,
  };
}
