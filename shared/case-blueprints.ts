import { z } from 'zod';
import type {
  AspectRatio,
  AudioMode,
  CaseId,
  CaseSlug,
  GenerationTrack,
  PlatformType,
} from './domain';
import type { WorkflowEdge, WorkflowGraph, WorkflowNode } from './workflow';
import type { CaseAdvisorQuiz } from './api-contract';

// ============================================================================
// 6 Pure Production Case Blueprints + Upstream Module #14 + 3 NO-GO Traps
// ============================================================================

export interface CaseLaunchFieldSpec {
  key: string;
  label: string;
  type: 'text' | 'textarea' | 'number' | 'select' | 'boolean';
  defaultValue: string | number | boolean;
  options?: Array<{ value: string; label: string }>;
  helperText?: string;
}

export interface CaseBlueprint {
  id: CaseId;
  slug: CaseSlug;
  name: string;
  vietnameseTitle: string;
  tagline: string;
  bestFor: string;
  topologySummary: string;
  nodeCount: number;
  isParallel: boolean;
  usesVideoGeneration: boolean;
  supportsUpstreamRefModule: boolean;
  defaultAspectRatio: AspectRatio;
  defaultAudioMode: AudioMode;
  defaultPlatform: PlatformType;
  recommendedTrack: GenerationTrack;
  googleStack2026: string[];
  complianceGuardrails: string[];
  costRangeUsdLabel: string;
  typicalDurationSec: number;
  launchFields: CaseLaunchFieldSpec[];
  launchInputSchema: z.ZodTypeAny;
  defaultGraph: WorkflowGraph;
}

export interface NoGoTrap {
  id: string;
  title: string;
  whyDangerous: string;
  legalOrCostImpact: string;
  safeAlternativeCaseId: CaseId;
  safeAlternativeNote: string;
}

export const NO_GO_CLICKBAIT_TRAPS: NoGoTrap[] = [
  {
    id: 'NO_GO_AUTO_RSS_NEWSJACKING',
    title: 'Auto-RSS Newsjacking không qua Human Fact-Check',
    whyDangerous:
      'Tự động cào bài báo RSS rồi render video đăng hàng loạt dễ phát tán tin sai lệch, vi phạm bản quyền báo chí và bị YouTube/TikTok gắn cờ spam nội dung.',
    legalOrCostImpact: 'Tắt kiếm tiền YPP (Inauthentic Content) hoặc khóa kênh vĩnh viễn.',
    safeAlternativeCaseId: 'C1',
    safeAlternativeNote:
      'Dùng Case C1 (Audio-First Doc) kết hợp Upstream Module #14 + Human Gate 1 Fact-Check bắt buộc.',
  },
  {
    id: 'NO_GO_FAKE_YMYL_TESTIMONIAL',
    title: 'AI Avatar đóng giả chuyên gia YMYL hoặc kể trải nghiệm Testimonial giả',
    whyDangerous:
      'Dùng nhân vật AI tự xưng bác sĩ/chuyên gia tài chính hoặc đóng giả khách hàng thật kể trải nghiệm cá nhân ("tôi đã dùng 7 ngày khỏi hẳn").',
    legalOrCostImpact:
      'Vi phạm FTC 16 CFR Part 465 (phạt >$50,000/lần), EU AI Act Art. 50 & chính sách Deceptive Content.',
    safeAlternativeCaseId: 'C3',
    safeAlternativeNote:
      'Dùng Case C3 (UGC Hook Matrix) ở chế độ Product Demo trung thực + bật đủ 2 nhãn (#Ad/brand_content_toggle và is_aigc).',
  },
  {
    id: 'NO_GO_NAIVE_VEO_4K_FROM_SCRATCH',
    title: 'Render 100% Veo Standard 4K ngay từ nháp đầu cho video dài',
    whyDangerous:
      'Đốt trực tiếp $0.40–$0.60/giây với hệ số re-roll 2.5x–3.5x khi kịch bản và nhịp dựng chưa chốt, không thể hòa vốn CPM.',
    legalOrCostImpact: 'Chi phí thực tế $60–$127 cho mỗi phút video 4K trước khi ra bản duyệt cuối.',
    safeAlternativeCaseId: 'C4',
    safeAlternativeNote:
      'Dùng Case C4 (Hollywood Two-Pass Proxy-to-Master): nháp 360p Omni ($0.023/s) → Director Cut → chỉ upscale 1.0x hoặc master selective các shot chốt.',
  },
];

// ----------------------------------------------------------------------------
// Helper to build strictly typed nodes/edges cleanly
// ----------------------------------------------------------------------------

function makeEdge(
  id: string,
  source: string,
  target: string,
  opts?: { sourceHandle?: string; targetHandle?: string; label?: string },
): WorkflowEdge {
  return {
    id,
    source,
    target,
    ...(opts?.sourceHandle ? { sourceHandle: opts.sourceHandle } : {}),
    ...(opts?.targetHandle ? { targetHandle: opts.targetHandle } : {}),
    ...(opts?.label ? { label: opts.label } : {}),
  };
}

// ============================================================================
// C1 — audio_first_doc (8 nodes — Linear Audio-First)
// Trigger -> Script -> TTS+BGM FIRST -> Shot Director -> Video Gen -> FFmpeg Stitch+SRT -> G3 -> Publish
// ============================================================================

const c1Graph: WorkflowGraph = {
  nodes: [
    {
      id: 'c1_trigger',
      type: 'channel_series_trigger',
      label: '1. Trigger Kênh Tài Liệu',
      position: { x: 0, y: 120 },
      config: { mode: 'manual_episode', caseId: 'C1' },
    },
    {
      id: 'c1_script',
      type: 'story_script_agent',
      label: '2. Biên Kịch Audio-First',
      position: { x: 260, y: 120 },
      config: { mode: 'audio_first_narration', hookMaxWords3s: 12, targetDurationSec: 60 },
    },
    {
      id: 'c1_audio_first',
      type: 'audio_tts_bgm_engine',
      label: '3. Gemini 3.8 TTS + Lyria 3.5 TRƯỚC',
      position: { x: 520, y: 120 },
      config: {
        mode: 'voiceover_first',
        ttsModel: 'gemini-3.8-tts',
        bgmModel: 'lyria-3.5',
        language: 'vi-VN',
        lockBeatTimestamps: true,
      },
    },
    {
      id: 'c1_shot_director',
      type: 'shot_prompt_director',
      label: '4. Shot Director (B-Roll Không Mấp Máy Môi)',
      position: { x: 780, y: 120 },
      config: {
        mode: 'standard_shotlist',
        audioMode: 'voiceover_first',
        forbidLipSync: true,
        strictVeoValidator: true,
      },
    },
    {
      id: 'c1_video_gen',
      type: 'flow_bridge_handoff',
      label: '5. Google Flow B-Roll (Veo 3.1 Lite 720p)',
      position: { x: 1040, y: 120 },
      config: {
        mode: 'flow_t2v',
        flowMode: 'flow_t2v',
        flowQualityTier: 'veo_3_1_lite_720p',
        enginePreference: 'google_flow_extension',
        modelId: 'veo-3.1-lite-generate-001',
        resolution: '720p',
        pauseInDryRun: true,
        extractLastFrame: true,
        warnVnWatermark: true,
        cleanCommercialExport: true,
      },
      retryPolicy: { maxRetries: 2, budgetCapUsd: 12, backoffMs: 500 },
    },
    {
      id: 'c1_postprod',
      type: 'postprod_ffmpeg_assembler',
      label: '6. FFmpeg Stitch + SRT Tiếng Việt',
      position: { x: 1300, y: 120 },
      config: { mode: 'linear_timeline', generateSrt: true, emitPs1Fallback: true },
    },
    {
      id: 'c1_gate3',
      type: 'human_approval_gate',
      label: '7. Gate 3: Anti-Slop & Duyệt Xuất Bản',
      position: { x: 1560, y: 120 },
      config: {
        gate: 'G3_COMPLIANCE_PUBLISH',
        requireAntiSlopCheck: true,
        enforceYoutubePrivate: true,
      },
    },
    {
      id: 'c1_publish',
      type: 'multi_channel_publisher',
      label: '8. Publish (YT Private + Kit ZIP)',
      position: { x: 1820, y: 120 },
      config: {
        mode: 'publish_kit_and_draft',
        enforceYoutubePrivate: true,
        commitEpisodeState: false,
      },
    },
  ],
  edges: [
    makeEdge('c1_e1', 'c1_trigger', 'c1_script'),
    makeEdge('c1_e2', 'c1_script', 'c1_audio_first'),
    makeEdge('c1_e3', 'c1_audio_first', 'c1_shot_director'),
    makeEdge('c1_e4', 'c1_shot_director', 'c1_video_gen'),
    makeEdge('c1_e5', 'c1_video_gen', 'c1_postprod'),
    makeEdge('c1_e6', 'c1_postprod', 'c1_gate3'),
    makeEdge('c1_e7', 'c1_gate3', 'c1_publish'),
  ],
};

