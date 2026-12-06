import type {
  AspectRatio,
  AudioMode,
  CameraMovement,
  CaseId,
  CommercialDisclosure,
  ComplianceFlags,
  FlowQualityTier,
  PlatformType,
  PrivacyStatus,
  Resolution,
  ShotOperationMode,
  VideoModelId,
} from './domain';
import type {
  ComplianceAuditRequest,
  EconomicsRequest,
  ValidationIssue,
} from './api-contract';

// ============================================================================
// T12/2026 Verified Pricing & Quota Constants
// ============================================================================

export const PRICING_2026 = {
  geminiDeveloperApi: {
    trackLabel: 'Track A — Gemini Developer API (AI Studio Paid Tier)',
    omniFlashPerSecUsd: {
      '360p': 0.023,
      '720p': 0.07,
      '1080p': 0.104,
      '4k': 0.209,
    } as Record<Resolution, number>,
    omniStandaloneUpscaleRerollMultiplier: 1.0,
    imagePer1kUsd: {
      'nano-banana-2.1': 0.0336,
      'gemini-3.1-flash-lite-image': 0.0336,
      'gemini-3.1-flash-image': 0.067,
      'gemini-3-pro-image': 0.134,
    },
    batchImageDiscount: 0.5,
    lyria35PerTrackUsd: 0.08,
    gemini38TtsPerMinuteUsd: 0.022, // $9 / 1M audio tokens ≈ $0.022 / 60s Vietnamese narration
    maxReferenceImages: 6,
  },
  vertexAiGa: {
    trackLabel: 'Track B — Vertex AI GA (Express Mode / GCP ADC)',
    // NOTE: Gemini Developer API veo-3.1-*-preview shut down 2026-10-22
    veoPerSecUsd: {
      'veo-3.1-lite-generate-001': { '720p': 0.05, '1080p': 0.08 },
      'veo-3.1-fast-generate-001': { '720p': 0.1, '1080p': 0.12 },
      'veo-3.1-generate-001': { '720p': 0.4, '1080p': 0.4, '4k': 0.6 },
    },
    crossModelPass2RerollMultiplier: 1.5,
    maxReferenceImages: 3,
    maxSafeExtendSteps: 2,
  },
  googleFlowPlansVn: [
    { id: 'free', name: 'Flow Free', monthlyUsd: 0, credits: 50, period: 'day', maxDurationSec: 10 },
    { id: 'ai_plus', name: 'Google AI Plus', monthlyUsd: 4.99, credits: 200, period: 'month', maxDurationSec: 15 },
    { id: 'ai_pro', name: 'Google AI Pro', monthlyUsd: 19.99, credits: 1000, period: 'month', maxDurationSec: 15 },
    { id: 'ai_ultra_5x', name: 'Google AI Ultra 5x', monthlyUsd: 99.99, credits: 10000, period: 'month', maxDurationSec: 15 },
    { id: 'ai_ultra_20x', name: 'Google AI Ultra 20x', monthlyUsd: 199.99, credits: 25000, period: 'month', maxDurationSec: 15 },
  ],
  flowCreditsConsumption: {
    omni360pPerSec: 1,
    omni720pPerSec: 3,
    veoLite720pPerClip: 8, // 5–10 cr/clip
  },
  vnVisibleWatermarkWarning:
    'Tại Việt Nam (T12/2026), quy định minh bạch AI có thể khóa cứng visible watermark trên Google Flow UI ngay cả gói Ultra 20x. Chỉ Gemini Developer API / Vertex AI GA mới xuất video thương mại sạch visible watermark (vẫn nhúng SynthID ẩn).',
} as const;

// ============================================================================
// Unit-Economics Simulator (includes C4 Two-Path Pass-2 comparison)
// ============================================================================

export interface EconomicsPathBreakdown {
  id: string;
  label: string;
  track: string;
  perEpisodeUsd: number;
  seriesTotalUsd: number;
  flowCreditsPerEpisode: number;
  rerollMultiplierUsed: number;
  savingsVsNaiveVeo4kPct: number;
  vnCommercialClean: boolean;
  notes: string;
}

export interface C4Pass2Comparison {
  pass1ProxyUsd: number;
  pathAOmniStandaloneUpscale: {
    label: string;
    pass2RerollMultiplier: number;
    pass2Usd: number;
    totalPerEpisode1080pUsd: number;
    totalPerEpisode4kUsd: number;
    preservesOriginalMotion: boolean;
  };
  pathBVertexVeoKeyframeRerender: {
    label: string;
    pass2RerollMultiplier: number;
    pass2Usd: number;
    totalPerEpisode1080pUsd: number;
    totalPerEpisode4kUsd: number;
    preservesOriginalMotion: boolean;
  };
  costDelta1080pUsd: number;
}

