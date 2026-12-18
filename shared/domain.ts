import { z } from 'zod';

// ============================================================================
// Core Enumerations (T12/2026 Verified Google Flow + API Reality)
// ============================================================================

export const CaseIdSchema = z.enum(['C1', 'C2', 'C3', 'C4', 'C5', 'C6']);
export type CaseId = z.infer<typeof CaseIdSchema>;

export const CaseSlugSchema = z.enum([
  'audio_first_doc',
  'serialized_micro_drama',
  'ugc_hook_matrix',
  'proxy_to_master_previz',
  'repurpose_multilang_hub',
  'beat_sync_trailer',
]);
export type CaseSlug = z.infer<typeof CaseSlugSchema>;

export const PlatformTypeSchema = z.enum([
  'youtube_shorts',
  'youtube_long',
  'tiktok',
  'instagram_reels',
  'facebook_reels',
]);
export type PlatformType = z.infer<typeof PlatformTypeSchema>;

export const AspectRatioSchema = z.enum(['16:9', '9:16', '1:1']);
export type AspectRatio = z.infer<typeof AspectRatioSchema>;

export const AudioModeSchema = z.enum([
  'voiceover_first',
  'native_dialogue_hero',
  'silent_broll_music',
  'lyria_bpm_grid',
]);
export type AudioMode = z.infer<typeof AudioModeSchema>;

export const GenerationTrackSchema = z.enum([
  'flow_ui_bridge',
  'gemini_omni_api',
  'vertex_veo_api',
  'local_ffmpeg_zero_gen',
  'code_explainer_60fps',
  'antigravity_neon_xhigh',
]);
export type GenerationTrack = z.infer<typeof GenerationTrackSchema>;

export const VideoModelIdSchema = z.enum([
  'gemini-omni-1.2-flash',
  'veo-3.1-lite-generate-001',
  'veo-3.1-fast-generate-001',
  'veo-3.1-generate-001',
  'google-flow-ui-manual',
  'explainer-canvas-60fps',
  'antigravity-neon-xhigh',
]);
export type VideoModelId = z.infer<typeof VideoModelIdSchema>;

export const ImageModelIdSchema = z.enum([
  'nano-banana-2.1',
  'gemini-3.1-flash-lite-image',
  'gemini-3.1-flash-image',
  'gemini-3-pro-image',
]);
export type ImageModelId = z.infer<typeof ImageModelIdSchema>;

export const ResolutionSchema = z.enum(['360p', '720p', '1080p', '4k']);
export type Resolution = z.infer<typeof ResolutionSchema>;

export const ShotOperationModeSchema = z.enum([
  'text_to_video',
  'ingredients_to_video',
  'first_last_frame',
  'extend_video',
  'standalone_upscale',
  'center_safe_crop',
  'flow_scenebuilder',
  'flow_jump_to',
  'flow_insert_remove',
  'flow_camera_controls',
  'flow_relighting',
]);
export type ShotOperationMode = z.infer<typeof ShotOperationModeSchema>;

export const FlowOperationModeSchema = z.enum([
  'flow_t2v',
  'flow_ingredients',
  'flow_frames_matchcut',
  'flow_extend_jumpto',
  'flow_insert_remove',
  'flow_scenebuilder',
  'flow_pack_wait_inbox',
  'proxy_draft_handoff',
]);
export type FlowOperationMode = z.infer<typeof FlowOperationModeSchema>;

export const FlowQualityTierSchema = z.enum([
  'veo_3_1_lite_720p',
  'omni_1_2_360p_proxy',
  'omni_1_2_720p',
  'flow_upscale_1080p',
  'flow_upscale_4k',
]);
export type FlowQualityTier = z.infer<typeof FlowQualityTierSchema>;

export const EnginePreferenceSchema = z.enum([
  'google_flow_extension',
  'official_api_fallback',
]);
export type EnginePreference = z.infer<typeof EnginePreferenceSchema>;

