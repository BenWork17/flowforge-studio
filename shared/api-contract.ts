import { z } from 'zod';
import {
  AiAssistLogSchema,
  AspectRatioSchema,
  AudioModeSchema,
  BibleAssetSchema,
  BibleAssetTypeSchema,
  CameraMovementSchema,
  CaseIdSchema,
  ChannelSchema,
  CharacterStateEntrySchema,
  CommercialDisclosureSchema,
  ComplianceFlagsSchema,
  ContinuityAuditRubricSchema,
  DistributionJobSchema,
  DistributionMetricsSchema,
  EpisodeFinishingConfigSchema,
  EpisodeSchema,
  EpisodeStateLedgerSchema,
  EpisodeVoiceoverConfigSchema,
  FfprobeMetricsSchema,
  HookDiagnosisSchema,
  HumanAuditEntrySchema,
  ImageModelIdSchema,
  NextEpisodeTuningSchema,
  PlatformAccountSchema,
  PlatformTypeSchema,
  PrivacyStatusSchema,
  RenderTakeSchema,
  ResolutionSchema,
  SceneSchema,
  SeriesSchema,
  ShotBranchRoleSchema,
  ShotOperationModeSchema,
  ShotPromptDnaSchema,
  ShotSchema,
  ShotStatusSchema,
  ShotTransitionTypeSchema,
  SubtitlePresetSchema,
  VideoModelIdSchema,
  VisualBibleSchema,
} from './domain';
import {
  BatchRunSchema,
  ExecutionModeSchema,
  NodeExecutionSchema,
  WorkflowGraphSchema,
  WorkflowRecordSchema,
  WorkflowRunSchema,
} from './workflow';

// ============================================================================
// Health & Settings Contracts
// ============================================================================