// ============================================================================
// C2 — serialized_micro_drama (11 nodes — Stateful Continuity + Hybrid QA)
// Trigger -> Bible+State[N-1] -> Script+Delta -> Contact Sheet -> Shot Director
// -> Flow Bridge/Omni -> Continuity Critic (pass | escalate -> G2) -> Post-Prod
// -> Compliance -> Publish + Commit State[N]
// ============================================================================

const c2Graph: WorkflowGraph = {
  nodes: [
    {
      id: 'c2_trigger',
      type: 'channel_series_trigger',
      label: '1. Trigger Series Tập N',
      position: { x: 0, y: 160 },
      config: { mode: 'manual_episode', caseId: 'C2' },
    },
    {
      id: 'c2_bible_state',
      type: 'bible_state_loader',
      label: '2. Nạp Visual Bible & State[N-1]',
      position: { x: 250, y: 160 },
      config: { mode: 'full_bible_and_state', enforceRefCeiling: true },
    },
    {
      id: 'c2_script_delta',
      type: 'story_script_agent',
      label: '3. Biên Kịch + State[N] Delta',
      position: { x: 500, y: 160 },
      config: { mode: 'serialized_drama_delta', hookMaxWords3s: 12 },
    },
    {
      id: 'c2_contact_sheet',
      type: 'contact_sheet_keyframer',
      label: '4. Contact Sheet 2x2 + FFmpeg Crop',
      position: { x: 750, y: 160 },
      config: {
        mode: 'contact_sheet_2x2',
        imageModel: 'nano-banana-2.1',
        autoSliceWithFfmpeg: true,
      },
    },
    {
      id: 'c2_shot_director',
      type: 'shot_prompt_director',
      label: '5. Shot Director & Veo Guard',
      position: { x: 1000, y: 160 },
      config: {
        mode: 'standard_shotlist',
        strictVeoValidator: true,
        maxExtendSteps: 2,
        heroDialogueMaxSec: 6,
      },
    },
    {
      id: 'c2_flow_bridge',
      type: 'flow_bridge_handoff',
      label: '6. Google Flow Ingredients & SceneBuilder',
      position: { x: 1250, y: 160 },
      config: {
        mode: 'flow_ingredients',
        flowMode: 'flow_ingredients',
        flowQualityTier: 'omni_1_2_720p',
        enginePreference: 'google_flow_extension',
        pauseInDryRun: true,
        extractLastFrame: true,
        warnVnWatermark: true,
      },
      retryPolicy: { maxRetries: 3, budgetCapUsd: 23, backoffMs: 500 },
    },
    {
      id: 'c2_continuity_critic',
      type: 'continuity_critic_gate',
      label: '7. Continuity Critic QA',
      position: { x: 1500, y: 160 },
      config: { mode: 'hybrid_ffprobe_vision', minPassScore: 7.5, requireManualInDryRun: true },
    },
    {
      id: 'c2_gate2_escalate',
      type: 'human_approval_gate',
      label: '8. Gate 2: Đạo Diễn Sửa Drift',
      position: { x: 1760, y: 310 },
      config: { gate: 'G2_VISUAL_CONTINUITY', requireChecklist: true },
    },
    {
      id: 'c2_postprod',
      type: 'postprod_ffmpeg_assembler',
      label: '9. FFmpeg Ghép Master + SRT',
      position: { x: 2020, y: 160 },
      config: { mode: 'linear_timeline', generateSrt: true, emitPs1Fallback: true },
    },
    {
      id: 'c2_compliance',
      type: 'compliance_packaging_gate',
      label: '10. Compliance & Anti-Slop Guard',
      position: { x: 2270, y: 160 },
      config: { mode: 'editorial_standard', enforceYoutubePrivate: true, maxThumbnailWords: 4 },
    },
    {
      id: 'c2_publish_commit',
      type: 'multi_channel_publisher',
      label: '11. Publish & Commit State[N]',
      position: { x: 2520, y: 160 },
      config: {
        mode: 'publish_and_commit_state',
        commitEpisodeState: true,
        enforceYoutubePrivate: true,
      },
    },
  ],
  edges: [
    makeEdge('c2_e1', 'c2_trigger', 'c2_bible_state'),
    makeEdge('c2_e2', 'c2_bible_state', 'c2_script_delta'),
    makeEdge('c2_e3', 'c2_script_delta', 'c2_contact_sheet'),
    makeEdge('c2_e4', 'c2_contact_sheet', 'c2_shot_director'),
    makeEdge('c2_e5', 'c2_shot_director', 'c2_flow_bridge'),
    makeEdge('c2_e6', 'c2_flow_bridge', 'c2_continuity_critic'),
    makeEdge('c2_e7_pass', 'c2_continuity_critic', 'c2_postprod', {
      sourceHandle: 'pass',
      label: 'pass',
    }),
    makeEdge('c2_e7_esc', 'c2_continuity_critic', 'c2_gate2_escalate', {
      sourceHandle: 'escalate',
      label: 'escalate',
    }),
    makeEdge('c2_e8', 'c2_gate2_escalate', 'c2_postprod', { label: 'approved' }),
    makeEdge('c2_e9', 'c2_postprod', 'c2_compliance'),
    makeEdge('c2_e10', 'c2_compliance', 'c2_publish_commit'),
  ],
};

// ============================================================================
// C3 — ugc_hook_matrix (8 nodes — Parallel Cartesian Fan-Out N x 1 x M)
// Trigger -> Split (N Hooks + 1 Body + M CTAs) -> [Gen N Hooks || Product KF -> Gen 1 Body]
// -> FFmpeg Cartesian Matrix -> FTC Commercial Compliance -> Publish
// ============================================================================

