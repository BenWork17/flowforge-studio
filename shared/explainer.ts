import { z } from 'zod';
import { SubtitlePresetSchema } from './domain';

// ============================================================================
// Core Enums & Primitives — FlowForge Studio 60fps Code Explainer Engine
// ============================================================================

export const ExplainerStylePresetIdSchema = z.enum([
  'vox_editorial',
  'kurzgesagt_cosmos',
  'bytebytego_tech',
  'threeblue1brown_math',
  'fern_dossier',
  'shorts_kinetic',
]);
export type ExplainerStylePresetId = z.infer<typeof ExplainerStylePresetIdSchema>;

export const ExplainerSceneTemplateIdSchema = z.enum([
  'hook_kinetic',
  'vox_map_pins',
  'kurzgesagt_orbit',
  'system_arch_flow',
  'code_terminal_diff',
  'math_curve_graph',
  'algo_sort_bars',
  'bar_chart_race',
  'dossier_timeline',
  'bento_keynote_grid',
  'split_compare_vs',
  'cta_takeaway_card',
]);
export type ExplainerSceneTemplateId = z.infer<typeof ExplainerSceneTemplateIdSchema>;

export const ExplainerCatalogCategorySchema = z.enum([
  'Product',
  'Shorts',
  'AI & Tech',
  'Investigation',
  'Business & Maps',
  'Science & 3D',
  'Mindset',
  'Cinematic',
]);
export type ExplainerCatalogCategory = z.infer<typeof ExplainerCatalogCategorySchema>;

export const EXPLAINER_CATALOG_CATEGORIES: readonly ExplainerCatalogCategory[] = [
  'Product',
  'Shorts',
  'AI & Tech',
  'Investigation',
  'Business & Maps',
  'Science & 3D',
  'Mindset',
  'Cinematic',
] as const;

export const ExplainerAspectRatioSchema = z.enum(['16:9', '9:16']);
export type ExplainerAspectRatio = z.infer<typeof ExplainerAspectRatioSchema>;

export const ExplainerFpsSchema = z.union([z.literal(30), z.literal(60)]);
export type ExplainerFps = z.infer<typeof ExplainerFpsSchema>;

export const ExplainerResolutionTierSchema = z.enum(['720p', '1080p']);
export type ExplainerResolutionTier = z.infer<typeof ExplainerResolutionTierSchema>;

export const ExplainerTransitionSchema = z.enum([
  'cut',
  'fade',
  'slide_left',
  'zoom_push',
  'wipe',
]);
export type ExplainerTransition = z.infer<typeof ExplainerTransitionSchema>;

export const ExplainerCurveTypeSchema = z.enum([
  'exponential',
  'sigmoid',
  'sine_wave',
  'parabola',
  'bell_curve',
  'compound',
]);
export type ExplainerCurveType = z.infer<typeof ExplainerCurveTypeSchema>;

// ============================================================================
// Scene Data & Scene Schemas
// ============================================================================

export const ExplainerBarItemSchema = z.object({
  label: z.string().min(1),
  value: z.number(),
  unit: z.string().optional(),
  color: z.string().optional(),
  highlight: z.boolean().optional(),
});
export type ExplainerBarItem = z.infer<typeof ExplainerBarItemSchema>;

export const ExplainerArchNodeSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  sublabel: z.string().optional(),
  /** Normalized 0..100 horizontal coordinate within safe stage */
  x: z.number().min(0).max(100),
  /** Normalized 0..100 vertical coordinate within safe stage */
  y: z.number().min(0).max(100),
  tier: z.enum(['client', 'edge', 'service', 'data', 'ai']).optional(),
  color: z.string().optional(),
});
export type ExplainerArchNode = z.infer<typeof ExplainerArchNodeSchema>;

export const ExplainerArchEdgeSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
  label: z.string().optional(),
  animated: z.boolean().optional(),
});
export type ExplainerArchEdge = z.infer<typeof ExplainerArchEdgeSchema>;

export const ExplainerCodeLineSchema = z.object({
  text: z.string(),
  kind: z.enum(['context', 'add', 'remove', 'comment', 'highlight']).default('context'),
});
export type ExplainerCodeLine = z.infer<typeof ExplainerCodeLineSchema>;

export const ExplainerMapPinSchema = z.object({
  label: z.string().min(1),
  sublabel: z.string().optional(),
  /** Normalized 0..100 map X coordinate */
  x: z.number().min(0).max(100),
  /** Normalized 0..100 map Y coordinate */
  y: z.number().min(0).max(100),
  value: z.string().optional(),
  primary: z.boolean().optional(),
});
export type ExplainerMapPin = z.infer<typeof ExplainerMapPinSchema>;

export const ExplainerCompareSideSchema = z.object({
  heading: z.string().min(1),
  badge: z.string().optional(),
  score: z.string().optional(),
  points: z.array(z.string()).default([]),
});
export type ExplainerCompareSide = z.infer<typeof ExplainerCompareSideSchema>;

export const ExplainerTimelineStepSchema = z.object({
  yearOrTag: z.string().min(1),
  heading: z.string().min(1),
  detail: z.string().default(''),
  highlight: z.boolean().optional(),
});
export type ExplainerTimelineStep = z.infer<typeof ExplainerTimelineStepSchema>;

export const ExplainerKpiCardSchema = z.object({
  label: z.string().min(1),
  value: z.string().min(1),
  delta: z.string().optional(),
  detail: z.string().optional(),
  accent: z.boolean().optional(),
});
export type ExplainerKpiCard = z.infer<typeof ExplainerKpiCardSchema>;

export const ExplainerOrbitItemSchema = z.object({
  label: z.string().min(1),
  sublabel: z.string().optional(),
  radiusPct: z.number().min(15).max(95).optional(),
  color: z.string().optional(),
});
export type ExplainerOrbitItem = z.infer<typeof ExplainerOrbitItemSchema>;

export const ExplainerSceneDataSchema = z.object({
  bars: z.array(ExplainerBarItemSchema).optional(),
  nodes: z.array(ExplainerArchNodeSchema).optional(),
  edges: z.array(ExplainerArchEdgeSchema).optional(),
  codeLines: z.array(ExplainerCodeLineSchema).optional(),
  mapPins: z.array(ExplainerMapPinSchema).optional(),
  curveType: ExplainerCurveTypeSchema.optional(),
  curveLabel: z.string().optional(),
  formulaText: z.string().optional(),
  xAxisLabel: z.string().optional(),
  yAxisLabel: z.string().optional(),
  algoValues: z.array(z.number()).optional(),
  algoName: z.string().optional(),
  orbitCenterLabel: z.string().optional(),
  orbitItems: z.array(ExplainerOrbitItemSchema).optional(),
  compareLeft: ExplainerCompareSideSchema.optional(),
  compareRight: ExplainerCompareSideSchema.optional(),
  timelineSteps: z.array(ExplainerTimelineStepSchema).optional(),
  kpiCards: z.array(ExplainerKpiCardSchema).optional(),
});
export type ExplainerSceneData = z.infer<typeof ExplainerSceneDataSchema>;

export const ExplainerSceneSchema = z.object({
  id: z.string().min(1),
  index: z.number().int().min(0),
  templateId: ExplainerSceneTemplateIdSchema,
  title: z.string().min(1),
  subtitle: z.string().default(''),
  eyebrow: z.string().default(''),
  bullets: z.array(z.string()).default([]),
  metricLabel: z.string().optional(),
  metricValue: z.string().optional(),
  narrationVi: z.string().default(''),
  durationSec: z.number().min(2).max(15).default(4),
  transition: ExplainerTransitionSchema.default('fade'),
  accentColor: z.string().optional(),
  seed: z.number().int().default(1001),
  data: ExplainerSceneDataSchema.default({}),
});
export type ExplainerScene = z.infer<typeof ExplainerSceneSchema>;

// ============================================================================
// Readcheck QA, Audio Config, Metrics & Project Schemas
// ============================================================================

export const ExplainerReadcheckIssueSchema = z.object({
  sceneId: z.string(),
  sceneIndex: z.number().int().min(0),
  kind: z.enum(['text_overlap', 'frame_clip', 'tiny_text', 'overflow']),
  severity: z.enum(['warn', 'fail']),
  iou: z.number().min(0).max(1).optional(),
  boxA: z.string().optional(),
  boxB: z.string().optional(),
  message: z.string(),
});
export type ExplainerReadcheckIssue = z.infer<typeof ExplainerReadcheckIssueSchema>;

export const ExplainerReadcheckReportSchema = z.object({
  passed: z.boolean(),
  status: z.enum(['pass', 'warn', 'fail']),
  checkedScenes: z.number().int().min(0),
  maxIoU: z.number().min(0).max(1),
  issues: z.array(ExplainerReadcheckIssueSchema),
  checkedAt: z.string(),
});
export type ExplainerReadcheckReport = z.infer<typeof ExplainerReadcheckReportSchema>;

export const ExplainerAudioConfigSchema = z.object({
  voiceoverPath: z.string().nullable().optional(),
  voiceName: z.string().optional(),
  bgmPath: z.string().nullable().optional(),
  bgmVolumeDb: z.number().min(-40).max(0).default(-18),
  duckBgm: z.boolean().default(true),
  normalizeLoudness: z.boolean().default(true),
  burnSubtitles: z.boolean().default(false),
  subtitlePreset: SubtitlePresetSchema.default('cinema_16_9'),
});
export type ExplainerAudioConfig = z.infer<typeof ExplainerAudioConfigSchema>;

export const ExplainerProjectMetricsSchema = z.object({
  durationSec: z.number().min(0),
  width: z.number().int().min(0),
  height: z.number().int().min(0),
  fps: z.number().min(0),
  hasAudio: z.boolean(),
  codec: z.string(),
  fileSizeBytes: z.number().int().min(0),
  integratedLufs: z.number().nullable().optional(),
  renderMethod: z
    .enum(['canvas_mjpeg_pipe', 'webm_transcode', 'ffmpeg_server_preview'])
    .optional(),
  renderedAt: z.string().optional(),
});
export type ExplainerProjectMetrics = z.infer<typeof ExplainerProjectMetricsSchema>;

export const ExplainerProjectSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  topic: z.string().default(''),
  stylePresetId: ExplainerStylePresetIdSchema.default('vox_editorial'),
  aspectRatio: ExplainerAspectRatioSchema.default('16:9'),
  fps: ExplainerFpsSchema.default(60),
  resolutionTier: ExplainerResolutionTierSchema.default('1080p'),
  scenes: z.array(ExplainerSceneSchema).default([]),
  voiceoverPath: z.string().nullable().optional(),
  voiceoverUrl: z.string().nullable().optional(),
  voiceName: z.string().optional(),
  bgmPath: z.string().nullable().optional(),
  bgmUrl: z.string().nullable().optional(),
  bgmVolumeDb: z.number().min(-40).max(0).default(-18),
  duckBgm: z.boolean().default(true),
  normalizeLoudness: z.boolean().default(true),
  burnSubtitles: z.boolean().default(false),
  subtitlePreset: SubtitlePresetSchema.default('cinema_16_9'),
  outputVideoPath: z.string().nullable().optional(),
  outputVideoUrl: z.string().nullable().optional(),
  burnedVideoPath: z.string().nullable().optional(),
  burnedVideoUrl: z.string().nullable().optional(),
  srtPath: z.string().nullable().optional(),
  srtUrl: z.string().nullable().optional(),
  assPath: z.string().nullable().optional(),
  assUrl: z.string().nullable().optional(),
  metrics: ExplainerProjectMetricsSchema.nullable().optional(),
  totalDurationSec: z.number().min(0).default(0),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ExplainerProject = z.infer<typeof ExplainerProjectSchema>;

// ============================================================================
// API Request & Response Schemas
// ============================================================================

export const CreateExplainerProjectRequestSchema = z.object({
  title: z.string().min(1).max(160).optional(),
  topic: z.string().max(500).default(''),
  stylePresetId: ExplainerStylePresetIdSchema.optional(),
  aspectRatio: ExplainerAspectRatioSchema.optional(),
  fps: ExplainerFpsSchema.default(60),
  resolutionTier: ExplainerResolutionTierSchema.default('1080p'),
  templateId: z.string().optional(),
  scenes: z.array(ExplainerSceneSchema).min(1).max(20).optional(),
  bgmVolumeDb: z.number().min(-40).max(0).default(-18),
  duckBgm: z.boolean().default(true),
  normalizeLoudness: z.boolean().default(true),
  burnSubtitles: z.boolean().default(false),
  subtitlePreset: SubtitlePresetSchema.optional(),
  voiceName: z.string().optional(),
});
export type CreateExplainerProjectRequest = z.infer<typeof CreateExplainerProjectRequestSchema>;

export const UpdateExplainerProjectRequestSchema = z.object({
  title: z.string().min(1).max(160).optional(),
  topic: z.string().max(500).optional(),
  stylePresetId: ExplainerStylePresetIdSchema.optional(),
  aspectRatio: ExplainerAspectRatioSchema.optional(),
  fps: ExplainerFpsSchema.optional(),
  resolutionTier: ExplainerResolutionTierSchema.optional(),
  scenes: z.array(ExplainerSceneSchema).min(1).max(20).optional(),
  voiceoverPath: z.string().nullable().optional(),
  voiceName: z.string().optional(),
  bgmPath: z.string().nullable().optional(),
  bgmVolumeDb: z.number().min(-40).max(0).optional(),
  duckBgm: z.boolean().optional(),
  normalizeLoudness: z.boolean().optional(),
  burnSubtitles: z.boolean().optional(),
  subtitlePreset: SubtitlePresetSchema.optional(),
});
export type UpdateExplainerProjectRequest = z.infer<typeof UpdateExplainerProjectRequestSchema>;

export const GenerateExplainerRequestSchema = z.object({
  topic: z.string().min(2).max(600),
  stylePresetId: ExplainerStylePresetIdSchema.default('vox_editorial'),
  aspectRatio: ExplainerAspectRatioSchema.default('16:9'),
  targetSceneCount: z.number().int().min(4).max(8).default(5),
  language: z.enum(['vi-VN', 'en-US']).default('vi-VN'),
  templateId: z.string().optional(),
  createProject: z.boolean().default(false),
  fps: ExplainerFpsSchema.default(60),
  resolutionTier: ExplainerResolutionTierSchema.default('1080p'),
});
export type GenerateExplainerRequest = z.infer<typeof GenerateExplainerRequestSchema>;

export const RenderStartRequestSchema = z.object({
  projectId: z.string().min(1),
  width: z.number().int().min(320).max(3840),
  height: z.number().int().min(320).max(3840),
  fps: ExplainerFpsSchema.default(60),
  totalFrames: z.number().int().min(1).max(3600),
  includeVoiceover: z.boolean().default(false),
  generateTts: z.boolean().default(false),
  voiceName: z.string().optional(),
  bgmPath: z.string().nullable().optional(),
  bgmVolumeDb: z.number().min(-40).max(0).optional(),
  duckBgm: z.boolean().optional(),
  normalizeLoudness: z.boolean().optional(),
  burnSubtitles: z.boolean().default(false),
  subtitlePreset: SubtitlePresetSchema.optional(),
});
export type RenderStartRequest = z.infer<typeof RenderStartRequestSchema>;

export const RenderPreviewRequestSchema = z.object({
  fps: ExplainerFpsSchema.optional(),
  resolutionTier: ExplainerResolutionTierSchema.optional(),
  burnSubtitles: z.boolean().optional(),
  subtitlePreset: SubtitlePresetSchema.optional(),
});
export type RenderPreviewRequest = z.infer<typeof RenderPreviewRequestSchema>;

export const AttachExplainerToShotRequestSchema = z.object({
  episodeId: z.string().min(1),
  shotId: z.string().min(1).optional(),
  autoCreateShot: z.boolean().default(true),
  approveImmediately: z.boolean().default(true),
  useBurnedVariant: z.boolean().default(false),
  shotTitle: z.string().max(120).optional(),
});
export type AttachExplainerToShotRequest = z.infer<typeof AttachExplainerToShotRequestSchema>;

// ============================================================================
// 6 Curated Channel Style Presets
// ============================================================================