export const HealthResponseSchema = z.object({
  ok: z.boolean(),
  service: z.string(),
  version: z.string(),
  nodeVersion: z.string(),
  ffmpegAvailable: z.boolean(),
  ffmpegVersion: z.string().nullable(),
  sqliteWalMode: z.boolean(),
  watchFolderPath: z.string(),
  tracks: z.object({
    geminiApiConfigured: z.boolean(),
    vertexApiConfigured: z.boolean(),
    youtubeConfigured: z.boolean(),
    tiktokConfigured: z.boolean(),
    webhookConfigured: z.boolean(),
  }),
  timestamp: z.string(),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const MaskedSettingsResponseSchema = z.object({
  geminiApiKeyMasked: z.string().nullable(),
  geminiApiConfigured: z.boolean(),
  vertexApiKeyMasked: z.string().nullable(),
  vertexApiConfigured: z.boolean(),
  vertexProjectId: z.string(),
  vertexLocation: z.string(),
  youtubeAccessTokenMasked: z.string().nullable(),
  tiktokAccessTokenMasked: z.string().nullable(),
  igAccessTokenMasked: z.string().nullable(),
  postizWebhookUrl: z.string(),
  n8nWebhookUrl: z.string(),
  maxConcurrency: z.number().int().min(1).max(8),
  vnWatermarkStrictMode: z.boolean(),
  defaultExecutionMode: ExecutionModeSchema,
  watchFolderPath: z.string(),
  dataDir: z.string(),
  // Google Flow-First Chrome MV3 Companion Extension fields
  extensionPairingTokenMasked: z.string().nullable().optional(),
  pairedExtensionId: z.string().nullable().optional(),
  allowedDownloadsDir: z.string().optional(),
  extensionConnected: z.boolean().optional(),
  extensionLastSeenAt: z.string().nullable().optional(),
  demoCleared: z.boolean().optional(),
});
export type MaskedSettingsResponse = z.infer<typeof MaskedSettingsResponseSchema>;

export const UpdateSettingsRequestSchema = z.object({
  geminiApiKey: z.string().optional(),
  vertexApiKey: z.string().optional(),
  vertexProjectId: z.string().optional(),
  vertexLocation: z.string().optional(),
  youtubeAccessToken: z.string().optional(),
  tiktokAccessToken: z.string().optional(),
  igAccessToken: z.string().optional(),
  postizWebhookUrl: z.string().optional(),
  n8nWebhookUrl: z.string().optional(),
  maxConcurrency: z.number().int().min(1).max(8).optional(),
  vnWatermarkStrictMode: z.boolean().optional(),
  defaultExecutionMode: ExecutionModeSchema.optional(),
  allowedDownloadsDir: z.string().optional(),
});
export type UpdateSettingsRequest = z.infer<typeof UpdateSettingsRequestSchema>;

// ============================================================================
// Cases & Unit-Economics Contracts (/api/cases)
// ============================================================================

export const CaseAdvisorQuizSchema = z.object({
  goal: z.enum([
    'storytelling_doc',
    'character_series',
    'ecommerce_ads',
    'flagship_cinematic',
    'repurpose_existing_master',
    'music_trailer_beatsync',
  ]),
  continuityNeed: z.enum(['low', 'medium', 'high']),
  budgetTier: z.enum(['ultra_low', 'balanced', 'premium']),
  hasExistingMasterVideo: z.boolean().default(false),
  commercialProductFocus: z.boolean().default(false),
  targetMarketVietnam: z.boolean().default(true),
  rerollFactor: z.number().min(1).max(4).default(2.0),
  durationSec: z.number().int().min(15).max(300).default(60),
});
export type CaseAdvisorQuiz = z.infer<typeof CaseAdvisorQuizSchema>;

export const InstantiateCaseRequestSchema = z.object({
  caseId: CaseIdSchema,
  name: z.string().min(1).optional(),
  channelId: z.string().optional(),
  seriesId: z.string().optional(),
  episodeId: z.string().optional(),
  attachUpstreamRefModule: z.boolean().default(false),
  launchParams: z.record(z.unknown()).default({}),
});
export type InstantiateCaseRequest = z.infer<typeof InstantiateCaseRequestSchema>;

export const EconomicsRequestSchema = z.object({
  caseId: CaseIdSchema,
  durationSec: z.number().int().min(10).max(600).default(60),
  episodeCount: z.number().int().min(1).max(50).default(4),
  rerollFactor: z.number().min(1).max(4).default(2.0),
  ugcHookCount: z.number().int().min(1).max(12).default(5),
  ugcCtaCount: z.number().int().min(1).max(5).default(2),
  pass2MasterRatio: z.number().min(0.1).max(1).default(0.35),
  targetMarketVietnam: z.boolean().default(true),
});
export type EconomicsRequest = z.infer<typeof EconomicsRequestSchema>;

// ============================================================================
// AI Copilot Contracts (/api/ai/*)
// ============================================================================

export const PromptValidateRepairRequestSchema = z.object({
  caseId: CaseIdSchema.default('C2'),
  modelId: VideoModelIdSchema.default('gemini-omni-1.2-flash'),
  operationMode: ShotOperationModeSchema.default('ingredients_to_video'),
  aspectRatio: AspectRatioSchema.default('9:16'),
  resolution: ResolutionSchema.default('720p'),
  durationSec: z.number().min(2).max(20).default(6),
  audioMode: AudioModeSchema.default('voiceover_first'),
  cameraMovement: CameraMovementSchema.default('dolly_in'),
  referenceAssetCount: z.number().int().min(0).max(10).default(2),
  hasLastFrame: z.boolean().default(false),
  extendStepCount: z.number().int().min(0).max(5).default(0),
  sourceAspectRatio: AspectRatioSchema.optional(),
  productPlateLocked: z.boolean().default(false),
  subject: z.string().min(1),
  action: z.string().min(1),
  environment: z.string().default(''),
  lighting: z.string().default('cinematic moody lighting'),
  styleToken: z.string().default('35mm anamorphic film look'),
  rawPromptOverride: z.string().optional(),
  autoRepairSafety: z.boolean().default(true),
});
export type PromptValidateRepairRequest = z.infer<typeof PromptValidateRepairRequestSchema>;

export const PromptDiffHunkSchema = z.object({
  original: z.string(),
  repaired: z.string(),
  reason: z.string(),
});
export type PromptDiffHunk = z.infer<typeof PromptDiffHunkSchema>;

export const ValidationIssueSchema = z.object({
  code: z.string(),
  severity: z.enum(['error', 'warning']),
  field: z.string(),
  message: z.string(),
  fixHint: z.string(),
});
export type ValidationIssue = z.infer<typeof ValidationIssueSchema>;

export const PromptValidateRepairResponseSchema = z.object({
  mode: z.enum(['dry_run', 'live_gemini']),
  valid: z.boolean(),
  issues: z.array(ValidationIssueSchema),
  promptDna: ShotPromptDnaSchema,
  repairedPrompt: z.string(),
  safetyDiffs: z.array(PromptDiffHunkSchema),
});
export type PromptValidateRepairResponse = z.infer<typeof PromptValidateRepairResponseSchema>;

export const ComplianceAuditRequestSchema = z.object({
  episodeId: z.string().optional(),
  seriesId: z.string().optional(),
  caseId: CaseIdSchema.default('C1'),
  platform: PlatformTypeSchema.default('youtube_shorts'),
  scriptText: z.string().default(''),
  title: z.string().default(''),
  thumbnailText: z.string().default(''),
  languageCode: z.string().default('vi-VN'),
  regionCode: z.string().default('VN'),
  platformAccountId: z.string().optional(),
  privacyStatus: PrivacyStatusSchema.optional(),
  commercialDisclosure: CommercialDisclosureSchema.default({
    isCommercialAd: false,
    brandContentToggle: false,
    hasAdHashtag: false,
    containsSyntheticMedia: true,
    isAigc: true,
    testimonialStyle: 'editorial_story',
    ymylCategory: 'none',
  }),
  usesFlowUiRender: z.boolean().default(false),
  targetMarketVietnam: z.boolean().default(true),
  centerSafeFraming: z.boolean().default(true),
  audioMode: AudioModeSchema.default('voiceover_first'),
  previousEpisodeScripts: z.array(z.object({ id: z.string(), scriptText: z.string() })).optional(),
  existingAccountPublishKeys: z.array(z.string()).optional(),
});
export type ComplianceAuditRequest = z.infer<typeof ComplianceAuditRequestSchema>;

export const HookDiagnoseRequestSchema = z.object({
  episodeId: z.string().optional(),
  openingText: z.string().min(1),
  niche: z.string().default('storytelling'),
  language: z.string().default('vi-VN'),
  targetAudience: z.string().default('Khán giả Việt Nam 18-35'),
});
export type HookDiagnoseRequest = z.infer<typeof HookDiagnoseRequestSchema>;

export const HookApplyRequestSchema = z.object({
  episodeId: z.string().min(1),
  hookText: z.string().min(1),
  variantId: z.string().optional(),
});
export type HookApplyRequest = z.infer<typeof HookApplyRequestSchema>;

export const ExtractReferenceDnaRequestSchema = z.object({
  sourceType: z.enum(['local_mp4', 'youtube_url']),
  localFilePath: z.string().optional(),
  youtubeUrl: z.string().optional(),
  sceneThreshold: z.number().min(0.1).max(0.9).default(0.35),
  generateDemoClipIfMissing: z.boolean().default(false),
});
export type ExtractReferenceDnaRequest = z.infer<typeof ExtractReferenceDnaRequestSchema>;

export const ReferenceShotDnaResponseSchema = z.object({
  sourceType: z.enum(['local_mp4', 'youtube_url']),
  mode: z.enum(['local_ffmpeg_real', 'live_gemini_youtube', 'live_only_blocked']),
  liveOnlyRequired: z.boolean(),
  notice: z.string(),
  durationSec: z.number().nullable(),
  averageShotLengthSec: z.number().nullable(),
  sceneCutTimestampsSec: z.array(z.number()),
  pacingProfile: z.enum(['fast_hook', 'balanced_doc', 'cinematic_slow', 'unknown']),
  recommendedCaseId: CaseIdSchema.nullable(),
  shotBlueprints: z.array(
    z.object({
      index: z.number().int(),
      startSec: z.number(),
      endSec: z.number(),
      durationSec: z.number(),
      suggestedRole: z.string(),
    }),
  ),
});
export type ReferenceShotDnaResponse = z.infer<typeof ReferenceShotDnaResponseSchema>;

// ============================================================================
// Channels, Series, Episodes & Visual Bible Contracts
// ============================================================================

export const CreateChannelRequestSchema = z.object({
  name: z.string().min(1),
  niche: z.string().min(1),
  language: z.string().default('vi-VN'),
  defaultAspectRatio: AspectRatioSchema.default('9:16'),
  defaultCaseId: CaseIdSchema.default('C2'),
  targetPlatform: PlatformTypeSchema.default('youtube_shorts'),
  weeklyCadenceTarget: z.number().int().min(1).max(7).default(3),
  styleManifesto: z.string().default(''),
});
export type CreateChannelRequest = z.infer<typeof CreateChannelRequestSchema>;

export const CreateSeriesRequestSchema = z.object({
  channelId: z.string().min(1),
  bibleId: z.string().nullable().optional(),
  title: z.string().min(1),
  premise: z.string().default(''),
  audioMode: AudioModeSchema.default('voiceover_first'),
  defaultCaseId: CaseIdSchema.default('C2'),
  aspectRatio: AspectRatioSchema.default('9:16'),
  targetDurationSec: z.number().int().min(10).max(600).default(60),
  centerSafeFraming: z.boolean().default(true),
});
export type CreateSeriesRequest = z.infer<typeof CreateSeriesRequestSchema>;

export const CreateEpisodeRequestSchema = z.object({
  seriesId: z.string().min(1),
  episodeNumber: z.number().int().min(1).optional(),
  title: z.string().min(1),
  hookText: z.string().default(''),
  synopsis: z.string().default(''),
  scriptText: z.string().default(''),
  thumbnailTitle: z.string().default(''),
});
export type CreateEpisodeRequest = z.infer<typeof CreateEpisodeRequestSchema>;

export const CreateBibleAssetRequestSchema = z.object({
  assetType: BibleAssetTypeSchema,
  name: z.string().min(1),
  roleTag: z.string().default(''),
  promptToken: z.string().default(''),
  gridLayout: z.enum(['none', '2x2', '3x3']).default('none'),
  packagingLocked: z.boolean().default(false),
  brandLabelExactText: z.string().optional(),
  wardrobeLock: z.string().optional(),
});
export type CreateBibleAssetRequest = z.infer<typeof CreateBibleAssetRequestSchema>;

export const SliceGridRequestSchema = z.object({
  gridLayout: z.enum(['2x2', '3x3']).default('2x2'),
  tileLabels: z.array(z.string()).optional(),
});
export type SliceGridRequest = z.infer<typeof SliceGridRequestSchema>;

export const SliceGridResponseSchema = z.object({
  parentAsset: BibleAssetSchema,
  slicedAssets: z.array(BibleAssetSchema),
  refCeilingWarning: z.string(),
  veoMaxRefs: z.literal(3),
  omniMaxRefs: z.literal(6),
});
export type SliceGridResponse = z.infer<typeof SliceGridResponseSchema>;

export const StateDiffEntrySchema = z.object({
  field: z.string(),
  before: z.string(),
  after: z.string(),
  changeType: z.enum(['added', 'modified', 'resolved', 'unchanged']),
});
export type StateDiffEntry = z.infer<typeof StateDiffEntrySchema>;

export const EpisodeStateDiffResponseSchema = z.object({
  episodeId: z.string(),
  episodeNumber: z.number().int(),
  stateIn: EpisodeStateLedgerSchema,
  stateOut: EpisodeStateLedgerSchema.nullable(),
  diffs: z.array(StateDiffEntrySchema),
});
export type EpisodeStateDiffResponse = z.infer<typeof EpisodeStateDiffResponseSchema>;

export const ChannelTreeNodeSchema = ChannelSchema.extend({
  platformAccounts: z.array(PlatformAccountSchema),
  bibles: z.array(VisualBibleSchema),
  series: z.array(
    SeriesSchema.extend({
      episodes: z.array(EpisodeSchema),
    }),
  ),
});
export type ChannelTreeNode = z.infer<typeof ChannelTreeNodeSchema>;

// ============================================================================
// Workflows, Runs, Bridge QA & Distribution Contracts
// ============================================================================

export const SaveWorkflowRequestSchema = z.object({
  name: z.string().min(1),
  description: z.string().default(''),
  caseId: CaseIdSchema,
  channelId: z.string().nullable().optional(),
  seriesId: z.string().nullable().optional(),
  episodeId: z.string().nullable().optional(),
  upstreamRefAttached: z.boolean().default(false),
  launchParams: z.record(z.unknown()).default({}),
  graph: WorkflowGraphSchema,
});
export type SaveWorkflowRequest = z.infer<typeof SaveWorkflowRequestSchema>;

export const StartRunRequestSchema = z.object({
  workflowId: z.string().min(1),
  episodeId: z.string().nullable().optional(),
  executionMode: ExecutionModeSchema.default('dry_run'),
  launchParamsOverride: z.record(z.unknown()).optional(),
});
export type StartRunRequest = z.infer<typeof StartRunRequestSchema>;

export const StartBatchRunRequestSchema = z.object({
  workflowId: z.string().min(1),
  seriesId: z.string().min(1),
  episodeIds: z.array(z.string().min(1)).min(1),
  executionMode: ExecutionModeSchema.default('dry_run'),
  maxConcurrency: z.number().int().min(1).max(8).default(4),
});
export type StartBatchRunRequest = z.infer<typeof StartBatchRunRequestSchema>;

export const ResumeRunRequestSchema = z.object({
  nodeId: z.string().min(1),
  decision: z.enum(['approved', 'rejected']).default('approved'),
  reviewer: z.string().default('Director'),
  notes: z.string().default(''),
  checkedItems: z.array(z.string()).default([]),
  payload: z.record(z.unknown()).optional(),
});
export type ResumeRunRequest = z.infer<typeof ResumeRunRequestSchema>;

export const RunDetailResponseSchema = z.object({
  run: WorkflowRunSchema,
  workflow: WorkflowRecordSchema,
  nodeExecutions: z.array(NodeExecutionSchema),
  pausedNodeIds: z.array(z.string()),
});
export type RunDetailResponse = z.infer<typeof RunDetailResponseSchema>;

export const BridgeQueueIngredientSchema = z.object({
  id: z.string(),
  name: z.string(),
  assetType: z.string(),
  roleTag: z.string(),
  previewUrl: z.string(),
  promptToken: z.string(),
  isShotReferenced: z.boolean().optional(),
});
export type BridgeQueueIngredient = z.infer<typeof BridgeQueueIngredientSchema>;

export const BridgeTakeSchema = RenderTakeSchema.extend({
  videoUrl: z.string().optional(),
  lastFrameUrl: z.string().nullable().optional(),
});
export type BridgeTake = z.infer<typeof BridgeTakeSchema>;

export const BridgeShotSchema = ShotSchema.extend({
  takes: z.array(BridgeTakeSchema),
  previousLastFrameUrl: z.string().nullable().optional(),
  startFrameUrl: z.string().nullable().optional(),
  endFrameUrl: z.string().nullable().optional(),
});
export type BridgeShot = z.infer<typeof BridgeShotSchema>;

export const BridgeQueueItemSchema = z.object({
  runId: z.string(),
  workflowId: z.string(),
  workflowName: z.string(),
  caseId: CaseIdSchema,
  nodeId: z.string(),
  nodeType: z.string(),
  episodeId: z.string().nullable(),
  episodeTitle: z.string().nullable(),
  pausedAt: z.string().nullable(),
  flowMode: z.string().optional(),
  flowQualityTier: z.string().optional(),
  enginePreference: z.string().optional(),
  branchRole: ShotBranchRoleSchema.optional(),
  n8nWaiting: z.boolean().optional(),
  refCapVeo: z.number().int().optional(),
  refCapOmni: z.number().int().optional(),
  episodeVoiceoverUrl: z.string().nullable().optional(),
  episodeVoiceoverConfig: EpisodeVoiceoverConfigSchema.nullable().optional(),
  episodeBgmUrl: z.string().nullable().optional(),
  episodeBgmVolumeDb: z.number().optional(),
  episodeMasterVideoUrl: z.string().nullable().optional(),
  episodeBurnedMasterVideoUrl: z.string().nullable().optional(),
  episodeSubtitlesAssUrl: z.string().nullable().optional(),
  episodeSrtUrl: z.string().nullable().optional(),
  episodeFinishingConfig: EpisodeFinishingConfigSchema.nullable().optional(),
  ingredients: z.array(BridgeQueueIngredientSchema).optional(),
  shots: z.array(BridgeShotSchema),
});
export type BridgeQueueItem = z.infer<typeof BridgeQueueItemSchema>;

// ============================================================================
// Chrome MV3 Side-Panel Companion, n8n Wait-Webhook & Flow Importer Contracts
// ============================================================================

export const ExtensionArmedStateSchema = z.object({
  armed: z.boolean(),
  runId: z.string().nullable().optional(),
  nodeId: z.string().nullable().optional(),
  shotId: z.string().nullable().optional(),
  shotCode: z.string().nullable().optional(),
  armedAt: z.string().nullable().optional(),
  armedExpiresAt: z.string().nullable().optional(),
});
export type ExtensionArmedState = z.infer<typeof ExtensionArmedStateSchema>;

export const ExtensionStatusResponseSchema = z.object({
  connected: z.boolean(),
  stale: z.boolean(),
  pairedExtensionId: z.string().nullable(),
  extensionPairingTokenMasked: z.string().nullable(),
  extensionVersion: z.string().nullable(),
  activeTabUrl: z.string().nullable(),
  lastSeenAt: z.string().nullable(),
  armedState: ExtensionArmedStateSchema.nullable(),
  allowedDownloadsDir: z.string(),
  pendingQueueCount: z.number().int().min(0),
});
export type ExtensionStatusResponse = z.infer<typeof ExtensionStatusResponseSchema>;

export const ExtensionTokenRevealResponseSchema = z.object({
  token: z.string(),
  tokenMasked: z.string(),
  pairedExtensionId: z.string().nullable(),
  rotatedAt: z.string().optional(),
});
export type ExtensionTokenRevealResponse = z.infer<typeof ExtensionTokenRevealResponseSchema>;

export const ExtensionHeartbeatRequestSchema = z.object({
  extensionVersion: z.string().default('1.0.0'),
  activeTabUrl: z.string().nullable().optional(),
  armedState: ExtensionArmedStateSchema.nullable().optional(),
});
export type ExtensionHeartbeatRequest = z.infer<typeof ExtensionHeartbeatRequestSchema>;

export const ExtensionHeartbeatResponseSchema = z.object({
  ok: z.boolean(),
  pairedExtensionId: z.string().nullable(),
  serverTime: z.string(),
  pendingQueueCount: z.number().int().min(0),
});
export type ExtensionHeartbeatResponse = z.infer<typeof ExtensionHeartbeatResponseSchema>;

export const ExtensionAutoIngestRequestSchema = z.object({
  runId: z.string().min(1),
  shotId: z.string().optional(),
  filePath: z.string().min(1),
  downloadId: z.union([z.number(), z.string()]).optional(),
  sourceUrl: z.string().optional(),
  mime: z.string().optional(),
});
export type ExtensionAutoIngestRequest = z.infer<typeof ExtensionAutoIngestRequestSchema>;

export const ExtensionNextShotSummarySchema = z.object({
  id: z.string(),
  shotCode: z.string(),
  shotIndex: z.number().int(),
  operationMode: ShotOperationModeSchema,
  aspectRatio: AspectRatioSchema,
  durationSec: z.number(),
  compiledPrompt: z.string(),
});
export type ExtensionNextShotSummary = z.infer<typeof ExtensionNextShotSummarySchema>;

export const RenderTakeWithUrlsSchema = RenderTakeSchema.extend({
  videoUrl: z.string(),
  lastFrameUrl: z.string().nullable(),
});
export type RenderTakeWithUrls = z.infer<typeof RenderTakeWithUrlsSchema>;

export const ExtensionAutoIngestResponseSchema = z.object({
  take: RenderTakeWithUrlsSchema,
  videoUrl: z.string(),
  lastFrameUrl: z.string().nullable(),
  metrics: FfprobeMetricsSchema,
  shotId: z.string(),
  shotCode: z.string(),
  nextShot: ExtensionNextShotSummarySchema.nullable(),
});
export type ExtensionAutoIngestResponse = z.infer<typeof ExtensionAutoIngestResponseSchema>;

export const UndoIngestResponseSchema = z.object({
  undone: z.boolean(),
  takeId: z.string(),
  shotId: z.string(),
  deletedFilePath: z.string().nullable(),
  shotStatus: z.string(),
});
export type UndoIngestResponse = z.infer<typeof UndoIngestResponseSchema>;

export const ReassignTakeRequestSchema = z.object({
  targetShotId: z.string().min(1),
});
export type ReassignTakeRequest = z.infer<typeof ReassignTakeRequestSchema>;

export const ReassignTakeResponseSchema = z.object({
  reassigned: z.boolean(),
  takeId: z.string(),
  previousShotId: z.string(),
  targetShotId: z.string(),
  targetShotCode: z.string(),
  take: RenderTakeWithUrlsSchema,
});
export type ReassignTakeResponse = z.infer<typeof ReassignTakeResponseSchema>;

export const N8nEnqueueRequestSchema = z.object({
  workflowId: z.string().optional(),
  runId: z.string().optional(),
  nodeId: z.string().optional(),
  episodeId: z.string().optional(),
  caseId: CaseIdSchema.optional(),
  flowMode: z.string().optional(),
  n8nExecutionId: z.string().min(1),
  n8nResumeUrl: z.string().url(),
  shots: z.array(z.record(z.unknown())).optional(),
  metadata: z.record(z.unknown()).optional(),
});
export type N8nEnqueueRequest = z.infer<typeof N8nEnqueueRequestSchema>;

export const N8nEnqueueResponseSchema = z.object({
  ok: z.boolean(),
  callbackId: z.string(),
  runId: z.string(),
  nodeId: z.string(),
  n8nExecutionId: z.string(),
  status: z.enum(['waiting', 'resumed', 'failed']),
  bridgeUrl: z.string(),
  createdAt: z.string(),
});
export type N8nEnqueueResponse = z.infer<typeof N8nEnqueueResponseSchema>;

export const FlowImportedClipSummarySchema = z.object({
  shotId: z.string(),
  shotCode: z.string(),
  takeId: z.string(),
  filename: z.string(),
  videoUrl: z.string(),
  lastFrameUrl: z.string().nullable(),
  durationSec: z.number(),
  width: z.number().int(),
  height: z.number().int(),
  aspectRatio: AspectRatioSchema,
  promptHydrated: z.boolean(),
  compiledPrompt: z.string(),
});
export type FlowImportedClipSummary = z.infer<typeof FlowImportedClipSummarySchema>;

export const FlowImportResponseSchema = z.object({
  sourceType: z.enum(['takeout_zip', 'upload_clips', 'local_folder']),
  seriesId: z.string(),
  episodeId: z.string(),
  episodeTitle: z.string(),
  sceneId: z.string(),
  importedClips: z.array(FlowImportedClipSummarySchema),
  importedBibleAssetsCount: z.number().int().min(0),
  skippedFiles: z.array(
    z.object({
      filename: z.string(),
      reason: z.string(),
    }),
  ),
  totalClipsImported: z.number().int().min(0),
});
export type FlowImportResponse = z.infer<typeof FlowImportResponseSchema>;

export const FlowFolderImportRequestSchema = z.object({
  folderPath: z.string().min(1),
  seriesId: z.string().optional(),
  episodeId: z.string().optional(),
  createNewEpisodeTitle: z.string().optional(),
});
export type FlowFolderImportRequest = z.infer<typeof FlowFolderImportRequestSchema>;

export const AuditTakeRequestSchema = z.object({
  manualScores: z
    .record(
      z.enum([
        'character_identity',
        'wardrobe_props',
        'lighting_palette',
        'camera_motion',
        'artifacts_text_warp',
      ]),
      z.number().min(0).max(10),
    )
    .optional(),
  notes: z.string().optional(),
  useLiveVisionIfAvailable: z.boolean().default(true),
});
export type AuditTakeRequest = z.infer<typeof AuditTakeRequestSchema>;

export const CreateDistributionJobRequestSchema = z.object({
  episodeId: z.string().min(1),
  channelId: z.string().min(1),
  platformAccountId: z.string().nullable().optional(),
  platform: PlatformTypeSchema,
  languageCode: z.string().default('vi-VN'),
  regionCode: z.string().default('VN'),
  title: z.string().min(1),
  description: z.string().default(''),
  hashtags: z.array(z.string()).default([]),
  thumbnailText: z.string().default(''),
  videoPath: z.string().default(''),
  srtPath: z.string().nullable().optional(),
  deliveryTier: z
    .enum(['tier1_api_direct', 'tier2_webhook', 'tier3_publish_kit_zip'])
    .default('tier3_publish_kit_zip'),
  privacyStatus: PrivacyStatusSchema.optional(),
  scheduledAt: z.string().nullable().optional(),
  commercialDisclosure: CommercialDisclosureSchema.optional(),
});
export type CreateDistributionJobRequest = z.infer<typeof CreateDistributionJobRequestSchema>;

export const PostMortemRequestSchema = z.object({
  metrics: DistributionMetricsSchema,
  directorObservations: z.string().default(''),
});
export type PostMortemRequest = z.infer<typeof PostMortemRequestSchema>;

export const PostMortemResponseSchema = z.object({
  job: DistributionJobSchema,
  seriesId: z.string(),
  nextEpisodeTuning: NextEpisodeTuningSchema,
  diagnostics: z.array(z.string()),
});
export type PostMortemResponse = z.infer<typeof PostMortemResponseSchema>;

// ============================================================================
// AI Autopilot ("AI Làm Dùm") Contracts (/api/ai/autopilot/*)
// ============================================================================

export const AutopilotModeSchema = z.enum(['new_series', 'next_episode']);
export type AutopilotMode = z.infer<typeof AutopilotModeSchema>;

export const AutopilotPlanRequestSchema = z.object({
  mode: AutopilotModeSchema.default('new_series'),
  topic: z.string().min(2),
  caseId: CaseIdSchema.default('C2'),
  aspectRatio: AspectRatioSchema.default('9:16'),
  durationSec: z.number().int().min(15).max(900).default(45),
  shotCount: z.number().int().min(3).max(60).default(5),
  mood: z.string().default('kịch tính, giàu cảm xúc điện ảnh'),
  audioMode: AudioModeSchema.default('voiceover_first'),
  language: z.string().default('vi-VN'),
  existingSeriesId: z.string().optional(),
  existingChannelId: z.string().optional(),
  customNotes: z.string().optional(),
});
export type AutopilotPlanRequest = z.infer<typeof AutopilotPlanRequestSchema>;

export const AutopilotCharacterDraftSchema = z.object({
  tempKey: z.string().min(1),
  existingAssetId: z.string().optional(),
  name: z.string().min(1),
  assetType: BibleAssetTypeSchema.default('character'),
  roleTag: z.string().default('LEAD'),
  promptToken: z.string().default(''),
  imagePrompt: z.string().default(''),
  wardrobeLock: z.string().optional(),
  tempImageUrl: z.string().optional(),
  tempImagePath: z.string().optional(),
});
export type AutopilotCharacterDraft = z.infer<typeof AutopilotCharacterDraftSchema>;

export const AutopilotShotDraftSchema = z.object({
  shotCode: z.string().min(1),
  title: z.string().default(''),
  vietnameseNarration: z.string().default(''),
  subtitleText: z.string().optional(),
  transitionType: ShotTransitionTypeSchema.optional(),
  branchRole: ShotBranchRoleSchema.optional(),
  startFramePath: z.string().nullable().optional(),
  endFramePath: z.string().nullable().optional(),
  subject: z.string().min(1),
  action: z.string().min(1),
  environment: z.string().default(''),
  cameraMovement: CameraMovementSchema.default('dolly_in'),
  lighting: z.string().default('cinematic atmospheric key lighting'),
  flowMode: ShotOperationModeSchema.default('ingredients_to_video'),
  durationSec: z.number().min(2).max(20).default(6),
  audioMode: AudioModeSchema.default('voiceover_first'),
  referenceTempKeys: z.array(z.string()).default([]),
  compiledPrompt: z.string().min(1),
});
export type AutopilotShotDraft = z.infer<typeof AutopilotShotDraftSchema>;

export const AutopilotPlanResponseSchema = z.object({
  modeUsed: z.enum(['live_gemini', 'smart_offline']),
  modelUsed: z.string(),
  warning: z.string().optional(),
  channelName: z.string().min(1),
  seriesTitle: z.string().min(1),
  episodeTitle: z.string().min(1),
  episodeNumber: z.number().int().min(1).default(1),
  caseId: CaseIdSchema,
  aspectRatio: AspectRatioSchema,
  audioMode: AudioModeSchema,
  styleToken: z.string(),
  lightingLock: z.string(),
  negativePromptGlobal: z.string(),
  hookText: z.string(),
  thumbnailText: z.string(),
  scriptText: z.string(),
  cliffhangerHook: z.string(),
  stateIn: EpisodeStateLedgerSchema.optional(),
  stateOutDraft: EpisodeStateLedgerSchema,
  characters: z.array(AutopilotCharacterDraftSchema),
  shots: z.array(AutopilotShotDraftSchema),
  jargonLeaks: z.array(z.string()),
});
export type AutopilotPlanResponse = z.infer<typeof AutopilotPlanResponseSchema>;

export const AutopilotExternalPromptRequestSchema = AutopilotPlanRequestSchema;
export type AutopilotExternalPromptRequest = z.infer<typeof AutopilotExternalPromptRequestSchema>;

export const AutopilotExternalPromptResponseSchema = z.object({
  promptText: z.string(),
  instructions: z.string(),
  expectedRootKeys: z.array(z.string()),
});
export type AutopilotExternalPromptResponse = z.infer<typeof AutopilotExternalPromptResponseSchema>;

export const AutopilotParseImportRequestSchema = z.object({
  rawText: z.string().min(1),
  fallbackRequest: AutopilotPlanRequestSchema.partial().optional(),
});
export type AutopilotParseImportRequest = z.infer<typeof AutopilotParseImportRequestSchema>;

export const AutopilotRewriteShotRequestSchema = z.object({
  shot: AutopilotShotDraftSchema,
  instruction: z.string().min(1),
  styleToken: z.string().optional(),
  lightingLock: z.string().optional(),
  aspectRatio: AspectRatioSchema.default('9:16'),
  caseId: CaseIdSchema.default('C2'),
  characters: z.array(AutopilotCharacterDraftSchema).optional(),
});
export type AutopilotRewriteShotRequest = z.infer<typeof AutopilotRewriteShotRequestSchema>;

export const AutopilotRewriteShotResponseSchema = z.object({
  modeUsed: z.enum(['live_gemini', 'smart_offline']),
  modelUsed: z.string(),
  warning: z.string().optional(),
  shot: AutopilotShotDraftSchema,
  jargonLeaks: z.array(z.string()),
});
export type AutopilotRewriteShotResponse = z.infer<typeof AutopilotRewriteShotResponseSchema>;

export const AutopilotGenerateImageRequestSchema = z.object({
  tempKey: z.string().min(1),
  name: z.string().min(1),
  prompt: z.string().min(2),
  aspectRatio: AspectRatioSchema.default('9:16'),
  modelId: ImageModelIdSchema.optional(),
});
export type AutopilotGenerateImageRequest = z.infer<typeof AutopilotGenerateImageRequestSchema>;

export const AutopilotGenerateImageResponseSchema = z.object({
  ok: z.boolean(),
  liveOnlyRequired: z.boolean(),
  modeUsed: z.enum(['live_gemini_image', 'live_only_required']),
  modelUsed: z.string().nullable(),
  tempKey: z.string(),
  imageUrl: z.string().nullable(),
  tempImagePath: z.string().nullable(),
  cleanCopyPrompt: z.string(),
  notice: z.string(),
  error: z.string().optional(),
});
export type AutopilotGenerateImageResponse = z.infer<typeof AutopilotGenerateImageResponseSchema>;

export const AutopilotCommitRequestSchema = z.object({
  mode: AutopilotModeSchema.default('new_series'),
  existingChannelId: z.string().optional(),
  existingSeriesId: z.string().optional(),
  existingBibleId: z.string().optional(),
  channelName: z.string().min(1),
  niche: z.string().default('serialized_drama'),
  language: z.string().default('vi-VN'),
  seriesTitle: z.string().min(1),
  episodeTitle: z.string().min(1),
  episodeNumber: z.number().int().min(1).default(1),
  caseId: CaseIdSchema.default('C2'),
  aspectRatio: AspectRatioSchema.default('9:16'),
  durationSec: z.number().int().min(15).max(900).default(45),
  audioMode: AudioModeSchema.default('voiceover_first'),
  styleToken: z.string().default('35mm cinematic realism'),
  lightingLock: z.string().default('balanced cinematic lighting'),
  negativePromptGlobal: z.string().default('watermark, blurry, distorted text, morphing limbs'),
  hookText: z.string().default(''),
  thumbnailText: z.string().default(''),
  scriptText: z.string().default(''),
  cliffhangerHook: z.string().default(''),
  stateIn: EpisodeStateLedgerSchema.optional(),
  stateOutDraft: EpisodeStateLedgerSchema.optional(),
  characters: z.array(AutopilotCharacterDraftSchema).default([]),
  shots: z.array(AutopilotShotDraftSchema).min(1),
  launchToFlow: z.boolean().default(true),
  executionMode: ExecutionModeSchema.default('hybrid_flow_bridge'),
});
export type AutopilotCommitRequest = z.infer<typeof AutopilotCommitRequestSchema>;

export const AutopilotCommitResponseSchema = z.object({
  runId: z.string().nullable(),
  workflowId: z.string(),
  channelId: z.string(),
  seriesId: z.string(),
  episodeId: z.string(),
  bibleId: z.string(),
  assetIdByTempKey: z.record(z.string()),
  shots: z.array(ShotSchema),
  pausedForFlow: z.boolean(),
});
export type AutopilotCommitResponse = z.infer<typeof AutopilotCommitResponseSchema>;

// ============================================================================
// Full CRUD & Clean Workspace Contracts (Visual Bibles, Channels, Shots, Demo)
// ============================================================================

export const CreateVisualBibleRequestSchema = z.object({
  channelId: z.string().min(1),
  name: z.string().min(1),
  styleToken: z.string().min(1).default('35mm cinematic realism, cohesive color grading'),
  lightingLock: z.string().default('Balanced atmospheric cinematic lighting'),
  colorPalette: z.array(z.string()).default([]),
  lensGrammar: z.string().default('35mm anamorphic, shallow depth of field'),
  audioTheme: z.string().default(''),
  negativePromptGlobal: z.string().default('blurry, watermark, distorted text, morphing limbs'),
});
export type CreateVisualBibleRequest = z.infer<typeof CreateVisualBibleRequestSchema>;

export const UpdateBibleAssetRequestSchema = z.object({
  assetType: BibleAssetTypeSchema.optional(),
  name: z.string().min(1).optional(),
  roleTag: z.string().optional(),
  promptToken: z.string().optional(),
  wardrobeLock: z.string().optional(),
  packagingLocked: z.boolean().optional(),
  brandLabelExactText: z.string().optional(),
  gridLayout: z.enum(['none', '2x2', '3x3']).optional(),
});
export type UpdateBibleAssetRequest = z.infer<typeof UpdateBibleAssetRequestSchema>;

export const UpdateChannelRequestSchema = z.object({
  name: z.string().min(1).optional(),
  niche: z.string().min(1).optional(),
  language: z.string().optional(),
  defaultAspectRatio: AspectRatioSchema.optional(),
  defaultCaseId: CaseIdSchema.optional(),
  targetPlatform: PlatformTypeSchema.optional(),
  weeklyCadenceTarget: z.number().int().min(1).max(7).optional(),
  styleManifesto: z.string().optional(),
});
export type UpdateChannelRequest = z.infer<typeof UpdateChannelRequestSchema>;

export const UpdateSeriesRequestSchema = z.object({
  title: z.string().min(1).optional(),
  premise: z.string().optional(),
  bibleId: z.string().nullable().optional(),
  audioMode: AudioModeSchema.optional(),
  defaultCaseId: CaseIdSchema.optional(),
  aspectRatio: AspectRatioSchema.optional(),
  targetDurationSec: z.number().int().min(10).max(600).optional(),
  centerSafeFraming: z.boolean().optional(),
});
export type UpdateSeriesRequest = z.infer<typeof UpdateSeriesRequestSchema>;

export const CreateEpisodeShotRequestSchema = z.object({
  shotCode: z.string().min(1).optional(),
  shotIndex: z.number().int().min(0).optional(),
  operationMode: ShotOperationModeSchema.default('ingredients_to_video'),
  modelId: VideoModelIdSchema.default('google-flow-ui-manual'),
  aspectRatio: AspectRatioSchema.default('9:16'),
  resolution: ResolutionSchema.default('720p'),
  durationSec: z.number().min(2).max(20).default(6),
  audioMode: AudioModeSchema.default('voiceover_first'),
  cameraMovement: CameraMovementSchema.default('dolly_in'),
  referenceAssetIds: z.array(z.string()).default([]),
  narrationVi: z.string().optional(),
  subtitleText: z.string().optional(),
  transitionType: ShotTransitionTypeSchema.optional(),
  branchRole: ShotBranchRoleSchema.optional(),
  startFramePath: z.string().nullable().optional(),
  endFramePath: z.string().nullable().optional(),
  centerSafeFraming: z.boolean().default(true),
  productPlateLocked: z.boolean().default(false),
  subject: z.string().default(''),
  action: z.string().default(''),
  environment: z.string().default(''),
  lighting: z.string().default('cinematic key lighting'),
  styleToken: z.string().default('35mm cinematic realism'),
  audioDirective: z.string().optional(),
  negativePrompt: z.string().default('watermark, distorted text, morphing limbs'),
  compiledPrompt: z.string().min(1),
});
export type CreateEpisodeShotRequest = z.infer<typeof CreateEpisodeShotRequestSchema>;

export const UpdateShotRequestSchema = z.object({
  shotCode: z.string().min(1).optional(),
  shotIndex: z.number().int().min(0).optional(),
  operationMode: ShotOperationModeSchema.optional(),
  modelId: VideoModelIdSchema.optional(),
  aspectRatio: AspectRatioSchema.optional(),
  resolution: ResolutionSchema.optional(),
  durationSec: z.number().min(2).max(15).optional(),
  audioMode: AudioModeSchema.optional(),
  cameraMovement: CameraMovementSchema.optional(),
  referenceAssetIds: z.array(z.string()).optional(),
  narrationVi: z.string().optional(),
  subtitleText: z.string().optional(),
  transitionType: ShotTransitionTypeSchema.optional(),
  branchRole: ShotBranchRoleSchema.optional(),
  startFramePath: z.string().nullable().optional(),
  endFramePath: z.string().nullable().optional(),
  centerSafeFraming: z.boolean().optional(),
  productPlateLocked: z.boolean().optional(),
  subject: z.string().optional(),
  action: z.string().optional(),
  environment: z.string().optional(),
  lighting: z.string().optional(),
  styleToken: z.string().optional(),
  audioDirective: z.string().optional(),
  negativePrompt: z.string().optional(),
  compiledPrompt: z.string().min(1).optional(),
  status: ShotStatusSchema.optional(),
});
export type UpdateShotRequest = z.infer<typeof UpdateShotRequestSchema>;

export const UpdateEpisodeRequestSchema = z.object({
  title: z.string().min(1).optional(),
  hookText: z.string().optional(),
  synopsis: z.string().optional(),
  scriptText: z.string().optional(),
  thumbnailTitle: z.string().optional(),
  bgmVolumeDb: z.number().min(-40).max(0).optional(),
});
export type UpdateEpisodeRequest = z.infer<typeof UpdateEpisodeRequestSchema>;

export const UpdateVisualBibleRequestSchema = z.object({
  name: z.string().min(1).optional(),
  styleToken: z.string().min(1).optional(),
  lightingLock: z.string().optional(),
  colorPalette: z.array(z.string()).optional(),
  lensGrammar: z.string().optional(),
  audioTheme: z.string().optional(),
  negativePromptGlobal: z.string().optional(),
});
export type UpdateVisualBibleRequest = z.infer<typeof UpdateVisualBibleRequestSchema>;

// ============================================================================
// Tier-1 NLE Finishing, Multi-Take Trim/Select/Retake, TTS/BGM & Ep N+1 Contracts
// ============================================================================

export const TrimTakeRequestSchema = z.object({
  trimStartSec: z.number().min(0).default(0),
  trimEndSec: z.number().positive().nullable().optional(),
  autoWarpTrim: z.boolean().optional(),
});
export type TrimTakeRequest = z.infer<typeof TrimTakeRequestSchema>;

export const TrimTakeResponseSchema = z.object({
  take: RenderTakeWithUrlsSchema,
  lastFrameUrl: z.string().nullable(),
  trimmedDurationSec: z.number(),
  sourceDurationSec: z.number(),
});
export type TrimTakeResponse = z.infer<typeof TrimTakeResponseSchema>;

export const SelectTakeResponseSchema = z.object({
  ok: z.boolean(),
  take: RenderTakeWithUrlsSchema,
  shotId: z.string(),
  selectedTakeId: z.string(),
});
export type SelectTakeResponse = z.infer<typeof SelectTakeResponseSchema>;

export const ApplyRetakeRequestSchema = z.object({
  patchedPrompt: z.string().min(1),
  negativePromptAdditions: z.array(z.string()).optional(),
  reason: z.string().optional(),
});
export type ApplyRetakeRequest = z.infer<typeof ApplyRetakeRequestSchema>;

export const ApplyRetakeResponseSchema = z.object({
  ok: z.boolean(),
  shotId: z.string(),
  rejectedTakeId: z.string(),
  compiledPrompt: z.string(),
  negativePrompt: z.string(),
  shotStatus: ShotStatusSchema,
  selectedTakeId: z.null(),
});
export type ApplyRetakeResponse = z.infer<typeof ApplyRetakeResponseSchema>;

export const SpeakerVoiceAssignmentSchema = z.object({
  speaker: z.string().min(1),
  voiceName: z.string().min(1),
});
export type SpeakerVoiceAssignment = z.infer<typeof SpeakerVoiceAssignmentSchema>;

export const GenerateVoiceoverRequestSchema = z.object({
  voiceName: z.string().min(1).optional(),
  multiSpeaker: z.boolean().default(false),
  speakerVoices: z.array(SpeakerVoiceAssignmentSchema).optional(),
  narrationText: z.string().optional(),
  model: z.enum(['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts']).optional(),
});
export type GenerateVoiceoverRequest = z.infer<typeof GenerateVoiceoverRequestSchema>;

export const GenerateVoiceoverResponseSchema = z.object({
  ok: z.boolean(),
  liveOnlyRequired: z.boolean(),
  episodeId: z.string(),
  voiceoverPath: z.string().nullable(),
  voiceoverUrl: z.string().nullable(),
  durationSec: z.number().nullable(),
  modelUsed: z.string().nullable(),
  estimatedCostUsd: z.number().min(0),
  notice: z.string(),
  error: z.string().optional(),
});
export type GenerateVoiceoverResponse = z.infer<typeof GenerateVoiceoverResponseSchema>;

export const UploadEpisodeAudioResponseSchema = z.object({
  ok: z.boolean(),
  episodeId: z.string(),
  kind: z.enum(['voiceover', 'bgm']),
  filePath: z.string(),
  audioUrl: z.string(),
  durationSec: z.number(),
  fileSizeBytes: z.number().int().min(0),
  hasAudio: z.boolean(),
});
export type UploadEpisodeAudioResponse = z.infer<typeof UploadEpisodeAudioResponseSchema>;

export const GenerateBgmRequestSchema = z.object({
  prompt: z.string().min(2),
  bpm: z.number().int().min(60).max(200).optional(),
});
export type GenerateBgmRequest = z.infer<typeof GenerateBgmRequestSchema>;

export const GenerateBgmResponseSchema = z.object({
  ok: z.boolean(),
  liveOnlyRequired: z.boolean(),
  episodeId: z.string(),
  bgmPath: z.string().nullable(),
  bgmUrl: z.string().nullable(),
  durationSec: z.number().nullable(),
  modelUsed: z.string().nullable(),
  estimatedCostUsd: z.number().min(0),
  notice: z.string(),
  error: z.string().optional(),
});
export type GenerateBgmResponse = z.infer<typeof GenerateBgmResponseSchema>;

export const RenderFinishingRequestSchema = z.object({
  resolutionTier: z.enum(['360p', '720p', '1080p']).default('720p'),
  burnSubtitles: z.boolean().default(true),
  subtitlePreset: SubtitlePresetSchema.default('tiktok_bold'),
  crossfadeSec: z.number().min(0).max(1.5).default(0.3),
  normalizeLoudness: z.boolean().default(true),
  duckBgm: z.boolean().default(true),
  bgmVolumeDb: z.number().min(-40).max(0).optional(),
  runId: z.string().optional(),
});
export type RenderFinishingRequest = z.infer<typeof RenderFinishingRequestSchema>;

export const RenderFinishingResponseSchema = z.object({
  ok: z.boolean(),
  episodeId: z.string(),
  masterVideoPath: z.string(),
  masterVideoUrl: z.string(),
  burnedMasterVideoPath: z.string().nullable(),
  burnedMasterVideoUrl: z.string().nullable(),
  srtPath: z.string().nullable(),
  srtUrl: z.string().nullable(),
  assPath: z.string().nullable(),
  assUrl: z.string().nullable(),
  metrics: FfprobeMetricsSchema,
  burnedMetrics: FfprobeMetricsSchema.nullable().optional(),
  integratedLufs: z.number().nullable(),
  crossfadeApplied: z.boolean(),
  clipCount: z.number().int().min(0),
  config: EpisodeFinishingConfigSchema,
});
export type RenderFinishingResponse = z.infer<typeof RenderFinishingResponseSchema>;

export const NextEpisodeContextResponseSchema = z.object({
  seriesId: z.string(),
  previousEpisodeId: z.string().nullable(),
  previousEpisodeNumber: z.number().int().min(0),
  nextEpisodeNumber: z.number().int().min(1),
  previousEpisodeTitle: z.string().nullable(),
  stateOut: EpisodeStateLedgerSchema.nullable(),
  finalFramePath: z.string().nullable(),
  finalFrameUrl: z.string().nullable(),
  characterSnapshots: z.array(CharacterStateEntrySchema),
  bibleAssets: z.array(BibleAssetSchema),
  nextEpisodeTuning: NextEpisodeTuningSchema.nullable(),
});
export type NextEpisodeContextResponse = z.infer<typeof NextEpisodeContextResponseSchema>;

export const ClearDemoResponseSchema = z.object({
  ok: z.boolean(),
  demoCleared: z.boolean(),
  deletedChannels: z.number().int().min(0),
  deletedWorkflows: z.number().int().min(0),
  remainingChannels: z.number().int().min(0),
  message: z.string(),
});
export type ClearDemoResponse = z.infer<typeof ClearDemoResponseSchema>;

// ============================================================================
// Antigravity Neon XHigh Fallback Bridge ($0 Google Flow Credit Mode)
// ============================================================================

export const AntigravityProductionModeSchema = z.enum([
  'storyboard_cinema',
  'code_60fps',
  'hybrid_anime_motion',
]);
export type AntigravityProductionMode = z.infer<typeof AntigravityProductionModeSchema>;

export const AntigravityShotSpecSchema = z.object({
  shotId: z.string(),
  shotCode: z.string(),
  shotIndex: z.number().int().min(0),
  durationSec: z.number(),
  cameraMovement: CameraMovementSchema,
  operationMode: ShotOperationModeSchema,
  narrationVi: z.string(),
  subtitleText: z.string(),
  compiledPrompt: z.string(),
  referenceAssets: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      assetType: BibleAssetTypeSchema,
      roleTag: z.string(),
      filePath: z.string(),
      previewUrl: z.string(),
    }),
  ),
  targetMp4Path: z.string(),
  targetKeyframePath: z.string(),
  hasTake: z.boolean(),
});
export type AntigravityShotSpec = z.infer<typeof AntigravityShotSpecSchema>;