const c3Graph: WorkflowGraph = {
  nodes: [
    {
      id: 'c3_trigger',
      type: 'channel_series_trigger',
      label: '1. Trigger Chiến Dịch UGC',
      position: { x: 0, y: 160 },
      config: { mode: 'manual_episode', caseId: 'C3' },
    },
    {
      id: 'c3_split',
      type: 'story_script_agent',
      label: '2. Tách Ma Trận N Hooks × 1 Body × M CTAs',
      position: { x: 260, y: 160 },
      config: {
        mode: 'ugc_cartesian_splitter',
        hookCount: 5,
        ctaCount: 2,
        testimonialStyle: 'honest_product_demo',
      },
    },
    {
      id: 'c3_gen_hooks',
      type: 'flow_bridge_handoff',
      label: '3A. Google Flow N Hook Clips (T2V)',
      position: { x: 640, y: 40 },
      config: {
        mode: 'flow_t2v',
        flowMode: 'flow_t2v',
        flowQualityTier: 'omni_1_2_720p',
        enginePreference: 'google_flow_extension',
        modelId: 'gemini-omni-1.2-flash',
        resolution: '720p',
        branchRole: 'ugc_hooks',
        pauseInDryRun: false,
        extractLastFrame: true,
        warnVnWatermark: true,
      },
      retryPolicy: { maxRetries: 2, budgetCapUsd: 8, backoffMs: 500 },
    },
    {
      id: 'c3_product_kf',
      type: 'contact_sheet_keyframer',
      label: '3B. Khóa Product Plate (Zero-Redescription)',
      position: { x: 520, y: 270 },
      config: {
        mode: 'product_keyframe',
        imageModel: 'gemini-3.1-flash-image',
        packagingLocked: true,
        forbid360Spin: true,
      },
    },
    {
      id: 'c3_gen_body',
      type: 'flow_bridge_handoff',
      label: '4B. Google Flow 1 Locked Product Body',
      position: { x: 800, y: 270 },
      config: {
        mode: 'flow_ingredients',
        flowMode: 'flow_ingredients',
        flowQualityTier: 'flow_upscale_1080p',
        enginePreference: 'google_flow_extension',
        modelId: 'veo-3.1-fast-generate-001',
        resolution: '1080p',
        branchRole: 'ugc_locked_body',
        forbid360Spin: true,
        pauseInDryRun: false,
        extractLastFrame: true,
        warnVnWatermark: true,
      },
      retryPolicy: { maxRetries: 2, budgetCapUsd: 6, backoffMs: 500 },
    },
    {
      id: 'c3_matrix_assembler',
      type: 'postprod_ffmpeg_assembler',
      label: '5. FFmpeg Ghép Ma Trận N×1×M',
      position: { x: 1080, y: 160 },
      config: { mode: 'cartesian_ugc_matrix', generateSrt: true, emitPs1Fallback: true },
    },
    {
      id: 'c3_compliance_ftc',
      type: 'compliance_packaging_gate',
      label: '6. FTC 465 & Dual AI/Ad Disclosure Gate',
      position: { x: 1340, y: 160 },
      config: {
        mode: 'ugc_commercial_ftc',
        blockFakeFirstPersonTestimonial: true,
        requireCommercialAndAiLabels: true,
      },
    },
    {
      id: 'c3_publish',
      type: 'multi_channel_publisher',
      label: '7. Xuất Bộ Ad Variants + Publish Kit',
      position: { x: 1600, y: 160 },
      config: { mode: 'publish_kit_and_draft', enforceYoutubePrivate: true },
    },
  ],
  edges: [
    makeEdge('c3_e1', 'c3_trigger', 'c3_split'),
    makeEdge('c3_e2_hooks', 'c3_split', 'c3_gen_hooks', { label: 'N hooks' }),
    makeEdge('c3_e2_body', 'c3_split', 'c3_product_kf', { label: '1 locked body' }),
    makeEdge('c3_e3_body', 'c3_product_kf', 'c3_gen_body'),
    makeEdge('c3_e4_join_a', 'c3_gen_hooks', 'c3_matrix_assembler'),
    makeEdge('c3_e4_join_b', 'c3_gen_body', 'c3_matrix_assembler'),
    makeEdge('c3_e5', 'c3_matrix_assembler', 'c3_compliance_ftc'),
    makeEdge('c3_e6', 'c3_compliance_ftc', 'c3_publish'),
  ],
};

// ============================================================================
// C4 — proxy_to_master_previz (9 nodes — Two-Pass Quality Tiering)
// Trigger -> Script -> Shot Director -> Pass 1 Proxy 360p -> Animatic
// -> Director Cut Gate -> Pass 2 Selective Master -> Final Master -> Publish
// ============================================================================

const c4Graph: WorkflowGraph = {
  nodes: [
    {
      id: 'c4_trigger',
      type: 'channel_series_trigger',
      label: '1. Trigger Flagship Previz',
      position: { x: 0, y: 120 },
      config: { mode: 'manual_episode', caseId: 'C4' },
    },
    {
      id: 'c4_script',
      type: 'story_script_agent',
      label: '2. Kịch Bản Điện Ảnh Flagship',
      position: { x: 250, y: 120 },
      config: { mode: 'cinematic_previz_script', targetDurationSec: 60 },
    },
    {
      id: 'c4_shot_director',
      type: 'shot_prompt_director',
      label: '3. Shot Director & Camera Grammar',
      position: { x: 500, y: 120 },
      config: { mode: 'standard_shotlist', strictVeoValidator: true },
    },
    {
      id: 'c4_pass1_proxy',
      type: 'flow_bridge_handoff',
      label: '4. Pass 1 Flow Proxy 360p (1 cr/s)',
      position: { x: 750, y: 120 },
      config: {
        mode: 'proxy_draft_handoff',
        flowMode: 'flow_t2v',
        flowQualityTier: 'omni_1_2_360p_proxy',
        enginePreference: 'google_flow_extension',
        modelId: 'gemini-omni-1.2-flash',
        resolution: '360p',
        pauseInDryRun: true,
        extractLastFrame: true,
        warnVnWatermark: true,
      },
      retryPolicy: { maxRetries: 3, budgetCapUsd: 6, backoffMs: 400 },
    },
    {
      id: 'c4_animatic',
      type: 'postprod_ffmpeg_assembler',
      label: '5. FFmpeg Ghép Animatic Nháp',
      position: { x: 1000, y: 120 },
      config: { mode: 'animatic_rough_cut', generateSrt: false, emitPs1Fallback: true },
    },
    {
      id: 'c4_director_cut',
      type: 'human_approval_gate',
      label: '6. Director Cut Gate (Chọn Shot Master)',
      position: { x: 1250, y: 120 },
      config: {
        gate: 'G2_DIRECTOR_CUT',
        pass2StrategyOptions: ['omni_standalone_upscale', 'veo_keyframe_rerender'],
      },
    },
    {
      id: 'c4_pass2_master',
      type: 'flow_bridge_handoff',
      label: '7. Pass 2 Flow Upscale 1080p/4K (hoặc API Master)',
      position: { x: 1500, y: 120 },
      config: {
        mode: 'flow_scenebuilder',
        flowMode: 'flow_scenebuilder',
        flowQualityTier: 'flow_upscale_1080p',
        enginePreference: 'google_flow_extension',
        modelId: 'gemini-omni-1.2-flash',
        resolution: '1080p',
        pass2Strategy: 'omni_standalone_upscale',
        pauseInDryRun: true,
        extractLastFrame: true,
        warnVnWatermark: true,
      },
      retryPolicy: { maxRetries: 2, budgetCapUsd: 18, backoffMs: 500 },
    },
    {
      id: 'c4_final_master',
      type: 'postprod_ffmpeg_assembler',
      label: '8. FFmpeg Final Master 1080p/4K + SRT',
      position: { x: 1750, y: 120 },
      config: { mode: 'linear_timeline', generateSrt: true, emitPs1Fallback: true },
    },
    {
      id: 'c4_publish',
      type: 'multi_channel_publisher',
      label: '9. Publish Master (Sạch Watermark VN)',
      position: { x: 2000, y: 120 },
      config: { mode: 'publish_kit_and_draft', enforceYoutubePrivate: true },
    },
  ],
  edges: [
    makeEdge('c4_e1', 'c4_trigger', 'c4_script'),
    makeEdge('c4_e2', 'c4_script', 'c4_shot_director'),
    makeEdge('c4_e3', 'c4_shot_director', 'c4_pass1_proxy'),
    makeEdge('c4_e4', 'c4_pass1_proxy', 'c4_animatic'),
    makeEdge('c4_e5', 'c4_animatic', 'c4_director_cut'),
    makeEdge('c4_e6', 'c4_director_cut', 'c4_pass2_master'),
    makeEdge('c4_e7', 'c4_pass2_master', 'c4_final_master'),
    makeEdge('c4_e8', 'c4_final_master', 'c4_publish'),
  ],
};

