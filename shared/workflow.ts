import { z } from 'zod';
import { CaseIdSchema } from './domain';

// ============================================================================
// 15 Node Types (13 Core + #14 Reference Video Analyzer + #15 Repurpose Hub)
// ============================================================================

export const NodeTypeSchema = z.enum([
  'channel_series_trigger',
  'bible_state_loader',
  'story_script_agent',
  'contact_sheet_keyframer',
  'shot_prompt_director',
  'audio_tts_bgm_engine',
  'api_video_generator',
  'flow_bridge_handoff',
  'continuity_critic_gate',
  'human_approval_gate',
  'postprod_ffmpeg_assembler',
  'compliance_packaging_gate',
  'multi_channel_publisher',
  'reference_video_analyzer',
  'repurpose_localize_engine',
]);
export type NodeType = z.infer<typeof NodeTypeSchema>;

export const NodeGroupSchema = z.enum([
  'trigger',
  'upstream',
  'creative',
  'visual',
  'audio',
  'generation',
  'qa_gate',
  'postprod',
  'distribution',
]);
export type NodeGroup = z.infer<typeof NodeGroupSchema>;

export interface NodeCatalogEntry {
  type: NodeType;
  number: number;
  group: NodeGroup;
  label: string;
  subtitle: string;
  description: string;
  accentColor: string;
  inputPorts: string[];
  outputPorts: string[];
  supportedModes: string[];
  defaultConfig: Record<string, unknown>;
  isHumanPauseNode: boolean;
  n8nNodeTypeHint: string;
}