export const AntigravityPromptPackResponseSchema = z.object({
  ok: z.boolean(),
  episodeId: z.string(),
  episodeTitle: z.string(),
  seriesId: z.string(),
  seriesTitle: z.string(),
  channelName: z.string(),
  aspectRatio: AspectRatioSchema,
  targetModel: z.string(),
  mode: AntigravityProductionModeSchema,
  inboxDir: z.string(),
  promptFilePath: z.string(),
  manifestPath: z.string(),
  ingestEndpoint: z.string(),
  animateEndpoint: z.string(),
  styleToken: z.string(),
  lightingLock: z.string(),
  negativePromptGlobal: z.string(),
  referenceAssets: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      assetType: BibleAssetTypeSchema,
      roleTag: z.string(),
      filePath: z.string(),
      previewUrl: z.string(),
    }),
  ),
  shotSpecs: z.array(AntigravityShotSpecSchema),
  masterPrompt: z.string(),
  inboxMp4Count: z.number().int().min(0),
});
export type AntigravityPromptPackResponse = z.infer<typeof AntigravityPromptPackResponseSchema>;

export const AntigravityAnimateSceneInputSchema = z.object({
  shotId: z.string().optional(),
  shotCode: z.string().optional(),
  imagePath: z.string().min(1),
  durationSec: z.number().min(2).max(20).optional(),
  cameraMovement: CameraMovementSchema.optional(),
  fxPreset: z.enum(['none', 'anime_sparkle', 'sunset_glow', 'comic_bounce']).default('none'),
});
export type AntigravityAnimateSceneInput = z.infer<typeof AntigravityAnimateSceneInputSchema>;