// ============================================================================
// C5 — repurpose_multilang_hub (6 nodes — Zero-Video-Gen Parallel Fan-Out)
// Trigger (Master) -> [Center-Safe 9:16 Slicer || Multi-Lang Cultural Dub]
// -> Same-Platform Duplicate Guard -> G3 Cultural -> Multi-Region Publish
// ============================================================================

const c5Graph: WorkflowGraph = {
  nodes: [
    {
      id: 'c5_trigger',
      type: 'channel_series_trigger',
      label: '1. Nạp Master Video Đã Thắng',
      position: { x: 0, y: 150 },
      config: { mode: 'master_input', caseId: 'C5' },
    },
    {
      id: 'c5_slicer_9_16',
      type: 'repurpose_localize_engine',
      label: '2A. Center-Safe 9:16 Slicer (FFmpeg)',
      position: { x: 300, y: 50 },
      config: {
        mode: 'center_safe_9_16_slicer',
        shortClipCount: 3,
        checkCenterSafeFraming: true,
      },
    },
    {
      id: 'c5_multilang_dub',
      type: 'repurpose_localize_engine',
      label: '2B. Multi-Lang Cultural Dub (TTS + Swap)',
      position: { x: 300, y: 250 },
      config: {
        mode: 'multilang_cultural_dub',
        targetLanguages: ['en-US', 'ja-JP'],
        ttsModel: 'gemini-3.8-tts',
      },
    },
    {
      id: 'c5_compliance_dup',
      type: 'compliance_packaging_gate',
      label: '3. Same-Platform Duplicate & Framing Guard',
      position: { x: 640, y: 150 },
      config: {
        mode: 'multilang_duplicate_guard',
        enforceOneLangPerChannel: true,
        enforceYoutubePrivate: true,
      },
    },
    {
      id: 'c5_gate3_cultural',
      type: 'human_approval_gate',
      label: '4. Gate 3: Duyệt Văn Hóa & Phụ Đề',
      position: { x: 920, y: 150 },
      config: { gate: 'G3_COMPLIANCE_PUBLISH', requireChecklist: true },
    },
    {
      id: 'c5_publish_regions',
      type: 'multi_channel_publisher',
      label: '5. Phân Phối Đa Vùng (Zero Video Gen)',
      position: { x: 1200, y: 150 },
      config: { mode: 'multi_region_publish', enforceYoutubePrivate: true },
    },
  ],
  edges: [
    makeEdge('c5_e1_a', 'c5_trigger', 'c5_slicer_9_16', { label: '9:16 shorts' }),
    makeEdge('c5_e1_b', 'c5_trigger', 'c5_multilang_dub', { label: 'dub EN/JP' }),
    makeEdge('c5_e2_a', 'c5_slicer_9_16', 'c5_compliance_dup'),
    makeEdge('c5_e2_b', 'c5_multilang_dub', 'c5_compliance_dup'),
    makeEdge('c5_e3', 'c5_compliance_dup', 'c5_gate3_cultural'),
    makeEdge('c5_e4', 'c5_gate3_cultural', 'c5_publish_regions'),
  ],
};

// ============================================================================
// C6 — beat_sync_trailer (8 nodes — Music BPM-First Match-Cut)
// Trigger -> Lyria 3.5 + Beat-Bar Grid -> Paired Start/End Keyframes
// -> Shot Director (muted) -> First/Last Frame Gen -> Beat-Locked Concat -> G3 -> Publish
// ============================================================================

const c6Graph: WorkflowGraph = {
  nodes: [
    {
      id: 'c6_trigger',
      type: 'channel_series_trigger',
      label: '1. Trigger Trailer / Music Visual',
      position: { x: 0, y: 120 },
      config: { mode: 'manual_episode', caseId: 'C6' },
    },
    {
      id: 'c6_lyria_bpm',
      type: 'audio_tts_bgm_engine',
      label: '2. Lyria 3.5 + Beat-Bar Grid (60/bpm×4)',
      position: { x: 260, y: 120 },
      config: {
        mode: 'lyria_bpm_grid',
        bgmModel: 'lyria-3.5',
        bpm: 124,
        beatsPerBar: 4,
        detectRmsDrop: true,
      },
    },
    {
      id: 'c6_paired_kf',
      type: 'contact_sheet_keyframer',
      label: '3. Paired Start/End Keyframes',
      position: { x: 520, y: 120 },
      config: {
        mode: 'paired_start_end',
        imageModel: 'nano-banana-2.1',
        autoSliceWithFfmpeg: true,
      },
    },
    {
      id: 'c6_shot_director',
      type: 'shot_prompt_director',
      label: '4. Shot Director (Muted, Cấm Ref+LastFrame)',
      position: { x: 780, y: 120 },
      config: {
        mode: 'beat_locked_muted',
        audioMode: 'lyria_bpm_grid',
        forbidBackgroundMusicInVideo: true,
        strictVeoValidator: true,
      },
    },
    {
      id: 'c6_matchcut_gen',
      type: 'flow_bridge_handoff',
      label: '5. Google Flow Frames Match-Cut',
      position: { x: 1040, y: 120 },
      config: {
        mode: 'flow_frames_matchcut',
        flowMode: 'flow_frames_matchcut',
        flowQualityTier: 'flow_upscale_1080p',
        enginePreference: 'google_flow_extension',
        modelId: 'veo-3.1-fast-generate-001',
        resolution: '1080p',
        pauseInDryRun: true,
        extractLastFrame: true,
        warnVnWatermark: true,
      },
      retryPolicy: { maxRetries: 2, budgetCapUsd: 15, backoffMs: 500 },
    },
    {
      id: 'c6_beat_concat',
      type: 'postprod_ffmpeg_assembler',
      label: '6. FFmpeg Beat-Locked Concat',
      position: { x: 1300, y: 120 },
      config: { mode: 'beat_locked_concat', generateSrt: false, emitPs1Fallback: true },
    },
    {
      id: 'c6_gate3',
      type: 'human_approval_gate',
      label: '7. Gate 3: Duyệt Nhịp & Content ID',
      position: { x: 1560, y: 120 },
      config: { gate: 'G3_COMPLIANCE_PUBLISH', enforceYoutubePrivate: true },
    },
    {
      id: 'c6_publish',
      type: 'multi_channel_publisher',
      label: '8. Publish Trailer + Kit ZIP',
      position: { x: 1820, y: 120 },
      config: { mode: 'publish_kit_and_draft', enforceYoutubePrivate: true },
    },
  ],
  edges: [
    makeEdge('c6_e1', 'c6_trigger', 'c6_lyria_bpm'),
    makeEdge('c6_e2', 'c6_lyria_bpm', 'c6_paired_kf'),
    makeEdge('c6_e3', 'c6_paired_kf', 'c6_shot_director'),
    makeEdge('c6_e4', 'c6_shot_director', 'c6_matchcut_gen'),
    makeEdge('c6_e5', 'c6_matchcut_gen', 'c6_beat_concat'),
    makeEdge('c6_e6', 'c6_beat_concat', 'c6_gate3'),
    makeEdge('c6_e7', 'c6_gate3', 'c6_publish'),
  ],
};

// ============================================================================
// Blueprint Registry (6 Pure Cases)
// ============================================================================