export const CameraMovementSchema = z.enum([
  'static',
  'pan_left',
  'pan_right',
  'tilt_up',
  'tilt_down',
  'dolly_in',
  'dolly_out',
  'orbit_slow',
  'orbit_360_rapid',
  'handheld_micro',
  'zoom_in',
  'zoom_out',
]);
export type CameraMovement = z.infer<typeof CameraMovementSchema>;

// ============================================================================
// Channel, Platform Accounts & Visual Bible
// ============================================================================

export const ChannelSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  slug: z.string().min(1),
  niche: z.string().min(1),
  language: z.string().default('vi-VN'),
  defaultAspectRatio: AspectRatioSchema.default('9:16'),
  defaultCaseId: CaseIdSchema.default('C2'),
  targetPlatform: PlatformTypeSchema.default('youtube_shorts'),
  weeklyCadenceTarget: z.number().int().min(1).max(7).default(3),
  styleManifesto: z.string().default(''),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Channel = z.infer<typeof ChannelSchema>;

export const PlatformAccountSchema = z.object({
  id: z.string().min(1),
  channelId: z.string().min(1),
  platform: PlatformTypeSchema,
  handle: z.string().min(1),
  regionCode: z.string().default('VN'),
  languageCode: z.string().default('vi-VN'),
  authMode: z.enum(['api_direct', 'webhook', 'manual_kit']).default('manual_kit'),
  accountRef: z.string().default(''),
  connected: z.boolean().default(false),
  createdAt: z.string(),
});
export type PlatformAccount = z.infer<typeof PlatformAccountSchema>;