export const AntigravityAnimateScenesRequestSchema = z.object({
  scenes: z.array(AntigravityAnimateSceneInputSchema).min(1),
  resolutionTier: z.enum(['720p', '1080p']).default('720p'),
  fps: z.union([z.literal(24), z.literal(30), z.literal(60)]).default(30),
  addAmbientBed: z.boolean().default(true),
  approveImmediately: z.boolean().default(true),
  modelLabel: z.string().default('Gemini 4 Neon (XHigh)'),
});
export type AntigravityAnimateScenesRequest = z.infer<typeof AntigravityAnimateScenesRequestSchema>;

export const AntigravityIngestRequestSchema = z.object({
  shotFiles: z
    .array(
      z.object({
        shotId: z.string().optional(),
        shotCode: z.string().optional(),
        filePath: z.string().min(1),
        approveImmediately: z.boolean().optional(),
      }),
    )
    .optional(),
  scanInbox: z.boolean().default(true),
  approveImmediately: z.boolean().default(true),
  modelLabel: z.string().default('Gemini 4 Neon (XHigh)'),
});
export type AntigravityIngestRequest = z.infer<typeof AntigravityIngestRequestSchema>;

export const AntigravityIngestItemSchema = z.object({
  shotId: z.string(),
  shotCode: z.string(),
  takeId: z.string(),
  takeNumber: z.number().int(),
  videoUrl: z.string(),
  lastFrameUrl: z.string(),
  durationSec: z.number(),
  width: z.number().int(),
  height: z.number().int(),
  approved: z.boolean(),
});
export type AntigravityIngestItem = z.infer<typeof AntigravityIngestItemSchema>;