export interface ExplainerStylePalette {
  bg: string;
  surface: string;
  ink: string;
  muted: string;
  accent: string;
  accent2: string;
  gridColor: string;
}

export interface ExplainerStylePreset {
  id: ExplainerStylePresetId;
  name: string;
  vietnameseName: string;
  youtubeBenchmarks: string[];
  descriptionVi: string;
  defaultAspectRatio: ExplainerAspectRatio;
  bgStyle:
    | 'halftone_paper'
    | 'starfield_cosmos'
    | 'blueprint_grid'
    | 'cartesian_slate'
    | 'noir_spotlight'
    | 'kinetic_studio';
  recommendedTemplates: ExplainerSceneTemplateId[];
  palette: ExplainerStylePalette;
  typography: {
    displayFont: string;
    bodyFont: string;
    monoFont: string;
  };
}

export const EXPLAINER_STYLE_PRESETS: readonly ExplainerStylePreset[] = [
  {
    id: 'vox_editorial',
    name: 'Vox / Johnny Harris Editorial',
    vietnameseName: 'Báo chí dữ liệu (Vox / Johnny Harris)',
    youtubeBenchmarks: ['Vox', 'Johnny Harris'],
    descriptionVi:
      'Nền giấy báo ấm #F6F1E7, lưới chấm halftone, thanh nhấn đỏ thẫm và vàng mù tạt sắc nét cho bản đồ, biểu đồ kinh tế và giải thích xã hội.',
    defaultAspectRatio: '16:9',
    bgStyle: 'halftone_paper',
    recommendedTemplates: [
      'hook_kinetic',
      'vox_map_pins',
      'bar_chart_race',
      'split_compare_vs',
      'dossier_timeline',
      'cta_takeaway_card',
    ],
    palette: {
      bg: '#F6F1E7',
      surface: '#EFE7D8',
      ink: '#1A1A1A',
      muted: '#5C5449',
      accent: '#D62828',
      accent2: '#D99B26',
      gridColor: 'rgba(26, 26, 26, 0.10)',
    },
    typography: {
      displayFont: '"Segoe UI", "Inter", system-ui, sans-serif',
      bodyFont: '"Segoe UI", "Inter", system-ui, sans-serif',
      monoFont: '"Cascadia Mono", "Consolas", monospace',
    },
  },
  {
    id: 'kurzgesagt_cosmos',
    name: 'Kurzgesagt Cosmos Vector',
    vietnameseName: 'Vũ trụ Vector (Kurzgesagt)',
    youtubeBenchmarks: ['Kurzgesagt'],
    descriptionVi:
      'Nền thiên hà xanh chàm sâu #0B1026, hình khối phẳng phát sáng lục lam, hổ phách và quỹ đạo nhiều tầng cho khoa học, sinh học và không gian.',
    defaultAspectRatio: '16:9',
    bgStyle: 'starfield_cosmos',
    recommendedTemplates: [
      'hook_kinetic',
      'kurzgesagt_orbit',
      'bar_chart_race',
      'split_compare_vs',
      'bento_keynote_grid',
      'cta_takeaway_card',
    ],
    palette: {
      bg: '#0B1026',
      surface: '#141C3D',
      ink: '#F8FAFC',
      muted: '#94A3C8',
      accent: '#22D3EE',
      accent2: '#F59E0B',
      gridColor: 'rgba(34, 211, 238, 0.12)',
    },
    typography: {
      displayFont: '"Segoe UI", "Inter", system-ui, sans-serif',
      bodyFont: '"Segoe UI", "Inter", system-ui, sans-serif',
      monoFont: '"Cascadia Mono", "Consolas", monospace',
    },
  },
  {
    id: 'bytebytego_tech',
    name: 'ByteByteGo / Fireship Blueprint',
    vietnameseName: 'Kiến trúc Công nghệ (ByteByteGo / Fireship)',
    youtubeBenchmarks: ['ByteByteGo', 'Fireship'],
    descriptionVi:
      'Nền bản vẽ tối #0D1117, sơ đồ khối node-edge, xung gói tin phát sáng và khung code diff sạch sẽ cho hệ thống phân tán, AI và lập trình.',
    defaultAspectRatio: '16:9',
    bgStyle: 'blueprint_grid',
    recommendedTemplates: [
      'hook_kinetic',
      'system_arch_flow',
      'code_terminal_diff',
      'bento_keynote_grid',
      'split_compare_vs',
      'cta_takeaway_card',
    ],
    palette: {
      bg: '#0D1117',
      surface: '#161B22',
      ink: '#F0F6FC',
      muted: '#8B949E',
      accent: '#38BDF8',
      accent2: '#34D399',
      gridColor: 'rgba(56, 189, 248, 0.12)',
    },
    typography: {
      displayFont: '"Segoe UI", "Inter", system-ui, sans-serif',
      bodyFont: '"Segoe UI", "Inter", system-ui, sans-serif',
      monoFont: '"Cascadia Code", "Consolas", monospace',
    },
  },
  {
    id: 'threeblue1brown_math',
    name: '3Blue1Brown / Reducible Math',
    vietnameseName: 'Toán học & Thuật toán (3Blue1Brown / Reducible)',
    youtubeBenchmarks: ['3Blue1Brown', 'Reducible'],
    descriptionVi:
      'Nền bảng đá tối #0B1320, hệ trục tọa độ chuẩn xác, đường cong hàm số phát sáng xanh ngọc - vàng kim và thanh trực quan thuật toán từng bước.',
    defaultAspectRatio: '16:9',
    bgStyle: 'cartesian_slate',
    recommendedTemplates: [
      'hook_kinetic',
      'math_curve_graph',
      'algo_sort_bars',
      'system_arch_flow',
      'split_compare_vs',
      'cta_takeaway_card',
    ],
    palette: {
      bg: '#0B1320',
      surface: '#132033',
      ink: '#F1F5F9',
      muted: '#94A3B8',
      accent: '#58C4DD',
      accent2: '#FCD34D',
      gridColor: 'rgba(88, 196, 221, 0.14)',
    },
    typography: {
      displayFont: '"Segoe UI", "Cambria", system-ui, sans-serif',
      bodyFont: '"Segoe UI", "Inter", system-ui, sans-serif',
      monoFont: '"Cascadia Mono", "Consolas", monospace',
    },
  },
  {
    id: 'fern_dossier',
    name: 'Fern / LEMMiNO / MagnatesMedia Noir',
    vietnameseName: 'Hồ sơ Điều tra Noir (Fern / LEMMiNO)',
    youtubeBenchmarks: ['Fern', 'LEMMiNO', 'MagnatesMedia'],
    descriptionVi:
      'Nền đen điện ảnh #0A0B0F, lưới sàn phối cảnh 3D cùng nón ánh sáng spotlight, thẻ hồ sơ và dòng thời gian phá án lôi cuốn.',
    defaultAspectRatio: '16:9',
    bgStyle: 'noir_spotlight',
    recommendedTemplates: [
      'hook_kinetic',
      'dossier_timeline',
      'vox_map_pins',
      'bar_chart_race',
      'split_compare_vs',
      'cta_takeaway_card',
    ],
    palette: {
      bg: '#0A0B0F',
      surface: '#141720',
      ink: '#F3F4F6',
      muted: '#9CA3AF',
      accent: '#E11D48',
      accent2: '#D97706',
      gridColor: 'rgba(225, 29, 72, 0.14)',
    },
    typography: {
      displayFont: '"Segoe UI", "Inter", system-ui, sans-serif',
      bodyFont: '"Segoe UI", "Inter", system-ui, sans-serif',
      monoFont: '"Cascadia Mono", "Consolas", monospace',
    },
  },
  {
    id: 'shorts_kinetic',
    name: 'Ali Abdaal / Apple Keynote / UGC 9:16',
    vietnameseName: 'Keynote & Shorts Tương phản (Ali Abdaal / UGC)',
    youtubeBenchmarks: ['Ali Abdaal', 'Apple Keynote', 'UGC 9:16'],
    descriptionVi:
      'Tương phản cao Cam Tín Hiệu #FF5A1F trên nền kem sáng & mực #0F172A, chữ chuyển động dứt khoát, lưới Bento KPI và so sánh đối lập cực bắt mắt trên 9:16.',
    defaultAspectRatio: '9:16',
    bgStyle: 'kinetic_studio',
    recommendedTemplates: [
      'hook_kinetic',
      'bento_keynote_grid',
      'split_compare_vs',
      'bar_chart_race',
      'dossier_timeline',
      'cta_takeaway_card',
    ],
    palette: {
      bg: '#FFFBF7',
      surface: '#F4EDE4',
      ink: '#0F172A',
      muted: '#475569',
      accent: '#FF5A1F',
      accent2: '#0EA5E9',
      gridColor: 'rgba(15, 23, 42, 0.08)',
    },
    typography: {
      displayFont: '"Segoe UI", "Inter", system-ui, sans-serif',
      bodyFont: '"Segoe UI", "Inter", system-ui, sans-serif',
      monoFont: '"Cascadia Mono", "Consolas", monospace',
    },
  },
] as const;

export const EXPLAINER_STYLE_PRESET_MAP: Record<ExplainerStylePresetId, ExplainerStylePreset> = {
  vox_editorial: EXPLAINER_STYLE_PRESETS[0]!,
  kurzgesagt_cosmos: EXPLAINER_STYLE_PRESETS[1]!,
  bytebytego_tech: EXPLAINER_STYLE_PRESETS[2]!,
  threeblue1brown_math: EXPLAINER_STYLE_PRESETS[3]!,
  fern_dossier: EXPLAINER_STYLE_PRESETS[4]!,
  shorts_kinetic: EXPLAINER_STYLE_PRESETS[5]!,
};

export function getExplainerStylePreset(
  id: ExplainerStylePresetId | string | undefined,
): ExplainerStylePreset {
  if (id && id in EXPLAINER_STYLE_PRESET_MAP) {
    return EXPLAINER_STYLE_PRESET_MAP[id as ExplainerStylePresetId];
  }
  return EXPLAINER_STYLE_PRESET_MAP.vox_editorial;
}

// ============================================================================
// 12 Deterministic Visual Scene Renderer Descriptors
// ============================================================================

export interface ExplainerSceneRendererDescriptor {
  id: ExplainerSceneTemplateId;
  labelVi: string;
  labelEn: string;
  summaryVi: string;
  primaryDataKey: keyof ExplainerSceneData | 'bullets';
  defaultDurationSec: number;
}

export const EXPLAINER_SCENE_RENDERERS: readonly ExplainerSceneRendererDescriptor[] = [
  {
    id: 'hook_kinetic',
    labelVi: 'Mở đầu Kinetic Hook',
    labelEn: 'Kinetic Stomp Hook',
    summaryVi: 'Tiêu đề lớn xuất hiện theo nhịp lò xo kèm con số gây tò mò trong 3 giây đầu.',
    primaryDataKey: 'bullets',
    defaultDurationSec: 3.5,
  },
  {
    id: 'vox_map_pins',
    labelVi: 'Bản đồ & Ghim Tọa độ',
    labelEn: 'Editorial Map & Pins',
    summaryVi: 'Bản đồ lưới kinh tuyến kèm các ghim vị trí, tuyến nối phát sáng và thẻ chú thích.',
    primaryDataKey: 'mapPins',
    defaultDurationSec: 4.5,
  },
  {
    id: 'kurzgesagt_orbit',
    labelVi: 'Quỹ đạo & Cấu trúc Tầng',
    labelEn: 'Cosmos Orbital Diagram',
    summaryVi: 'Tâm hạt nhân ở giữa cùng các vệ tinh xoay đều mượt mà 60fps minh họa hệ thống hoặc nguyên tử.',
    primaryDataKey: 'orbitItems',
    defaultDurationSec: 4.5,
  },
  {
    id: 'system_arch_flow',
    labelVi: 'Sơ đồ Kiến trúc Hệ thống',
    labelEn: 'System Architecture Flow',
    summaryVi: 'Các khối dịch vụ nối bằng đường ống dữ liệu và xung gói tin di chuyển thời gian thực.',
    primaryDataKey: 'nodes',
    defaultDurationSec: 5,
  },
  {
    id: 'code_terminal_diff',
    labelVi: 'Cửa sổ Code & Diff',
    labelEn: 'Code Terminal Diff',
    summaryVi: 'Khung biên tập mã nguồn rõ nét từng dòng thêm/xóa (+ / -) giúp giải thích kỹ thuật không mờ chữ.',
    primaryDataKey: 'codeLines',
    defaultDurationSec: 4.5,
  },
  {
    id: 'math_curve_graph',
    labelVi: 'Đồ thị Hàm số & Đường cong',
    labelEn: 'Parametric Curve Graph',
    summaryVi: 'Hệ trục Descartes với đường cong vẽ mượt theo thời gian, công thức và điểm uốn nổi bật.',
    primaryDataKey: 'curveType',
    defaultDurationSec: 4.5,
  },
  {
    id: 'algo_sort_bars',
    labelVi: 'Thuật toán Thanh Sắp xếp',
    labelEn: 'Algorithm Step Bars',
    summaryVi: 'Hoạt ảnh so sánh và hoán đổi mảng thanh cột theo bước thuật toán chuẩn xác.',
    primaryDataKey: 'algoValues',
    defaultDurationSec: 4.5,
  },
  {
    id: 'bar_chart_race',
    labelVi: 'Biểu đồ Cột Đua Số liệu',
    labelEn: 'Animated Bar Chart Race',
    summaryVi: 'Các thanh dữ liệu tăng trưởng mượt mà kèm số liệu đếm động và thanh nổi bật top 1.',
    primaryDataKey: 'bars',
    defaultDurationSec: 4.5,
  },
  {
    id: 'dossier_timeline',
    labelVi: 'Dòng thời gian Hồ sơ',
    labelEn: 'Investigative Dossier Timeline',
    summaryVi: 'Trục mốc thời gian phát sáng từng sự kiện nối tiếp kèm thẻ bằng chứng sắc nét.',
    primaryDataKey: 'timelineSteps',
    defaultDurationSec: 5,
  },
  {
    id: 'bento_keynote_grid',
    labelVi: 'Lưới Bento Keynote KPI',
    labelEn: 'Keynote Bento KPI Grid',
    summaryVi: 'Bố cục ô thẻ kiểu Apple Keynote trình bày 3–4 chỉ số lớn và điểm nhấn đột phá.',
    primaryDataKey: 'kpiCards',
    defaultDurationSec: 4.5,
  },
  {
    id: 'split_compare_vs',
    labelVi: 'So sánh Đối lập A vs B',
    labelEn: 'Split Comparison VS',
    summaryVi: 'Chia đôi màn hình đặt 2 phương án cạnh nhau, gạch đầu dòng rõ ràng và nhãn thắng cuộc.',
    primaryDataKey: 'compareLeft',
    defaultDurationSec: 4.5,
  },
  {
    id: 'cta_takeaway_card',
    labelVi: 'Kết luận & Kêu gọi (CTA)',
    labelEn: 'Key Takeaway & CTA Card',
    summaryVi: 'Thẻ tóm tắt 3 ý cốt lõi dễ nhớ và nút kết thúc chuyên nghiệp cho cuối video.',
    primaryDataKey: 'bullets',
    defaultDurationSec: 3.5,
  },
] as const;

// ============================================================================
// 24 Searchable Starter Blueprints across All 8 Categories (Zero Affiliate Text)
// ============================================================================

export interface ExplainerStarterTemplate {
  id: string;
  category: ExplainerCatalogCategory;
  titleVi: string;
  titleEn: string;
  youtubeBenchmark: string;
  stylePresetId: ExplainerStylePresetId;
  defaultAspectRatio: ExplainerAspectRatio;
  sceneTemplates: ExplainerSceneTemplateId[];
  tags: string[];
  starterTopic: string;
  starterScenes: ExplainerScene[];
}

function makeScene(
  partial: Omit<ExplainerScene, 'subtitle' | 'eyebrow' | 'bullets' | 'narrationVi' | 'durationSec' | 'transition' | 'seed' | 'data'> &
    Partial<Pick<ExplainerScene, 'subtitle' | 'eyebrow' | 'bullets' | 'narrationVi' | 'durationSec' | 'transition' | 'seed' | 'data'>>,
): ExplainerScene {
  return {
    subtitle: '',
    eyebrow: '',
    bullets: [],
    narrationVi: '',
    durationSec: 4,
    transition: 'fade',
    seed: 1001 + partial.index * 97,
    data: {},
    ...partial,
  };
}