export interface SeriesEconomicsResult {
  caseId: CaseId;
  durationSec: number;
  episodeCount: number;
  rerollFactor: number;
  naiveVeoStd4kPerEpisodeUsd: number;
  recommendedPathId: string;
  paths: EconomicsPathBreakdown[];
  c4Pass2Comparison: C4Pass2Comparison | null;
  c3MatrixSummary: {
    totalVariants: number;
    renderedSecondsMatrix: number;
    renderedSecondsNaive: number;
    matrixSavingsPct: number;
  } | null;
  vnWatermarkNotice: string | null;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function calculateSeriesEconomics(req: EconomicsRequest): SeriesEconomicsResult {
  const {
    caseId,
    durationSec,
    episodeCount,
    rerollFactor,
    ugcHookCount,
    ugcCtaCount,
    pass2MasterRatio,
    targetMarketVietnam,
  } = req;

  const ttsCost = (durationSec / 60) * PRICING_2026.geminiDeveloperApi.gemini38TtsPerMinuteUsd;
  const lyriaCost = PRICING_2026.geminiDeveloperApi.lyria35PerTrackUsd;
  const contactSheetCost = 2 * PRICING_2026.geminiDeveloperApi.imagePer1kUsd['nano-banana-2.1'];

  // Naive baseline: 100% Veo Standard 4K from scratch with reroll
  const naiveVeoStd4kPerEpisodeUsd = round2(
    durationSec * PRICING_2026.vertexAiGa.veoPerSecUsd['veo-3.1-generate-001']['4k'] * rerollFactor,
  );

  const calcSavings = (cost: number): number => {
    if (naiveVeoStd4kPerEpisodeUsd <= 0) return 0;
    return Math.max(0, Math.min(99.9, round2(((naiveVeoStd4kPerEpisodeUsd - cost) / naiveVeoStd4kPerEpisodeUsd) * 100)));
  };

  // Special Case C5: Zero-Video-Gen (<$0.50 / episode)
  if (caseId === 'C5') {
    const zeroGenPerEp = round2(
      ttsCost * 2 + PRICING_2026.geminiDeveloperApi.imagePer1kUsd['nano-banana-2.1'] * 3,
    );
    return {
      caseId,
      durationSec,
      episodeCount,
      rerollFactor,
      naiveVeoStd4kPerEpisodeUsd,
      recommendedPathId: 'c5_zero_video_gen',
      paths: [
        {
          id: 'c5_zero_video_gen',
          label: 'Zero-Video-Gen (Local FFmpeg 9:16 + Gemini 3.8 TTS + Nano Banana Thumbnail)',
          track: 'local_ffmpeg_zero_gen',
          perEpisodeUsd: zeroGenPerEp,
          seriesTotalUsd: round2(zeroGenPerEp * episodeCount),
          flowCreditsPerEpisode: 0,
          rerollMultiplierUsed: 1.0,
          savingsVsNaiveVeo4kPct: calcSavings(zeroGenPerEp),
          vnCommercialClean: true,
          notes: 'Không gọi Veo/Omni. Tạo 3 Shorts Center-Safe 9:16 + 1 bản lồng tiếng đa ngôn ngữ với <$0.50/tập.',
        },
      ],
      c4Pass2Comparison: null,
      c3MatrixSummary: null,
      vnWatermarkNotice: null,
    };
  }

  // Effective generated video seconds
  let effectiveGenSec = durationSec;
  let c3MatrixSummary: SeriesEconomicsResult['c3MatrixSummary'] = null;
  if (caseId === 'C3') {
    const hookSec = 4;
    const bodySec = Math.max(8, durationSec - 6);
    const totalVariants = ugcHookCount * ugcCtaCount;
    const renderedSecondsMatrix = ugcHookCount * hookSec + bodySec;
    const renderedSecondsNaive = totalVariants * durationSec;
    effectiveGenSec = renderedSecondsMatrix;
    c3MatrixSummary = {
      totalVariants,
      renderedSecondsMatrix,
      renderedSecondsNaive,
      matrixSavingsPct: round2(
        ((renderedSecondsNaive - renderedSecondsMatrix) / Math.max(1, renderedSecondsNaive)) * 100,
      ),
    };
  }

  // Flow UI Credit Path (for comparison, flagged on VN watermark)
  const flowCreditsPerEp = Math.round(
    effectiveGenSec * PRICING_2026.flowCreditsConsumption.omni720pPerSec * rerollFactor,
  );
  const flowCreditEffectiveUsd = round2((flowCreditsPerEp / 1000) * 19.99 + ttsCost + lyriaCost);

  // Omni 720p API Path
  const omni720pPerEp = round2(
    effectiveGenSec * PRICING_2026.geminiDeveloperApi.omniFlashPerSecUsd['720p'] * rerollFactor +
      ttsCost +
      lyriaCost +
      contactSheetCost,
  );

  // Vertex Veo Lite 720p Path
  const veoLitePerEp = round2(
    effectiveGenSec *
      PRICING_2026.vertexAiGa.veoPerSecUsd['veo-3.1-lite-generate-001']['720p'] *
      rerollFactor +
      ttsCost +
      lyriaCost +
      contactSheetCost,
  );

  // Vertex Veo Fast 1080p Path
  const veoFast1080PerEp = round2(
    effectiveGenSec *
      PRICING_2026.vertexAiGa.veoPerSecUsd['veo-3.1-fast-generate-001']['1080p'] *
      rerollFactor +
      ttsCost +
      lyriaCost +
      contactSheetCost,
  );

  // C4 Two-Pass Proxy-to-Master breakdown (always computed for C4)
  let c4Pass2Comparison: C4Pass2Comparison | null = null;
  const paths: EconomicsPathBreakdown[] = [];

  if (caseId === 'C4') {
    const pass1ProxyUsd = round2(
      durationSec * PRICING_2026.geminiDeveloperApi.omniFlashPerSecUsd['360p'] * rerollFactor,
    );
    const selectedMasterSec = durationSec * pass2MasterRatio;

    // Path A: Omni Standalone Upscaling (~1.0x Pass-2, preserves motion!)
    const pass2Omni1080Usd = round2(
      selectedMasterSec *
        PRICING_2026.geminiDeveloperApi.omniFlashPerSecUsd['1080p'] *
        PRICING_2026.geminiDeveloperApi.omniStandaloneUpscaleRerollMultiplier,
    );
    const pass2Omni4kUsd = round2(
      selectedMasterSec *
        PRICING_2026.geminiDeveloperApi.omniFlashPerSecUsd['4k'] *
        PRICING_2026.geminiDeveloperApi.omniStandaloneUpscaleRerollMultiplier,
    );
    const totalOmni1080 = round2(pass1ProxyUsd + pass2Omni1080Usd + ttsCost + lyriaCost);
    const totalOmni4k = round2(pass1ProxyUsd + pass2Omni4kUsd + ttsCost + lyriaCost);

    // Path B: Cross-Model Keyframe-Locked Re-render on Veo Standard (explicit 1.5x Pass-2 re-roll!)
    const pass2Veo1080Usd = round2(
      selectedMasterSec *
        PRICING_2026.vertexAiGa.veoPerSecUsd['veo-3.1-generate-001']['1080p'] *
        PRICING_2026.vertexAiGa.crossModelPass2RerollMultiplier,
    );
    const pass2Veo4kUsd = round2(
      selectedMasterSec *
        PRICING_2026.vertexAiGa.veoPerSecUsd['veo-3.1-generate-001']['4k'] *
        PRICING_2026.vertexAiGa.crossModelPass2RerollMultiplier,
    );
    const totalVeo1080 = round2(pass1ProxyUsd + pass2Veo1080Usd + ttsCost + lyriaCost);
    const totalVeo4k = round2(pass1ProxyUsd + pass2Veo4kUsd + ttsCost + lyriaCost);

    c4Pass2Comparison = {
      pass1ProxyUsd,
      pathAOmniStandaloneUpscale: {
        label: 'Path 2A: Omni 360p → Omni Standalone Video Upscaling (~1.0x)',
        pass2RerollMultiplier: PRICING_2026.geminiDeveloperApi.omniStandaloneUpscaleRerollMultiplier,
        pass2Usd: pass2Omni1080Usd,
        totalPerEpisode1080pUsd: totalOmni1080,
        totalPerEpisode4kUsd: totalOmni4k,
        preservesOriginalMotion: true,
      },
      pathBVertexVeoKeyframeRerender: {
        label: 'Path 2B: Omni 360p → Cross-Model Veo Std Keyframe Re-render (1.5x)',
        pass2RerollMultiplier: PRICING_2026.vertexAiGa.crossModelPass2RerollMultiplier,
        pass2Usd: pass2Veo1080Usd,
        totalPerEpisode1080pUsd: totalVeo1080,
        totalPerEpisode4kUsd: totalVeo4k,
        preservesOriginalMotion: false,
      },
      costDelta1080pUsd: round2(totalVeo1080 - totalOmni1080),
    };

    const flowPass1Credits = Math.round(
      durationSec * PRICING_2026.flowCreditsConsumption.omni360pPerSec * rerollFactor,
    );
    const flowPass2Credits = Math.round(
      selectedMasterSec * PRICING_2026.flowCreditsConsumption.omni720pPerSec * 1.0,
    );
    const flowC4TotalCredits = flowPass1Credits + flowPass2Credits;
    const flowC4EffectiveUsd = round2((flowC4TotalCredits / 1000) * 19.99 + ttsCost + lyriaCost);

    paths.push(
      {
        id: 'c4_flow_two_pass_credits',
        label: 'Google Flow Two-Pass (Proxy 360p 1 cr/s → Flow Upscale 1080p/4K)',
        track: 'flow_ui_bridge',
        perEpisodeUsd: flowC4EffectiveUsd,
        seriesTotalUsd: round2(flowC4EffectiveUsd * episodeCount),
        flowCreditsPerEpisode: flowC4TotalCredits,
        rerollMultiplierUsed: rerollFactor,
        savingsVsNaiveVeo4kPct: calcSavings(flowC4EffectiveUsd),
        vnCommercialClean: !targetMarketVietnam,
        notes: targetMarketVietnam
          ? 'Tối ưu duyệt nháp bằng Flow Credits (Free 50/day · Plus 200 · Pro 1,000 · Ultra 10k–25k/mo). Chuyển API Fallback ở Pha 2 nếu xuất Master thương mại sạch visible watermark tại VN.'
          : 'Dựng nháp 360p trên Google Flow (1 cr/s) rồi Upscale 1080p/4K chỉ các shot chốt qua Director Cut.',
      },
      {
        id: 'c4_omni_standalone_upscale',
        label: 'C4 Path 2A (API Fallback) — Omni 360p Proxy + Standalone Upscaling 1080p (~1.0x)',
        track: 'gemini_omni_api',
        perEpisodeUsd: totalOmni1080,
        seriesTotalUsd: round2(totalOmni1080 * episodeCount),
        flowCreditsPerEpisode: 0,
        rerollMultiplierUsed: 1.0,
        savingsVsNaiveVeo4kPct: calcSavings(totalOmni1080),
        vnCommercialClean: true,
        notes: 'Giữ nguyên chuyển động gốc từ bản Proxy 360p, không tốn hệ số re-roll lại ở Pha 2, sạch visible watermark VN.',
      },
      {
        id: 'c4_veo_cross_model_rerender',
        label: 'C4 Path 2B (API Fallback) — Omni 360p Proxy + Veo Std Cross-Model Re-render 1080p (1.5x)',
        track: 'vertex_veo_api',
        perEpisodeUsd: totalVeo1080,
        seriesTotalUsd: round2(totalVeo1080 * episodeCount),
        flowCreditsPerEpisode: 0,
        rerollMultiplierUsed: 1.5,
        savingsVsNaiveVeo4kPct: calcSavings(totalVeo1080),
        vnCommercialClean: true,
        notes: 'Nhảy chéo model sang Veo Standard cần khóa Keyframe và tính đủ 1.5x re-roll Pha 2, sạch visible watermark VN.',
      },
    );
  } else {
    paths.push(
      {
        id: 'flow_ui_credits',
        label: 'Google Flow UI — Flow Credits (Free 50/day · Plus 200 · Pro 1,000 · Ultra 10k–25k/mo)',
        track: 'flow_ui_bridge',
        perEpisodeUsd: flowCreditEffectiveUsd,
        seriesTotalUsd: round2(flowCreditEffectiveUsd * episodeCount),
        flowCreditsPerEpisode: flowCreditsPerEp,
        rerollMultiplierUsed: rerollFactor,
        savingsVsNaiveVeo4kPct: calcSavings(flowCreditEffectiveUsd),
        vnCommercialClean: !targetMarketVietnam,
        notes: targetMarketVietnam
          ? 'Mặc định Google Flow-First qua Chrome Side-Panel. CẢNH BÁO VN: Flow UI có thể khóa visible watermark ngay cả Ultra 20x — chuyển Advanced Official API Fallback cho bản thương mại sạch watermark.'
          : 'Mặc định Google Flow-First: 1-Click Fill Prompt + Armed Auto-Catch + SceneBuilder/Insert/Remove.',
      },
      {
        id: 'veo_lite_720p',
        label: 'Advanced Fallback (Vertex AI) — Veo 3.1 Lite 720p ($0.05/s)',
        track: 'vertex_veo_api',
        perEpisodeUsd: veoLitePerEp,
        seriesTotalUsd: round2(veoLitePerEp * episodeCount),
        flowCreditsPerEpisode: 0,
        rerollMultiplierUsed: rerollFactor,
        savingsVsNaiveVeo4kPct: calcSavings(veoLitePerEp),
        vnCommercialClean: true,
        notes: 'Rẻ nhất trên đường API chính thức, sạch visible watermark VN. Không hỗ trợ Extend và 4K.',
      },
      {
        id: 'omni_flash_720p',
        label: 'Advanced Fallback (AI Studio) — Omni 1.2 Flash 720p ($0.07/s)',
        track: 'gemini_omni_api',
        perEpisodeUsd: omni720pPerEp,
        seriesTotalUsd: round2(omni720pPerEp * episodeCount),
        flowCreditsPerEpisode: 0,
        rerollMultiplierUsed: rerollFactor,
        savingsVsNaiveVeo4kPct: calcSavings(omni720pPerEp),
        vnCommercialClean: true,
        notes: 'Hỗ trợ tới 6 ảnh ref + Multi-Turn Edit + Standalone Upscaling, sạch visible watermark VN.',
      },
      {
        id: 'veo_fast_1080p',
        label: 'Advanced Fallback (Vertex AI) — Veo 3.1 Fast 1080p ($0.12/s)',
        track: 'vertex_veo_api',
        perEpisodeUsd: veoFast1080PerEp,
        seriesTotalUsd: round2(veoFast1080PerEp * episodeCount),
        flowCreditsPerEpisode: 0,
        rerollMultiplierUsed: rerollFactor,
        savingsVsNaiveVeo4kPct: calcSavings(veoFast1080PerEp),
        vnCommercialClean: true,
        notes: 'Chất lượng 1080p cao, hỗ trợ First/Last Frame (C6) và Product Body sắc nét (C3), sạch visible watermark VN.',
      },
    );
  }

  const recommendedPathId =
    caseId === 'C4' ? 'c4_flow_two_pass_credits' : 'flow_ui_credits';

  return {
    caseId,
    durationSec,
    episodeCount,
    rerollFactor,
    naiveVeoStd4kPerEpisodeUsd,
    recommendedPathId,
    paths,
    c4Pass2Comparison,
    c3MatrixSummary,
    vnWatermarkNotice: targetMarketVietnam ? PRICING_2026.vnVisibleWatermarkWarning : null,
  };
}

// ============================================================================
// Pre-Flight Hard Validator 1: Shot Parameters (Veo / Omni / C3 Packaging)
// ============================================================================

export interface ShotValidationInput {
  caseId: CaseId;
  modelId: VideoModelId;
  operationMode: ShotOperationMode;
  aspectRatio: AspectRatio;
  resolution: Resolution;
  durationSec: number;
  audioMode: AudioMode;
  cameraMovement: CameraMovement;
  referenceAssetCount: number;
  hasLastFrame: boolean;
  extendStepCount: number;
  sourceAspectRatio?: AspectRatio;
  flowQualityTier?: FlowQualityTier;
  productPlateLocked: boolean;
  promptText: string;
}

export interface ShotValidationResult {
  valid: boolean;
  issues: ValidationIssue[];
}

const PACKAGING_REDESCRIPTION_PATTERNS: RegExp[] = [
  /\b(label\s+(says|reads|text)|logo\s+text|packaging\s+text|bottle\s+reads|printed\s+text\s+on\s+(the\s+)?(bottle|box|can|package))\b/i,
  /(chữ\s+trên\s+(bao\s+bì|nhãn|chai|lon|hộp)|nhãn\s+ghi|in\s+dòng\s+chữ|viết\s+chữ\s+lên\s+(chai|lon|hộp|bao\s+bì)|mô\s+tả\s+lại\s+bao\s+bì)/i,
];

const RAPID_360_SPIN_PATTERNS: RegExp[] = [
  /\b(360\s*(deg|degree|°)?\s*(rapid|fast|quick)?\s*(spin|orbit|rotation)|fast\s+360|rapid\s+orbit)\b/i,
  /(xoay\s*360|quay\s*tròn\s*360|xoay\s+nhanh\s+quanh\s+sản\s+phẩm)/i,
];

export function validateShotParameters(input: ShotValidationInput): ShotValidationResult {
  const issues: ValidationIssue[] = [];
  const isVeo = input.modelId.startsWith('veo-3.1');
  const isVeoLite = input.modelId === 'veo-3.1-lite-generate-001';
  const isOmni = input.modelId === 'gemini-omni-1.2-flash';

  // VEO-001: referenceImages + lastFrame mutual exclusion on Veo / Flow UI (HTTP 400 hard block)
  const isVeoOrFlow = isVeo || input.modelId === 'google-flow-ui-manual';
  if (
    isVeoOrFlow &&
    input.referenceAssetCount > 0 &&
    (input.hasLastFrame || input.operationMode === 'first_last_frame')
  ) {
    issues.push({
      code: 'VEO_MUTUAL_EXCLUSION_REF_AND_LAST_FRAME',
      severity: 'error',
      field: 'referenceAssetCount',
      message:
        'Veo 3.1 KHÔNG cho phép kết hợp referenceImages cùng lúc với lastFrame / first_last_frame (gây lỗi HTTP 400).',
      fixHint:
        'Bỏ referenceImages khi dùng chế độ First/Last Frame (C6), hoặc chuyển sang gemini-omni-1.2-flash.',
    });
  }

  // VEO-002: veo-3.1-lite-generate-001 does NOT support extend or 4K
  if (isVeoLite && input.operationMode === 'extend_video') {
    issues.push({
      code: 'VEO_LITE_NO_EXTEND',
      severity: 'error',
      field: 'operationMode',
      message: 'veo-3.1-lite-generate-001 KHÔNG hỗ trợ thao tác extend_video.',
      fixHint: 'Chuyển sang veo-3.1-fast-generate-001 hoặc dựng shot độc lập nối bằng last_frame.png.',
    });
  }

  if (isVeoLite && input.resolution === '4k') {
    issues.push({
      code: 'VEO_LITE_NO_4K',
      severity: 'error',
      field: 'resolution',
      message: 'veo-3.1-lite-generate-001 chỉ hỗ trợ 720p, KHÔNG hỗ trợ độ phân giải 4K.',
      fixHint: 'Giữ 720p trên Veo Lite hoặc dùng C4 Pass 2 (Omni Standalone Upscaling / Veo Std 4K).',
    });
  }

  // VEO-003: Extend requires explicit matching aspect_ratio (omitting on 9:16 defaults to 16:9 -> HTTP 400)
  if (input.operationMode === 'extend_video') {
    if (!input.sourceAspectRatio) {
      issues.push({
        code: 'VEO_EXTEND_MISSING_SOURCE_ASPECT_RATIO',
        severity: 'error',
        field: 'sourceAspectRatio',
        message:
          'Thao tác extend_video bắt buộc truyền tường minh aspect_ratio khớp clip nguồn (tránh mặc định 16:9 gây lỗi 400 trên clip 9:16).',
        fixHint: 'Cung cấp sourceAspectRatio trùng khớp hoàn toàn với aspectRatio của shot.',
      });
    } else if (input.sourceAspectRatio !== input.aspectRatio) {
      issues.push({
        code: 'VEO_EXTEND_ASPECT_RATIO_MISMATCH',
        severity: 'error',
        field: 'aspectRatio',
        message: `Tỷ lệ khung hình extend (${input.aspectRatio}) không khớp clip nguồn (${input.sourceAspectRatio}).`,
        fixHint: `Đặt aspectRatio thành ${input.sourceAspectRatio} để khớp clip nguồn.`,
      });
    }
  }

  // VEO-004: Hard cap extend chain <= 2 steps (prevents shapeshifter drift & 720p drop)
  if (input.extendStepCount > PRICING_2026.vertexAiGa.maxSafeExtendSteps) {
    issues.push({
      code: 'VEO_EXTEND_CHAIN_OVER_LIMIT',
      severity: 'error',
      field: 'extendStepCount',
      message: `Chuỗi Extend vượt quá giới hạn an toàn (${input.extendStepCount} > 2 bước), gây tụt 720p và trôi nhân vật ("shapeshifter drift").`,
      fixHint: 'Cắt thành shot mới dùng ảnh khóa từ Visual Bible hoặc last_frame.png đã qua kiểm duyệt.',
    });
  }

  // REF-005: Reference Image Ceiling (Veo <= 3 & 8s lock; Omni <= 6; also enforced on google-flow-ui-manual)
  const isFlowManual = input.modelId === 'google-flow-ui-manual';
  const flowUsesVeoTier = input.flowQualityTier === 'veo_3_1_lite_720p';
  const flowUsesOmniTier =
    input.flowQualityTier === 'omni_1_2_360p_proxy' ||
    input.flowQualityTier === 'omni_1_2_720p';

  if (
    (isVeo || (isFlowManual && flowUsesVeoTier)) &&
    input.referenceAssetCount > PRICING_2026.vertexAiGa.maxReferenceImages
  ) {
    issues.push({
      code: 'VEO_REF_LIMIT_EXCEEDED',
      severity: 'error',
      field: 'referenceAssetCount',
      message: `Veo 3.1 chỉ nhận tối đa 3 ảnh reference (hiện có ${input.referenceAssetCount}).`,
      fixHint: 'Gộp các góc vào Contact Sheet hoặc chuyển sang gemini-omni-1.2-flash (hỗ trợ tối đa 6 ảnh ref).',
    });
  }
  if (isVeo && input.referenceAssetCount > 0 && input.durationSec !== 8) {
    issues.push({
      code: 'VEO_INGREDIENTS_DURATION_8S_NOTICE',
      severity: 'warning',
      field: 'durationSec',
      message: `Chế độ Ingredients-to-Video trên Veo 3.1 khóa thời lượng chuẩn 8s (hiện chọn ${input.durationSec}s).`,
      fixHint: 'Đặt durationSec = 8 khi dùng referenceImages trên Veo 3.1.',
    });
  }
  if (
    (isOmni || isFlowManual) &&
    input.referenceAssetCount > PRICING_2026.geminiDeveloperApi.maxReferenceImages
  ) {
    issues.push({
      code: 'OMNI_REF_LIMIT_EXCEEDED',
      severity: 'error',
      field: 'referenceAssetCount',
      message: `${isFlowManual ? 'Google Flow (kể cả Omni 1.2)' : 'Gemini Omni Flash'} chỉ nhận tối đa 6 ảnh reference (hiện có ${input.referenceAssetCount}).`,
      fixHint: 'Chọn tối đa 6 ảnh khóa quan trọng nhất cho shot này.',
    });
  } else if (
    isFlowManual &&
    !flowUsesVeoTier &&
    !flowUsesOmniTier &&
    input.referenceAssetCount > PRICING_2026.vertexAiGa.maxReferenceImages
  ) {
    issues.push({
      code: 'FLOW_VEO_REF_LIMIT_WARNING',
      severity: 'warning',
      field: 'referenceAssetCount',
      message: `Google Flow UI: Veo 3.1 chỉ nhận tối đa 3 ảnh reference (hiện có ${input.referenceAssetCount}) — chỉ Omni 1.2 nhận 4–6 ảnh.`,
      fixHint: 'Chọn model Omni 1.2 trong Google Flow UI khi đính kèm 4–6 ảnh, hoặc rút còn ≤3 ảnh nếu dùng Veo 3.1.',
    });
  }

  // AUDIO-006: Vietnamese Audio Mode, Dialogue Leak & C6 Muted Video Guard
  if (input.audioMode === 'native_dialogue_hero' && input.durationSec > 6) {
    issues.push({
      code: 'NATIVE_DIALOGUE_DURATION_EXCEEDED',
      severity: 'error',
      field: 'durationSec',
      message:
        'Chế độ native_dialogue_hero chỉ được phép cho cận cảnh ≤6 giây 1 người nói để tránh lệch thanh điệu TV và mất lip-sync.',
      fixHint: 'Rút ngắn shot xuống ≤6s hoặc chuyển về voiceover_first (Gemini 3.8 TTS).',
    });
  }
  if (input.audioMode === 'voiceover_first') {
    const hasExplicitNoLipSync =
      /\b(no\s+spoken\s+dialogue|no\s+lip\s*(sync|movement)|silent\s+lips|không\s+mấp\s+máy\s+môi)\b/i.test(
        input.promptText,
      );
    const hasDialogueLeak =
      /[“"'][^"”']{4,}[”"']/.test(input.promptText) ||
      (!hasExplicitNoLipSync &&
        /\b(speaks\s+directly|lip[\s-]?sync|says\s+to\s+camera|dialogue\s*:|mấp\s+máy\s+môi|nói\s+thẳng\s+vào\s+camera)\b/i.test(
          input.promptText,
        ));
    if (hasDialogueLeak) {
      issues.push({
        code: 'VOICEOVER_FIRST_DIALOGUE_LEAK',
        severity: 'warning',
        field: 'promptText',
        message:
          'Phát hiện dấu hiệu lời thoại / yêu cầu lip-sync trong prompt ở chế độ voiceover_first — dễ gây bẫy double-audio và sai 6 thanh điệu tiếng Việt.',
        fixHint:
          'Xóa câu thoại khỏi prompt video, giữ giọng đọc ở Gemini 3.8 TTS và thêm "ambient SFX only, no spoken dialogue or lip movement".',
      });
    }
  }
  if (
    input.caseId === 'C6' &&
    /\b(background\s+music|epic\s+soundtrack|upbeat\s+bgm|nhạc\s+nền)\b/i.test(input.promptText) &&
    !/\b(no\s+music|muted|without\s+music|không\s+nhạc\s+nền)\b/i.test(input.promptText)
  ) {
    issues.push({
      code: 'C6_VIDEO_MUSIC_CLASH',
      severity: 'warning',
      field: 'promptText',
      message:
        'Case C6 (Beat-Sync) đã có track nhạc chủ đạo Lyria 3.5 — không nên yêu cầu video tự sinh nhạc nền.',
      fixHint: 'Thêm chỉ dẫn "no background music, muted ambience only" vào Audio Directive.',
    });
  }

  // C3-007: Product Plate Zero-Redescription & Rapid 360 Spin Block
  const isProductGuarded = input.productPlateLocked || input.caseId === 'C3';
  if (isProductGuarded) {
    if (
      input.cameraMovement === 'orbit_360_rapid' ||
      RAPID_360_SPIN_PATTERNS.some((rx) => rx.test(input.promptText))
    ) {
      issues.push({
        code: 'C3_FORBIDDEN_RAPID_360_SPIN',
        severity: 'error',
        field: 'cameraMovement',
        message:
          'Cấm chuyển động camera xoay 360° nhanh trên sản phẩm khóa Product Plate (gây méo nhãn & sai chữ thương hiệu).',
        fixHint: 'Đổi sang static, dolly_in chậm hoặc orbit_slow (≤20°) giữ mặt nhãn hướng về ống kính.',
      });
    }

    if (
      input.productPlateLocked &&
      PACKAGING_REDESCRIPTION_PATTERNS.some((rx) => rx.test(input.promptText))
    ) {
      issues.push({
        code: 'C3_PACKAGING_ZERO_REDESCRIPTION',
        severity: 'error',
        field: 'promptText',
        message:
          'Vi phạm luật Zero-Redescription: không được viết lại nội dung chữ/nhãn bao bì bằng text prompt khi đã khóa ảnh Product Plate.',
        fixHint:
          'Xóa đoạn mô tả chữ trên bao bì và chỉ tham chiếu "exact locked product from the reference image, preserve original packaging unmodified".',
      });
    }
  }

  return {
    valid: !issues.some((i) => i.severity === 'error'),
    issues,
  };
}

// ============================================================================
// Pre-Flight Hard Validator 2: Anti-Slop Jaccard N-gram + FTC / YMYL / YT 2026
// ============================================================================

export function tokenizeNormalizedWords(text: string): string[] {
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0);
}