export const AntigravityIngestResponseSchema = z.object({
  ok: z.boolean(),
  episodeId: z.string(),
  inboxDir: z.string(),
  ingestedCount: z.number().int().min(0),
  skippedFiles: z.array(z.string()),
  items: z.array(AntigravityIngestItemSchema),
  engineTrack: z.literal('antigravity_neon_xhigh'),
  modelId: z.literal('antigravity-neon-xhigh'),
  flowCreditsUsed: z.literal(0),
  estimatedCostUsd: z.literal(0),
});
export type AntigravityIngestResponse = z.infer<typeof AntigravityIngestResponseSchema>;

// ============================================================================
// Long-Form Full-Episode Script Splitter (2–15 min, up to 60 Shots across Acts)
// & Free Multi-Voice Vietnamese Neural TTS (Voiceover-Driven Shot Timing)
// ============================================================================

export const LongFormScriptSplitRequestSchema = z.object({
  scriptText: z.string().min(20),
  seriesTitle: z.string().optional(),
  episodeTitle: z.string().optional(),
  channelName: z.string().optional(),
  episodeNumber: z.number().int().min(1).default(1),
  caseId: CaseIdSchema.default('C2'),
  aspectRatio: AspectRatioSchema.default('16:9'),
  stylePreset: z
    .enum(['anime_2d_doraemon', 'drama_cinema', 'history_doc', 'product_ugc', 'custom'])
    .default('anime_2d_doraemon'),
  customStyleToken: z.string().optional(),
  wordsPerMinute: z.number().int().min(100).max(200).default(145),
  maxShots: z.number().int().min(6).max(60).default(24),
  existingSeriesId: z.string().optional(),
  existingChannelId: z.string().optional(),
});
export type LongFormScriptSplitRequest = z.infer<typeof LongFormScriptSplitRequestSchema>;