export const NODE_CATALOG: Record<NodeType, NodeCatalogEntry> = {
  channel_series_trigger: {
    type: 'channel_series_trigger',
    number: 1,
    group: 'trigger',
    label: 'Channel & Series Trigger',
    subtitle: 'Khởi chạy đơn tập / batch theo lịch kênh',
    description: 'Khởi tạo ngữ cảnh kênh, series, tập cần sản xuất và đọc thông số Case Launch.',
    accentColor: '#6366f1',
    inputPorts: [],
    outputPorts: ['out'],
    supportedModes: ['manual_episode', 'batch_series', 'master_input'],
    defaultConfig: { mode: 'manual_episode' },
    isHumanPauseNode: false,
    n8nNodeTypeHint: 'n8n-nodes-base.manualTrigger',
  },
  bible_state_loader: {
    type: 'bible_state_loader',
    number: 2,
    group: 'creative',
    label: 'Visual Bible & State[N-1] Loader',
    subtitle: 'Nạp tài sản khóa hình ảnh & sổ cái cốt truyện',
    description: 'Tải Visual Bible (nhân vật, bối cảnh, product plate) và State[N-1] cùng Post-Mortem tuning.',
    accentColor: '#8b5cf6',
    inputPorts: ['in'],
    outputPorts: ['out'],
    supportedModes: ['full_bible_and_state', 'product_plate_only'],
    defaultConfig: { mode: 'full_bible_and_state', enforceRefCeiling: true },
    isHumanPauseNode: false,
    n8nNodeTypeHint: 'n8n-nodes-base.httpRequest',
  },
  story_script_agent: {
    type: 'story_script_agent',
    number: 3,
    group: 'creative',
    label: 'Story & Script Agent',
    subtitle: 'Biên kịch tập N + Hook 3s + State Delta',
    description: 'Sinh kịch bản phân cảnh, hook 3 giây đầu, lời thoại/voiceover và State[N] dự kiến.',
    accentColor: '#a855f7',
    inputPorts: ['in'],
    outputPorts: ['out'],
    supportedModes: [
      'audio_first_narration',
      'serialized_drama_delta',
      'ugc_cartesian_splitter',
      'cinematic_previz_script',
    ],
    defaultConfig: { mode: 'serialized_drama_delta', hookMaxWords3s: 12 },
    isHumanPauseNode: false,
    n8nNodeTypeHint: 'n8n-nodes-base.httpRequest',
  },
  contact_sheet_keyframer: {
    type: 'contact_sheet_keyframer',
    number: 4,
    group: 'visual',
    label: 'Contact Sheet & Keyframer',
    subtitle: 'Lưới 2x2 / 3x3 Nano Banana + FFmpeg crop',
    description: 'Tạo Contact Sheet 2x2/3x3, cặp Start/End Frame hoặc Product Keyframe khóa bao bì.',
    accentColor: '#ec4899',
    inputPorts: ['in'],
    outputPorts: ['out'],
    supportedModes: ['contact_sheet_2x2', 'contact_sheet_3x3', 'paired_start_end', 'product_keyframe'],
    defaultConfig: {
      mode: 'contact_sheet_2x2',
      imageModel: 'nano-banana-2.1',
      autoSliceWithFfmpeg: true,
    },
    isHumanPauseNode: false,
    n8nNodeTypeHint: 'n8n-nodes-base.httpRequest',
  },
  shot_prompt_director: {
    type: 'shot_prompt_director',
    number: 5,
    group: 'visual',
    label: 'Shot & Prompt DNA Director',
    subtitle: 'Biên dịch JSON Prompt DNA + Pre-Flight Validator',
    description: 'Chuyển phân cảnh thành Shotlist chuẩn, kiểm chặn lỗi 400 Veo/FTC/Zero-Redescription.',
    accentColor: '#f43f5e',
    inputPorts: ['in'],
    outputPorts: ['out'],
    supportedModes: ['standard_shotlist', 'beat_locked_muted', 'ugc_hook_branch', 'ugc_body_branch'],
    defaultConfig: {
      mode: 'standard_shotlist',
      strictVeoValidator: true,
      autoRepairSafety: true,
    },
    isHumanPauseNode: false,
    n8nNodeTypeHint: 'n8n-nodes-base.httpRequest',
  },
  audio_tts_bgm_engine: {
    type: 'audio_tts_bgm_engine',
    number: 6,
    group: 'audio',
    label: 'Audio TTS & Lyria BPM Engine',
    subtitle: 'Gemini 3.8 TTS tiếng Việt + Lyria 3.5 BPM Grid',
    description: 'Khóa nhịp âm thanh trước khi sinh video (Audio-First hoặc Music BPM-First).',
    accentColor: '#14b8a6',
    inputPorts: ['in'],
    outputPorts: ['out'],
    supportedModes: ['voiceover_first', 'lyria_bpm_grid', 'sfx_ambient_only'],
    defaultConfig: {
      mode: 'voiceover_first',
      ttsModel: 'gemini-3.8-tts',
      bgmModel: 'lyria-3.5',
      bpm: 120,
      beatsPerBar: 4,
    },
    isHumanPauseNode: false,
    n8nNodeTypeHint: 'n8n-nodes-base.httpRequest',
  },
  api_video_generator: {
    type: 'api_video_generator',
    number: 7,
    group: 'generation',
    label: 'Advanced Fallback: Official API (Watermark-Free VN)',
    subtitle: 'Tùy chọn dự phòng: Gemini Omni (AI Studio) / Vertex Veo 3.1 GA',
    description:
      'Nhánh dự phòng nâng cao gọi Official API chính thức khi cần xuất thương mại sạch visible watermark tại VN hoặc render batch không cần mở Google Flow UI.',
    accentColor: '#0ea5e9',
    inputPorts: ['in'],
    outputPorts: ['out'],
    supportedModes: [
      'omni_proxy_360p',
      'omni_master_720p_1080p',
      'omni_standalone_upscale',
      'veo_lite_720p',
      'veo_fast_1080p',
      'veo_standard_master',
      'first_last_frame_matchcut',
    ],
    defaultConfig: {
      mode: 'omni_master_720p_1080p',
      modelId: 'gemini-omni-1.2-flash',
      resolution: '720p',
      pass2Strategy: 'omni_standalone_upscale',
    },
    isHumanPauseNode: false,
    n8nNodeTypeHint: 'n8n-nodes-base.httpRequest',
  },
  flow_bridge_handoff: {
    type: 'flow_bridge_handoff',
    number: 8,
    group: 'generation',
    label: 'Google Flow Operation Node',
    subtitle: 'flow.google · Chrome Side-Panel 1-Click Fill + Armed Auto-Catch',
    description:
      'Node sản xuất chính Google Flow-First (T2V, Ingredients, Frames Match-Cut, Extend/Jump-To, Insert/Remove, SceneBuilder) kết nối Chrome MV3 Side-Panel an toàn ToS, n8n Wait-Webhook hoặc chuyển sang Official API Fallback.',
    accentColor: '#f59e0b',
    inputPorts: ['in'],
    outputPorts: ['out'],
    supportedModes: [
      'flow_t2v',
      'flow_ingredients',
      'flow_frames_matchcut',
      'flow_extend_jumpto',
      'flow_insert_remove',
      'flow_scenebuilder',
      'flow_pack_wait_inbox',
      'proxy_draft_handoff',
    ],
    defaultConfig: {
      mode: 'flow_ingredients',
      flowMode: 'flow_ingredients',
      flowQualityTier: 'veo_3_1_lite_720p',
      enginePreference: 'google_flow_extension',
      pauseInDryRun: true,
      extractLastFrame: true,
      warnVnWatermark: true,
    },
    isHumanPauseNode: true,
    n8nNodeTypeHint: 'n8n-nodes-base.wait',
  },
  continuity_critic_gate: {
    type: 'continuity_critic_gate',
    number: 9,
    group: 'qa_gate',
    label: 'Continuity Critic Gate',
    subtitle: 'Kiểm ffprobe + Vision/Rubric (2 nhánh xuôi dòng)',
    description: 'Đánh giá chất lượng & liên tục hình ảnh; nhánh pass đi tiếp, nhánh escalate sang Human Gate 2.',
    accentColor: '#eab308',
    inputPorts: ['in'],
    outputPorts: ['pass', 'escalate'],
    supportedModes: ['hybrid_ffprobe_vision', 'strict_visual_drift'],
    defaultConfig: {
      mode: 'hybrid_ffprobe_vision',
      minPassScore: 7.5,
      requireManualInDryRun: true,
    },
    isHumanPauseNode: false,
    n8nNodeTypeHint: 'n8n-nodes-base.if',
  },
  human_approval_gate: {
    type: 'human_approval_gate',
    number: 10,
    group: 'qa_gate',
    label: 'Human Approval Gate (G1/G2/G3)',
    subtitle: 'Điểm dừng đạo diễn kiểm duyệt & ghi Audit Log',
    description: 'Khóa an toàn con người: G1 Fact-Check, G2 Director Cut/Continuity, G3 Commercial & Compliance.',
    accentColor: '#f97316',
    inputPorts: ['in'],
    outputPorts: ['out'],
    supportedModes: ['G1_STORY_FACT', 'G2_VISUAL_CONTINUITY', 'G2_DIRECTOR_CUT', 'G3_COMPLIANCE_PUBLISH'],
    defaultConfig: {
      gate: 'G3_COMPLIANCE_PUBLISH',
      requireChecklist: true,
    },
    isHumanPauseNode: true,
    n8nNodeTypeHint: 'n8n-nodes-base.wait',
  },
  postprod_ffmpeg_assembler: {
    type: 'postprod_ffmpeg_assembler',
    number: 11,
    group: 'postprod',
    label: 'Post-Prod FFmpeg Assembler',
    subtitle: 'Ghép Master, Animatic, Cartesian Matrix, Beat-Sync',
    description: 'Chạy FFmpeg local (execFile an toàn) ghép video, tạo phụ đề .srt tiếng Việt và xuất fallback .ps1.',
    accentColor: '#10b981',
    inputPorts: ['in'],
    outputPorts: ['out'],
    supportedModes: [
      'linear_timeline',
      'cartesian_ugc_matrix',
      'animatic_rough_cut',
      'beat_locked_concat',
    ],
    defaultConfig: {
      mode: 'linear_timeline',
      generateSrt: true,
      emitPs1Fallback: true,
    },
    isHumanPauseNode: false,
    n8nNodeTypeHint: 'n8n-nodes-base.executeCommand',
  },
  compliance_packaging_gate: {
    type: 'compliance_packaging_gate',
    number: 12,
    group: 'qa_gate',
    label: 'Compliance & Anti-Slop Guard',
    subtitle: 'Jaccard N-gram, FTC 465, YT Private & Watermark VN',
    description: 'Kiểm chống slop lặp từ, chặn FTC Fake Testimonial/YMYL, ép YouTube private và kiểm nhãn AI.',
    accentColor: '#ef4444',
    inputPorts: ['in'],
    outputPorts: ['out'],
    supportedModes: ['editorial_standard', 'ugc_commercial_ftc', 'multilang_duplicate_guard'],
    defaultConfig: {
      mode: 'editorial_standard',
      enforceYoutubePrivate: true,
      maxJaccardOverlapPct: 35,
      maxThumbnailWords: 4,
    },
    isHumanPauseNode: false,
    n8nNodeTypeHint: 'n8n-nodes-base.httpRequest',
  },
  multi_channel_publisher: {
    type: 'multi_channel_publisher',
    number: 13,
    group: 'distribution',
    label: 'Multi-Channel Publisher & State Commit',
    subtitle: 'Phân phối 3 tầng + Commit State[N] sau Gate 3',
    description: 'Xuất PublishKit.zip / gọi Webhook / Draft API (YT private), đồng thời commit State[N] nếu là Series.',
    accentColor: '#22c55e',
    inputPorts: ['in'],
    outputPorts: ['out'],
    supportedModes: ['publish_kit_and_draft', 'publish_and_commit_state', 'multi_region_publish'],
    defaultConfig: {
      mode: 'publish_kit_and_draft',
      commitEpisodeState: false,
      defaultDeliveryTier: 'tier3_publish_kit_zip',
    },
    isHumanPauseNode: false,
    n8nNodeTypeHint: 'n8n-nodes-base.youTube',
  },
  reference_video_analyzer: {
    type: 'reference_video_analyzer',
    number: 14,
    group: 'upstream',
    label: 'Reference Shot-DNA Extractor (#14)',
    subtitle: 'MP4 local FFmpeg scene-cut / YouTube Live-Only',
    description: 'Module đầu vào dùng chung: giải mã pacing/ASL từ MP4 local thật hoặc YouTube URL (Live-Only).',
    accentColor: '#06b6d4',
    inputPorts: ['in'],
    outputPorts: ['out'],
    supportedModes: ['local_mp4_ffmpeg', 'youtube_url_live_only'],
    defaultConfig: {
      mode: 'local_mp4_ffmpeg',
      sceneThreshold: 0.35,
      minOriginalityPct: 75,
    },
    isHumanPauseNode: false,
    n8nNodeTypeHint: 'n8n-nodes-base.executeCommand',
  },
  repurpose_localize_engine: {
    type: 'repurpose_localize_engine',
    number: 15,
    group: 'postprod',
    label: 'Repurpose & Multi-Lang Engine (#15)',
    subtitle: 'Zero-Video-Gen: Center-Safe 9:16 + Cultural Dub',
    description: 'Cắt dọc Center-Safe 9:16 và lồng tiếng đa ngôn ngữ hoàn toàn bằng FFmpeg + TTS (<$0.50/tập).',
    accentColor: '#3b82f6',
    inputPorts: ['in'],
    outputPorts: ['out'],
    supportedModes: ['center_safe_9_16_slicer', 'multilang_cultural_dub'],
    defaultConfig: {
      mode: 'center_safe_9_16_slicer',
      targetLanguages: ['en-US', 'ja-JP'],
      shortClipCount: 3,
      checkCenterSafeFraming: true,
    },
    isHumanPauseNode: false,
    n8nNodeTypeHint: 'n8n-nodes-base.executeCommand',
  },
};