export const CASE_BLUEPRINTS: Record<CaseId, CaseBlueprint> = {
  C1: {
    id: 'C1',
    slug: 'audio_first_doc',
    name: 'Audio-First Faceless Storytelling / Documentary',
    vietnameseTitle: 'C1: Kể Chuyện / Tài Liệu Không Lộ Mặt (Audio-First)',
    tagline: 'Chốt giọng đọc Gemini 3.8 TTS & nhạc Lyria 3.5 TRƯỚC rồi mới dựng B-Roll khớp giây.',
    bestFor: 'Kênh lịch sử, tài liệu, giải thích, kể chuyện không lộ mặt (VD: "Sử Việt Điện Ảnh").',
    topologySummary:
      '8 node — Google Flow-First Audio-First: Trigger → Script → TTS+BGM TRƯỚC → Shot Director → Google Flow B-Roll → FFmpeg Stitch+SRT → G3 → Publish',
    nodeCount: c1Graph.nodes.length,
    isParallel: false,
    usesVideoGeneration: true,
    supportsUpstreamRefModule: true,
    defaultAspectRatio: '16:9',
    defaultAudioMode: 'voiceover_first',
    defaultPlatform: 'youtube_long',
    recommendedTrack: 'flow_ui_bridge',
    googleStack2026: [
      'Google Flow (Chrome MV3 Side-Panel · Veo 3.1 Lite 5–10 cr/clip · Free 50/day · Plus 200 · Pro 1,000 · Ultra 10k–25k/mo)',
      'Gemini 3.8 TTS tiếng Việt ($9/1M audio tokens) + Lyria 3.5 ($0.08/bài, sạch Content ID)',
      'Advanced Fallback: Official API (Veo 3.1 Lite $0.05/s / Omni $0.07/s — sạch visible watermark VN)',
    ],
    complianceGuardrails: [
      'Khóa voiceover_first (cấm mấp máy môi, bảo toàn 6 thanh điệu tiếng Việt)',
      'Anti-Slop Jaccard N-gram chống tắt kiếm tiền YPP (Inauthentic Content)',
      'Ép cứng YouTube privacyStatus: "private" + containsSyntheticMedia: true · Lưu ý visible watermark VN trên Flow UI',
    ],
    costRangeUsdLabel: '~80–160 Flow Credits / tập 60s (AI Pro $19.99/mo · API Fallback $8–$12)',
    typicalDurationSec: 60,
    launchFields: [
      { key: 'topic', label: 'Chủ đề lịch sử / tài liệu', type: 'text', defaultValue: 'Trận Bạch Đằng 938 — Thủy Triều Và Bãi Cọc' },
      { key: 'durationSec', label: 'Thời lượng mục tiêu (giây)', type: 'number', defaultValue: 60 },
      {
        key: 'videoModel',
        label: 'Model sinh B-Roll',
        type: 'select',
        defaultValue: 'veo-3.1-lite-generate-001',
        options: [
          { value: 'veo-3.1-lite-generate-001', label: 'Veo 3.1 Lite ($0.05/s · 720p)' },
          { value: 'gemini-omni-1.2-flash', label: 'Gemini Omni Flash ($0.07/s · 720p)' },
        ],
      },
      { key: 'centerSafeFraming', label: 'Khóa Center-Safe (sẵn sàng tái chế 9:16)', type: 'boolean', defaultValue: true },
    ],
    launchInputSchema: z.object({
      topic: z.string().min(3),
      durationSec: z.number().int().min(15).max(300).default(60),
      videoModel: z.enum(['veo-3.1-lite-generate-001', 'gemini-omni-1.2-flash']).default('veo-3.1-lite-generate-001'),
      centerSafeFraming: z.boolean().default(true),
    }),
    defaultGraph: c1Graph,
  },
  C2: {
    id: 'C2',
    slug: 'serialized_micro_drama',
    name: 'Serialized Micro-Drama / Character Continuity',
    vietnameseTitle: 'C2: Phim Ngắn Nhiều Tập Liên Kết Nhân Vật & Cốt Truyện',
    tagline: 'Khóa Visual Bible + Contact Sheet 2x2 + Sổ cái State[N-1] → State[N] chỉ commit sau Gate 3.',
    bestFor: 'Phim ngắn Sci-Fi/Drama nhiều tập giữ đồng nhất nhân vật & mạch truyện (VD: "Sài Gòn 2099").',
    topologySummary:
      '11 node — Google Flow-First Stateful Continuity: Trigger → Bible+State[N-1] → Script+Delta → Contact Sheet → Shot Director → Google Flow Ingredients/SceneBuilder → Critic QA (pass / escalate→G2) → Post-Prod → Compliance → Publish+Commit State[N]',
    nodeCount: c2Graph.nodes.length,
    isParallel: false,
    usesVideoGeneration: true,
    supportsUpstreamRefModule: true,
    defaultAspectRatio: '9:16',
    defaultAudioMode: 'voiceover_first',
    defaultPlatform: 'youtube_shorts',
    recommendedTrack: 'flow_ui_bridge',
    googleStack2026: [
      'Google Flow Ingredients-to-Video & SceneBuilder (Chrome Side-Panel 1-Click Fill + Armed Auto-Catch + last_frame.png)',
      'Nano Banana 2.1 Contact Sheet 2x2 + local FFmpeg -vf crop (giảm 4x tiền ảnh)',
      'Hybrid Continuity QA (ffprobe + Rubric 5 trục Dry-Run / Gemini Vision Live) · Optional API Fallback',
    ],
    complianceGuardrails: [
      'Cấm gộp referenceImages + lastFrame trên Veo/Flow; chặn chuỗi extend > 2 bước',
      'native_dialogue_hero chỉ dùng cho cận cảnh ≤6s 1 người nói (tự tắt TTS)',
      'Chỉ commit State[N] vào Series sau khi tập qua duyệt Gate 3',
    ],
    costRangeUsdLabel: '~180–360 Flow Credits / tập 60s (AI Pro/Ultra · API Fallback $12–$23)',
    typicalDurationSec: 60,
    launchFields: [
      { key: 'episodeHook', label: 'Móc nối tập mới (Hook 3s)', type: 'text', defaultValue: 'Con chip trong tay Linh bất ngờ phát sóng khắp Quận 4.' },
      {
        key: 'contactSheetGrid',
        label: 'Lưới Contact Sheet nhân vật/cảnh',
        type: 'select',
        defaultValue: '2x2',
        options: [
          { value: '2x2', label: '2x2 (4 góc/tấm — tiết kiệm 4x)' },
          { value: '3x3', label: '3x3 (9 góc/tấm — storyboard chi tiết)' },
        ],
      },
      { key: 'useFlowBridge', label: 'Dùng Google Flow Companion Bridge (tạm dừng duyệt take)', type: 'boolean', defaultValue: true },
    ],
    launchInputSchema: z.object({
      episodeHook: z.string().min(3),
      contactSheetGrid: z.enum(['2x2', '3x3']).default('2x2'),
      useFlowBridge: z.boolean().default(true),
    }),
    defaultGraph: c2Graph,
  },
  C3: {
    id: 'C3',
    slug: 'ugc_hook_matrix',
    name: 'E-Commerce / Product UGC Hook Matrix',
    vietnameseTitle: 'C3: Ma Trận Quảng Cáo Sản Phẩm UGC (N Hooks × 1 Body × M CTAs)',
    tagline: 'Chạy song song N Hook và 1 Product Body khóa bao bì, ghép Cartesian Matrix tiết kiệm >70% chi phí.',
    bestFor: 'TikTok Shop, Shopee Affiliate, D2C Brand cần test nhiều Hook chống creative fatigue.',
    topologySummary:
      '8 node — Google Flow-First Parallel Cartesian Fan-Out (N×1×M): Trigger → Split → [Google Flow N Hooks || Product Keyframe → Google Flow 1 Locked Body] → FFmpeg Matrix → FTC Compliance → Publish',
    nodeCount: c3Graph.nodes.length,
    isParallel: true,
    usesVideoGeneration: true,
    supportsUpstreamRefModule: true,
    defaultAspectRatio: '9:16',
    defaultAudioMode: 'voiceover_first',
    defaultPlatform: 'tiktok',
    recommendedTrack: 'flow_ui_bridge',
    googleStack2026: [
      'Google Flow T2V (N Hooks) + Flow Ingredients-to-Video (1 Locked Product Body via Chrome Side-Panel)',
      'gemini-3.1-flash-image ($0.067/1K — giữ sắc nét nhãn bao bì) + Local FFmpeg Cartesian N×1×M Matrix',
      'Advanced Fallback: Official API (Omni/Veo — bắt buộc nếu chạy thương mại sạch visible watermark tại VN)',
    ],
    complianceGuardrails: [
      'FTC 16 CFR Part 465 + EU AI Act Art. 50: Cấm Fake First-Person Testimonial, ép khung Product Demo trung thực',
      'Bắt buộc tách 2 nhãn: Thương mại (#Ad / brand_content_toggle) VÀ AI (is_aigc)',
      'Prompt Guard: Luật Zero-Redescription bao bì & cấm camera xoay 360° nhanh',
    ],
    costRangeUsdLabel: '~100–200 Flow Credits / 10 biến thể (API thương mại VN $7–$12)',
    typicalDurationSec: 20,
    launchFields: [
      { key: 'productName', label: 'Tên sản phẩm (khớp Product Plate)', type: 'text', defaultValue: 'Cà Phê Phin Lạnh Đắk Lắk — Bản Lon 250ml' },
      { key: 'hookCount', label: 'Số biến thể Hook (N)', type: 'number', defaultValue: 5 },
      { key: 'ctaCount', label: 'Số biến thể CTA (M)', type: 'number', defaultValue: 2 },
      { key: 'isCommercialAd', label: 'Chiến dịch quảng cáo thương mại (bật kiểm FTC/Ad)', type: 'boolean', defaultValue: true },
    ],
    launchInputSchema: z.object({
      productName: z.string().min(2),
      hookCount: z.number().int().min(1).max(10).default(5),
      ctaCount: z.number().int().min(1).max(5).default(2),
      isCommercialAd: z.boolean().default(true),
    }),
    defaultGraph: c3Graph,
  },
  C4: {
    id: 'C4',
    slug: 'proxy_to_master_previz',
    name: 'Hollywood Two-Pass Proxy-to-Master Previz',
    vietnameseTitle: 'C4: Dựng Nháp Proxy 360p → Duyệt Cut → Nâng Cấp Master 1080p/4K',
    tagline: 'Thử nghiệm rẻ ở 360p ($0.023/s), chỉ nâng cấp các shot qua Director Cut — giảm 60–70% chi phí.',
    bestFor: 'Kênh YouTube flagship CPM cao, TVC điện ảnh cần 1080p/4K nhưng tránh cháy tiền re-roll.',
    topologySummary:
      '9 node — Google Flow-First Two-Pass Previz: Trigger → Script → Shot Director → Flow Proxy 360p (1 cr/s) → Animatic → Director Cut Gate → Flow Upscale / API Master → Final Master → Publish',
    nodeCount: c4Graph.nodes.length,
    isParallel: false,
    usesVideoGeneration: true,
    supportsUpstreamRefModule: false,
    defaultAspectRatio: '16:9',
    defaultAudioMode: 'voiceover_first',
    defaultPlatform: 'youtube_long',
    recommendedTrack: 'flow_ui_bridge',
    googleStack2026: [
      'Pass 1: Google Flow Proxy 360p (1 cr/s) via Chrome Side-Panel + Local FFmpeg Animatic',
      'Pass 2A: Google Flow Upscale 1080p/4K hoặc Omni Standalone Video Upscaling (~1.0x, giữ nguyên chuyển động)',
      'Pass 2B: Advanced API Fallback — Keyframe-Locked Re-render sang Veo Standard (1.5x re-roll Pha 2, sạch watermark VN)',
    ],
    complianceGuardrails: [
      'Không dùng bản Flow UI có visible watermark tại VN làm Master thương mại (chuyển sang API Fallback cho bản chốt)',
      'Hiển thị minh bạch chênh lệch hệ số re-roll: Omni Upscale (~1.0x) vs Veo Cross-Model (1.5x)',
      'Bắt buộc qua Director Cut Gate trước khi đốt credit/ngân sách Pha 2',
    ],
    costRangeUsdLabel: '~120–240 Flow Credits (Proxy 1 cr/s → Upscale) · API Master $11–$20',
    typicalDurationSec: 60,
    launchFields: [
      { key: 'projectTitle', label: 'Tên phim / TVC Flagship', type: 'text', defaultValue: 'Sài Gòn Trên Mây — Teaser 4K' },
      {
        key: 'pass2Strategy',
        label: 'Chiến lược Pha 2 (Pass 2 Master)',
        type: 'select',
        defaultValue: 'omni_standalone_upscale',
        options: [
          { value: 'omni_standalone_upscale', label: 'Omni Standalone Upscaling (~1.0x — giữ nguyên chuyển động)' },
          { value: 'veo_keyframe_rerender', label: 'Cross-Model Keyframe Re-render Veo Std (1.5x re-roll Pha 2)' },
        ],
      },
      {
        key: 'targetMasterResolution',
        label: 'Độ phân giải Master',
        type: 'select',
        defaultValue: '1080p',
        options: [
          { value: '1080p', label: '1080p Full HD' },
          { value: '4k', label: '4K UHD' },
        ],
      },
    ],
    launchInputSchema: z.object({
      projectTitle: z.string().min(2),
      pass2Strategy: z.enum(['omni_standalone_upscale', 'veo_keyframe_rerender']).default('omni_standalone_upscale'),
      targetMasterResolution: z.enum(['1080p', '4k']).default('1080p'),
    }),
    defaultGraph: c4Graph,
  },
  C5: {
    id: 'C5',
    slug: 'repurpose_multilang_hub',
    name: 'Repurpose Pyramid & Multi-Lang Cultural Hub',
    vietnameseTitle: 'C5: Tái Chế 9:16 & Lồng Tiếng Đa Ngôn Ngữ (Zero-Video-Gen)',
    tagline:
      'Tái chế Google Flow Master đã có (hoặc nhập từ Takeout/Folder) → Center-Safe 9:16 + lồng tiếng đa vùng bằng FFmpeg + TTS dưới $0.50/tập (0 Flow Credits).',
    bestFor:
      'Nhân 3–5x độ phủ từ 1 tập Google Flow Master đã thắng sang Shorts/TikTok/Reels & thị trường EN/JP/KR/ES.',
    topologySummary:
      '6 node — Zero-Video-Gen Parallel Fan-Out: Trigger (Google Flow Master) → [Center-Safe 9:16 Slicer || Multi-Lang Cultural Dub] → Duplicate Guard → G3 Cultural → Multi-Region Publish',
    nodeCount: c5Graph.nodes.length,
    isParallel: true,
    usesVideoGeneration: false,
    supportsUpstreamRefModule: false,
    defaultAspectRatio: '9:16',
    defaultAudioMode: 'voiceover_first',
    defaultPlatform: 'youtube_shorts',
    recommendedTrack: 'local_ffmpeg_zero_gen',
    googleStack2026: [
      'ZERO Video Generation / 0 Flow Credits — tận dụng Google Flow Master hoặc clip nhập từ Flow Takeout/Folder!',
      'Local FFmpeg Center-Safe Crop (16:9→9:16) + Audio Track Swap',
      'Gemini 3.8 TTS đa ngôn ngữ + Nano Banana 2.1 thumbnail bản địa hóa',
    ],
    complianceGuardrails: [
      'Gọi đúng kỹ thuật Center-Safe Crop; cảnh báo nếu Master thiếu center_safe_framing hoặc dùng native_dialogue_hero',
      'Same-Platform Duplicate Guard: bắt buộc 1 ngôn ngữ = 1 kênh/tài khoản vùng riêng',
      'Ép cứng YouTube privacyStatus: "private" tới khi duyệt phụ đề & bản địa hóa văn hóa',
    ],
    costRangeUsdLabel: '<$0.50 / tập (3 Shorts + 1 ngôn ngữ mới — ROI cao nhất)',
    typicalDurationSec: 60,
    launchFields: [
      { key: 'shortClipCount', label: 'Số clip Shorts 9:16 cắt từ Master', type: 'number', defaultValue: 3 },
      {
        key: 'targetLanguage',
        label: 'Ngôn ngữ đích lồng tiếng',
        type: 'select',
        defaultValue: 'en-US',
        options: [
          { value: 'en-US', label: 'English (US / Global)' },
          { value: 'ja-JP', label: 'Japanese (JP)' },
          { value: 'ko-KR', label: 'Korean (KR)' },
          { value: 'es-ES', label: 'Spanish (ES/LATAM)' },
        ],
      },
      { key: 'masterHasCenterSafe', label: 'Master gốc đã khóa center_safe_framing', type: 'boolean', defaultValue: true },
    ],
    launchInputSchema: z.object({
      shortClipCount: z.number().int().min(1).max(6).default(3),
      targetLanguage: z.enum(['en-US', 'ja-JP', 'ko-KR', 'es-ES']).default('en-US'),
      masterHasCenterSafe: z.boolean().default(true),
    }),
    defaultGraph: c5Graph,
  },
  C6: {
    id: 'C6',
    slug: 'beat_sync_trailer',
    name: 'Beat-Sync Music Visual / Trailer',
    vietnameseTitle: 'C6: Trailer / MV Khớp Nhịp BPM & Match-Cut (Music-First)',
    tagline: 'Sinh nhạc Lyria 3.5 & lưới Beat-Bar (60/bpm×4) TRƯỚC, khóa cặp Start/End Frame chuyển cảnh mượt.',
    bestFor: 'Trailer mùa mới cho series, MV ca nhạc AI, showcase kiến trúc/thời trang khớp nhịp nhạc.',
    topologySummary:
      '8 node — Google Flow-First Music BPM Match-Cut: Trigger → Lyria 3.5 + Beat-Bar Grid → Paired Start/End Contact Sheet → Shot Director (muted) → Google Flow Frames Match-Cut → Beat-Locked Concat → G3 → Publish',
    nodeCount: c6Graph.nodes.length,
    isParallel: false,
    usesVideoGeneration: true,
    supportsUpstreamRefModule: true,
    defaultAspectRatio: '16:9',
    defaultAudioMode: 'lyria_bpm_grid',
    defaultPlatform: 'youtube_long',
    recommendedTrack: 'flow_ui_bridge',
    googleStack2026: [
      'Google Flow Frames-to-Video Match-Cut (Start/End Frame copy 1-click trên Chrome Side-Panel)',
      'Lyria 3.5 ($0.08/bài, sạch Content ID) + Deterministic Beat-Bar Grid (60/bpm×4)',
      'Advanced Fallback: Vertex AI Veo 3.1 Fast 1080p ($0.12/s — sạch visible watermark VN)',
    ],
    complianceGuardrails: [
      'Validator cứng cấm kẹp referenceImages vào chế độ first_last_frame trên Veo/Flow',
      'Tắt nhạc nền trong prompt sinh video để không đè track Lyria 3.5',
      'Đảm bảo Shorts >60s không dính Content ID bên thứ 3',
    ],
    costRangeUsdLabel: '~140–280 Flow Credits / trailer 48s (API Fallback $6–$15)',
    typicalDurationSec: 48,
    launchFields: [
      { key: 'trailerTheme', label: 'Chủ đề Trailer / Showcase', type: 'text', defaultValue: 'Sài Gòn 2099 — Mùa 1 Official Trailer' },
      { key: 'bpm', label: 'Nhịp độ BPM (Lyria 3.5)', type: 'number', defaultValue: 124 },
      { key: 'beatsPerBar', label: 'Số phách mỗi ô nhịp (bar)', type: 'number', defaultValue: 4 },
    ],
    launchInputSchema: z.object({
      trailerTheme: z.string().min(2),
      bpm: z.number().int().min(60).max(180).default(124),
      beatsPerBar: z.number().int().min(2).max(8).default(4),
    }),
    defaultGraph: c6Graph,
  },
};