export function buildNgrams(words: string[], n = 3): Set<string> {
  const grams = new Set<string>();
  if (words.length === 0) return grams;
  if (words.length < n) {
    grams.add(words.join(' '));
    return grams;
  }
  for (let i = 0; i <= words.length - n; i++) {
    grams.add(words.slice(i, i + n).join(' '));
  }
  return grams;
}

export function computeJaccardNgramOverlapPct(textA: string, textB: string, n = 3): number {
  const setA = buildNgrams(tokenizeNormalizedWords(textA), n);
  const setB = buildNgrams(tokenizeNormalizedWords(textB), n);
  if (setA.size === 0 || setB.size === 0) return 0;

  let intersection = 0;
  for (const gram of setA) {
    if (setB.has(gram)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  if (union === 0) return 0;
  return round2((intersection / union) * 100);
}

const FTC_FAKE_TESTIMONIAL_PATTERNS: RegExp[] = [
  /(tôi\s+đã\s+(dùng|sử\s+dụng|uống|bôi)|mình\s+đã\s+(dùng|sử\s+dụng)|trải\s+nghiệm\s+thật\s+của\s+(tôi|mình)|mình\s+dùng\s+được\s+\d+)/i,
  /\b(i\s+personally\s+used|my\s+real\s+review\s+after\s+using|changed\s+my\s+life\s+in\s+\d+\s+days|real\s+customer\s+testimonial|i\s+bought\s+this\s+and)\b/i,
];

const YMYL_DECEPTIVE_PATTERNS: RegExp[] = [
  /(chữa\s+khỏi\s+(ung\s+thư|tiểu\s+đường|bệnh)|bác\s+sĩ\s+ai\s+khuyên|cam\s+kết\s+lãi\s+suất|x\d+\s+tài\s+khoản\s+chắc\s+chắn|tư\s+vấn\s+pháp\s+lý\s+đảm\s+bảo)/i,
  /\b(guaranteed\s+returns|cure\s+(cancer|diabetes)|100%\s+profit\s+forex|licensed\s+doctor\s+here\s+to\s+prescribe)\b/i,
];

export interface ComplianceAuditResult {
  passed: boolean;
  enforcedPrivacyStatus: PrivacyStatus;
  flags: ComplianceFlags;
  antiSlop: {
    originalityScore: number;
    maxJaccardOverlapPct: number;
    mostSimilarEpisodeId: string | null;
    comparedCount: number;
  };
  issues: ValidationIssue[];
}

export function validateCompliance(req: ComplianceAuditRequest): ComplianceAuditResult {
  const issues: ValidationIssue[] = [];
  const blockedReasons: string[] = [];
  const warnings: string[] = [];

  const combinedText = `${req.title}\n${req.scriptText}`;
  const disclosure: CommercialDisclosure = req.commercialDisclosure;

  // 1. YouTube Nov 2, 2026 Default-Public Trap -> Hard enforce "private"
  const isYoutube = req.platform === 'youtube_shorts' || req.platform === 'youtube_long';
  let enforcedPrivacyStatus: PrivacyStatus = req.privacyStatus ?? 'private';
  let youtubePrivacyEnforced = false;

  if (isYoutube) {
    if (!req.privacyStatus || req.privacyStatus !== 'private') {
      enforcedPrivacyStatus = 'private';
      youtubePrivacyEnforced = true;
      warnings.push(
        'Luật YouTube (02/11/2026): Bỏ trống hoặc đặt public trước Gate 3 có nguy cơ đăng công khai ngay. Hệ thống ép cứng privacyStatus = "private".',
      );
      issues.push({
        code: 'YT_PRIVACY_FORCED_PRIVATE',
        severity: 'warning',
        field: 'privacyStatus',
        message: 'Đã tự động ép cứng privacyStatus = "private" cho đến khi qua duyệt Gate 3.',
        fixHint: 'Giữ "private" khi tải lên API, chỉ chuyển public sau khi kiểm tra bản xem trước.',
      });
    } else {
      youtubePrivacyEnforced = true;
    }

    if (!disclosure.containsSyntheticMedia) {
      const msg = 'YouTube yêu cầu bật containsSyntheticMedia: true cho video tạo bằng AI chân thực.';
      blockedReasons.push(msg);
      issues.push({
        code: 'YT_MISSING_SYNTHETIC_MEDIA_FLAG',
        severity: 'error',
        field: 'commercialDisclosure.containsSyntheticMedia',
        message: msg,
        fixHint: 'Bật containsSyntheticMedia = true.',
      });
    }
  } else if (
    (req.platform === 'tiktok' ||
      req.platform === 'instagram_reels' ||
      req.platform === 'facebook_reels') &&
    !disclosure.isAigc
  ) {
    const msg = `Nền tảng ${req.platform} yêu cầu bật nhãn AI (is_aigc / is_ai_generated = true) kể cả với video AI phi thương mại.`;
    blockedReasons.push(msg);
    issues.push({
      code: 'SOCIAL_MISSING_AIGC_DISCLOSURE',
      severity: 'error',
      field: 'commercialDisclosure.isAigc',
      message: msg,
      fixHint: 'Bật commercialDisclosure.isAigc = true trước khi phát hành lên TikTok / Reels.',
    });
  }

  // 2. FTC 16 CFR Part 465 Fake First-Person Testimonial Hard-Block
  const isCommercialContext = disclosure.isCommercialAd || req.caseId === 'C3';
  const matchedFakeTestimonial = FTC_FAKE_TESTIMONIAL_PATTERNS.some((rx) => rx.test(combinedText));
  if (
    disclosure.testimonialStyle === 'first_person_testimonial' ||
    (isCommercialContext && matchedFakeTestimonial)
  ) {
    const msg =
      'CHẶN CỨNG (FTC 16 CFR Part 465 — phạt >$50,000/vi phạm): Cấm AI đóng giả khách hàng thật kể trải nghiệm cá nhân (Fake First-Person Testimonial).';
    blockedReasons.push(msg);
    issues.push({
      code: 'FTC_FAKE_FIRST_PERSON_TESTIMONIAL',
      severity: 'error',
      field: 'commercialDisclosure.testimonialStyle',
      message: msg,
      fixHint:
        'Chuyển sang khung "honest_product_demo" (giới thiệu tính năng/cách dùng trung thực) và xóa lời kể ngôi thứ nhất giả lập.',
    });
  }

  // 3. Dual Disclosure for Commercial AI Ads (EU AI Act Art. 50 + TikTok/Meta/YT)
  if (isCommercialContext) {
    const hasCommercialTag = disclosure.brandContentToggle || disclosure.hasAdHashtag;
    const hasAiTag = disclosure.isAigc && disclosure.containsSyntheticMedia;
    if (!hasCommercialTag || !hasAiTag) {
      const msg =
        'Quảng cáo AI thương mại bắt buộc bật ĐỒNG THỜI 2 nhãn tách biệt: Thương mại (#Ad / brand_content_toggle) VÀ AI (is_aigc + containsSyntheticMedia).';
      blockedReasons.push(msg);
      issues.push({
        code: 'DUAL_AD_AND_AI_DISCLOSURE_REQUIRED',
        severity: 'error',
        field: 'commercialDisclosure',
        message: msg,
        fixHint: 'Bật brandContentToggle/hasAdHashtag VÀ isAigc/containsSyntheticMedia.',
      });
    }
  }

  // 4. YMYL Hard-Block
  const matchedYmyl = YMYL_DECEPTIVE_PATTERNS.some((rx) => rx.test(combinedText));
  if (disclosure.ymylCategory !== 'none' || matchedYmyl) {
    const msg =
      'CHẶN CỨNG YMYL: Nội dung y tế/tài chính/pháp lý có dấu hiệu cam kết sai lệch hoặc AI đóng giả chuyên gia — rủi ro khóa kênh & pháp lý.';
    blockedReasons.push(msg);
    issues.push({
      code: 'YMYL_POLICY_BLOCK',
      severity: 'error',
      field: 'commercialDisclosure.ymylCategory',
      message: msg,
      fixHint: 'Loại bỏ cam kết chữa bệnh/lãi suất và không dùng AI avatar đóng vai chuyên gia YMYL.',
    });
  }

  // 5. Anti-Slop Jaccard 3-gram Overlap across previous episodes
  let maxJaccardOverlapPct = 0;
  let mostSimilarEpisodeId: string | null = null;
  const prevList = req.previousEpisodeScripts ?? [];
  if (req.scriptText.trim().length > 0 && prevList.length > 0) {
    for (const prev of prevList) {
      if (req.episodeId && prev.id === req.episodeId) continue;
      const overlap = computeJaccardNgramOverlapPct(req.scriptText, prev.scriptText, 3);
      if (overlap > maxJaccardOverlapPct) {
        maxJaccardOverlapPct = overlap;
        mostSimilarEpisodeId = prev.id;
      }
    }
  }
  const originalityScore = round2(Math.max(0, 100 - maxJaccardOverlapPct));
  if (maxJaccardOverlapPct >= 35) {
    const msg = `Anti-Slop phát hiện trùng lặp cấu trúc kịch bản ${maxJaccardOverlapPct}% (ngưỡng tối đa 35%) với tập ${mostSimilarEpisodeId ?? 'trước'}.`;
    blockedReasons.push(msg);
    issues.push({
      code: 'ANTI_SLOP_HIGH_NGRAM_OVERLAP',
      severity: 'error',
      field: 'scriptText',
      message: msg,
      fixHint: 'Viết lại góc tiếp cận, cấu trúc mở bài và ví dụ dẫn chứng để nâng độ nguyên bản ≥65%.',
    });
  } else if (maxJaccardOverlapPct >= 25) {
    warnings.push(`Độ trùng lặp N-gram ở mức cảnh báo (${maxJaccardOverlapPct}%). Nên làm mới câu mở đầu.`);
    issues.push({
      code: 'ANTI_SLOP_MODERATE_OVERLAP',
      severity: 'warning',
      field: 'scriptText',
      message: `Trùng lặp N-gram ${maxJaccardOverlapPct}% (mức cảnh báo 25–35%).`,
      fixHint: 'Đa dạng hóa từ ngữ và bố cục kể chuyện so với các tập gần nhất.',
    });
  }

  // 6. Thumbnail Mobile Rule (<= 4 words)
  const thumbnailWords = tokenizeNormalizedWords(req.thumbnailText);
  const thumbnailWordCount = thumbnailWords.length;
  if (thumbnailWordCount > 4) {
    const msg = `Chữ trên Thumbnail quá dài cho màn hình di động (${thumbnailWordCount} từ > giới hạn 4 từ).`;
    warnings.push(msg);
    issues.push({
      code: 'THUMBNAIL_MOBILE_WORD_LIMIT',
      severity: 'warning',
      field: 'thumbnailText',
      message: msg,
      fixHint: 'Rút gọn Thumbnail xuống tối đa 3–4 từ ngắn, tương phản cao.',
    });
  }

  // 7. C5 Same-Platform Duplicate Guard & Center-Safe / Native-Dialogue Warnings
  let samePlatformDuplicateSafe = true;
  const accountPrefix = req.platformAccountId ?? req.platform;
  const epKey = req.episodeId ?? 'ep';
  const accountKey = `${accountPrefix}:${req.languageCode}:${epKey}`;
  const existingKeys = req.existingAccountPublishKeys ?? [];

  if (existingKeys.includes(accountKey)) {
    samePlatformDuplicateSafe = false;
    const msg = `Same-Platform Duplicate Guard: Tập này đã được lên lịch/đăng cùng ngôn ngữ (${req.languageCode}) trên tài khoản ${accountPrefix}.`;
    blockedReasons.push(msg);
    issues.push({
      code: 'C5_SAME_PLATFORM_DUPLICATE',
      severity: 'error',
      field: 'platformAccountId',
      message: msg,
      fixHint: 'Mỗi ngôn ngữ bắt buộc gắn với 1 kênh/tài khoản vùng riêng biệt (1 language = 1 regional channel).',
    });
  } else if (
    req.caseId === 'C5' &&
    existingKeys.some((k) => k.startsWith(`${accountPrefix}:`) && k.endsWith(`:${epKey}`))
  ) {
    samePlatformDuplicateSafe = false;
    const msg = `Same-Platform Duplicate Guard (C5): Không đăng nhiều bản lồng tiếng khác ngôn ngữ của cùng 1 tập lên chung 1 tài khoản (${accountPrefix}).`;
    blockedReasons.push(msg);
    issues.push({
      code: 'C5_MULTI_LANG_SAME_CHANNEL_BLOCK',
      severity: 'error',
      field: 'platformAccountId',
      message: msg,
      fixHint: 'Tạo/chọn Platform Account riêng cho vùng ngôn ngữ đích (VD: kênh EN riêng, kênh JP riêng).',
    });
  }

  if (req.caseId === 'C5') {
    if (!req.centerSafeFraming) {
      const msg =
        'Cảnh báo Center-Safe Crop (C5): Video Master gốc chưa bật center_safe_framing — cắt 16:9→9:16 có nguy cơ mất chủ thể ở mép khung hình.';
      warnings.push(msg);
      issues.push({
        code: 'C5_MISSING_CENTER_SAFE_FRAMING',
        severity: 'warning',
        field: 'centerSafeFraming',
        message: msg,
        fixHint: 'Kiểm tra bản xem trước Center-Safe 9:16 tại Gate 3 hoặc bật center_safe_framing khi quay Master.',
      });
    }
    if (req.audioMode === 'native_dialogue_hero') {
      const msg =
        'Cảnh báo lồng tiếng (C5): Master gốc dùng native_dialogue_hero (có khẩu hình) — swap audio đa ngôn ngữ sẽ lộ lệch môi.';
      warnings.push(msg);
      issues.push({
        code: 'C5_NATIVE_DIALOGUE_DUB_WARNING',
        severity: 'warning',
        field: 'audioMode',
        message: msg,
        fixHint: 'Ưu tiên voiceover_first cho các tập dự định nhân bản đa ngôn ngữ bằng C5.',
      });
    }
  }

  // 8. Vietnam Visible Watermark Check
  const vnWatermarkSafe = !(req.usesFlowUiRender && req.targetMarketVietnam);
  if (!vnWatermarkSafe) {
    if (isCommercialContext || req.caseId === 'C4') {
      const msg =
        'Khóa Visible Watermark VN: Không dùng clip xuất từ Flow UI làm Master thương mại/Flagship tại Việt Nam.';
      blockedReasons.push(msg);
      issues.push({
        code: 'VN_VISIBLE_WATERMARK_COMMERCIAL_BLOCK',
        severity: 'error',
        field: 'usesFlowUiRender',
        message: msg,
        fixHint: 'Chuyển sang đường Gemini Omni API hoặc Vertex AI Veo GA để xuất bản sạch visible watermark.',
      });
    } else {
      warnings.push(PRICING_2026.vnVisibleWatermarkWarning);
      issues.push({
        code: 'VN_VISIBLE_WATERMARK_WARNING',
        severity: 'warning',
        field: 'usesFlowUiRender',
        message: PRICING_2026.vnVisibleWatermarkWarning,
        fixHint: 'Dùng API Track A/B nếu cần bản phát hành sạch visible watermark tại VN.',
      });
    }
  }

  const passed = blockedReasons.length === 0;

  return {
    passed,
    enforcedPrivacyStatus,
    flags: {
      passed,
      blockedReasons,
      warnings,
      vnWatermarkSafe,
      samePlatformDuplicateSafe,
      thumbnailWordCount,
      youtubePrivacyEnforced,
    },
    antiSlop: {
      originalityScore,
      maxJaccardOverlapPct,
      mostSimilarEpisodeId,
      comparedCount: prevList.length,
    },
    issues,
  };
}