export const NODE_TYPE_LIST = Object.values(NODE_CATALOG);

// ============================================================================
// Graph, Retry Policy, Workflows, Batch Runs, Runs, Node Executions & SSE
// ============================================================================

export const RetryPolicySchema = z.object({
  maxRetries: z.number().int().min(0).max(3).default(2),
  budgetCapUsd: z.number().positive().default(5),
  backoffMs: z.number().int().min(0).max(30000).default(500),
});
export type RetryPolicy = z.infer<typeof RetryPolicySchema>;

export const WorkflowNodeSchema = z.object({
  id: z.string().min(1),
  type: NodeTypeSchema,
  label: z.string().min(1),
  position: z.object({
    x: z.number(),
    y: z.number(),
  }),
  config: z.record(z.unknown()).default({}),
  retryPolicy: RetryPolicySchema.optional(),
});
export type WorkflowNode = z.infer<typeof WorkflowNodeSchema>;

export const WorkflowEdgeSchema = z.object({
  id: z.string().min(1),
  source: z.string().min(1),
  target: z.string().min(1),
  sourceHandle: z.string().optional(),
  targetHandle: z.string().optional(),
  label: z.string().optional(),
});
export type WorkflowEdge = z.infer<typeof WorkflowEdgeSchema>;

export const WorkflowGraphSchema = z.object({
  nodes: z.array(WorkflowNodeSchema).min(1),
  edges: z.array(WorkflowEdgeSchema),
});
export type WorkflowGraph = z.infer<typeof WorkflowGraphSchema>;