export const CASE_BLUEPRINT_LIST: CaseBlueprint[] = Object.values(CASE_BLUEPRINTS);

// ============================================================================
// Upstream Module #14 Attachment Helper (Reference Shot-DNA Extractor + Gate 1)
// ============================================================================

export function attachUpstreamReferenceModule(
  baseGraph: WorkflowGraph,
  caseId: CaseId,
): WorkflowGraph {
  const nodes: WorkflowNode[] = baseGraph.nodes.map((n) => ({
    ...n,
    position: { ...n.position },
    config: { ...n.config },
  }));
  const edges: WorkflowEdge[] = baseGraph.edges.map((e) => ({ ...e }));

  if (nodes.some((n) => n.type === 'reference_video_analyzer')) {
    return { nodes, edges };
  }

  const triggerNode = nodes.find((n) => n.type === 'channel_series_trigger') ?? nodes[0];
  if (!triggerNode) {
    return { nodes, edges };
  }

  const outgoingFromTrigger = edges.filter((e) => e.source === triggerNode.id);
  const remainingEdges = edges.filter((e) => e.source !== triggerNode.id);

  // Shift all non-trigger nodes to the right so dag layout stays readable
  for (const node of nodes) {
    if (node.id !== triggerNode.id) {
      node.position.x += 520;
    }
  }

  const analyzerId = `${caseId.toLowerCase()}_upstream_ref_analyzer`;
  const gate1Id = `${caseId.toLowerCase()}_upstream_gate1_factcheck`;

  const analyzerNode: WorkflowNode = {
    id: analyzerId,
    type: 'reference_video_analyzer',
    label: 'Upstream #14: Shot-DNA Extractor',
    position: { x: triggerNode.position.x + 260, y: triggerNode.position.y },
    config: {
      mode: 'local_mp4_ffmpeg',
      sceneThreshold: 0.35,
      minOriginalityPct: 75,
    },
  };

  const gate1Node: WorkflowNode = {
    id: gate1Id,
    type: 'human_approval_gate',
    label: 'Gate 1: Fact-Check & Originality ≥75%',
    position: { x: triggerNode.position.x + 520, y: triggerNode.position.y },
    config: {
      gate: 'G1_STORY_FACT',
      minOriginalityPct: 75,
      requireChecklist: true,
    },
  };

  const newEdges: WorkflowEdge[] = [
    makeEdge(`${caseId.toLowerCase()}_up_e1`, triggerNode.id, analyzerId, { label: 'ref DNA' }),
    makeEdge(`${caseId.toLowerCase()}_up_e2`, analyzerId, gate1Id, { label: 'fact-check' }),
    ...outgoingFromTrigger.map((edge, idx) => ({
      ...edge,
      id: `${edge.id}_post_up_${idx}`,
      source: gate1Id,
    })),
    ...remainingEdges,
  ];

  return {
    nodes: [triggerNode, analyzerNode, gate1Node, ...nodes.filter((n) => n.id !== triggerNode.id)],
    edges: newEdges,
  };
}