export const FreeVietnameseVoiceProfileSchema = z.enum([
  'narrator',
  'mascot_mochi',
  'boy_nam',
  'deep_male',
]);
export type FreeVietnameseVoiceProfile = z.infer<typeof FreeVietnameseVoiceProfileSchema>;

export const GenerateFreeVietnameseVoRequestSchema = z.object({
  defaultVoiceProfile: FreeVietnameseVoiceProfileSchema.default('narrator'),
  multiCharacterAutoDetect: z.boolean().default(true),
  syncShotDurations: z.boolean().default(true),
  pauseBetweenShotsSec: z.number().min(0).max(1.5).default(0.35),
  /** Optional offline fallback when testing without internet access. */
  allowOfflineFallback: z.boolean().default(false),
});
export type GenerateFreeVietnameseVoRequest = z.infer<typeof GenerateFreeVietnameseVoRequestSchema>;

export const ShotVoiceoverTimingSchema = z.object({
  shotId: z.string(),
  shotCode: z.string(),
  speaker: z.string(),
  voiceProfile: FreeVietnameseVoiceProfileSchema,
  narrationVi: z.string(),
  audioPath: z.string(),
  audioUrl: z.string(),
  audioDurationSec: z.number(),
  syncedShotDurationSec: z.number(),
  startSec: z.number(),
  endSec: z.number(),
});
export type ShotVoiceoverTiming = z.infer<typeof ShotVoiceoverTimingSchema>;

export const GenerateFreeVietnameseVoResponseSchema = z.object({
  ok: z.boolean(),
  episodeId: z.string(),
  provider: z.enum(['google_translate_vi_ffmpeg', 'edge_tts_vi', 'offline_fallback']),
  voiceoverPath: z.string(),
  voiceoverUrl: z.string(),
  totalDurationSec: z.number(),
  shotCount: z.number().int().min(0),
  syncedShotDurations: z.boolean(),
  estimatedCostUsd: z.literal(0),
  timings: z.array(ShotVoiceoverTimingSchema),
});
export type GenerateFreeVietnameseVoResponse = z.infer<typeof GenerateFreeVietnameseVoResponseSchema>;

// Re-export commonly paired types for convenience
export {
  AiAssistLogSchema,
  BatchRunSchema,
  ComplianceFlagsSchema,
  ContinuityAuditRubricSchema,
  HookDiagnosisSchema,
  HumanAuditEntrySchema,
  SceneSchema,
};