export const WorkflowRecordSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().default(''),
  caseId: CaseIdSchema,
  channelId: z.string().nullable().default(null),
  seriesId: z.string().nullable().default(null),
  episodeId: z.string().nullable().default(null),
  upstreamRefAttached: z.boolean().default(false),
  launchParams: z.record(z.unknown()).default({}),
  graph: WorkflowGraphSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type WorkflowRecord = z.infer<typeof WorkflowRecordSchema>;

export const ExecutionModeSchema = z.enum(['dry_run', 'live_api', 'hybrid_flow_bridge']);
export type ExecutionMode = z.infer<typeof ExecutionModeSchema>;

export const BatchRunStatusSchema = z.enum([
  'pending',
  'phase_a_sequential',
  'phase_b_fanout',
  'paused_human',
  'completed',
  'failed',
]);
export type BatchRunStatus = z.infer<typeof BatchRunStatusSchema>;

export const BatchRunSchema = z.object({
  id: z.string().min(1),
  workflowId: z.string().min(1),
  seriesId: z.string().nullable().default(null),
  episodeIds: z.array(z.string()).min(1),
  status: BatchRunStatusSchema.default('pending'),
  maxConcurrency: z.number().int().min(1).max(8).default(4),
  completedCount: z.number().int().min(0).default(0),
  failedCount: z.number().int().min(0).default(0),
  totalCount: z.number().int().min(1),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type BatchRun = z.infer<typeof BatchRunSchema>;

export const WorkflowRunStatusSchema = z.enum([
  'pending',
  'running',
  'paused_human',
  'completed',
  'failed',
  'cancelled',
]);
export type WorkflowRunStatus = z.infer<typeof WorkflowRunStatusSchema>;

/**
 * NOTE: Strictly NO single `currentNodeId` column/property.
 * Parallel branches and multiple simultaneous `paused_human` nodes are derived
 * directly from `nodeExecutions` rows.
 */
export const WorkflowRunSchema = z.object({
  id: z.string().min(1),
  workflowId: z.string().min(1),
  batchRunId: z.string().nullable().default(null),
  episodeId: z.string().nullable().default(null),
  caseId: CaseIdSchema,
  executionMode: ExecutionModeSchema.default('dry_run'),
  status: WorkflowRunStatusSchema.default('pending'),
  totalEstimatedCostUsd: z.number().min(0).default(0),
  totalFlowCredits: z.number().min(0).default(0),
  startedAt: z.string().nullable().default(null),
  finishedAt: z.string().nullable().default(null),
  errorMessage: z.string().nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type WorkflowRun = z.infer<typeof WorkflowRunSchema>;

export const NodeExecutionStatusSchema = z.enum([
  'pending',
  'running',
  'paused_human',
  'completed',
  'failed',
  'skipped',
]);
export type NodeExecutionStatus = z.infer<typeof NodeExecutionStatusSchema>;

export const ExecutionArtifactSchema = z.object({
  kind: z.enum(['video', 'image', 'audio', 'subtitle', 'zip', 'script', 'json']),
  label: z.string(),
  path: z.string(),
  url: z.string().optional(),
});
export type ExecutionArtifact = z.infer<typeof ExecutionArtifactSchema>;

export const NodeExecutionSchema = z.object({
  id: z.string().min(1),
  runId: z.string().min(1),
  nodeId: z.string().min(1),
  nodeType: NodeTypeSchema,
  status: NodeExecutionStatusSchema.default('pending'),
  attempt: z.number().int().min(0).default(0),
  maxRetries: z.number().int().min(0).max(3).default(2),
  branchTaken: z.string().nullable().default(null),
  inputJson: z.record(z.unknown()).nullable().default(null),
  outputJson: z.record(z.unknown()).nullable().default(null),
  artifacts: z.array(ExecutionArtifactSchema).default([]),
  logs: z.array(z.string()).default([]),
  startedAt: z.string().nullable().default(null),
  finishedAt: z.string().nullable().default(null),
  errorMessage: z.string().nullable().default(null),
});
export type NodeExecution = z.infer<typeof NodeExecutionSchema>;

export const RunSseEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('run_snapshot'),
    run: WorkflowRunSchema,
    nodeExecutions: z.array(NodeExecutionSchema),
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal('run_status'),
    runId: z.string(),
    status: WorkflowRunStatusSchema,
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal('node_started'),
    runId: z.string(),
    nodeId: z.string(),
    nodeType: NodeTypeSchema,
    attempt: z.number().int(),
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal('node_log'),
    runId: z.string(),
    nodeId: z.string(),
    message: z.string(),
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal('node_paused_human'),
    runId: z.string(),
    nodeId: z.string(),
    nodeType: NodeTypeSchema,
    reason: z.string(),
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal('node_completed'),
    runId: z.string(),
    nodeId: z.string(),
    nodeType: NodeTypeSchema,
    branchTaken: z.string().nullable(),
    outputJson: z.record(z.unknown()).nullable(),
    artifacts: z.array(ExecutionArtifactSchema),
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal('node_failed'),
    runId: z.string(),
    nodeId: z.string(),
    nodeType: NodeTypeSchema,
    errorMessage: z.string(),
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal('run_completed'),
    runId: z.string(),
    totalEstimatedCostUsd: z.number(),
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal('run_failed'),
    runId: z.string(),
    errorMessage: z.string(),
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal('heartbeat'),
    timestamp: z.string(),
  }),
]);
export type RunSseEvent = z.infer<typeof RunSseEventSchema>;