// ============================================================================
// Smart Case Advisor Weighted Scoring Matrix (5 Criteria)
// ============================================================================

export interface CaseRecommendationItem {
  caseId: CaseId;
  slug: CaseSlug;
  vietnameseTitle: string;
  score: number;
  maxScore: number;
  fitPercent: number;
  reasons: string[];
  caveats: string[];
  nodeCount: number;
  topologySummary: string;
  costRangeUsdLabel: string;
}

export interface CaseRecommendationResult {
  topPick: CaseRecommendationItem;
  runnerUp: CaseRecommendationItem;
  ranking: CaseRecommendationItem[];
  suggestAttachUpstreamModule14: boolean;
  upstreamReason: string;
  vnWatermarkAdvisory: string | null;
}

const GOAL_WEIGHTS: Record<CaseAdvisorQuiz['goal'], Record<CaseId, number>> = {
  storytelling_doc: { C1: 45, C2: 18, C3: 5, C4: 22, C5: 15, C6: 10 },
  character_series: { C1: 12, C2: 45, C3: 5, C4: 25, C5: 15, C6: 18 },
  ecommerce_ads: { C1: 8, C2: 10, C3: 45, C4: 12, C5: 18, C6: 12 },
  flagship_cinematic: { C1: 18, C2: 26, C3: 8, C4: 45, C5: 10, C6: 24 },
  repurpose_existing_master: { C1: 8, C2: 8, C3: 10, C4: 5, C5: 45, C6: 6 },
  music_trailer_beatsync: { C1: 10, C2: 20, C3: 10, C4: 22, C5: 10, C6: 45 },
};