export const VisualBibleSchema = z.object({
  id: z.string().min(1),
  channelId: z.string().min(1),
  name: z.string().min(1),
  styleToken: z.string().min(1),
  lightingLock: z.string().default(''),
  colorPalette: z.array(z.string()).default([]),
  lensGrammar: z.string().default('35mm anamorphic, shallow depth of field'),
  audioTheme: z.string().default(''),
  negativePromptGlobal: z.string().default('blurry, watermark, distorted text, morphing limbs'),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type VisualBible = z.infer<typeof VisualBibleSchema>;

export const BibleAssetTypeSchema = z.enum([
  'character',
  'location',
  'prop',
  'style_plate',
  'product_plate',
  'contact_sheet',
  'sliced_tile',
]);
export type BibleAssetType = z.infer<typeof BibleAssetTypeSchema>;

export const BibleAssetLockMetadataSchema = z.object({
  colorHexes: z.array(z.string()).default([]),
  wardrobeLock: z.string().optional(),
  packagingLocked: z.boolean().default(false),
  brandLabelExactText: z.string().optional(),
  aspectRatio: AspectRatioSchema.optional(),
  resolution: z.string().optional(),
  tileIndex: z.number().int().optional(),
  tileLabel: z.string().optional(),
});
export type BibleAssetLockMetadata = z.infer<typeof BibleAssetLockMetadataSchema>;

export const BibleAssetSchema = z.object({
  id: z.string().min(1),
  bibleId: z.string().min(1),
  assetType: BibleAssetTypeSchema,
  name: z.string().min(1),
  roleTag: z.string().default(''),
  promptToken: z.string().default(''),
  filePath: z.string().default(''),
  previewUrl: z.string().default(''),
  gridLayout: z.enum(['none', '2x2', '3x3']).default('none'),
  parentAssetId: z.string().nullable().default(null),
  lockMetadata: BibleAssetLockMetadataSchema.default({ colorHexes: [], packagingLocked: false }),
  createdAt: z.string(),
});
export type BibleAsset = z.infer<typeof BibleAssetSchema>;

// ============================================================================
// Series, Episodes, State Graph, Hook Doctor & Anti-Slop
// ============================================================================

export const NextEpisodeTuningSchema = z.object({
  updatedAt: z.string(),
  sourceEpisodeId: z.string(),
  sourceJobId: z.string().optional(),
  hookPacingAdjustment: z.string(),
  titleDirective: z.string(),
  thumbnailDirective: z.string(),
  pacingNotes: z.string(),
  visualNotes: z.string().default(''),
  targetHookWordsMax: z.number().int().min(5).max(16).default(11),
  actionItems: z.array(z.string()).default([]),
});
export type NextEpisodeTuning = z.infer<typeof NextEpisodeTuningSchema>;

export const SeriesSchema = z.object({
  id: z.string().min(1),
  channelId: z.string().min(1),
  bibleId: z.string().nullable().default(null),
  title: z.string().min(1),
  premise: z.string().default(''),
  audioMode: AudioModeSchema.default('voiceover_first'),
  defaultCaseId: CaseIdSchema.default('C2'),
  aspectRatio: AspectRatioSchema.default('9:16'),
  targetDurationSec: z.number().int().min(10).max(1200).default(60),
  centerSafeFraming: z.boolean().default(true),
  nextEpisodeTuning: NextEpisodeTuningSchema.nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Series = z.infer<typeof SeriesSchema>;

export const CharacterStateEntrySchema = z.object({
  name: z.string(),
  location: z.string(),
  wardrobe: z.string(),
  physicalCondition: z.string(),
  emotionalArc: z.string(),
  propsHeld: z.array(z.string()).default([]),
});
export type CharacterStateEntry = z.infer<typeof CharacterStateEntrySchema>;

export const PlotThreadSchema = z.object({
  id: z.string(),
  summary: z.string(),
  status: z.enum(['open', 'escalated', 'resolved']),
});
export type PlotThread = z.infer<typeof PlotThreadSchema>;

export const EpisodeStateLedgerSchema = z.object({
  episodeNumber: z.number().int().min(0),
  worldStateSummary: z.string(),
  characters: z.array(CharacterStateEntrySchema).default([]),
  activePlotThreads: z.array(PlotThreadSchema).default([]),
  continuityFacts: z.array(z.string()).default([]),
  cliffhangerHook: z.string().default(''),
  finalFramePath: z.string().nullable().optional(),
  finalFrameUrl: z.string().nullable().optional(),
});
export type EpisodeStateLedger = z.infer<typeof EpisodeStateLedgerSchema>;

export const HookVariantSchema = z.object({
  id: z.string(),
  angle: z.string(),
  text: z.string(),
  visualCue: z.string(),
  estimatedWords: z.number().int(),
  expectedScore: z.number().int().min(0).max(100),
});
export type HookVariant = z.infer<typeof HookVariantSchema>;

export const HookDiagnosisSchema = z.object({
  score: z.number().int().min(0).max(100),
  openingText: z.string(),
  wordCountFirst3s: z.number().int(),
  estimatedSecondsAt140Wpm: z.number(),
  hasActionAtZeroSec: z.boolean(),
  hasOpenLoop: z.boolean(),
  issues: z.array(z.string()),
  variants: z.array(HookVariantSchema),
});
export type HookDiagnosis = z.infer<typeof HookDiagnosisSchema>;

export const AntiSlopFlagSchema = z.object({
  code: z.string(),
  severity: z.enum(['error', 'warning']),
  message: z.string(),
  fixSuggestion: z.string(),
});
export type AntiSlopFlag = z.infer<typeof AntiSlopFlagSchema>;

export const AntiSlopReportSchema = z.object({
  originalityScore: z.number().min(0).max(100),
  maxJaccardOverlapPct: z.number().min(0).max(100),
  comparedEpisodeIds: z.array(z.string()),
  mostSimilarEpisodeId: z.string().nullable(),
  passed: z.boolean(),
  flags: z.array(AntiSlopFlagSchema),
});
export type AntiSlopReport = z.infer<typeof AntiSlopReportSchema>;

export const HumanAuditEntrySchema = z.object({
  gate: z.enum(['G1_STORY_FACT', 'G2_VISUAL_CONTINUITY', 'G3_COMPLIANCE_PUBLISH']),
  reviewer: z.string(),
  decision: z.enum(['approved', 'rejected', 'revision_requested']),
  notes: z.string().default(''),
  checkedItems: z.array(z.string()).default([]),
  timestamp: z.string(),
});
export type HumanAuditEntry = z.infer<typeof HumanAuditEntrySchema>;

export const EpisodeStatusSchema = z.enum([
  'draft',
  'in_production',
  'awaiting_gate',
  'mastered',
  'published',
]);
export type EpisodeStatus = z.infer<typeof EpisodeStatusSchema>;

export const SubtitlePresetSchema = z.enum(['tiktok_bold', 'cinema_16_9', 'minimal']);
export type SubtitlePreset = z.infer<typeof SubtitlePresetSchema>;

export const ShotTransitionTypeSchema = z.enum(['cut', 'fade', 'dissolve']);
export type ShotTransitionType = z.infer<typeof ShotTransitionTypeSchema>;

export const ShotBranchRoleSchema = z.enum(['main', 'ugc_hooks', 'ugc_locked_body']);
export type ShotBranchRole = z.infer<typeof ShotBranchRoleSchema>;

export const EpisodeVoiceoverConfigSchema = z.object({
  voiceName: z.string().optional(),
  multiSpeaker: z.boolean().optional(),
  speakerVoices: z
    .array(
      z.object({
        speaker: z.string(),
        voiceName: z.string(),
      }),
    )
    .optional(),
  modelUsed: z.string().nullable().optional(),
  source: z.enum(['gemini_tts', 'free_vi_tts', 'uploaded', 'none']).optional(),
  durationSec: z.number().nullable().optional(),
  provider: z.string().optional(),
  defaultVoiceProfile: z.string().optional(),
  multiCharacterAutoDetect: z.boolean().optional(),
  syncShotDurations: z.boolean().optional(),
  timings: z
    .array(
      z.object({
        shotId: z.string(),
        shotCode: z.string(),
        speaker: z.string(),
        voiceProfile: z.string(),
        startSec: z.number(),
        endSec: z.number(),
        audioDurationSec: z.number(),
      }),
    )
    .optional(),
  updatedAt: z.string().optional(),
});
export type EpisodeVoiceoverConfig = z.infer<typeof EpisodeVoiceoverConfigSchema>;

export const EpisodeFinishingConfigSchema = z.object({
  resolutionTier: z.enum(['360p', '720p', '1080p']).default('720p'),
  burnSubtitles: z.boolean().default(true),
  subtitlePreset: SubtitlePresetSchema.default('tiktok_bold'),
  crossfadeSec: z.number().min(0).max(1.5).default(0.3),
  normalizeLoudness: z.boolean().default(true),
  duckBgm: z.boolean().default(true),
  bgmVolumeDb: z.number().min(-40).max(0).default(-18),
  integratedLufs: z.number().nullable().optional(),
  updatedAt: z.string().optional(),
});
export type EpisodeFinishingConfig = z.infer<typeof EpisodeFinishingConfigSchema>;

export const EpisodeSchema = z.object({
  id: z.string().min(1),
  seriesId: z.string().min(1),
  episodeNumber: z.number().int().min(1),
  title: z.string().min(1),
  hookText: z.string().default(''),
  synopsis: z.string().default(''),
  scriptText: z.string().default(''),
  thumbnailTitle: z.string().default(''),
  status: EpisodeStatusSchema.default('draft'),
  stateIn: EpisodeStateLedgerSchema,
  stateOut: EpisodeStateLedgerSchema.nullable().default(null),
  hookJson: HookDiagnosisSchema.nullable().default(null),
  antiSlopReport: AntiSlopReportSchema.nullable().default(null),
  humanAuditLog: z.array(HumanAuditEntrySchema).default([]),
  masterVideoPath: z.string().nullable().default(null),
  masterVideoUrl: z.string().nullable().optional(),
  srtPath: z.string().nullable().default(null),
  voiceoverPath: z.string().nullable().optional(),
  voiceoverUrl: z.string().nullable().optional(),
  voiceoverConfig: EpisodeVoiceoverConfigSchema.nullable().optional(),
  bgmPath: z.string().nullable().optional(),
  bgmUrl: z.string().nullable().optional(),
  bgmVolumeDb: z.number().optional(),
  subtitlesAssPath: z.string().nullable().optional(),
  subtitlesAssUrl: z.string().nullable().optional(),
  burnedMasterVideoPath: z.string().nullable().optional(),
  burnedMasterVideoUrl: z.string().nullable().optional(),
  finishingConfig: EpisodeFinishingConfigSchema.nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Episode = z.infer<typeof EpisodeSchema>;

// ============================================================================
// Scenes, Shots, Prompt DNA, Render Takes & Continuity Audit
// ============================================================================

export const SceneSchema = z.object({
  id: z.string().min(1),
  episodeId: z.string().min(1),
  sceneNumber: z.number().int().min(1),
  locationAssetId: z.string().nullable().default(null),
  timeOfDay: z.string().default('night'),
  mood: z.string().default('cinematic'),
  summary: z.string().default(''),
  narrationText: z.string().default(''),
  durationSec: z.number().positive().default(12),
});
export type Scene = z.infer<typeof SceneSchema>;

export const ShotPromptDnaSchema = z.object({
  subject: z.string(),
  action: z.string(),
  environment: z.string(),
  camera: CameraMovementSchema,
  lighting: z.string(),
  styleToken: z.string(),
  audioDirective: z.string(),
  negativePrompt: z.string().default(''),
  compiledPrompt: z.string(),
  compiledAt: z.string(),
});
export type ShotPromptDna = z.infer<typeof ShotPromptDnaSchema>;

export const ShotStatusSchema = z.enum([
  'pending',
  'generating',
  'awaiting_flow_bridge',
  'qa_review',
  'approved',
  'rejected',
]);
export type ShotStatus = z.infer<typeof ShotStatusSchema>;

export const ShotSchema = z.object({
  id: z.string().min(1),
  sceneId: z.string().min(1),
  episodeId: z.string().min(1),
  shotCode: z.string().min(1),
  shotIndex: z.number().int().min(0),
  operationMode: ShotOperationModeSchema.default('ingredients_to_video'),
  modelId: VideoModelIdSchema.default('gemini-omni-1.2-flash'),
  aspectRatio: AspectRatioSchema.default('9:16'),
  resolution: ResolutionSchema.default('720p'),
  durationSec: z.number().min(2).max(15).default(6),
  audioMode: AudioModeSchema.default('voiceover_first'),
  cameraMovement: CameraMovementSchema.default('dolly_in'),
  referenceAssetIds: z.array(z.string()).default([]),
  startFramePath: z.string().nullable().default(null),
  endFramePath: z.string().nullable().default(null),
  startFrameUrl: z.string().nullable().optional(),
  endFrameUrl: z.string().nullable().optional(),
  narrationVi: z.string().optional(),
  subtitleText: z.string().optional(),
  transitionType: ShotTransitionTypeSchema.optional(),
  branchRole: ShotBranchRoleSchema.optional(),
  extendStepCount: z.number().int().min(0).default(0),
  centerSafeFraming: z.boolean().default(true),
  productPlateLocked: z.boolean().default(false),
  promptDna: ShotPromptDnaSchema,
  status: ShotStatusSchema.default('pending'),
  selectedTakeId: z.string().nullable().default(null),
  estimatedCostUsd: z.number().min(0).default(0),
  createdAt: z.string(),
});
export type Shot = z.infer<typeof ShotSchema>;

export const FfprobeMetricsSchema = z.object({
  durationSec: z.number(),
  width: z.number().int(),
  height: z.number().int(),
  fps: z.number(),
  hasAudio: z.boolean(),
  codec: z.string(),
  fileSizeBytes: z.number().int(),
});
export type FfprobeMetrics = z.infer<typeof FfprobeMetricsSchema>;

export const ContinuityAxisKeySchema = z.enum([
  'character_identity',
  'wardrobe_props',
  'lighting_palette',
  'camera_motion',
  'artifacts_text_warp',
]);
export type ContinuityAxisKey = z.infer<typeof ContinuityAxisKeySchema>;

export const ContinuityAxisScoreSchema = z.object({
  key: ContinuityAxisKeySchema,
  label: z.string(),
  score: z.number().min(0).max(10).nullable(),
  maxScore: z.literal(10).default(10),
  notes: z.string().default(''),
});
export type ContinuityAxisScore = z.infer<typeof ContinuityAxisScoreSchema>;

export const ContinuityDefectSchema = z.object({
  axis: ContinuityAxisKeySchema,
  severity: z.enum(['low', 'medium', 'high']),
  description: z.string(),
});
export type ContinuityDefect = z.infer<typeof ContinuityDefectSchema>;

export const KeyframeLabelSchema = z.enum(['head', 'mid', 'tail']);
export type KeyframeLabel = z.infer<typeof KeyframeLabelSchema>;

export const TakeKeyframeSchema = z.object({
  label: KeyframeLabelSchema,
  timeSec: z.number(),
  path: z.string(),
  url: z.string().optional(),
});
export type TakeKeyframe = z.infer<typeof TakeKeyframeSchema>;

export const AuditKeyframeRefSchema = z.object({
  label: KeyframeLabelSchema,
  timeSec: z.number(),
  url: z.string(),
});
export type AuditKeyframeRef = z.infer<typeof AuditKeyframeRefSchema>;

export const ContinuityAuditRubricSchema = z.object({
  mode: z.enum(['dry_run_ffprobe_manual', 'live_gemini_vision']),
  ffprobeMetrics: FfprobeMetricsSchema.nullable(),
  visionScored: z.boolean(),
  honestNotice: z.string(),
  axes: z.array(ContinuityAxisScoreSchema),
  overallScore: z.number().min(0).max(10).nullable(),
  recommendation: z.string(),
  defects: z.array(ContinuityDefectSchema).optional(),
  retakeFixPrompt: z.string().nullable().optional(),
  negativePromptAdditions: z.array(z.string()).optional(),
  recommendedTrimStartSec: z.number().nullable().optional(),
  recommendedTrimEndSec: z.number().nullable().optional(),
  keyframes: z.array(AuditKeyframeRefSchema).optional(),
  modelUsed: z.string().nullable().optional(),
  bibleReferencesUsed: z.number().int().min(0).optional(),
  auditedAt: z.string(),
});
export type ContinuityAuditRubric = z.infer<typeof ContinuityAuditRubricSchema>;

export const RenderTakeSchema = z.object({
  id: z.string().min(1),
  shotId: z.string().min(1),
  takeNumber: z.number().int().min(1),
  engineTrack: GenerationTrackSchema,
  modelId: VideoModelIdSchema,
  resolution: ResolutionSchema,
  durationSec: z.number().positive(),
  filePath: z.string(),
  lastFramePath: z.string().nullable().default(null),
  trimStartSec: z.number().min(0).optional(),
  trimEndSec: z.number().nullable().optional(),
  keyframes: z.array(TakeKeyframeSchema).optional(),
  rerollReason: z.string().nullable().optional(),
  status: z.enum(['generated', 'uploaded_inbox', 'approved', 'rejected']).default('generated'),
  visibleWatermarkRisk: z.boolean().default(false),
  estimatedCostUsd: z.number().min(0).default(0),
  flowCreditsUsed: z.number().min(0).default(0),
  auditReport: ContinuityAuditRubricSchema.nullable().default(null),
  createdAt: z.string(),
});
export type RenderTake = z.infer<typeof RenderTakeSchema>;

// ============================================================================
// Distribution Jobs, Compliance & AI Assist Logs
// ============================================================================

export const CommercialDisclosureSchema = z.object({
  isCommercialAd: z.boolean().default(false),
  brandContentToggle: z.boolean().default(false),
  hasAdHashtag: z.boolean().default(false),
  containsSyntheticMedia: z.boolean().default(true),
  isAigc: z.boolean().default(true),
  testimonialStyle: z
    .enum(['none', 'honest_product_demo', 'editorial_story', 'first_person_testimonial'])
    .default('editorial_story'),
  ymylCategory: z.enum(['none', 'medical', 'financial', 'legal']).default('none'),
});
export type CommercialDisclosure = z.infer<typeof CommercialDisclosureSchema>;

export const ComplianceFlagsSchema = z.object({
  passed: z.boolean(),
  blockedReasons: z.array(z.string()),
  warnings: z.array(z.string()),
  vnWatermarkSafe: z.boolean(),
  samePlatformDuplicateSafe: z.boolean(),
  thumbnailWordCount: z.number().int(),
  youtubePrivacyEnforced: z.boolean(),
});
export type ComplianceFlags = z.infer<typeof ComplianceFlagsSchema>;

export const DistributionMetricsSchema = z.object({
  views: z.number().int().min(0).default(0),
  ctrPct: z.number().min(0).max(100).default(0),
  hookRate3sPct: z.number().min(0).max(100).default(0),
  avgViewDurationPct: z.number().min(0).max(100).default(0),
  dropOffSecond: z.number().min(0).default(0),
  conversionCount: z.number().int().min(0).default(0),
  recordedAt: z.string(),
});
export type DistributionMetrics = z.infer<typeof DistributionMetricsSchema>;

export const PrivacyStatusSchema = z.enum(['private', 'unlisted', 'public']);
export type PrivacyStatus = z.infer<typeof PrivacyStatusSchema>;

export const DistributionJobSchema = z.object({
  id: z.string().min(1),
  episodeId: z.string().min(1),
  channelId: z.string().min(1),
  platformAccountId: z.string().nullable().default(null),
  platform: PlatformTypeSchema,
  languageCode: z.string().default('vi-VN'),
  regionCode: z.string().default('VN'),
  title: z.string().min(1),
  description: z.string().default(''),
  hashtags: z.array(z.string()).default([]),
  thumbnailText: z.string().default(''),
  videoPath: z.string().default(''),
  srtPath: z.string().nullable().default(null),
  publishKitZipPath: z.string().nullable().default(null),
  deliveryTier: z
    .enum(['tier1_api_direct', 'tier2_webhook', 'tier3_publish_kit_zip'])
    .default('tier3_publish_kit_zip'),
  privacyStatus: PrivacyStatusSchema.default('private'),
  status: z
    .enum(['draft', 'blocked_compliance', 'scheduled', 'queued_draft', 'published', 'failed'])
    .default('draft'),
  scheduledAt: z.string().nullable().default(null),
  publishedAt: z.string().nullable().default(null),
  commercialDisclosure: CommercialDisclosureSchema,
  complianceFlags: ComplianceFlagsSchema,
  metrics: DistributionMetricsSchema.nullable().default(null),
  externalRef: z.string().nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type DistributionJob = z.infer<typeof DistributionJobSchema>;

export const AiAssistLogSchema = z.object({
  id: z.string().min(1),
  feature: z.string().min(1),
  mode: z.enum(['dry_run', 'live_gemini', 'live_vertex']),
  entityType: z.string().default('global'),
  entityId: z.string().default(''),
  inputSummary: z.string(),
  outputSummary: z.string(),
  latencyMs: z.number().int().min(0),
  estimatedCostUsd: z.number().min(0).default(0),
  createdAt: z.string(),
});
export type AiAssistLog = z.infer<typeof AiAssistLogSchema>;