export const EXPLAINER_TEMPLATE_CATALOG: readonly ExplainerStarterTemplate[] = [
  // ======================== 1. PRODUCT (3) ========================
  {
    id: 'apple-keynote-bento-launch',
    category: 'Product',
    titleVi: 'Ra mắt Sản phẩm Kiểu Apple Keynote Bento',
    titleEn: 'Keynote Bento Product Launch',
    youtubeBenchmark: 'Apple Keynote',
    stylePresetId: 'shorts_kinetic',
    defaultAspectRatio: '16:9',
    sceneTemplates: ['hook_kinetic', 'bento_keynote_grid', 'split_compare_vs', 'cta_takeaway_card'],
    tags: ['product', 'keynote', 'bento', 'launch', 'kpi'],
    starterTopic: 'Ra mắt quy trình dựng video 60fps không tốn credit AI',
    starterScenes: [
      makeScene({
        id: 'sc_bento_1',
        index: 0,
        templateId: 'hook_kinetic',
        eyebrow: 'RA MẮT PHIÊN BẢN MỚI',
        title: 'Dựng Video 60fps Sắc Nét Với Chi Phí 0đ',
        subtitle: 'Chữ tiếng Việt chuẩn xác, không méo hình, xuất thẳng MP4 H.264.',
        metricLabel: 'CHI PHÍ RENDER',
        metricValue: '$0 / PHÚT',
        narrationVi: 'Làm thế nào để dựng video giải thích 60 khung hình mỗi giây mà hoàn toàn không tốn phí API?',
        durationSec: 3.5,
        transition: 'zoom_push',
      }),
      makeScene({
        id: 'sc_bento_2',
        index: 1,
        templateId: 'bento_keynote_grid',
        eyebrow: '4 ĐỘT PHÁ CỐT LÕI',
        title: 'Hiệu Năng Thực Tế Trên Máy Cá Nhân',
        narrationVi: 'Bốn con số ấn tượng nhất: 60fps mượt mà, chữ Việt không lỗi dấu, chỉnh sửa trong 1 giây và xuất bản trực tiếp.',
        durationSec: 4.5,
        transition: 'slide_left',
        data: {
          kpiCards: [
            { label: 'Tốc độ khung hình', value: '60 FPS', delta: 'CFR Chuẩn', accent: true },
            { label: 'Độ nét chữ Việt', value: '100%', detail: 'HarfBuzz Canvas' },
            { label: 'Thời gian sửa số liệu', value: '< 2 giây', delta: 'Không chờ AI' },
            { label: 'Chi phí mỗi cảnh', value: '0 VNĐ', detail: 'FFmpeg cục bộ' },
          ],
        },
      }),
      makeScene({
        id: 'sc_bento_3',
        index: 2,
        templateId: 'split_compare_vs',
        eyebrow: 'SO SÁNH TRỰC DIỆN',
        title: 'Mô Hình AI Thuần vs Code Explainer',
        narrationVi: 'Khi cần biểu đồ và chữ rõ ràng, đồ họa dựng bằng mã nguồn vượt trội hoàn toàn so với video sinh ngẫu nhiên.',
        durationSec: 4.5,
        transition: 'wipe',
        data: {
          compareLeft: {
            heading: 'Video AI Thuần',
            badge: 'Dễ lỗi chữ',
            score: '6.2/10',
            points: ['Chữ tiếng Việt hay bị biến dạng', 'Tốn credit mỗi lần sửa nhỏ', 'Khó khóa đúng số liệu biểu đồ'],
          },
          compareRight: {
            heading: 'Code Explainer 60fps',
            badge: 'Chuẩn xác 100%',
            score: '9.8/10',
            points: ['Từng pixel chữ và số rõ như in', 'Sửa số liệu cập nhật tức thì', 'Ghép mượt cùng cảnh phim Veo'],
          },
        },
      }),
      makeScene({
        id: 'sc_bento_4',
        index: 3,
        templateId: 'cta_takeaway_card',
        eyebrow: 'BẮT ĐẦU NGAY',
        title: 'Kết Hợp AI Cinema & Code Motion Graphics',
        bullets: ['Chọn 1 trong 6 phong cách kênh lớn', 'Xuất 60fps MP4 gắn thẳng vào Shot tập phim', 'Giữ nguyên chất lượng âm thanh -14 LUFS'],
        narrationVi: 'Hãy chọn ngay một mẫu khởi tạo và ghép cảnh giải thích 60fps vào tập phim tiếp theo của bạn.',
        durationSec: 3.5,
        transition: 'fade',
      }),
    ],
  },
  {
    id: 'saas-pricing-before-after',
    category: 'Product',
    titleVi: 'So sánh SaaS Trước & Sau Khi Tối Ưu',
    titleEn: 'SaaS Before vs After Workflow',
    youtubeBenchmark: 'Linear / Apple',
    stylePresetId: 'shorts_kinetic',
    defaultAspectRatio: '16:9',
    sceneTemplates: ['hook_kinetic', 'split_compare_vs', 'bar_chart_race', 'cta_takeaway_card'],
    tags: ['saas', 'product', 'comparison', 'roi'],
    starterTopic: 'Tự động hóa quy trình sản xuất nội dung giúp giảm 75% thời gian',
    starterScenes: [
      makeScene({
        id: 'sc_saas_1',
        index: 0,
        templateId: 'hook_kinetic',
        eyebrow: 'HIỆU SUẤT ĐỘI NGŨ',
        title: 'Từ 12 Giờ Dựng Phim Xuống Còn 25 Phút',
        metricLabel: 'TIẾT KIỆM',
        metricValue: '-78% THỜI GIAN',
        narrationVi: 'Điều gì xảy ra khi đội ngũ chuyển từ dựng thủ công sang quy trình tự động hóa bán phần?',
        durationSec: 3.5,
      }),
      makeScene({
        id: 'sc_saas_2',
        index: 1,
        templateId: 'split_compare_vs',
        eyebrow: 'TRƯỚC VÀ SAU',
        title: 'Thủ Công Rời Rạc vs Xưởng Đồng Bộ',
        narrationVi: 'Thay vì chuyển qua lại giữa năm phần mềm khác nhau, mọi kịch bản, biểu đồ và phụ đề hội tụ một chỗ.',
        durationSec: 4.5,
        data: {
          compareLeft: {
            heading: 'Quy Trình Cũ',
            badge: '12 giờ / video',
            points: ['Cắt ghép rời rạc trên 4 công cụ', 'Gõ lại phụ đề thủ công dễ lệch nhịp', 'Khó nhân bản định dạng 9:16'],
          },
          compareRight: {
            heading: 'FlowForge Hybrid',
            badge: '25 phút / video',
            points: ['Sinh kịch bản & cảnh động tự động', 'Xuất phụ đề ASS tiếng Việt chuẩn dấu', 'Đổi 16:9 sang 9:16 chỉ 1 nút bấm'],
          },
        },
      }),
      makeScene({
        id: 'sc_saas_3',
        index: 2,
        templateId: 'bar_chart_race',
        eyebrow: 'SẢN LƯỢNG HÀNG TUẦN',
        title: 'Số Video Hoàn Chỉnh Mỗi Tuần',
        narrationVi: 'Sản lượng xuất bản tăng gấp bốn lần chỉ sau ba tuần áp dụng mẫu dựng chuẩn hóa.',
        durationSec: 4.5,
        data: {
          bars: [
            { label: 'Thủ công cũ', value: 2, unit: 'video' },
            { label: 'Template tĩnh', value: 5, unit: 'video' },
            { label: 'FlowForge Hybrid', value: 12, unit: 'video', highlight: true },
          ],
        },
      }),
      makeScene({
        id: 'sc_saas_4',
        index: 3,
        templateId: 'cta_takeaway_card',
        eyebrow: 'KẾT LUẬN',
        title: 'Chuẩn Hóa Một Lần — Nhân Bản Vô Hạn',
        bullets: ['Giữ bộ nhận diện kênh đồng nhất', 'Tập trung sáng tạo thay vì căn keyframe', 'Kiểm tra đè chữ tự động trước khi xuất'],
        narrationVi: 'Chuẩn hóa quy trình ngay hôm nay để dành toàn bộ năng lượng cho ý tưởng hay nhất.',
        durationSec: 3.5,
      }),
    ],
  },
  {
    id: 'hardware-anatomy-orbit',
    category: 'Product',
    titleVi: 'Giải Phẫu Cấu Tạo Sản Phẩm 360°',
    titleEn: 'Product Anatomy Orbital Breakdown',
    youtubeBenchmark: 'Kurzgesagt / Tech Breakdown',
    stylePresetId: 'kurzgesagt_cosmos',
    defaultAspectRatio: '16:9',
    sceneTemplates: ['hook_kinetic', 'kurzgesagt_orbit', 'bento_keynote_grid', 'cta_takeaway_card'],
    tags: ['hardware', 'product', 'anatomy', 'orbit'],
    starterTopic: 'Bên trong một chiếc chip AI di động thế hệ mới có gì?',
    starterScenes: [
      makeScene({
        id: 'sc_hw_1',
        index: 0,
        templateId: 'hook_kinetic',
        eyebrow: 'GIẢI PHẪU PHẦN CỨNG',
        title: '30 Tỷ Bóng Bán Dẫn Trên Đầu Ngón Tay',
        metricLabel: 'TIẾN TRÌNH',
        metricValue: '2 NM',
        narrationVi: 'Làm sao một con chip nhỏ hơn móng tay lại xử lý được mô hình ngôn ngữ lớn ngay tại chỗ?',
        durationSec: 3.5,
      }),
      makeScene({
        id: 'sc_hw_2',
        index: 1,
        templateId: 'kurzgesagt_orbit',
        eyebrow: 'KIẾN TRÚC LÕI HỢP NHẤT',
        title: '4 Phân Khu Quanh Bộ Nhớ Hợp Nhất',
        narrationVi: 'Tâm điểm là bộ nhớ băng thông siêu rộng, bao quanh bởi lõi NPU, GPU đồ họa, CPU hiệu năng và bộ giải mã media.',
        durationSec: 4.5,
        data: {
          orbitCenterLabel: 'Unified RAM',
          orbitItems: [
            { label: 'NPU 60 TOPS', sublabel: 'Suy luận AI', radiusPct: 45 },
            { label: 'GPU Ray-Core', sublabel: 'Đồ họa 60fps', radiusPct: 68 },
            { label: 'Media Engine', sublabel: 'Encode H.264', radiusPct: 86 },
          ],
        },
      }),
      makeScene({
        id: 'sc_hw_3',
        index: 2,
        templateId: 'bento_keynote_grid',
        eyebrow: 'THÔNG SỐ ĐO THỰC TẾ',
        title: 'Hiệu Suất Trên Mỗi Watt Điện',
        narrationVi: 'Nhờ rút ngắn khoảng cách truyền dữ liệu, điện năng tiêu thụ giảm gần một nửa so với thế hệ trước.',
        durationSec: 4,
        data: {
          kpiCards: [
            { label: 'Băng thông bộ nhớ', value: '546 GB/s', accent: true },
            { label: 'Tốc độ Token/s', value: '85 tok/s', delta: '+2.4x' },
            { label: 'Công suất đỉnh', value: '18 W', delta: '-42%' },
          ],
        },
      }),
      makeScene({
        id: 'sc_hw_4',
        index: 3,
        templateId: 'cta_takeaway_card',
        eyebrow: 'ĐIỂM MẤU CHỐT',
        title: 'Kỷ Nguyên AI Chạy Ngay Trên Thiết Bị',
        bullets: ['Không phụ thuộc độ trễ đám mây', 'Bảo mật dữ liệu cục bộ 100%', 'Tiết kiệm pin gấp đôi khi xuất video'],
        narrationVi: 'Kiến trúc bộ nhớ hợp nhất chính là chìa khóa đưa AI tốc độ cao vào mọi thiết bị cá nhân.',
        durationSec: 3.5,
      }),
    ],
  },

  // ======================== 2. SHORTS (3) ========================
  {
    id: 'kinetic-hook-3-secrets',
    category: 'Shorts',
    titleVi: 'Shorts 9:16: 3 Sự Thật Đảo Ngược Tư Duy',
    titleEn: 'Shorts 9:16 Kinetic 3-Point Hook',
    youtubeBenchmark: 'Ali Abdaal Shorts',
    stylePresetId: 'shorts_kinetic',
    defaultAspectRatio: '9:16',
    sceneTemplates: ['hook_kinetic', 'bento_keynote_grid', 'dossier_timeline', 'cta_takeaway_card'],
    tags: ['shorts', '9:16', 'tiktok', 'reels', 'viral'],
    starterTopic: '3 lý do khiến 90% video ngắn bị lướt qua trong 2 giây đầu',
    starterScenes: [
      makeScene({
        id: 'sc_sh1_1',
        index: 0,
        templateId: 'hook_kinetic',
        eyebrow: 'BÍ MẬT GIỮ CHÂN 3 GIÂY',
        title: '90% Video Bị Lướt Qua Vì 1 Lỗi Này',
        metricLabel: 'TỶ LỆ RỜI BỎ',
        metricValue: '68% @ 2s',
        narrationVi: 'Chín mươi phần trăm video ngắn mất người xem ngay ở giây thứ hai chỉ vì mở đầu quá chậm.',
        durationSec: 3,
        transition: 'zoom_push',
      }),
      makeScene({
        id: 'sc_sh1_2',
        index: 1,
        templateId: 'dossier_timeline',
        eyebrow: 'NHỊP GIỮ CHÂN CHUẨN',
        title: 'Cấu Trúc 3 Nhịp Trong 15 Giây Đầu',
        narrationVi: 'Giây không đưa ngay xung đột hình ảnh, giây ba tung số liệu chứng minh, giây tám mở vòng lặp tò mò.',
        durationSec: 4.5,
        data: {
          timelineSteps: [
            { yearOrTag: '0.0s', heading: 'Đánh trực diện', detail: 'Một câu hỏi hoặc con số gây sốc ngay khung đầu', highlight: true },
            { yearOrTag: '3.0s', heading: 'Bằng chứng trực quan', detail: 'Đưa biểu đồ hoặc đối chiếu thật thay lời suông' },
            { yearOrTag: '8.0s', heading: 'Mở vòng lặp', detail: 'Hứa hẹn đáp án bất ngờ ở cuối video' },
          ],
        },
      }),
      makeScene({
        id: 'sc_sh1_3',
        index: 2,
        templateId: 'bento_keynote_grid',
        eyebrow: 'KẾT QUẢ KIỂM CHỨNG',
        title: 'Chỉ Số Sau Khi Đổi 3 Giây Đầu',
        narrationVi: 'Chỉ cần cắt bỏ câu chào dài dòng, tỷ lệ xem qua 3 giây tăng vọt lên trên 78 phần trăm.',
        durationSec: 4,
        data: {
          kpiCards: [
            { label: 'Hook Rate 3s', value: '79%', delta: '+31%', accent: true },
            { label: 'Xem hết video', value: '54%', delta: '+2.1x' },
            { label: 'Số từ mở đầu', value: '≤ 11 từ', detail: 'Đọc gọn 2.5s' },
          ],
        },
      }),
      makeScene({
        id: 'sc_sh1_4',
        index: 3,
        templateId: 'cta_takeaway_card',
        eyebrow: 'ÁP DỤNG NGAY',
        title: 'Cắt Câu Chào — Vào Thẳng Giá Trị',
        bullets: ['Mở khung bằng số liệu lớn', 'Chuyển cảnh dứt khoát mỗi 3–4 giây', 'Lưu mẫu này cho video tới'],
        narrationVi: 'Thử cắt 2 giây đầu của video tiếp theo và xem biểu đồ giữ chân bật tăng nhé.',
        durationSec: 3,
      }),
    ],
  },
  {
    id: 'shorts-kpi-race-viral',
    category: 'Shorts',
    titleVi: 'Shorts 9:16: Cuộc Đua Số Liệu Bùng Nổ',
    titleEn: 'Shorts Vertical Bar Chart Race',
    youtubeBenchmark: 'Data Shorts / Visual Capitalist',
    stylePresetId: 'shorts_kinetic',
    defaultAspectRatio: '9:16',
    sceneTemplates: ['hook_kinetic', 'bar_chart_race', 'cta_takeaway_card'],
    tags: ['shorts', '9:16', 'chart', 'ranking', 'data'],
    starterTopic: 'Top 5 ngôn ngữ lập trình tăng trưởng nhanh nhất kỷ nguyên AI',
    starterScenes: [
      makeScene({
        id: 'sc_sh2_1',
        index: 0,
        templateId: 'hook_kinetic',
        eyebrow: 'BẢNG XẾP HẠNG 2026',
        title: 'Ngôn Ngữ Nào Đang Thống Trị Kỷ Nguyên AI?',
        metricLabel: 'TĂNG TRƯỞNG',
        metricValue: '+148%',
        narrationVi: 'Ngôn ngữ lập trình nào đang dẫn đầu tốc độ tăng trưởng trong năm nay?',
        durationSec: 3,
      }),
      makeScene({
        id: 'sc_sh2_2',
        index: 1,
        templateId: 'bar_chart_race',
        eyebrow: 'CHỈ SỐ DỰ ÁN MỚI',
        title: 'Tỷ Trọng Repo AI & Ứng Dụng Thực Tế',
        narrationVi: 'TypeScript và Python giữ hai ngôi đầu nhờ hệ sinh thái AI Agent và Web Full-stack, theo sát là Rust và Go.',
        durationSec: 5,
        data: {
          bars: [
            { label: 'TypeScript', value: 94, unit: 'đ', highlight: true },
            { label: 'Python', value: 91, unit: 'đ' },
            { label: 'Rust', value: 74, unit: 'đ' },
            { label: 'Go', value: 66, unit: 'đ' },
            { label: 'C++', value: 58, unit: 'đ' },
          ],
        },
      }),
      makeScene({
        id: 'sc_sh2_3',
        index: 2,
        templateId: 'cta_takeaway_card',
        eyebrow: 'GÓC NHÌN NGHỀ NGHIỆP',
        title: 'Combo Mạnh Nhất: TypeScript + Python',
        bullets: ['TypeScript cho giao diện & điều phối tốc độ cao', 'Python cho huấn luyện & xử lý dữ liệu', 'Rust khi cần tối ưu sát phần cứng'],
        narrationVi: 'Bạn đang chọn ngôn ngữ chính nào cho năm nay? Hãy để lại bình luận nhé.',
        durationSec: 3.5,
      }),
    ],
  },
  {
    id: 'shorts-vs-myth-buster',
    category: 'Shorts',
    titleVi: 'Shorts 9:16: Phá Vỡ Lầm Tưởng A vs B',
    titleEn: 'Shorts Myth vs Fact Split',
    youtubeBenchmark: 'Vox Shorts',
    stylePresetId: 'vox_editorial',
    defaultAspectRatio: '9:16',
    sceneTemplates: ['hook_kinetic', 'split_compare_vs', 'cta_takeaway_card'],
    tags: ['shorts', 'myth', 'fact', 'vs', 'editorial'],
    starterTopic: 'Lầm tưởng vs Sự thật về giấc ngủ 8 tiếng mỗi đêm',
    starterScenes: [
      makeScene({
        id: 'sc_sh3_1',
        index: 0,
        templateId: 'hook_kinetic',
        eyebrow: 'PHÁ VỠ LẦM TƯỞNG',
        title: 'Ngủ Đủ 8 Tiếng Vẫn Mệt — Tại Sao?',
        metricLabel: 'CHU KỲ NGỦ',
        metricValue: '90 PHÚT',
        narrationVi: 'Nhiều người ngủ đủ tám tiếng nhưng sáng dậy vẫn kiệt sức. Nguyên nhân nằm ở chu kỳ giấc ngủ.',
        durationSec: 3,
      }),
      makeScene({
        id: 'sc_sh3_2',
        index: 1,
        templateId: 'split_compare_vs',
        eyebrow: 'ĐỐI CHIẾU KHOA HỌC',
        title: 'Thói Quen Sai Lầm vs Đồng Hồ Sinh Học',
        narrationVi: 'Thức dậy giữa giấc ngủ sâu gây choáng váng, trong khi dậy đúng cuối chu kỳ chín mươi phút giúp tỉnh táo ngay.',
        durationSec: 4.5,
        data: {
          compareLeft: {
            heading: 'Lầm Tưởng Phổ Biến',
            badge: 'Dễ mệt mỏi',
            points: ['Bấm báo thức ngủ nướng thêm 10 phút', 'Chỉ đếm tổng giờ, bỏ qua giờ đi ngủ cố định', 'Dùng màn hình sáng sát giờ ngủ'],
          },
          compareRight: {
            heading: 'Sự Thật Khoa Học',
            badge: 'Tỉnh táo cả ngày',
            points: ['Khóa cố định giờ thức dậy mỗi sáng', 'Đón ánh sáng tự nhiên 10 phút đầu ngày', 'Kết thúc đúng bội số 90 phút (7.5h)'],
          },
        },
      }),
      makeScene({
        id: 'sc_sh3_3',
        index: 2,
        templateId: 'cta_takeaway_card',
        eyebrow: 'THỬ NGAY TUẦN NÀY',
        title: 'Đều Đặn Quan Trọng Hơn Ngủ Bù',
        bullets: ['Ngủ 7.5 tiếng đúng giờ thắng 9 tiếng thất thường', 'Ngừng caffeine trước khi ngủ 8 giờ', 'Giữ phòng mát khoảng 20–22°C'],
        narrationVi: 'Hãy giữ giờ thức dậy ổn định bảy ngày liên tiếp để thấy sự khác biệt rõ rệt.',
        durationSec: 3.5,
      }),
    ],
  },

  // ======================== 3. AI & TECH (3) ========================
  {
    id: 'llm-agent-architecture-flow',
    category: 'AI & Tech',
    titleVi: 'ByteByteGo: Kiến Trúc AI Agent & RAG',
    titleEn: 'ByteByteGo AI Agent Architecture',
    youtubeBenchmark: 'ByteByteGo',
    stylePresetId: 'bytebytego_tech',
    defaultAspectRatio: '16:9',
    sceneTemplates: ['hook_kinetic', 'system_arch_flow', 'code_terminal_diff', 'bento_keynote_grid'],
    tags: ['ai', 'agent', 'rag', 'architecture', 'bytebytego'],
    starterTopic: 'Cách một AI Agent tự lên kế hoạch, gọi công cụ và kiểm chứng kết quả',
    starterScenes: [
      makeScene({
        id: 'sc_ai1_1',
        index: 0,
        templateId: 'hook_kinetic',
        eyebrow: 'KIẾN TRÚC HỆ THỐNG AI',
        title: 'Bên Trong Vòng Lặp Của Một AI Agent Thực Chiến',
        metricLabel: 'ĐỘ TRỄ P95',
        metricValue: '420 MS',
        narrationVi: 'Khác với chatbot hỏi đáp thông thường, AI Agent vận hành theo vòng lặp lập kế hoạch, gọi công cụ và tự kiểm chứng.',
        durationSec: 3.5,
      }),
      makeScene({
        id: 'sc_ai1_2',
        index: 1,
        templateId: 'system_arch_flow',
        eyebrow: 'LUỒNG DỮ LIỆU THỜI GIAN THỰC',
        title: 'Từ Yêu Cầu Người Dùng Đến Thực Thi Công Cụ',
        narrationVi: 'Yêu cầu đi qua bộ định tuyến ngữ cảnh, truy vấn bộ nhớ vector, gọi mô hình suy luận rồi thực thi công cụ trong hộp cát an toàn.',
        durationSec: 5,
        data: {
          nodes: [
            { id: 'user', label: 'Client UI', sublabel: 'Prompt + Context', x: 14, y: 50, tier: 'client' },
            { id: 'router', label: 'Orchestrator', sublabel: 'Plan & Guard', x: 42, y: 28, tier: 'edge' },
            { id: 'rag', label: 'Vector DB', sublabel: 'Hybrid BM25', x: 42, y: 74, tier: 'data' },
            { id: 'llm', label: 'Gemini 3.8', sublabel: 'Tool Calling', x: 70, y: 50, tier: 'ai' },
            { id: 'tools', label: 'Sandbox Tools', sublabel: 'SQL / FFmpeg', x: 90, y: 50, tier: 'service' },
          ],
          edges: [
            { from: 'user', to: 'router', label: 'HTTP/SSE', animated: true },
            { from: 'router', to: 'rag', label: 'Top-K', animated: true },
            { from: 'router', to: 'llm', label: 'Prompt', animated: true },
            { from: 'rag', to: 'llm', label: 'Facts', animated: true },
            { from: 'llm', to: 'tools', label: 'JSON Call', animated: true },
          ],
        },
      }),
      makeScene({
        id: 'sc_ai1_3',
        index: 2,
        templateId: 'code_terminal_diff',
        eyebrow: 'HỢP ĐỒNG GỌI CÔNG CỤ',
        title: 'Khóa Schema Đầu Ra Với Zod Validation',
        narrationVi: 'Thay vì tin tưởng chuỗi văn bản tự do, ta xác thực chặt đầu ra bằng lược đồ để loại bỏ hoàn toàn lỗi cú pháp.',
        durationSec: 4.5,
        data: {
          codeLines: [
            { text: '// Trước: parse tự do dễ gãy pipeline', kind: 'comment' },
            { text: '- const raw = JSON.parse(modelOutput);', kind: 'remove' },
            { text: '// Sau: khóa lược đồ & thử lại có kiểm soát', kind: 'comment' },
            { text: '+ const parsed = ToolCallSchema.safeParse(raw);', kind: 'add' },
            { text: '+ if (!parsed.success) return repairStep(parsed.error);', kind: 'add' },
            { text: '  return executeDeterministicTool(parsed.data);', kind: 'highlight' },
          ],
        },
      }),
      makeScene({
        id: 'sc_ai1_4',
        index: 3,
        templateId: 'bento_keynote_grid',
        eyebrow: 'CHỈ SỐ ĐỘ TIN CẬY',
        title: 'Kết Quả Sau Khi Thêm Bộ Kiểm Chứng',
        narrationVi: 'Tỷ lệ thành công ngay lần chạy đầu tăng lên 97 phần trăm với chi phí token giảm một nửa.',
        durationSec: 4,
        data: {
          kpiCards: [
            { label: 'Pass ngay lần 1', value: '97.4%', delta: '+28%', accent: true },
            { label: 'Chi phí token', value: '-48%', detail: 'Prompt cache' },
            { label: 'Lỗi schema', value: '0.1%', detail: 'Zod Strict' },
          ],
        },
      }),
    ],
  },
  {
    id: 'code-diff-performance-10x',
    category: 'AI & Tech',
    titleVi: 'Fireship: Refactor Code Tăng Tốc 10x',
    titleEn: 'Fireship 10x Code Diff Breakdown',
    youtubeBenchmark: 'Fireship',
    stylePresetId: 'bytebytego_tech',
    defaultAspectRatio: '16:9',
    sceneTemplates: ['hook_kinetic', 'code_terminal_diff', 'bar_chart_race', 'cta_takeaway_card'],
    tags: ['fireship', 'code', 'diff', 'performance', 'backend'],
    starterTopic: 'Bỏ truy vấn N+1 và dùng Pipe Stream giúp tăng tốc API 10 lần',
    starterScenes: [
      makeScene({
        id: 'sc_cd_1',
        index: 0,
        templateId: 'hook_kinetic',
        eyebrow: 'TỐI ƯU HIỆU NĂNG',
        title: '3 Dòng Code Giúp Giảm 92% Bộ Nhớ RAM',
        metricLabel: 'RAM ĐỈNH',
        metricValue: '2.4 GB → 18 MB',
        narrationVi: 'Chỉ với ba dòng thay đổi sang truyền luồng trực tiếp, mức tiêu thụ RAM giảm từ hơn hai gigabyte xuống còn mười tám megabyte.',
        durationSec: 3.5,
      }),
      makeScene({
        id: 'sc_cd_2',
        index: 1,
        templateId: 'code_terminal_diff',
        eyebrow: 'SO SÁNH MÃ NGUỒN',
        title: 'Tải Toàn Bộ Vào RAM vs Pipe Backpressure',
        narrationVi: 'Thay vì gom hàng nghìn khung hình vào một mảng lớn rồi mới ghi đĩa, ta bơm từng lô nhỏ trực tiếp vào FFmpeg stdin.',
        durationSec: 5,
        data: {
          codeLines: [
            { text: '// Cách cũ: dễ tràn bộ nhớ khi xuất 60fps', kind: 'comment' },
            { text: '- const allFrames = await renderAllFrames(3600);', kind: 'remove' },
            { text: '- fs.writeFileSync(tmpFile, Buffer.concat(allFrames));', kind: 'remove' },
            { text: '// Cách mới: streaming pipe có kiểm soát áp suất', kind: 'comment' },
            { text: '+ for await (const batch of streamJpegBatches(20)) {', kind: 'add' },
            { text: '+   await ffmpegPipe.writeChunk(batch);', kind: 'add' },
            { text: '+ }', kind: 'highlight' },
          ],
        },
      }),
      makeScene({
        id: 'sc_cd_3',
        index: 2,
        templateId: 'bar_chart_race',
        eyebrow: 'ĐO BENCHMARK THỰC TẾ',
        title: 'Thời Gian Hoàn Thành Video 60fps 1080p',
        narrationVi: 'Tốc độ tổng thể nhanh hơn gần gấp bốn lần vì bộ mã hóa H.264 chạy song song ngay khi khung đầu tiên vừa vẽ xong.',
        durationSec: 4,
        data: {
          bars: [
            { label: 'Ghi ảnh rời ra ổ đĩa', value: 48, unit: 'giây' },
            { label: 'Gom RAM rồi encode', value: 27, unit: 'giây' },
            { label: 'MJPEG Pipe Stream', value: 11, unit: 'giây', highlight: true },
          ],
        },
      }),
      makeScene({
        id: 'sc_cd_4',
        index: 3,
        templateId: 'cta_takeaway_card',
        eyebrow: 'QUY TẮC VÀNG',
        title: 'Luôn Stream Khi Dữ Liệu Lớn Hơn 10 MB',
        bullets: ['Kiểm soát backpressure bằng sự kiện drain', 'Giới hạn kích thước từng chunk an toàn', 'Tự dọn tiến trình con bằng TTL watchdog'],
        narrationVi: 'Ghi nhớ quy tắc truyền luồng này để server của bạn chạy bền bỉ ngay cả với video 60fps dài.',
        durationSec: 3.5,
      }),
    ],
  },
  {
    id: 'sorting-algorithm-visual',
    category: 'AI & Tech',
    titleVi: 'Reducible: Trực Quan Hóa Thuật Toán Sắp Xếp',
    titleEn: 'Reducible Sorting Algorithm Visual',
    youtubeBenchmark: 'Reducible / 3Blue1Brown',
    stylePresetId: 'threeblue1brown_math',
    defaultAspectRatio: '16:9',
    sceneTemplates: ['hook_kinetic', 'algo_sort_bars', 'math_curve_graph', 'cta_takeaway_card'],
    tags: ['algorithm', 'sorting', 'cs', 'reducible', 'math'],
    starterTopic: 'Tại sao QuickSort đánh bại BubbleSort hàng nghìn lần ở dữ liệu lớn?',
    starterScenes: [
      makeScene({
        id: 'sc_alg_1',
        index: 0,
        templateId: 'hook_kinetic',
        eyebrow: 'KHOA HỌC MÁY TÍNH',
        title: 'Tại Sao O(n log n) Đè Bẹp O(n²)?',
        metricLabel: 'VỚI 1 TRIỆU PHẦN TỬ',
        metricValue: '50,000x NHANH HƠN',
        narrationVi: 'Với một triệu phần tử, sự khác biệt giữa hai thuật toán sắp xếp là một phần mười giây so với cả giờ đồng hồ.',
        durationSec: 3.5,
      }),
      makeScene({
        id: 'sc_alg_2',
        index: 1,
        templateId: 'algo_sort_bars',
        eyebrow: 'MÔ PHỎNG TỪNG BƯỚC',
        title: 'Chia Để Trị — Chọn Chốt Pivot',
        narrationVi: 'Mỗi vòng lặp, thuật toán tách đôi dãy số quanh phần tử chốt, giảm một nửa không gian tìm kiếm sau từng bước.',
        durationSec: 5,
        data: {
          algoName: 'QuickSort Partition',
          algoValues: [72, 24, 91, 38, 65, 15, 84, 49, 58, 31],
        },
      }),
      makeScene({
        id: 'sc_alg_3',
        index: 2,
        templateId: 'math_curve_graph',
        eyebrow: 'ĐƯỜNG CONG ĐỘ PHỨC TẠP',
        title: 'Tốc Độ Tăng Số Phép So Sánh Theo N',
        narrationVi: 'Trên đồ thị, đường bậc hai dựng đứng gần như thẳng đứng trong khi đường tuyến tính logarit vẫn nằm sát đáy.',
        durationSec: 4.5,
        data: {
          curveType: 'exponential',
          curveLabel: 'O(n²) vs O(n log n)',
          formulaText: 'T(n) = 2T(n/2) + O(n)',
          xAxisLabel: 'Kích thước mảng (n)',
          yAxisLabel: 'Số phép toán',
        },
      }),
      makeScene({
        id: 'sc_alg_4',
        index: 3,
        templateId: 'cta_takeaway_card',
        eyebrow: 'TÓM TẮT THUẬT TOÁN',
        title: 'Chia Nhỏ Bài Toán Là Vũ Khí Mạnh Nhất',
        bullets: ['BubbleSort chỉ hợp mảng siêu nhỏ', 'QuickSort & MergeSort chuẩn cho sản xuất', 'TimSort kết hợp ưu điểm cả hai trong thực tế'],
        narrationVi: 'Lần tới khi thiết kế hệ thống lớn, hãy luôn kiểm tra đường cong tăng trưởng thuật toán trước khi tối ưu phần cứng.',
        durationSec: 3.5,
      }),
    ],
  },

  // ======================== 4. INVESTIGATION (3) ========================
  {
    id: 'fern-corporate-scandal-dossier',
    category: 'Investigation',
    titleVi: 'Fern / LEMMiNO: Hồ Sơ Vụ Án Tài Chính',
    titleEn: 'Fern Noir Investigation Dossier',
    youtubeBenchmark: 'Fern / LEMMiNO',
    stylePresetId: 'fern_dossier',
    defaultAspectRatio: '16:9',
    sceneTemplates: ['hook_kinetic', 'dossier_timeline', 'vox_map_pins', 'bar_chart_race'],
    tags: ['investigation', 'fern', 'lemmino', 'noir', 'dossier'],
    starterTopic: 'Hồ sơ bốc hơi 8 tỷ USD chỉ trong 72 giờ của đế chế công nghệ ảo',
    starterScenes: [
      makeScene({
        id: 'sc_inv1_1',
        index: 0,
        templateId: 'hook_kinetic',
        eyebrow: 'HỒ SƠ MẬT #042',
        title: '72 Giờ Khiến Đế Chế 8 Tỷ USD Sụp Đổ',
        metricLabel: 'THIỆT HẠI',
        metricValue: '$8.0B',
        narrationVi: 'Chỉ trong bảy mươi hai giờ, một đế chế từng được định giá hàng tỷ đô la đã bốc hơi không còn dấu vết.',
        durationSec: 3.5,
        transition: 'fade',
      }),
      makeScene({
        id: 'sc_inv1_2',
        index: 1,
        templateId: 'dossier_timeline',
        eyebrow: 'TRÌNH TỰ SỰ KIỆN',
        title: 'Bốn Dấu Mốc Dẫn Tới Đêm Định Mệnh',
        narrationVi: 'Từ bản báo cáo tài chính rò rỉ sáng thứ hai đến làn sóng rút tiền ồ ạt khiến thanh khoản đóng băng đêm thứ tư.',
        durationSec: 5,
        data: {
          timelineSteps: [
            { yearOrTag: 'GIỜ 00', heading: 'Bảng cân đối bị rò rỉ', detail: 'Phát hiện 60% tài sản đảm bảo là token tự phát hành' },
            { yearOrTag: 'GIỜ 18', heading: 'Đối thủ rút toàn bộ vị thế', detail: 'Khơi mào cơn hoảng loạn trên thị trường toàn cầu', highlight: true },
            { yearOrTag: 'GIỜ 46', heading: 'Lệnh rút vượt 5 tỷ USD', detail: 'Hệ thống thanh khoản chính thức ngừng xử lý' },
            { yearOrTag: 'GIỜ 72', heading: 'Nộp đơn phá sản khẩn cấp', detail: 'Hơn một triệu tài khoản bị phong tỏa' },
          ],
        },
      }),
      makeScene({
        id: 'sc_inv1_3',
        index: 2,
        templateId: 'vox_map_pins',
        eyebrow: 'DÒNG TIỀN XUYÊN BIÊN GIỚI',
        title: 'Mạng Lưới Công Ty Vỏ Bọc 3 Châu Lục',
        narrationVi: 'Dữ liệu điều tra cho thấy dòng vốn luân chuyển liên tục qua ba trung tâm tài chính xa bờ trước khi biến mất.',
        durationSec: 4.5,
        data: {
          mapPins: [
            { label: 'New York', sublabel: 'Huy động quỹ', x: 24, y: 38, value: '$3.2B' },
            { label: 'Nassau', sublabel: 'Trụ sở chính', x: 34, y: 54, value: 'HQ', primary: true },
            { label: 'London', sublabel: 'Quỹ đối ứng', x: 52, y: 31, value: '$1.8B' },
            { label: 'Singapore', sublabel: 'Thanh khoản', x: 79, y: 62, value: '$3.0B' },
          ],
        },
      }),
      makeScene({
        id: 'sc_inv1_4',
        index: 3,
        templateId: 'bar_chart_race',
        eyebrow: 'TÀI SẢN TRÊN GIẤY VS THỰC TẾ',
        title: 'Khoảng Trống Thanh Khoản Tại Thời Điểm Đóng Băng',
        narrationVi: 'Khi đối chiếu sổ sách thực, lượng tiền mặt khả dụng chỉ chiếm chưa tới mười lăm phần trăm nghĩa vụ phải trả.',
        durationSec: 4.5,
        data: {
          bars: [
            { label: 'Nghĩa vụ khách hàng', value: 8.9, unit: 'tỷ $', highlight: true },
            { label: 'Tài sản kém thanh khoản', value: 3.1, unit: 'tỷ $' },
            { label: 'Tiền mặt thực có', value: 0.9, unit: 'tỷ $' },
          ],
        },
      }),
    ],
  },
  {
    id: 'cold-case-timeline-board',
    category: 'Investigation',
    titleVi: 'MagnatesMedia: Sự Trỗi Dậy & Sụp Đổ Đế Chế',
    titleEn: 'Empire Rise & Fall Timeline Board',
    youtubeBenchmark: 'MagnatesMedia',
    stylePresetId: 'fern_dossier',
    defaultAspectRatio: '16:9',
    sceneTemplates: ['hook_kinetic', 'dossier_timeline', 'split_compare_vs', 'cta_takeaway_card'],
    tags: ['magnatesmedia', 'business', 'timeline', 'documentary'],
    starterTopic: 'Bài học nghìn tỷ từ sự sụp đổ của gã khổng lồ máy ảnh phim',
    starterScenes: [
      makeScene({
        id: 'sc_inv2_1',
        index: 0,
        templateId: 'hook_kinetic',
        eyebrow: 'BI KỊCH ĐỔI MỚI',
        title: 'Phát Minh Ra Máy Ảnh Số — Rồi Tự Cất Vào Tủ',
        metricLabel: 'THỊ PHẦN ĐỈNH',
        metricValue: '90% → 0%',
        narrationVi: 'Một công ty nắm chín mươi phần trăm thị phần toàn cầu lại chính là nơi phát minh công nghệ sẽ khai tử mình.',
        durationSec: 3.5,
      }),
      makeScene({
        id: 'sc_inv2_2',
        index: 1,
        templateId: 'dossier_timeline',
        eyebrow: 'BIÊN NIÊN SỬ 37 NĂM',
        title: 'Từ Phát Minh 1975 Đến Phá Sản 2012',
        narrationVi: 'Nỗi sợ mất doanh thu phim cuộn đã khiến ban lãnh đạo trì hoãn chuyển đổi suốt hai thập kỷ quyết định.',
        durationSec: 5,
        data: {
          timelineSteps: [
            { yearOrTag: '1975', heading: 'Nguyên mẫu máy ảnh số đầu tiên', detail: 'Kỹ sư nội bộ tạo thành công cảm biến CCD', highlight: true },
            { yearOrTag: '1996', heading: 'Đỉnh cao doanh thu 16 tỷ USD', detail: 'Phim cuộn chiếm biên lợi nhuận khổng lồ' },
            { yearOrTag: '2007', heading: 'Kỷ nguyên smartphone bùng nổ', detail: 'Nhu cầu in ảnh lao dốc không phanh' },
            { yearOrTag: '2012', heading: 'Bảo hộ phá sản Chương 11', detail: 'Bán lại hơn 1,100 bằng sáng chế cốt lõi' },
          ],
        },
      }),
      makeScene({
        id: 'sc_inv2_3',
        index: 2,
        templateId: 'split_compare_vs',
        eyebrow: 'NGÃ RẼ CHIẾN LƯỢC',
        title: 'Bảo Vệ Quá Khứ vs Tái Tạo Tương Lai',
        narrationVi: 'Trong khi đối thủ chuyển hóa học phim sang dược phẩm và vật liệu quang học, gã khổng lồ lại bám chặt mô hình cũ.',
        durationSec: 4.5,
        data: {
          compareLeft: {
            heading: 'Chiến Lược Phòng Thủ',
            badge: 'Mất thị trường',
            points: ['Khóa phát minh mới để bảo vệ sản phẩm cũ', 'Định nghĩa mình là "hãng bán phim"', 'Chậm thích nghi kỷ nguyên chia sẻ số'],
          },
          compareRight: {
            heading: 'Chiến Lược Tái Định Vị',
            badge: 'Sống sót & phát triển',
            points: ['Tự phá vỡ mô hình cũ trước đối thủ', 'Định nghĩa mình là "lưu giữ ký ức"', 'Đa dạng hóa lõi công nghệ hóa học'],
          },
        },
      }),
      makeScene({
        id: 'sc_inv2_4',
        index: 3,
        templateId: 'cta_takeaway_card',
        eyebrow: 'BÀI HỌC KINH ĐIỂN',
        title: 'Nếu Bạn Không Tự Thay Thế Mình, Đối Thủ Sẽ Làm',
        bullets: ['Biên lợi nhuận cao hôm nay là cạm bẫy ngày mai', 'Luôn cấp ngân sách độc lập cho sản phẩm phá vỡ', 'Lắng nghe hành vi người dùng trẻ'],
        narrationVi: 'Đây là lời nhắc kinh điển cho mọi doanh nghiệp đang đứng trước làn sóng AI ngày hôm nay.',
        durationSec: 3.5,
      }),
    ],
  },
  {
    id: 'supply-chain-shadow-map',
    category: 'Investigation',
    titleVi: 'Johnny Harris: Truy Vết Chuỗi Cung Ứng Toàn Cầu',
    titleEn: 'Johnny Harris Supply Chain Map',
    youtubeBenchmark: 'Johnny Harris',
    stylePresetId: 'vox_editorial',
    defaultAspectRatio: '16:9',
    sceneTemplates: ['hook_kinetic', 'vox_map_pins', 'dossier_timeline', 'cta_takeaway_card'],
    tags: ['johnny harris', 'map', 'supply chain', 'geopolitics'],
    starterTopic: 'Hành trình 40,000 km của một chiếc điện thoại trước khi đến tay bạn',
    starterScenes: [
      makeScene({
        id: 'sc_inv3_1',
        index: 0,
        templateId: 'hook_kinetic',
        eyebrow: 'TRUY VẾT TOÀN CẦU',
        title: '40,000 KM Để Tạo Ra Một Chiếc Điện Thoại',
        metricLabel: 'QUỐC GIA THAM GIA',
        metricValue: '43 QUỐC GIA',
        narrationVi: 'Chiếc điện thoại trong túi bạn đã đi vòng quanh trái đất trước khi mở hộp lần đầu tiên.',
        durationSec: 3.5,
      }),
      makeScene({
        id: 'sc_inv3_2',
        index: 1,
        templateId: 'vox_map_pins',
        eyebrow: 'BẢN ĐỒ LINH KIỆN',
        title: '4 Điểm Nút Không Thể Thay Thế',
        narrationVi: 'Thiết kế tại California, máy quang khắc từ Hà Lan, đúc chip ở Đài Loan và lắp ráp hoàn thiện tại châu Á.',
        durationSec: 5,
        data: {
          mapPins: [
            { label: 'California', sublabel: 'Kiến trúc & OS', x: 18, y: 40, value: 'Thiết kế' },
            { label: 'Eindhoven', sublabel: 'Máy EUV', x: 50, y: 30, value: '100% nguồn' },
            { label: 'Đài Bắc', sublabel: 'Đúc chip 3nm', x: 78, y: 48, value: '90% chip', primary: true },
            { label: 'Việt Nam / Ấn Độ', sublabel: 'Lắp ráp & Module', x: 72, y: 60, value: 'Trung tâm mới' },
          ],
        },
      }),
      makeScene({
        id: 'sc_inv3_3',
        index: 2,
        templateId: 'dossier_timeline',
        eyebrow: 'CHUỖI GIÁ TRỊ',
        title: '100 Ngày Từ Cát Thạch Anh Đến Thiết Bị Hoàn Chỉnh',
        narrationVi: 'Một tấm wafer phải trải qua hơn một nghìn công đoạn khắc tia cực tím trong phòng sạch tuyệt đối.',
        durationSec: 4.5,
        data: {
          timelineSteps: [
            { yearOrTag: 'NGÀY 01', heading: 'Tinh luyện Silicon 99.9999999%', detail: 'Độ tinh khiết cao nhất công nghiệp hiện đại' },
            { yearOrTag: 'NGÀY 45', heading: 'Quang khắc EUV 100 lớp', detail: 'Mỗi bóng bán dẫn nhỏ hơn virus', highlight: true },
            { yearOrTag: 'NGÀY 90', heading: 'Đóng gói & kiểm thử nhiệt', detail: 'Lắp ráp màn hình, pin và cụm cảm biến' },
          ],
        },
      }),
      makeScene({
        id: 'sc_inv3_4',
        index: 3,
        templateId: 'cta_takeaway_card',
        eyebrow: 'TỔNG KẾT',
        title: 'Một Cỗ Máy Hợp Tác Toàn Cầu Không Thể Tách Rời',
        bullets: ['Không quốc gia đơn lẻ nào tự chủ 100%', 'Mọi điểm nghẽn địa chính trị đều ảnh hưởng giá bán', 'Đông Nam Á đang thành mắt xích chiến lược mới'],
        narrationVi: 'Hiểu bản đồ chuỗi cung ứng giúp bạn nhìn rõ động lực thật đằng sau tin tức kinh tế mỗi ngày.',
        durationSec: 3.5,
      }),
    ],
  },

  // ======================== 5. BUSINESS & MAPS (3) ========================
  {
    id: 'vox-geopolitics-map-explainer',
    category: 'Business & Maps',
    titleVi: 'Vox: Bản Đồ Tuyến Biển & Eo Biển Chiến Lược',
    titleEn: 'Vox Geopolitics Trade Route Map',
    youtubeBenchmark: 'Vox',
    stylePresetId: 'vox_editorial',
    defaultAspectRatio: '16:9',
    sceneTemplates: ['hook_kinetic', 'vox_map_pins', 'bar_chart_race', 'cta_takeaway_card'],
    tags: ['vox', 'maps', 'trade', 'business', 'geopolitics'],
    starterTopic: 'Tại sao 30% hàng hóa toàn cầu phải đi qua eo biển Malacca?',
    starterScenes: [
      makeScene({
        id: 'sc_bm1_1',
        index: 0,
        templateId: 'hook_kinetic',
        eyebrow: 'KINH TẾ HÀNG HẢI',
        title: 'Huyết Mạch Rộng 2.8 KM Nắm Giữ 30% Thương Mại Toàn Cầu',
        metricLabel: 'LƯỢT TÀU / NĂM',
        metricValue: '90,000+ TÀU',
        narrationVi: 'Tại điểm hẹp nhất chưa đầy ba kilômét, eo biển Malacca vận chuyển gần một phần ba tổng lượng hàng hóa đường biển của thế giới.',
        durationSec: 3.5,
      }),
      makeScene({
        id: 'sc_bm1_2',
        index: 1,
        templateId: 'vox_map_pins',
        eyebrow: 'TUYẾN ĐƯỜNG NGẮN NHẤT',
        title: 'Kết Nối Ấn Độ Dương — Biển Đông — Đông Bắc Á',
        narrationVi: 'Nếu phải đi vòng xuống phía nam Indonesia, mỗi chuyến tàu container tốn thêm hơn một nghìn hải lý và hàng trăm nghìn đô la nhiên liệu.',
        durationSec: 5,
        data: {
          mapPins: [
            { label: 'Kênh Suez', sublabel: 'Cửa ngõ Châu Âu', x: 32, y: 42, value: '12% TM' },
            { label: 'Eo Malacca', sublabel: 'Điểm nghẽn vàng', x: 64, y: 64, value: '30% TM', primary: true },
            { label: 'Cảng Cái Mép', sublabel: 'Trung chuyển VN', x: 71, y: 56, value: 'Tăng +19%' },
            { label: 'Thượng Hải / Busan', sublabel: 'Công xưởng Á Đông', x: 83, y: 36, value: 'Đích đến' },
          ],
        },
      }),
      makeScene({
        id: 'sc_bm1_3',
        index: 2,
        templateId: 'bar_chart_race',
        eyebrow: 'SO SÁNH LƯU LƯỢNG',
        title: 'Tỷ Trọng Giao Thương Đường Biển Qua Các Eo Biển Lớn',
        narrationVi: 'So với kênh đào Suez hay Panama, Malacca vẫn đứng đầu về lưu lượng tàu năng lượng và container.',
        durationSec: 4.5,
        data: {
          bars: [
            { label: 'Eo Malacca', value: 30, unit: '%', highlight: true },
            { label: 'Eo Hormuz (Dầu)', value: 21, unit: '%' },
            { label: 'Kênh Suez', value: 12, unit: '%' },
            { label: 'Kênh Panama', value: 5, unit: '%' },
          ],
        },
      }),
      makeScene({
        id: 'sc_bm1_4',
        index: 3,
        templateId: 'cta_takeaway_card',
        eyebrow: 'GÓC NHÌN ĐỊA KINH TẾ',
        title: 'Vị Trí Cảng Biển Quyết Định Sức Mạnh Xuất Khẩu',
        bullets: ['Giảm 3–5 ngày vận chuyển tiết kiệm hàng tỷ USD', 'Cảng nước sâu Việt Nam hưởng lợi trực tiếp', 'An ninh hàng hải luôn là ưu tiên hàng đầu'],
        narrationVi: 'Bản đồ đường biển giải thích vì sao logistics luôn là mạch máu của mọi nền kinh tế xuất khẩu.',
        durationSec: 3.5,
      }),
    ],
  },
  {
    id: 'market-share-bar-race',
    category: 'Business & Maps',
    titleVi: 'Cuộc Đua Thị Phần Big Tech Theo Thập Kỷ',
    titleEn: 'Big Tech Revenue & Share Bar Race',
    youtubeBenchmark: 'Vox / Economist',
    stylePresetId: 'vox_editorial',
    defaultAspectRatio: '16:9',
    sceneTemplates: ['hook_kinetic', 'bar_chart_race', 'bento_keynote_grid', 'cta_takeaway_card'],
    tags: ['business', 'finance', 'bar chart', 'big tech', 'revenue'],
    starterTopic: 'Biên lợi nhuận thực sự của các nền tảng đám mây & AI đến từ đâu?',
    starterScenes: [
      makeScene({
        id: 'sc_bm2_1',
        index: 0,
        templateId: 'hook_kinetic',
        eyebrow: 'PHÂN TÍCH TÀI CHÍNH',
        title: 'Đám Mây Mới Là Cỗ Máy In Tiền Thật Sự',
        metricLabel: 'BIÊN LỢI NHUẬN',
        metricValue: '36% – 44%',
        narrationVi: 'Bán lẻ chỉ mang về biên lợi nhuận vài phần trăm, nhưng hạ tầng đám mây lại tạo ra hơn nửa lợi nhuận ròng.',
        durationSec: 3.5,
      }),
      makeScene({
        id: 'sc_bm2_2',
        index: 1,
        templateId: 'bar_chart_race',
        eyebrow: 'BIÊN LỢI NHUẬN HOẠT ĐỘNG',
        title: 'So Sánh Biên Lợi Nhuận Các Mảng Kinh Doanh',
        narrationVi: 'Nhìn vào biểu đồ: phần mềm đăng ký định kỳ và điện toán đám mây bỏ xa mảng thương mại vật lý truyền thống.',
        durationSec: 4.5,
        data: {
          bars: [
            { label: 'Phần mềm SaaS', value: 44, unit: '%', highlight: true },
            { label: 'Cloud & AI API', value: 37, unit: '%' },
            { label: 'Quảng cáo số', value: 33, unit: '%' },
            { label: 'Phần cứng tiêu dùng', value: 21, unit: '%' },
            { label: 'Thương mại bán lẻ', value: 6, unit: '%' },
          ],
        },
      }),
      makeScene({
        id: 'sc_bm2_3',
        index: 2,
        templateId: 'bento_keynote_grid',
        eyebrow: 'ĐÒN BẨY KINH DOANH',
        title: '3 Lý Do Hạ Tầng Số Có Biên Lợi Nhuận Khủng',
        narrationVi: 'Chi phí cận biên gần bằng không, chi phí chuyển đổi cao và doanh thu lặp lại mỗi tháng tạo nên hào kinh tế vững chắc.',
        durationSec: 4,
        data: {
          kpiCards: [
            { label: 'Tỷ lệ giữ chân ròng', value: '118%', delta: 'NDR', accent: true },
            { label: 'Chi phí nhân bản', value: '≈ 0%', detail: 'Phần mềm thuần' },
            { label: 'Chu kỳ thu tiền', value: 'Hàng tháng', detail: 'Dòng tiền dương' },
          ],
        },
      }),
      makeScene({
        id: 'sc_bm2_4',
        index: 3,
        templateId: 'cta_takeaway_card',
        eyebrow: 'TÓM LƯỢC',
        title: 'Hãy Nhìn Vào Biên Lợi Nhuận, Không Chỉ Doanh Thu',
        bullets: ['Doanh thu lớn chưa chắc giữ lại nhiều tiền', 'Hạ tầng lặp lại định giá gấp 5–10x bán lẻ', 'Theo dõi chỉ số dòng tiền tự do FCF'],
        narrationVi: 'Đó là cách các nhà phân tích đọc nhanh sức khỏe thật của một doanh nghiệp công nghệ.',
        durationSec: 3.5,
      }),
    ],
  },
  {
    id: 'unit-economics-bento-breakdown',
    category: 'Business & Maps',
    titleVi: 'Phân Tích Unit Economics & Điểm Hòa Vốn',
    titleEn: 'Unit Economics & Margin Bento',
    youtubeBenchmark: 'Slidebean / Ali Abdaal',
    stylePresetId: 'shorts_kinetic',
    defaultAspectRatio: '16:9',
    sceneTemplates: ['hook_kinetic', 'bento_keynote_grid', 'math_curve_graph', 'cta_takeaway_card'],
    tags: ['startup', 'unit economics', 'cac', 'ltv', 'business'],
    starterTopic: 'Công thức LTV / CAC ≥ 3 quyết định sống còn của mọi startup',
    starterScenes: [
      makeScene({
        id: 'sc_bm3_1',
        index: 0,
        templateId: 'hook_kinetic',
        eyebrow: 'KINH TẾ HỌC ĐƠN VỊ',
        title: 'Bán Càng Nhiều Lỗ Càng Nặng — Lỗi Tại CAC',
        metricLabel: 'TỶ LỆ CHUẨN',
        metricValue: 'LTV / CAC ≥ 3x',
        narrationVi: 'Rất nhiều doanh nghiệp phá sản ngay khi doanh thu tăng kỷ lục, chỉ vì chi phí tìm một khách hàng cao hơn giá trị họ mang lại.',
        durationSec: 3.5,
      }),
      makeScene({
        id: 'sc_bm3_2',
        index: 1,
        templateId: 'bento_keynote_grid',
        eyebrow: 'BẢNG CHỈ SỐ KHỎE MẠNH',
        title: '4 Thước Đo Bắt Buộc Phải Biết',
        narrationVi: 'Hãy theo sát chi phí thu hút khách hàng, giá trị vòng đời, thời gian hoàn vốn dưới sáu tháng và biên gộp trên bảy mươi phần trăm.',
        durationSec: 4.5,
        data: {
          kpiCards: [
            { label: 'CAC (Tìm 1 khách)', value: '450k đ' },
            { label: 'LTV (Vòng đời)', value: '1.85tr đ', delta: '4.1x CAC', accent: true },
            { label: 'Hoàn vốn CAC', value: '3.2 tháng', detail: 'Mục tiêu < 6T' },
            { label: 'Biên gộp', value: '76%', delta: 'Khỏe mạnh' },
          ],
        },
      }),
      makeScene({
        id: 'sc_bm3_3',
        index: 2,
        templateId: 'math_curve_graph',
        eyebrow: 'ĐIỂM HÒA VỐN TÍCH LŨY',
        title: 'Đường Cong Dòng Tiền Theo Tháng',
        narrationVi: 'Sau tháng thứ ba vượt qua đường hòa vốn, mỗi khách hàng duy trì trở thành nguồn lợi nhuận ròng tăng trưởng đều.',
        durationSec: 4,
        data: {
          curveType: 'compound',
          curveLabel: 'Lợi nhuận tích lũy',
          formulaText: 'LTV = ARPU × Margin ÷ Churn',
          xAxisLabel: 'Tháng duy trì',
          yAxisLabel: 'Lợi nhuận ròng',
        },
      }),
      makeScene({
        id: 'sc_bm3_4',
        index: 3,
        templateId: 'cta_takeaway_card',
        eyebrow: 'HÀNH ĐỘNG NGAY',
        title: 'Giảm Rời Bỏ Trước Khi Đốt Tiền Quảng Cáo',
        bullets: ['Tăng giữ chân 5% có thể tăng lợi nhuận 25%+', 'Đo CAC tách biệt từng kênh chạy ads', 'Kiểm tra điểm hòa vốn hàng tuần'],
        narrationVi: 'Khóa vững công thức đơn vị này trước khi mở rộng ngân sách marketing của bạn.',
        durationSec: 3.5,
      }),
    ],
  },

  // ======================== 6. SCIENCE & 3D (3) ========================
  {
    id: 'kurzgesagt-blackhole-orbit',
    category: 'Science & 3D',
    titleVi: 'Kurzgesagt: Quỹ Đạo Hành Tinh & Hố Đen',
    titleEn: 'Kurzgesagt Orbital Mechanics Explainer',
    youtubeBenchmark: 'Kurzgesagt',
    stylePresetId: 'kurzgesagt_cosmos',
    defaultAspectRatio: '16:9',
    sceneTemplates: ['hook_kinetic', 'kurzgesagt_orbit', 'bar_chart_race', 'cta_takeaway_card'],
    tags: ['kurzgesagt', 'space', 'science', 'orbit', 'cosmos'],
    starterTopic: 'Điều gì xảy ra nếu Trái Đất tiến gần chân trời sự kiện của hố đen?',
    starterScenes: [
      makeScene({
        id: 'sc_sc1_1',
        index: 0,
        templateId: 'hook_kinetic',
        eyebrow: 'VẬT LÝ THIÊN VĂN',
        title: 'Nơi Thời Gian Gần Như Đứng Yên',
        metricLabel: 'VẬN TỐC THOÁT',
        metricValue: '299,792 KM/S',
        narrationVi: 'Ở rìa chân trời sự kiện, lực hấp dẫn mạnh đến mức ngay cả ánh sáng cũng không thể quay đầu.',
        durationSec: 3.5,
      }),
      makeScene({
        id: 'sc_sc1_2',
        index: 1,
        templateId: 'kurzgesagt_orbit',
        eyebrow: 'CẤU TRÚC QUỸ ĐẠO',
        title: '3 Vùng Nguy Hiểm Quanh Chân Trời Sự Kiện',
        narrationVi: 'Từ đĩa bồi tụ rực sáng bên ngoài, vòng photon nơi ánh sáng quay tròn, cho đến điểm không thể quay lại ở trung tâm.',
        durationSec: 5,
        data: {
          orbitCenterLabel: 'Chân Trời Sự Kiện',
          orbitItems: [
            { label: 'Vòng Photon', sublabel: '1.5× bán kính', radiusPct: 44 },
            { label: 'Quỹ Đạo Ổn Định Cuối', sublabel: '3× bán kính', radiusPct: 68 },
            { label: 'Đĩa Bồi Tụ Plasma', sublabel: 'Hàng triệu độ K', radiusPct: 88 },
          ],
        },
      }),
      makeScene({
        id: 'sc_sc1_3',
        index: 2,
        templateId: 'bar_chart_race',
        eyebrow: 'GIÃN NỞ THỜI GIAN',
        title: '1 Giờ Gần Hố Đen Bằng Bao Lâu Trên Trái Đất?',
        narrationVi: 'Càng tiến sát chân trời sự kiện, đồng hồ của phi hành gia chạy chậm đi theo cấp số nhân so với người quan sát từ xa.',
        durationSec: 4.5,
        data: {
          bars: [
            { label: 'Quỹ đạo ISS', value: 1, unit: 'giờ' },
            { label: 'Vòng ngoài đĩa', value: 14, unit: 'giờ' },
            { label: 'Cận chân trời', value: 8760, unit: 'giờ', highlight: true },
          ],
        },
      }),
      makeScene({
        id: 'sc_sc1_4',
        index: 3,
        templateId: 'cta_takeaway_card',
        eyebrow: 'KỲ QUAN VŨ TRỤ',
        title: 'Hố Đen Không Hút Mọi Thứ — Nó Bẻ Cong Không Thời Gian',
        bullets: ['Thay Mặt Trời bằng hố đen cùng khối lượng, quỹ đạo Trái Đất vẫn giữ nguyên', 'Bức xạ Hawking khiến hố đen bốc hơi cực chậm', 'Mỗi thiên hà lớn đều có hố đen siêu khối lượng ở tâm'],
        narrationVi: 'Vũ trụ luôn kỳ diệu hơn mọi bộ phim viễn tưởng khi ta nhìn nó bằng ngôn ngữ toán học.',
        durationSec: 3.5,
      }),
    ],
  },
  {
    id: 'threeblue1brown-neural-curve',
    category: 'Science & 3D',
    titleVi: '3Blue1Brown: Đường Cong Sigmoid & Mạng Nơ-ron',
    titleEn: '3Blue1Brown Sigmoid & Gradient Descent',
    youtubeBenchmark: '3Blue1Brown',
    stylePresetId: 'threeblue1brown_math',
    defaultAspectRatio: '16:9',
    sceneTemplates: ['hook_kinetic', 'math_curve_graph', 'system_arch_flow', 'cta_takeaway_card'],
    tags: ['3blue1brown', 'math', 'neural network', 'sigmoid', 'ai'],
    starterTopic: 'Trực giác đằng sau hàm kích hoạt Sigmoid và lan truyền ngược',
    starterScenes: [
      makeScene({
        id: 'sc_sc2_1',
        index: 0,
        templateId: 'hook_kinetic',
        eyebrow: 'TRỰC GIÁC TOÁN HỌC AI',
        title: 'Làm Sao Hàng Tỷ Con Số Học Được Cách Nhận Diện?',
        metricLabel: 'HÀM KÍCH HOẠT',
        metricValue: 'σ(x) ∈ (0, 1)',
        narrationVi: 'Trái tim của mọi mạng nơ-ron không phải phép màu, mà là những đường cong trơn giúp nén mọi tín hiệu về xác suất từ không đến một.',
        durationSec: 3.5,
      }),
      makeScene({
        id: 'sc_sc2_2',
        index: 1,
        templateId: 'math_curve_graph',
        eyebrow: 'ĐỒ THỊ HÀM SIGMOID',
        title: 'Chuyển Đổi Mượt Từ Tắt (0) Sang Bật (1)',
        narrationVi: 'Độ dốc lớn nhất nằm ngay quanh điểm không, cho phép thuật toán tối ưu biết chính xác cần chỉnh trọng số theo hướng nào.',
        durationSec: 5,
        data: {
          curveType: 'sigmoid',
          curveLabel: 'Hàm Sigmoid σ(x)',
          formulaText: 'σ(x) = 1 / (1 + e⁻ˣ)',
          xAxisLabel: 'Tổng trọng số z',
          yAxisLabel: 'Xác suất kích hoạt',
        },
      }),
      makeScene({
        id: 'sc_sc2_3',
        index: 2,
        templateId: 'system_arch_flow',
        eyebrow: 'LAN TRUYỀN TIẾN & NGƯỢC',
        title: 'Tín Hiệu Đi Qua Các Lớp Ẩn',
        narrationVi: 'Mỗi lớp trích xuất đặc trưng trừu tượng dần, rồi sai số cuối cùng lan ngược lại để tinh chỉnh từng trọng số.',
        durationSec: 4.5,
        data: {
          nodes: [
            { id: 'in', label: 'Đầu Vào', sublabel: 'Pixel / Token', x: 15, y: 50, tier: 'client' },
            { id: 'h1', label: 'Lớp Ẩn 1', sublabel: 'Cạnh & Nét', x: 42, y: 30, tier: 'ai' },
            { id: 'h2', label: 'Lớp Ẩn 2', sublabel: 'Ngữ Nghĩa', x: 42, y: 72, tier: 'ai' },
            { id: 'out', label: 'Dự Đoán', sublabel: 'Softmax %', x: 80, y: 50, tier: 'service' },
          ],
          edges: [
            { from: 'in', to: 'h1', animated: true },
            { from: 'in', to: 'h2', animated: true },
            { from: 'h1', to: 'out', label: 'W₁', animated: true },
            { from: 'h2', to: 'out', label: 'W₂', animated: true },
          ],
        },
      }),
      makeScene({
        id: 'sc_sc2_4',
        index: 3,
        templateId: 'cta_takeaway_card',
        eyebrow: 'GÓC NHÌN ĐẸP',
        title: 'Học Sâu Là Tối Ưu Hóa Trên Không Gian Nhiều Chiều',
        bullets: ['Tính phi tuyến giúp mạng học quy luật phức tạp', 'Đạo hàm chuỗi dẫn đường giảm sai số', 'Dữ liệu sạch quyết định trần thông minh'],
        narrationVi: 'Chỉ cần nắm vững trực giác hình học này, mọi kiến trúc AI hiện đại đều trở nên trong suốt.',
        durationSec: 3.5,
      }),
    ],
  },
  {
    id: 'quantum-vs-classical-compare',
    category: 'Science & 3D',
    titleVi: 'Khoa Học: Máy Tính Lượng Tử vs Cổ Điển',
    titleEn: 'Quantum vs Classical Computing',
    youtubeBenchmark: 'Kurzgesagt / Veritasium',
    stylePresetId: 'kurzgesagt_cosmos',
    defaultAspectRatio: '16:9',
    sceneTemplates: ['hook_kinetic', 'split_compare_vs', 'math_curve_graph', 'cta_takeaway_card'],
    tags: ['quantum', 'science', 'physics', 'comparison'],
    starterTopic: 'Qubit khác gì Bit thông thường và khi nào máy tính lượng tử thắng?',
    starterScenes: [
      makeScene({
        id: 'sc_sc3_1',
        index: 0,
        templateId: 'hook_kinetic',
        eyebrow: 'CÔNG NGHỆ LƯỢNG TỬ',
        title: '300 Qubit Lưu Nhiều Trạng Thái Hơn Số Nguyên Tử Vũ Trụ',
        metricLabel: 'TRẠNG THÁI',
        metricValue: '2³⁰⁰',
        narrationVi: 'Trong khi bit cổ điển chỉ chọn 0 hoặc 1, qubit tận dụng chồng chập và vướng víu để khám phá không gian trạng thái khổng lồ.',
        durationSec: 3.5,
      }),
      makeScene({
        id: 'sc_sc3_2',
        index: 1,
        templateId: 'split_compare_vs',
        eyebrow: 'ĐỐI CHIẾU NGUYÊN LÝ',
        title: 'Bit Cổ Điển vs Qubit Lượng Tử',
        narrationVi: 'Máy tính lượng tử không thay thế laptop hằng ngày, mà chuyên trị mô phỏng phân tử, vật liệu và tối ưu tổ hợp.',
        durationSec: 4.5,
        data: {
          compareLeft: {
            heading: 'Máy Tính Cổ Điển',
            badge: 'Ổn định cao',
            points: ['Bit nhị phân tuyệt đối 0 hoặc 1', 'Hoạt động nhiệt độ phòng', 'Vượt trội cho Web, Video, Game'],
          },
          compareRight: {
            heading: 'Máy Tính Lượng Tử',
            badge: 'Chuyên biệt',
            points: ['Chồng chập & vướng víu lượng tử', 'Làm lạnh gần 0 độ Kelvin (-273°C)', 'Đột phá mô phỏng thuốc & vật liệu pin'],
          },
        },
      }),
      makeScene({
        id: 'sc_sc3_3',
        index: 2,
        templateId: 'math_curve_graph',
        eyebrow: 'KHÔNG GIAN TRẠNG THÁI',
        title: 'Tăng Trưởng Hàm Mũ 2ⁿ Của Qubit',
        narrationVi: 'Chỉ cần thêm một qubit chất lượng tốt, sức mạnh biểu diễn trạng thái lập tức nhân đôi.',
        durationSec: 4,
        data: {
          curveType: 'exponential',
          curveLabel: 'Không gian 2ⁿ',
          formulaText: '|ψ⟩ = α|0⟩ + β|1⟩',
          xAxisLabel: 'Số Qubit logic',
          yAxisLabel: 'Số trạng thái đồng thời',
        },
      }),
      makeScene({
        id: 'sc_sc3_4',
        index: 3,
        templateId: 'cta_takeaway_card',
        eyebrow: 'TƯƠNG LAI GẦN',
        title: 'Điện Toán Lai (Hybrid) Là Hướng Đi Thực Tế',
        bullets: ['CPU/GPU xử lý giao diện & AI thông thường', 'QPU giải bài toán hóa học & tối ưu khó', 'Sửa lỗi lượng tử đang là cuộc đua nóng nhất'],
        narrationVi: 'Kết hợp sức mạnh cổ điển và lượng tử sẽ mở khóa những vật liệu chưa từng tồn tại.',
        durationSec: 3.5,
      }),
    ],
  },

  // ======================== 7. MINDSET (3) ========================
  {
    id: 'compound-habit-curve',
    category: 'Mindset',
    titleVi: 'Lãi Kép 1% Mỗi Ngày — Biểu Đồ Hàm Mũ',
    titleEn: '1% Daily Compounding Habit Curve',
    youtubeBenchmark: 'Ali Abdaal / Atomic Habits',
    stylePresetId: 'threeblue1brown_math',
    defaultAspectRatio: '9:16',
    sceneTemplates: ['hook_kinetic', 'math_curve_graph', 'bento_keynote_grid', 'cta_takeaway_card'],
    tags: ['mindset', 'habits', 'compound', 'math', '9:16'],
    starterTopic: 'Tại sao 1% tốt hơn mỗi ngày tạo ra kết quả gấp 37 lần sau 1 năm?',
    starterScenes: [
      makeScene({
        id: 'sc_mn1_1',
        index: 0,
        templateId: 'hook_kinetic',
        eyebrow: 'TOÁN HỌC THÓI QUEN',
        title: 'Tốt Hơn 1% Mỗi Ngày = Gấp 37.78 Lần Sau 1 Năm',
        metricLabel: '1.01³⁶⁵',
        metricValue: '37.78x',
        narrationVi: 'Một phần trăm mỗi ngày nghe có vẻ vô nghĩa trong tuần đầu, nhưng toán học lãi kép biến nó thành bước nhảy gần ba mươi tám lần.',
        durationSec: 3.5,
      }),
      makeScene({
        id: 'sc_mn1_2',
        index: 1,
        templateId: 'math_curve_graph',
        eyebrow: 'THUNG LŨNG THẤT VỌNG',
        title: '90 Ngày Đầu Phẳng Lì — Rồi Bứt Phá Mạnh',
        narrationVi: 'Đa số bỏ cuộc ở ngày thứ sáu mươi vì chưa thấy đường cong ngóc lên, ngay trước ngưỡng bùng nổ.',
        durationSec: 4.5,
        data: {
          curveType: 'compound',
          curveLabel: 'Lãi kép 1% / ngày',
          formulaText: '(1 + 0.01)³⁶⁵ = 37.78',
          xAxisLabel: 'Ngày rèn luyện',
          yAxisLabel: 'Năng lực tích lũy',
        },
      }),
      makeScene({
        id: 'sc_mn1_3',
        index: 2,
        templateId: 'bento_keynote_grid',
        eyebrow: 'HAI CHIỀU LÃI KÉP',
        title: 'Chênh Lệch Khổng Lồ Sau 365 Ngày',
        narrationVi: 'Cùng một năm, tiến lên một phần trăm đưa bạn lên đỉnh cao, còn trượt lùi một phần trăm kéo kết quả gần về không.',
        durationSec: 4,
        data: {
          kpiCards: [
            { label: '+1% mỗi ngày', value: '37.78x', delta: 'Bứt phá', accent: true },
            { label: 'Giữ nguyên 0%', value: '1.00x', detail: 'Đứng yên' },
            { label: '-1% mỗi ngày', value: '0.03x', detail: 'Suy giảm 97%' },
          ],
        },
      }),
      makeScene({
        id: 'sc_mn1_4',
        index: 3,
        templateId: 'cta_takeaway_card',
        eyebrow: 'NHẮC NHỞ HÔM NAY',
        title: 'Không Bao Giờ Bỏ Lỡ 2 Ngày Liên Tiếp',
        bullets: ['Giảm ma sát bắt đầu xuống dưới 2 phút', 'Đo chuỗi ngày hoàn thành thay vì kết quả tức thì', 'Tin vào hệ thống thay vì cảm hứng'],
        narrationVi: 'Hôm nay bạn sẽ tích lũy 1 phần trăm ở kỹ năng nào?',
        durationSec: 3.5,
      }),
    ],
  },
  {
    id: 'ali-abdaal-productivity-system',
    category: 'Mindset',
    titleVi: 'Ali Abdaal: Hệ Thống 4 Trụ Cột Hiệu Suất',
    titleEn: 'Ali Abdaal Productivity Bento System',
    youtubeBenchmark: 'Ali Abdaal',
    stylePresetId: 'shorts_kinetic',
    defaultAspectRatio: '16:9',
    sceneTemplates: ['hook_kinetic', 'bento_keynote_grid', 'dossier_timeline', 'cta_takeaway_card'],
    tags: ['productivity', 'ali abdaal', 'mindset', 'system'],
    starterTopic: 'Cách làm việc sâu 4 giờ hiệu quả hơn 10 giờ bận rộn',
    starterScenes: [
      makeScene({
        id: 'sc_mn2_1',
        index: 0,
        templateId: 'hook_kinetic',
        eyebrow: 'HIỆU SUẤT BỀN VỮNG',
        title: '4 Giờ Làm Việc Sâu Thắng 10 Giờ Bận Rộn',
        metricLabel: 'HIỆU QUẢ',
        metricValue: '2.5x OUTPUT',
        narrationVi: 'Cảm giác bận rộn cả ngày thường chỉ là chi phí chuyển đổi ngữ cảnh liên tục giữa tin nhắn và thông báo.',
        durationSec: 3.5,
      }),
      makeScene({
        id: 'sc_mn2_2',
        index: 1,
        templateId: 'bento_keynote_grid',
        eyebrow: '4 TRỤ CỘT TẬP TRUNG',
        title: 'Thiết Kế Ngày Làm Việc Không Xao Nhãng',
        narrationVi: 'Chỉ cần một khối 90 phút buổi sáng cho việc khó nhất, gom email hai lần trong ngày và bảo vệ giấc ngủ ban đêm.',
        durationSec: 4.5,
        data: {
          kpiCards: [
            { label: 'Khối Deep Work', value: '90 phút', delta: 'Buổi sáng', accent: true },
            { label: 'Mục tiêu chính', value: '1 việc', detail: 'Tác động cao nhất' },
            { label: 'Gom thông báo', value: '2 khung giờ', detail: '11:30 & 16:30' },
            { label: 'Phục hồi năng lượng', value: '15 phút', detail: 'Đi bộ không điện thoại' },
          ],
        },
      }),
      makeScene({
        id: 'sc_mn2_3',
        index: 2,
        templateId: 'dossier_timeline',
        eyebrow: 'LỊCH TRÌNH MẪU',
        title: 'Nhịp Sinh Học Tập Trung Trong Ngày',
        narrationVi: 'Đặt việc sáng tạo nặng nhất khi não tỉnh táo nhất buổi sáng, đẩy họp hành và thủ tục về buổi chiều.',
        durationSec: 4.5,
        data: {
          timelineSteps: [
            { yearOrTag: '08:30', heading: 'Khối Sáng Tạo #1', detail: 'Tắt điện thoại, hoàn thành 1 đầu việc cốt lõi', highlight: true },
            { yearOrTag: '11:00', heading: 'Phản hồi & Giao tiếp', detail: 'Xử lý trọn gói email và tin nhắn nhóm' },
            { yearOrTag: '14:00', heading: 'Thực thi & Họp ngắn', detail: 'Triển khai tác vụ phụ và rà soát tiến độ' },
          ],
        },
      }),
      makeScene({
        id: 'sc_mn2_4',
        index: 3,
        templateId: 'cta_takeaway_card',
        eyebrow: 'BẮT ĐẦU SÁNG MAI',
        title: 'Viết 1 Việc Quan Trọng Nhất Trước Khi Đi Ngủ',
        bullets: ['Không mở mạng xã hội trong 60 phút đầu ngày', 'Dùng đồng hồ đếm ngược 90 phút', 'Đánh giá theo thành quả, không theo số giờ ngồi'],
        narrationVi: 'Thử lịch trình này suốt năm ngày và bạn sẽ ngạc nhiên với thời gian rảnh mình lấy lại được.',
        durationSec: 3.5,
      }),
    ],
  },
  {
    id: 'cognitive-bias-split-test',
    category: 'Mindset',
    titleVi: 'Tâm Lý Học Hành Vi: Bẫy Chi Phí Chìm',
    titleEn: 'Cognitive Bias Sunk Cost Explainer',
    youtubeBenchmark: 'Vox / Kurzgesagt',
    stylePresetId: 'vox_editorial',
    defaultAspectRatio: '9:16',
    sceneTemplates: ['hook_kinetic', 'split_compare_vs', 'bar_chart_race', 'cta_takeaway_card'],
    tags: ['psychology', 'bias', 'mindset', '9:16'],
    starterTopic: 'Tại sao não bộ giữ chặt những quyết định sai vì bẫy chi phí chìm?',
    starterScenes: [
      makeScene({
        id: 'sc_mn3_1',
        index: 0,
        templateId: 'hook_kinetic',
        eyebrow: 'TÂM LÝ HỌC HÀNH VI',
        title: 'Não Bộ Đau Gấp Đôi Khi Mất So Với Khi Được',
        metricLabel: 'TỶ LỆ ÁC CẢM MẤT MÁT',
        metricValue: '2.2x',
        narrationVi: 'Nghiên cứu đoạt giải Nobel chỉ ra nỗi đau mất một triệu đồng mạnh hơn gấp đôi niềm vui khi kiếm thêm đúng số tiền đó.',
        durationSec: 3.5,
      }),
      makeScene({
        id: 'sc_mn3_2',
        index: 1,
        templateId: 'split_compare_vs',
        eyebrow: 'HAI CÁCH RA QUYẾT ĐỊNH',
        title: 'Bẫy Chi Phí Chìm vs Tư Duy Điểm Không',
        narrationVi: 'Thay vì hỏi mình đã lỡ bỏ bao nhiêu công sức, hãy hỏi: nếu hôm nay bắt đầu lại từ đầu, mình có chọn nó không?',
        durationSec: 4.5,
        data: {
          compareLeft: {
            heading: 'Bẫy Chi Phí Chìm',
            badge: 'Nhìn quá khứ',
            points: ['"Đã lỡ đầu tư 2 năm rồi, bỏ thì tiếc"', 'Tiếp tục đổ thêm nguồn lực vào dự án lỗ', 'Sợ thừa nhận sai lầm trước người khác'],
          },
          compareRight: {
            heading: 'Tư Duy Điểm Không',
            badge: 'Nhìn tương lai',
            points: ['Chỉ tính chi phí & lợi ích từ hôm nay trở đi', 'Cắt lỗ sớm để dồn lực cho cơ hội tốt hơn', 'Xem sai lầm cũ là học phí đã trả xong'],
          },
        },
      }),
      makeScene({
        id: 'sc_mn3_3',
        index: 2,
        templateId: 'bar_chart_race',
        eyebrow: 'THÍ NGHIỆM HÀNH VI',
        title: 'Tỷ Lệ Tiếp Tục Dự Án Kém Hiệu Quả',
        narrationVi: 'Khi người ra quyết định chính là người khởi xướng, tỷ lệ cố giữ dự án kém tăng hơn gấp đôi.',
        durationSec: 4,
        data: {
          bars: [
            { label: 'Người khởi xướng cũ', value: 78, unit: '%', highlight: true },
            { label: 'Quản lý độc lập mới', value: 31, unit: '%' },
          ],
        },
      }),
      makeScene({
        id: 'sc_mn3_4',
        index: 3,
        templateId: 'cta_takeaway_card',
        eyebrow: 'CÂU HỎI CỨU NGUY',
        title: '"Nếu Hôm Nay Trống Trơn, Tôi Có Chọn Lại Không?"',
        bullets: ['Tách cái tôi khỏi quyết định quá khứ', 'Đặt ngưỡng dừng lỗ rõ trước khi bắt đầu', 'Tham khảo góc nhìn người ngoài cuộc'],
        narrationVi: 'Hãy dùng đúng một câu hỏi này trước mọi quyết định khó trong công việc và cuộc sống.',
        durationSec: 3.5,
      }),
    ],
  },

  // ======================== 8. CINEMATIC (3) ========================
  {
    id: 'noir-documentary-cold-open',
    category: 'Cinematic',
    titleVi: 'Mở Đầu Tài Liệu Noir 60fps Điện Ảnh',
    titleEn: 'Cinematic Noir Documentary Cold Open',
    youtubeBenchmark: 'LEMMiNO / Fern',
    stylePresetId: 'fern_dossier',
    defaultAspectRatio: '16:9',
    sceneTemplates: ['hook_kinetic', 'dossier_timeline', 'vox_map_pins', 'cta_takeaway_card'],
    tags: ['cinematic', 'noir', 'documentary', 'intro'],
    starterTopic: 'Tín hiệu vô tuyến bí ẩn năm 1977 vẫn chưa có lời giải',
    starterScenes: [
      makeScene({
        id: 'sc_cn1_1',
        index: 0,
        templateId: 'hook_kinetic',
        eyebrow: 'LƯU TRỮ KHÔNG GIAN · 15/08/1977',
        title: '72 Giây Tín Hiệu Khiến Cả Giới Thiên Văn Sững Sờ',
        metricLabel: 'TẦN SỐ HYDRO',
        metricValue: '1420.405 MHz',
        narrationVi: 'Đêm ngày mười lăm tháng tám năm một nghìn chín trăm bảy mươi bảy, kính thiên văn Big Ear ghi nhận một tín hiệu mạnh gấp ba mươi lần nhiễu nền.',
        durationSec: 4,
        transition: 'fade',
      }),
      makeScene({
        id: 'sc_cn1_2',
        index: 1,
        templateId: 'dossier_timeline',
        eyebrow: 'NHẬT KÝ GHI NHẬN',
        title: 'Chuỗi Ký Tự "6EQUJ5" Và Dòng Chữ Đỏ "Wow!"',
        narrationVi: 'Nhà thiên văn Jerry Ehman khoanh tròn sáu ký tự cường độ cực đại trên giấy in và viết đúng một từ bên lề.',
        durationSec: 5,
        data: {
          timelineSteps: [
            { yearOrTag: '23:16', heading: 'Đỉnh tín hiệu 72 giây', detail: 'Khớp đúng thời gian chùm thu quét qua một điểm bầu trời', highlight: true },
            { yearOrTag: 'NGÀY +3', heading: 'Phát hiện trên băng giấy', detail: 'Cường độ đạt mức U — gấp 30 lần bức xạ nền' },
            { yearOrTag: '49 NĂM SAU', heading: 'Chưa từng lặp lại', detail: 'Hơn 100 lần quét lại hướng chòm Nhân Mã đều im lặng' },
          ],
        },
      }),
      makeScene({
        id: 'sc_cn1_3',
        index: 2,
        templateId: 'vox_map_pins',
        eyebrow: 'TỌA ĐỘ QUAN SÁT',
        title: 'Từ Ohio Hướng Thẳng Chòm Sao Nhân Mã',
        narrationVi: 'Tín hiệu nằm chính xác trong dải tần số vạch hydro 1420 megahertz — tần số lý tưởng để liên lạc xuyên thiên hà.',
        durationSec: 4.5,
        data: {
          mapPins: [
            { label: 'Đài Big Ear, Ohio', sublabel: 'Trạm thu 1977', x: 26, y: 42, value: '1420 MHz', primary: true },
            { label: 'Chòm Nhân Mã', sublabel: 'Hướng phát sóng', x: 74, y: 36, value: '1,800 ly' },
            { label: 'Kính Arecibo', sublabel: 'Kiểm chứng sau', x: 46, y: 62, value: 'Im lặng' },
          ],
        },
      }),
      makeScene({
        id: 'sc_cn1_4',
        index: 3,
        templateId: 'cta_takeaway_card',
        eyebrow: 'HỒ SƠ VẪN MỞ',
        title: 'Giả Thuyết Sao Chổi, Magnetar Hay Tín Hiệu Nhân Tạo?',
        bullets: ['Băng thông cực hẹp dưới 10 kHz đầy bất thường', 'Giả thuyết mới năm 2024 chỉ về đám mây hydro siêu sáng', 'Tín hiệu Wow! vẫn là biểu tượng lớn nhất của SETI'],
        narrationVi: 'Và gần nửa thế kỷ trôi qua, bản in giấy đó vẫn giữ nguyên sức hút bí ẩn bậc nhất lịch sử khoa học.',
        durationSec: 3.5,
      }),
    ],
  },
  {
    id: 'cosmos-scale-journey',
    category: 'Cinematic',
    titleVi: 'Hành Trình Quy Mô Vũ Trụ Kurzgesagt',
    titleEn: 'Cinematic Cosmos Scale Journey',
    youtubeBenchmark: 'Kurzgesagt',
    stylePresetId: 'kurzgesagt_cosmos',
    defaultAspectRatio: '16:9',
    sceneTemplates: ['hook_kinetic', 'kurzgesagt_orbit', 'math_curve_graph', 'cta_takeaway_card'],
    tags: ['cinematic', 'cosmos', 'scale', 'kurzgesagt'],
    starterTopic: 'Từ kích thước 1 nguyên tử đến đường kính vũ trụ quan sát được',
    starterScenes: [
      makeScene({
        id: 'sc_cn2_1',
        index: 0,
        templateId: 'hook_kinetic',
        eyebrow: 'THƯỚC ĐO TỰ NHIÊN',
        title: 'Từ 10⁻¹⁵ Mét Đến 93 Tỷ Năm Ánh Sáng',
        metricLabel: 'BẬC ĐỘ LỚN',
        metricValue: '61 BẬC',
        narrationVi: 'Con người đứng gần như chính giữa thang đo logarit từ hạt nhân nguyên tử nhỏ nhất đến rìa vũ trụ quan sát được.',
        durationSec: 3.5,
      }),
      makeScene({
        id: 'sc_cn2_2',
        index: 1,
        templateId: 'kurzgesagt_orbit',
        eyebrow: 'PHÓNG ĐẠI THEO TẦNG',
        title: 'Mỗi Vòng Lớn Gấp 10,000 Lần Vòng Trước',
        narrationVi: 'Từ tế bào sống, Trái Đất, Hệ Mặt Trời đến dải Ngân Hà rộng một trăm nghìn năm ánh sáng.',
        durationSec: 4.5,
        data: {
          orbitCenterLabel: 'Trái Đất',
          orbitItems: [
            { label: 'Hệ Mặt Trời', sublabel: '10¹³ m', radiusPct: 42 },
            { label: 'Dải Ngân Hà', sublabel: '100,000 ly', radiusPct: 68 },
            { label: 'Siêu Đám Laniakea', sublabel: '520 triệu ly', radiusPct: 88 },
          ],
        },
      }),
      makeScene({
        id: 'sc_cn2_3',
        index: 2,
        templateId: 'math_curve_graph',
        eyebrow: 'THANG ĐO LOGARIT',
        title: 'Vì Sao Bộ Não Không Hình Dung Nổi Hàm Mũ',
        narrationVi: 'Bộ não tiến hóa cho khoảng cách tuyến tính, nên chỉ cần tăng mười bậc độ lớn là vượt xa mọi trực giác đời thường.',
        durationSec: 4,
        data: {
          curveType: 'exponential',
          curveLabel: 'Thang 10ⁿ mét',
          formulaText: 'D = 8.8 × 10²⁶ m',
          xAxisLabel: 'Bậc phóng đại',
          yAxisLabel: 'Khoảng cách thực',
        },
      }),
      makeScene({
        id: 'sc_cn2_4',
        index: 3,
        templateId: 'cta_takeaway_card',
        eyebrow: 'CHIÊM NGHIỆM',
        title: 'Nhỏ Bé Về Kích Thước — Rộng Lớn Về Khả Năng Hiểu Biết',
        bullets: ['Mọi nguyên tử trong cơ thể từng rèn trong lõi sao', 'Tò mò là công cụ phóng đại duy nhất của nhân loại', 'Khám phá tiếp trong tập sau'],
        narrationVi: 'Chỉ cần một tấm khung hình chuyển động mượt mà để biến những con số thiên văn thành cảm xúc.',
        durationSec: 3.5,
      }),
    ],
  },
  {
    id: 'tech-keynote-manifesto',
    category: 'Cinematic',
    titleVi: 'Tuyên Ngôn Công Nghệ Hybrid Studio 60fps',
    titleEn: 'Tech Keynote Hybrid Studio Manifesto',
    youtubeBenchmark: 'ByteByteGo / Apple Keynote',
    stylePresetId: 'bytebytego_tech',
    defaultAspectRatio: '16:9',
    sceneTemplates: ['hook_kinetic', 'system_arch_flow', 'bento_keynote_grid', 'cta_takeaway_card'],
    tags: ['cinematic', 'keynote', 'hybrid', 'manifesto'],
    starterTopic: 'Xưởng phim lai: Khi AI điện ảnh gặp đồ họa lập trình 60fps',
    starterScenes: [
      makeScene({
        id: 'sc_cn3_1',
        index: 0,
        templateId: 'hook_kinetic',
        eyebrow: 'TƯƠNG LAI SẢN XUẤT VIDEO',
        title: 'Một Xưởng Phim — Hai Động Cơ Tối Thượng',
        metricLabel: 'CHUẨN XUẤT',
        metricValue: '1080p · 60 FPS',
        narrationVi: 'Cảnh cảm xúc điện ảnh giao cho mô hình video AI, còn biểu đồ, mã nguồn và chữ sắc nét giao cho động cơ lập trình 60fps.',
        durationSec: 3.5,
      }),
      makeScene({
        id: 'sc_cn3_2',
        index: 1,
        templateId: 'system_arch_flow',
        eyebrow: 'DÂY CHUYỀN LAI',
        title: 'Hợp Nhất Veo Cinema & Code Explainer Vào Một Master NLE',
        narrationVi: 'Cả hai dòng cảnh hội tụ tại Bridge QA, tự trích khung cuối nối mạch rồi hòa âm giọng đọc và phụ đề ở -14 LUFS.',
        durationSec: 5,
        data: {
          nodes: [
            { id: 'veo', label: 'Google Flow Veo', sublabel: 'Cảnh Điện Ảnh', x: 18, y: 30, tier: 'ai' },
            { id: 'code', label: 'Explainer 60fps', sublabel: 'Biểu Đồ & Code', x: 18, y: 72, tier: 'service' },
            { id: 'bridge', label: 'Bridge & QA', sublabel: 'Match-Cut Frame', x: 54, y: 50, tier: 'edge' },
            { id: 'nle', label: 'FFmpeg Master', sublabel: 'TTS + ASS -14LUFS', x: 86, y: 50, tier: 'data' },
          ],
          edges: [
            { from: 'veo', to: 'bridge', label: 'Shot A', animated: true },
            { from: 'code', to: 'bridge', label: 'Shot B ($0)', animated: true },
            { from: 'bridge', to: 'nle', label: 'Timeline', animated: true },
          ],
        },
      }),
      makeScene({
        id: 'sc_cn3_3',
        index: 2,
        templateId: 'bento_keynote_grid',
        eyebrow: 'LỢI THẾ CẠNH TRANH',
        title: 'Chất Lượng Kênh Triệu Sub Ngay Trên Laptop',
        narrationVi: 'Không cần render farm tốn kém, mọi thứ chạy ngay trên máy cục bộ với toàn quyền kiểm soát từng khung hình.',
        durationSec: 4,
        data: {
          kpiCards: [
            { label: 'Chi phí Explainer', value: '$0', accent: true },
            { label: 'Khung hình chuẩn', value: '60 FPS', delta: 'H.264 CFR' },
            { label: 'Kiểm lỗi chữ đè', value: 'Readcheck QA', detail: 'Tự động' },
          ],
        },
      }),
      makeScene({
        id: 'sc_cn3_4',
        index: 3,
        templateId: 'cta_takeaway_card',
        eyebrow: 'SẴN SÀNG XUẤT BẢN',
        title: 'Bắt Đầu Tập Phim Hybrid Đầu Tiên Của Bạn',
        bullets: ['Tạo kịch bản Explainer từ chủ đề trong 5 giây', 'Kiểm tra trực tiếp 60fps trên trình duyệt', 'Gắn thẳng vào Shot trong Dựng & Xuất Phim'],
        narrationVi: 'FlowForge Studio sẵn sàng giúp bạn xuất bản video giải thích đẳng cấp quốc tế ngay hôm nay.',
        durationSec: 3.5,
      }),
    ],
  },
] as const;

export const EXPLAINER_MIT_NOTICE =
  'Deterministic Canvas2D 60fps render(t) / window.seekTo(t) architecture and Readcheck text-collision QA inspired by the MIT-licensed doorlessai/explainer-video open-source specification. Implemented natively in FlowForge Studio using local HTML5 Canvas, Hono, SQLite, and FFmpeg 9.0.2 with zero external browser automation or third-party service dependencies.';

export interface ExplainerCatalogResponse {
  stylePresets: readonly ExplainerStylePreset[];
  sceneRenderers: readonly ExplainerSceneRendererDescriptor[];
  templates: readonly ExplainerStarterTemplate[];
  categories: readonly ExplainerCatalogCategory[];
  mitNotice: string;
}

export function computeExplainerDurationSec(scenes: ReadonlyArray<{ durationSec: number }>): number {
  const sum = scenes.reduce((acc, s) => acc + (Number.isFinite(s.durationSec) ? s.durationSec : 4), 0);
  return Math.round(sum * 100) / 100;
}