const CONTINUITY_WEIGHTS: Record<CaseAdvisorQuiz['continuityNeed'], Record<CaseId, number>> = {
  low: { C1: 20, C2: 6, C3: 18, C4: 12, C5: 20, C6: 16 },
  medium: { C1: 16, C2: 14, C3: 16, C4: 18, C5: 14, C6: 18 },
  high: { C1: 8, C2: 20, C3: 12, C4: 18, C5: 10, C6: 14 },
};

const BUDGET_WEIGHTS: Record<CaseAdvisorQuiz['budgetTier'], Record<CaseId, number>> = {
  ultra_low: { C1: 14, C2: 8, C3: 12, C4: 9, C5: 15, C6: 10 },
  balanced: { C1: 15, C2: 13, C3: 15, C4: 14, C5: 14, C6: 14 },
  premium: { C1: 10, C2: 15, C3: 12, C4: 15, C5: 10, C6: 15 },
};

export function recommendCase(quiz: CaseAdvisorQuiz): CaseRecommendationResult {
  const items: CaseRecommendationItem[] = CASE_BLUEPRINT_LIST.map((bp) => {
    const reasons: string[] = [];
    const caveats: string[] = [];

    let score = 0;
    const goalPts = GOAL_WEIGHTS[quiz.goal][bp.id];
    score += goalPts;
    if (goalPts >= 40) {
      reasons.push(`Khớp trực tiếp mục tiêu chính (${bp.vietnameseTitle}).`);
    }

    const contPts = CONTINUITY_WEIGHTS[quiz.continuityNeed][bp.id];
    score += contPts;
    if (quiz.continuityNeed === 'high' && bp.id === 'C2') {
      reasons.push('Có sổ cái State[N-1] → State[N] và Contact Sheet 2x2 giữ đồng nhất nhân vật.');
    }

    const budgetPts = BUDGET_WEIGHTS[quiz.budgetTier][bp.id];
    score += budgetPts;

    // Signal 4 (max 15 pts): Existing Master & Commercial Product Focus
    if (quiz.hasExistingMasterVideo) {
      if (bp.id === 'C5') {
        score += 15;
        reasons.push('Đã có Master video — Zero-Video-Gen (<$0.50/tập) cho ROI cao nhất.');
      } else {
        score += 4;
      }
    } else {
      if (bp.id === 'C5') {
        score -= 10;
        caveats.push('Case C5 yêu cầu đã có sẵn 1 tập Master hoàn chỉnh để cắt dọc & lồng tiếng.');
      } else {
        score += 7;
      }
    }

    if (quiz.commercialProductFocus) {
      if (bp.id === 'C3') {
        score += 15;
        reasons.push('Tích hợp sẵn Product Plate Zero-Redescription & kiểm chặn FTC 16 CFR Part 465.');
      } else if (bp.id === 'C4') {
        score += 8;
        reasons.push('Phù hợp TVC thương mại chất lượng 1080p/4K qua 2 pha Proxy → Master.');
      }
    } else if (bp.id === 'C3') {
      score -= 4;
      caveats.push('C3 tối ưu riêng cho quảng cáo sản phẩm thương mại (N Hooks × 1 Body × M CTAs).');
    }

    // Signal 5 (max 5 pts): Vietnam Market Watermark & Language Tone
    if (quiz.targetMarketVietnam) {
      if (bp.id === 'C1' || bp.id === 'C4' || bp.id === 'C5') {
        score += 5;
        reasons.push('An toàn tuyệt đối trước quy định Visible Watermark tại VN và thanh điệu tiếng Việt.');
      } else if (bp.id === 'C2') {
        score += 4;
        caveats.push('Nếu xuất thương mại tại VN, ưu tiên API Omni/Veo thay vì file tải trực tiếp từ Flow UI.');
      } else {
        score += 4;
      }
    } else {
      score += 4;
    }

    // High re-roll factor favors C4 (Two-Pass Proxy) and C3 (Cartesian Matrix)
    if (quiz.rerollFactor >= 2.5 && (bp.id === 'C4' || bp.id === 'C3')) {
      score += 4;
      reasons.push(`Hệ số re-roll cao (${quiz.rerollFactor.toFixed(1)}x) — tối ưu hóa chi phí rõ rệt.`);
    }

    const clampedScore = Math.max(0, Math.min(100, Math.round(score)));
    if (reasons.length === 0) {
      reasons.push(bp.tagline);
    }

    return {
      caseId: bp.id,
      slug: bp.slug,
      vietnameseTitle: bp.vietnameseTitle,
      score: clampedScore,
      maxScore: 100,
      fitPercent: clampedScore,
      reasons,
      caveats,
      nodeCount: bp.nodeCount,
      topologySummary: bp.topologySummary,
      costRangeUsdLabel: bp.costRangeUsdLabel,
    };
  });

  items.sort((a, b) => b.score - a.score);
  const topPick = items[0]!;
  const runnerUp = items[1]!;

  const suggestAttachUpstreamModule14 =
    CASE_BLUEPRINTS[topPick.caseId].supportsUpstreamRefModule &&
    !quiz.hasExistingMasterVideo &&
    (quiz.goal === 'storytelling_doc' ||
      quiz.goal === 'ecommerce_ads' ||
      quiz.goal === 'music_trailer_beatsync');

  return {
    topPick,
    runnerUp,
    ranking: items,
    suggestAttachUpstreamModule14,
    upstreamReason: suggestAttachUpstreamModule14
      ? 'Có thể gắn thêm Upstream Module #14 (Reference Shot-DNA Extractor + Gate 1 Fact-Check) để học nhịp cắt từ MP4 tham chiếu mà vẫn đảm bảo Originality ≥75%.'
      : 'Khởi chạy trực tiếp topology thuần khiết của Case mà không cần gắn Upstream Module #14.',
    vnWatermarkAdvisory: quiz.targetMarketVietnam
      ? 'Lưu ý thị trường VN (T12/2026): Google Flow UI có thể khóa cứng visible watermark ngay cả gói Ultra 20x. Để xuất video thương mại sạch watermark (giữ SynthID ẩn), hãy chọn đường Gemini Omni API hoặc Vertex AI Veo.'
      : null,
  };
}
